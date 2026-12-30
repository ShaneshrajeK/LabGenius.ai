"""Authenticated Module 09 endpoints for CSV dataset ingestion, schema validation, versioning,
reproducibility checks, and manual experiment & structured result management."""

from __future__ import annotations

import json
from http import HTTPStatus
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit_event
from app.core.config import Settings, get_settings
from app.core.dataset_utils import normalize_provenance_category
from app.core.exceptions import AppError
from app.core.logging import request_id_ctx
from app.core.rate_limit import enforce_api_rate_limit, extract_client_ip
from app.core.security import (
    AuthenticatedUser,
    authorize_project_owner,
    authorize_project_read,
    get_current_active_user,
    get_current_user,
)
from app.db.session import get_db_session
from app.models.chemistry import Dataset, DatasetVersion, Experiment, ExperimentResult
from app.models.research import User
from app.schemas.common import ApiEnvelope, ResponseMeta
from app.schemas.dataset import (
    DatasetProcessVersionRequest,
    DatasetReproducibilityResponse,
    DatasetResponse,
    DatasetValidateRequest,
    DatasetVersionResponse,
    DatasetVersionRowsResponse,
    ExperimentCreateRequest,
    ExperimentResponse,
    ExperimentResultCreateRequest,
    ExperimentResultResponse,
    ProvenanceCategory,
)
from app.services.datasets.service import ExperimentalDataService
from app.services.datasets.storage import DatasetStorageProtocol, get_dataset_storage_adapter

router = APIRouter(
    tags=["datasets", "experiments"],
    dependencies=[Depends(enforce_api_rate_limit)],
)


def _req_id(request: Request) -> str:
    return getattr(request.state, "request_id", request_id_ctx.get())


def get_dataset_storage_dep(
    settings: Settings = Depends(get_settings),
) -> DatasetStorageProtocol:
    return get_dataset_storage_adapter(settings)


def _to_version_response(ver: DatasetVersion) -> DatasetVersionResponse:
    kind: str = ver.version_kind if ver.version_kind in ("original", "processed") else "original"
    return DatasetVersionResponse(
        id=ver.id,
        dataset_id=ver.dataset_id,
        version_tag=ver.version_tag,
        version_number=ver.version_number,
        version_kind="original" if kind == "original" else "processed",
        parent_version_id=ver.parent_version_id,
        is_immutable=bool(ver.is_immutable),
        sha256=ver.sha256,
        row_count=ver.row_count,
        schema_checksum=ver.schema_checksum,
        storage_path=ver.storage_path,
        column_mapping=dict(ver.column_mapping or {}),
        validation_report=dict(ver.validation_report or {}),
        processing_config=dict(ver.processing_config or {}),
        processing_config_sha256=ver.processing_config_sha256,
        transformation_history=list(ver.transformation_history or []),
        provenance_summary=dict(ver.provenance_summary or {}),
        metadata_json=dict(ver.metadata_json or {}),
        created_by=ver.created_by,
        created_at=ver.created_at,
    )


def _to_dataset_response(ds: Dataset, versions: list[DatasetVersion]) -> DatasetResponse:
    sorted_vers = sorted(versions, key=lambda v: (v.version_number, v.created_at))
    prov: ProvenanceCategory = (
        ds.provenance_category  # type: ignore[assignment]
        if ds.provenance_category
        in (
            "published_experimental",
            "user_entered",
            "simulated",
            "ai_interpreted",
            "model_predicted",
        )
        else "user_entered"
    )
    return DatasetResponse(
        id=ds.id,
        project_id=ds.project_id,
        created_by=ds.created_by,
        name=ds.name,
        source_name=ds.source_name,
        reaction_family=ds.reaction_family,
        license=ds.license,
        description=ds.description,
        original_filename=ds.original_filename,
        original_storage_path=ds.original_storage_path,
        original_sha256=ds.original_sha256,
        provenance_category=prov,
        default_column_mapping=dict(ds.default_column_mapping or {}),
        is_archived=bool(ds.is_archived),
        metadata_json=dict(ds.metadata_json or {}),
        created_at=ds.created_at,
        versions=[_to_version_response(v) for v in sorted_vers],
    )


