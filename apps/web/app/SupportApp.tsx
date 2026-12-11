"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Activity, ArrowRight, BookOpen, Check, ChevronRight, CircleHelp, Clock3,
  Database, FileText, Headphones, Inbox, Layers3, Loader2, Menu, MessageSquareText,
  Package, Search, Send, ShieldCheck, Sparkles, Users, X } from "lucide-react";
import { supportRequest, type Evaluation, type HistoricalCase, type Run,
  type SupportCase, type Ticket, type Workspace } from "./support-client";
import "./support.css";

type View = "agent" | "tickets" | "customers" | "orders" | "knowledge" | "history" | "evaluation";
const navigation = [
  { id: "agent", label: "Support agent", icon: Sparkles },
  { id: "tickets", label: "Tickets", icon: Inbox },
  { id: "customers", label: "Customers", icon: Users },
  { id: "orders", label: "Orders", icon: Package },
  { id: "knowledge", label: "Knowledge base", icon: BookOpen },
  { id: "history", label: "Historical cases", icon: MessageSquareText },
  { id: "evaluation", label: "Evaluation", icon: Activity },
] as const;
const tools: Record<string, string> = {
  lookup_order: "Look up order", search_knowledge: "Search store knowledge",
  prepare_return: "Prepare return draft", handoff: "Create specialist ticket",
};
const suggestions = [
  { title: "A product arrived broken", text: "My headphones arrived broken. Can I return them?",
    customer: "CUS-1001", order: "ORD-1001", icon: Headphones },
  { title: "Track a delivery", text: "Where is my delivery?",
    customer: "CUS-1002", order: "ORD-1002", icon: Package },
  { title: "A return needs review", text: "My hub is defective. I want to return it.",
    customer: "CUS-1003", order: "ORD-1003", icon: CircleHelp },
];
function readable(value: string) { return value.replaceAll("_", " "); }
function Status({ value }: { value: string }) {
  return <span className={`as-status as-status-${value}`}>{readable(value)}</span>;
}
function message(error: unknown) {
  return error instanceof Error ? error.message : "This request could not be completed.";
}
function CitedAnswer({ run }: { run: Run }) {
  return <p className="as-answer">{run.answer.split(/(\[\d+\])/g).map((part, i) => {
    const match = /^\[(\d+)\]$/.exec(part);
    const citation = match && run.policy_answer.citations[Number(match[1]) - 1];
    return citation ? <button type="button" className="as-citation" key={i}
      aria-label={`Open policy citation ${match![1]}`} onClick={() => {
        const target = document.getElementById(`${run.request_id}-${citation.chunk_id}`);
        if (target instanceof HTMLDetailsElement) {
          target.open = true; target.scrollIntoView({ behavior: "smooth", block: "nearest" });
          target.querySelector("summary")?.focus();
        }
      }}>{part}</button> : part;
  })}</p>;
}

type PendingTurn = {
  query: string; customer_id: string; order_id: string; mode: "agent" | "workflow";
  case_id: string | null; request_id: string;
};
const savedCaseKey = "atlas-support-case";
const pendingTurnKey = "atlas-support-pending";

