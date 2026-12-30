"""Centralized environment-aware configuration for LABGENIUS backend."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal
from urllib.parse import urlparse

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

AppEnvironment = Literal["development", "staging", "production", "test"]


class Settings(BaseSettings):
    """Runtime settings loaded strictly from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: AppEnvironment = "development"
    app_version: str = "0.2.0"
    service_name: str = "labgenius-backend"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    log_format: Literal["json", "text"] = "json"

    # Runtime DB URL (Supabase Transaction Pooler :6543, IPv4, or local pgvector)
    database_url: SecretStr = Field(
        ...,
        description="SQLAlchemy psycopg3 URL targeting Supabase Transaction Pooler or local Postgres.",
    )
    # Migration DB URL (Supabase Session Pooler :5432, IPv4)
    direct_migration_database_url: SecretStr = Field(
        ...,
        description="SQLAlchemy psycopg3 URL targeting Supabase Session Pooler for Alembic DDL.",
    )

    db_pool_size: int = Field(default=5, ge=1, le=20)
    db_max_overflow: int = Field(default=5, ge=0, le=20)
    db_pool_timeout_s: int = Field(default=30, ge=5, le=120)

    # Free-tier Supabase storage safety thresholds (500 MB ceiling)
    db_warn_threshold_mb: int = Field(default=325, ge=50)
    db_hard_block_mb: int = Field(default=400, ge=100)

    # Supabase Auth JWT verification (JWKS preferred in production; never store service-role key)
    supabase_url: str = Field(..., description="Supabase project base URL.")
    supabase_anon_key: SecretStr = Field(
        default=SecretStr(""),
        description="Supabase public anon/publishable key for GoTrue auth flows.",
    )
    supabase_jwt_jwks_url: str = Field(
        default="",
        description="Supabase JWKS endpoint for RS256/ES256 verification.",
    )
    supabase_jwt_audience: str = "authenticated"
    supabase_jwt_issuer: str = ""
    supabase_jwt_secret: SecretStr | None = None
    auth_http_timeout_s: float = Field(default=10.0, ge=1.0, le=30.0)

    # Security & rate limiting defaults
    max_upload_size_bytes: int = Field(default=50 * 1024 * 1024, ge=1024)
    rate_limit_auth_per_min: int = Field(default=10, ge=1, le=300)
    rate_limit_api_per_min: int = Field(default=60, ge=1, le=1000)

    # Module 05 Literature API adapters (OpenAlex & Crossref)
    openalex_base_url: str = "https://api.openalex.org"
    crossref_base_url: str = "https://api.crossref.org"
    literature_contact_email: str = ""
    literature_http_timeout_s: float = Field(default=12.0, ge=1.0, le=60.0)
    literature_cache_ttl_s: int = Field(default=300, ge=0, le=86400)
    literature_cache_max_entries: int = Field(default=256, ge=16, le=4096)

    # Module 06 PDF Storage, PyMuPDF bounds, and Gemini Extraction
    supabase_storage_bucket: str = Field(default="labgenius-papers", min_length=3, max_length=63)
    storage_http_timeout_s: float = Field(default=20.0, ge=1.0, le=120.0)
    gemini_api_key: SecretStr | None = Field(
        default=None,
        description="Server-only Gemini API key. Never expose to frontend.",
    )
    gemini_model: str = Field(default="gemini-helium", min_length=3, max_length=80)
    gemini_http_timeout_s: float = Field(default=30.0, ge=2.0, le=120.0)
    pdf_max_pages: int = Field(default=80, ge=1, le=500)
    pdf_max_chunks_per_job: int = Field(default=40, ge=1, le=200)
    pdf_max_chars_per_batch: int = Field(default=24000, ge=2000, le=80000)
    pdf_job_max_attempts: int = Field(default=3, ge=1, le=10)

    # Module 07 Semantic Retrieval & Evidence Engine (BGE-small + pgvector)
    embedding_provider: Literal["bge_small"] = "bge_small"
    embedding_model_id: str = Field(default="BAAI/bge-small-en-v1.5", min_length=3, max_length=120)
    embedding_dimension: int = Field(default=384, ge=384, le=384)
    embedding_batch_size: int = Field(default=16, ge=1, le=128)
    embedding_cache_max_entries: int = Field(default=2048, ge=64, le=50000)
    embedding_cache_ttl_s: int = Field(default=3600, ge=0, le=86400)
    embedding_local_files_only: bool = False
    retrieval_chunk_max_chars: int = Field(default=1400, ge=300, le=2400)
    retrieval_chunk_overlap_chars: int = Field(default=160, ge=0, le=500)
    retrieval_default_top_k: int = Field(default=8, ge=1, le=50)
    retrieval_default_min_similarity: float = Field(default=0.25, ge=0.0, le=1.0)

    # Module 09 Experimental Data Management (CSV ingestion, versioning, provenance)
    supabase_datasets_bucket: str = Field(
        default="labgenius-datasets", min_length=3, max_length=63
    )
    dataset_max_csv_bytes: int = Field(default=10 * 1024 * 1024, ge=1024)
    dataset_max_rows: int = Field(default=10000, ge=10, le=200000)
    dataset_max_columns: int = Field(default=128, ge=2, le=512)

    # Module 10 Predictive Modelling & Bayesian Optimization
    modeling_max_rows: int = Field(default=5000, ge=5, le=100000)
    modeling_default_seed: int = Field(default=42, ge=0, le=2147483647)
    optimization_max_candidates: int = Field(default=2000, ge=20, le=50000)
    optimization_max_iterations: int = Field(default=50, ge=1, le=200)
    optimization_max_benchmark_trials: int = Field(default=10, ge=1, le=30)
    optimization_default_xi: float = Field(default=0.01, ge=0.0, le=10.0)

    # Module 11 LangGraph Research Workflow & Report Generation (PostgreSQL-backed, no Redis/Celery)
    workflow_max_nodes_per_step: int = Field(default=15, ge=1, le=30)
    workflow_max_attempts: int = Field(default=3, ge=1, le=10)
    workflow_lease_ttl_seconds: int = Field(default=120, ge=15, le=1800)
    workflow_max_optimization_cycles: int = Field(default=3, ge=1, le=10)
    report_max_evidence_items: int = Field(default=40, ge=5, le=200)

    # Explicit CORS allowlist (wildcards prohibited)
    cors_allowed_origins: str = "http://localhost:3000"
    cors_allow_credentials: bool = True

    @field_validator("cors_allowed_origins")
    @classmethod
    def validate_cors_origins(cls, value: str) -> str:
        origins = [item.strip() for item in value.split(",") if item.strip()]
        if not origins:
            raise ValueError("CORS_ALLOWED_ORIGINS must define at least one explicit origin.")
        for origin in origins:
            if "*" in origin:
                raise ValueError(
                    "Wildcard CORS ('*') is prohibited on authenticated /api/v1 endpoints."
                )
            parsed = urlparse(origin)
            if parsed.scheme not in ("http", "https") or not parsed.netloc:
                raise ValueError(f"Invalid CORS origin '{origin}'. Expected http(s)://host[:port].")
        return ",".join(origins)

    @field_validator("db_hard_block_mb")
    @classmethod
    def validate_thresholds(cls, value: int, info: object) -> int:
        data = getattr(info, "data", {})
        warn = data.get("db_warn_threshold_mb", 325)
        if value <= warn:
            raise ValueError("DB_HARD_BLOCK_MB must be strictly greater than DB_WARN_THRESHOLD_MB.")
        return value

    @model_validator(mode="after")
    def validate_environment_rules(self) -> Settings:
        if self.app_env == "production":
            for origin in self.cors_origins_list:
                parsed = urlparse(origin)
                if parsed.scheme != "https":
                    raise ValueError(
                        "Production CORS_ALLOWED_ORIGINS must use https:// origins exclusively."
                    )
                if parsed.hostname in ("localhost", "127.0.0.1"):
                    raise ValueError(
                        "Localhost origins are prohibited in production CORS_ALLOWED_ORIGINS."
                    )
        return self

    @property
    def cors_origins_list(self) -> list[str]:
        return [item.strip() for item in self.cors_allowed_origins.split(",") if item.strip()]

    @property
    def resolved_jwks_url(self) -> str:
        if self.supabase_jwt_jwks_url:
            return self.supabase_jwt_jwks_url
        return f"{self.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"

    @property
    def resolved_issuer(self) -> str:
        if self.supabase_jwt_issuer:
            return self.supabase_jwt_issuer
        return f"{self.supabase_url.rstrip('/')}/auth/v1"

    @property
    def docs_enabled(self) -> bool:
        return self.app_env != "production"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached singleton settings instance."""
    return Settings()
