"""Pydantic v2 schemas for research projects, configurable experiment schemas, questions, and history."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.core.schema_validation import (
    SchemaValidationError,
    default_experiment_schema,
    validate_experiment_schema,
    validate_experiment_variable,
)
from app.models.enums import DataClassification, ProjectVisibility

_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{2,79}$")
_VAR_KEY_RE = re.compile(r"^[a-z][a-z0-9_]{1,63}$")

VariableRole = Literal["independent", "dependent"]
VariableType = Literal["numerical", "categorical"]
ConstraintType = Literal["range_bound", "linear_sum", "exclusion", "conditional", "custom"]
QuestionStatus = Literal["open", "investigating", "answered", "deferred"]
ProjectStatus = Literal["active", "archived"]


class ExperimentVariableSpec(BaseModel):
    """Configurable independent or dependent variable specification."""

    key: str = Field(..., min_length=2, max_length=64)
    label: str = Field(..., min_length=2, max_length=120)
    role: VariableRole
    variable_type: VariableType
    unit: str | None = Field(default=None, max_length=40)
    required: bool = False
    min_value: float | None = None
    max_value: float | None = None
    allowed_values: list[str] | None = None
    description: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_variable_constraints(self) -> ExperimentVariableSpec:
        try:
            normalized = validate_experiment_variable(self.model_dump())
        except SchemaValidationError as exc:
            raise ValueError(str(exc)) from exc
        self.key = normalized["key"]
        self.label = normalized["label"]
        self.unit = normalized["unit"]
        self.min_value = normalized["min_value"]
        self.max_value = normalized["max_value"]
        self.allowed_values = normalized["allowed_values"]
        self.description = normalized["description"]
        return self


class ExperimentalConstraintSpec(BaseModel):
    """Declarative constraint rule bound to one or more declared variables."""

    id: str = Field(..., min_length=2, max_length=64)
    name: str = Field(..., min_length=2, max_length=120)
    constraint_type: ConstraintType = "custom"
    expression: str = Field(..., min_length=3, max_length=500)
    variable_keys: list[str] = Field(..., min_length=1)
    description: str | None = Field(default=None, max_length=500)


class ExperimentSchemaConfig(BaseModel):
    """Dynamic per-project experiment schema without hardcoded domain parameters."""

    independent_variables: list[ExperimentVariableSpec] = Field(default_factory=list)
    dependent_variables: list[ExperimentVariableSpec] = Field(default_factory=list)
    constraints: list[ExperimentalConstraintSpec] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_full_schema(self) -> ExperimentSchemaConfig:
        try:
            normalized = validate_experiment_schema(self.model_dump())
        except SchemaValidationError as exc:
            raise ValueError(str(exc)) from exc
        self.independent_variables = [
            ExperimentVariableSpec.model_validate(item)
            for item in normalized["independent_variables"]
        ]
        self.dependent_variables = [
            ExperimentVariableSpec.model_validate(item)
            for item in normalized["dependent_variables"]
        ]
        self.constraints = [
            ExperimentalConstraintSpec.model_validate(item)
            for item in normalized["constraints"]
        ]
        return self


class ProjectHistoryEntry(BaseModel):
    timestamp: str
    actor_id: str
    event_type: str
    summary: str
    changed_fields: list[str] = Field(default_factory=list)
    details: dict[str, Any] = Field(default_factory=dict)


class ResearchQuestionCreateRequest(BaseModel):
    question_text: str = Field(..., min_length=5, max_length=2000)
    objective: str | None = Field(default=None, max_length=2000)
    rationale: str | None = Field(default=None, max_length=2000)
    target_metric: str | None = Field(default=None, max_length=120)
    status: QuestionStatus = "open"
    priority: int = Field(default=1, ge=1, le=5)

    @field_validator("question_text")
    @classmethod
    def clean_question_text(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("Research question must be at least 5 non-whitespace characters.")
        return cleaned

    @field_validator("target_metric")
    @classmethod
    def clean_target_metric(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if not cleaned:
            return None
        if not _VAR_KEY_RE.match(cleaned):
            raise ValueError(
                "target_metric must be a valid variable key (2-64 lowercase alphanumeric/underscore)."
            )
        return cleaned


class ResearchQuestionUpdateRequest(BaseModel):
    question_text: str | None = Field(default=None, min_length=5, max_length=2000)
    objective: str | None = Field(default=None, max_length=2000)
    rationale: str | None = Field(default=None, max_length=2000)
    target_metric: str | None = Field(default=None, max_length=120)
    status: QuestionStatus | None = None
    priority: int | None = Field(default=None, ge=1, le=5)

    @field_validator("question_text")
    @classmethod
    def clean_question_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("Research question must be at least 5 non-whitespace characters.")
        return cleaned

    @field_validator("target_metric")
    @classmethod
    def clean_target_metric(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if not cleaned:
            return None
        if not _VAR_KEY_RE.match(cleaned):
            raise ValueError(
                "target_metric must be a valid variable key (2-64 lowercase alphanumeric/underscore)."
            )
        return cleaned


class ResearchQuestionResponse(BaseModel):
    id: UUID
    project_id: UUID
    created_by: UUID
    question_text: str
    objective: str | None
    rationale: str | None
    target_metric: str | None
    status: QuestionStatus
    priority: int
    created_at: datetime
    updated_at: datetime


class ProjectCreateRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    slug: str = Field(..., min_length=3, max_length=80)
    description: str | None = Field(default=None, max_length=2000)
    research_objective: str | None = Field(default=None, max_length=4000)
    domain: str = Field(default="chemistry", min_length=2, max_length=80)
    visibility: ProjectVisibility = ProjectVisibility.PRIVATE
    data_classification: DataClassification = DataClassification.INTERNAL
    workspace_id: UUID | None = None
    experiment_schema: ExperimentSchemaConfig = Field(
        default_factory=lambda: ExperimentSchemaConfig.model_validate(default_experiment_schema())
    )

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("Project title must be at least 3 non-whitespace characters.")
        return cleaned

    @field_validator("slug")
    @classmethod
    def validate_slug(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not _SLUG_RE.match(cleaned):
            raise ValueError(
                "Slug must be 3-80 lowercase alphanumeric characters or hyphens starting with alphanumeric."
            )
        return cleaned

    @field_validator("domain")
    @classmethod
    def clean_domain(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Domain must be at least 2 non-whitespace characters.")
        return cleaned


class ProjectUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    research_objective: str | None = Field(default=None, max_length=4000)
    domain: str | None = Field(default=None, min_length=2, max_length=80)
    visibility: ProjectVisibility | None = None
    data_classification: DataClassification | None = None
    status: ProjectStatus | None = None
    experiment_schema: ExperimentSchemaConfig | None = None

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("Project title must be at least 3 non-whitespace characters.")
        return cleaned

    @field_validator("domain")
    @classmethod
    def clean_domain(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Domain must be at least 2 non-whitespace characters.")
        return cleaned


class ProjectSchemaUpdateRequest(BaseModel):
    research_objective: str | None = Field(default=None, max_length=4000)
    experiment_schema: ExperimentSchemaConfig


class ProjectResponse(BaseModel):
    id: UUID
    owner_id: UUID
    workspace_id: UUID | None
    title: str
    slug: str
    description: str | None
    research_objective: str | None
    domain: str
    visibility: ProjectVisibility
    data_classification: DataClassification
    status: ProjectStatus
    experiment_schema: ExperimentSchemaConfig
    research_history: list[ProjectHistoryEntry]
    questions: list[ResearchQuestionResponse] = Field(default_factory=list)
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime
