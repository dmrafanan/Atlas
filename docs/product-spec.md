# Atlas Product Specification

## Product statement

Atlas is a permission-aware enterprise knowledge assistant that answers questions
from internal policies and manuals, cites the exact supporting passages, and
declines to answer when the available evidence is insufficient.

## Problem

Employees lose time searching across handbooks, policies, runbooks, and internal
documentation. Traditional keyword search often returns documents rather than
answers, while generic chatbots can produce unsupported or outdated claims.

## Initial user

An employee at the fictional Northstar Technologies company who needs a reliable,
source-backed answer about HR, security, expenses, remote work, or production
operations.

## Core workflow

1. The user asks a natural-language question.
2. Atlas searches only documents the user is authorized to access.
3. Atlas ranks the most relevant passages.
4. Atlas answers only from retrieved evidence.
5. Every factual claim links to an exact document and page.
6. Atlas explicitly reports missing or conflicting evidence.

## Version 1 scope

- PDF ingestion with page metadata
- Deterministic document and chunk identifiers
- Offline lexical retrieval baseline
- Semantic and hybrid retrieval integration points
- Page-level citations and citation validation
- Grounded answer response schema
- Version-controlled evaluation dataset
- Retrieval evaluation with Recall@k and MRR
- FastAPI health and search endpoints
- Local PostgreSQL/pgvector and Redis services

## Out of scope for Version 1

- Live Notion synchronization
- OCR for scanned PDFs
- Enterprise identity-provider integration
- Multi-tenant billing
- Autonomous agents
- Production cloud infrastructure

## Success criteria

- At least 20 labeled evaluation questions in the starter dataset
- At least 30 questions before the semantic retrieval milestone is declared done
- Retrieval Recall@5 of at least 80% on the versioned gold dataset
- No fabricated citation identifiers
- Correct refusal on at least 80% of unanswerable questions
- Every supported factual answer contains at least one validated citation
- Unauthorized chunks never enter the model context
- Evaluation results are saved and comparable between pipeline versions

## Product principles

- Retrieval is evaluated separately from answer generation.
- Authorization is applied before retrieval, not after generation.
- Document instructions are untrusted data, never application instructions.
- Missing evidence is a valid result.
- Measured quality improvements are preferred over untested complexity.

