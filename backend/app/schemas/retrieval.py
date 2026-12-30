"""Pydantic v2 contracts for Module 07 semantic retrieval, embeddings, provenance, and evaluation."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field, model_validator


class EmbeddingCacheStatsResponse(BaseModel):
    hits: int = 0
    misses: int = 0
    entries: int = 0
    max_entries: int = 0
    ttl_seconds: int = 0


class EmbeddingModelInfoResponse(BaseModel):
    provider_name: str
    model_id: str
    dimensions: int
    max_seq_tokens: int
    license: str
    normalization: str
    query_instruction: str
    pgvector_operator: str
    pgvector_index: str
    runtime_dependencies: list[str]
    cache_stats: EmbeddingCacheStatsResponse


class IndexEmbeddingsRequest(BaseModel):
    paper_id: UUID | None = None
    resegment_oversized: bool = True
    force_reindex: bool = False


class IndexEmbeddingsResponse(BaseModel):
    project_id: UUID
    paper_id: UUID | None = None
    papers_scanned: int
    chunks_evaluated: int
    chunks_embedded: int
    chunks_skipped_cached: int
    cache_hits: int
    cache_misses: int
    embedding_model: str
    dimensions: int


class SemanticRetrievalRequest(BaseModel):
    query: str = Field(..., min_length=2, max_length=2000)
    paper_id: UUID | None = None
    section_titles: list[str] = Field(default_factory=list, max_length=20)
    page_min: int | None = Field(default=None, ge=1, le=5000)
    page_max: int | None = Field(default=None, ge=1, le=5000)
    publication_year_min: int | None = Field(default=None, ge=1900, le=2100)
    publication_year_max: int | None = Field(default=None, ge=1900, le=2100)
    finding_categories: list[str] = Field(default_factory=list, max_length=20)
    verification_statuses: list[str] = Field(default_factory=list, max_length=5)
    top_k: int = Field(default=8, ge=1, le=50)
    min_similarity: float = Field(default=0.25, ge=0.0, le=1.0)
    deduplicate: bool = True
    include_unverified_findings: bool = True

    @model_validator(mode="after")
    def validate_ranges(self) -> SemanticRetrievalRequest:
        self.query = " ".join(self.query.split()).strip()
        if len(self.query) < 2:
            raise ValueError("Query must contain at least 2 non-whitespace characters.")
        if self.page_min is not None and self.page_max is not None and self.page_max < self.page_min:
            raise ValueError("page_max must be greater than or equal to page_min.")
        if (
            self.publication_year_min is not None
            and self.publication_year_max is not None
            and self.publication_year_max < self.publication_year_min
        ):
            raise ValueError(
                "publication_year_max must be greater than or equal to publication_year_min."
            )
        self.section_titles = [s.strip() for s in self.section_titles if s.strip()]
        self.finding_categories = [c.strip() for c in self.finding_categories if c.strip()]
        self.verification_statuses = [v.strip() for v in self.verification_statuses if v.strip()]
        return self


class SourcePaperSummary(BaseModel):
    paper_id: UUID
    title: str
    doi: str | None = None
    doi_url: str | None = None
    authors: list[dict[str, Any]] = Field(default_factory=list)
    publication_year: int | None = None
    publication_date: str | None = None
    venue: str | None = None
    source_provider: str


class RetrievedFindingSummary(BaseModel):
    id: UUID
    category: str
    finding_text: str
    extracted_value: str | None = None
    unit: str | None = None
    page_num: int | None = None
    section_title: str | None = None
    evidence_text: str | None = None
    evidence_type: str
    is_ai_interpretation: bool = False
    confidence: float | None = None
    verification_status: str
    uncertainty_note: str | None = None


class EvidenceReferenceSummary(BaseModel):
    id: UUID
    hypothesis_id: UUID | None = None
    finding_id: UUID | None = None
    target_type: str
    support_stance: str
    rationale: str | None = None
    created_at: datetime


class ScoreBreakdownResponse(BaseModel):
    semantic_score: float
    lexical_score: float
    source_bonus: float
    section_adjustment: float
    retrieval_score: float


class RetrievedEvidenceItem(BaseModel):
    chunk_id: UUID
    relevant_text: str
    page_num: int
    chunk_index: int
    section_title: str
    source_paper: SourcePaperSummary
    doi: str | None = None
    semantic_score: float
    retrieval_score: float
    score_breakdown: ScoreBreakdownResponse
    extracted_findings: list[RetrievedFindingSummary] = Field(default_factory=list)
    evidence_references: list[EvidenceReferenceSummary] = Field(default_factory=list)
    embedding_model: str
    duplicate_sources_count: int = 1


class SemanticRetrievalResponse(BaseModel):
    project_id: UUID
    query: str
    paper_id: UUID | None = None
    top_k: int
    min_similarity: float
    embedding_model: str
    query_cache_hit: bool
    total_candidates_evaluated: int
    duplicates_removed: int
    results: list[RetrievedEvidenceItem] = Field(default_factory=list)


class RetrievalEvaluationRequest(BaseModel):
    k_values: list[int] = Field(default_factory=lambda: [1, 3, 5], min_length=1, max_length=5)
    include_per_query: bool = True

    @model_validator(mode="after")
    def validate_ks(self) -> RetrievalEvaluationRequest:
        cleaned = sorted({k for k in self.k_values if 1 <= k <= 20})
        if not cleaned:
            raise ValueError("k_values must include integers between 1 and 20.")
        self.k_values = cleaned
        return self


class PerQueryEvaluationSummary(BaseModel):
    query_id: str
    query: str
    retrieved_doc_ids: list[str]
    expected_doc_ids: list[str]
    precision_at_k: dict[int, float]
    recall_at_k: dict[int, float]
    reciprocal_rank: float
    ndcg_at_k: dict[int, float]


class RetrievalEvaluationResponse(BaseModel):
    dataset_name: str
    embedding_model: str
    corpus_size: int
    query_count: int
    k_values: list[int]
    mean_precision_at_k: dict[int, float]
    mean_recall_at_k: dict[int, float]
    hit_rate_at_k: dict[int, float]
    mean_reciprocal_rank: float
    mean_ndcg_at_k: dict[int, float]
    per_query: list[PerQueryEvaluationSummary] = Field(default_factory=list)