export function SupportApp() {
  const [view, setView] = useState<View>("agent");
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [error, setError] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [customer, setCustomer] = useState("CUS-1001");
  const [order, setOrder] = useState("");
  const [mode, setMode] = useState<"agent" | "workflow">("workflow");
  const [query, setQuery] = useState("");
  const [runs, setRuns] = useState<{ query: string; result: Run }[]>([]);
  const [supportCase, setSupportCase] = useState<SupportCase | null>(null);
  const [savedCases, setSavedCases] = useState<SupportCase[]>([]);
  const pendingTurn = useRef<PendingTurn | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState("");
  const [search, setSearch] = useState("");
  const [activeCase, setActiveCase] = useState<HistoricalCase | null>(null);
  const [caseLimit, setCaseLimit] = useState(25);
  const [summary, setSummary] = useState("");
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [evaluating, setEvaluating] = useState(false);

  const openCase = useCallback(async (id: string, owner: string) => {
    setBusy(true);
    try {
      const data = await supportRequest<SupportCase>(
        `/cases/${encodeURIComponent(id)}?customer_id=${encodeURIComponent(owner)}`,
      );
      setSupportCase(data); setCustomer(owner); setOrder(data.state.order_id || "");
      setRuns(data.turns.map((result) => ({ query: result.query, result })));
      const previousMode = data.turns.at(-1)?.mode;
      if (previousMode === "agent" || previousMode === "workflow") setMode(previousMode);
      if (data.pending_turn) {
        pendingTurn.current = data.pending_turn;
        sessionStorage.setItem(pendingTurnKey, JSON.stringify(data.pending_turn));
        setQuery(data.pending_turn.query); setOrder(data.pending_turn.order_id);
        setMode(data.pending_turn.mode);
      }
      localStorage.setItem(savedCaseKey, JSON.stringify({ id, customer: owner }));
    } finally { setBusy(false); }
  }, []);

  useEffect(() => {
    let cancelled = false;
    supportRequest<Workspace>("/workspace").then((data) => {
      if (!cancelled) {
        setWorkspace(data); setMode(data.agent_available ? "agent" : "workflow");
        const saved = localStorage.getItem(savedCaseKey);
        const pending = sessionStorage.getItem(pendingTurnKey);
        if (saved && !pending) {
          try {
            const context = JSON.parse(saved) as { customer: string; id: string };
            setCustomer(context.customer);
            void openCase(context.id, context.customer).catch((err) => setError(message(err)));
          } catch { localStorage.removeItem(savedCaseKey); }
        }
        if (pending) {
          try {
            const body = JSON.parse(pending) as PendingTurn;
            pendingTurn.current = body; setCustomer(body.customer_id);
            setOrder(body.order_id); setQuery(body.query); setMode(body.mode);
            if (body.case_id) void openCase(body.case_id, body.customer_id).then(() => {
              pendingTurn.current = body;
              setOrder(body.order_id); setQuery(body.query); setMode(body.mode);
            }).catch((err) => setError(message(err)));
          } catch { sessionStorage.removeItem(pendingTurnKey); }
        }
      }
    }).catch((err) => { if (!cancelled) setError(message(err)); });
    supportRequest<Evaluation>("/evaluation").then((data) => {
      if (!cancelled) setEvaluation(data);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [openCase]);

  useEffect(() => {
    let cancelled = false;
    if (workspace) supportRequest<{ cases: SupportCase[] }>(
      `/cases?customer_id=${encodeURIComponent(customer)}`,
    ).then((data) => { if (!cancelled) setSavedCases(data.cases); })
      .catch((err) => { if (!cancelled) setError(message(err)); });
    return () => { cancelled = true; };
  }, [customer, workspace]);

  function newCase() {
    setSupportCase(null); setRuns([]); setQuery(""); setError("");
    pendingTurn.current = null;
    localStorage.removeItem(savedCaseKey); sessionStorage.removeItem(pendingTurnKey);
  }

  async function refresh() {
    const data = await supportRequest<Workspace>("/workspace");
    setWorkspace(data);
    return data;
  }
  function navigate(next: View) {
    setView(next); setSearch(""); setCaseLimit(25); setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: "auto" });
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!query.trim() || busy || !workspace) return;
    const text = query.trim();
    setBusy(true); setError("");
    try {
      const body = { query: text, customer_id: customer, order_id: order, mode,
        case_id: supportCase?.id ?? null };
      const previous = pendingTurn.current;
      const same = previous && Object.entries(body).every(
        ([key, value]) => (key === "case_id" && previous.case_id === null) ||
          previous[key as keyof PendingTurn] === value,
      );
      const pending = same ? previous : { ...body, request_id: crypto.randomUUID() };
      pendingTurn.current = pending;
      sessionStorage.setItem(pendingTurnKey, JSON.stringify(pending));
      const result = await supportRequest<Run>("/run", pending);
      pendingTurn.current = null; sessionStorage.removeItem(pendingTurnKey);
      setRuns((entries) => [...entries.filter((entry) =>
        entry.result.request_id !== result.request_id), { query: text, result }]); setQuery("");
      setOrder(result.case_state.order_id || "");
      setSupportCase({ id: result.case_id, customer_id: customer, state: result.case_state,
        updated_at: "", messages: [], turns: [] });
      localStorage.setItem(savedCaseKey, JSON.stringify({ id: result.case_id, customer }));
      try { await refresh(); } catch { setError("Run completed, but the workspace could not refresh."); }
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  async function confirm(ticket: Ticket) {
    setConfirming(ticket.id); setError("");
    try {
      const saved = await supportRequest<Ticket>(`/returns/${encodeURIComponent(ticket.id)}/confirm`, {
        customer_id: ticket.customer_id,
      });
      setRuns((previous) => previous.map((entry) => ({ ...entry, result: {
        ...entry.result, return_draft: entry.result.return_draft?.id === saved.id
          ? saved : entry.result.return_draft,
      } })));
      await refresh();
    } catch (err) { setError(message(err)); }
    finally { setConfirming(""); }
  }
  async function checkEvaluation() {
    setEvaluating(true); setError("");
    try { setEvaluation(await supportRequest<Evaluation>("/evaluation/run", {})); }
    catch (err) { setError(message(err)); }
    finally { setEvaluating(false); }
  }
  async function summarize(record: HistoricalCase) {
    setSummaryBusy(true); setError("");
    try {
      const result = await supportRequest<{ summary: string }>(
        `/historical/${encodeURIComponent(record.id)}/summarize`, {},
      );
      setSummary(result.summary);
    } catch (err) { setError(message(err)); }
    finally { setSummaryBusy(false); }
  }
  const selectedCustomer = workspace?.customers.find((item) => item.id === customer);
  const customerOrders = workspace?.orders.filter((item) => item.customer_id === customer) ?? [];
  const selectedOrder = customerOrders.find((item) => item.id === order);
  const title = navigation.find((item) => item.id === view)?.label;
  const historical = workspace?.historical_cases.filter((record) => !search ||
    record.messages.some((item) => item.text.toLowerCase().includes(search.toLowerCase()))) ?? [];
  const ticketItems = workspace?.tickets.filter((item) =>
    `${item.id} ${item.summary} ${item.order_id}`.toLowerCase().includes(search.toLowerCase())) ?? [];

  return <div className="as-app">
    {mobileOpen && <button className="as-scrim" aria-label="Close navigation"
      onClick={() => setMobileOpen(false)} />}
    <aside className={`as-sidebar ${mobileOpen ? "as-sidebar-open" : ""}`}>
      <button className="as-brand" onClick={() => navigate("agent")}>
        <span className="as-brand-mark"><Layers3 size={24} /></span>
        <span><strong>Atlas</strong><small>Customer Services</small></span></button>
      <button className="as-mobile-close as-icon" aria-label="Close navigation"
        onClick={() => setMobileOpen(false)}><X size={20} /></button>
      <div className="as-workspace"><span className="as-store-icon"><Headphones size={18} /></span>
        <div><strong>Harbor Electronics</strong><small>Demo client workspace</small></div></div>
      <p className="as-nav-label">WORKSPACE</p>
      <nav aria-label="Main navigation">{navigation.map((item) =>
        <button key={item.id} className={view === item.id ? "as-nav-active" : ""}
          onClick={() => navigate(item.id)} aria-current={view === item.id ? "page" : undefined}>
          <item.icon size={18} /><span>{item.label}</span>
          {item.id === "tickets" && !!workspace?.tickets.length &&
            <small>{workspace.tickets.length}</small>}
        </button>)}</nav>
      <div className="as-sidebar-bottom"><div className="as-local"><span />Local staff demo</div>
        <p>Synthetic store records.<br />Real historical support examples.</p>
        <a href="/inbox">Open the storefront inbox <ArrowRight size={14} /></a>
        <a href="/knowledge">Explore the original RAG <ArrowRight size={14} /></a>
      </div>
    </aside>
    <main className="as-main">
      <header className="as-header"><div className="as-breadcrumb">
        <button className="as-icon as-mobile-menu" onClick={() => setMobileOpen(true)}
          aria-label="Open navigation"><Menu size={21} /></button>
        <span>Harbor Electronics</span><ChevronRight size={14} /><strong>{title}</strong>
      </div><span className="as-demo-tag"><ShieldCheck size={14} />Portfolio demo</span></header>
      <div className="as-content">
        {error && <div className="as-error" role="alert"><span>{error}</span>
          {!workspace && <button onClick={() => { setError(""); void refresh().catch(
            (err) => setError(message(err))); }}>Retry connection</button>}
          <button className="as-icon" aria-label="Dismiss error" onClick={() => setError("")}>
            <X size={16} /></button></div>}
        {view === "agent" && <>
          <div className="as-page-heading"><div><span className="as-kicker">YOUR SUPPORT WORKSPACE</span>
            <h1>Every customer. A clear next step.</h1>
            <p>Find the policy, check the order, and move the case forward.</p></div>
            <span className="as-agent-emblem"><Sparkles size={30} /></span></div>
          <div className="as-data-strip">
            <span><BookOpen size={15} />{workspace?.policies.length ?? "—"} store policies</span>
            <span><Database size={15} />{workspace?.orders.length ?? "—"} linked demo orders</span>
            <button onClick={() => navigate("history")}><MessageSquareText size={15} />
              {workspace?.dataset.imported ?? "—"} historical cases<ArrowRight size={13} /></button>
          </div>
          <div className="as-agent-layout"><section className="as-conversation" aria-label="Support conversation">
            <div className="as-panel-heading"><div><span className="as-spark"><Sparkles size={17} /></span>
              <strong>Atlas support desk</strong></div>
              <button className="as-new-case" disabled={busy || !!confirming} onClick={newCase}>
                New case</button></div>
            {supportCase && <div className="as-case-strip"><span>{supportCase.id}</span>
              <Status value={supportCase.state.status} /></div>}
            <div className="as-messages" aria-live="polite">
              {runs.length === 0 && <div className="as-welcome">
                <span className="as-welcome-icon"><Headphones size={27} /></span>
                <h2>How can I help this customer?</h2>
                <p>Describe the issue or ask about a policy. Atlas will ask for missing details.<br />
                  Or explore one of these support scenarios.</p>
                <div className="as-suggestions">{suggestions.map((item) =>
                  <button key={item.order} disabled={busy || !workspace} onClick={() => {
                    newCase(); setCustomer(item.customer); setOrder(item.order); setQuery(item.text);
                  }}><item.icon size={18} /><span>{item.title}</span><ArrowRight size={15} /></button>)}</div>
              </div>}
              {runs.map((entry, index) => <div className="as-run" key={index}>
                <div className="as-user-message"><small>Customer request</small><p>{entry.query}</p></div>
                <div className="as-agent-message"><div className="as-message-author"><Sparkles size={16} />
                  Atlas <span>{entry.result.mode === "agent" ? "Gemini agent" : "Offline workflow"}</span></div>
                  <CitedAnswer run={entry.result} />
                  {entry.result.policy_answer.citations.length > 0 && <small className="as-muted">
                    {entry.result.policy_answer.method === "extractive" ? "Policy excerpt" : "Cited policy answer"}
                  </small>}
                  {entry.result.sources.length > 0 && <div className="as-evidence">
                    <small>RETRIEVED POLICY EVIDENCE</small>{entry.result.sources.map((source) => {
                      const number = entry.result.policy_answer.citations.findIndex(
                        (citation) => citation.chunk_id === source.chunk_id,
                      ) + 1;
                      return <details key={source.chunk_id}
                        id={`${entry.result.request_id}-${source.chunk_id}`}><summary><FileText size={14} />
                        {number > 0 ? `[${number}] ` : ""}{source.title}<span>v{source.version}</span></summary>
                        <blockquote>{source.quote}</blockquote></details>;
                    })}</div>}
                  {entry.result.return_draft && <div className="as-return-card">
                    <div><strong>Return request</strong><Status value={entry.result.return_draft.status} /></div>
                    <p>{entry.result.return_draft.id} · {entry.result.return_draft.order_id}</p>
                    {entry.result.return_draft.status === "draft" ?
                      <button className="as-primary" disabled={!!confirming || busy}
                        onClick={() => void confirm(entry.result.return_draft!)}>
                        {confirming ? <Loader2 className="as-spin" size={15} /> : <Check size={15} />}
                        Submit demo return request</button> : <small>Submitted for staff review. No refund issued.</small>}
                  </div>}
                  <details className="as-activity"><summary><Activity size={14} />
                    {entry.result.steps.length} tool calls · View activity</summary>
                    {entry.result.steps.map((step, n) => <div className="as-step" key={n}>
                      {step.status === "ok" ? <Check size={14} /> : <X size={14} />}
                      <div><strong>{tools[step.tool] ?? step.tool}</strong>
                        {step.query && <small>{step.query}</small>}
                        <details><summary>Result</summary><pre>{JSON.stringify(step.result, null, 2)}</pre></details>
                      </div><span>{step.latency_ms} ms</span></div>)}</details>
                </div></div>)}
              {busy && <div className="as-working"><Loader2 className="as-spin" size={16} />
                Checking records and store knowledge…</div>}
            </div>
            <form className="as-composer" onSubmit={send}>
              <label className="as-sr-only" htmlFor="support-query">Customer support request</label>
              <textarea id="support-query" value={query} disabled={busy || !workspace}
                onChange={(event) => setQuery(event.target.value)} rows={2}
                placeholder={supportCase ? "Reply to continue this case…" : "Describe the customer’s issue…"}
                maxLength={1000} />
              <div><small>{supportCase ? "Your reply continues this saved case." :
                "Describe an issue or ask about a store policy."}</small>
                <button className="as-send" type="submit" aria-label="Run support request"
                  disabled={busy || !query.trim() || !workspace}>
                  {busy ? <Loader2 className="as-spin" size={18} /> : <Send size={18} />}</button></div>
            </form>
          </section><aside className="as-context" aria-label="Customer context">
            <div className="as-context-title"><Users size={17} /><h2>Customer context</h2></div>
            <label htmlFor="demo-customer">Demo customer</label>
            <select id="demo-customer" value={customer} disabled={busy || !workspace || !!confirming}
              onChange={(event) => {
                const id = event.target.value; newCase(); setCustomer(id); setOrder("");
              }}>{workspace?.customers.map((item) =>
                <option key={item.id} value={item.id}>{item.name}</option>)}</select>
            {selectedCustomer && <div className="as-person"><span>{selectedCustomer.name.split(" ")
              .map((s) => s[0]).join("")}</span><div><strong>{selectedCustomer.name}</strong>
                <small>{selectedCustomer.email}</small><small>{selectedCustomer.id}</small></div></div>}
            <label htmlFor="demo-order">Order reference</label>
            <select id="demo-order" value={order} disabled={busy || !workspace || !!confirming}
              onChange={(event) => { setOrder(event.target.value); }}>
              <option value="">No order selected</option>{customerOrders.map((item) =>
                <option key={item.id} value={item.id}>{item.id} · {item.product}</option>)}</select>
            {selectedOrder && <div className="as-order-card"><Package size={22} />
              <strong>{selectedOrder.product}</strong><Status value={selectedOrder.status} />
              <dl><dt>Order value</dt><dd>{new Intl.NumberFormat("en-PH", {
                style: "currency", currency: selectedOrder.currency,
              }).format(selectedOrder.amount)}</dd><dt>{selectedOrder.delivered_at ? "Delivered" : "Estimated delivery"}</dt>
                <dd>{selectedOrder.delivered_at ?? selectedOrder.estimated_delivery}</dd></dl></div>}
            <label htmlFor="run-mode">Run mode</label><select id="run-mode" value={mode}
              disabled={busy || !workspace} onChange={(event) => setMode(event.target.value as typeof mode)}>
              <option value="agent" disabled={!workspace?.agent_available}>Gemini agent</option>
              <option value="workflow">Offline workflow</option></select>
            <p className="as-mode-help">{mode === "agent" ?
              "Gemini chooses tools and writes cited policy answers. Order facts come from verified records." :
              "A fixed sequence runs the tools without a model. Useful as a comparison baseline."}</p>
            <label htmlFor="saved-case">Saved cases</label>
            <select id="saved-case" value={supportCase?.id ?? ""}
              disabled={busy || !!confirming || !workspace} onChange={(event) => {
                if (event.target.value) {
                  setQuery(""); setError("");
                  pendingTurn.current = null; sessionStorage.removeItem(pendingTurnKey);
                  void openCase(event.target.value, customer).catch((err) => setError(message(err)));
                } else newCase();
              }}><option value="">New conversation</option>{savedCases.map((item) =>
                <option key={item.id} value={item.id}>{item.id} · {readable(item.state.status)}</option>)}</select>
            <div className="as-demo-note"><Clock3 size={16} /><div><strong>Fixed demo date</strong>
              <span>{workspace?.demo_date ?? "2026-10-26"}</span>
              <p>Return windows use this date so scenarios stay reproducible.</p></div></div>
          </aside></div>
        </>}
        {view !== "agent" && <div className="as-page-heading"><div><span className="as-kicker">HARBOR ELECTRONICS</span>
          <h1>{title}</h1><p>{({ tickets: "Track requests and handoffs created in this demo.",
            customers: "Linked sample accounts for the support workspace.",
            orders: "Current order facts, retrieved through operational tools.",
            knowledge: "The store policies and product guides Atlas can retrieve.",
            history: "Real public conversations, kept separate from store policies and customer records.",
            evaluation: "Measured workflow checks and a historical summarization baseline.",
          } as Record<string, string>)[view]}</p></div></div>}
        {!workspace && view !== "agent" && <div className="as-empty"><Database size={28} />
          <h2>Connect the local support service</h2><p>Start the Atlas API to load this workspace.</p></div>}
        {workspace && ["tickets", "orders", "customers", "history"].includes(view) &&
          <label className="as-search"><Search size={17} /><input aria-label={`Search ${title}`}
            placeholder={`Search ${title?.toLowerCase()}…`} value={search}
            onChange={(event) => { setSearch(event.target.value); setCaseLimit(25); }} /></label>}
        {workspace && view === "tickets" && <>
          <div className="as-section-note"><Inbox size={16} />{workspace.tickets.length} requests saved
            <span>Demo requests only · no emails or payments sent</span></div>
          {!ticketItems.length ? <div className="as-empty"><Inbox size={32} />
            <h2>{search ? "No matching tickets" : "The queue is clear"}</h2>
            <p>Return drafts and specialist handoffs will appear here.</p>
            <button className="as-primary" onClick={() => navigate("agent")}>Open support agent<ArrowRight size={15} /></button>
          </div> : <div className="as-ticket-list">{ticketItems.map((item) =>
            <article className="as-ticket" key={item.id}><span className="as-ticket-icon"><Inbox size={20} /></span>
              <div><small>{item.id} · {item.order_id ?? "General request"}</small>
                <h2>{item.summary}</h2><p>{workspace.customers.find((c) => c.id === item.customer_id)?.name}
                  <span> · {item.kind === "return" ? "Return request" : "Specialist handoff"}</span></p></div>
              <div><Status value={item.status} />{item.status === "draft" &&
                <button className="as-secondary" disabled={!!confirming}
                  onClick={() => void confirm(item)}>Submit for review</button>}</div></article>)}</div>}
        </>}
        {workspace && view === "customers" && <div className="as-customer-grid">{workspace.customers
          .filter((item) => `${item.name} ${item.id} ${item.email}`.toLowerCase().includes(search.toLowerCase()))
          .map((item) => <article className="as-customer-card" key={item.id}>
            <span className="as-customer-avatar">{item.name.split(" ").map((s) => s[0]).join("")}</span>
            <h2>{item.name}</h2><p>{item.email}</p><small>{item.id} · Synthetic account</small>
            <div><span>{workspace.orders.filter((o) => o.customer_id === item.id).length} orders</span>
              <button className="as-icon" aria-label={`Help ${item.name}`} onClick={() => {
                setCustomer(item.id); setOrder(workspace.orders.find((o) => o.customer_id === item.id)?.id ?? "");
                setRuns([]); navigate("agent");
              }}><ArrowRight size={18} /></button></div></article>)}</div>}
        {workspace && view === "orders" && <div className="as-table-wrap"><table><thead><tr>
          <th>Order / product</th><th>Customer</th><th>Status</th><th>Delivery</th><th>Value</th><th />
        </tr></thead><tbody>{workspace.orders.filter((item) =>
          `${item.id} ${item.product} ${item.customer_id}`.toLowerCase().includes(search.toLowerCase()))
          .map((item) => <tr key={item.id}><td><strong>{item.id}</strong><small>{item.product}</small></td>
            <td>{workspace.customers.find((c) => c.id === item.customer_id)?.name}</td>
            <td><Status value={item.status} /></td><td>{item.delivered_at ?? item.estimated_delivery}
              <small>{item.delivered_at ? "Delivered" : "Estimated"}</small></td>
            <td>₱{item.amount.toLocaleString("en-PH")}</td><td><button className="as-icon"
              aria-label={`Investigate ${item.id}`} onClick={() => {
                setCustomer(item.customer_id); setOrder(item.id); setRuns([]); navigate("agent");
              }}><ArrowRight size={17} /></button></td></tr>)}</tbody></table></div>}
        {workspace && view === "knowledge" && <>
          <div className="as-section-note"><ShieldCheck size={16} />Fictional store policies · Versioned demo content
            <span>Indexed separately from Northstar and historical cases</span></div>
          <div className="as-policy-grid">{workspace.policies.map((policy) =>
            <article className="as-policy" key={policy.id}><div><span><FileText size={22} /></span>
              <Status value="active" /></div><h2>{policy.title}</h2>
              <small>Version {policy.version} · Effective {policy.effective_date}</small>
              <p>{policy.text}</p></article>)}</div>
        </>}
        {workspace && view === "history" && <>
          <div className="as-section-note"><MessageSquareText size={16} />TweetSumm · Development split only
            <a href={workspace.dataset.source} target="_blank" rel="noreferrer">Dataset source ↗</a></div>
          {workspace.dataset.status === "not_imported" ? <div className="as-empty"><MessageSquareText size={30} />
            <h2>Historical dataset is not imported yet</h2>
            <p>The local importer reconstructs TweetSumm from the original Twitter dataset.</p></div> :
            <div className="as-history-layout"><div className="as-case-list">
              <small>{historical.length} development cases{search ? " matching your search" : " available"}</small>
              {historical.slice(0, caseLimit).map((record) => <button key={record.id}
                className={activeCase?.id === record.id ? "as-case-active" : ""}
                onClick={() => { setActiveCase(record); setSummary(""); }} disabled={summaryBusy}>
                <span>{record.messages.find((m) => m.role === "customer")?.text ?? "Support conversation"}</span>
                <small>{record.messages.length} messages · Historical example</small></button>)}
              {historical.length > caseLimit && <button className="as-secondary"
                onClick={() => setCaseLimit((limit) => limit + 25)}>Show more cases</button>}
              {!historical.length && <p className="as-mode-help">No development cases match your search.</p>}</div>
              <section className="as-case-detail">{activeCase ? <>
                <div className="as-panel-heading"><strong>Historical conversation</strong><Status value="read_only" /></div>
                <p className="as-history-notice">{activeCase.provenance}. This case is not linked to a Harbor account.</p>
                {activeCase.messages.map((item, index) => <div className={`as-history-message as-history-${item.role}`} key={index}>
                  <small>{item.role === "customer" ? "Customer" : "Original support agent"}</small><p>{item.text}</p></div>)}
                <div className="as-summary-section"><h2>Handoff summary comparison</h2>
                  <button className="as-secondary" disabled={summaryBusy} onClick={() => void summarize(activeCase)}>
                    {summaryBusy ? <Loader2 className="as-spin" size={15} /> : <FileText size={15} />}
                    Generate extractive baseline</button>
                  {summary && <div className="as-baseline"><small>EXTRACTIVE BASELINE · NO MODEL</small><p>{summary}</p></div>}
                  <details><summary>Human reference summaries</summary>{activeCase.reference_summaries.length ?
                    activeCase.reference_summaries.map((text, index) => <blockquote key={index}>{text}</blockquote>) :
                    <p>No human reference summary is available for this case.</p>}</details></div>
              </> : <div className="as-empty"><MessageSquareText size={30} /><h2>Explore a real support case</h2>
                <p>Select a conversation to inspect its messages and reference summaries.</p></div>}</section></div>}
        </>}
        {workspace && view === "evaluation" && <>
          <div className="as-eval-intro"><div><h2>Does the support workflow behave correctly?</h2>
            <p>Run isolated scenarios for returns, tracking, escalation, and customer access.</p></div>
            <button className="as-primary" onClick={() => void checkEvaluation()} disabled={evaluating}>
              {evaluating ? <Loader2 className="as-spin" size={16} /> : <Activity size={16} />}
              Run workflow checks</button></div>
          <div className="as-metric-grid"><div><small>Workflow checks</small>
            <strong>{evaluation?.status === "completed" ? `${evaluation.passed}/${evaluation.total}` : "Not run"}</strong>
            <span>Offline workflow · hashing retrieval</span></div><div><small>Historical split separation</small>
              <strong>{workspace.dataset.train} / {workspace.dataset.validation} / {workspace.dataset.test}</strong>
              <span>Development / validation / test</span></div><div><small>Summary word-overlap F1</small>
              <strong>{evaluation?.historical_summary?.word_overlap_f1 != null ?
                evaluation.historical_summary.word_overlap_f1.toFixed(3) : "Not run"}</strong>
              <span>Extractive baseline · {evaluation?.historical_summary?.test_cases ?? 0} held-out cases</span></div></div>
          {!!evaluation?.cases.length && <div className="as-table-wrap"><table><thead><tr>
            <th>Scenario</th><th>Expected</th><th>Observed</th><th>Result</th></tr></thead><tbody>
            {evaluation.cases.map((item) => <tr key={item.name}><td>{item.name}</td>
              <td>{readable(item.expected)}</td><td>{readable(item.actual)}</td>
              <td><Status value={item.passed ? "passed" : "failed"} /></td></tr>)}</tbody></table></div>}
          <div className="as-eval-note"><CircleHelp size={19} /><div><strong>What these results measure</strong>
            <p>The workflow checks measure the fixed offline baseline. Summary overlap measures shared words
              with human references; it does not establish factual accuracy.
              Gemini agent performance and a RAG comparison still need a separate benchmark.</p>
            <p>Evaluation uses disposable order databases. Held-out conversations are excluded from case browsing and RAG.</p></div></div>
        </>}
      </div>
    </main>
  </div>;
}
