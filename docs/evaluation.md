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
