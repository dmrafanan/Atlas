from __future__ import annotations

from typing import Iterable, Sequence, Set

from atlas.models import Chunk, CitationValidationResult, GroundedAnswer


def validate_citations(
    answer: GroundedAnswer,
    retrieved_chunks: Sequence[Chunk],
    user_groups: Iterable[str],
) -> CitationValidationResult:
    errors = []
    chunks_by_id = {chunk.chunk_id: chunk for chunk in retrieved_chunks}
    group_set: Set[str] = set(user_groups)

    if answer.state in {"answered", "conflicting_sources"} and not answer.citations:
        errors.append("Answered responses require at least one citation")

    if answer.state in {"insufficient_evidence", "clarification_required"} and answer.citations:
        errors.append("Responses without evidence must not include citations")

    seen = set()
    for citation in answer.citations:
        if citation.chunk_id in seen:
            errors.append(f"Duplicate citation: {citation.chunk_id}")
            continue
        seen.add(citation.chunk_id)

        chunk = chunks_by_id.get(citation.chunk_id)
        if chunk is None:
            errors.append(f"Citation was not retrieved: {citation.chunk_id}")
            continue
        if citation.quote is not None:
            quote = " ".join(citation.quote.split())
            if not quote or quote not in " ".join(chunk.text.split()):
                errors.append(f"Citation quote is not in the retrieved chunk: {citation.chunk_id}")
        if not group_set.intersection(chunk.allowed_groups):
            errors.append(f"Citation is not authorized: {citation.chunk_id}")

    return CitationValidationResult(valid=not errors, errors=errors)
