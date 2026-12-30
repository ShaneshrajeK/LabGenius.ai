"""Service layer for Module 09 Experimental Data Management, Dataset Versioning & Provenance."""

from __future__ import annotations

import copy
import re
from datetime import UTC, datetime
from decimal import Decimal
from http import HTTPStatus
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.dataset_utils import (
    DatasetValidationError,
    apply_dataset_processing,
    canonical_json_sha256,
    evidence_type_for_provenance,
    normalize_provenance_category,
    parse_csv_bytes,
    suggest_column_mapping,
    validate_dataset_rows,
    validate_structured_experiment_measurements,
)
from app.core.exceptions import AppError
from app.core.schema_validation import append_research_history
from app.models.chemistry import Dataset, DatasetVersion, Experiment, ExperimentResult
from app.models.enums import EvidenceType
from app.models.research import ResearchProject, User
from app.schemas.dataset import (
    DatasetProcessVersionRequest,
    DatasetValidateRequest,
    ExperimentCreateRequest,
    ExperimentResultCreateRequest,
)
from app.services.datasets.storage import DatasetStorageProtocol
from app.services.documents.storage import StorageError

_SAFE_CSV_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
ALLOWED_CSV_MIME_TYPES: frozenset[str] = frozenset(
    {"text/csv", "application/csv", "application/vnd.ms-excel", "text/plain"}
)


def _sanitize_csv_filename(raw: str) -> str:
    if not raw or "\x00" in raw or ".." in raw or "/" in raw or "\\" in raw:
        raise AppError(
            code="INVALID_FILENAME",
            message="CSV filename contains invalid or unsafe path characters.",
            status_code=HTTPStatus.BAD_REQUEST,
        )
    cleaned = _SAFE_CSV_NAME_RE.sub("_", raw).strip("._")
    if not cleaned or not cleaned.lower().endswith(".csv"):
        raise AppError(
            code="UNSUPPORTED_FILE_TYPE",
            message="Only .csv files are accepted for dataset upload.",
            status_code=HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
        )
    return cleaned[:160]


def _compact_validation_report(report: dict[str, Any]) -> dict[str, Any]:
    """Strip full annotated_rows payload when storing summary validation_report alongside rows_data."""
    return {k: v for k, v in report.items() if k != "annotated_rows"}


