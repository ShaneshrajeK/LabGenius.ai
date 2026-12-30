"""Stdlib unit tests for Module 11 LangGraph workflow state machine, checkpointing, and report determinism."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.workflow_engine import (  # noqa: E402
    WORKFLOW_NODES,
    compute_checkpoint_ref,
    compute_progress_pct,
    create_initial_workflow_state,
    resolve_conditional_transition,
    synthesize_research_report_payload,
)


class TestWorkflowEngineUnit(unittest.TestCase):
    def test_approved_15_nodes_exact_order(self) -> None:
        self.assertEqual(
            WORKFLOW_NODES,
            (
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
            ),
        )
        self.assertEqual(len(WORKFLOW_NODES), 15)

    def test_checkpoint_ref_and_progress_determinism(self) -> None:
        s1 = create_initial_workflow_state(
            job_id="job-1",
            project_id="proj-1",
            thread_id="thread-abc",
        )
        s2 = create_initial_workflow_state(
            job_id="job-1",
            project_id="proj-1",
            thread_id="thread-abc",
        )
        self.assertEqual(s1["checkpoint_ref"], s2["checkpoint_ref"])
        self.assertEqual(compute_progress_pct([]), 0)
        self.assertEqual(compute_progress_pct(list(WORKFLOW_NODES[:5])), 33)
        self.assertEqual(compute_progress_pct(list(WORKFLOW_NODES)), 100)

        c1 = compute_checkpoint_ref("thread-abc", "human_approval", 8, dict(s1))
        c2 = compute_checkpoint_ref("thread-abc", "human_approval", 8, dict(s2))
        self.assertEqual(c1, c2)

    def test_conditional_transitions_and_bounded_loops(self) -> None:
        state = create_initial_workflow_state(
            job_id="job-2",
            project_id="proj-2",
            thread_id="thread-xyz",
            max_optimization_cycles=2,
            loop_retrain_if_observed=True,
        )
        # Blocks at human_approval while pending
        state["pending_approvals"] = [
            {"gate": "human_approval", "item_type": "hypothesis", "item_id": "hv-1", "status": "pending"}
        ]
        self.assertEqual(resolve_conditional_transition("human_approval", state), "human_approval")

        # Rejection routes to bounded hypothesis_generation revision once
        state["pending_approvals"] = []
        state["approval_decisions"] = [
            {"gate": "human_approval", "item_type": "hypothesis", "item_id": "hv-1", "status": "rejected"}
        ]
        state["revision_cycles"] = 0
        self.assertEqual(resolve_conditional_transition("human_approval", state), "hypothesis_generation")
        state["revision_cycles"] = 1
        self.assertEqual(
            resolve_conditional_transition("human_approval", state), "experimental_dataset_loading"
        )

        # Blocks at recommendation_review while pending
        state["pending_approvals"] = [
            {"gate": "recommendation_review", "item_type": "recommendation", "item_id": "rec-1", "status": "pending"}
        ]
        self.assertEqual(
            resolve_conditional_transition("recommendation_review", state), "recommendation_review"
        )
        state["pending_approvals"] = []
        self.assertEqual(resolve_conditional_transition("recommendation_review", state), "result_ingestion")

        # Bounded optimization loop at result_ingestion
        state["observation_refs"] = {"new_observations_ingested": True}
        state["optimization_cycles"] = 1
        self.assertEqual(resolve_conditional_transition("result_ingestion", state), "model_training")

        state["optimization_cycles"] = 2
        self.assertEqual(resolve_conditional_transition("result_ingestion", state), "report_generation")

    def test_report_synthesis_is_deterministic_and_separates_epistemic_classes(self) -> None:
        kwargs = {
            "project_title": "Buchwald-Hartwig Ester Retention",
            "research_objective": "Maximize isolated yield while preserving methyl esters.",
            "domain": "catalysis",
            "questions": [{"id": "q1", "question_text": "Does DBU avoid saponification?", "status": "open"}],
            "papers": [
                {
                    "id": "p1",
                    "title": "Mild Bases in C-N Coupling",
                    "doi": "10.1021/test.1",
                    "publication_year": 2024,
                    "source_provider": "openalex",
                    "is_open_access": True,
                }
            ],
            "findings": [
                {
                    "id": "f1",
                    "category": "reaction_yield",
                    "finding_text": "DBU achieved 89% isolated yield.",
                    "extracted_value": "89",
                    "unit": "%",
                    "page_num": 3,
                    "section_title": "Results",
                    "verification_status": "approved",
                    "verification_note": "Confirmed against Table 2.",
                    "is_ai_interpretation": True,
                }
            ],
            "evidence_references": [
                {"id": "er1", "target_type": "finding", "support_stance": "supporting", "rationale": "Direct Table 2 match."}
            ],
            "hypotheses": [
                {
                    "id": "h1",
                    "title": "DBU Ester Preservation",
                    "status": "approved",
                    "versions": [
                        {
                            "id": "hv1",
                            "version_number": 1,
                            "statement": "DBU increases yield without ester cleavage.",
                            "approval_status": "approved",
                            "review_note": "Accepted for screen.",
                        }
                    ],
                }
            ],
            "experiment_results": [
                {"id": "exp1", "observed_yield_pct": 88.4, "provenance_category": "user_entered"}
            ],
            "dataset_versions": [
                {"id": "dv-001", "version_tag": "v2-processed", "row_count": 12, "provenance_category": "user_entered"}
            ],
            "model_versions": [
                {"id": "mv-gp-01", "algorithm": "gaussian_process", "metrics": {"r2": 0.91, "rmse": 3.2}}
            ],
            "optimization_runs": [
                {"id": "run-01", "acquisition_fn": "ei", "budget_iters": 2}
            ],
            "recommendations": [
                {
                    "id": "rec-1",
                    "iteration": 1,
                    "candidate_params": {"temperature_c": 90, "base": "DBU"},
                    "predicted_mean": 91.2,
                    "predicted_std": 3.8,
                    "approval_status": "approved",
                    "actual_observed_value": None,
                }
            ],
        }
        r1 = synthesize_research_report_payload(**kwargs)
        r2 = synthesize_research_report_payload(**kwargs)

        self.assertEqual(r1["report_sha256"], r2["report_sha256"])
        self.assertEqual(r1["dataset_version_ids"], ["dv-001"])
        self.assertEqual(r1["model_version_ids"], ["mv-gp-01"])
        self.assertEqual(r1["optimization_run_ids"], ["run-01"])

        sections = r1["structured_sections"]
        for req_key in (
            "1_research_objective",
            "2_literature_review",
            "3_extracted_findings",
            "4_evidence_references",
            "5_hypotheses",
            "6_experimental_observations",
            "7_model_evaluation",
            "8_optimization_history",
            "9_recommended_experiments",
            "10_limitations",
            "11_uncertainties",
        ):
            self.assertIn(req_key, sections)

        epi = sections["epistemic_separation"]
        self.assertEqual(len(epi["observed_results"]), 1)
        self.assertGreaterEqual(len(epi["researcher_interpretations"]), 2)
        self.assertGreaterEqual(len(epi["ai_generated_interpretations"]), 2)
        recs_out = epi["model_predictions"]
        self.assertEqual(len(recs_out), 1)
        self.assertFalse(recs_out[0]["experiment_executed"])

    def test_migration_0010_exists_and_revises_0009(self) -> None:
        m10 = BACKEND_ROOT / "alembic" / "versions" / "0010_module_11_workflow_reports.py"
        text = m10.read_text(encoding="utf-8")
        self.assertIn('revision: str = "0010_module_11_workflow_reports"', text)
        self.assertIn('down_revision: str | None = "0009_module_10_modeling_optimization"', text)
        self.assertIn("workflow_thread_id", text)
        self.assertIn("report_sha256", text)
        self.assertIn("structured_sections", text)


if __name__ == "__main__":
    unittest.main()
