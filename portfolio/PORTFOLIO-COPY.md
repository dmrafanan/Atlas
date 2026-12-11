# Project card

**Atlas Customer Services**

An AI support workspace combining hybrid RAG, a Gemini tool planner, verified order
tools, and persistent conversations. It prepares reviewable return drafts and
specialist handoffs, with cited policy evidence and reproducible evaluation.

**Stack:** Python, FastAPI, Gemini, sentence-transformers, BM25, SQLite, React,
TypeScript; PostgreSQL / pgvector available in the original knowledge assistant.

**Project status:** Working local prototype with a browser-only recorded preview.
Synthetic commerce data; current live benchmark includes provider interruptions.

# Resume bullet

Built a full-stack customer support prototype integrating hybrid retrieval,
schema-validated Gemini tool planning, scoped order lookup, persistent multi-turn
cases, idempotent request replay, and citation validation; developed a 14-scenario
benchmark that exposed agent-recovery and unsupported-answer failure modes.

# Interview talking points

- Why order facts, current policy, and historical examples use separate data paths.
- Which constraints the server enforces before any model-selected action.
- How a one-line follow-up continues a saved case without losing the original issue.
- Why quote validation helps traceability but does not establish semantic correctness.
- How the first benchmark changed the failed-tool recovery behavior.
- Why provider interruptions must be separated from task-quality failures.
