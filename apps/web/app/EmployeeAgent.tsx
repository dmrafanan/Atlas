"use client";
import { useEffect, useRef, useState } from "react";
import { employeeApi, type AgentInput, type AgentResult, type LeaveForm } from "./employee-client";
import "./employee-agent.css";

type Turn = { query: string; result: AgentResult };
export function EmployeeAgent({ base, demo=false }: { base: string; demo?:boolean }) {
  const [turns, setTurns] = useState<Turn[]>([]), [query, setQuery] = useState("");
  const [chat, setChat] = useState(""), [mode, setMode] = useState<"agent" | "workflow">("agent");
  const [busy, setBusy] = useState(demo), [error, setError] = useState("");
  const [canRetry, setCanRetry] = useState(false);
  const [includeLeave, setIncludeLeave] = useState(false);
  const [leave, setLeave] = useState<LeaveForm>({ start_date: "", end_date: "", leave_type: "annual", reason: "" });
  const pending = useRef<AgentInput | null>(null);
  useEffect(()=>{
    if(!demo)return;
    let active=true;
    void employeeApi<{id:string;turns:Turn[]}>(base,"/chats").then(saved=>{
      if(active){setChat(saved.id);setTurns(saved.turns);}
    }).catch(()=>{if(active)setError("Could not load saved demo conversation.");}).finally(()=>{if(active)setBusy(false);});
    return ()=>{active=false;};
  },[base,demo]);
  async function send(retry = false) {
    if (busy) return;
    const body: AgentInput = retry && pending.current ? pending.current : {
      query: query.trim(), request_id: crypto.randomUUID(), mode,
      ...(chat ? { conversation_id: chat } : {}), ...(includeLeave ? { leave: { ...leave } } : {}),
    };
    if (!body.query) return;
    pending.current = body; setCanRetry(true); setBusy(true); setError("");
    try {
      const result = await employeeApi<AgentResult>(base, "", body);
      setTurns(t => [...t, { query: body.query, result }]); setChat(result.conversation_id);
      pending.current = null; setCanRetry(false); setQuery(""); setIncludeLeave(false);
    } catch (e) { setError(e instanceof Error ? e.message : "The employee agent is unavailable."); }
    finally { setBusy(false); }
  }
  async function approve(id: string, decision: "confirm" | "cancel") {
    setBusy(true); setError("");
    try {
      const result = await employeeApi<{ status: string }>(base, `/approvals/${encodeURIComponent(id)}`, { decision });
      setTurns(t => t.map(turn => turn.result.approval?.id === id ? {
        ...turn, result: { ...turn.result, approval: { ...turn.result.approval, status: result.status },
          answer: result.status === "pending" ? "Leave request submitted and pending HR review." : result.status === "cancelled" ? "Leave draft cancelled." : `Leave request ${result.status}.` },
      } : turn));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update this draft."); }
    finally { setBusy(false); }
  }
  async function restore() {
    setBusy(true); setError("");
    try {
      const result = await employeeApi<{ turns: Turn[] }>(base, `/chats/${encodeURIComponent(chat.trim())}`);
      setTurns(result.turns);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not reopen the conversation."); }
    finally { setBusy(false); }
  }
  return <section className="employee-agent" aria-label="Employee agent">
    <header><h2>Employee assistant</h2><p>Ask about company documents, check your leave, or prepare a request for your review.</p>
      {demo?<p>Fictional employee profile and sample entitlements. Confirmed requests appear in My leave requests; a demo administrator can review them in Leave reviews.</p>:<p><a href="/staff">Sign in</a> with your invited staff account. Your administrator must provision your employee record and entitlements.</p>}
      <label>Response mode<select disabled={busy} value={mode} onChange={e => setMode(e.target.value as typeof mode)}><option value="agent">{demo?"Sample guided assistant":"AI agent"}</option><option value="workflow">Offline workflow (deterministic)</option></select></label>
      <button disabled={busy} onClick={() => { setTurns([]); setChat(""); pending.current = null; setCanRetry(false); setError(""); }}>New conversation</button>
      <details><summary>Reopen saved conversation</summary><label>Conversation reference<input value={chat} onChange={e => setChat(e.target.value)} disabled={busy} /></label><button disabled={busy || !chat} onClick={() => void restore()}>Reopen</button></details>
    </header>
    <div aria-live="polite">{turns.map((t, i) => <article key={`${t.result.trace_id}-${i}`}>
      <p><strong>You:</strong> {t.query}</p><p className="employee-answer">{t.result.answer}</p>
      {t.result.clarification && <p><strong>More information needed:</strong> {t.result.clarification}</p>}
      {t.result.sources.map((s, n) => <details key={`${s.chunk_id}-${n}`}><summary>[{n + 1}] {s.title} · v{s.version} · page {s.page_number}</summary><blockquote>{s.quote}</blockquote><a href={`${base}/v1/documents/${encodeURIComponent(s.document_id)}/file#page=${s.page_number}`} target="_blank" rel="noreferrer">Open cited PDF</a></details>)}
      {t.result.approval && <div className="employee-approval"><h3>Review leave request</h3>
        <dl><dt>Type</dt><dd>{t.result.approval.leave_type}</dd><dt>Dates</dt><dd>{t.result.approval.start_date} to {t.result.approval.end_date}</dd><dt>Working days</dt><dd>{t.result.approval.working_days}</dd><dt>Reason</dt><dd>{t.result.approval.reason}</dd><dt>Status</dt><dd>{t.result.approval.status}</dd></dl>
        {t.result.approval.status === "awaiting_confirmation" && <><p>Confirm within 15 minutes to submit for HR review. Working days are Monday–Friday.</p><button disabled={busy} onClick={() => void approve(t.result.approval!.id, "confirm")}>Confirm and submit leave</button><button disabled={busy} onClick={() => void approve(t.result.approval!.id, "cancel")}>Cancel draft</button></>}
      </div>}
      <details><summary>Tool activity · {Math.round(t.result.latency_ms)} ms</summary><ol>{t.result.steps.map((s, n) => <li key={n}>{s.tool.replaceAll("_", " ")} · {s.status} · {Math.round(s.latency_ms)} ms</li>)}</ol><small>Reference: {t.result.trace_id} · {t.result.stop_reason}</small></details>
    </article>)}</div>
    <form onSubmit={e => { e.preventDefault(); void send(); }}>
      <label><input type="checkbox" disabled={busy} checked={includeLeave} onChange={e => setIncludeLeave(e.target.checked)} /> Include a leave form to prepare a draft</label>
      {includeLeave && <fieldset disabled={busy}><legend>Leave details for your review</legend><label>Start date<input type="date" required value={leave.start_date} onChange={e => setLeave({ ...leave, start_date: e.target.value })} /></label><label>End date<input type="date" required value={leave.end_date} onChange={e => setLeave({ ...leave, end_date: e.target.value })} /></label><label>Leave type<select value={leave.leave_type} onChange={e => setLeave({ ...leave, leave_type: e.target.value as LeaveForm["leave_type"] })}><option value="annual">Annual</option><option value="sick">Sick</option></select></label><label>Reason<textarea required minLength={3} maxLength={500} value={leave.reason} onChange={e => setLeave({ ...leave, reason: e.target.value })} /></label></fieldset>}
      <label>Your message<textarea required minLength={2} maxLength={1000} disabled={busy} value={query} onChange={e => setQuery(e.target.value)} placeholder="What is my leave balance?" /></label>
      <p className="employee-disclosure">{demo?"This demo uses deterministic sample tools and document excerpts. No AI provider or real HR system is contacted.":"AI mode sends your message, leave form, recent questions and tool results to the configured AI provider. Saved conversations stay on the company backend."}</p>
      <button disabled={busy} type="submit">{busy ? "Checking employee tools…" : "Send to employee assistant"}</button>
    </form>
    {error && <div role="alert"><p>{error}</p>{canRetry && <button disabled={busy} onClick={() => void send(true)}>Retry the same request</button>}</div>}
  </section>;
}
