CREATE TABLE IF NOT EXISTS atlas_documents (
    document_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    version TEXT NOT NULL,
    effective_date DATE NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'superseded')),
    allowed_groups TEXT[] NOT NULL,
    source_path TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS atlas_chunks (
    chunk_id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL
        REFERENCES atlas_documents(document_id)
        ON DELETE CASCADE,
    page_number INTEGER NOT NULL CHECK (page_number > 0),
    chunk_index INTEGER NOT NULL CHECK (chunk_index > 0),
    text TEXT NOT NULL,
    embedding VECTOR(384) NOT NULL,
    embedding_model TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    search_vector TSVECTOR GENERATED ALWAYS AS (
        to_tsvector('english', text)
    ) STORED,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS atlas_documents_allowed_groups_idx
    ON atlas_documents USING GIN (allowed_groups);

CREATE INDEX IF NOT EXISTS atlas_chunks_document_idx
    ON atlas_chunks (document_id);

CREATE INDEX IF NOT EXISTS atlas_chunks_search_vector_idx
    ON atlas_chunks USING GIN (search_vector);

CREATE INDEX IF NOT EXISTS atlas_chunks_embedding_hnsw_idx
    ON atlas_chunks USING HNSW (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);


-- Backend-only tables: deny direct Supabase Data API access even if schema grants exist.
-- Retrieval uses the trusted server connection plus signed, server-resolved groups.
ALTER TABLE atlas_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas_chunks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON atlas_documents, atlas_chunks FROM PUBLIC;
