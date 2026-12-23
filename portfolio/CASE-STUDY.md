# Atlas Customer Services

**A customer support agent that turns questions into verified, reviewable actions.**

Daniel Marco Rafanan · AI engineering / full-stack development · October 2026

The current application uses Grok through the xAI Responses API. The October
architecture and measured results below describe the earlier Gemini release.
Running the current benchmark produces a separate Grok report.

## The problem

A support assistant needs more than a plausible answer. It must find the current
policy, verify the customer's order, recognize when details are missing, and keep
track of what actually happened. A fluent response is not evidence that a return
was created or that a customer owns an order.

I built Atlas around that distinction. The fictional Harbor Electronics workspace
combines hybrid retrieval, a Gemini tool planner, scoped operational tools, and
persistent support conversations. All customers, orders, and store policies in the
interactive commerce demo are synthetic.

## What I implemented

- A React and TypeScript support workspace with customer and order context,
  conversations, tickets, policy evidence, and evaluation views.
- A Python / FastAPI service with an application-managed Gemini tool dispatcher.
- BM25 and local MiniLM semantic retrieval fused with reciprocal-rank fusion.
- Separate order lookup, policy search, return-draft, and specialist-handoff tools.
- SQLite persistence for cases, messages, actions, and completed-request replay.
- Structured policy answers with numbered citations and exact-quote validation.
- Isolated synthetic benchmarks, regression tests, and a browser-only portfolio replay.

The original enterprise knowledge assistant remains at `/knowledge`. It includes
page-aware PDF ingestion, a PostgreSQL / pgvector retrieval option, source-PDF
links, document-version filtering, and retrieval evaluation. The support demo's
operational records use SQLite; the support benchmark does not measure PostgreSQL.

## A representative conversation

1. The customer reports broken headphones and asks for a return.
2. Atlas asks for the missing order reference.
3. The customer replies with only `ORD-1001`.
4. Atlas continues the same case, verifies ownership and delivery, retrieves the
   returns policy, and prepares a return draft with a cited policy answer.
5. A separate confirmation moves the draft to pending staff review.
6. Reopening the case restores its conversation and current action status.

Confirmation never issues a refund or contacts a real merchant. The model cannot
approve payments, change inventory, or communicate with carriers through this demo.

## Architecture and decisions

```mermaid
flowchart LR
    UI[Support workspace] --> CASE[Persisted case and bounded recent context]
    CASE --> PLAN[Gemini tool planner]
    PLAN --> GUARD[Server tool constraints]
    GUARD --> ORDER[Scoped SQLite order lookup]
    GUARD --> RAG[BM25 + MiniLM policy retrieval]
    GUARD --> ACTION[Return draft or specialist ticket]
    RAG --> ANSWER[Bounded policy synthesis]
    ANSWER --> CITE[Quote and citation validation]
    ORDER --> SAVE[Persist response and tool results]
    ACTION --> SAVE
    CITE --> SAVE
    SAVE --> UI
```

**Separate current evidence from historical examples.** Store policies form their
own retrieval corpus. Operational facts come from order tools. Locally reconstructed
TweetSumm conversations are available for historical inspection and a separate
summary baseline; they are not current policy, order evidence, or model context.
Their raw text is excluded from the public release.

**Let the model plan, and let the application enforce.** Every order lookup checks
customer ownership. Return preparation requires a verified order, a reason, current
returns evidence, and eligibility. Unsafe-product reports require specialist review.
The model receives bounded context and chooses schema-validated tool decisions.

**Persist the case, not just the chat bubble.** A short reply can continue a pending
return. Stable request IDs replay a completed result without another model call or
duplicate action. Confirmation updates the saved ticket state visible after reload.

**Make evidence inspectable without overstating it.** The server checks that a cited
chunk was retrieved and that the quote exists in its supplied context. That does
not prove semantic entailment of every generated claim. Human answer review remains
necessary for a stronger correctness claim.

## Measured results and failure analysis

