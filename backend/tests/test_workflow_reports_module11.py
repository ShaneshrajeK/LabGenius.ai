"""Integration tests for Module 11 LangGraph Research Workflow & Report Generation."""

from __future__ import annotations

from uuid import uuid4

import pytest
from app.models.chemistry import Dataset, DatasetVersion, Experiment, ExperimentResult
from app.models.enums import EvidenceType
from app.models.literature import ExtractedFinding, Paper, ProjectPaper
from app.models.research import Hypothesis, HypothesisVersion, ResearchProject, User
from httpx import AsyncClient
from tests.conftest import FakeAsyncSession


def _seed_workflow_project(
    fake_session: FakeAsyncSession,
    email: str = "wf-chemist@labgenius.org",
) -> tuple[User, ResearchProject, DatasetVersion, ExtractedFinding, HypothesisVersion]:
    owner = User(id=uuid4(), email=email, full_name="Workflow Chemist")
    fake_session.add(owner)

    project = ResearchProject(
        id=uuid4(),
        owner_id=owner.id,
        title="Selective Buchwald-Hartwig Amidation",
        slug=f"wf-proj-{uuid4().hex[:8]}",
        domain="catalysis",
        research_objective="Maximize isolated coupling yield while avoiding methyl ester saponification",
        experiment_schema={
            "independent_variables": [
                {
                    "key": "temperature_c",
                    "label": "Temperature",
                    "role": "independent",
                    "variable_type": "numerical",
                    "unit": "°C",
                    "required": True,
                    "min_value": 25,
                    "max_value": 140,
                },
                {
                    "key": "base",
                    "label": "Base",
                    "role": "independent",
                    "variable_type": "categorical",
                    "required": True,
                    "allowed_values": ["DBU", "K3PO4", "NaOtBu"],
                },
            ],
            "dependent_variables": [
                {
                    "key": "yield_pct",
                    "label": "Isolated Yield",
                    "role": "dependent",
                    "variable_type": "numerical",
                    "unit": "%",
                    "required": True,
                    "min_value": 0,
                    "max_value": 100,
                }
            ],
            "constraints": [],
        },
    )
    fake_session.add(project)

    paper = Paper(
        id=uuid4(),
        title="Organic Bases in Ester-Compatible Aminations",
        doi="10.1021/orglett.wf.test",
        source_provider="openalex",
        is_open_access=True,
    )
    fake_session.add(paper)
    fake_session.add(ProjectPaper(id=uuid4(), project_id=project.id, paper_id=paper.id))

    finding = ExtractedFinding(
        id=uuid4(),
        project_id=project.id,
        paper_id=paper.id,
        category="reaction_yield",
        page_num=3,
        section_title="Results",
        evidence_text="DBU delivered 89% isolated yield at 85 °C.",
        extracted_value="89",
        unit="%",
        finding_text="DBU coupling isolated yield 89%",
        evidence_type=EvidenceType.AI_INTERPRETED,
        is_ai_interpretation=True,
        verification_status="pending",
    )
    fake_session.add(finding)

    hyp = Hypothesis(
        id=uuid4(),
        project_id=project.id,
        created_by=owner.id,
        title="DBU prevents ester hydrolysis",
        status="draft",
    )
    fake_session.add(hyp)

    hv = HypothesisVersion(
        id=uuid4(),
        hypothesis_id=hyp.id,
        version_number=1,
        statement="Using DBU preserves methyl ester yield above 80%.",
        falsification_criteria="Yield below 60% or >10% hydrolysis at 85 °C.",
        approval_status="pending_review",
        evidence_type=EvidenceType.AI_INTERPRETED,
        created_by=owner.id,
    )
    fake_session.add(hv)

    ds = Dataset(
        id=uuid4(),
        project_id=project.id,
        created_by=owner.id,
        name="ester-retention-screen",
        source_name="csv_upload",
        provenance_category="user_entered",
    )
    fake_session.add(ds)

    rows = [
        {"temperature_c": 65, "base": "DBU", "yield_pct": 52.0},
        {"temperature_c": 75, "base": "DBU", "yield_pct": 74.0},
        {"temperature_c": 85, "base": "DBU", "yield_pct": 89.0},
        {"temperature_c": 95, "base": "DBU", "yield_pct": 91.0},
        {"temperature_c": 75, "base": "K3PO4", "yield_pct": 66.0},
        {"temperature_c": 85, "base": "K3PO4", "yield_pct": 79.0},
        {"temperature_c": 95, "base": "K3PO4", "yield_pct": 83.0},
        {"temperature_c": 85, "base": "NaOtBu", "yield_pct": 18.0},
        {"temperature_c": 100, "base": "DBU", "yield_pct": 87.0},
        {"temperature_c": 105, "base": "K3PO4", "yield_pct": 80.0},
    ]
    dv = DatasetVersion(
        id=uuid4(),
        dataset_id=ds.id,
        version_tag="v1-original",
        version_number=1,
        version_kind="original",
        sha256="c" * 64,
        row_count=len(rows),
        processed_rows=rows,
        created_by=owner.id,
    )
    fake_session.add(dv)

    exp = Experiment(
        id=uuid4(),
        project_id=project.id,
        created_by=owner.id,
        title="Observed DBU Screen",
        provenance_category="user_entered",
        evidence_type=EvidenceType.OBSERVED,
    )
    fake_session.add(exp)
    fake_session.add(
        ExperimentResult(
            id=uuid4(),
            experiment_id=exp.id,
            observed_yield_pct=89.0,
            measurements={"temperature_c": 85, "base": "DBU"},
            provenance_category="user_entered",
            evidence_type=EvidenceType.OBSERVED,
        )
    )
    return owner, project, dv, finding, hv


