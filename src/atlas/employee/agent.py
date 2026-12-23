"""A bounded single-agent loop, fixed tool registry and evidence-only responses."""

import logging
import re
from time import monotonic
from uuid import uuid4

from fastapi import HTTPException

from atlas.api.knowledge import refresh_saved
from atlas.employee.planner import decide
from atlas.employee.store import business_today
from atlas.generation.usage import collect_usage
from atlas.service import build_rag_service
from atlas.storage.conversations import Conversations

logger = logging.getLogger("atlas.employee")


def requires_leave_form(query: str) -> bool:
    text = query.casefold().strip()
    if re.search(r"^(how|when|where|why|what|who|can i|do i)\b", text):
        return False
    return bool(re.search(
        r"\b(?:submit|confirm|book|approve|apply for|file|prepare)\s+"
        r"(?:(?:a|an|my|this|the|annual|sick|paid|unpaid|pending)\s+)*leave\b", text,
    ))


def run_agent(request, principal, settings, store, choose=None):
    scope = Conversations.scope(principal.groups)
    turn_id, chat, cached, history = store.begin(principal.user_id, scope, request)
    if cached:
        return refresh_result(cached, principal.groups, store, principal.user_id, scope, settings)
    trace_id, start = str(uuid4()), monotonic()
    steps, seen, answers, sources, usage = [], set(), [], [], []
    answer_usage = []
    error_type = None
    approval, question, stop = None, None, "step_limit"
    try:
        with collect_usage() as answer_usage:
            for _ in range(settings.employee_agent_max_steps):
                remaining = settings.employee_agent_timeout_seconds - (monotonic() - start)
                if remaining <= 0:
                    stop = "time_limit"
                    break
                choice, _ = (
                    (choose(request, steps, history), None)
                    if choose
                    else decide(settings, request, steps, history, remaining)
                )
                # A chat message cannot authorize a leave submission. Keep the
                # form prompt available even if the planner would simply finish.
                if (not request.leave and not steps and requires_leave_form(request.query)
                        and choice.tool in {"finish", "ask_user", "submit_leave_request"}):
                    question = (
                        "Please complete the leave form with the dates, leave type and reason. "
                        "Review the draft and use the confirmation button to submit it."
                    )
                    stop = "clarification_required"
                    break
                if choice.tool == "finish":
                    stop = "completed"
                    break
                if choice.tool == "ask_user":
                    question = choice.question or "Please clarify your request."
                    stop = "clarification_required"
                    break
                signature = (
                    choice.tool,
                    choice.query if choice.tool == "search_employee_documents" else "",
                )
                if signature in seen:
                    stop = "repeated_tool"
                    break
                seen.add(signature)
                started = monotonic()
                status = "ok"
                try:
                    if choice.tool == "search_employee_documents":
                        query = choice.query or request.query
                        if request.leave:
                            kind = request.leave.leave_type
                            query = (f"What are the rules for {kind} leave requests?"
                                     if request.mode == "agent" else f"leave policy {kind} leave")
                        # Reuse grounded synthesis and exact citation validation.
                        budget = settings.employee_agent_timeout_seconds - (monotonic() - start)
                        if budget <= 0:
                            raise HTTPException(504, "The agent time budget was exhausted.")
                        bounded = settings.model_copy(
                            update={
                                "generation_timeout_seconds": min(
                                    settings.generation_timeout_seconds, budget
                                )
                            }
                        )
                        result = build_rag_service(bounded).ask(query, principal.groups, top_k=5)
                        result = refresh_saved(
                            result.model_dump(mode="json"), principal.groups, settings
                        )
                        numbers = {
                            (s["chunk_id"], s["quote"]): i + 1 for i, s in enumerate(sources)
                        }
                        markers = {}
                        for i, source in enumerate(result["sources"], 1):
                            key = (source["chunk_id"], source["quote"])
                            if key not in numbers:
                                sources.append(source)
                                numbers[key] = len(sources)
                            markers[i] = numbers[key]
                        cited_answer = re.sub(
                            r"\[(\d+)\]",
                            lambda m, refs=markers: f"[{refs.get(int(m[1]), int(m[1]))}]",
                            result["answer"],
                        )
                        answers.append(cited_answer)
                        output = {
                            "answer": result["answer"],
                            "sources": result["sources"],
                            "state": result["state"],
                        }
                    elif choice.tool == "get_leave_balance":
                        year = (
                            request.leave.start_date.year
                            if request.leave
                            else business_today().year
                        )
                        output = store.get_balance(principal.user_id, year)
                        if not output["balances"]:
                            answers.append(f"No leave entitlement has been provisioned for {year}.")
                        for kind, balance in output["balances"].items():
                            answers.append(
                                f"{year} {kind} leave: {balance['available']} days available; "
                                f"{balance['reserved']} days reserved by pending/approved "
                                f"requests, from {balance['entitlement']} days entitlement."
                            )
                    elif choice.tool == "check_leave_calendar":
                        if not request.leave:
                            raise HTTPException(422, "Complete the leave form to check dates.")
                        output = store.calendar(principal.user_id, request.leave)
                        answers.append(
                            f"For {output['start_date']} to {output['end_date']}: "
                            f"{output['own_overlaps']} own overlapping requests and "
                            f"{output['team_overlaps']} overlapping team requests."
                        )
                    elif choice.tool == "submit_leave_request":
                        required = {
                            "search_employee_documents",
                            "get_leave_balance",
                            "check_leave_calendar",
                        }
                        successful = {s["tool"] for s in steps if s["status"] == "ok"}
                        if not request.leave or not required.issubset(successful):
                            raise HTTPException(
                                422,
                                "A leave form, policy search, balance and "
                                "calendar checks are required before a draft.",
                            )
                        policy = next(
                            s["result"]
                            for s in reversed(steps)
                            if s["tool"] == "search_employee_documents"
                        )
                        if policy.get("state") != "answered" or not policy.get("sources"):
                            raise HTTPException(422, "A current cited leave policy is required.")
                        approval = store.draft(
                            principal.user_id,
                            scope,
                            request.leave,
                            reference=turn_id,
                            evidence=policy["sources"],
                        )
                        output = {"draft": approval}
                        answers.append(
                            "Review the leave draft below. Confirming submits a pending "
                            "request for HR review; it does not approve leave."
                        )
                    else:
                        raise HTTPException(422, "Unknown tool.")
                except HTTPException as exc:
                    status, output = "error", {"error": exc.detail}
                    answers.append(str(exc.detail))
                elapsed = round((monotonic() - started) * 1000, 2)
                steps.append(
                    {"tool": choice.tool, "status": status, "result": output, "latency_ms": elapsed}
                )
                logger.info(
                    "employee_tool trace=%s tool=%s status=%s latency_ms=%s",
                    trace_id,
                    choice.tool,
                    status,
                    elapsed,
                )
                if approval:
                    stop = "awaiting_confirmation"
                    break
            usage.extend(answer_usage)
        result = {
            "conversation_id": chat,
            "request_id": request.request_id,
            "trace_id": trace_id,
            "mode": request.mode,
            "stop_reason": stop,
            "answer": "\n\n".join(answers)
            or question
            or "I could not verify an answer within the tool budget. Please try again.",
            "clarification": question,
            "approval": approval,
            "sources": sources,
            "steps": steps,
            "usage": usage,
            "latency_ms": round((monotonic() - start) * 1000, 2),
            "cost": estimate_cost(usage, settings),
        }
        result = refresh_result(result, principal.groups, store, principal.user_id, scope, settings)
        store.finish(turn_id, result)
        return result
    except Exception as exc:
        error_type = type(exc).__name__
        store.finish(turn_id)
        logger.warning("employee_turn_failed trace=%s", trace_id)
        raise
    finally:
        try:
            store.trace(
                trace_id,
                principal.user_id,
                scope,
                turn_id,
                "failed" if error_type else stop,
                steps,
                usage or answer_usage,
                (monotonic() - start) * 1000,
                error_type,
            )
        except Exception:
            logger.warning("employee_trace_persistence_failed trace=%s", trace_id)


