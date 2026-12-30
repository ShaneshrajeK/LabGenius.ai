"""Pydantic v2 schemas for Module 10 Predictive Modelling & Bayesian Optimization."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

ModelAlgorithm = Literal["dummy", "random_forest", "gaussian_process"]
AcquisitionFunction = Literal["ei", "random_search"]
ObjectiveMode = Literal["maximize", "minimize"]
RecommendationReviewStatus = Literal["pending", "approved", "rejected", "observed"]


class TrainModelsRequest(BaseModel):
    dataset_version_id: UUID
    target_variable: str | None = Field(default=None, min_length=2, max_length=64)
    feature_variables: list[str] | None = None
    algorithms: list[ModelAlgorithm] = Field(
        default_factory=lambda: ["dummy", "random_forest", "gaussian_process"],
        min_length=1,
        max_length=3,
    )
    group_column: str | None = Field(default=None, max_length=64)
    test_size: float = Field(default=0.25, ge=0.1, le=0.5)
    random_seed: int = Field(default=42, ge=0, le=2147483647)
    n_estimators: int = Field(default=60, ge=10, le=500)


class ModelVersionResponse(BaseModel):
    id: UUID
    project_id: UUID
    dataset_version_id: UUID
    created_by: UUID
    algorithm: str
    random_seed: int
    target_variable: str | None
    provenance_category: str
    split_strategy: str | None
    split_manifest: dict[str, Any]
    leakage_checks: dict[str, Any]
    hyperparams: dict[str, Any]
    feature_schema: dict[str, Any]
    metrics: dict[str, Any]
    diagnostics: dict[str, Any]
    artifact_sha256: str | None
    env_manifest: dict[str, Any]
    evidence_type: str
    created_at: datetime


class ModelComparisonBatchResponse(BaseModel):
    dataset_version_id: UUID
    target_variable: str
    provenance_category: str
    split_strategy: str
    leakage_checks: dict[str, Any]
    models: list[ModelVersionResponse]
    best_model_id: UUID
    best_algorithm: str


class InvalidCombinationSpec(BaseModel):
    id: str | None = Field(default=None, max_length=64)
    when: dict[str, str | list[str]]
    reason: str = Field(min_length=3, max_length=400)


class OptimizationRunCreateRequest(BaseModel):
    dataset_version_id: UUID
    model_version_id: UUID | None = None
    target_variable: str | None = Field(default=None, min_length=2, max_length=64)
    acquisition_fn: AcquisitionFunction = "ei"
    objective_mode: ObjectiveMode = "maximize"
    xi: float = Field(default=0.01, ge=0.0, le=10.0)
    budget_iters: int = Field(default=5, ge=1, le=25)
    candidate_pool_size: int = Field(default=300, ge=20, le=2000)
    seed: int = Field(default=42, ge=0, le=2147483647)
    invalid_combinations: list[InvalidCombinationSpec] = Field(default_factory=list)
    run_benchmark: bool = True
    benchmark_seeds: list[int] = Field(default_factory=lambda: [42, 43, 44], min_length=1, max_length=10)
    notes: str | None = Field(default=None, max_length=1000)


class BenchmarkRunRequest(BaseModel):
    budget_iters: int = Field(default=8, ge=2, le=25)
    seeds: list[int] = Field(default_factory=lambda: [42, 43, 44, 45, 46], min_length=1, max_length=10)
    xi: float = Field(default=0.01, ge=0.0, le=10.0)


class RecommendationReviewRequest(BaseModel):
    approval_status: RecommendationReviewStatus
    observed_experiment_result_id: UUID | None = None
    actual_observed_value: float | None = None


class RecommendationResponse(BaseModel):
    id: UUID
    optimization_run_id: UUID
    dataset_version_id: UUID | None
    iteration: int
    candidate_params: dict[str, Any]
    predicted_mean: float | None
    predicted_std: float | None
    acquisition_score: float | None
    predicted_ci95: dict[str, Any]
    explanation: str | None
    constraint_validation_status: str
    constraint_checks: list[dict[str, Any]]
    hazard_flags: dict[str, Any]
    evidence_type: str
    source_strategy: str
    approval_status: str
    reviewed_by: UUID | None
    observed_experiment_result_id: UUID | None
    actual_observed_value: float | None
    created_at: datetime


class OptimizationRunResponse(BaseModel):
    id: UUID
    project_id: UUID
    dataset_version_id: UUID
    model_version_id: UUID
    created_by: UUID
    acquisition_fn: str
    target_variable: str | None
    objective_mode: str
    xi: float
    provenance_category: str
    design_space: dict[str, Any]
    budget_iters: int
    seed: int
    status: str
    benchmark_results: dict[str, Any]
    notes: str | None
    created_at: datetime
    recommendations: list[RecommendationResponse] = Field(default_factory=list)
