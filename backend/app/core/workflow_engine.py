"""LangGraph-compatible 15-node scientific research workflow engine, PostgreSQL checkpointing, and report synthesis.

Zero mandatory Redis or Celery dependencies: checkpoints serialize deterministically into
PostgreSQL JSONB (`background_jobs.checkpoint`), and LangGraph's `StateGraph` is compiled
automatically when `langgraph` is installed while executing the identical node/edge logic
in minimal test shells.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
from datetime import UTC, datetime
from typing import Any, Callable, TypedDict

WORKFLOW_NODES: tuple[str, ...] = (
    "research_input_validation",
    "literature_discovery",
    "document_processing",
    "scientific_information_extraction",
    "evidence_validation",
    "context_construction",
    "hypothesis_generation",
    "human_approval",
    "experimental_dataset_loading",
    "data_validation",
    "model_training",
    "experiment_optimization",
    "recommendation_review",
    "result_ingestion",
    "report_generation",
)

NODE_INDEX: dict[str, int] = {name: idx for idx, name in enumerate(WORKFLOW_NODES)}

NODE_LABELS: dict[str, str] = {
    "research_input_validation": "1. Research Input Validation",
    "literature_discovery": "2. Literature Discovery",
    "document_processing": "3. Document Processing",
    "scientific_information_extraction": "4. Scientific Information Extraction",
    "evidence_validation": "5. Evidence Validation",
    "context_construction": "6. Context Construction",
    "hypothesis_generation": "7. Hypothesis Generation",
    "human_approval": "8. Human Approval",
    "experimental_dataset_loading": "9. Experimental Dataset Loading",
    "data_validation": "10. Data Validation",
    "model_training": "11. Model Training",
    "experiment_optimization": "12. Experiment Optimization",
    "recommendation_review": "13. Recommendation Review",
    "result_ingestion": "14. Result Ingestion",
    "report_generation": "15. Report Generation",
}


class WorkflowError(Exception):
    """Base workflow runtime failure."""


class TransientWorkflowError(WorkflowError):
    """Retryable failure (rate limits, transient upstream errors, Railway worker sleep)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class WorkflowInterrupt(Exception):
    """Raised or returned when a node requires human approval or explicit pause."""

    def __init__(self, gate: str, pending_items: list[dict[str, Any]], message: str) -> None:
        super().__init__(message)
        self.gate = gate
        self.pending_items = pending_items
        self.message = message


class ResearchWorkflowState(TypedDict, total=False):
    job_id: str
    project_id: str
    thread_id: str
    current_node: str | None
    next_node: str | None
    completed_nodes: list[str]
    status: str
    progress_pct: int
    retry_count: int
    max_attempts: int
    optimization_cycles: int
    max_optimization_cycles: int
    revision_cycles: int
    pause_requested: bool
    cancel_requested: bool
    loop_retrain_if_observed: bool
    inject_transient_failure_once: str | None
    pending_approvals: list[dict[str, Any]]
    approval_decisions: list[dict[str, Any]]
    node_history: list[dict[str, Any]]
    literature_summary: dict[str, Any]
    document_summary: dict[str, Any]
    extraction_summary: dict[str, Any]
    evidence_summary: dict[str, Any]
    context_summary: dict[str, Any]
    hypothesis_refs: list[dict[str, Any]]
    dataset_refs: dict[str, Any]
    validation_summary: dict[str, Any]
    model_refs: dict[str, Any]
    optimization_refs: dict[str, Any]
    observation_refs: dict[str, Any]
    report_id: str | None
    report_sha256: str | None
    limitations: list[str]
    uncertainties: list[str]
    error_detail: dict[str, Any] | None
    checkpoint_ref: str | None


def langgraph_runtime_available() -> bool:
    """Return True when real `langgraph` package is installed in runtime."""
    return importlib.util.find_spec("langgraph") is not None


def compute_checkpoint_ref(thread_id: str, node_name: str | None, step_index: int, state: dict[str, Any]) -> str:
    """Compute deterministic PostgreSQL checkpoint reference ID without needing external stores."""
    canonical = json.dumps(
        {
            "thread_id": thread_id,
            "node": node_name or "init",
            "step": step_index,
            "completed": state.get("completed_nodes", []),
            "cycles": state.get("optimization_cycles", 0),
        },
        sort_keys=True,
    )
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:12]
    return f"ckpt-{step_index:02d}-{digest}"


