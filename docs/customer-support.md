# Atlas customer support demo

## Data and screens

Atlas Customer Services is the fictional support provider. Harbor Electronics is
its first fictional client. The default `/` route opens the storefront; `/support` is the connected D1 staff workspace.
This document describes the preserved Python benchmark workspace at `/support/lab`.
`/knowledge` preserves the original Northstar enterprise RAG demo.

| Data | Storage | Screen | Role |
| --- | --- | --- | --- |
| Fictional policies and guides | `data/support/policies.json` | Knowledge base and retrieved evidence in Support agent | Current policy evidence, using Atlas hybrid retrieval |
| Synthetic customers and orders | Seed JSON and local SQLite | Customers, Orders, customer context | Operational facts; server tools verify order ownership |
| Return drafts and handoffs | Local SQLite tickets table | Tickets and agent results | Persistent simulated actions; confirmation submits a draft for human review |
| Real historical conversations | Ignored `historical.jsonl` with original split labels | Historical cases: development only | Case inspection and extractive handoff-summary baseline |
| Held-out conversations | Same local file, excluded by API | Aggregate counts and summary metrics in Evaluation | Test data, never policy evidence or agent context |

The demo clock is fixed at 2026-10-26 and displayed in the interface. Return
eligibility counts elapsed calendar days from delivery, including day 30. This
keeps scenarios reproducible. The store policies are fictional, not merchant or
legal commitments. The initial implementation supports one store and one item
per order, and does not support partial returns or real payment processing.

## Agent and baseline

`POST /v1/support/run` accepts a request, a demo customer, an optional order, and
`mode`: `agent` or `workflow`. Omit `case_id` to start a conversation; send the
returned `case_id` with each reply. Supply a stable `request_id` for retries.
Replaying a completed request returns its saved result without another model call,
message, or action; reusing its ID with a different payload is rejected. Only one
turn runs per case at a time. Failed turns can retry with the same request ID;
claims older than three minutes can recover after a worker crash.

Cases, customer/assistant messages, tool results, answers, and citations are saved
in the existing local SQLite database. `GET /v1/support/cases?customer_id=...`
lists that customer's cases; `GET /v1/support/cases/{id}?customer_id=...` restores
a conversation and current ticket statuses. The UI remembers the selected case,
offers **New case** and **Saved cases**, and retains an interrupted request for
retry in the current browser session. Schema additions happen automatically on
startup without replacing existing orders or tickets.

The server tracks the original issue, current intent, verified order, missing
details, prior unsafe-product reports, and related tickets. It asks for an order
reference and return reason only when needed, then continues the same case after
the reply. References supplied in messages are verified against the selected
customer. Both modes derive the reason from customer messages. A quoted request
to return an item, an order number or a simple acknowledgement cannot by itself
satisfy the reason requirement. A change of order clears the previous reason.
Grok receives bounded recent messages and case state. The server enforces the
lookup and policy prerequisites before drafting. General policy questions do
not require an order or authorize a return or specialist action.

For a reported unsafe product the server requires a policy search and specialist
handoff across short follow-ups. It attaches a later verified order number to
the existing open ticket when that ticket belongs exclusively to the case.
The policy generator receives a question about the completed action so it can
explain the applicable rule even when the latest reply is just an order number.
The model still has to support its answer with retrieved passages.

The Grok agent selects schema-validated structured tool decisions in a bounded
loop. It uses the existing configured native Grok endpoint. If Grok abstains
after a safety handoff, Atlas can display the exact escalation directive from
the retrieved product guide, labeled as a policy excerpt. This requires a
matching directive and citation validation. Other abstentions remain visible. This is an application-managed tool dispatcher, not the native Grok
function-calling wire format. The available tools are `lookup_order`,
`search_knowledge`, `prepare_return`, and `handoff`. The planner can also
`ask_customer` or finish. Clarification fields are restricted to an order reference
and issue description; customer-facing questions use server templates.
The server renders order and action claims from tool outputs. Search uses the
same local hybrid retrieval implementation as the original RAG, with a separate
support corpus and the configured embedding model. A separate bounded Grok
call writes a concise policy answer using only the current turn's retrieved
passages. Each factual segment must cite a supplied chunk and an exact supporting
quote. Numbered citations open the matching passage; all retrieved passages stay
available below the answer. Citation checks establish source/quote membership,
not semantic entailment. Unsupported questions receive insufficient-evidence
responses. The offline workflow provides a labeled extractive policy excerpt.