def _to_result_response(er: ExperimentResult) -> ExperimentResultResponse:
    ev_type = (
        er.evidence_type.value
        if hasattr(er.evidence_type, "value")
        else str(er.evidence_type)
    )
    prov: ProvenanceCategory = (
        er.provenance_category  # type: ignore[assignment]
        if er.provenance_category
        in (
            "published_experimental",
            "user_entered",
            "simulated",
            "ai_interpreted",
            "model_predicted",
        )
        else "user_entered"
    )
    return ExperimentResultResponse(
        id=er.id,
        experiment_id=er.experiment_id,
        reaction_id=er.reaction_id,
        dataset_version_id=er.dataset_version_id,
        recorded_by=er.recorded_by,
        observed_yield_pct=(
            float(er.observed_yield_pct) if er.observed_yield_pct is not None else None
        ),
        assay_type=er.assay_type,
        measurements=dict(er.measurements or {}),
        normalized_measurements=dict(er.normalized_measurements or {}),
        unit_normalizations=list(er.unit_normalizations or []),
        validation_issues=list(er.validation_issues or []),
        missing_fields=list(er.missing_fields or []),
        is_outlier=bool(er.is_outlier),
        outlier_reasons=list(er.outlier_reasons or []),
        evidence_type=ev_type,
        provenance_category=prov,
        source_reference=er.source_reference,
        notes=er.notes,
        recorded_at=er.recorded_at,
    )


def _to_experiment_response(
    exp: Experiment, results: list[ExperimentResult]
) -> ExperimentResponse:
    ev_type = (
        exp.evidence_type.value
        if hasattr(exp.evidence_type, "value")
        else str(exp.evidence_type)
    )
    prov: ProvenanceCategory = (
        exp.provenance_category  # type: ignore[assignment]
        if exp.provenance_category
        in (
            "published_experimental",
            "user_entered",
            "simulated",
            "ai_interpreted",
            "model_predicted",
        )
        else "user_entered"
    )
    return ExperimentResponse(
        id=exp.id,
        project_id=exp.project_id,
        hypothesis_version_id=exp.hypothesis_version_id,
        dataset_version_id=exp.dataset_version_id,
        created_by=exp.created_by,
        title=exp.title,
        protocol_spec=dict(exp.protocol_spec or {}),
        status=exp.status,
        provenance_category=prov,
        evidence_type=ev_type,
        schema_snapshot=dict(exp.schema_snapshot or {}),
        notes=exp.notes,
        approved_by=exp.approved_by,
        approved_at=exp.approved_at,
        created_at=exp.created_at,
        updated_at=exp.updated_at,
        results=[_to_result_response(r) for r in results],
    )


def _parse_json_form(raw: str | None, *, field_name: str, default: Any) -> Any:
    if raw is None or not raw.strip():
        return default
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise AppError(
            code="INVALID_JSON_FORM_FIELD",
            message=f"Form field '{field_name}' must contain valid JSON.",
            status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
        ) from exc


