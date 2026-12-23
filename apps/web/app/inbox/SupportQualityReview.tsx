"use client";

import { useState } from "react";
import { qualityChecks, type QualityReview } from "../store/quality";
import { shopRequest } from "../store/types";

const speaker = {customer:"Customer", assistant:"Harbor assistant", staff:"Staff"};

export function SupportQualityReview({sessionId, savedReview}: {
  sessionId: string;
  savedReview?: QualityReview;
}) {
  const [recentReview, setRecentReview] = useState<QualityReview>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const review = savedReview ?? recentReview;

  async function runReview() {
    setRunning(true);
    setError("");
    try {
      setRecentReview(await shopRequest<QualityReview>("review_quality",{sessionId}));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not review this case.");
    } finally {
      setRunning(false);
    }
  }

  return <section className="ops-card ops-quality" aria-label="Support quality review">
    <h2>Support quality review</h2>
    {review ? <>
      <p className="ops-quality-meta">
        {review.method === "rules" ? "Rule-based review" : review.findings.some(f=>f.origin) ? "Rules + AI review" : "AI review"} · {review.limitedTranscript ? "Latest " : ""}
        {review.messageCount} {review.messageCount === 1 ? "message" : "messages"} · {new Date(review.reviewedAt).toLocaleString("en-PH")}
      </p>
      {review.findings.length === 0 && <p>No issues flagged by this review.</p>}
      {review.findings.map((finding,index) => <article className="ops-quality-finding" key={index}>
        <h3>{qualityChecks[finding.category]}{finding.origin && (" · "+({rule:"Rule",model:"AI",both:"Rule + AI"}[finding.origin]))}</h3>
        <p>{finding.explanation}</p>
        <p><strong>Suggested next step</strong><br/>{finding.nextStep}</p>
        <details>
          <summary>View supporting evidence</summary>
          {finding.messages.map((message, i) => <blockquote key={i}>
            <strong>{speaker[message.role]}</strong>
            <p>{message.quote}</p>
          </blockquote>)}
          {finding.policy && <blockquote>
            <strong>{finding.policy.title}</strong>
            <p>{finding.policy.quote}</p>
          </blockquote>}
        </details>
      </article>)}
    </> : <>
      <p>Check this resolved case for unsupported promises, missed follow-ups, and policy mismatches.</p>
      <button type="button" disabled={running} onClick={() => void runReview()}>
        {running ? "Reviewing…" : "Run quality review"}
      </button>
      {error && <p className="hi-error" role="alert">{error}</p>}
    </>}
  </section>;
}