@pytest.mark.asyncio
async def test_workflow_interrupt_approval_checkpoint_resume_and_report(
    async_client: AsyncClient,
    fake_session: FakeAsyncSession,
    auth_headers_for,
) -> None:
    owner, project, dv, finding, hv = _seed_workflow_project(fake_session)
    headers = auth_headers_for(owner)

    # 1. Start workflow -> runs Nodes 1..7 and stops at Node 8 (human_approval)
    start_resp = await async_client.post(
        f"/api/v1/projects/{project.id}/workflows/start",
        headers=headers,
        json={
            "idempotency_key": "wf-e2e-approval-01",
            "dataset_version_id": str(dv.id),
            "budget_iters": 2,
        },
    )
    assert start_resp.status_code == 201
    job = start_resp.json()["data"]
    job_id = job["id"]
    assert job["status"] == "awaiting_approval"
    assert job["current_stage"] == "human_approval"
    assert job["checkpoint_ref"].startswith("ckpt-")
    assert len(job["pending_approvals"]) == 2

    # 2. Idempotent start returns identical job with duplicate_reused=True
    dup_resp = await async_client.post(
        f"/api/v1/projects/{project.id}/workflows/start",
        headers=headers,
        json={"idempotency_key": "wf-e2e-approval-01"},
    )
    assert dup_resp.status_code == 201
    assert dup_resp.json()["data"]["id"] == job_id
    assert dup_resp.json()["data"]["duplicate_reused"] is True

    # 3. Attempting resume before resolving approvals must fail with 409 APPROVAL_REQUIRED
    blocked_resp = await async_client.post(
        f"/api/v1/projects/{project.id}/workflows/jobs/{job_id}/resume",
        headers=headers,
    )
    assert blocked_resp.status_code == 409
    assert blocked_resp.json()["error"]["code"] == "APPROVAL_REQUIRED"

    # 4. Approve extraction correction and hypothesis
    app_ext = await async_client.post(
        f"/api/v1/projects/{project.id}/workflows/jobs/{job_id}/approve",
        headers=headers,
        json={
            "item_type": "extraction_correction",
            "item_id": str(finding.id),
            "decision": "approved",
            "note": "Verified against Table 2.",
            "corrected_value": "89.0",
            "corrected_unit": "%",
        },
    )
    assert app_ext.status_code == 200

    app_hyp = await async_client.post(
        f"/api/v1/projects/{project.id}/workflows/jobs/{job_id}/approve",
        headers=headers,
        json={
            "item_type": "hypothesis",
            "item_id": str(hv.id),
            "decision": "approved",
            "note": "Cleared for BO optimization.",
        },
    )
    assert app_hyp.status_code == 200

    # 5. Resume advances through Nodes 8..12 and pauses at Node 13 (recommendation_review)
    res_mid = await async_client.post(
        f"/api/v1/projects/{project.id}/workflows/jobs/{job_id}/resume",
        headers=headers,
    )
    assert res_mid.status_code == 200
    mid_job = res_mid.json()["data"]
    assert mid_job["status"] == "awaiting_approval"
    assert mid_job["current_stage"] == "recommendation_review"
    assert "model_training" in mid_job["completed_nodes"]
    assert "experiment_optimization" in mid_job["completed_nodes"]

    # 6. Approve recommendations WITHOUT wet-lab actual_observed_value -> never marked executed
    for rec_item in mid_job["pending_approvals"]:
        if rec_item["gate"] == "recommendation_review":
            r_resp = await async_client.post(
                f"/api/v1/projects/{project.id}/workflows/jobs/{job_id}/approve",
                headers=headers,
                json={
                    "item_type": "recommendation",
                    "item_id": rec_item["item_id"],
                    "decision": "approved",
                    "note": "Approved for bench scheduling only.",
                },
            )
            assert r_resp.status_code == 200

    # 7. Final resume finishes Nodes 13..15 and emits deterministic research report
    res_done = await async_client.post(
        f"/api/v1/projects/{project.id}/workflows/jobs/{job_id}/resume",
        headers=headers,
    )
    assert res_done.status_code == 200
    done_job = res_done.json()["data"]
    assert done_job["status"] == "succeeded"
    assert done_job["progress_pct"] == 100
    report_id = done_job["result_refs"]["report_id"]

    # 8. Inspect report sections, epistemic separation, dataset/model IDs, and Markdown/JSON export
    rep_resp = await async_client.get(
        f"/api/v1/projects/{project.id}/reports/{report_id}",
        headers=headers,
    )
    assert rep_resp.status_code == 200
    rep = rep_resp.json()["data"]
    assert rep["report_sha256"]
    assert str(dv.id) in rep["dataset_version_ids"]
    assert len(rep["model_version_ids"]) >= 1
    recs_section = rep["structured_sections"]["epistemic_separation"]["model_predictions"]
    assert all(r["experiment_executed"] is False for r in recs_section)

    md_export = await async_client.get(
        f"/api/v1/projects/{project.id}/reports/{report_id}/export?format=markdown",
        headers=headers,
    )
    assert md_export.status_code == 200
    assert "# " in md_export.text
    assert "Observed" in md_export.text

    json_export = await async_client.get(
        f"/api/v1/projects/{project.id}/reports/{report_id}/export?format=json",
        headers=headers,
    )
    assert json_export.status_code == 200
    assert json_export.json()["report_sha256"] == rep["report_sha256"]


