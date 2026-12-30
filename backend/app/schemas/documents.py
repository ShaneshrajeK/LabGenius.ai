"""Pydantic v2 contracts for Module 06 PDF processing, provenance, and finding verification."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.core.pdf_utils import (
    EXTRACTION_CATEGORIES,
    normalize_extracted_unit,
    normalize_extracted_value,
)

ExtractionCategory = Literal[
    "reactants",
    "products",
    "catalysts",
    "solvents",
    "temperature",
    "pressure",
    "reaction_duration",
    "experimental_methodology",
    "reaction_yield",
    "limitations",
    "scientific_observations",
    "ai_interpretation",
]

VerificationStatus = Literal["pending", "approved", "rejected"]


class GeminiExtractedFindingItem(BaseModel):
    """Single structured scientific extraction item returned by an extraction provider."""

    category: ExtractionCategory
    finding_text: str = Field(..., min_length=3, max_length=2000)
    page_num: int = Field(..., ge=1, le=5000)
    section_title: str = Field(default="Body", min_length=1, max_length=200)
    evidence_text: str = Field(..., min_length=6, max_length=3000)
    extracted_value: str | None = Field(default=None, max_length=500)
    unit: str | None = Field(default=None, max_length=64)
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    uncertainty_note: str | None = Field(default=None, max_length=1000)
    is_ai_interpretation: bool = False
    structured_fields: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_no_fabricated_values(self) -> GeminiExtractedFindingItem:
        self.finding_text = " ".join(self.finding_text.split())
        self.evidence_text = " ".join(self.evidence_text.split())
        self.section_title = " ".join(self.section_title.split())[:200] or "Body"
        self.extracted_value = normalize_extracted_value(self.extracted_value)
        self.unit = normalize_extracted_unit(self.unit) if self.extracted_value is not None else None
        if self.category == "ai_interpretation":
            self.is_ai_interpretation = True
        if self.category not in EXTRACTION_CATEGORIES:
            raise ValueError(f"Unsupported extraction category '{self.category}'.")
        return self


class GeminiExtractionBatchOutput(BaseModel):
    """Structured batch output contract enforced on Gemini extraction responses."""

    findings: list[GeminiExtractedFindingItem] = Field(default_factory=list, max_length=80)
    batch_notes: str | None = Field(default=None, max_length=1000)


class DocumentJobResponse(BaseModel):
    """Database-backed resumable document job status and checkpoint telemetry."""

    id: UUID
    project_id: UUID
    paper_id: UUID
    created_by: UUID
    job_type: str
    idempotency_key: str
    status: str
    parser_engine: str | None = None
    attempt: int
    max_attempts: int
    progress_pct: int
    checkpoint: dict[str, Any] = Field(default_factory=dict)
    error_detail: dict[str, Any] | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    duplicate_reused: bool = False


class DocumentChunkResponse(BaseModel):
    """Page-anchored parsed text chunk for the Evidence Viewer."""

    id: UUID
    paper_id: UUID
    page_num: int
    chunk_index: int
    section_title: str | None = None
    content: str
    token_count: int
    created_at: datetime


class ExtractedFindingResponse(BaseModel):
    """Scientific finding with mandatory provenance and human verification fields."""

    id: UUID
    project_id: UUID
    paper_id: UUID
    chunk_id: UUID | None = None
    job_id: UUID | None = None
    category: str
    page_num: int | None = None
    section_title: str | None = None
    evidence_text: str | None = None
    extracted_value: str | None = None
    unit: str | None = None
    uncertainty_note: str | None = None
    finding_text: str
    structured_data: dict[str, Any] = Field(default_factory=dict)
    evidence_type: str
    is_ai_interpretation: bool = False
    confidence: float | None = None
    verification_status: str
    verification_note: str | None = None
    verified_by: UUID | None = None
    verified_at: datetime | None = None
    created_at: datetime


class PDFUploadPaperSummary(BaseModel):
    """Stored PDF metadata summary attached to a project."""

    paper_id: UUID
    project_id: UUID
    title: str
    doi: str | None = None
    storage_path: str | None = None
    mime_type: str
    file_size_bytes: int | None = None
    sha256: str
    page_count: int | None = None
    ocr_status: str | None = None
    ingest_status: str
    duplicate_paper_reused: bool = False


class PDFUploadAndJobResponse(BaseModel):
    """Combined response returned after validated PDF upload and job creation/execution."""

    paper: PDFUploadPaperSummary
    job: DocumentJobResponse
    findings_created: int = 0


class TriggerExtractionRequest(BaseModel):
    """Explicit request to run or resume scientific extraction on an uploaded PDF paper."""

    idempotency_key: str | None = Field(default=None, max_length=128)
    force_reprocess: bool = False


class FindingVerificationRequest(BaseModel):
    """Researcher verification decision on an extracted finding."""

    verification_status: VerificationStatus
    verification_note: str | None = Field(default=None, max_length=1000)
    corrected_value: str | None = Field(default=None, max_length=500)
    corrected_unit: str | None = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def validate_verification(self) -> FindingVerificationRequest:
        if self.verification_note is not None:
            cleaned = " ".join(self.verification_note.split()).strip()
            self.verification_note = cleaned or None
        if self.corrected_value is not None:
            self.corrected_value = normalize_extracted_value(self.corrected_value)
        if self.corrected_unit is not None:
            self.corrected_unit = normalize_extracted_unit(self.corrected_unit)
        return self
