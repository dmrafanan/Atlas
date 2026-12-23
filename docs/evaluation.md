# Evaluation Design

## Why evaluation starts before generation

An answer model cannot reliably compensate for missing evidence. Atlas therefore
measures whether the retriever finds the correct document and page before scoring
answer quality.

## Gold case format

Each JSONL case contains:

- A stable case identifier
- The user question
- Expected answer or expected refusal
- Relevant document IDs and pages
- Required user groups
- Category and difficulty

## Initial retrieval metrics

- Recall@1, Recall@3, and Recall@5
- Mean Reciprocal Rank
- Per-category recall
- Access-control leakage count

A retrieved result is relevant when its document ID and page match any gold
document/page pair for the case.

## Later generation metrics

- Answer correctness
- Faithfulness to supplied evidence
- Citation precision and recall
- Claim citation coverage
- Refusal precision and recall
- Conflict-detection accuracy
- Human usefulness rating

## Implemented answer baseline metrics

The deterministic answer evaluator currently records:

- Answer-versus-refusal state accuracy
- Refusal recall
- Citation precision
- Citation recall
- Answer/reference token F1

Results are stored separately for the local and PostgreSQL hybrid pipelines.
Token F1 is a transparent lexical baseline, not a substitute for expert review or
model-graded semantic correctness.

## Semantic retrieval comparison

`semantic_v1.jsonl` contains six paraphrased evidence questions and two ACL-denied
questions. It includes vocabulary substitutions such as vacation/annual leave,
hotel/lodging, broadband/internet stipend, and reverted/rollback. The two denied
cases are excluded from recall averages and still checked for ACL leakage.

Measured locally with the real `all-MiniLM-L6-v2` model:

| Dataset and pipeline | Recall@1 | Recall@5 | MRR | ACL leakage |
|---|---:|---:|---:|---:|
| Original golden set, semantic hybrid | 94.74% | 100% | 97.37% | 0 |
| Paraphrase set, BM25 | 16.67% | 33.33% | 27.78% | 0 |
| Paraphrase set, semantic hybrid | 50% | 100% | 69.44% | 0 |

These are small development datasets. The semantic hybrid improves candidate
recall, but does not place every correct passage first. The existing answer gate
retains 100% answer-state accuracy/refusal recall and 94.74% citation precision/
recall on the original golden set. It remains lexical and is not a test of
semantic paraphrase answering.

```bash
python -m atlas.cli evaluate --mode lexical --dataset evals/datasets/semantic_v1.jsonl \
  --name lexical_paraphrases
python -m atlas.cli evaluate --mode local_hybrid --dataset evals/datasets/semantic_v1.jsonl \
  --name semantic_paraphrases
make eval-hybrid
make eval-answers
ATLAS_RUN_SEMANTIC_TESTS=1 HF_HUB_OFFLINE=1 pytest tests/integration/test_semantic_retrieval.py
```

The last command requires an already cached model. Regular unit tests retain the
hashing baseline and do not require model downloads. Semantic integration tests
verify zero-overlap paraphrase retrieval, authorization, historical-version
filtering, and the FastAPI search route with the real model.

## Security and resilience regressions

The automated suite also verifies:

- caller queries cannot bypass document ACL filtering;
- instruction-like text retrieved from a document is not repeated as an answer;
- fabricated and unauthorized citation IDs are rejected;
- oversized requests are rejected before retrieval;
- missing corpus artifacts return a controlled service-unavailable response;
- malformed evaluation artifacts fail closed;
- the answer API preserves refusal and citation contracts under concurrent load.

`scripts/load_smoke.py` runs a repeatable concurrent check and writes the
measured result under `load/results/`. It is a development load smoke, not a
production capacity claim.

## Regression policy

Every retrieval configuration writes a named JSON result under `evals/results/`.
CI will eventually reject changes that reduce Recall@5 or introduce any
access-control leakage beyond defined thresholds.

## AI evaluations dashboard

Open `/evals` from the staff inbox or portfolio. The bundled snapshot contains synthetic cases only. Select a suite, run and optional comparison. Expand evidence for passages and tool records. Import adds reports to the current browser session. Export saves the selected run. The browser can run the eight resolution rules checks without a network call to a model.

From the repository root, use Node 22.15+ with TypeScript stripping and the Atlas Python environment with cached embeddings.

| Command | Work performed |
| --- | --- |
| `make eval-suite` | Runs the 14 support scenarios and two four-turn conversations three times each, the employee workflow and resolution rules. Checks for regressions. |
| `make eval-live` | Sends fictional scenarios to configured Grok, repeats each four-turn conversation twice, runs the employee and resolution review agents, then grades support replies. Uses paid Grok and Gemini API calls. |
| `make eval-dashboard` | Updates the local public snapshot and regression baseline from saved reports. Retains missing suites. Review changes before publishing. |
| `node --experimental-strip-types --test apps/web/tests/evals.test.mjs` | Checks validation, comparison, ticket evidence, consistency and resolution rules. |

Import `evals/results/dashboard.json` after a run. Raw reports remain local. Existing retrieval, answer and Gemini reports are historical unless separately refreshed. Employee dates use file modification times. The offline command reads any saved live results without contacting xAI. Configure `ATLAS_GENERATION_PROVIDER=grok`, `ATLAS_GENERATION_MODEL=grok-4.3` and private `XAI_API_KEY` and `GEMINI_API_KEY` values for live runs. The independent judge defaults to `gemini-3.5-flash-lite` and can be configured with `ATLAS_EVAL_JUDGE_MODEL`. Use `node --env-file-if-exists=.env --experimental-strip-types scripts/eval-report.mjs --judge --retry-errors --check-live` to retry unavailable grades for unchanged runs. Keep the key out of browser code. Only use the snapshot command with synthetic data.

### Reading the scores

- Support and dialogue require every turn and scenario assertion to pass. An intermediate tool error can fail a case even if the final handoff succeeds. Stability compares the outcome sequence and overall status across repeats. A consistent failure is still a failure.
- Resolution review uses exact category sets against eight labeled transcripts. A missing or extra category fails the case. The combined run uses the storefront's rules and verified Grok evidence. The rules-only and standalone model reports show what each reviewer found separately. The combined reviewer handles complete unanswered transcripts without a model call. The raw model run is diagnostic.
- Answer and dialogue quality use Gemini as an independent judge alongside Grok self-grades. Both see the same synthetic replies, tool evidence, expected outcomes and questions. Eight independent criteria cover faithfulness, hallucinations, semantic correctness, completeness, empathy, professionalism, clarity and helpfulness. Both judges may mark empathy N/A for neutral conversations. Those cases are excluded from the empathy denominator. Every applicable criterion must pass. The denominator excludes generation errors and cases without a reply. Hallucination flags are unverified model judgments per conversation. Inspect successful tool records before acting on them. Ticket matching checks only whether the identifier appears in a successful tool result up to that turn.
- Retrieval scores require the correct document and page in the top five on answerable cases. The answers suite requires correct refusal behavior and full citation precision and recall for answerable cases. Separate retrieval reports contain permission checks.
- A failed employee draft can prevent later confirmation checks. Skipped cases do not count as passes.
- The regression check uses the committed snapshot by suite, model, case and repeat. Missing cases, lost passes, new failed checks and new errors on previously completed cases fail the command. Known failures remain visible. Use `node --experimental-strip-types scripts/eval-report.mjs --strict` to require every loaded case to pass, including historical reports. A new model label requires deliberate baseline review.