The versioned `support_v1` dataset contains 14 synthetic development scenarios,
including multi-turn returns, expired returns, tracking, overdue shipments,
customer-scope rejection, unsafe products, unsupported policy, and instruction
injection. Each scenario uses a disposable operations database. Cases check action
outcomes, required and forbidden tools, citation membership, replay, and persistence.

| Measurement | Initial live run | Verification run | Offline comparison |
|---|---:|---:|---:|
| Scenarios passing every assertion | 7/14 | 6/14 | 13/14 |
| Scenario median latency | 13.67 s | 0.98 s | 0.01 s |
| Scenario p95 latency | 51.07 s | 11.57 s | 6.03 s |
| Successful model responses with token metadata | 29 | 19 | 0 |
| Reported tokens | 24,184 | 16,723 | 0 |

**The live scores are operational run outcomes, not a clean estimate of model
accuracy.** Several cases were interrupted by provider failures or timeouts. The
verification run contains six passing scenarios and eight incomplete scenarios,
including one completed handoff whose policy summary was unavailable. A fast
provider rejection contributes to the reported latency; the lower second-run
median is not a speed improvement. The two scope-rejection scenarios are enforced
before a model request. Reports preserve every case and assertion.

The initial run exposed a recovery bug: a handoff attempted before retrieving
policy evidence was marked as a repeated tool when retried after retrieval. I
changed repeat prevention to apply only to successful tool calls, strengthened the
planner's prerequisite instructions, and added a regression verifying the failed
attempt can recover without duplicate tickets. Successful repeats still stop.

The offline baseline's failure is different: an unsupported cryptocurrency-policy
question receives a returns excerpt. This demonstrates the limit of lexical
answer selection even when retrieval and citation membership are valid. The
benchmark retains this failure rather than treating a valid citation as a correct
answer.

For observed successful responses, paid-equivalent token estimates were $0.010969
in the initial run and $0.007133 in the verification run. These are **observed-usage
subtotals**, not actual bills or complete run costs: failed calls may lack usage.
The estimates use Standard text rates of $0.30 per million input tokens and $2.50
per million output tokens including thinking, checked on 2026-10-27 against
[Google's pricing page](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite).
The configured project's actual billing tier was not verified.

These are small, synthetic development measurements. They do not establish broad
customer-support resolution accuracy, production throughput, or a RAG-only versus
agent comparison. No independent human semantic grading has been completed.

## Run the current benchmark

```bash
python -m pip install -e '.[dev,rag]'
make corpus
make ingest
HF_HUB_OFFLINE=1 python -m atlas.support.benchmark \
  --output portfolio/evidence/workflow-benchmark.json
# Requires XAI_API_KEY and ATLAS_GENERATION_PROVIDER=grok. Sends synthetic data to xAI.
HF_HUB_OFFLINE=1 python -m atlas.support.benchmark --modes agent --live \
  --output portfolio/evidence/grok-benchmark.json
python -m pytest
```

`HF_HUB_OFFLINE=1` requires a cached MiniLM model. Remove it for the first model
download. API requests may consume the configured provider's quota. The benchmark
has no automatic retry or alternate-provider fallback.

The portfolio preview at `/portfolio` lets visitors replay selected, attributed
Gemini outputs and download both full reports. It never calls the private backend.
The complete local workspace is at `/support`; localhost `/` also opens it.

## Scope and next steps

Atlas is a local prototype. The customer selector supplies demo context; it is not
authentication. Support endpoints are restricted to local development. Shared
live deployment needs authoritative identity, server-enforced tenant isolation,
request budgets, and operational monitoring.

Next priorities are a paced, quota-aware live benchmark with provider-error
classification; repeated held-out tests; independent semantic answer review; and
an unsupported-question gate for the offline workflow. OCR, reranking, broader
commerce integrations, and production deployment are separate future work.

## Evidence

- [Initial live report](evidence/gemini-benchmark-initial.json)
- [Verification report](evidence/gemini-benchmark.json)
- [Offline comparison](evidence/workflow-benchmark.json)
- [Scenario dataset](../evals/datasets/support_v1.json)
- [Support implementation guide](../docs/customer-support.md)
- Updated narrated walkthrough: `output/portfolio-demo/Atlas-Customer-Support-Walkthrough.mp4`