def compute_progress_pct(completed_nodes: list[str]) -> int:
    if not completed_nodes:
        return 0
    unique_done = len({n for n in completed_nodes if n in NODE_INDEX})
    return min(100, round((unique_done / len(WORKFLOW_NODES)) * 100))


def create_initial_workflow_state(
    *,
    job_id: str,
    project_id: str,
    thread_id: str,
    max_attempts: int = 3,
    max_optimization_cycles: int = 3,
    loop_retrain_if_observed: bool = False,
    inject_transient_failure_once: str | None = None,
) -> ResearchWorkflowState:
    state: ResearchWorkflowState = {
        "job_id": job_id,
        "project_id": project_id,
        "thread_id": thread_id,
        "current_node": None,
        "next_node": WORKFLOW_NODES[0],
        "completed_nodes": [],
        "status": "queued",
        "progress_pct": 0,
        "retry_count": 0,
        "max_attempts": max_attempts,
        "optimization_cycles": 0,
        "max_optimization_cycles": max_optimization_cycles,
        "revision_cycles": 0,
        "pause_requested": False,
        "cancel_requested": False,
        "loop_retrain_if_observed": loop_retrain_if_observed,
        "inject_transient_failure_once": inject_transient_failure_once,
        "pending_approvals": [],
        "approval_decisions": [],
        "node_history": [],
        "literature_summary": {},
        "document_summary": {},
        "extraction_summary": {},
        "evidence_summary": {},
        "context_summary": {},
        "hypothesis_refs": [],
        "dataset_refs": {},
        "validation_summary": {},
        "model_refs": {},
        "optimization_refs": {},
        "observation_refs": {},
        "report_id": None,
        "report_sha256": None,
        "limitations": [],
        "uncertainties": [],
        "error_detail": None,
        "checkpoint_ref": None,
    }
    state["checkpoint_ref"] = compute_checkpoint_ref(thread_id, None, 0, dict(state))
    return state


def resolve_conditional_transition(node_name: str, state: ResearchWorkflowState) -> str | None:
    """Resolve conditional edges for the 15-node LangGraph research workflow."""
    idx = NODE_INDEX[node_name]

    if node_name == "human_approval":
        pending = [
            item
            for item in state.get("pending_approvals", [])
            if item.get("gate") == "human_approval" and item.get("status") == "pending"
        ]
        if pending:
            return "human_approval"
        rejected_hyp = any(
            item.get("gate") == "human_approval"
            and item.get("item_type") == "hypothesis"
            and item.get("status") == "rejected"
            for item in state.get("approval_decisions", [])
        )
        if rejected_hyp and int(state.get("revision_cycles", 0)) < 1:
            return "hypothesis_generation"
        return "experimental_dataset_loading"

    if node_name == "recommendation_review":
        pending = [
            item
            for item in state.get("pending_approvals", [])
            if item.get("gate") == "recommendation_review" and item.get("status") == "pending"
        ]
        if pending:
            return "recommendation_review"
        return "result_ingestion"

    if node_name == "result_ingestion":
        obs = state.get("observation_refs") or {}
        if (
            state.get("loop_retrain_if_observed")
            and bool(obs.get("new_observations_ingested"))
            and int(state.get("optimization_cycles", 0)) < int(state.get("max_optimization_cycles", 3))
        ):
            return "model_training"
        return "report_generation"

    if idx + 1 < len(WORKFLOW_NODES):
        return WORKFLOW_NODES[idx + 1]
    return None