class ExperimentalDataService:
    """Orchestrates CSV ingestion, immutable original preservation, reproducible versions, and experiments."""

    async def ingest_csv_dataset(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        actor: User,
        dataset_name: str,
        filename: str,
        content_type: str | None,
        payload: bytes,
        access_token: str,
        settings: Settings,
        storage: DatasetStorageProtocol,
        provenance_category: str = "user_entered",
        source_name: str = "csv_upload",
        reaction_family: str | None = None,
        license_name: str = "CC-BY-4.0",
        description: str | None = None,
        column_mapping: dict[str, str] | None = None,
        unit_overrides: dict[str, str] | None = None,
        invalid_combinations: list[dict[str, Any]] | None = None,
        allow_mixed_provenance: bool = False,
    ) -> tuple[Dataset, DatasetVersion]:
        safe_name = _sanitize_csv_filename(filename)
        norm_mime = (content_type or "text/csv").split(";", 1)[0].strip().lower()
        if norm_mime not in ALLOWED_CSV_MIME_TYPES:
            raise AppError(
                code="UNSUPPORTED_MEDIA_TYPE",
                message="Only UTF-8 CSV uploads (text/csv) are permitted.",
                status_code=HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
            )

        clean_ds_name = dataset_name.strip()
        if len(clean_ds_name) < 2 or len(clean_ds_name) > 160:
            raise AppError(
                code="INVALID_DATASET_NAME",
                message="Dataset name must be between 2 and 160 characters.",
                status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
            )

        existing_res = await db.execute(
            select(Dataset).where(Dataset.project_id == project.id, Dataset.name == clean_ds_name)
        )
        if existing_res.scalar_one_or_none() is not None:
            raise AppError(
                code="DATASET_NAME_CONFLICT",
                message=f"Dataset '{clean_ds_name}' already exists in this project.",
                status_code=HTTPStatus.CONFLICT,
            )

        try:
            prov_cat = normalize_provenance_category(provenance_category)
            parsed = parse_csv_bytes(
                payload,
                max_bytes=settings.dataset_max_csv_bytes,
                max_rows=settings.dataset_max_rows,
                max_columns=settings.dataset_max_columns,
            )
            effective_mapping = (
                dict(column_mapping)
                if column_mapping
                else suggest_column_mapping(parsed.headers, project.experiment_schema)
            )
            report = validate_dataset_rows(
                parsed.rows,
                experiment_schema=project.experiment_schema,
                column_mapping=effective_mapping,
                dataset_provenance_category=prov_cat,
                unit_overrides=unit_overrides,
                invalid_combinations=invalid_combinations,
                allow_mixed_provenance=allow_mixed_provenance,
            )
        except DatasetValidationError as exc:
            raise AppError(
                code=exc.code,
                message=exc.message,
                status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
                details=exc.details,
            ) from exc

        try:
            stored = await storage.upload_csv(
                owner_id=actor.id,
                project_id=project.id,
                sha256=parsed.original_sha256,
                filename=safe_name,
                payload=payload,
                access_token=access_token,
            )
        except StorageError as exc:
            raise AppError(
                code=exc.code,
                message=exc.message,
                status_code=HTTPStatus.BAD_GATEWAY if exc.retryable else HTTPStatus.BAD_REQUEST,
            ) from exc

        schema_checksum = canonical_json_sha256(project.experiment_schema or {})
        raw_snapshot_rows = [
            {
                "source_row_index": r["row_index"],
                "provenance_category": r["provenance_category"],
                "raw": r["raw"],
                "normalized": r["normalized"],
                "unit_conversions": r["unit_conversions"],
                "missing_fields": r["missing_fields"],
                "is_outlier": r["is_outlier"],
                "outlier_reasons": r["outlier_reasons"],
                "issues": r["issues"],
                "duplicate_of": r["duplicate_of"],
                "condition_duplicate_of": r["condition_duplicate_of"],
            }
            for r in report["annotated_rows"]
        ]

        dataset = Dataset(
            project_id=project.id,
            created_by=actor.id,
            name=clean_ds_name,
            source_name=source_name.strip() or "csv_upload",
            reaction_family=reaction_family.strip() if reaction_family else None,
            license=license_name.strip() or "CC-BY-4.0",
            description=description.strip() if description else None,
            original_filename=safe_name,
            original_storage_path=stored.object_path,
            original_sha256=parsed.original_sha256,
            provenance_category=prov_cat,
            default_column_mapping=effective_mapping,
            is_archived=False,
            metadata_json={
                "headers": parsed.headers,
                "file_size_bytes": parsed.file_size_bytes,
                "formula_risk_cells": parsed.formula_risk_cells,
            },
        )
        db.add(dataset)
        await db.flush()

        compact_report = _compact_validation_report(report)
        compact_report["formula_risk_cells_count"] = len(parsed.formula_risk_cells)

        v1 = DatasetVersion(
            dataset_id=dataset.id,
            version_tag="v1-original",
            version_number=1,
            version_kind="original",
            parent_version_id=None,
            is_immutable=True,
            sha256=parsed.original_sha256,
            row_count=len(raw_snapshot_rows),
            schema_checksum=schema_checksum,
            storage_path=stored.object_path,
            column_mapping=effective_mapping,
            validation_report=compact_report,
            processing_config={
                "mode": "immutable_original_capture",
                "normalize_units": False,
                "auto_delete_outliers": False,
                "auto_delete_missing": False,
            },
            processing_config_sha256=canonical_json_sha256({"mode": "immutable_original_capture"}),
            transformation_history=[
                {
                    "step": 0,
                    "operation": "original_csv_ingestion",
                    "immutable": True,
                    "rows_captured": len(raw_snapshot_rows),
                    "sha256": parsed.original_sha256,
                }
            ],
            provenance_summary=report["provenance_counts"],
            rows_data=raw_snapshot_rows,
            metadata_json={
                "headers": parsed.headers,
                "formula_risk_cells": parsed.formula_risk_cells,
            },
            created_by=actor.id,
        )
        db.add(v1)
        await db.flush()

        project.research_history = append_research_history(
            project.research_history,
            actor_id=actor.id,
            event_type="dataset_ingested",
            summary=f"Ingested dataset '{dataset.name}' ({len(raw_snapshot_rows)} rows, provenance={prov_cat}).",
            changed_fields=["datasets", "dataset_versions"],
            details={"dataset_id": str(dataset.id), "version_tag": v1.version_tag},
        )
        return dataset, v1

    async def validate_existing_dataset(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        dataset: Dataset,
        payload: DatasetValidateRequest,
    ) -> tuple[DatasetVersion, dict[str, Any]]:
        versions = await self._list_versions(db, dataset.id)
        if not versions:
            raise AppError(
                code="DATASET_VERSION_NOT_FOUND",
                message="Dataset has no versions.",
                status_code=HTTPStatus.NOT_FOUND,
            )
        target_version = (
            next((v for v in versions if v.id == payload.version_id), None)
            if payload.version_id
            else versions[0]
        )
        if target_version is None:
            raise AppError(
                code="DATASET_VERSION_NOT_FOUND",
                message="Specified dataset version was not found.",
                status_code=HTTPStatus.NOT_FOUND,
            )

        raw_rows = [
            copy.deepcopy(r.get("raw") or r.get("normalized") or {})
            for r in (target_version.rows_data or [])
        ]
        effective_mapping = payload.column_mapping or dict(target_version.column_mapping or {})
        unit_overrides = dict(payload.unit_overrides or {})
        combos = [c.model_dump() for c in payload.invalid_combinations]

        try:
            report = validate_dataset_rows(
                raw_rows,
                experiment_schema=project.experiment_schema,
                column_mapping=effective_mapping,
                dataset_provenance_category=dataset.provenance_category,
                unit_overrides=unit_overrides,
                invalid_combinations=combos,
                allow_mixed_provenance=payload.allow_mixed_provenance,
            )
        except DatasetValidationError as exc:
            raise AppError(
                code=exc.code,
                message=exc.message,
                status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
                details=exc.details,
            ) from exc

        return target_version, report

    async def create_processed_version(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        dataset: Dataset,
        actor: User,
        payload: DatasetProcessVersionRequest,
    ) -> DatasetVersion:
        versions = await self._list_versions(db, dataset.id)
        if not versions:
            raise AppError(
                code="DATASET_VERSION_NOT_FOUND",
                message="Original dataset version is missing.",
                status_code=HTTPStatus.NOT_FOUND,
            )

        original_v1 = next(
            (v for v in versions if v.version_kind == "original" or v.version_number == 1),
            versions[0],
        )
        parent_ver = (
            next((v for v in versions if v.id == payload.parent_version_id), None)
            if payload.parent_version_id
            else original_v1
        )
        if parent_ver is None:
            raise AppError(
                code="DATASET_VERSION_NOT_FOUND",
                message="Parent dataset version not found.",
                status_code=HTTPStatus.NOT_FOUND,
            )

        if payload.version_tag and payload.version_tag.strip() == original_v1.version_tag:
            raise AppError(
                code="DATASET_VERSION_IMMUTABLE",
                message="Original uploaded dataset version is immutable and cannot be overwritten.",
                status_code=HTTPStatus.CONFLICT,
            )

        next_num = max(v.version_number for v in versions) + 1
        version_tag = (payload.version_tag or f"v{next_num}-processed").strip()
        if any(v.version_tag == version_tag for v in versions):
            raise AppError(
                code="DATASET_VERSION_IMMUTABLE",
                message=f"Dataset version '{version_tag}' already exists and is immutable.",
                status_code=HTTPStatus.CONFLICT,
            )

        # Always start from immutable raw rows of parent (or original) without mutating source
        source_raw_rows = [
            copy.deepcopy(r.get("raw") or r.get("normalized") or {})
            for r in (parent_ver.rows_data or [])
        ]
        cfg_dict = payload.processing_config.model_dump(mode="json")

        try:
            processed = apply_dataset_processing(
                source_raw_rows,
                experiment_schema=project.experiment_schema,
                processing_config=cfg_dict,
                dataset_provenance_category=dataset.provenance_category,
                column_mapping=cfg_dict.get("column_mapping") or dict(parent_ver.column_mapping or {}),
            )
        except DatasetValidationError as exc:
            raise AppError(
                code=exc.code,
                message=exc.message,
                status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
                details=exc.details,
            ) from exc

        new_ver = DatasetVersion(
            dataset_id=dataset.id,
            version_tag=version_tag,
            version_number=next_num,
            version_kind="processed",
            parent_version_id=parent_ver.id,
            is_immutable=True,
            sha256=processed["output_sha256"],
            row_count=processed["processed_row_count"],
            schema_checksum=canonical_json_sha256(project.experiment_schema or {}),
            storage_path=None,
            column_mapping=processed["processing_config"]["column_mapping"],
            validation_report=processed["validation_summary"],
            processing_config=processed["processing_config"],
            processing_config_sha256=processed["processing_config_sha256"],
            transformation_history=processed["transformation_history"],
            provenance_summary=processed["validation_summary"]["provenance_counts"],
            rows_data=processed["processed_rows"],
            metadata_json={
                "excluded_rows": processed["excluded_rows"],
                "notes": payload.notes.strip() if payload.notes else None,
            },
            created_by=actor.id,
        )
        db.add(new_ver)
        await db.flush()

        project.research_history = append_research_history(
            project.research_history,
            actor_id=actor.id,
            event_type="dataset_version_created",
            summary=(
                f"Created processed version '{version_tag}' of dataset '{dataset.name}' "
                f"({processed['processed_row_count']}/{processed['source_row_count']} rows)."
            ),
            changed_fields=["dataset_versions"],
            details={"dataset_id": str(dataset.id), "version_id": str(new_ver.id)},
        )
        return new_ver

    async def verify_reproducibility(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        dataset: Dataset,
        version: DatasetVersion,
    ) -> dict[str, Any]:
        if version.version_kind == "original":
            recomputed = version.sha256
            return {
                "reproducible": True,
                "stored_sha256": version.sha256,
                "recomputed_sha256": recomputed,
                "source_row_count": version.row_count,
                "processed_row_count": version.row_count,
            }

        versions = await self._list_versions(db, dataset.id)
        parent = next(
            (v for v in versions if v.id == version.parent_version_id),
            versions[0],
        )
        source_raw_rows = [
            copy.deepcopy(r.get("raw") or r.get("normalized") or {})
            for r in (parent.rows_data or [])
        ]
        re_run = apply_dataset_processing(
            source_raw_rows,
            experiment_schema=project.experiment_schema,
            processing_config=dict(version.processing_config or {}),
            dataset_provenance_category=dataset.provenance_category,
            column_mapping=dict(version.column_mapping or {}),
        )
        return {
            "reproducible": re_run["output_sha256"] == version.sha256,
            "stored_sha256": version.sha256,
            "recomputed_sha256": re_run["output_sha256"],
            "source_row_count": re_run["source_row_count"],
            "processed_row_count": re_run["processed_row_count"],
        }

    async def create_experiment(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        actor: User,
        payload: ExperimentCreateRequest,
    ) -> Experiment:
        prov_cat = normalize_provenance_category(payload.provenance_category)
        ev_type = EvidenceType(evidence_type_for_provenance(prov_cat))
        now = datetime.now(tz=UTC)
        exp = Experiment(
            project_id=project.id,
            hypothesis_version_id=payload.hypothesis_version_id,
            dataset_version_id=payload.dataset_version_id,
            created_by=actor.id,
            title=payload.title.strip(),
            protocol_spec=dict(payload.protocol_spec or {}),
            status=payload.status,
            provenance_category=prov_cat,
            evidence_type=ev_type,
            schema_snapshot=copy.deepcopy(project.experiment_schema or {}),
            notes=payload.notes.strip() if payload.notes else None,
            created_at=now,
            updated_at=now,
        )
        db.add(exp)
        await db.flush()

        project.research_history = append_research_history(
            project.research_history,
            actor_id=actor.id,
            event_type="experiment_created",
            summary=f"Created experiment '{exp.title}' (provenance={prov_cat}).",
            changed_fields=["experiments"],
            details={"experiment_id": str(exp.id), "provenance_category": prov_cat},
        )
        return exp

    async def record_experiment_result(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        experiment: Experiment,
        actor: User,
        payload: ExperimentResultCreateRequest,
    ) -> ExperimentResult:
        requested_prov = normalize_provenance_category(
            payload.provenance_category or experiment.provenance_category
        )
        # Strict anti-silent-merge guard: result provenance must match parent experiment provenance
        if requested_prov != experiment.provenance_category:
            raise AppError(
                code="PROVENANCE_MIXING_FORBIDDEN",
                message=(
                    f"Experiment result provenance '{requested_prov}' conflicts with parent "
                    f"experiment provenance '{experiment.provenance_category}'. Create a separate "
                    "experiment record instead of mixing provenance categories."
                ),
                status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
                details={
                    "experiment_provenance": experiment.provenance_category,
                    "requested_provenance": requested_prov,
                },
            )

        # Build historical numeric baseline strictly from results with identical provenance_category
        hist_res = await db.execute(select(Experiment).where(Experiment.project_id == project.id))
        same_prov_exps = {
            e.id for e in hist_res.scalars().all() if e.provenance_category == requested_prov
        }
        prior_numeric: dict[str, list[float]] = {}
        if same_prov_exps:
            er_res = await db.execute(select(ExperimentResult))
            for er in er_res.scalars().all():
                if er.experiment_id in same_prov_exps and er.provenance_category == requested_prov:
                    for k, v in (er.normalized_measurements or er.measurements or {}).items():
                        if isinstance(v, (int, float)) and not isinstance(v, bool):
                            prior_numeric.setdefault(k, []).append(float(v))

        try:
            validated = validate_structured_experiment_measurements(
                payload.measurements,
                experiment_schema=project.experiment_schema,
                provenance_category=requested_prov,
                unit_overrides=payload.unit_overrides,
                invalid_combinations=[c.model_dump() for c in payload.invalid_combinations],
                existing_numeric_history=prior_numeric,
            )
        except DatasetValidationError as exc:
            raise AppError(
                code=exc.code,
                message=exc.message,
                status_code=HTTPStatus.UNPROCESSABLE_ENTITY,
                details=exc.details,
            ) from exc

        result = ExperimentResult(
            experiment_id=experiment.id,
            reaction_id=payload.reaction_id,
            dataset_version_id=payload.dataset_version_id or experiment.dataset_version_id,
            recorded_by=actor.id,
            observed_yield_pct=(
                Decimal(str(round(payload.observed_yield_pct, 3)))
                if payload.observed_yield_pct is not None
                else None
            ),
            assay_type=payload.assay_type.strip() if payload.assay_type else None,
            measurements=dict(payload.measurements or {}),
            normalized_measurements=validated["normalized_measurements"],
            unit_normalizations=validated["unit_normalizations"],
            validation_issues=validated["validation_issues"],
            missing_fields=validated["missing_fields"],
            is_outlier=validated["is_outlier"],
            outlier_reasons=validated["outlier_reasons"],
            evidence_type=EvidenceType(validated["evidence_type"]),
            provenance_category=requested_prov,
            source_reference=payload.source_reference.strip() if payload.source_reference else None,
            notes=payload.notes.strip() if payload.notes else None,
        )
        db.add(result)
        await db.flush()
        return result

    async def _list_versions(self, db: AsyncSession, dataset_id: UUID) -> list[DatasetVersion]:
        res = await db.execute(
            select(DatasetVersion).where(DatasetVersion.dataset_id == dataset_id)
        )
        versions = list(res.scalars().all())
        versions.sort(key=lambda v: (v.version_number, v.created_at))
        return versions
