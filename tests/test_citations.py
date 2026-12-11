from atlas.generation.citations import validate_citations
from atlas.models import Citation, GroundedAnswer


def test_validates_retrieved_authorized_citation(employee_chunk) -> None:
    answer = GroundedAnswer(
        state="answered",
        answer="Employees receive 10 sick-leave days.",
        citations=[Citation(chunk_id=employee_chunk.chunk_id)],
    )

    result = validate_citations(answer, [employee_chunk], ["employees"])

    assert result.valid
    assert result.errors == []


def test_rejects_fabricated_citation(employee_chunk) -> None:
    answer = GroundedAnswer(
        state="answered",
        answer="Employees receive unlimited leave.",
        citations=[Citation(chunk_id="invented-chunk")],
    )

    result = validate_citations(answer, [employee_chunk], ["employees"])

    assert not result.valid
    assert "Citation was not retrieved: invented-chunk" in result.errors


def test_rejects_unauthorized_citation(restricted_chunk) -> None:
    answer = GroundedAnswer(
        state="answered",
        answer="The rollback threshold is two percent.",
        citations=[Citation(chunk_id=restricted_chunk.chunk_id)],
    )

    result = validate_citations(answer, [restricted_chunk], ["finance"])

    assert not result.valid
    assert result.errors == [
        "Citation is not authorized: production-deployment-runbook-2026-p002-c001"
    ]


def test_rejects_fabricated_quote(employee_chunk) -> None:
    answer = GroundedAnswer(
        state="answered",
        answer="Employees receive unlimited leave.",
        citations=[Citation(chunk_id=employee_chunk.chunk_id, quote="Unlimited leave.")],
    )
    result = validate_citations(answer, [employee_chunk], ["employees"])
    assert not result.valid
    assert "quote is not in" in result.errors[0]


def test_conflicting_sources_require_citations(employee_chunk) -> None:
    answer = GroundedAnswer(state="conflicting_sources", answer="The sources disagree.")
    assert not validate_citations(answer, [employee_chunk], ["employees"]).valid


def test_abstentions_cannot_include_sources(employee_chunk) -> None:
    answer = GroundedAnswer(
        state="insufficient_evidence",
        answer="Not enough evidence.",
        citations=[Citation(chunk_id=employee_chunk.chunk_id)],
    )
    assert not validate_citations(answer, [employee_chunk], ["employees"]).valid