The offline workflow chooses tools with deterministic rules and is labeled as
such in the interface and evaluation. It is not presented as autonomous model
reasoning. Both paths enforce customer ownership, policy retrieval before return
preparation, a separate draft confirmation, repeat prevention, and run limits.
Tool planning ends after persisted return/handoff actions. Policy synthesis errors
are shown without hiding completed actions. Return drafts are unique per order;
handoffs are reused within a case for the same order, including across follow-ups.
Policy evidence and operational facts are refreshed each turn rather than treating
an old assistant answer as an authoritative source.

All support API routes require development mode, loopback client and host, and
an allowed local browser origin when present. A shared deployment needs real
authentication and tenant isolation. These local checks and the demo customer
selector are not production authentication. No external messages, purchases,
refunds, or carrier actions are performed.

## Historical dataset provenance

- TweetSumm authors' repository: https://github.com/guyfe/Tweetsumm
- Paper: https://aclanthology.org/2021.findings-emnlp.24/
- Original tweet data: https://www.kaggle.com/datasets/thoughtvector/customer-support-on-twitter

TweetSumm supplies conversation tweet references and human summaries; the
original `twcs.csv` supplies the text. The local importer joins the two and retains
the official train/validation/test assignments. In the current source files there
are 879/110/110 entries. Every referenced tweet must exist, and a conversation
cannot appear in multiple splits. Missing human summary annotations are skipped,
not invented. Common email addresses, handles, links, and long number strings are
redacted; this automated pass is not a guarantee that all personal information
has been removed. Further review is needed before displaying source text publicly.

TweetSumm's README specifies CDLA-Sharing-1.0 for its dataset; the original Twitter
dataset lists CC BY-NC-SA 4.0, and its publisher requests contact for commercial
applications and use of the full dataset. These are distinct source conditions.
Do not assume a repository code license grants unrestricted rights to tweet text.
The generated local manifest records both sources, annotation hashes, split
counts, and reuse notes. Reconstructed text, raw downloads, SQLite records, and
evaluation output are ignored and never copied into `apps/web/public`.

Citation requested by the TweetSumm authors:

Feigenblat, Guy; Gunasekara, Chulaka; Sznajder, Benjamin; Joshi, Sachindra;
Konopnicki, David; and Aharonov, Ranit. 2021. TWEETSUMM — A Dialog Summarization
Dataset for Customer Service. Findings of EMNLP 2021, pp. 245–260.

## Evaluation and limits

Use the Evaluation screen's **Run workflow checks** action, or run
`python -m atlas.support.evaluate`. Eight measured scenarios cover a valid
return, an expired return, tracking, a late delivery, human handoff, missing order
information, customer scope rejection, and an unsafe product. Each scenario uses
a disposable SQLite database, hashing embeddings, and the offline workflow. The
suite does not create tickets in the visible staff workspace.

The historical summary baseline takes the first customer message and the agent
message with the most words. The report measures best-reference word-overlap F1 against each test
case's human summaries. It is a lexical baseline, not a factual accuracy or
resolution metric. Held-out raw text and reference summaries are never returned
by the browsing or summary APIs.

Grok task completion, unsupported policy requests, broad injection resistance,
summarization quality, and a RAG-versus-agent comparison still need a dedicated
benchmark. Exact retrieved quotes and backend constraints do not prove semantic
correctness of every tool choice. Historical responses are past examples, not
current policy or proof of a demo customer's purchase.

## Portfolio development benchmark

Run `python -m atlas.support.benchmark` for the 14-scenario offline comparison.
Agent mode requires `--modes agent --live` and the configured Grok key. Both use
the same dataset, policy files, embeddings, assertions, and disposable databases.
Reports include scenario hashes, token metadata from successful responses, and
observed-usage cost estimates. They preserve failures and incomplete runs. See
`portfolio/CASE-STUDY.md` for the recorded outcomes and their limitations.

The original eight-scenario workflow screen remains unchanged. Its 8/8 result is
a separate baseline and must not be described as the live agent benchmark.