@router.post(
    "/projects/{project_id}/datasets/upload",
    response_model=ApiEnvelope[DatasetResponse],
    status_code=status.HTTP_201_CREATED,
)
async def upload_csv_dataset(
    project_id: UUID,
    request: Request,
    file: UploadFile = File(...),
    name: str = Form(...),
    provenance_category: ProvenanceCategory = Form("user_entered"),
    source_name: str = Form("csv_upload"),
    reaction_family: str | None = Form(None),
    license_name: str = Form("CC-BY-4.0"),
    description: str | None = Form(None),
    column_mapping_json: str | None = Form(None),
    unit_overrides_json: str | None = Form(None),
    invalid_combinations_json: str | None = Form(None),
    allow_mixed_provenance: bool = Form(False),
    auth: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    storage: DatasetStorageProtocol = Depends(get_dataset_storage_dep),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[DatasetResponse]:
    """Upload raw CSV, store original bytes immutably, and create immutable v1-original snapshot."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=auth.user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    payload_bytes = await file.read()
    column_mapping = _parse_json_form(
        column_mapping_json, field_name="column_mapping_json", default=None
    )
    unit_overrides = _parse_json_form(
        unit_overrides_json, field_name="unit_overrides_json", default=None
    )
    invalid_combinations = _parse_json_form(
        invalid_combinations_json, field_name="invalid_combinations_json", default=None
    )

    service = ExperimentalDataService()
    dataset, v1 = await service.ingest_csv_dataset(
        db,
        project=project,
        actor=auth.user,
        dataset_name=name,
        filename=file.filename or "dataset.csv",
        content_type=file.content_type,
        payload=payload_bytes,
        access_token=auth.access_token,
        settings=settings,
        storage=storage,
        provenance_category=provenance_category,
        source_name=source_name,
        reaction_family=reaction_family,
        license_name=license_name,
        description=description,
        column_mapping=column_mapping,
        unit_overrides=unit_overrides,
        invalid_combinations=invalid_combinations,
        allow_mixed_provenance=allow_mixed_provenance,
    )
    await db.commit()
    record_audit_event(
        action="dataset.upload",
        outcome="success",
        actor_user_id=auth.user.id,
        resource_type="dataset",
        resource_id=dataset.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_dataset_response(dataset, [v1]),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get(
    "/projects/{project_id}/datasets",
    response_model=ApiEnvelope[list[DatasetResponse]],
)
async def list_project_datasets(
    project_id: UUID,
    request: Request,
    provenance_category: ProvenanceCategory | None = Query(default=None),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[DatasetResponse]]:
    """List project datasets with strict provenance filtering (never mixes provenance silently)."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    ds_res = await db.execute(select(Dataset).where(Dataset.project_id == project.id))
    datasets = list(ds_res.scalars().all())
    if provenance_category is not None:
        norm_prov = normalize_provenance_category(provenance_category)
        datasets = [d for d in datasets if d.provenance_category == norm_prov]
    datasets.sort(key=lambda d: d.created_at, reverse=True)

    ver_res = await db.execute(select(DatasetVersion))
    vers_by_ds: dict[UUID, list[DatasetVersion]] = {}
    for v in ver_res.scalars().all():
        vers_by_ds.setdefault(v.dataset_id, []).append(v)

    return ApiEnvelope(
        data=[_to_dataset_response(d, vers_by_ds.get(d.id, [])) for d in datasets],
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get(
    "/projects/{project_id}/datasets/{dataset_id}",
    response_model=ApiEnvelope[DatasetResponse],
)
async def get_project_dataset(
    project_id: UUID,
    dataset_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[DatasetResponse]:
    """Retrieve dataset metadata and complete immutable version history."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    ds_res = await db.execute(
        select(Dataset).where(Dataset.id == dataset_id, Dataset.project_id == project.id)
    )
    dataset = ds_res.scalar_one_or_none()
    if dataset is None:
        raise AppError(
            code="DATASET_NOT_FOUND",
            message="Dataset not found in this project.",
            status_code=HTTPStatus.NOT_FOUND,
        )
    ver_res = await db.execute(
        select(DatasetVersion).where(DatasetVersion.dataset_id == dataset.id)
    )
    return ApiEnvelope(
        data=_to_dataset_response(dataset, list(ver_res.scalars().all())),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/datasets/{dataset_id}/validate",
    response_model=ApiEnvelope[dict[str, Any]],
)
async def validate_dataset_mapping_and_rules(
    project_id: UUID,
    dataset_id: UUID,
    payload: DatasetValidateRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[dict[str, Any]]:
    """Run non-destructive schema, unit, outlier, missing, duplicate, and combination validation."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    ds_res = await db.execute(
        select(Dataset).where(Dataset.id == dataset_id, Dataset.project_id == project.id)
    )
    dataset = ds_res.scalar_one_or_none()
    if dataset is None:
        raise AppError(
            code="DATASET_NOT_FOUND",
            message="Dataset not found in this project.",
            status_code=HTTPStatus.NOT_FOUND,
        )
    service = ExperimentalDataService()
    ver, report = await service.validate_existing_dataset(
        db, project=project, dataset=dataset, payload=payload
    )
    return ApiEnvelope(
        data={
            "dataset_id": str(dataset.id),
            "version_id": str(ver.id),
            "version_tag": ver.version_tag,
            "provenance_category": dataset.provenance_category,
            "report": report,
        },
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/datasets/{dataset_id}/versions",
    response_model=ApiEnvelope[DatasetVersionResponse],
    status_code=status.HTTP_201_CREATED,
)
async def create_processed_dataset_version(
    project_id: UUID,
    dataset_id: UUID,
    payload: DatasetProcessVersionRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[DatasetVersionResponse]:
    """Create an immutable processed dataset version without mutating original observations."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    ds_res = await db.execute(
        select(Dataset).where(Dataset.id == dataset_id, Dataset.project_id == project.id)
    )
    dataset = ds_res.scalar_one_or_none()
    if dataset is None:
        raise AppError(
            code="DATASET_NOT_FOUND",
            message="Dataset not found in this project.",
            status_code=HTTPStatus.NOT_FOUND,
        )
    service = ExperimentalDataService()
    new_ver = await service.create_processed_version(
        db, project=project, dataset=dataset, actor=current_user, payload=payload
    )
    await db.commit()
    record_audit_event(
        action="dataset_version.create",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="dataset_version",
        resource_id=new_ver.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_version_response(new_ver),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get(
    "/projects/{project_id}/datasets/{dataset_id}/versions/{version_id}/rows",
    response_model=ApiEnvelope[DatasetVersionRowsResponse],
)
async def get_dataset_version_rows(
    project_id: UUID,
    dataset_id: UUID,
    version_id: UUID,
    request: Request,
    only_outliers: bool = Query(default=False),
    only_missing: bool = Query(default=False),
    limit: int = Query(default=200, ge=1, le=2000),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[DatasetVersionRowsResponse]:
    """Inspect rows belonging to an immutable original or processed dataset version."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    ds_res = await db.execute(
        select(Dataset).where(Dataset.id == dataset_id, Dataset.project_id == project.id)
    )
    dataset = ds_res.scalar_one_or_none()
    if dataset is None:
        raise AppError(
            code="DATASET_NOT_FOUND",
            message="Dataset not found in this project.",
            status_code=HTTPStatus.NOT_FOUND,
        )
    ver_res = await db.execute(
        select(DatasetVersion).where(
            DatasetVersion.id == version_id, DatasetVersion.dataset_id == dataset.id
        )
    )
    version = ver_res.scalar_one_or_none()
    if version is None:
        raise AppError(
            code="DATASET_VERSION_NOT_FOUND",
            message="Dataset version not found.",
            status_code=HTTPStatus.NOT_FOUND,
        )

    rows = list(version.rows_data or [])
    if only_outliers:
        rows = [r for r in rows if r.get("is_outlier")]
    if only_missing:
        rows = [r for r in rows if r.get("missing_fields")]
    sliced = rows[offset : offset + limit]

    return ApiEnvelope(
        data=DatasetVersionRowsResponse(
            dataset_id=dataset.id,
            version_id=version.id,
            version_tag=version.version_tag,
            version_kind=version.version_kind,
            is_immutable=bool(version.is_immutable),
            provenance_category=dataset.provenance_category,
            provenance_counts=dict(version.provenance_summary or {}),
            total_rows=len(rows),
            rows=sliced,
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get(
    "/projects/{project_id}/datasets/{dataset_id}/reproduce/{version_id}",
    response_model=ApiEnvelope[DatasetReproducibilityResponse],
)
async def verify_dataset_version_reproducibility(
    project_id: UUID,
    dataset_id: UUID,
    version_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[DatasetReproducibilityResponse]:
    """Re-execute processing_config from parent version and assert byte-identical SHA-256."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    ds_res = await db.execute(
        select(Dataset).where(Dataset.id == dataset_id, Dataset.project_id == project.id)
    )
    dataset = ds_res.scalar_one_or_none()
    if dataset is None:
        raise AppError(
            code="DATASET_NOT_FOUND",
            message="Dataset not found in this project.",
            status_code=HTTPStatus.NOT_FOUND,
        )
    ver_res = await db.execute(
        select(DatasetVersion).where(
            DatasetVersion.id == version_id, DatasetVersion.dataset_id == dataset.id
        )
    )
    version = ver_res.scalar_one_or_none()
    if version is None:
        raise AppError(
            code="DATASET_VERSION_NOT_FOUND",
            message="Dataset version not found.",
            status_code=HTTPStatus.NOT_FOUND,
        )

    service = ExperimentalDataService()
    check = await service.verify_reproducibility(
        db, project=project, dataset=dataset, version=version
    )
    return ApiEnvelope(
        data=DatasetReproducibilityResponse(
            dataset_id=dataset.id,
            version_id=version.id,
            version_tag=version.version_tag,
            reproducible=bool(check["reproducible"]),
            stored_sha256=str(check["stored_sha256"]),
            recomputed_sha256=str(check["recomputed_sha256"]),
            processing_config_sha256=version.processing_config_sha256,
            source_row_count=int(check["source_row_count"]),
            processed_row_count=int(check["processed_row_count"]),
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/experiments",
    response_model=ApiEnvelope[ExperimentResponse],
    status_code=status.HTTP_201_CREATED,
)
async def create_project_experiment(
    project_id: UUID,
    payload: ExperimentCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ExperimentResponse]:
    """Create a manual experiment entry with explicit provenance category separation."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    service = ExperimentalDataService()
    exp = await service.create_experiment(
        db, project=project, actor=current_user, payload=payload
    )
    await db.commit()
    record_audit_event(
        action="experiment.create",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="experiment",
        resource_id=exp.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_experiment_response(exp, []),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get(
    "/projects/{project_id}/experiments",
    response_model=ApiEnvelope[list[ExperimentResponse]],
)
async def list_project_experiments(
    project_id: UUID,
    request: Request,
    provenance_category: ProvenanceCategory | None = Query(default=None),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[ExperimentResponse]]:
    """List experiment history and structured results, optionally isolated by provenance category."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    exp_res = await db.execute(select(Experiment).where(Experiment.project_id == project.id))
    exps = list(exp_res.scalars().all())
    if provenance_category is not None:
        norm_prov = normalize_provenance_category(provenance_category)
        exps = [e for e in exps if e.provenance_category == norm_prov]
    exps.sort(key=lambda e: e.created_at, reverse=True)

    er_res = await db.execute(select(ExperimentResult))
    results_by_exp: dict[UUID, list[ExperimentResult]] = {}
    for er in er_res.scalars().all():
        results_by_exp.setdefault(er.experiment_id, []).append(er)

    return ApiEnvelope(
        data=[
            _to_experiment_response(
                e, sorted(results_by_exp.get(e.id, []), key=lambda r: r.recorded_at, reverse=True)
            )
            for e in exps
        ],
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/experiments/{experiment_id}/results",
    response_model=ApiEnvelope[ExperimentResultResponse],
    status_code=status.HTTP_201_CREATED,
)
async def record_project_experiment_result(
    project_id: UUID,
    experiment_id: UUID,
    payload: ExperimentResultCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ExperimentResultResponse]:
    """Record structured experiment results validated against project schema & unit normalizer."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    exp_res = await db.execute(
        select(Experiment).where(Experiment.id == experiment_id, Experiment.project_id == project.id)
    )
    experiment = exp_res.scalar_one_or_none()
    if experiment is None:
        raise AppError(
            code="EXPERIMENT_NOT_FOUND",
            message="Experiment not found in this project.",
            status_code=HTTPStatus.NOT_FOUND,
        )

    service = ExperimentalDataService()
    result = await service.record_experiment_result(
        db,
        project=project,
        experiment=experiment,
        actor=current_user,
        payload=payload,
    )
    await db.commit()
    record_audit_event(
        action="experiment_result.create",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="experiment_result",
        resource_id=result.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_result_response(result),
        meta=ResponseMeta(request_id=_req_id(request)),
    )
