"""PostgreSQL-backed 15-node LangGraph research workflow orchestrator with human-in-the-loop gates and report generation."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit_event
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.workflow_engine import (
    NODE_INDEX,
    NODE_LABELS,
    WORKFLOW_NODES,
    ResearchWorkflowState,
    TransientWorkflowError,
    WorkflowError,
    WorkflowInterrupt,
    compile_langgraph_topology,
    compute_checkpoint_ref,
    compute_progress_pct,
    create_initial_workflow_state,
    langgraph_runtime_available,
    resolve_conditional_transition,
    synthesize_research_report_payload,
)
from app.models.chemistry import (
    Dataset,
    DatasetVersion,
    Experiment,
    ExperimentResult,
    ModelVersion,
    OptimizationRun,
    Recommendation,
)
from app.models.enums import EvidenceType, JobStatus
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
)
from app.schemas.hypothesis import HypothesisGenerateRequest
from app.schemas.modeling import OptimizationRunCreateRequest, TrainModelsRequest
from app.schemas.workflow import (
    ApprovalQueueItem,
    GenerateReportRequest,
    WorkflowApprovalRequest,
    WorkflowResumeRequest,
    WorkflowStartRequest,
)
from app.services.hypothesis.manager import HypothesisLifecycleService
from app.services.modeling.trainer import train_models_for_project
from app.services.optimization.bayesian import create_optimization_campaign

logger = logging.getLogger("labgenius.workflow")

INFRASTRUCTURE_NOTICE = (
    "Checkpoints persist to PostgreSQL after every workflow node without Redis or Celery. "
    "Free-tier Railway containers may sleep or restart between requests; resume explicitly from the latest checkpoint."
)

CRITICAL_FINDING_CATEGORIES = frozenset({"reaction_yield", "temperature", "catalysts", "limitations"})


def _utc_now() -> datetime:
    return datetime.now(tz=UTC)


def _sync_job_from_state(job: BackgroundJob, state: ResearchWorkflowState, step_idx: int) -> None:
    completed = list(state.get("completed_nodes") or [])
    thread_id = str(state.get("thread_id") or job.workflow_thread_id or f"wf-{job.id}")
    ckpt_ref = compute_checkpoint_ref(thread_id, state.get("current_node"), step_idx, dict(state))
    state["checkpoint_ref"] = ckpt_ref
    state["progress_pct"] = compute_progress_pct(completed)

    job.progress_pct = int(state["progress_pct"])
    job.current_stage = state.get("next_node") or state.get("current_node")
    job.checkpoint_ref = ckpt_ref
    job.workflow_thread_id = thread_id
    job.checkpoint = dict(state)
    job.updated_at = _utc_now()


async def generate_project_report(
    session: AsyncSession,
    *,
    project: ResearchProject,
    actor_id: UUID,
    payload: GenerateReportRequest | None = None,
) -> ResearchReport:
    """Gather all project artifacts cleanly and synthesize a deterministic reproducible report."""
    settings = get_settings()
    req = payload or GenerateReportRequest()

    q_res = await session.execute(
        select(ResearchQuestion).where(ResearchQuestion.project_id == project.id)
    )
    questions = [
        {"id": str(q.id), "question_text": q.question_text, "status": q.status}
        for q in q_res.scalars().all()
    ]

    pp_res = await session.execute(select(ProjectPaper).where(ProjectPaper.project_id == project.id))
    paper_ids = [pp.paper_id for pp in pp_res.scalars().all()]
    papers: list[dict[str, Any]] = []
    if paper_ids:
        p_res = await session.execute(select(Paper).where(Paper.id.in_(paper_ids)))
        papers = [
            {
                "id": str(p.id),
                "title": p.title,
                "doi": p.doi,
                "publication_year": p.publication_year,
                "source_provider": p.source_provider,
                "is_open_access": p.is_open_access,
                "license_note": p.license_note,
            }
            for p in p_res.scalars().all()
        ]

    f_res = await session.execute(
        select(ExtractedFinding).where(ExtractedFinding.project_id == project.id)
    )
    findings = [
        {
            "id": str(f.id),
            "category": f.category,
            "finding_text": f.finding_text,
            "extracted_value": f.extracted_value,
            "unit": f.unit,
            "page_num": f.page_num,
            "section_title": f.section_title,
            "verification_status": f.verification_status,
            "verification_note": f.verification_note,
            "evidence_type": f.evidence_type.value if hasattr(f.evidence_type, "value") else str(f.evidence_type),
            "is_ai_interpretation": f.is_ai_interpretation,
            "confidence": float(f.confidence) if f.confidence is not None else None,
        }
        for f in f_res.scalars().all()[: settings.report_max_evidence_items]
    ]

    er_ref_res = await session.execute(
        select(EvidenceReference).where(EvidenceReference.project_id == project.id)
    )
    evidence_refs = [
        {
            "id": str(er.id),
            "target_type": er.target_type,
            "support_stance": er.support_stance,
            "rationale": er.rationale,
        }
        for er in er_ref_res.scalars().all()
    ]

    h_res = await session.execute(select(Hypothesis).where(Hypothesis.project_id == project.id))
    hyp_rows = list(h_res.scalars().all())
    hypotheses_out: list[dict[str, Any]] = []
    for h in hyp_rows:
        hv_res = await session.execute(
            select(HypothesisVersion).where(HypothesisVersion.hypothesis_id == h.id)
        )
        versions = [
            {
                "id": str(v.id),
                "version_number": v.version_number,
                "statement": v.statement,
                "falsification_criteria": v.falsification_criteria,
                "approval_status": v.approval_status,
                "review_note": v.review_note,
                "evidence_type": v.evidence_type.value if hasattr(v.evidence_type, "value") else str(v.evidence_type),
            }
            for v in hv_res.scalars().all()
        ]
        hypotheses_out.append(
            {
                "id": str(h.id),
                "title": h.title,
                "status": h.status,
                "approved_version_id": str(h.approved_version_id) if h.approved_version_id else None,
                "versions": versions,
            }
        )

    ds_res = await session.execute(select(Dataset).where(Dataset.project_id == project.id))
    ds_list = list(ds_res.scalars().all())
    dataset_versions_out: list[dict[str, Any]] = []
    for ds in ds_list:
        dv_res = await session.execute(
            select(DatasetVersion).where(DatasetVersion.dataset_id == ds.id)
        )
        for dv in dv_res.scalars().all():
            dataset_versions_out.append(
                {
                    "id": str(dv.id),
                    "dataset_id": str(ds.id),
                    "dataset_name": ds.name,
                    "version_tag": dv.version_tag,
                    "version_kind": dv.version_kind,
                    "row_count": dv.row_count,
                    "sha256": dv.sha256,
                    "provenance_category": ds.provenance_category,
                }
            )

    exp_res = await session.execute(select(Experiment).where(Experiment.project_id == project.id))
    exp_ids = [e.id for e in exp_res.scalars().all()]
    experiment_results_out: list[dict[str, Any]] = []
    for eid in exp_ids:
        res_q = await session.execute(
            select(ExperimentResult).where(ExperimentResult.experiment_id == eid)
        )
        for er in res_q.scalars().all():
            experiment_results_out.append(
                {
                    "id": str(er.id),
                    "experiment_id": str(er.experiment_id),
                    "observed_yield_pct": float(er.observed_yield_pct) if er.observed_yield_pct is not None else None,
                    "measurements": er.measurements or {},
                    "provenance_category": er.provenance_category,
                    "evidence_type": er.evidence_type.value if hasattr(er.evidence_type, "value") else str(er.evidence_type),
                    "recorded_at": er.recorded_at.isoformat() if er.recorded_at else None,
                }
            )

    mv_res = await session.execute(select(ModelVersion).where(ModelVersion.project_id == project.id))
    model_versions_out = [
        {
            "id": str(mv.id),
            "dataset_version_id": str(mv.dataset_version_id),
            "algorithm": mv.algorithm,
            "random_seed": mv.random_seed,
            "split_strategy": mv.split_strategy,
            "leakage_checks": mv.leakage_checks or {},
            "metrics": mv.metrics or {},
            "artifact_sha256": mv.artifact_sha256,
        }
        for mv in mv_res.scalars().all()
    ]

    op_res = await session.execute(select(OptimizationRun).where(OptimizationRun.project_id == project.id))
    op_runs_list = list(op_res.scalars().all())
    optimization_runs_out = [
        {
            "id": str(op.id),
            "dataset_version_id": str(op.dataset_version_id),
            "model_version_id": str(op.model_version_id),
            "acquisition_fn": op.acquisition_fn,
            "objective_mode": op.objective_mode,
            "xi": float(op.xi),
            "budget_iters": op.budget_iters,
            "benchmark_results": op.benchmark_results or {},
        }
        for op in op_runs_list
    ]

    recs_out: list[dict[str, Any]] = []
    for op in op_runs_list:
        rec_q = await session.execute(
            select(Recommendation).where(Recommendation.optimization_run_id == op.id)
        )
        for rec in rec_q.scalars().all():
            recs_out.append(
                {
                    "id": str(rec.id),
                    "optimization_run_id": str(rec.optimization_run_id),
                    "iteration": rec.iteration,
                    "candidate_params": rec.candidate_params or {},
                    "predicted_mean": float(rec.predicted_mean) if rec.predicted_mean is not None else None,
                    "predicted_std": float(rec.predicted_std) if rec.predicted_std is not None else None,
                    "predicted_ci95": rec.predicted_ci95 or {},
                    "acquisition_score": float(rec.acquisition_score) if rec.acquisition_score is not None else None,
                    "approval_status": rec.approval_status,
                    "actual_observed_value": float(rec.actual_observed_value) if rec.actual_observed_value is not None else None,
                }
            )

    synth = synthesize_research_report_payload(
        project_title=project.title,
        research_objective=project.research_objective,
        domain=project.domain,
        questions=questions,
        papers=papers,
        findings=findings,
        evidence_references=evidence_refs,
        hypotheses=hypotheses_out,
        experiment_results=experiment_results_out,
        dataset_versions=dataset_versions_out,
        model_versions=model_versions_out,
        optimization_runs=optimization_runs_out,
        recommendations=recs_out,
        extra_limitations=req.extra_limitations,
        extra_uncertainties=req.extra_uncertainties,
    )

    report = ResearchReport(
        project_id=project.id,
        created_by=actor_id,
        background_job_id=req.background_job_id,
        title=req.title or synth["title"],
        report_markdown=synth["report_markdown"],
        report_sha256=synth["report_sha256"],
        dataset_version_ids=synth["dataset_version_ids"],
        model_version_ids=synth["model_version_ids"],
        optimization_run_ids=synth["optimization_run_ids"],
        provenance_manifest=synth["provenance_manifest"],
        evidence_summary=synth["evidence_summary"],
        structured_sections=synth["structured_sections"],
        limitations=synth["limitations"],
        uncertainties=synth["uncertainties"],
    )
    session.add(report)
    await session.flush()
    return report


class WorkflowOrchestrator:
    """Executes and resumes the 15-node LangGraph workflow with PostgreSQL persistence."""

    def __init__(self) -> None:
        self._settings = get_settings()

    async def _build_pending_approvals_for_gate(
        self,
        session: AsyncSession,
        *,
        project_id: UUID,
        gate: str,
        state: ResearchWorkflowState,
    ) -> list[dict[str, Any]]:
        pending: list[dict[str, Any]] = []
        if gate == "human_approval":
            # 1. Critical extraction findings / pending corrections
            f_res = await session.execute(
                select(ExtractedFinding).where(ExtractedFinding.project_id == project_id)
            )
            for f in f_res.scalars().all():
                if f.verification_status == "pending" and (
                    f.category in CRITICAL_FINDING_CATEGORIES or f.is_ai_interpretation
                ):
                    pending.append(
                        {
                            "gate": "human_approval",
                            "item_type": "extraction_correction",
                            "item_id": str(f.id),
                            "title": f"Verify critical extraction ({f.category})",
                            "summary": f.finding_text,
                            "status": "pending",
                            "evidence_type": f.evidence_type.value if hasattr(f.evidence_type, "value") else str(f.evidence_type),
                            "metadata": {
                                "extracted_value": f.extracted_value,
                                "unit": f.unit,
                                "page_num": f.page_num,
                            },
                        }
                    )

            # 2. Hypotheses needing researcher approval
            h_res = await session.execute(
                select(Hypothesis).where(Hypothesis.project_id == project_id)
            )
            for h in h_res.scalars().all():
                hv_res = await session.execute(
                    select(HypothesisVersion).where(HypothesisVersion.hypothesis_id == h.id)
                )
                versions = list(hv_res.scalars().all())
                latest = max(versions, key=lambda v: v.version_number) if versions else None
                if latest is not None and latest.approval_status == "pending_review":
                    pending.append(
                        {
                            "gate": "human_approval",
                            "item_type": "hypothesis",
                            "item_id": str(latest.id),
                            "title": f"Approve hypothesis: {h.title} (v{latest.version_number})",
                            "summary": latest.statement,
                            "status": "pending",
                            "evidence_type": latest.evidence_type.value if hasattr(latest.evidence_type, "value") else str(latest.evidence_type),
                            "metadata": {"hypothesis_id": str(h.id), "version_number": latest.version_number},
                        }
                    )

        elif gate == "recommendation_review":
            run_id_str = (state.get("optimization_refs") or {}).get("optimization_run_id")
            if run_id_str:
                rec_res = await session.execute(
                    select(Recommendation).where(Recommendation.optimization_run_id == UUID(str(run_id_str)))
                )
                for rec in rec_res.scalars().all():
                    if rec.approval_status == "pending":
                        pending.append(
                            {
                                "gate": "recommendation_review",
                                "item_type": "recommendation",
                                "item_id": str(rec.id),
                                "title": f"Review Recommendation #{rec.iteration}",
                                "summary": rec.explanation or str(rec.candidate_params),
                                "status": "pending",
                                "evidence_type": "predicted",
                                "metadata": {
                                    "candidate_params": rec.candidate_params,
                                    "predicted_mean": float(rec.predicted_mean) if rec.predicted_mean is not None else None,
                                    "predicted_std": float(rec.predicted_std) if rec.predicted_std is not None else None,
                                },
                            }
                        )
        return pending

    async def _execute_node(
        self,
        session: AsyncSession,
        *,
        project: ResearchProject,
        actor_id: UUID,
        node_name: str,
        state: ResearchWorkflowState,
        config: dict[str, Any],
    ) -> dict[str, Any]:
        """Execute a single deterministic LangGraph node handler."""
        # Optional simulated transient fault injection for retry verification
        inject_target = state.get("inject_transient_failure_once")
        if inject_target == node_name and int(state.get("retry_count", 0)) == 0:
            raise TransientWorkflowError(
                code="UPSTREAM_TRANSIENT_TIMEOUT",
                message=f"Simulated transient infrastructure timeout during '{node_name}'.",
            )

        if node_name == "research_input_validation":
            schema = project.experiment_schema or {}
            ind_vars = list(schema.get("independent_variables") or [])
            if not (project.research_objective or "").strip() and not ind_vars:
                raise WorkflowError(
                    "Research project requires a research objective or experiment schema before workflow execution."
                )
            q_res = await session.execute(
                select(ResearchQuestion).where(ResearchQuestion.project_id == project.id)
            )
            return {
                "independent_var_count": len(ind_vars),
                "question_count": len(list(q_res.scalars().all())),
                "validated": True,
            }

        if node_name == "literature_discovery":
            pp_res = await session.execute(
                select(ProjectPaper).where(ProjectPaper.project_id == project.id)
            )
            links = list(pp_res.scalars().all())
            paper_ids = [str(pp.paper_id) for pp in links]
            state["literature_summary"] = {"paper_count": len(paper_ids), "paper_ids": paper_ids}
            return state["literature_summary"]

        if node_name == "document_processing":
            dj_res = await session.execute(
                select(DocumentJob).where(DocumentJob.project_id == project.id)
            )
            doc_jobs = list(dj_res.scalars().all())
            chunk_count = 0
            for pid_str in (state.get("literature_summary") or {}).get("paper_ids", []):
                ch_res = await session.execute(
                    select(DocumentChunk).where(DocumentChunk.paper_id == UUID(pid_str))
                )
                chunk_count += len(list(ch_res.scalars().all()))
            state["document_summary"] = {
                "document_jobs": len(doc_jobs),
                "chunks_available": chunk_count,
            }
            return state["document_summary"]

        if node_name == "scientific_information_extraction":
            f_res = await session.execute(
                select(ExtractedFinding).where(ExtractedFinding.project_id == project.id)
            )
            findings = list(f_res.scalars().all())
            critical_pending = [
                str(f.id)
                for f in findings
                if f.verification_status == "pending"
                and (f.category in CRITICAL_FINDING_CATEGORIES or f.is_ai_interpretation)
            ]
            state["extraction_summary"] = {
                "total_findings": len(findings),
                "approved_findings": sum(1 for f in findings if f.verification_status == "approved"),
                "critical_pending_ids": critical_pending,
            }
            return state["extraction_summary"]

        if node_name == "evidence_validation":
            er_res = await session.execute(
                select(EvidenceReference).where(EvidenceReference.project_id == project.id)
            )
            refs = list(er_res.scalars().all())
            critical_pending = (state.get("extraction_summary") or {}).get("critical_pending_ids", [])
            state["evidence_summary"] = {
                "evidence_reference_count": len(refs),
                "requires_extraction_review": bool(critical_pending),
                "critical_pending_count": len(critical_pending),
            }
            return state["evidence_summary"]

        if node_name == "context_construction":
            ext = state.get("extraction_summary") or {}
            lit = state.get("literature_summary") or {}
            state["context_summary"] = {
                "papers_linked": lit.get("paper_count", 0),
                "approved_findings_grounded": ext.get("approved_findings", 0),
                "epistemic_separation_enforced": True,
            }
            return state["context_summary"]

        if node_name == "hypothesis_generation":
            if "hypothesis_generation" in (state.get("completed_nodes") or []):
                state["revision_cycles"] = int(state.get("revision_cycles", 0)) + 1
            h_res = await session.execute(
                select(Hypothesis).where(Hypothesis.project_id == project.id)
            )
            existing = list(h_res.scalars().all())
            if not existing and config.get("auto_draft_hypothesis", True):
                svc = HypothesisLifecycleService(settings=self._settings)
                hyp = await svc.generate_with_gemini(
                    session,
                    project=project,
                    actor_id=actor_id,
                    payload=HypothesisGenerateRequest(
                        question_id=UUID(config["question_id"]) if config.get("question_id") else None,
                        additional_context="Generated inside controlled LangGraph research workflow.",
                    ),
                )
                existing = [hyp]
            refs_out: list[dict[str, Any]] = []
            for h in existing:
                hv_res = await session.execute(
                    select(HypothesisVersion).where(HypothesisVersion.hypothesis_id == h.id)
                )
                vers = list(hv_res.scalars().all())
                latest = max(vers, key=lambda v: v.version_number) if vers else None
                refs_out.append(
                    {
                        "hypothesis_id": str(h.id),
                        "title": h.title,
                        "latest_version_id": str(latest.id) if latest else None,
                        "approval_status": latest.approval_status if latest else "draft",
                    }
                )
            state["hypothesis_refs"] = refs_out
            return {"hypothesis_count": len(refs_out)}

        if node_name == "human_approval":
            pending = await self._build_pending_approvals_for_gate(
                session, project_id=project.id, gate="human_approval", state=state
            )
            # Keep non-human_approval pending items untouched, replace human_approval items cleanly
            other = [p for p in state.get("pending_approvals", []) if p.get("gate") != "human_approval"]
            state["pending_approvals"] = other + pending
            if pending:
                raise WorkflowInterrupt(
                    gate="human_approval",
                    pending_items=pending,
                    message=f"Researcher approval required for {len(pending)} hypothesis/extraction item(s) before proceeding to experimental modeling.",
                )
            return {"approved": True, "pending_count": 0}

        if node_name == "experimental_dataset_loading":
            target_dv_id = config.get("dataset_version_id")
            chosen_dv: DatasetVersion | None = None
            chosen_ds: Dataset | None = None
            if target_dv_id:
                dv_res = await session.execute(
                    select(DatasetVersion).where(DatasetVersion.id == UUID(str(target_dv_id)))
                )
                chosen_dv = dv_res.scalar_one_or_none()
                if chosen_dv:
                    ds_res = await session.execute(
                        select(Dataset).where(Dataset.id == chosen_dv.dataset_id)
                    )
                    chosen_ds = ds_res.scalar_one_or_none()
            else:
                ds_res = await session.execute(select(Dataset).where(Dataset.project_id == project.id))
                datasets = list(ds_res.scalars().all())
                if datasets:
                    chosen_ds = datasets[0]
                    dv_res = await session.execute(
                        select(DatasetVersion).where(DatasetVersion.dataset_id == chosen_ds.id)
                    )
                    dvs = list(dv_res.scalars().all())
                    if dvs:
                        chosen_dv = dvs[-1]

            if chosen_dv is None or chosen_ds is None or chosen_ds.project_id != project.id:
                raise WorkflowError("No valid project DatasetVersion available for experimental dataset loading.")
            state["dataset_refs"] = {
                "dataset_id": str(chosen_ds.id),
                "dataset_name": chosen_ds.name,
                "dataset_version_id": str(chosen_dv.id),
                "version_tag": chosen_dv.version_tag,
                "row_count": chosen_dv.row_count,
                "sha256": chosen_dv.sha256,
                "provenance_category": chosen_ds.provenance_category,
            }
            return state["dataset_refs"]

        if node_name == "data_validation":
            dref = state.get("dataset_refs") or {}
            prov = str(dref.get("provenance_category") or "user_entered")
            if prov in ("model_predicted", "ai_interpreted"):
                raise WorkflowError(
                    f"Dataset provenance '{prov}' cannot be used as supervised ground truth."
                )
            state["validation_summary"] = {
                "dataset_version_id": dref.get("dataset_version_id"),
                "provenance_category": prov,
                "row_count": dref.get("row_count", 0),
                "provenance_verified": True,
            }
            return state["validation_summary"]

        if node_name == "model_training":
            dvid = UUID(str((state.get("dataset_refs") or {})["dataset_version_id"]))
            batch = await train_models_for_project(
                session,
                project=project,
                actor_id=actor_id,
                payload=TrainModelsRequest(
                    dataset_version_id=dvid,
                    algorithms=["dummy", "random_forest", "gaussian_process"],
                    random_seed=int(config.get("random_seed", 42)),
                ),
            )
            state["model_refs"] = {
                "dataset_version_id": str(dvid),
                "best_model_id": str(batch["best_model_id"]),
                "best_algorithm": batch["best_algorithm"],
                "model_version_ids": [str(m.id) for m in batch["models"]],
                "split_strategy": batch["split_strategy"],
                "leakage_checks": batch["leakage_checks"],
            }
            return state["model_refs"]

        if node_name == "experiment_optimization":
            dvid = UUID(str((state.get("dataset_refs") or {})["dataset_version_id"]))
            mv_ids = (state.get("model_refs") or {}).get("model_version_ids") or []
            gp_id = UUID(str(mv_ids[-1])) if mv_ids else None
            run = await create_optimization_campaign(
                session,
                project=project,
                actor_id=actor_id,
                payload=OptimizationRunCreateRequest(
                    dataset_version_id=dvid,
                    model_version_id=gp_id,
                    acquisition_fn="ei",
                    objective_mode="maximize",
                    xi=float(config.get("xi", 0.01)),
                    budget_iters=int(config.get("budget_iters", 3)),
                    candidate_pool_size=150,
                    seed=int(config.get("random_seed", 42)) + int(state.get("optimization_cycles", 0)),
                    run_benchmark=True,
                    benchmark_seeds=[42, 43, 44],
                ),
            )
            state["optimization_cycles"] = int(state.get("optimization_cycles", 0)) + 1
            state["optimization_refs"] = {
                "optimization_run_id": str(run.id),
                "budget_iters": run.budget_iters,
                "benchmark_winner": (run.benchmark_results or {}).get("winner"),
            }
            return state["optimization_refs"]

        if node_name == "recommendation_review":
            pending = await self._build_pending_approvals_for_gate(
                session, project_id=project.id, gate="recommendation_review", state=state
            )
            other = [p for p in state.get("pending_approvals", []) if p.get("gate") != "recommendation_review"]
            state["pending_approvals"] = other + pending
            if pending:
                raise WorkflowInterrupt(
                    gate="recommendation_review",
                    pending_items=pending,
                    message=f"Researcher review required for {len(pending)} Bayesian recommendation(s). Predictions are never treated as executed experiments.",
                )
            return {"reviewed": True, "pending_count": 0}

        if node_name == "result_ingestion":
            run_id_str = (state.get("optimization_refs") or {}).get("optimization_run_id")
            executed_count = 0
            approved_not_executed = 0
            if run_id_str:
                rec_res = await session.execute(
                    select(Recommendation).where(Recommendation.optimization_run_id == UUID(str(run_id_str)))
                )
                for rec in rec_res.scalars().all():
                    if rec.actual_observed_value is not None:
                        executed_count += 1
                    elif rec.approval_status == "approved":
                        approved_not_executed += 1
            state["observation_refs"] = {
                "new_observations_ingested": executed_count > 0,
                "observed_recommendations_count": executed_count,
                "approved_awaiting_wetlab_count": approved_not_executed,
                "automatically_claimed_executed": False,
            }
            return state["observation_refs"]

        if node_name == "report_generation":
            job_id_str = state.get("job_id")
            report = await generate_project_report(
                session,
                project=project,
                actor_id=actor_id,
                payload=GenerateReportRequest(
                    background_job_id=UUID(job_id_str) if job_id_str else None
                ),
            )
            state["report_id"] = str(report.id)
            state["report_sha256"] = report.report_sha256
            return {"report_id": str(report.id), "report_sha256": report.report_sha256}

        raise WorkflowError(f"Unknown workflow node '{node_name}'.")

    async def _advance_job(
        self,
        session: AsyncSession,
        *,
        project: ResearchProject,
        actor_id: UUID,
        job: BackgroundJob,
        max_steps: int,
    ) -> BackgroundJob:
        state: ResearchWorkflowState = dict(job.checkpoint or {})  # type: ignore[assignment]
        config = dict(job.result_refs.get("config") or {})
        lease_ttl = timedelta(seconds=self._settings.workflow_lease_ttl_seconds)
        now = _utc_now()

        # Verify LangGraph topology compiles cleanly when langgraph package is available
        if langgraph_runtime_available():
            noop_handlers = {n: (lambda st: st) for n in WORKFLOW_NODES}
            _ = compile_langgraph_topology(noop_handlers)

        job.status = JobStatus.RUNNING
        job.lease_owner = f"worker-{uuid4().hex[:8]}"
        job.lease_expires_at = now + lease_ttl
        job.pause_requested = False
        if job.started_at is None:
            job.started_at = now

        steps_executed = 0
        current_node: str | None = state.get("next_node") or WORKFLOW_NODES[0]

        while current_node is not None and steps_executed < max_steps:
            if job.cancel_requested:
                job.status = JobStatus.CANCELLED
                job.lease_owner = None
                job.lease_expires_at = None
                state["status"] = "cancelled"
                _sync_job_from_state(job, state, len(state.get("node_history", [])))
                await session.flush()
                return job

            if job.pause_requested:
                job.status = JobStatus.QUEUED
                job.lease_owner = None
                job.lease_expires_at = None
                state["status"] = "paused"
                _sync_job_from_state(job, state, len(state.get("node_history", [])))
                await session.flush()
                return job

            state["current_node"] = current_node
            try:
                node_out = await self._execute_node(
                    session,
                    project=project,
                    actor_id=actor_id,
                    node_name=current_node,
                    state=state,
                    config=config,
                )
            except WorkflowInterrupt as intr:
                state["status"] = "awaiting_approval"
                state["next_node"] = current_node
                state.setdefault("node_history", []).append(
                    {
                        "node": current_node,
                        "label": NODE_LABELS[current_node],
                        "outcome": "awaiting_approval",
                        "pending_count": len(intr.pending_items),
                        "timestamp": _utc_now().isoformat(),
                    }
                )
                job.status = JobStatus.AWAITING_APPROVAL
                job.lease_owner = None
                job.lease_expires_at = None
                job.error_detail = None
                _sync_job_from_state(job, state, len(state.get("node_history", [])))
                await session.flush()
                return job
            except TransientWorkflowError as exc:
                job.attempt += 1
                state["retry_count"] = int(state.get("retry_count", 0)) + 1
                job.error_detail = {
                    "code": exc.code,
                    "message": exc.message,
                    "node": current_node,
                    "retryable": True,
                }
                state.setdefault("node_history", []).append(
                    {
                        "node": current_node,
                        "label": NODE_LABELS[current_node],
                        "outcome": "retry_wait",
                        "error_code": exc.code,
                        "timestamp": _utc_now().isoformat(),
                    }
                )
                if job.attempt >= job.max_attempts:
                    job.status = JobStatus.FAILED
                    state["status"] = "failed"
                else:
                    job.status = JobStatus.RETRY_WAIT
                    job.next_run_at = _utc_now() + timedelta(seconds=min(60, 2 ** job.attempt))
                    state["status"] = "retry_wait"
                job.lease_owner = None
                job.lease_expires_at = None
                _sync_job_from_state(job, state, len(state.get("node_history", [])))
                await session.flush()
                return job
            except WorkflowError as exc:
                job.attempt += 1
                job.status = JobStatus.FAILED
                job.lease_owner = None
                job.lease_expires_at = None
                job.error_detail = {"code": "WORKFLOW_NODE_FAILED", "message": str(exc), "node": current_node, "retryable": False}
                state["status"] = "failed"
                _sync_job_from_state(job, state, len(state.get("node_history", [])))
                await session.flush()
                return job

            completed = list(state.get("completed_nodes") or [])
            if current_node not in completed:
                completed.append(current_node)
            state["completed_nodes"] = completed
            state.setdefault("node_history", []).append(
                {
                    "node": current_node,
                    "label": NODE_LABELS[current_node],
                    "outcome": "succeeded",
                    "summary": node_out,
                    "timestamp": _utc_now().isoformat(),
                }
            )
            steps_executed += 1

            next_node = resolve_conditional_transition(current_node, state)
            state["next_node"] = next_node
            current_node = next_node

            # Persist checkpoint after every node for sleep/crash recovery
            _sync_job_from_state(job, state, len(state.get("node_history", [])))
            await session.flush()

        if current_node is None:
            job.status = JobStatus.SUCCEEDED
            job.completed_at = _utc_now()
            job.progress_pct = 100
            job.current_stage = "completed"
            job.error_detail = None
            state["status"] = "succeeded"
            state["progress_pct"] = 100
            refs = dict(job.result_refs or {})
            if state.get("report_id"):
                refs["report_id"] = state["report_id"]
                refs["report_sha256"] = state.get("report_sha256")
            if (state.get("dataset_refs") or {}).get("dataset_version_id"):
                refs["dataset_version_id"] = state["dataset_refs"]["dataset_version_id"]
            if (state.get("model_refs") or {}).get("model_version_ids"):
                refs["model_version_ids"] = state["model_refs"]["model_version_ids"]
            if (state.get("optimization_refs") or {}).get("optimization_run_id"):
                refs["optimization_run_id"] = state["optimization_refs"]["optimization_run_id"]
            job.result_refs = refs
        else:
            # Bounded step budget reached (e.g., Railway short-request execution); pause cleanly for resume
            job.status = JobStatus.QUEUED
            state["status"] = "paused_step_budget"
        job.lease_owner = None
        job.lease_expires_at = None
        job.checkpoint = dict(state)
        await session.flush()
        return job

    async def start_workflow(
        self,
        session: AsyncSession,
        *,
        project: ResearchProject,
        actor_id: UUID,
        payload: WorkflowStartRequest,
    ) -> tuple[BackgroundJob, bool]:
        # Idempotency check scoped strictly to project_id + idempotency_key
        existing_res = await session.execute(
            select(BackgroundJob).where(
                BackgroundJob.project_id == project.id,
                BackgroundJob.idempotency_key == payload.idempotency_key,
            )
        )
        existing = existing_res.scalar_one_or_none()
        if existing is not None:
            return existing, True

        job_id = uuid4()
        thread_id = f"lg-thread-{project.id.hex[:8]}-{job_id.hex[:8]}"
        init_state = create_initial_workflow_state(
            job_id=str(job_id),
            project_id=str(project.id),
            thread_id=thread_id,
            max_attempts=min(payload.max_attempts, self._settings.workflow_max_attempts),
            max_optimization_cycles=self._settings.workflow_max_optimization_cycles,
            loop_retrain_if_observed=payload.loop_retrain_if_observed,
            inject_transient_failure_once=payload.inject_transient_failure_once,
        )
        config = {
            "dataset_version_id": str(payload.dataset_version_id) if payload.dataset_version_id else None,
            "question_id": str(payload.question_id) if payload.question_id else None,
            "budget_iters": payload.budget_iters,
            "xi": payload.xi,
            "random_seed": payload.random_seed,
            "auto_draft_hypothesis": payload.auto_draft_hypothesis,
        }

        job = BackgroundJob(
            id=job_id,
            project_id=project.id,
            created_by=actor_id,
            job_type="langgraph_research_workflow",
            idempotency_key=payload.idempotency_key,
            status=JobStatus.QUEUED,
            attempt=0,
            max_attempts=min(payload.max_attempts, self._settings.workflow_max_attempts),
            progress_pct=0,
            current_stage=WORKFLOW_NODES[0],
            checkpoint_ref=init_state["checkpoint_ref"],
            workflow_thread_id=thread_id,
            checkpoint=dict(init_state),
            result_refs={"config": config},
        )
        session.add(job)
        await session.flush()

        max_steps = min(payload.max_nodes_per_invocation, self._settings.workflow_max_nodes_per_step)
        updated = await self._advance_job(
            session, project=project, actor_id=actor_id, job=job, max_steps=max_steps
        )
        return updated, False

    async def pause_job(self, session: AsyncSession, *, job: BackgroundJob) -> BackgroundJob:
        if job.status in (JobStatus.SUCCEEDED, JobStatus.CANCELLED):
            raise AppError(
                code="WORKFLOW_ALREADY_TERMINAL",
                message=f"Cannot pause workflow in '{job.status.value}' status.",
                status_code=status.HTTP_409_CONFLICT,
            )
        job.pause_requested = True
        job.lease_owner = None
        job.lease_expires_at = None
        if job.status == JobStatus.RUNNING:
            job.status = JobStatus.QUEUED
        state = dict(job.checkpoint or {})
        state["status"] = "paused"
        job.checkpoint = state
        job.updated_at = _utc_now()
        await session.flush()
        return job

    async def cancel_job(self, session: AsyncSession, *, job: BackgroundJob) -> BackgroundJob:
        if job.status == JobStatus.SUCCEEDED:
            raise AppError(
                code="WORKFLOW_ALREADY_SUCCEEDED",
                message="Completed workflow jobs cannot be cancelled.",
                status_code=status.HTTP_409_CONFLICT,
            )
        job.cancel_requested = True
        job.status = JobStatus.CANCELLED
        job.lease_owner = None
        job.lease_expires_at = None
        state = dict(job.checkpoint or {})
        state["status"] = "cancelled"
        job.checkpoint = state
        job.updated_at = _utc_now()
        await session.flush()
        return job

    async def resume_job(
        self,
        session: AsyncSession,
        *,
        project: ResearchProject,
        actor_id: UUID,
        job: BackgroundJob,
        payload: WorkflowResumeRequest,
    ) -> BackgroundJob:
        if job.status in (JobStatus.SUCCEEDED, JobStatus.CANCELLED):
            raise AppError(
                code="WORKFLOW_TERMINAL",
                message=f"Workflow already reached terminal status '{job.status.value}'.",
                status_code=status.HTTP_409_CONFLICT,
            )

        state: ResearchWorkflowState = dict(job.checkpoint or {})  # type: ignore[assignment]
        current_gate = state.get("next_node")
        if job.status == JobStatus.AWAITING_APPROVAL and current_gate in ("human_approval", "recommendation_review"):
            still_pending = await self._build_pending_approvals_for_gate(
                session, project_id=project.id, gate=current_gate, state=state
            )
            if still_pending:
                raise AppError(
                    code="APPROVAL_REQUIRED",
                    message=(
                        f"Cannot resume past '{current_gate}': {len(still_pending)} item(s) still require researcher approval."
                    ),
                    status_code=status.HTTP_409_CONFLICT,
                    details={"pending_count": len(still_pending), "gate": current_gate},
                )

        # Prevent duplicate execution on live non-expired worker lease unless reclaimed
        now = _utc_now()
        if (
            job.status == JobStatus.RUNNING
            and job.lease_expires_at is not None
            and job.lease_expires_at > now
            and not payload.reclaim_stale_lease
        ):
            raise AppError(
                code="JOB_LEASE_ACTIVE",
                message="Job already holds an active execution lease.",
                status_code=status.HTTP_409_CONFLICT,
            )

        if job.status == JobStatus.FAILED and job.attempt >= job.max_attempts:
            raise AppError(
                code="MAX_RETRY_ATTEMPTS_EXCEEDED",
                message="Workflow exhausted maximum bounded retry attempts.",
                status_code=status.HTTP_409_CONFLICT,
            )

        max_steps = min(payload.max_nodes_per_invocation, self._settings.workflow_max_nodes_per_step)
        return await self._advance_job(
            session, project=project, actor_id=actor_id, job=job, max_steps=max_steps
        )

    async def submit_approval(
        self,
        session: AsyncSession,
        *,
        project: ResearchProject,
        actor_id: UUID,
        job: BackgroundJob,
        payload: WorkflowApprovalRequest,
    ) -> BackgroundJob:
        state: ResearchWorkflowState = dict(job.checkpoint or {})  # type: ignore[assignment]
        now = _utc_now()

        if payload.item_type == "hypothesis":
            hv_res = await session.execute(
                select(HypothesisVersion).where(HypothesisVersion.id == payload.item_id)
            )
            hv = hv_res.scalar_one_or_none()
            if hv is None:
                raise AppError(
                    code="HYPOTHESIS_VERSION_NOT_FOUND",
                    message="Referenced hypothesis version not found.",
                    status_code=status.HTTP_404_NOT_FOUND,
                )
            h_res = await session.execute(
                select(Hypothesis).where(Hypothesis.id == hv.hypothesis_id)
            )
            hyp = h_res.scalar_one_or_none()
            if hyp is None or hyp.project_id != project.id:
                raise AppError(
                    code="HYPOTHESIS_NOT_IN_PROJECT",
                    message="Hypothesis version does not belong to this project.",
                    status_code=status.HTTP_404_NOT_FOUND,
                )
            hv.approval_status = payload.decision
            hv.reviewed_by = actor_id
            hv.reviewed_at = now
            hv.review_note = payload.note
            if payload.decision == "approved":
                hv.is_immutable = True
                hyp.approved_version_id = hv.id
                hyp.status = "approved"
            else:
                hyp.status = "rejected"
                state["revision_cycles"] = int(state.get("revision_cycles", 0))
            record_audit_event(
                action="workflow.hypothesis_approval",
                outcome=payload.decision,
                actor_user_id=actor_id,
                resource_type="hypothesis_version",
                resource_id=hv.id,
            )

        elif payload.item_type == "extraction_correction":
            f_res = await session.execute(
                select(ExtractedFinding).where(ExtractedFinding.id == payload.item_id)
            )
            finding = f_res.scalar_one_or_none()
            if finding is None or finding.project_id != project.id:
                raise AppError(
                    code="EXTRACTED_FINDING_NOT_FOUND",
                    message="Extracted finding not found in this project.",
                    status_code=status.HTTP_404_NOT_FOUND,
                )
            finding.verification_status = payload.decision
            finding.verification_note = payload.note
            finding.verified_by = actor_id
            finding.verified_at = now
            if payload.corrected_value is not None:
                finding.extracted_value = payload.corrected_value
            if payload.corrected_unit is not None:
                finding.unit = payload.corrected_unit
            record_audit_event(
                action="workflow.extraction_verification",
                outcome=payload.decision,
                actor_user_id=actor_id,
                resource_type="extracted_finding",
                resource_id=finding.id,
            )

        elif payload.item_type == "recommendation":
            rec_res = await session.execute(
                select(Recommendation).where(Recommendation.id == payload.item_id)
            )
            rec = rec_res.scalar_one_or_none()
            if rec is None:
                raise AppError(
                    code="RECOMMENDATION_NOT_FOUND",
                    message="Recommendation not found.",
                    status_code=status.HTTP_404_NOT_FOUND,
                )
            run_res = await session.execute(
                select(OptimizationRun).where(OptimizationRun.id == rec.optimization_run_id)
            )
            run = run_res.scalar_one_or_none()
            if run is None or run.project_id != project.id:
                raise AppError(
                    code="RECOMMENDATION_NOT_FOUND",
                    message="Recommendation does not belong to this project.",
                    status_code=status.HTTP_404_NOT_FOUND,
                )
            rec.approval_status = payload.decision
            rec.reviewed_by = actor_id
            if payload.observed_experiment_result_id is not None:
                er_res = await session.execute(
                    select(ExperimentResult).where(
                        ExperimentResult.id == payload.observed_experiment_result_id
                    )
                )
                er = er_res.scalar_one_or_none()
                if er is None:
                    raise AppError(
                        code="EXPERIMENT_RESULT_NOT_FOUND",
                        message="Observed experiment result not found.",
                        status_code=status.HTTP_404_NOT_FOUND,
                    )
                rec.observed_experiment_result_id = er.id
                if er.observed_yield_pct is not None and payload.actual_observed_value is None:
                    from decimal import Decimal

                    rec.actual_observed_value = Decimal(str(er.observed_yield_pct))
            if payload.actual_observed_value is not None:
                from decimal import Decimal

                rec.actual_observed_value = Decimal(f"{payload.actual_observed_value:.4f}")
            record_audit_event(
                action="workflow.recommendation_approval",
                outcome=payload.decision,
                actor_user_id=actor_id,
                resource_type="recommendation",
                resource_id=rec.id,
            )

        decision_entry = {
            "gate": state.get("next_node") or "human_approval",
            "item_type": payload.item_type,
            "item_id": str(payload.item_id),
            "status": payload.decision,
            "note": payload.note,
            "reviewed_at": now.isoformat(),
        }
        state.setdefault("approval_decisions", []).append(decision_entry)

        updated_pending: list[dict[str, Any]] = []
        for item in state.get("pending_approvals", []):
            if item.get("item_id") == str(payload.item_id) and item.get("item_type") == payload.item_type:
                updated_pending.append({**item, "status": payload.decision})
            else:
                updated_pending.append(item)
        state["pending_approvals"] = updated_pending
        job.checkpoint = dict(state)
        job.updated_at = now
        await session.flush()

        if payload.auto_resume:
            still_pending = await self._build_pending_approvals_for_gate(
                session,
                project_id=project.id,
                gate=str(state.get("next_node") or "human_approval"),
                state=state,
            )
            if not still_pending:
                return await self.resume_job(
                    session,
                    project=project,
                    actor_id=actor_id,
                    job=job,
                    payload=WorkflowResumeRequest(),
                )
        return job


def to_approval_queue_items(job: BackgroundJob) -> list[ApprovalQueueItem]:
    raw_items = list((job.checkpoint or {}).get("pending_approvals") or [])
    out: list[ApprovalQueueItem] = []
    for item in raw_items:
        out.append(
            ApprovalQueueItem(
                gate=str(item.get("gate") or "human_approval"),
                item_type=item.get("item_type") or "hypothesis",
                item_id=str(item.get("item_id") or ""),
                title=str(item.get("title") or "Pending Approval"),
                summary=str(item.get("summary") or ""),
                status=str(item.get("status") or "pending"),
                evidence_type=str(item.get("evidence_type") or "ai_interpreted"),
                metadata=dict(item.get("metadata") or {}),
            )
        )
    return out
