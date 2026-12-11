from __future__ import annotations

import json
from datetime import date
from pathlib import Path

from atlas.ingestion.chunking import chunk_pages
from atlas.models import DocumentMetadata, PageText
from atlas.providers.embeddings import build_embedding_provider
from atlas.retrieval.hybrid import LocalHybridRetriever


def load_policies(path: Path) -> list:
    return json.loads(path.read_text(encoding="utf-8"))


def build_support_retriever(settings):
    # A separate corpus prevents enterprise documents or held-out conversations
    # from becoming customer-service policy evidence.
    chunks = []
    for policy in load_policies(settings.support_policies_path):
        metadata = DocumentMetadata(
            document_id=policy["id"], title=policy["title"], version=policy["version"],
            effective_date=date.fromisoformat(policy["effective_date"]),
            status="active", allowed_groups=["support"], source_path=str(
                settings.support_policies_path),
        )
        chunks.extend(chunk_pages(metadata, [PageText(page_number=1, text=policy["text"])]))
    embeddings = build_embedding_provider(
        settings.embedding_provider, settings.embedding_dimensions, settings.embedding_model,
    )
    return LocalHybridRetriever(chunks, embeddings, candidate_k=20, rrf_k=60)
