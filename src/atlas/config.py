from functools import lru_cache
from pathlib import Path
from typing import Optional

from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_prefix="ATLAS_", extra="ignore", populate_by_name=True
    )

    environment: str = "development"
    api_host: str = "127.0.0.1"
    api_port: int = 8000
    api_cors_origins: list[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]
    chunks_path: Path = Path("data/processed/chunks.jsonl")
    pdf_upload_dir: Path = Path("data/uploads")
    pdf_max_upload_bytes: int = Field(default=20 * 1024 * 1024, ge=1)
    pdf_max_pages: int = Field(default=300, ge=1)
    knowledge_secret: SecretStr = SecretStr("")
    knowledge_db_path: Path = Path("data/knowledge/atlas-knowledge.sqlite3")
    employee_timezone: str = "Asia/Manila"
    employee_database_url: str = "sqlite:///data/knowledge/atlas-employee.sqlite3"
    employee_input_usd_per_million: Optional[float] = Field(default=None, ge=0)
    employee_output_usd_per_million: Optional[float] = Field(default=None, ge=0)
    employee_agent_max_steps: int = Field(default=6, ge=2, le=8)
    employee_agent_timeout_seconds: float = Field(default=90, ge=10, le=100)
    support_db_path: Path = Path("data/support/atlas-support.sqlite3")
    support_seed_path: Path = Path("data/support/store.json")
    support_policies_path: Path = Path("data/support/policies.json")
    support_history_path: Path = Path("data/support/historical.jsonl")
    support_agent_max_steps: int = Field(default=6, ge=2, le=8)
    eval_dataset_path: Path = Path("evals/datasets/golden_v1.jsonl")
    eval_results_path: Path = Path("evals/results")
    load_smoke_path: Path = Path("load/results/local_smoke.json")
    database_url: str = "postgresql+psycopg://atlas:atlas@localhost:5432/atlas"
    redis_url: str = "redis://localhost:6379/0"
    retrieval_mode: str = "local_hybrid"
    embedding_provider: str = "sentence_transformers"
    embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    embedding_dimensions: int = 384
    generation_provider: str = "extractive"
    generation_model: str = "gpt-5.6-sol"
    openai_api_key: SecretStr = Field(
        default=SecretStr(""),
        validation_alias=AliasChoices("OPENAI_API_KEY", "ATLAS_OPENAI_API_KEY"),
    )
    gemini_api_key: SecretStr = Field(
        default=SecretStr(""),
        validation_alias=AliasChoices("GEMINI_API_KEY", "ATLAS_GEMINI_API_KEY"),
    )
    generation_timeout_seconds: float = Field(default=45.0, gt=0, le=60)
    generation_max_output_tokens: int = Field(default=4096, ge=256, le=16000)
    generation_max_context_chars: int = Field(default=24000, ge=1, le=100000)
    generation_max_chunk_chars: int = Field(default=6000, ge=1, le=24000)
    retrieval_candidate_k: int = 20
    rrf_k: int = 60
    answer_min_lexical_score: float = 2.0
    answer_min_keyword_score: float = 0.02


@lru_cache
def get_settings() -> Settings:
    return Settings()
