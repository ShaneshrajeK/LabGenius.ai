"""Integration tests for Module 10 Predictive Modelling & Bayesian Optimization APIs."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from app.models.chemistry import Dataset, DatasetVersion, Experiment, ExperimentResult
from app.models.enums import EvidenceType
from app.models.research import ResearchProject, User
from httpx import AsyncClient
from tests.conftest import FakeAsyncSession


def _seed_project_and_dataset(
    fake_session: FakeAsyncSession,
    email: str = "bayes-chemist@labgenius.org",
    *,
    with_reaction_groups: bool = False,
) -> tuple[User, ResearchProject, DatasetVersion]:
    owner = User(id=uuid4(), email=email, full_name="Bayesian Optimizer")
    fake_session.add(owner)

    project = ResearchProject(
        id=uuid4(),
        owner_id=owner.id,
        title="Pd-Catalyzed Amidation Optimization",
        slug=f"bo-proj-{uuid4().hex[:8]}",
        domain="catalysis",
        research_objective="Maximize isolated yield under thermal and compatibility constraints",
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
                    "key": "duration_hours",
                    "label": "Reaction Duration",
                    "role": "independent",
                    "variable_type": "numerical",
                    "unit": "h",
                    "required": True,
                    "min_value": 1,
                    "max_value": 24,
                },
                {
                    "key": "solvent",
                    "label": "Solvent",
                    "role": "independent",
                    "variable_type": "categorical",
                    "required": True,
                    "allowed_values": ["1,4-Dioxane", "THF", "DMF", "Water"],
                },
                {
                    "key": "base",
                    "label": "Base",
                    "role": "independent",
                    "variable_type": "categorical",
                    "required": True,
                    "allowed_values": ["DBU", "K3PO4", "NaH"],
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
            "constraints": [
                {
                    "id": "thermal_budget",
                    "name": "Thermal Budget Limit",
                    "constraint_type": "linear_sum",
                    "expression": "temperature_c + 2 * duration_hours <= 165",
                    "variable_keys": ["temperature_c", "duration_hours"],
                },
                {
                    "id": "water_nah_exclusion",
                    "name": "Water + NaH Hazard Exclusion",
                    "constraint_type": "exclusion",
                    "expression": "!(solvent == 'Water' && base == 'NaH')",
                    "variable_keys": ["solvent", "base"],
                },
            ],
        },
    )
    fake_session.add(project)

    rows = [
        {"temperature_c": 40, "duration_hours": 4, "solvent": "THF", "base": "DBU", "reaction_group": "grp_1", "yield_pct": 45.0, "_provenance": "user_entered"},
        {"temperature_c": 55, "duration_hours": 6, "solvent": "THF", "base": "DBU", "reaction_group": "grp_1", "yield_pct": 58.0, "_provenance": "user_entered"},
        {"temperature_c": 70, "duration_hours": 8, "solvent": "1,4-Dioxane", "base": "DBU", "reaction_group": "grp_2", "yield_pct": 74.0, "_provenance": "user_entered"},
        {"temperature_c": 85, "duration_hours": 10, "solvent": "1,4-Dioxane", "base": "K3PO4", "reaction_group": "grp_2", "yield_pct": 88.0, "_provenance": "user_entered"},
        {"temperature_c": 95, "duration_hours": 12, "solvent": "1,4-Dioxane", "base": "K3PO4", "reaction_group": "grp_3", "yield_pct": 93.0, "_provenance": "user_entered"},
        {"temperature_c": 105, "duration_hours": 14, "solvent": "DMF", "base": "K3PO4", "reaction_group": "grp_3", "yield_pct": 84.0, "_provenance": "user_entered"},
        {"temperature_c": 60, "duration_hours": 10, "solvent": "Water", "base": "K3PO4", "reaction_group": "grp_4", "yield_pct": 64.0, "_provenance": "user_entered"},
        {"temperature_c": 75, "duration_hours": 12, "solvent": "THF", "base": "K3PO4", "reaction_group": "grp_4", "yield_pct": 79.0, "_provenance": "user_entered"},
        {"temperature_c": 90, "duration_hours": 8, "solvent": "1,4-Dioxane", "base": "DBU", "reaction_group": "grp_5", "yield_pct": 89.0, "_provenance": "user_entered"},
        {"temperature_c": 115, "duration_hours": 16, "solvent": "DMF", "base": "DBU", "reaction_group": "grp_5", "yield_pct": 71.0, "_provenance": "user_entered"},
    ]
    if not with_reaction_groups:
        for r in rows:
            r.pop("reaction_group", None)

    ds = Dataset(
        id=uuid4(),
        project_id=project.id,
        created_by=owner.id,
        name="amidation_screen_v1",
        source_name="csv_upload",
        provenance_category="user_entered",
    )
    fake_session.add(ds)

    dv = DatasetVersion(
        id=uuid4(),
        dataset_id=ds.id,
        version_tag="v2-processed",
        version_number=2,
        version_kind="processed",
        is_immutable=True,
        sha256="a" * 64,
        row_count=len(rows),
        rows_data=rows,
        provenance_summary={"user_entered": len(rows)},
        created_by=owner.id,
    )
    fake_session.add(dv)
    return owner, project, dv


@pytest.mark.asyncio
async def test_train_three_models_reproducibility_and_leakage_guards(
    client: AsyncClient,
    fake_session: FakeAsyncSession,
) -> None:
    owner, project, dv = _seed_project_and_dataset(fake_session, with_reaction_groups=True)
    headers = {"Authorization": f"Bearer fake-access-{owner.id}"}

    # 1) Reject target passed inside feature_variables (target leakage guard)
    leak_resp = await client.post(
        f"/api/v1/projects/{project.id}/models/train",
        headers=headers,
        json={
            "dataset_version_id": str(dv.id),
            "target_variable": "yield_pct",
            "feature_variables": ["temperature_c", "yield_pct"],
            "algorithms": ["dummy"],
        },
    )
    assert leak_resp.status_code == 422
    assert leak_resp.json()["error"]["code"] == "LEAKAGE_RISK_DETECTED"

    # 2) Train dummy, random_forest, gaussian_process with grouped reaction splitting
    train_payload = {
        "dataset_version_id": str(dv.id),
        "target_variable": "yield_pct",
        "algorithms": ["dummy", "random_forest", "gaussian_process"],
        "group_column": "reaction_group",
        "test_size": 0.25,
        "random_seed": 42,
        "n_estimators": 40,
    }
    res1 = await client.post(
        f"/api/v1/projects/{project.id}/models/train",
        headers=headers,
        json=train_payload,
    )
    assert res1.status_code == 201
    data1 = res1.json()["data"]
    assert data1["split_strategy"] == "grouped_reaction_split"
    assert data1["leakage_checks"]["target_excluded"] is True
    assert data1["leakage_checks"]["preprocessing_fit_on_train_only"] is True
    assert data1["leakage_checks"]["zero_duplicate_leakage"] is True
    assert data1["leakage_checks"]["zero_group_leakage"] is True
    assert len(data1["models"]) == 3
    for mv in data1["models"]:
        assert mv["evidence_type"] == "predicted"
        assert mv["provenance_category"] == "user_entered"
        assert isinstance(mv["metrics"]["mae"], float)
        assert isinstance(mv["metrics"]["rmse"], float)
        assert isinstance(mv["metrics"]["r2"], float)
        assert len(mv["diagnostics"]["predicted_vs_actual"]) >= 1

    # 3) Identical fixed seed produces deterministic artifact SHA-256
    res2 = await client.post(
        f"/api/v1/projects/{project.id}/models/train",
        headers=headers,
        json=train_payload,
    )
    assert res2.status_code == 201
    shas1 = {m["algorithm"]: m["artifact_sha256"] for m in data1["models"]}
    shas2 = {m["algorithm"]: m["artifact_sha256"] for m in res2.json()["data"]["models"]}
    assert shas1 == shas2


@pytest.mark.asyncio
async def test_rejects_model_predicted_provenance_in_training(
    client: AsyncClient,
    fake_session: FakeAsyncSession,
) -> None:
    owner, project, dv = _seed_project_and_dataset(fake_session)
    dv.rows_data = [
        {**r, "_provenance": "model_predicted"} for r in dv.rows_data
    ]
    headers = {"Authorization": f"Bearer fake-access-{owner.id}"}

    resp = await client.post(
        f"/api/v1/projects/{project.id}/models/train",
        headers=headers,
        json={"dataset_version_id": str(dv.id), "algorithms": ["dummy"]},
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "PROVENANCE_CONTAMINATION_REJECTED"


@pytest.mark.asyncio
async def test_bayesian_optimization_constraints_benchmark_and_predicted_observed_separation(
    client: AsyncClient,
    fake_session: FakeAsyncSession,
) -> None:
    owner, project, dv = _seed_project_and_dataset(fake_session)
    headers = {"Authorization": f"Bearer fake-access-{owner.id}"}

    run_resp = await client.post(
        f"/api/v1/projects/{project.id}/optimization/runs",
        headers=headers,
        json={
            "dataset_version_id": str(dv.id),
            "target_variable": "yield_pct",
            "acquisition_fn": "ei",
            "objective_mode": "maximize",
            "xi": 0.01,
            "budget_iters": 4,
            "candidate_pool_size": 150,
            "seed": 42,
            "invalid_combinations": [
                {
                    "id": "water_nah_safety",
                    "when": {"solvent": "Water", "base": "NaH"},
                    "reason": "Water + NaH is chemically incompatible.",
                }
            ],
            "run_benchmark": True,
            "benchmark_seeds": [42, 43, 44],
        },
    )
    assert run_resp.status_code == 201
    run_data = run_resp.json()["data"]
    assert run_data["acquisition_fn"] == "ei"
    assert len(run_data["recommendations"]) == 4

    for rec in run_data["recommendations"]:
        params = rec["candidate_params"]
        assert rec["evidence_type"] == "predicted"
        assert rec["constraint_validation_status"] == "passed"
        assert rec["predicted_mean"] is not None
        assert rec["predicted_std"] is not None
        assert rec["acquisition_score"] is not None
        assert rec["actual_observed_value"] is None
        assert 25.0 <= params["temperature_c"] <= 140.0
        assert 1.0 <= params["duration_hours"] <= 24.0
        assert params["temperature_c"] + 2.0 * params["duration_hours"] <= 165.0 + 1e-6
        assert not (params["solvent"] == "Water" and params["base"] == "NaH")

    bench = run_data["benchmark_results"]
    assert bench["status"] == "completed"
    assert bench["strictly_sequential_no_future_leakage"] is True
    assert len(bench["seeds"]) == 3
    assert bench["winner"] in ("bayesian_optimization", "random_search", "tie")

    # Attach an observed wet-lab result via review without altering predicted_mean or evidence_type
    rec0 = run_data["recommendations"][0]
    original_pred_mean = rec0["predicted_mean"]
    exp = Experiment(
        id=uuid4(),
        project_id=project.id,
        created_by=owner.id,
        title="Validation Run #1",
        provenance_category="user_entered",
        evidence_type=EvidenceType.OBSERVED,
    )
    fake_session.add(exp)
    er = ExperimentResult(
        id=uuid4(),
        experiment_id=exp.id,
        recorded_by=owner.id,
        observed_yield_pct=94.2,
        measurements=rec0["candidate_params"],
        normalized_measurements=rec0["candidate_params"],
        provenance_category="user_entered",
        evidence_type=EvidenceType.OBSERVED,
    )
    fake_session.add(er)

    rev_resp = await client.patch(
        f"/api/v1/projects/{project.id}/optimization/recommendations/{rec0['id']}/review",
        headers=headers,
        json={
            "approval_status": "observed",
            "observed_experiment_result_id": str(er.id),
        },
    )
    assert rev_resp.status_code == 200
    rev_data = rev_resp.json()["data"]
    assert rev_data["approval_status"] == "observed"
    assert rev_data["evidence_type"] == "predicted"
    assert rev_data["predicted_mean"] == original_pred_mean
    assert rev_data["actual_observed_value"] == pytest.approx(94.2)
    assert rev_data["observed_experiment_result_id"] == str(er.id)

    # Cross-user ACL isolation must forbid unauthorized access
    stranger = User(id=uuid4(), email="stranger@labgenius.org", full_name="Stranger")
    fake_session.add(stranger)
    forbidden = await client.get(
        f"/api/v1/projects/{project.id}/optimization/runs",
        headers={"Authorization": f"Bearer fake-access-{stranger.id}"},
    )
    assert forbidden.status_code == 403
