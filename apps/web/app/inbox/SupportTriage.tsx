"use client";

import { useState } from "react";
import type { CaseBrief } from "../store/triage";
import { shopRequest } from "../store/types";

const speaker = {customer: "Customer", assistant: "Harbor assistant", staff: "Staff"};

export function SupportTriage({sessionId, version, canInsert, insertReply}: {
  sessionId: string;
  version: string;
  canInsert: boolean;
  insertReply: (text: string, policy: CaseBrief["policy"]) => void;
}) {
  const [result, setResult] = useState<{brief: CaseBrief; version: string}>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const brief = result?.version === version ? result.brief : undefined;

  async function prepare() {
    setRunning(true);
    setError("");
    try {
      const brief = await shopRequest<CaseBrief>("prepare_case_brief", {sessionId});
      setResult({brief, version});
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not prepare the case brief.");
    } finally {
      setRunning(false);
    }
  }

  return <section className="ops-triage" aria-label="Support triage">
    <div className="ops-triage-header">
      <h2>Case brief</h2>
      <button type="button" className="hi-action" disabled={running} onClick={() => void prepare()}>
        {running ? "Preparing…" : brief ? "Refresh brief" : "Prepare case brief"}
      </button>
    </div>
    {error && <p className="hi-error" role="alert">{error}</p>}
    {result && !brief && <p role="status">The case has changed. Prepare a new brief to review the latest details.</p>}
    {brief && <>
      <p className="ops-triage-method" role="status">{brief.method === "grok" ? "AI-assisted brief" : "Rule-based brief"}</p>
      <dl>
        <dt>Customer’s issue</dt>
        <dd><a href={`#case-message-${brief.issue.messageId}`}>“{brief.issue.quote}”</a></dd>
        {brief.lastReply && <>
          <dt>Latest reply</dt>
          <dd><a href={`#case-message-${brief.lastReply.messageId}`}>{speaker[brief.lastReply.role]}: “{brief.lastReply.quote}”</a></dd>
        </>}
        {!!brief.facts.length && <>
          <dt>Verified in Atlas</dt>
          <dd><ul>{brief.facts.map(fact => <li key={fact}>{fact}</li>)}</ul></dd>
        </>}
        {!!brief.missing.length && <>
          <dt>Still needed</dt>
          <dd><ul>{brief.missing.map(item => <li key={item}>{item}</li>)}</ul></dd>
        </>}
        <dt>Suggested next step</dt>
        <dd>{brief.nextStep}</dd>
      </dl>
      {brief.policy && <details>
        <summary>{brief.policy.title}</summary>
        <blockquote>{brief.policy.quote}</blockquote>
      </details>}
      <h3>Suggested reply</h3>
      <p>{brief.reply}</p>
      <button type="button" className="hi-action" disabled={running || !canInsert}
        onClick={() => insertReply(brief.reply, brief.policy)}>Use suggested reply</button>
      {!canInsert && <p className="ops-triage-method">Clear the reply box to use this suggestion.</p>}
    </>}
  </section>;
}