def compile_langgraph_topology(
    node_handlers: dict[str, Callable[[ResearchWorkflowState], Any]],
) -> Any | None:
    """Compile a real LangGraph `StateGraph` when `langgraph` is installed in the Python environment."""
    if not langgraph_runtime_available():
        return None
    from langgraph.graph import END, START, StateGraph

    builder: Any = StateGraph(ResearchWorkflowState)
    for node_name in WORKFLOW_NODES:
        builder.add_node(node_name, node_handlers[node_name])

    builder.add_edge(START, WORKFLOW_NODES[0])
    for idx, node_name in enumerate(WORKFLOW_NODES):
        if node_name == "human_approval":
            builder.add_conditional_edges(
                "human_approval",
                lambda st: resolve_conditional_transition("human_approval", st) or END,
                {
                    "human_approval": END,
                    "hypothesis_generation": "hypothesis_generation",
                    "experimental_dataset_loading": "experimental_dataset_loading",
                },
            )
        elif node_name == "recommendation_review":
            builder.add_conditional_edges(
                "recommendation_review",
                lambda st: resolve_conditional_transition("recommendation_review", st) or END,
                {
                    "recommendation_review": END,
                    "result_ingestion": "result_ingestion",
                },
            )
        elif node_name == "result_ingestion":
            builder.add_conditional_edges(
                "result_ingestion",
                lambda st: resolve_conditional_transition("result_ingestion", st) or "report_generation",
                {
                    "model_training": "model_training",
                    "report_generation": "report_generation",
                },
            )
        elif idx + 1 < len(WORKFLOW_NODES):
            builder.add_edge(node_name, WORKFLOW_NODES[idx + 1])
        else:
            builder.add_edge(node_name, END)

    return builder.compile()


