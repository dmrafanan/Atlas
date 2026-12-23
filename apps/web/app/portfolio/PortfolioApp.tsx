"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowRight, ArrowUpRight, Check, ChevronRight, FileText,
  Headphones, Play, ShieldCheck, Workflow, X } from "lucide-react";
import type { Run } from "../support-client";
import "./portfolio.css";

type Turn = { query: string; result: Run | null; actual: string; checks: Record<string, boolean> };
type Scenario = { id: string; name: string; passed: boolean; turns: Turn[] };
type Summary = { passed: number; total: number; scenario_latency_p50_ms: number;
  scenario_latency_p95_ms: number; estimated_paid_equivalent_usd: number | null;
  model_responses: number; total_tokens: number; incomplete_scenarios?: number };
type Evidence = { completed_at: string; model: string; embedding: string;
  summaries: Record<string, Summary>; scenarios: Scenario[]; replays: Scenario[];
  workflow: Summary; limitations: string[]; dataset_sha256: string };
const toolNames: Record<string, string> = { lookup_order: "Verify order",
  search_knowledge: "Retrieve policies", prepare_return: "Prepare draft", handoff: "Specialist handoff" };

export function PortfolioApp() {
  const [data, setData] = useState<Evidence | null>(null);
  const [failed, setFailed] = useState(false);
  const [scenario, setScenario] = useState("recorded-followup");
  const [turnIndex, setTurnIndex] = useState(0);
  const [source, setSource] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/portfolio/evidence.json", { signal: controller.signal }).then((response) => {
      if (!response.ok) throw new Error("Evidence unavailable");
      return response.json() as Promise<Evidence>;
    }).then(setData).catch((error) => { if (error.name !== "AbortError") setFailed(true); });
    return () => controller.abort();
  }, []);
  const selected = data?.replays.find((s) => s.id === scenario) ?? data?.replays[0];
  const turns = selected?.turns.slice(0, turnIndex + 1) ?? [];
  const current = turns.at(-1)?.result;
  const agent = data?.summaries.agent;
  const quote = current?.sources.find((item) => item.chunk_id === source);
  return <div className="pf-page">
    <a className="pf-skip" href="#case-study">Skip to case study</a>
    <header className="pf-nav"><a className="pf-brand" href="/portfolio"><span>✳</span> atlas<span className="pf-brand-sub">CUSTOMER SERVICES</span></a>
      <nav aria-label="Portfolio navigation"><a href="#replay">Explore the demo</a><a href="#results">Results</a><a href="/evals">AI evaluations</a>
        <a href="/knowledge" className="pf-nav-link">Knowledge assistant <ArrowUpRight size={14} /></a></nav></header>
    <main id="case-study">
      <section className="pf-hero"><div className="pf-eyebrow"><span /> AI ENGINEERING · PORTFOLIO PROJECT</div>
        <div className="pf-hero-grid"><div><h1>From a customer’s<br />question to a<br /><em>verified next step.</em></h1>
          <p className="pf-lead">A support agent that retrieves the policy, checks the order, and prepares the next action—with evidence you can inspect.</p>
          <div className="pf-actions"><a className="pf-primary" href="#replay">Explore a recorded case <ArrowRight size={17} /></a>
            <a href="#walkthrough" className="pf-text-link"><Play size={15} /> Watch the walkthrough</a></div>
          <p className="pf-caption">Fictional Harbor Electronics store · Synthetic customers and orders</p></div>
          <div className="pf-hero-case"><div className="pf-case-top"><Headphones size={21} /><span>ONE CASE. A CLEAR NEXT STEP.</span><span className="pf-live">Recorded demo</span></div>
            <p className="pf-customer-line">“My headphones arrived broken.<br />Can I return them?”</p>
            <ol><li><span>01</span><div><strong>Check the purchase</strong><p>Order ownership and delivery verified.</p></div><Check size={16}/></li>
              <li><span>02</span><div><strong>Find the current policy</strong><p>Retrieve the return window and cite the passage.</p></div><FileText size={16}/></li>
              <li><span>03</span><div><strong>Prepare a return draft</strong><p>Confirmation comes before staff review.</p></div><ShieldCheck size={16}/></li></ol>
            <div className="pf-case-footer">A draft is a request. Refund approval stays with staff.</div></div></div>
        <a className="pf-scroll" href="#replay"><ArrowDown size={15}/> LOOK INSIDE THE SYSTEM</a></section>
      <section id="replay" className="pf-section"><div className="pf-section-heading"><div><span className="pf-label">01 / THE EXPERIENCE</span>
        <h2>Follow the evidence.<br />Then the action.</h2></div><p>Explore actual outputs from the local Gemini benchmark. This replay makes no model requests and creates no tickets.</p></div>
        <div className="pf-replay"><aside className="pf-scenarios"><h3>Choose a recorded scenario</h3>
          {data?.replays.map((s) => <button key={s.id} aria-pressed={selected?.id === s.id}
            onClick={() => { setScenario(s.id); setTurnIndex(0); setSource(""); }}>
            <span>{s.name}</span>{s.passed ? <Check size={14}/> : <X size={14}/>}</button>)}
          {!data && <p role="status">{failed ? "Recorded evidence could not load. Download the case study below." : "Loading recorded evidence…"}</p>}
          <div className="pf-replay-note"><ShieldCheck size={19}/><p>Recorded Gemini outputs<br />Synthetic data only<br />No live agent on this page</p></div></aside>
          <div className="pf-conversation"><div className="pf-replay-heading"><span>CASE REPLAY</span><strong>{selected?.name ?? "Loading case"}</strong>
            <span>{selected?.passed ? "Checks passed" : selected ? "Review finding" : ""}</span></div>
            <div className="pf-turns" aria-live="polite">{turns.map((turn, i) => <article key={`${selected?.id}-${i}`}>
              <div className="pf-bubble pf-user"><small>CUSTOMER · TURN {i+1}</small><p>{turn.query}</p></div>
              <div className="pf-bubble pf-assistant"><small>ATLAS · RECORDED GEMINI AGENT</small>
                <p>{turn.result?.answer ?? (turn.actual === "scope_rejected" ? "This order was not found for the selected demo customer. The server rejected the request before calling the model." : "This run did not complete. See the benchmark report.")}</p>
                {!!turn.result?.sources.length && <div className="pf-source-buttons">{turn.result.sources.map((s) => <button
                  key={s.chunk_id} onClick={() => setSource(s.chunk_id)} aria-expanded={source === s.chunk_id}>
                  <FileText size={13}/>{s.title} · v{s.version}</button>)}</div>}
                {turn.result?.return_draft && <div className="pf-draft"><ShieldCheck size={17}/><div><strong>Return draft recorded</strong><p>Awaiting separate confirmation. No refund issued.</p></div></div>}
                {turn.result?.ticket && <div className="pf-draft"><Workflow size={17}/><div><strong>Specialist ticket recorded</strong><p>Saved for staff review in the local demo.</p></div></div>}
                <details><summary>Inspect tool activity <ChevronRight size={13}/></summary>{turn.result?.steps.map((step, n) =>
                  <div className="pf-tool" key={n}><span>{step.status === "ok" ? "✓" : "!"}</span><strong>{toolNames[step.tool] ?? step.tool}</strong><small>{step.status}</small></div>)}
                  {!turn.result && <p>No tool call completed.</p>}</details>
              </div></article>)}</div>
            {quote && <aside className="pf-quote" aria-label="Retrieved policy passage"><button aria-label="Close policy passage" onClick={() => setSource("")}><X size={16}/></button>
              <small>CURRENT RETRIEVED POLICY · VERSION {quote.version}</small><h3>{quote.title}</h3><blockquote>{quote.quote}</blockquote></aside>}
            <div className="pf-replay-controls"><span>{turns.length} of {selected?.turns.length ?? 0} recorded turns</span>
              <button disabled={!selected || turnIndex + 1 >= selected.turns.length} onClick={() => { setTurnIndex(turnIndex + 1); setSource(""); }}>Continue recorded conversation <ArrowRight size={15}/></button>
              <button disabled={turnIndex === 0} onClick={() => {setTurnIndex(0); setSource("");}}>Restart</button></div></div></div>
      </section>
      <section className="pf-section pf-design"><div className="pf-section-heading"><div><span className="pf-label">02 / ENGINEERING DECISIONS</span><h2>Language models plan.<br />The application verifies.</h2></div><p>The core challenge was connecting generated language to operational actions without letting the model invent facts or bypass checks.</p></div>
        <div className="pf-pipeline" aria-label="System architecture">{["Customer request", "Saved case context", "Grok tool planner", "Verified tools + hybrid RAG", "Citation checks", "Saved answer + draft"].map((s,i) => <div key={s}><span>0{i+1}</span><strong>{s}</strong>{i < 5 && <ArrowRight size={16}/>}</div>)}</div>
        <div className="pf-decisions"><article><span>01</span><h3>Separate facts from policy</h3><p>Orders come from scoped SQLite tools. Current policy comes from BM25 and local semantic retrieval. Historical conversations stay outside both sources of truth.</p></article>
          <article><span>02</span><h3>Make actions reviewable</h3><p>The model selects bounded tools. The server checks ownership, return eligibility, and safety. A return starts as a draft and requires a separate confirmation.</p></article>
          <article><span>03</span><h3>Keep the case across turns</h3><p>Cases, messages, citations, and actions persist. Request IDs prevent a completed retry from creating another action or spending more model tokens.</p></article></div>
        <div className="pf-stack"><span>Python / FastAPI</span><span>Grok / xAI</span><span>BM25 + MiniLM</span><span>SQLite</span><span>PostgreSQL / pgvector option</span><span>React / TypeScript</span></div>
      </section>
      <section id="results" className="pf-section"><div className="pf-section-heading"><div><span className="pf-label">03 / MEASURED RESULTS</span><h2>Show the checks.<br />Keep the failures.</h2></div><p>These recorded Gemini runs predate the switch to Grok. They compare the earlier agent with a deterministic workflow on synthetic cases.</p></div>
        <div className="pf-metrics"><article><span>GEMINI AGENT</span><strong>{agent ? `${agent.passed}/${agent.total}` : "—"}</strong><p>Scenarios passing every assertion</p></article>
          <article><span>OFFLINE WORKFLOW</span><strong>{data ? `${data.workflow.passed}/${data.workflow.total}` : "—"}</strong><p>Same scenarios and assertions</p></article>
          <article><span>ALL ATTEMPTS: MEDIAN / P95</span><strong>{agent ? `${(agent.scenario_latency_p50_ms/1000).toFixed(1)} / ${(agent.scenario_latency_p95_ms/1000).toFixed(1)}s` : "—"}</strong><p>Includes fast provider failures and follow-ups</p></article></div>
        {agent && <p className="pf-run-note">{agent.incomplete_scenarios} of {agent.total} scenarios were incomplete because generation failed or a policy summary was unavailable. This is an operational run result, not a model-accuracy score. The initial run passed 7/14; both reports retain every finding.</p>}
        {agent && <p className="pf-measurement">{data?.model} · {agent.model_responses} model responses · {agent.total_tokens.toLocaleString()} reported tokens
          {agent.estimated_paid_equivalent_usd !== null ? ` · $${agent.estimated_paid_equivalent_usd.toFixed(4)} observed-usage paid-equivalent subtotal` : ""}. Failed calls may lack usage. Actual billing tier is unverified.</p>}
        <details className="pf-findings"><summary>Inspect scenario results and failed checks</summary><div className="pf-results-list">{data?.scenarios.map((s) => <div key={s.id}><strong>{s.name}</strong><span>{s.passed ? "Passed" : "Finding"}</span>
          {!s.passed && <p>{s.turns.flatMap(t => Object.entries(t.checks).filter(([,v])=>!v).map(([k])=>k.replaceAll("_"," "))).join("; ")}</p>}</div>)}</div></details>
        <div className="pf-limits"><h3>What these results establish</h3><p>Expected actions, ownership rejection, conversation persistence, replay behavior, and quote membership. A valid quote does not prove every generated claim is correct. Independent human grading, larger held-out tests, and production capacity testing remain future work.</p>
          <a href="/portfolio/benchmark.json" download>Download the full benchmark <ArrowDown size={14}/></a><a href="/portfolio/benchmark-initial.json" download>Download the initial run <ArrowDown size={14}/></a><a href="/portfolio/workflow-benchmark.json" download>Download the workflow comparison <ArrowDown size={14}/></a></div>
      </section>
      <section id="walkthrough" className="pf-section pf-walkthrough"><div><span className="pf-label">04 / WALKTHROUGH</span><h2>See the workspace<br />in action.</h2><p>A recorded walkthrough of the local prototype. Live generation, policy evidence, reviewable actions, and saved conversations.</p>
        <a href="/portfolio/case-study.md" download className="pf-primary">Read the case study <ArrowDown size={16}/></a></div>
        <video controls preload="none" poster="/portfolio/walkthrough-poster.jpg" aria-label="Atlas customer support walkthrough"><source src="/portfolio/walkthrough.mp4" type="video/mp4"/><track kind="captions" src="/portfolio/walkthrough.vtt" srcLang="en" label="English" default/>Your browser does not support this video.</video></section>
      <footer className="pf-footer"><a className="pf-brand" href="/portfolio">✳ atlas</a><p>Designed and built by Daniel Marco Rafanan.<br />Local prototype · Synthetic commerce · Explicit evaluation limits</p><a href="/support">Open local workspace <ArrowUpRight size={15}/></a></footer>
    </main>
  </div>;
}