@pytest.mark.asyncio
async def test_workflow_pause_transient_retry_and_cross_user_isolation(
    async_client: AsyncClient,
    fake_session: FakeAsyncSession,
    auth_headers_for,
) -> None:
    owner, project, dv, _, _ = _seed_workflow_project(fake_session, email="retry-owner@labgenius.org")
    outsider = User(id=uuid4(), email="intruder@labgenius.org", full_name="Intruder")
    fake_session.add(outsider)

    owner_headers = auth_headers_for(owner)
    outsider_headers = auth_headers_for(outsider)

    # 1. Inject simulated transient fault once at Node 2
    fault_resp = await async_client.post(
        f"/api/v1/projects/{project.id}/workflows/start",
        headers=owner_headers,
        json={
            "idempotency_key": "wf-transient-retry-01",
            "dataset_version_id": str(dv.id),
            "inject_transient_failure_once": "literature_discovery",
        },
    )
    assert fault_resp.status_code == 201
    fault_job = fault_resp.json()["data"]
    assert fault_job["status"] == "retry_wait"
    assert fault_job["attempt"] == 1
    assert fault_job["error_detail"]["retryable"] is True

    # 2. Retry advances cleanly from Node 2 without losing Node 1 completion
    retry_resp = await async_client.post(
        f"/api/v1/projects/{project.id}/workflows/jobs/{fault_job['id']}/retry",
        headers=owner_headers,
    )
    assert retry_resp.status_code == 200
    retried = retry_resp.json()["data"]
    assert "research_input_validation" in retried["completed_nodes"]
    assert "literature_discovery" in retried["completed_nodes"]
    assert retried["status"] == "awaiting_approval"

    # 3. Cross-user access is strictly blocked (403)
    forbidden = await async_client.get(
        f"/api/v1/projects/{project.id}/workflows/jobs/{fault_job['id']}",
        headers=outsider_headers,
    )
    assert forbidden.status_code == 403
