"""Pytest fixtures and in-memory SQLAlchemy session double for LABGENIUS tests."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import pytest
from app.core.config import Settings
from app.core.rate_limit import get_rate_limiter
from app.db.session import get_db_session
from app.main import create_app
from app.core.schema_validation import default_experiment_schema
from app.models.chemistry import (
    Chemical,
    Dataset,
    DatasetVersion,
    Experiment,
    ExperimentResult,
    ModelVersion,
    OptimizationRun,
    Reaction,
    ReactionComponent,
    Recommendation,
)
from app.models.enums import DataClassification, EvidenceType, JobStatus, ProjectVisibility, UserRole
from app.models.literature import (
    DocumentChunk,
    DocumentJob,
    EvidenceReference,
    ExtractedFinding,
    Paper,
    ProjectPaper,
)
from app.models.research import (
    BackgroundJob,
    Hypothesis,
    HypothesisVersion,
    ResearchProject,
    ResearchQuestion,
    ResearchReport,
    User,
)
from app.services.supabase_auth import (
    SupabaseAuthClientProtocol,
    SupabaseAuthSession,
    get_supabase_auth_client,
)
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient


class DummyResult:
    def __init__(self, rows: list[Any] | None = None) -> None:
        self._rows = rows or []

    def all(self) -> list[Any]:
        return self._rows

    def scalar_one_or_none(self) -> Any | None:
        return self._rows[0] if self._rows else None

    def scalars(self) -> DummyResult:
        return self


class FakeAsyncSession:
    """In-memory async session double supporting health, pgvector, user, project, question, and paper queries."""

    def __init__(self, *, fail_ping: bool = False, fail_vector: bool = False) -> None:
        self.fail_ping = fail_ping
        self.fail_vector = fail_vector
        self.users: dict[UUID, User] = {}
        self.projects: dict[UUID, ResearchProject] = {}
        self.questions: dict[UUID, ResearchQuestion] = {}
        self.papers: dict[UUID, Paper] = {}
        self.project_papers: dict[UUID, ProjectPaper] = {}
        self.document_jobs: dict[UUID, DocumentJob] = {}
        self.document_chunks: dict[UUID, DocumentChunk] = {}
        self.extracted_findings: dict[UUID, ExtractedFinding] = {}
        self.evidence_references: dict[UUID, EvidenceReference] = {}
        self.chemicals: dict[UUID, Chemical] = {}
        self.datasets: dict[UUID, Dataset] = {}
        self.dataset_versions: dict[UUID, DatasetVersion] = {}
        self.reactions: dict[UUID, Reaction] = {}
        self.reaction_components: dict[UUID, ReactionComponent] = {}
        self.experiments: dict[UUID, Experiment] = {}
        self.experiment_results: dict[UUID, ExperimentResult] = {}
        self.model_versions: dict[UUID, ModelVersion] = {}
        self.optimization_runs: dict[UUID, OptimizationRun] = {}
        self.recommendations: dict[UUID, Recommendation] = {}
        self.hypotheses: dict[UUID, Hypothesis] = {}
        self.hypothesis_versions: dict[UUID, HypothesisVersion] = {}
        self.background_jobs: dict[UUID, BackgroundJob] = {}
        self.research_reports: dict[UUID, ResearchReport] = {}
        self.rls_actor_uid: str | None = None

    def add(self, obj: Any) -> None:
        now = datetime.now(tz=UTC)
        if isinstance(obj, User):
            if obj.created_at is None:
                obj.created_at = now
            if obj.updated_at is None:
                obj.updated_at = now
            if obj.role is None:
                obj.role = UserRole.RESEARCHER
            self.users[obj.id] = obj
        elif isinstance(obj, ResearchProject):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.updated_at is None:
                obj.updated_at = now
            if obj.visibility is None:
                obj.visibility = ProjectVisibility.PRIVATE
            if obj.data_classification is None:
                obj.data_classification = DataClassification.INTERNAL
            if obj.domain is None:
                obj.domain = "chemistry"
            if obj.status is None:
                obj.status = "active"
            if obj.experiment_schema is None:
                obj.experiment_schema = default_experiment_schema()
            if obj.research_history is None:
                obj.research_history = []
            self.projects[obj.id] = obj
        elif isinstance(obj, ResearchQuestion):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.updated_at is None:
                obj.updated_at = now
            if obj.status is None:
                obj.status = "open"
            if obj.priority is None:
                obj.priority = 1
            self.questions[obj.id] = obj
        elif isinstance(obj, Paper):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.updated_at is None:
                obj.updated_at = now
            if obj.authors is None:
                obj.authors = []
            if obj.external_ids is None:
                obj.external_ids = {}
            if obj.is_open_access is None:
                obj.is_open_access = False
            if obj.ingest_status is None:
                obj.ingest_status = "pending"
            self.papers[obj.id] = obj
        elif isinstance(obj, ProjectPaper):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            self.project_papers[obj.id] = obj
        elif isinstance(obj, DocumentJob):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.updated_at is None:
                obj.updated_at = now
            if obj.status is None:
                obj.status = JobStatus.QUEUED
            if obj.attempt is None:
                obj.attempt = 0
            if obj.max_attempts is None:
                obj.max_attempts = 3
            if obj.progress_pct is None:
                obj.progress_pct = 0
            if obj.checkpoint is None:
                obj.checkpoint = {}
            self.document_jobs[obj.id] = obj
        elif isinstance(obj, DocumentChunk):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.embedding_model is None:
                obj.embedding_model = "BAAI/bge-small-en-v1.5"
            self.document_chunks[obj.id] = obj
        elif isinstance(obj, ExtractedFinding):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.evidence_type is None:
                obj.evidence_type = EvidenceType.AI_INTERPRETED
            if obj.verification_status is None:
                obj.verification_status = "pending"
            if obj.structured_data is None:
                obj.structured_data = {}
            self.extracted_findings[obj.id] = obj
        elif isinstance(obj, EvidenceReference):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            self.evidence_references[obj.id] = obj
        elif isinstance(obj, Chemical):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.hazard_flags is None:
                obj.hazard_flags = {}
            if obj.descriptor_meta is None:
                obj.descriptor_meta = {}
            self.chemicals[obj.id] = obj
        elif isinstance(obj, Dataset):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.source_name is None:
                obj.source_name = "csv_upload"
            if obj.license is None:
                obj.license = "CC-BY-4.0"
            if obj.provenance_category is None:
                obj.provenance_category = "user_entered"
            if obj.default_column_mapping is None:
                obj.default_column_mapping = {}
            if obj.is_archived is None:
                obj.is_archived = False
            if obj.metadata_json is None:
                obj.metadata_json = {}
            self.datasets[obj.id] = obj
        elif isinstance(obj, DatasetVersion):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.version_number is None:
                obj.version_number = 1
            if obj.version_kind is None:
                obj.version_kind = "original"
            if obj.is_immutable is None:
                obj.is_immutable = True
            if obj.column_mapping is None:
                obj.column_mapping = {}
            if obj.validation_report is None:
                obj.validation_report = {}
            if obj.processing_config is None:
                obj.processing_config = {}
            if obj.transformation_history is None:
                obj.transformation_history = []
            if obj.provenance_summary is None:
                obj.provenance_summary = {}
            if obj.rows_data is None:
                obj.rows_data = []
            if obj.split_manifest is None:
                obj.split_manifest = {}
            if obj.metadata_json is None:
                obj.metadata_json = {}
            self.dataset_versions[obj.id] = obj
        elif isinstance(obj, Reaction):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.evidence_type is None:
                obj.evidence_type = EvidenceType.OBSERVED
            if obj.provenance_meta is None:
                obj.provenance_meta = {}
            self.reactions[obj.id] = obj
        elif isinstance(obj, ReactionComponent):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            self.reaction_components[obj.id] = obj
        elif isinstance(obj, Experiment):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.updated_at is None:
                obj.updated_at = now
            if obj.protocol_spec is None:
                obj.protocol_spec = {}
            if obj.status is None:
                obj.status = "planned"
            if obj.provenance_category is None:
                obj.provenance_category = "user_entered"
            if obj.evidence_type is None:
                obj.evidence_type = EvidenceType.OBSERVED
            if obj.schema_snapshot is None:
                obj.schema_snapshot = {}
            self.experiments[obj.id] = obj
        elif isinstance(obj, ExperimentResult):
            if obj.id is None:
                obj.id = uuid4()
            if obj.recorded_at is None:
                obj.recorded_at = now
            if obj.measurements is None:
                obj.measurements = {}
            if obj.normalized_measurements is None:
                obj.normalized_measurements = {}
            if obj.unit_normalizations is None:
                obj.unit_normalizations = []
            if obj.validation_issues is None:
                obj.validation_issues = []
            if obj.missing_fields is None:
                obj.missing_fields = []
            if obj.is_outlier is None:
                obj.is_outlier = False
            if obj.outlier_reasons is None:
                obj.outlier_reasons = []
            if obj.provenance_category is None:
                obj.provenance_category = "user_entered"
            if obj.evidence_type is None:
                obj.evidence_type = EvidenceType.OBSERVED
            self.experiment_results[obj.id] = obj
        elif isinstance(obj, Hypothesis):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.updated_at is None:
                obj.updated_at = now
            if obj.status is None:
                obj.status = "draft"
            if obj.current_version_number is None:
                obj.current_version_number = 1
            if obj.evidence_type is None:
                obj.evidence_type = EvidenceType.AI_INTERPRETED
            self.hypotheses[obj.id] = obj
        elif isinstance(obj, HypothesisVersion):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.approval_status is None:
                obj.approval_status = "pending_review"
            if obj.is_immutable is None:
                obj.is_immutable = False
            if obj.evidence_type is None:
                obj.evidence_type = EvidenceType.AI_INTERPRETED
            self.hypothesis_versions[obj.id] = obj
        elif isinstance(obj, ModelVersion):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.random_seed is None:
                obj.random_seed = 42
            if obj.provenance_category is None:
                obj.provenance_category = "user_entered"
            if obj.split_manifest is None:
                obj.split_manifest = {}
            if obj.leakage_checks is None:
                obj.leakage_checks = {}
            if obj.hyperparams is None:
                obj.hyperparams = {}
            if obj.feature_schema is None:
                obj.feature_schema = {}
            if obj.metrics is None:
                obj.metrics = {}
            if obj.diagnostics is None:
                obj.diagnostics = {}
            if obj.env_manifest is None:
                obj.env_manifest = {}
            if obj.evidence_type is None:
                obj.evidence_type = EvidenceType.PREDICTED
            self.model_versions[obj.id] = obj
        elif isinstance(obj, OptimizationRun):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.objective_mode is None:
                obj.objective_mode = "maximize"
            if obj.provenance_category is None:
                obj.provenance_category = "user_entered"
            if obj.design_space is None:
                obj.design_space = {}
            if obj.status is None:
                obj.status = "completed"
            if obj.benchmark_results is None:
                obj.benchmark_results = {}
            self.optimization_runs[obj.id] = obj
        elif isinstance(obj, Recommendation):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.candidate_params is None:
                obj.candidate_params = {}
            if obj.predicted_ci95 is None:
                obj.predicted_ci95 = {}
            if obj.constraint_validation_status is None:
                obj.constraint_validation_status = "passed"
            if obj.constraint_checks is None:
                obj.constraint_checks = []
            if obj.hazard_flags is None:
                obj.hazard_flags = {}
            if obj.evidence_type is None:
                obj.evidence_type = EvidenceType.PREDICTED
            if obj.source_strategy is None:
                obj.source_strategy = "bayesian_ei"
            if obj.approval_status is None:
                obj.approval_status = "pending"
            self.recommendations[obj.id] = obj
        elif isinstance(obj, BackgroundJob):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.updated_at is None:
                obj.updated_at = now
            if obj.next_run_at is None:
                obj.next_run_at = now
            if obj.status is None:
                obj.status = JobStatus.QUEUED
            if obj.priority is None:
                obj.priority = 100
            if obj.attempt is None:
                obj.attempt = 0
            if obj.max_attempts is None:
                obj.max_attempts = 3
            if obj.progress_pct is None:
                obj.progress_pct = 0
            if obj.pause_requested is None:
                obj.pause_requested = False
            if obj.cancel_requested is None:
                obj.cancel_requested = False
            if obj.checkpoint is None:
                obj.checkpoint = {}
            if obj.result_refs is None:
                obj.result_refs = {}
            self.background_jobs[obj.id] = obj
        elif isinstance(obj, ResearchReport):
            if obj.id is None:
                obj.id = uuid4()
            if obj.created_at is None:
                obj.created_at = now
            if obj.dataset_version_ids is None:
                obj.dataset_version_ids = []
            if obj.model_version_ids is None:
                obj.model_version_ids = []
            if obj.optimization_run_ids is None:
                obj.optimization_run_ids = []
            if obj.provenance_manifest is None:
                obj.provenance_manifest = {}
            if obj.evidence_summary is None:
                obj.evidence_summary = {}
            if obj.structured_sections is None:
                obj.structured_sections = {}
            if obj.limitations is None:
                obj.limitations = []
            if obj.uncertainties is None:
                obj.uncertainties = []
            self.research_reports[obj.id] = obj

    async def flush(self) -> None:
        return None

    async def commit(self) -> None:
        return None

    async def rollback(self) -> None:
        return None

    async def refresh(self, _obj: Any) -> None:
        return None

    async def delete(self, obj: Any) -> None:
        if isinstance(obj, ResearchProject) and obj.id in self.projects:
            del self.projects[obj.id]
            for qid in [k for k, q in self.questions.items() if q.project_id == obj.id]:
                del self.questions[qid]
            for ppid in [k for k, pp in self.project_papers.items() if pp.project_id == obj.id]:
                del self.project_papers[ppid]
        elif isinstance(obj, ResearchQuestion) and obj.id in self.questions:
            del self.questions[obj.id]
        elif isinstance(obj, ProjectPaper) and obj.id in self.project_papers:
            del self.project_papers[obj.id]
        elif isinstance(obj, Paper) and obj.id in self.papers:
            del self.papers[obj.id]
        elif isinstance(obj, EvidenceReference) and obj.id in self.evidence_references:
            del self.evidence_references[obj.id]

    async def execute(self, stmt: Any, params: dict[str, Any] | None = None) -> DummyResult:
        if self.fail_ping:
            raise ConnectionError("Simulated DB unavailability")

        sql = str(stmt)
        if "pg_extension" in sql:
            return DummyResult([] if self.fail_vector else ["vector"])

        if "set_config('request.jwt.claim.sub'" in sql:
            if params and "uid" in params:
                self.rls_actor_uid = str(params["uid"])
            return DummyResult([self.rls_actor_uid])

        if "FROM users" in sql:
            target_id = _extract_uuid_param(stmt)
            if target_id is not None and target_id in self.users:
                return DummyResult([self.users[target_id]])
            return DummyResult([])

        if "FROM workspace_members" in sql:
            return DummyResult([])

        if sql.lstrip().upper().startswith("DELETE FROM document_chunks"):
            compiled_params = stmt.compile().params
            paper_id = next((v for k, v in compiled_params.items() if k.startswith("paper_id")), None)
            for cid in [k for k, c in self.document_chunks.items() if paper_id is None or c.paper_id == paper_id]:
                del self.document_chunks[cid]
            return DummyResult([])

        if sql.lstrip().upper().startswith("DELETE FROM extracted_findings"):
            compiled_params = stmt.compile().params
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            paper_id = next((v for k, v in compiled_params.items() if k.startswith("paper_id")), None)
            for fid in [
                k
                for k, f in self.extracted_findings.items()
                if (pid is None or f.project_id == pid) and (paper_id is None or f.paper_id == paper_id)
            ]:
                del self.extracted_findings[fid]
            return DummyResult([])

        if "FROM document_jobs" in sql:
            compiled_params = stmt.compile().params
            jid = next((v for k, v in compiled_params.items() if k.startswith("id_")), None)
            if jid is None and "id" in compiled_params:
                jid = compiled_params["id"]
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            paper_id = next((v for k, v in compiled_params.items() if k.startswith("paper_id")), None)
            idem = next((v for k, v in compiled_params.items() if k.startswith("idempotency_key")), None)
            matched = [
                j
                for j in self.document_jobs.values()
                if (jid is None or j.id == jid)
                and (pid is None or j.project_id == pid)
                and (paper_id is None or j.paper_id == paper_id)
                and (idem is None or j.idempotency_key == idem)
            ]
            matched.sort(key=lambda item: item.created_at, reverse=True)
            return DummyResult(matched)

        if "FROM document_chunks" in sql:
            compiled_params = stmt.compile().params
            paper_id = next((v for k, v in compiled_params.items() if k.startswith("paper_id")), None)
            page_num = next((v for k, v in compiled_params.items() if k.startswith("page_num")), None)
            matched = [
                c
                for c in self.document_chunks.values()
                if (paper_id is None or c.paper_id == paper_id)
                and (page_num is None or c.page_num == page_num)
            ]
            matched.sort(key=lambda item: item.chunk_index)
            return DummyResult(matched)

        if "FROM evidence_references" in sql:
            compiled_params = stmt.compile().params
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            hid = next((v for k, v in compiled_params.items() if k.startswith("hypothesis_id")), None)
            hvid = next((v for k, v in compiled_params.items() if k.startswith("hypothesis_version_id")), None)
            matched_refs = [
                r
                for r in self.evidence_references.values()
                if (pid is None or r.project_id == pid)
                and (hid is None or r.hypothesis_id == hid)
                and (hvid is None or r.hypothesis_version_id == hvid)
            ]
            matched_refs.sort(key=lambda item: item.created_at)
            return DummyResult(matched_refs)

        if "FROM chemicals" in sql:
            compiled_params = stmt.compile().params
            ik = next((v for k, v in compiled_params.items() if k.startswith("inchikey")), None)
            cs = next((v for k, v in compiled_params.items() if k.startswith("canonical_smiles")), None)
            matched_chems = [
                c
                for c in self.chemicals.values()
                if (ik is None or c.inchikey == ik) and (cs is None or c.canonical_smiles == cs)
            ]
            return DummyResult(matched_chems)

        if "FROM reaction_components" in sql:
            compiled_params = stmt.compile().params
            rid = next((v for k, v in compiled_params.items() if k.startswith("reaction_id")), None)
            matched_rc = [
                rc
                for rc in self.reaction_components.values()
                if (rid is None or rc.reaction_id == rid)
            ]
            return DummyResult(matched_rc)

        if "FROM reactions" in sql:
            compiled_params = stmt.compile().params
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            matched_rxns = [
                r for r in self.reactions.values() if (pid is None or r.project_id == pid)
            ]
            return DummyResult(matched_rxns)

        if "FROM dataset_versions" in sql:
            compiled_params = stmt.compile().params
            vid = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            did = next((v for k, v in compiled_params.items() if k.startswith("dataset_id")), None)
            matched_dvs = [
                dv
                for dv in self.dataset_versions.values()
                if (vid is None or dv.id == vid) and (did is None or dv.dataset_id == did)
            ]
            matched_dvs.sort(key=lambda item: (item.version_number, item.created_at))
            return DummyResult(matched_dvs)

        if "FROM datasets" in sql:
            compiled_params = stmt.compile().params
            did = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            name_val = next((v for k, v in compiled_params.items() if k.startswith("name")), None)
            matched_ds = [
                ds
                for ds in self.datasets.values()
                if (did is None or ds.id == did)
                and (pid is None or ds.project_id == pid)
                and (name_val is None or ds.name == name_val)
            ]
            return DummyResult(matched_ds)

        if "FROM experiment_results" in sql:
            compiled_params = stmt.compile().params
            erid = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            eid = next((v for k, v in compiled_params.items() if k.startswith("experiment_id")), None)
            matched_ers = [
                er
                for er in self.experiment_results.values()
                if (erid is None or er.id == erid) and (eid is None or er.experiment_id == eid)
            ]
            return DummyResult(matched_ers)

        if "FROM model_versions" in sql:
            compiled_params = stmt.compile().params
            mid = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            dvid = next((v for k, v in compiled_params.items() if k.startswith("dataset_version_id")), None)
            matched_mvs = [
                mv
                for mv in self.model_versions.values()
                if (mid is None or mv.id == mid)
                and (pid is None or mv.project_id == pid)
                and (dvid is None or mv.dataset_version_id == dvid)
            ]
            matched_mvs.sort(key=lambda item: item.created_at, reverse=True)
            return DummyResult(matched_mvs)

        if "FROM optimization_runs" in sql:
            compiled_params = stmt.compile().params
            oid = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            matched_runs = [
                r
                for r in self.optimization_runs.values()
                if (oid is None or r.id == oid) and (pid is None or r.project_id == pid)
            ]
            matched_runs.sort(key=lambda item: item.created_at, reverse=True)
            return DummyResult(matched_runs)

        if "FROM recommendations" in sql:
            compiled_params = stmt.compile().params
            rid = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            orid = next((v for k, v in compiled_params.items() if k.startswith("optimization_run_id")), None)
            matched_recs = [
                rec
                for rec in self.recommendations.values()
                if (rid is None or rec.id == rid)
                and (orid is None or rec.optimization_run_id == orid)
            ]
            matched_recs.sort(key=lambda item: (item.iteration, item.created_at))
            return DummyResult(matched_recs)

        if "FROM background_jobs" in sql:
            compiled_params = stmt.compile().params
            bjid = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            idem = next((v for k, v in compiled_params.items() if k.startswith("idempotency_key")), None)
            matched_bjs = [
                bj
                for bj in self.background_jobs.values()
                if (bjid is None or bj.id == bjid)
                and (pid is None or bj.project_id == pid)
                and (idem is None or bj.idempotency_key == idem)
            ]
            matched_bjs.sort(key=lambda item: item.created_at, reverse=True)
            return DummyResult(matched_bjs)

        if "FROM research_reports" in sql:
            compiled_params = stmt.compile().params
            rrid = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            matched_rrs = [
                rr
                for rr in self.research_reports.values()
                if (rrid is None or rr.id == rrid) and (pid is None or rr.project_id == pid)
            ]
            matched_rrs.sort(key=lambda item: item.created_at, reverse=True)
            return DummyResult(matched_rrs)

        if "FROM experiments" in sql:
            compiled_params = stmt.compile().params
            eid = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            matched_exps = [
                e
                for e in self.experiments.values()
                if (eid is None or e.id == eid) and (pid is None or e.project_id == pid)
            ]
            return DummyResult(matched_exps)

        if "FROM hypothesis_versions" in sql:
            compiled_params = stmt.compile().params
            vid = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            hid = next((v for k, v in compiled_params.items() if k.startswith("hypothesis_id")), None)
            matched_vers = [
                v
                for v in self.hypothesis_versions.values()
                if (vid is None or v.id == vid) and (hid is None or v.hypothesis_id == hid)
            ]
            matched_vers.sort(key=lambda item: item.version_number)
            return DummyResult(matched_vers)

        if "FROM hypotheses" in sql:
            compiled_params = stmt.compile().params
            hid = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            matched_hyps = [
                h
                for h in self.hypotheses.values()
                if (hid is None or h.id == hid) and (pid is None or h.project_id == pid)
            ]
            return DummyResult(matched_hyps)

        if "FROM extracted_findings" in sql:
            compiled_params = stmt.compile().params
            fid = next((v for k, v in compiled_params.items() if k == "id" or k.startswith("id_")), None)
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            paper_id = next((v for k, v in compiled_params.items() if k.startswith("paper_id")), None)
            cat = next((v for k, v in compiled_params.items() if k.startswith("category")), None)
            ver = next((v for k, v in compiled_params.items() if k.startswith("verification_status")), None)
            page_num = next((v for k, v in compiled_params.items() if k.startswith("page_num")), None)
            matched = [
                f
                for f in self.extracted_findings.values()
                if (fid is None or f.id == fid)
                and (pid is None or f.project_id == pid)
                and (paper_id is None or f.paper_id == paper_id)
                and (cat is None or f.category == cat)
                and (ver is None or f.verification_status == ver)
                and (page_num is None or f.page_num == page_num)
            ]
            matched.sort(key=lambda item: ((item.page_num or 0), item.created_at))
            return DummyResult(matched)

        if "FROM project_papers" in sql:
            compiled_params = stmt.compile().params
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            paper_id = next((v for k, v in compiled_params.items() if k.startswith("paper_id")), None)
            matched = [
                pp
                for pp in self.project_papers.values()
                if (pid is None or pp.project_id == pid)
                and (paper_id is None or pp.paper_id == paper_id)
            ]
            matched.sort(key=lambda item: item.created_at, reverse=True)
            return DummyResult(matched)

        if "FROM papers" in sql:
            compiled_params = stmt.compile().params
            owner_id = next((v for k, v in compiled_params.items() if k.startswith("uploaded_by")), None)
            id_in = next((v for k, v in compiled_params.items() if k.startswith("id")), None)
            doi_param = next((v for k, v in compiled_params.items() if k.startswith("doi")), None)
            sha_param = next((v for k, v in compiled_params.items() if k.startswith("sha256")), None)
            if isinstance(id_in, list):
                id_set = set(id_in)
                return DummyResult([p for p in self.papers.values() if p.id in id_set])

            dois_set = set(doi_param) if isinstance(doi_param, list) else ({doi_param} if doi_param else set())
            shas_set = set(sha_param) if isinstance(sha_param, list) else ({sha_param} if sha_param else set())
            matched_papers = []
            for p in self.papers.values():
                if owner_id is not None and p.uploaded_by != owner_id:
                    continue
                if dois_set or shas_set:
                    if (p.doi and p.doi in dois_set) or (p.sha256 in shas_set):
                        matched_papers.append(p)
                else:
                    matched_papers.append(p)
            return DummyResult(matched_papers)

        if "FROM research_questions" in sql:
            compiled_params = stmt.compile().params
            qid = next((v for k, v in compiled_params.items() if k.startswith("id")), None)
            pid = next((v for k, v in compiled_params.items() if k.startswith("project_id")), None)
            if qid is not None:
                q = self.questions.get(qid)
                if q is not None and (pid is None or q.project_id == pid):
                    return DummyResult([q])
                return DummyResult([])
            if isinstance(pid, list):
                pid_set = set(pid)
                matched = [q for q in self.questions.values() if q.project_id in pid_set]
            elif pid is not None:
                matched = [q for q in self.questions.values() if q.project_id == pid]
            else:
                matched = list(self.questions.values())
            matched.sort(key=lambda item: (item.priority, item.created_at))
            return DummyResult(matched)

        if "FROM research_projects" in sql:
            compiled_params = stmt.compile().params
            if any(k.startswith("slug") for k in compiled_params):
                slug_val = next(v for k, v in compiled_params.items() if k.startswith("slug"))
                matched = [p for p in self.projects.values() if p.slug == slug_val]
                return DummyResult(matched)

            if any(k.startswith("id") for k in compiled_params):
                pid = next(v for k, v in compiled_params.items() if k.startswith("id"))
                proj = self.projects.get(pid)
                return DummyResult([proj] if proj else [])

            caller_id = next(
                (v for k, v in compiled_params.items() if "owner_id" in k),
                None,
            )
            owned_only = "OR research_projects.visibility" not in sql
            status_val = next(
                (v for k, v in compiled_params.items() if k.startswith("status")),
                None,
            )
            accessible = [
                p
                for p in self.projects.values()
                if (
                    (p.owner_id == caller_id)
                    if owned_only
                    else (p.owner_id == caller_id or p.visibility == ProjectVisibility.PUBLIC)
                )
                and (status_val is None or p.status == status_val)
            ]
            accessible.sort(key=lambda p: (p.updated_at, p.created_at), reverse=True)
            return DummyResult(accessible)

        return DummyResult([1])


def _extract_uuid_param(stmt: Any) -> UUID | None:
    try:
        params = stmt.compile().params
        for val in params.values():
            if isinstance(val, UUID):
                return val
    except Exception:
        return None
    return None


class FakeSupabaseAuthClient(SupabaseAuthClientProtocol):
    """Deterministic Supabase GoTrue client fake for contract tests."""

    def __init__(self) -> None:
        self.accounts: dict[str, tuple[UUID, str, str | None]] = {}
        self.revoked_tokens: set[str] = set()

    async def sign_up(
        self, *, email: str, password: str, full_name: str | None
    ) -> SupabaseAuthSession:
        uid = uuid4()
        self.accounts[email] = (uid, password, full_name)
        return SupabaseAuthSession(
            user_id=uid,
            email=email,
            full_name=full_name,
            access_token=f"fake-access-{uid}",
            refresh_token=f"fake-refresh-{uid}",
            expires_in=3600,
            token_type="bearer",
            email_confirmation_required=False,
        )

    async def sign_in_with_password(self, *, email: str, password: str) -> SupabaseAuthSession:
        entry = self.accounts.get(email)
        if entry is None or entry[1] != password:
            from app.core.errors import AppError
            from fastapi import status

            raise AppError(
                code="INVALID_CREDENTIALS",
                message="Invalid login credentials.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )
        uid, _pw, full_name = entry
        return SupabaseAuthSession(
            user_id=uid,
            email=email,
            full_name=full_name,
            access_token=f"fake-access-{uid}",
            refresh_token=f"fake-refresh-{uid}",
            expires_in=3600,
            token_type="bearer",
            email_confirmation_required=False,
        )

    async def refresh_session(self, *, refresh_token: str) -> SupabaseAuthSession:
        uid = uuid4()
        return SupabaseAuthSession(
            user_id=uid,
            email="refreshed@labgenius.org",
            full_name=None,
            access_token=f"fake-access-{uid}",
            refresh_token=f"fake-refresh-{uid}",
            expires_in=3600,
            token_type="bearer",
            email_confirmation_required=False,
        )

    async def sign_out(self, *, access_token: str) -> None:
        self.revoked_tokens.add(access_token)


@pytest.fixture
def test_settings() -> Settings:
    return Settings(
        app_env="test",
        log_format="json",
        database_url="postgresql+psycopg://u:p@aws-0-us-east-1.pooler.supabase.com:6543/postgres",
        direct_migration_database_url=(
            "postgresql+psycopg://u:p@aws-0-us-east-1.pooler.supabase.com:5432/postgres"
        ),
        supabase_url="https://example.supabase.co",
        supabase_anon_key="test-anon-key",
        supabase_jwt_secret="unit-test-secret-only-not-for-production-32bytes",
        cors_allowed_origins="http://localhost:3000",
        rate_limit_auth_per_min=5,
        rate_limit_api_per_min=50,
    )


@pytest.fixture
def fake_session() -> FakeAsyncSession:
    return FakeAsyncSession()


@pytest.fixture
def fake_auth_client() -> FakeSupabaseAuthClient:
    return FakeSupabaseAuthClient()


@pytest.fixture
def app_instance(
    test_settings: Settings,
    fake_session: FakeAsyncSession,
    fake_auth_client: FakeSupabaseAuthClient,
) -> FastAPI:
    get_rate_limiter().reset()
    app = create_app(settings_override=test_settings)

    async def _override_db() -> AsyncGenerator[FakeAsyncSession, None]:
        yield fake_session

    app.dependency_overrides[get_db_session] = _override_db
    app.dependency_overrides[get_supabase_auth_client] = lambda: fake_auth_client
    return app


@pytest.fixture
async def client(app_instance: FastAPI) -> AsyncGenerator[AsyncClient, None]:
    transport = ASGITransport(app=app_instance)
    async with AsyncClient(transport=transport, base_url="http://test") as async_client:
        yield async_client
