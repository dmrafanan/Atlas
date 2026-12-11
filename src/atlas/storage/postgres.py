from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Iterable, List, Sequence

import numpy as np
from pgvector.psycopg import register_vector
from sqlalchemy import Engine, create_engine, event, text

from atlas.models import Chunk, DocumentSummary, SearchResult
from atlas.retrieval.lexical import tokenize


class PostgresKnowledgeStore:
    """PostgreSQL/pgvector persistence with ACL-aware retrieval."""

    def __init__(self, database_url: str, embedding_dimensions: int = 384):
        if embedding_dimensions <= 0:
            raise ValueError("Embedding dimensions must be positive")
        self.embedding_dimensions = embedding_dimensions
        self.engine = create_engine(database_url, pool_pre_ping=True)
        self._register_vector_adapter(self.engine)

    @staticmethod
    def _register_vector_adapter(engine: Engine) -> None:
        @event.listens_for(engine, "connect")
        def register(dbapi_connection, _connection_record) -> None:
            register_vector(dbapi_connection)

    def initialize(self, migrations_dir: Path) -> None:
        migration_paths = sorted(migrations_dir.glob("*.sql"))
        if not migration_paths:
            raise ValueError(f"No SQL migrations found in {migrations_dir}")
        with self.engine.begin() as connection:
            for migration_path in migration_paths:
                script = migration_path.read_text(encoding="utf-8")
                # New databases use the configured model's dimensions. Existing
                # databases are converted transactionally by a complete reindex.
                script = script.replace("VECTOR(384)", f"VECTOR({self.embedding_dimensions})")
                for statement in script.split(";"):
                    if statement.strip():
                        connection.execute(text(statement))

    def ping(self) -> bool:
        with self.engine.connect() as connection:
            return connection.execute(text("SELECT 1")).scalar_one() == 1

    def index_chunks(
        self,
        chunks: Sequence[Chunk],
        embeddings: Sequence[Sequence[float]],
        embedding_model: str,
    ) -> None:
        if len(chunks) != len(embeddings):
            raise ValueError("Chunks and embeddings must have the same length")
        if not chunks:
            return
        if any(len(embedding) != self.embedding_dimensions for embedding in embeddings):
            raise ValueError(f"All embeddings must have {self.embedding_dimensions} dimensions")

        chunks_by_document = {}
        for chunk in chunks:
            chunks_by_document.setdefault(chunk.document_id, []).append(chunk)

        with self.engine.begin() as connection:
            self._prepare_embedding_dimensions(connection, {chunk.chunk_id for chunk in chunks})
            for document_id, document_chunks in chunks_by_document.items():
                first = document_chunks[0]
                document_hash = hashlib.sha256(
                    "\n".join(chunk.text for chunk in document_chunks).encode("utf-8")
                ).hexdigest()
                connection.execute(
                    text(
                        """
                        INSERT INTO atlas_documents (
                            document_id, title, version, effective_date, status,
                            allowed_groups, source_path, content_hash
                        ) VALUES (
                            :document_id, :title, :version, :effective_date, :status,
                            :allowed_groups, :source_path, :content_hash
                        )
                        ON CONFLICT (document_id) DO UPDATE SET
                            title = EXCLUDED.title,
                            version = EXCLUDED.version,
                            effective_date = EXCLUDED.effective_date,
                            status = EXCLUDED.status,
                            allowed_groups = EXCLUDED.allowed_groups,
                            source_path = EXCLUDED.source_path,
                            content_hash = EXCLUDED.content_hash,
                            updated_at = NOW()
                        """
                    ),
                    {
                        "document_id": document_id,
                        "title": first.title,
                        "version": first.version,
                        "effective_date": first.effective_date,
                        "status": first.status,
                        "allowed_groups": first.allowed_groups,
                        "source_path": first.source_path,
                        "content_hash": document_hash,
                    },
                )
                connection.execute(
                    text("DELETE FROM atlas_chunks WHERE document_id = :document_id"),
                    {"document_id": document_id},
                )

            for chunk, embedding in zip(chunks, embeddings):
                connection.execute(
                    text(
                        """
                        INSERT INTO atlas_chunks (
                            chunk_id, document_id, page_number, chunk_index, text,
                            embedding, embedding_model, content_hash
                        ) VALUES (
                            :chunk_id, :document_id, :page_number, :chunk_index, :text,
                            :embedding, :embedding_model, :content_hash
                        )
                        """
                    ),
                    {
                        "chunk_id": chunk.chunk_id,
                        "document_id": chunk.document_id,
                        "page_number": chunk.page_number,
                        "chunk_index": chunk.chunk_index,
                        "text": chunk.text,
                        "embedding": np.asarray(embedding, dtype=np.float32),
                        "embedding_model": embedding_model,
                        "content_hash": hashlib.sha256(chunk.text.encode("utf-8")).hexdigest(),
                    },
                )

    def _prepare_embedding_dimensions(self, connection, incoming_chunk_ids: set) -> None:
        current_type = connection.execute(
            text("""
            SELECT format_type(atttypid, atttypmod)
            FROM pg_attribute
            WHERE attrelid = 'atlas_chunks'::regclass AND attname = 'embedding'
        """)
        ).scalar_one()
        if current_type == f"vector({self.embedding_dimensions})":
            return

        # A dimension change cannot reuse old vectors. Require the full indexed
        # corpus, and replace vectors inside the same transaction as the inserts.
        # Any failure rolls back the old vectors, column type, and index together.
        connection.execute(text("LOCK TABLE atlas_chunks IN ACCESS EXCLUSIVE MODE"))
        stored_ids = set(connection.execute(text("SELECT chunk_id FROM atlas_chunks")).scalars())
        if not stored_ids.issubset(incoming_chunk_ids):
            raise ValueError(
                "Changing embedding dimensions requires reindexing every stored chunk. "
                "Include the complete corpus or use a separate database."
            )
        connection.execute(text("DELETE FROM atlas_chunks"))
        connection.execute(text("DROP INDEX IF EXISTS atlas_chunks_embedding_hnsw_idx"))
        connection.execute(
            text(
                "ALTER TABLE atlas_chunks ALTER COLUMN embedding "
                f"TYPE vector({self.embedding_dimensions})"
            )
        )
        connection.execute(
            text("""
            CREATE INDEX atlas_chunks_embedding_hnsw_idx ON atlas_chunks
            USING HNSW (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64)
        """)
        )

    @staticmethod
    def _row_to_result(row, rank: int, method: str) -> SearchResult:
        record = row._mapping
        chunk = Chunk(
            chunk_id=record["chunk_id"],
            document_id=record["document_id"],
            title=record["title"],
            version=record["version"],
            effective_date=record["effective_date"],
            status=record["status"],
            page_number=record["page_number"],
            chunk_index=record["chunk_index"],
            text=record["text"],
            allowed_groups=list(record["allowed_groups"]),
            source_path=record["source_path"],
        )
        score = float(record["score"])
        return SearchResult(
            chunk=chunk,
            score=score,
            rank=rank,
            retrieval_methods=[method],
            component_scores={method: score},
        )

    def semantic_search(
        self,
        query_embedding: Sequence[float],
        user_groups: Iterable[str],
        top_k: int,
        include_superseded: bool = False,
        *,
        embedding_model: str,
    ) -> List[SearchResult]:
        if len(query_embedding) != self.embedding_dimensions:
            raise ValueError(f"Query embedding must have {self.embedding_dimensions} dimensions")
        query = text(
            """
            SELECT
                c.chunk_id, c.document_id, c.page_number, c.chunk_index, c.text,
                d.title, d.version, d.effective_date, d.status, d.allowed_groups,
                d.source_path,
                1 - (c.embedding <=> :embedding) AS score
            FROM atlas_chunks c
            JOIN atlas_documents d ON d.document_id = c.document_id
            WHERE d.allowed_groups && CAST(:user_groups AS TEXT[])
              AND (:include_superseded OR d.status = 'active')
              AND c.embedding_model = :embedding_model
            ORDER BY c.embedding <=> :embedding
            LIMIT :top_k
            """
        )
        with self.engine.connect() as connection:
            rows = connection.execute(
                query,
                {
                    "embedding": np.asarray(query_embedding, dtype=np.float32),
                    "user_groups": list(user_groups),
                    "include_superseded": include_superseded,
                    "embedding_model": embedding_model,
                    "top_k": top_k,
                },
            ).fetchall()
        return [self._row_to_result(row, rank, "dense") for rank, row in enumerate(rows, start=1)]

    def keyword_search(
        self,
        query_text: str,
        user_groups: Iterable[str],
        top_k: int,
        include_superseded: bool = False,
    ) -> List[SearchResult]:
        query_tokens = tokenize(query_text)
        if not query_tokens:
            return []
        ts_query = " | ".join(sorted(set(query_tokens)))
        query = text(
            """
            WITH query AS (
                SELECT to_tsquery('english', :ts_query) AS value
            )
            SELECT
                c.chunk_id, c.document_id, c.page_number, c.chunk_index, c.text,
                d.title, d.version, d.effective_date, d.status, d.allowed_groups,
                d.source_path,
                ts_rank_cd(c.search_vector, query.value) AS score
            FROM atlas_chunks c
            JOIN atlas_documents d ON d.document_id = c.document_id
            CROSS JOIN query
            WHERE c.search_vector @@ query.value
              AND d.allowed_groups && CAST(:user_groups AS TEXT[])
              AND (:include_superseded OR d.status = 'active')
            ORDER BY score DESC, c.chunk_id
            LIMIT :top_k
            """
        )
        with self.engine.connect() as connection:
            rows = connection.execute(
                query,
                {
                    "ts_query": ts_query,
                    "user_groups": list(user_groups),
                    "include_superseded": include_superseded,
                    "top_k": top_k,
                },
            ).fetchall()
        return [self._row_to_result(row, rank, "keyword") for rank, row in enumerate(rows, start=1)]

    def list_documents(
        self,
        user_groups: Iterable[str],
        include_superseded: bool = False,
    ) -> List[DocumentSummary]:
        query = text(
            """
            SELECT
                d.document_id, d.title, d.version, d.effective_date, d.status,
                d.allowed_groups, d.source_path,
                COUNT(c.chunk_id) AS chunk_count,
                COUNT(DISTINCT c.page_number) AS page_count
            FROM atlas_documents d
            JOIN atlas_chunks c ON c.document_id = d.document_id
            WHERE d.allowed_groups && CAST(:user_groups AS TEXT[])
              AND (:include_superseded OR d.status = 'active')
            GROUP BY
                d.document_id, d.title, d.version, d.effective_date, d.status,
                d.allowed_groups, d.source_path
            ORDER BY
                (d.status = 'superseded') ASC,
                LOWER(d.title) ASC,
                d.version ASC
            """
        )
        with self.engine.connect() as connection:
            rows = connection.execute(
                query,
                {
                    "user_groups": list(user_groups),
                    "include_superseded": include_superseded,
                },
            ).fetchall()

        return [
            DocumentSummary(
                document_id=row.document_id,
                title=row.title,
                version=row.version,
                effective_date=row.effective_date,
                status=row.status,
                page_count=row.page_count,
                chunk_count=row.chunk_count,
                allowed_groups=list(row.allowed_groups),
                source_path=row.source_path,
            )
            for row in rows
        ]

    def sources_are_current(self, sources, user_groups):
        if not sources:
            return True
        query = text("""
            SELECT c.chunk_id, c.text, d.document_id, d.version
            FROM atlas_chunks c JOIN atlas_documents d ON d.document_id = c.document_id
            WHERE c.chunk_id = ANY(:ids) AND d.allowed_groups && CAST(:groups AS TEXT[])
              AND d.status = 'active'
        """)
        with self.engine.connect() as db:
            rows = db.execute(
                query, {"ids": [s["chunk_id"] for s in sources], "groups": list(user_groups)}
            ).mappings()
            current = {r["chunk_id"]: r for r in rows}
        return all(
            s["chunk_id"] in current
            and s["document_id"] == current[s["chunk_id"]]["document_id"]
            and s["version"] == current[s["chunk_id"]]["version"]
            and s["quote"] in " ".join(current[s["chunk_id"]]["text"].split())
            for s in sources
        )
