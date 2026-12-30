"""Pydantic v2 schemas for Module 09 Experimental Data Management, Dataset Versioning & Provenance."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.core.dataset_utils import PROVENANCE_CATEGORIES

ProvenanceCategory = Literal[
    "published_experimental",
    "user_entered",
    "simulated",
    "ai_interpreted",
    "model_predicted",
]

MissingHandlingStrategy = Literal[
    "keep_and_flag",
    "exclude_rows_with_missing_required",
    "exclude_any_missing",
    "impute_column_mean",
    "impute_column_median",
    "impute_constant",
]

OutlierHandlingStrategy = Literal[
    "keep_and_flag",
    "exclude_flagged_outliers",
    "winsorize_to_fences",
]

DuplicateHandlingStrategy = Literal[
    "keep_all",
    "drop_exact_duplicates",
]

InvalidRowStrategy = Literal[
    "keep_and_flag",
    "exclude_invalid_rows",
]


class InvalidCombinationRule(BaseModel):
    id: str | None = Field(default=None, max_length=64)
    when: dict[str, str | list[str]]
    reason: str = Field(min_length=3, max_length=400)


class ProcessingConfigSpec(BaseModel):
    column_mapping: dict[str, str] = Field(default_factory=dict)
    unit_overrides: dict[str, str] = Field(default_factory=dict)
    invalid_combinations: list[InvalidCombinationRule] = Field(default_factory=list)
    normalize_units: bool = True
    missing_strategy: MissingHandlingStrategy = "keep_and_flag"
    column_missing_strategies: dict[str, MissingHandlingStrategy] = Field(default_factory=dict)
    impute_constants: dict[str, float | str] = Field(default_factory=dict)
    outlier_strategy: OutlierHandlingStrategy = "keep_and_flag"
    duplicate_strategy: DuplicateHandlingStrategy = "keep_all"
    invalid_row_strategy: InvalidRowStrategy = "keep_and_flag"
    row_overrides: dict[int, Literal["keep", "exclude"]] = Field(default_factory=dict)


class DatasetValidateRequest(BaseModel):
    version_id: UUID | None = None
    column_mapping: dict[str, str] = Field(default_factory=dict)
    unit_overrides: dict[str, str] = Field(default_factory=dict)
    invalid_combinations: list[InvalidCombinationRule] = Field(default_factory=list)
    allow_mixed_provenance: bool = False


class DatasetProcessVersionRequest(BaseModel):
    version_tag: str | None = Field(default=None, min_length=2, max_length=64)
    parent_version_id: UUID | None = None
    processing_config: ProcessingConfigSpec
    notes: str | None = Field(default=None, max_length=1000)


class DatasetVersionResponse(BaseModel):
    id: UUID
    dataset_id: UUID
    version_tag: str
    version_number: int
    version_kind: Literal["original", "processed"]
    parent_version_id: UUID | None
    is_immutable: bool
    sha256: str
    row_count: int
    schema_checksum: str | None
    storage_path: str | None
    column_mapping: dict[str, Any]
    validation_report: dict[str, Any]
    processing_config: dict[str, Any]
    processing_config_sha256: str | None
    transformation_history: list[dict[str, Any]]
    provenance_summary: dict[str, Any]
    metadata_json: dict[str, Any]
    created_by: UUID
    created_at: datetime


class DatasetResponse(BaseModel):
    id: UUID
    project_id: UUID
    created_by: UUID
    name: str
    source_name: str
    reaction_family: str | None
    license: str
    description: str | None
    original_filename: str | None
    original_storage_path: str | None
    original_sha256: str | None
    provenance_category: ProvenanceCategory
    default_column_mapping: dict[str, Any]
    is_archived: bool
    metadata_json: dict[str, Any]
    created_at: datetime
    versions: list[DatasetVersionResponse] = Field(default_factory=list)


class DatasetVersionRowsResponse(BaseModel):
    dataset_id: UUID
    version_id: UUID
    version_tag: str
    version_kind: str
    is_immutable: bool
    provenance_category: str
    provenance_counts: dict[str, int]
    total_rows: int
    rows: list[dict[str, Any]]


class DatasetReproducibilityResponse(BaseModel):
    dataset_id: UUID
    version_id: UUID
    version_tag: str
    reproducible: bool
    stored_sha256: str
    recomputed_sha256: str
    processing_config_sha256: str | None
    source_row_count: int
    processed_row_count: int


class ExperimentCreateRequest(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    hypothesis_version_id: UUID | None = None
    dataset_version_id: UUID | None = None
    provenance_category: ProvenanceCategory = "user_entered"
    status: Literal["planned", "in_progress", "completed", "cancelled"] = "planned"
    protocol_spec: dict[str, Any] = Field(default_factory=dict)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("provenance_category")
    @classmethod
    def check_provenance(cls, value: str) -> str:
        if value not in PROVENANCE_CATEGORIES:
            raise ValueError(f"Unsupported provenance_category '{value}'.")
        return value


class ExperimentResultCreateRequest(BaseModel):
    observed_yield_pct: float | None = Field(default=None, ge=-1000.0, le=1000.0)
    assay_type: str | None = Field(default=None, max_length=64)
    measurements: dict[str, Any] = Field(default_factory=dict)
    unit_overrides: dict[str, str] = Field(default_factory=dict)
    invalid_combinations: list[InvalidCombinationRule] = Field(default_factory=list)
    provenance_category: ProvenanceCategory | None = None
    dataset_version_id: UUID | None = None
    reaction_id: UUID | None = None
    source_reference: str | None = Field(default=None, max_length=500)
    notes: str | None = Field(default=None, max_length=2000)


class ExperimentResultResponse(BaseModel):
    id: UUID
    experiment_id: UUID
    reaction_id: UUID | None
    dataset_version_id: UUID | None
    recorded_by: UUID
    observed_yield_pct: float | None
    assay_type: str | None
    measurements: dict[str, Any]
    normalized_measurements: dict[str, Any]
    unit_normalizations: list[dict[str, Any]]
    validation_issues: list[dict[str, Any]]
    missing_fields: list[str]
    is_outlier: bool
    outlier_reasons: list[dict[str, Any]]
    evidence_type: str
    provenance_category: ProvenanceCategory
    source_reference: str | None
    notes: str | None
    recorded_at: datetime


class ExperimentResponse(BaseModel):
    id: UUID
    project_id: UUID
    hypothesis_version_id: UUID | None
    dataset_version_id: UUID | None
    created_by: UUID
    title: str
    protocol_spec: dict[str, Any]
    status: str
    provenance_category: ProvenanceCategory
    evidence_type: str
    schema_snapshot: dict[str, Any]
    notes: str | None
    approved_by: UUID | None
    approved_at: datetime | None
    created_at: datetime
    updated_at: datetime
    results: list[ExperimentResultResponse] = Field(default_factory=list)
