from datetime import date

from atlas.models import Chunk
from atlas.retrieval.lexical import LexicalRetriever


def test_retrieval_enforces_acl(employee_chunk, restricted_chunk) -> None:
    retriever = LexicalRetriever([employee_chunk, restricted_chunk])

    results = retriever.search("production rollback error rate", ["finance"])

    assert results == []


def test_retrieval_finds_relevant_employee_policy(employee_chunk, restricted_chunk) -> None:
    retriever = LexicalRetriever([restricted_chunk, employee_chunk])

    results = retriever.search("paid sick leave days", ["employees"])

    assert results[0].chunk.chunk_id == employee_chunk.chunk_id


def test_retrieval_excludes_superseded_documents(employee_chunk) -> None:
    old_chunk = Chunk(
        chunk_id="employee-handbook-2025-p001-c001",
        document_id="employee-handbook-2025",
        title="Employee Handbook",
        version="2025.1",
        effective_date=date(2025, 1, 1),
        status="superseded",
        page_number=1,
        chunk_index=1,
        text="Employees received eight sick leave days.",
        allowed_groups=["employees"],
        source_path="employee-handbook-2025.pdf",
    )
    retriever = LexicalRetriever([old_chunk, employee_chunk])

    results = retriever.search("sick leave days", ["employees"])

    assert [result.chunk.document_id for result in results] == ["employee-handbook-2026"]
