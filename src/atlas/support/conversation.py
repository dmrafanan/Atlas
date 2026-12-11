from __future__ import annotations

import re
from uuid import uuid4

from atlas.support.agent import run_tools

ORDER = re.compile(r"\bORD-\d{4}\b", re.I)
UNSAFE = re.compile(r"\b(hot|swollen|leaking|unsafe)\b", re.I)
DESCRIPTION = re.compile(
    r"broken|defect|doesn.t work|not working|sound|damag|fault|wrong|changed my mind|"
    r"no longer|unwanted|hot|swollen|leaking|unsafe", re.I,
)


def intent_for(text: str):
    text = text.lower()
    if re.search(r"(?:don.t|do not|no longer) want (?:to )?(?:return|refund)|"
                 r"cancel (?:the |my )?return", text):
        return "support"
    # Questions about general policy never authorize a purchase-specific action.
    general = bool(re.search(
        r"\b(policy|policies|return window|how long|how many days|standard shipping|"
        r"warranty coverage)\b|\bcan i return (?:an|any)\b", text,
    ))
    if general:
        return "policy"
    if UNSAFE.search(text) or re.search(r"\b(human|person|specialist)\b", text):
        return "handoff"
    if re.search(r"\b(return|refund)\b|\bsend\b.{0,60}\bback\b", text):
        return "return"
    if re.search(r"\b(delivery|tracking|shipment|where.*order|where.*package)\b", text):
        return "delivery"
    return None


def update_state(previous: dict, request, store):
    state = {**previous}
    text = request.query.strip()
    references = list(dict.fromkeys(ref.upper() for ref in ORDER.findall(text)))
    if len(references) > 1:
        raise ValueError("Please provide one order reference at a time.")
    candidate = references[0] if references else request.order_id
    if candidate:
        store.order(candidate, request.customer_id)
        state["order_id"] = candidate
    pending = previous.get("missing_fields", [])
    reference_only = bool(ORDER.fullmatch(text.rstrip(".!")))
    next_intent = intent_for(text) if not reference_only else None
    if next_intent:
        state["intent"] = next_intent
    # Keep the initial issue when the customer answers with just an order ID.
    if not reference_only:
        state["issue"] = (previous.get("issue", "") + "\n" + text).strip()[-4000:]
    if not state.get("issue"):
        state["issue"] = text
    detail = DESCRIPTION.search(text) or (
        "issue_description" in pending and not reference_only
        and not references and len(text) >= 5 and next_intent is None
    )
    if detail:
        state["issue_description"] = ORDER.sub("", text).strip()[:1000]
    # Earlier safety reports remain available even after a short follow-up.
    state["unsafe"] = previous.get("unsafe", False) or bool(UNSAFE.search(text))
    state["missing_fields"] = []
    return state


def run_turn(request, settings, store, decide=None):
    # Validate supplied references before recording a message or making tool calls.
    if request.order_id:
        store.order(request.order_id, request.customer_id)
    for reference in ORDER.findall(request.query):
        store.order(reference.upper(), request.customer_id)
    payload = request.model_dump(exclude={"request_id"})
    request_id = request.request_id or uuid4().hex
    claimed = store.begin_turn(request_id, request.case_id, request.customer_id, payload)
    if claimed["replay"] is not None:
        return claimed["replay"]
    case_id = claimed["case_id"]
    try:
        state = update_state(claimed["state"], request, store)
        case = store.case(case_id, request.customer_id)
        # Bound model context, while retaining the complete transcript on disk.
        recent = [{"role": m["role"], "text": m["text"][:700]}
                  for m in case["messages"][-8:]]
        effective = request.model_copy(update={"order_id": state.get("order_id", "")})
        context = {"case_id": case_id, "state": state, "recent_messages": recent}
        result = run_tools(effective, settings, store, decide, context)
        clarification = result["clarification"]
        state["missing_fields"] = clarification["missing_fields"] if clarification else []
        state["status"] = ("waiting_for_customer" if clarification else
                           "pending_review" if result["return_draft"] or result["ticket"]
                           or state.get("ticket_ids")
                           else "active")
        state["ticket_ids"] = list(dict.fromkeys(state.get("ticket_ids", []) + [
            result[field]["id"] for field in ("return_draft", "ticket") if result[field]
        ]))
        result.update({"case_id": case_id, "request_id": request_id,
                       "case_state": state, "query": request.query})
        store.finish_turn(request_id, case_id, state, result)
        return result
    except Exception:
        store.fail_turn(request_id)
        raise