def refresh_result(result, groups, store, owner, scope, settings=None):
    evidence = list(result.get("sources", []))
    for step in result.get("steps", []):
        evidence.extend(step.get("result", {}).get("sources", []))
    probe = {**result, "sources": evidence}
    checked = refresh_saved(probe, groups, settings)
    refreshed = result
    if checked is not probe:
        # Tool results can contain the same passages; clear them on revocation too.
        refreshed = {**checked, "steps": [], "approval": None}
    if refreshed.get("approval"):
        refreshed = {
            **refreshed,
            "approval": store.draft_status(owner, scope, refreshed["approval"]),
        }
    return refreshed


def estimate_cost(usage, settings):
    input_rate = settings.employee_input_usd_per_million
    output_rate = settings.employee_output_usd_per_million
    if not usage:
        return {"amount": 0, "currency": "USD", "estimated": True}
    if input_rate is None or output_rate is None or any(not u.get("reported") for u in usage):
        return {
            "amount": None,
            "reason": "Configure model pricing; token usage may be unavailable.",
        }
    amount = (
        sum(
            u.get("input_tokens", 0) * input_rate
            + (u.get("output_tokens", 0) + u.get("thinking_tokens", 0)) * output_rate
            for u in usage
        )
        / 1_000_000
    )
    return {
        "amount": round(amount, 8),
        "currency": "USD",
        "estimated": True,
        "cached_tokens": "Billed at configured input rate; no cache discount assumed.",
    }
