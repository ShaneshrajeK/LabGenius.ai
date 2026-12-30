"""FastAPI v1 routes for Module 10 Predictive Modelling & Bayesian Optimization."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.db.session import get_db_session
from app.dependencies.auth import AuthenticatedUser, get_current_user
from app.models.chemistry import ModelVersion, OptimizationRun, Recommendation
from app.schemas.modeling import (
    BenchmarkRunRequest,
    ModelComparisonBatchResponse,
    ModelVersionResponse,
    OptimizationRunCreateRequest,
    OptimizationRunResponse,
    RecommendationResponse,
    RecommendationReviewRequest,
    TrainModelsRequest,
)
from app.services.modeling.trainer import train_models_for_project
from app.services.optimization.bayesian import (
    create_optimization_campaign,
    execute_run_benchmark,
    review_recommendation,
)
from app.services.project_service import get_owned_project

router = APIRouter(tags=["modeling-optimization"])


def _to_model_response(mv: ModelVersion) -> ModelVersionResponse:
    return ModelVersionResponse(
        id=mv.id,
        project_id=mv.project_id,
        dataset_version_id=mv.dataset_version_id,
        created_by=mv.created_by,
        algorithm=mv.algorithm,
        random_seed=mv.random_seed,
        target_variable=mv.target_variable,
        provenance_category=mv.provenance_category,
        split_strategy=mv.split_strategy,
        split_manifest=mv.split_manifest or {},
        leakage_checks=mv.leakage_checks or {},
        hyperparams=mv.hyperparams or {},
        feature_schema=mv.feature_schema or {},
        metrics=mv.metrics or {},
        diagnostics=mv.diagnostics or {},
        artifact_sha256=mv.artifact_sha256,
        env_manifest=mv.env_manifest or {},
        evidence_type=mv.evidence_type.value if hasattr(mv.evidence_type, "value") else str(mv.evidence_type),
        created_at=mv.created_at,
    )


def _to_rec_response(rec: Recommendation) -> RecommendationResponse:
    return RecommendationResponse(
        id=rec.id,
        optimization_run_id=rec.optimization_run_id,
        dataset_version_id=rec.dataset_version_id,
        iteration=rec.iteration,
        candidate_params=rec.candidate_params or {},
        predicted_mean=float(rec.predicted_mean) if rec.predicted_mean is not None else None,
        predicted_std=float(rec.predicted_std) if rec.predicted_std is not None else None,
        acquisition_score=float(rec.acquisition_score) if rec.acquisition_score is not None else None,
        predicted_ci95=rec.predicted_ci95 or {},
        explanation=rec.explanation,
        constraint_validation_status=rec.constraint_validation_status,
        constraint_checks=list(rec.constraint_checks or []),
        hazard_flags=rec.hazard_flags or {},
        evidence_type=rec.evidence_type.value if hasattr(rec.evidence_type, "value") else str(rec.evidence_type),
        source_strategy=rec.source_strategy,
        approval_status=rec.approval_status,
        reviewed_by=rec.reviewed_by,
        observed_experiment_result_id=rec.observed_experiment_result_id,
        actual_observed_value=(
            float(rec.actual_observed_value) if rec.actual_observed_value is not None else None
        ),
        created_at=rec.created_at,
    )


def _to_run_response(run: OptimizationRun, recs: list[Recommendation]) -> OptimizationRunResponse:
    return OptimizationRunResponse(
        id=run.id,
        project_id=run.project_id,
        dataset_version_id=run.dataset_version_id,
        model_version_id=run.model_version_id,
        created_by=run.created_by,
        acquisition_fn=run.acquisition_fn,
        target_variable=run.target_variable,
        objective_mode=run.objective_mode,
        xi=float(run.xi),
        provenance_category=run.provenance_category,
        design_space=run.design_space or {},
        budget_iters=run.budget_iters,
        seed=run.seed,
        status=run.status,
        benchmark_results=run.benchmark_results or {},
        notes=run.notes,
        created_at=run.created_at,
        recommendations=[_to_rec_response(r) for r in recs],
    )


@router.post(
    "/projects/{project_id}/models/train",
    response_model=ModelComparisonBatchResponse,
    status_code=status.HTTP_201_CREATED,
)
async def train_project_models(
    project_id: UUID,
    payload: TrainModelsRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> ModelComparisonBatchResponse:
    project = await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    batch = await train_models_for_project(
        session,
        project=project,
        actor_id=user.user_id,
        payload=payload,
    )
    return ModelComparisonBatchResponse(
        dataset_version_id=batch["dataset_version_id"],
        target_variable=batch["target_variable"],
        provenance_category=batch["provenance_category"],
        split_strategy=batch["split_strategy"],
        leakage_checks=batch["leakage_checks"],
        models=[_to_model_response(m) for m in batch["models"]],
        best_model_id=batch["best_model_id"],
        best_algorithm=batch["best_algorithm"],
    )


@router.get("/projects/{project_id}/models", response_model=list[ModelVersionResponse])
async def list_project_models(
    project_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> list[ModelVersionResponse]:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    res = await session.execute(
        select(ModelVersion)
        .where(ModelVersion.project_id == project_id)
        .order_by(ModelVersion.created_at.desc())
    )
    return [_to_model_response(m) for m in res.scalars().all()]


@router.get("/projects/{project_id}/models/{model_id}", response_model=ModelVersionResponse)
async def get_project_model(
    project_id: UUID,
    model_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> ModelVersionResponse:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    res = await session.execute(select(ModelVersion).where(ModelVersion.id == model_id))
    mv = res.scalar_one_or_none()
    if mv is None or mv.project_id != project_id:
        raise AppError(
            code="MODEL_VERSION_NOT_FOUND",
            message="Model version not found in this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return _to_model_response(mv)


@router.post(
    "/projects/{project_id}/optimization/runs",
    response_model=OptimizationRunResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_project_optimization_run(
    project_id: UUID,
    payload: OptimizationRunCreateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> OptimizationRunResponse:
    project = await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    run = await create_optimization_campaign(
        session,
        project=project,
        actor_id=user.user_id,
        payload=payload,
    )
    recs_res = await session.execute(
        select(Recommendation)
        .where(Recommendation.optimization_run_id == run.id)
        .order_by(Recommendation.iteration.asc())
    )
    return _to_run_response(run, list(recs_res.scalars().all()))


@router.get("/projects/{project_id}/optimization/runs", response_model=list[OptimizationRunResponse])
async def list_project_optimization_runs(
    project_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> list[OptimizationRunResponse]:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    runs_res = await session.execute(
        select(OptimizationRun)
        .where(OptimizationRun.project_id == project_id)
        .order_by(OptimizationRun.created_at.desc())
    )
    runs = list(runs_res.scalars().all())
    output: list[OptimizationRunResponse] = []
    for run in runs:
        recs_res = await session.execute(
            select(Recommendation)
            .where(Recommendation.optimization_run_id == run.id)
            .order_by(Recommendation.iteration.asc())
        )
        output.append(_to_run_response(run, list(recs_res.scalars().all())))
    return output


@router.get(
    "/projects/{project_id}/optimization/runs/{run_id}",
    response_model=OptimizationRunResponse,
)
async def get_project_optimization_run(
    project_id: UUID,
    run_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> OptimizationRunResponse:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    run_res = await session.execute(select(OptimizationRun).where(OptimizationRun.id == run_id))
    run = run_res.scalar_one_or_none()
    if run is None or run.project_id != project_id:
        raise AppError(
            code="OPTIMIZATION_RUN_NOT_FOUND",
            message="Optimization run not found in this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    recs_res = await session.execute(
        select(Recommendation)
        .where(Recommendation.optimization_run_id == run.id)
        .order_by(Recommendation.iteration.asc())
    )
    return _to_run_response(run, list(recs_res.scalars().all()))


@router.post(
    "/projects/{project_id}/optimization/runs/{run_id}/benchmark",
    response_model=OptimizationRunResponse,
)
async def run_project_optimization_benchmark(
    project_id: UUID,
    run_id: UUID,
    payload: BenchmarkRunRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> OptimizationRunResponse:
    project = await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    run_res = await session.execute(select(OptimizationRun).where(OptimizationRun.id == run_id))
    run = run_res.scalar_one_or_none()
    if run is None or run.project_id != project_id:
        raise AppError(
            code="OPTIMIZATION_RUN_NOT_FOUND",
            message="Optimization run not found in this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    updated = await execute_run_benchmark(session, project=project, run=run, payload=payload)
    recs_res = await session.execute(
        select(Recommendation)
        .where(Recommendation.optimization_run_id == updated.id)
        .order_by(Recommendation.iteration.asc())
    )
    return _to_run_response(updated, list(recs_res.scalars().all()))


@router.patch(
    "/projects/{project_id}/optimization/recommendations/{recommendation_id}/review",
    response_model=RecommendationResponse,
)
async def review_project_recommendation(
    project_id: UUID,
    recommendation_id: UUID,
    payload: RecommendationReviewRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> RecommendationResponse:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    rec = await review_recommendation(
        session,
        project_id=project_id,
        recommendation_id=recommendation_id,
        reviewer_id=user.user_id,
        payload=payload,
    )
    return _to_rec_response(rec)