def synthesize_research_report_payload(
    *,
    project_title: str,
    research_objective: str | None,
    domain: str,
    questions: list[dict[str, Any]],
    papers: list[dict[str, Any]],
    findings: list[dict[str, Any]],
    evidence_references: list[dict[str, Any]],
    hypotheses: list[dict[str, Any]],
    experiment_results: list[dict[str, Any]],
    dataset_versions: list[dict[str, Any]],
    model_versions: list[dict[str, Any]],
    optimization_runs: list[dict[str, Any]],
    recommendations: list[dict[str, Any]],
    extra_limitations: list[str] | None = None,
    extra_uncertainties: list[str] | None = None,
) -> dict[str, Any]:
    """Build deterministic scientific report with all 11 sections and strict 4-tier epistemic separation."""
    dataset_version_ids = sorted({str(dv["id"]) for dv in dataset_versions if dv.get("id")})
    model_version_ids = sorted({str(mv["id"]) for mv in model_versions if mv.get("id")})
    optimization_run_ids = sorted({str(op["id"]) for op in optimization_runs if op.get("id")})

    # Strict 4-tier epistemic classification
    observed_results: list[dict[str, Any]] = []
    for er in experiment_results:
        ev_type = str(er.get("evidence_type") or "observed")
        prov = str(er.get("provenance_category") or "user_entered")
        if ev_type == "observed" and prov != "model_predicted":
            observed_results.append(
                {
                    "id": str(er.get("id")),
                    "observed_yield_pct": er.get("observed_yield_pct"),
                    "provenance_category": prov,
                    "measurements": er.get("measurements") or {},
                    "recorded_at": er.get("recorded_at"),
                }
            )

    approved_findings = [f for f in findings if f.get("verification_status") == "approved"]
    researcher_interpretations: list[dict[str, Any]] = []
    for f in findings:
        if f.get("verification_note") or f.get("verification_status") in ("approved", "rejected"):
            researcher_interpretations.append(
                {
                    "source": "finding_verification",
                    "finding_id": str(f.get("id")),
                    "verification_status": f.get("verification_status"),
                    "note": f.get("verification_note") or "Researcher verified against source PDF.",
                }
            )
    for h in hypotheses:
        for v in h.get("versions", []):
            if v.get("review_note") or v.get("approval_status") in ("approved", "rejected"):
                researcher_interpretations.append(
                    {
                        "source": "hypothesis_review",
                        "hypothesis_id": str(h.get("id")),
                        "version_number": v.get("version_number"),
                        "approval_status": v.get("approval_status"),
                        "note": v.get("review_note") or "Researcher decision recorded.",
                    }
                )
    for rec in recommendations:
        if rec.get("approval_status") in ("approved", "rejected", "observed"):
            researcher_interpretations.append(
                {
                    "source": "recommendation_review",
                    "recommendation_id": str(rec.get("id")),
                    "approval_status": rec.get("approval_status"),
                    "executed_in_lab": rec.get("actual_observed_value") is not None,
                }
            )

    ai_generated_interpretations: list[dict[str, Any]] = []
    for f in findings:
        if f.get("evidence_type") == "ai_interpreted" or f.get("is_ai_interpretation"):
            ai_generated_interpretations.append(
                {
                    "source": "extracted_finding_ai",
                    "id": str(f.get("id")),
                    "text": f.get("finding_text"),
                    "verification_status": f.get("verification_status"),
                }
            )
    for h in hypotheses:
        for v in h.get("versions", []):
            ai_generated_interpretations.append(
                {
                    "source": "hypothesis_statement",
                    "hypothesis_id": str(h.get("id")),
                    "version_number": v.get("version_number"),
                    "statement": v.get("statement"),
                    "approval_status": v.get("approval_status"),
                }
            )

    model_predictions: list[dict[str, Any]] = []
    for rec in recommendations:
        model_predictions.append(
            {
                "recommendation_id": str(rec.get("id")),
                "iteration": rec.get("iteration"),
                "candidate_params": rec.get("candidate_params") or {},
                "predicted_mean": rec.get("predicted_mean"),
                "predicted_std": rec.get("predicted_std"),
                "predicted_ci95": rec.get("predicted_ci95") or {},
                "acquisition_score": rec.get("acquisition_score"),
                "approval_status": rec.get("approval_status"),
                "actual_observed_value": rec.get("actual_observed_value"),
                "experiment_executed": rec.get("actual_observed_value") is not None,
            }
        )

    limitations: list[str] = list(extra_limitations or [])
    if not papers:
        limitations.append("No peer-reviewed papers are attached to this project yet.")
    if not observed_results:
        limitations.append("No new wet-lab execution results have been recorded from optimization recommendations; model predictions remain unexecuted proposals.")
    if not model_versions:
        limitations.append("No predictive surrogate models have been trained on project datasets.")
    limitations.append(
        "Surrogate model predictions (Gaussian Process / Random Forest) reflect interpolation over observed dataset conditions and do not guarantee mechanistic or safety validity."
    )

    uncertainties: list[str] = list(extra_uncertainties or [])
    unverified_count = sum(1 for f in findings if f.get("verification_status") != "approved")
    if unverified_count:
        uncertainties.append(
            f"{unverified_count} extracted scientific finding(s) remain unverified and should not be treated as confirmed ground truth."
        )
    for mv in model_versions:
        metrics = mv.get("metrics") or {}
        if metrics.get("mean_predicted_std") is not None:
            uncertainties.append(
                f"Model {mv.get('algorithm')} ({str(mv.get('id'))[:8]}) reports mean predictive std = {metrics.get('mean_predicted_std')} and test RMSE = {metrics.get('rmse')}."
            )
    if not uncertainties:
        uncertainties.append("Aleatoric measurement variance and out-of-distribution extrapolation uncertainty apply outside observed covariate bounds.")

    sections: dict[str, Any] = {
        "1_research_objective": {
            "project_title": project_title,
            "domain": domain,
            "research_objective": research_objective or "No formal research objective specified.",
            "questions": [
                {"id": str(q.get("id")), "question_text": q.get("question_text"), "status": q.get("status")}
                for q in questions
            ],
        },
        "2_literature_review": [
            {
                "id": str(p.get("id")),
                "title": p.get("title"),
                "doi": p.get("doi"),
                "publication_year": p.get("publication_year"),
                "source_provider": p.get("source_provider"),
                "is_open_access": bool(p.get("is_open_access", False)),
                "license_note": p.get("license_note"),
            }
            for p in papers
        ],
        "3_extracted_findings": [
            {
                "id": str(f.get("id")),
                "category": f.get("category"),
                "finding_text": f.get("finding_text"),
                "extracted_value": f.get("extracted_value"),
                "unit": f.get("unit"),
                "page_num": f.get("page_num"),
                "section_title": f.get("section_title"),
                "verification_status": f.get("verification_status"),
                "evidence_type": f.get("evidence_type"),
                "confidence": f.get("confidence"),
            }
            for f in findings
        ],
        "4_evidence_references": [
            {
                "id": str(er.get("id")),
                "target_type": er.get("target_type"),
                "support_stance": er.get("support_stance"),
                "rationale": er.get("rationale"),
            }
            for er in evidence_references
        ],
        "5_hypotheses": hypotheses,
        "6_experimental_observations": {
            "dataset_version_ids": dataset_version_ids,
            "datasets": dataset_versions,
            "observed_experiment_results": observed_results,
        },
        "7_model_evaluation": [
            {
                "model_version_id": str(mv.get("id")),
                "dataset_version_id": str(mv.get("dataset_version_id")),
                "algorithm": mv.get("algorithm"),
                "random_seed": mv.get("random_seed"),
                "split_strategy": mv.get("split_strategy"),
                "leakage_checks": mv.get("leakage_checks") or {},
                "metrics": mv.get("metrics") or {},
                "artifact_sha256": mv.get("artifact_sha256"),
                "evidence_type": "predicted",
            }
            for mv in model_versions
        ],
        "8_optimization_history": [
            {
                "optimization_run_id": str(op.get("id")),
                "dataset_version_id": str(op.get("dataset_version_id")),
                "model_version_id": str(op.get("model_version_id")),
                "acquisition_fn": op.get("acquisition_fn"),
                "objective_mode": op.get("objective_mode"),
                "xi": op.get("xi"),
                "budget_iters": op.get("budget_iters"),
                "benchmark_results": op.get("benchmark_results") or {},
            }
            for op in optimization_runs
        ],
        "9_recommended_experiments": model_predictions,
        "10_limitations": limitations,
        "11_uncertainties": uncertainties,
        "epistemic_separation": {
            "observed_results": observed_results,
            "researcher_interpretations": researcher_interpretations,
            "ai_generated_interpretations": ai_generated_interpretations,
            "model_predictions": model_predictions,
        },
    }

    lines: list[str] = [
        f"# Research Report — {project_title}",
        "",
        f"**Domain:** {domain}  ",
        f"**Dataset Version IDs:** {', '.join(dataset_version_ids) or 'None'}  ",
        f"**Model Version IDs:** {', '.join(model_version_ids) or 'None'}  ",
        f"**Optimization Run IDs:** {', '.join(optimization_run_ids) or 'None'}  ",
        "",
        "## 1. Research Objective",
        research_objective or "No formal research objective specified.",
        "",
    ]
    if questions:
        lines.append("### Research Questions")
        for q in questions:
            lines.append(f"- [{q.get('status', 'open')}] {q.get('question_text')}")
        lines.append("")

    lines.extend(["## 2. Literature Review"])
    if papers:
        for p in papers:
            doi_str = f"DOI: {p.get('doi')}" if p.get("doi") else "No DOI"
            lines.append(
                f"- **{p.get('title')}** ({p.get('publication_year') or 'n.d.'}) · {p.get('source_provider')} · {doi_str}"
            )
    else:
        lines.append("No literature papers linked.")
    lines.append("")

    lines.extend([
        "## 3. Extracted Findings",
        f"Approved findings: {len(approved_findings)} / {len(findings)} total.",
    ])
    for f in findings[:25]:
        val_txt = f"{f.get('extracted_value')} {f.get('unit') or ''}".strip() if f.get("extracted_value") else "N/A"
        lines.append(
            f"- [{f.get('verification_status')}] ({f.get('category')}, p.{f.get('page_num') or '?'}, {f.get('evidence_type')}) {f.get('finding_text')} — Value: `{val_txt}`"
        )
    lines.append("")

    lines.extend(["## 4. Evidence References"])
    if evidence_references:
        for er in evidence_references:
            lines.append(
                f"- [{er.get('support_stance')}] ({er.get('target_type')}) {er.get('rationale') or str(er.get('id'))}"
            )
    else:
        lines.append("No formal hypothesis evidence citations recorded yet.")
    lines.append("")

    lines.extend(["## 5. Hypotheses *(AI-Generated / Researcher-Reviewed)*"])
    if hypotheses:
        for h in hypotheses:
            lines.append(f"### {h.get('title')} (`{h.get('status')}`)")
            for v in h.get("versions", []):
                lines.append(
                    f"- **v{v.get('version_number')}** [`{v.get('approval_status')}`, `evidence_type={v.get('evidence_type')}`]: {v.get('statement')}"
                )
    else:
        lines.append("No hypotheses recorded.")
    lines.append("")

    lines.extend(["## 6. Experimental Observations *(Observed / Ground Truth Only)*"])
    lines.append(f"Dataset versions referenced: `{', '.join(dataset_version_ids) or 'None'}`")
    if observed_results:
        for obs in observed_results[:20]:
            lines.append(
                f"- Observed Result `{obs['id'][:8]}` ({obs['provenance_category']}): Yield = `{obs['observed_yield_pct']}`"
            )
    else:
        lines.append("No standalone ExperimentResult rows attached yet beyond dataset versions.")
    lines.append("")

    lines.extend(["## 7. Model Evaluation *(Model Predictions)*"])
    if model_versions:
        for mv in model_versions:
            m = mv.get("metrics") or {}
            lines.append(
                f"- **{mv.get('algorithm')}** (`model_version_id={mv.get('id')}`, `dataset_version_id={mv.get('dataset_version_id')}`, seed={mv.get('random_seed')}): "
                f"MAE={m.get('mae')}, RMSE={m.get('rmse')}, R2={m.get('r2')}, mean_std={m.get('mean_predicted_std')}"
            )
    else:
        lines.append("No surrogate models evaluated.")
    lines.append("")

    lines.extend(["## 8. Optimization History"])
    if optimization_runs:
        for op in optimization_runs:
            bench = op.get("benchmark_results") or {}
            lines.append(
                f"- Run `{op.get('id')}` (`{op.get('acquisition_fn')}`, `xi={op.get('xi')}`, `budget={op.get('budget_iters')}`): "
                f"{bench.get('conclusion') or bench.get('status') or 'completed'}"
            )
    else:
        lines.append("No Bayesian optimization runs recorded.")
    lines.append("")

    lines.extend(["## 9. Recommended Experiments *(Predicted Proposals — Explicit Execution Check)*"])
    if model_predictions:
        for rec in model_predictions:
            exec_note = (
                f"Observed Yield = {rec['actual_observed_value']}"
                if rec["experiment_executed"]
                else "Not yet executed in wet lab"
            )
            lines.append(
                f"- Iter {rec['iteration']} (`{rec['approval_status']}`): params=`{json.dumps(rec['candidate_params'], sort_keys=True)}` · "
                f"predicted={rec['predicted_mean']}±{rec['predicted_std']} · EI={rec['acquisition_score']} · **{exec_note}**"
            )
    else:
        lines.append("No experiment recommendations generated.")
    lines.append("")

    lines.extend(["## 10. Epistemic Classification Summary"])
    lines.append(f"- **Observed Results:** {len(observed_results)} verified/observed record(s)")
    lines.append(f"- **Researcher Interpretations:** {len(researcher_interpretations)} human review/verification decision(s)")
    lines.append(f"- **AI-Generated Interpretations:** {len(ai_generated_interpretations)} hypothesis/AI finding item(s)")
    lines.append(f"- **Model Predictions:** {len(model_predictions)} surrogate prediction proposal(s)")
    lines.append("")

    lines.extend(["## 11. Limitations & Uncertainties", "### Limitations"])
    lines.extend([f"- {item}" for item in limitations])
    lines.append("### Uncertainties")
    lines.extend([f"- {item}" for item in uncertainties])

    report_markdown = "\n".join(lines)
    canonical_digest_input = json.dumps(
        {
            "project_title": project_title,
            "dataset_version_ids": dataset_version_ids,
            "model_version_ids": model_version_ids,
            "optimization_run_ids": optimization_run_ids,
            "sections": sections,
        },
        sort_keys=True,
        default=str,
    )
    report_sha256 = hashlib.sha256(canonical_digest_input.encode("utf-8")).hexdigest()

    return {
        "title": f"{project_title} — Scientific Research Report",
        "report_markdown": report_markdown,
        "report_sha256": report_sha256,
        "dataset_version_ids": dataset_version_ids,
        "model_version_ids": model_version_ids,
        "optimization_run_ids": optimization_run_ids,
        "provenance_manifest": {
            "dataset_version_ids": dataset_version_ids,
            "model_version_ids": model_version_ids,
            "optimization_run_ids": optimization_run_ids,
            "epistemic_counts": {
                "observed_results": len(observed_results),
                "researcher_interpretations": len(researcher_interpretations),
                "ai_generated_interpretations": len(ai_generated_interpretations),
                "model_predictions": len(model_predictions),
            },
            "generated_at": datetime.now(tz=UTC).isoformat(),
        },
        "evidence_summary": {
            "papers_count": len(papers),
            "findings_count": len(findings),
            "approved_findings_count": len(approved_findings),
            "evidence_references_count": len(evidence_references),
            "hypotheses_count": len(hypotheses),
            "observed_results_count": len(observed_results),
            "models_count": len(model_versions),
            "recommendations_count": len(model_predictions),
        },
        "structured_sections": sections,
        "limitations": limitations,
        "uncertainties": uncertainties,
    }
