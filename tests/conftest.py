from datetime import date

import pytest
from pydantic import SecretStr

from atlas.config import get_settings
from atlas.models import Chunk


@pytest.fixture(autouse=True)
def offline_embedding_settings(monkeypatch):
    """Baseline regressions need no model download; semantic tests opt in explicitly."""
    settings = get_settings()
    monkeypatch.setattr(settings, "knowledge_secret", SecretStr(""))
    monkeypatch.setattr(settings, "generation_provider", "extractive")
    monkeypatch.setattr(settings, "embedding_provider", "hashing")
    monkeypatch.setattr(settings, "embedding_model", "hashing-v1")
    monkeypatch.setattr(settings, "embedding_dimensions", 256)


@pytest.fixture
def employee_chunk() -> Chunk:
    return Chunk(
        chunk_id="employee-handbook-2026-p002-c001",
        document_id="employee-handbook-2026",
        title="Employee Handbook",
        version="2026.1",
        effective_date=date(2026, 1, 1),
        status="active",
        page_number=2,
        chunk_index=1,
        text="Full-time employees receive 10 paid sick-leave days per calendar year.",
        allowed_groups=["employees", "hr"],
        source_path="employee-handbook-2026.pdf",
    )


@pytest.fixture
def restricted_chunk() -> Chunk:
    return Chunk(
        chunk_id="production-deployment-runbook-2026-p002-c001",
        document_id="production-deployment-runbook-2026",
        title="Production Deployment Runbook",
        version="2026.3",
        effective_date=date(2026, 4, 1),
        status="active",
        page_number=2,
        chunk_index=1,
        text="Begin rollback when service error rate exceeds two percent.",
        allowed_groups=["engineering", "sre"],
        source_path="production-deployment-runbook-2026.pdf",
    )
