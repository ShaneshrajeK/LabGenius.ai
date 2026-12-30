"""Pydantic v2 request, Gemini output, and response schemas for hypothesis generation & versioning."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class HypothesisVariableSpec(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    role: Literal["independent", "dependent"]
    unit: str | None = Field(default=None, max_length=64)
    range_or_values: str | None = Field(default=None, max_length=240)
    rationale: str | None = Field(default=None, max_length=400)


class EvidenceCitationInput(BaseModel):
    ref_id: UUID
    target_type: Literal["finding", "reaction", "experiment_result"]
    rationale: str | None = Field(default=None, max_length=600)


class HypothesisGenerateRequest(BaseModel):
    """Inputs assembled from project context to generate an evidence-grounded hypothesis via Gemini."""

    question_id: UUID | None = None
    title_hint: str | None = Field(default=None, max_length=200)
    finding_ids: list[UUID] = Field(default_factory=list, max_length=30)
    reaction_ids: list[UUID] = Field(default_factory=list, max_length=20)
    experiment_result_ids: list[UUID] = Field(default_factory=list, max_length=20)
    chemical_ids: list[UUID] = Field(default_factory=list, max_length=20)
    additional_context: str | None = Field(default=None, max_length=2000)


class HypothesisCreateManualRequest(BaseModel):
    """Researcher-authored or revised hypothesis payload requiring traceable evidence references."""

    question_id: UUID | None = None
    title: str = Field(..., min_length=3, max_length=240)
    statement: str = Field(..., min_length=10, max_length=4000)
    falsification_criteria: str = Field(..., min_length=8, max_length=2000)
    rationale: str = Field(..., min_length=8, max_length=4000)
    independent_variables: list[HypothesisVariableSpec] = Field(..., min_length=1)
    dependent_variables: list[HypothesisVariableSpec] = Field(..., min_length=1)
    supporting_citations: list[EvidenceCitationInput] = Field(default_factory=list)
    contradictory_citations: list[EvidenceCitationInput] = Field(default_factory=list)
    ai_interpretations: list[str] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    unverified_claims: list[str] = Field(default_factory=list)
    proposed_validation_method: str = Field(..., min_length=8, max_length=2000)
    limitations: str = Field(..., min_length=8, max_length=2000)


class HypothesisRevisionRequest(BaseModel):
    """Creates a new immutable-capable version while preserving approved/rejected history."""

    statement: str = Field(..., min_length=10, max_length=4000)
    falsification_criteria: str = Field(..., min_length=8, max_length=2000)
    rationale: str = Field(..., min_length=8, max_length=4000)
    independent_variables: list[HypothesisVariableSpec] = Field(..., min_length=1)
    dependent_variables: list[HypothesisVariableSpec] = Field(..., min_length=1)
    supporting_citations: list[EvidenceCitationInput] = Field(default_factory=list)
    contradictory_citations: list[EvidenceCitationInput] = Field(default_factory=list)
    ai_interpretations: list[str] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    unverified_claims: list[str] = Field(default_factory=list)
    proposed_validation_method: str = Field(..., min_length=8, max_length=2000)
    limitations: str = Field(..., min_length=8, max_length=2000)


class HypothesisReviewRequest(BaseModel):
    """Researcher approval or rejection decision applied to a specific hypothesis version."""

    decision: Literal["approved", "rejected"]
    review_note: str | None = Field(default=None, max_length=1500)


class GeminiCitationItem(BaseModel):
    ref_id: str
    target_type: Literal["finding", "reaction", "experiment_result"]
    rationale: str


class GeminiHypothesisDraftOutput(BaseModel):
    """Strict structured JSON contract returned by Gemini hypothesis provider."""

    title: str = Field(..., min_length=3, max_length=240)
    statement: str = Field(..., min_length=10, max_length=4000)
    scientific_rationale: str = Field(..., min_length=10, max_length=4000)
    falsification_criteria: str = Field(..., min_length=8, max_length=2000)
    independent_variables: list[HypothesisVariableSpec] = Field(..., min_length=1)
    dependent_variables: list[HypothesisVariableSpec] = Field(..., min_length=1)
    supporting_evidence_refs: list[GeminiCitationItem] = Field(default_factory=list)
    contradictory_evidence_refs: list[GeminiCitationItem] = Field(default_factory=list)
    ai_interpretations: list[str] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    unverified_claims: list[str] = Field(default_factory=list)
    proposed_validation_method: str = Field(..., min_length=8, max_length=2000)
    limitations: str = Field(..., min_length=8, max_length=2000)

    @field_validator("title", "statement", "scientific_rationale", "falsification_criteria")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        cleaned = " ".join(value.split()).strip()
        if not cleaned:
            raise ValueError("Generated field must not be blank.")
        return cleaned


class EvidenceReferenceDetailResponse(BaseModel):
    id: UUID
    hypothesis_id: UUID | None = None
    hypothesis_version_id: UUID | None = None
    finding_id: UUID | None = None
    reaction_id: UUID | None = None
    experiment_result_id: UUID | None = None
    target_type: str
    support_stance: str
    rationale: str | None = None
    created_at: datetime


class HypothesisVersionResponse(BaseModel):
    id: UUID
    hypothesis_id: UUID
    version_number: int
    statement: str
    falsification_criteria: str
    rationale: str | None = None
    independent_variables: list[dict[str, Any]] = Field(default_factory=list)
    dependent_variables: list[dict[str, Any]] = Field(default_factory=list)
    supporting_evidence: list[dict[str, Any]] = Field(default_factory=list)
    contradictory_evidence: list[dict[str, Any]] = Field(default_factory=list)
    direct_evidence_items: list[dict[str, Any]] = Field(default_factory=list)
    ai_interpretations: list[dict[str, Any]] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    unverified_claims: list[str] = Field(default_factory=list)
    proposed_validation_method: str | None = None
    limitations: str | None = None
    generation_context: dict[str, Any] = Field(default_factory=dict)
    approval_status: str
    reviewed_by: UUID | None = None
    reviewed_at: datetime | None = None
    review_note: str | None = None
    is_immutable: bool
    evidence_type: str
    evidence_references: list[EvidenceReferenceDetailResponse] = Field(default_factory=list)
    created_by: UUID
    created_at: datetime


class HypothesisResponse(BaseModel):
    id: UUID
    project_id: UUID
    question_id: UUID | None = None
    created_by: UUID
    title: str
    status: str
    current_version_number: int
    approved_version_id: UUID | None = None
    evidence_type: str
    versions: list[HypothesisVersionResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime
