"""Integration tests for Module 09 experimental data, immutable versions, and provenance APIs."""

from __future__ import annotations

from typing import Any
from uuid import UUID, uuid4

import pytest
from app.api.v1.datasets import get_dataset_storage_dep
from app.models.research import ResearchProject, User
from app.services.datasets.storage import DatasetStorageProtocol, StoredDatasetObject
from httpx import AsyncClient
from tests.conftest import FakeAsyncSession


class _FakeDatasetStorage(DatasetStorageProtocol):
    def __init__(self) -> None:
        self.uploads: dict[str, bytes] = {}
        self.seen_tokens: list[str] = []

    async def upload_csv(
        self,
        *,
        owner_id: UUID,
        project_id: UUID,
        sha256: str,
        filename: str,
        payload: bytes,
        access_token: str,
    ) -> StoredDatasetObject:
        self.seen_tokens.append(access_token)
        object_path = f"labgenius-datasets/{owner_id}/{project_id}/{sha256}_{filename}"
        self.uploads[object_path] = payload
        return StoredDatasetObject(
            bucket="labgenius-datasets",
            object_path=object_path,
            sha256=sha256,
            file_size_bytes=len(payload),
        )


def _seed_owner_and_project(fake_session: FakeAsyncSession, email: str) -> tuple[User, ResearchProject]:
    owner = User(id=uuid4(), email=email, full_name="Experimental Chemist")
    fake_session.add(owner)
    project = ResearchProject(
        id=uuid4(),
        owner_id=owner.id,
        title="Buchwald Experimental Data Study",
        slug=f"exp-study-{uuid4().hex[:8]}",
        domain="catalysis",
        research_objective="Optimize yield with verified experimental data",
        experiment_schema={
            "independent_variables": [
                {
                    "key": "temperature_c",
                    "label": "Temperature",
                    "role": "independent",
                    "variable_type": "numerical",
                    "unit": "°C",
                    "required": True,
                    "min_value": -20,
                    "max_value": 200,
                },
                {
                    "key": "duration_s",
                    "label": "Duration",
                    "role": "independent",
                    "variable_type": "numerical",
                    "unit": "s",
                    "required": True,
                    "min_value": 60,
                    "max_value": 259200,
                },
                {
                    "key": "solvent",
                    "label": "Solvent",
                    "role": "independent",
                    "variable_type": "categorical",
                    "unit": None,
                    "required": True,
                    "allowed_values": ["1,4-Dioxane", "THF", "DMF", "Water"],
                },
                {
                    "key": "base",
                    "label": "Base",
                    "role": "independent",
                    "variable_type": "categorical",
                    "unit": None,
                    "required": True,
                    "allowed_values": ["DBU", "NaOtBu", "K3PO4", "NaH"],
                },
            ],
            "dependent_variables": [
                {
                    "key": "yield_pct",
                    "label": "Isolated Yield",
                    "role": "dependent",
                    "variable_type": "numerical",
                    "unit": "%",
                    "required": False,
                    "min_value": 0,
                    "max_value": 100,
                }
            ],
            "constraints": [],
        },
    )
    fake_session.add(project)
    return owner, project


@pytest.mark.asyncio
async def test_csv_upload_immutable_v1_processed_versions_and_reproducibility(
    client: AsyncClient,
    app_instance: Any,
    fake_session: FakeAsyncSession,
) -> None:
    storage = _FakeDatasetStorage()
    app_instance.dependency_overrides[get_dataset_storage_dep] = lambda: storage

    owner, project = _seed_owner_and_project(fake_session, "data_owner@labgenius.org")
    headers = {"Authorization": f"Bearer fake-access-{owner.id}"}

    csv_payload = (
        "temp,duration,solvent,base,yield\n"
        '85 C,4 h,"1,4-Dioxane",DBU,89\n'
        '358.15 K,14400 s,"1,4-Dioxane",DBU,0.89 fraction\n'
        "75 C,6 h,THF,K3PO4,82\n"
        "80 C,5 h,DMF,NaOtBu,\n"
        "95 C,12 h,THF,NaOtBu,142\n"
    ).encode("utf-8")

    up_resp = await client.post(
        f"/api/v1/projects/{project.id}/datasets/upload",
        headers=headers,
        files={"file": ("batch_a1.csv", csv_payload, "text/csv")},
        data={
            "name": "batch_a1_observations",
            "provenance_category": "user_entered",
        },
    )
    assert up_resp.status_code == 201, up_resp.text
    ds_data = up_resp.json()["data"]
    ds_id = ds_data["id"]
    v1 = ds_data["versions"][0]
    assert v1["version_tag"] == "v1-original"
    assert v1["is_immutable"] is True
    assert v1["row_count"] == 5
    assert storage.seen_tokens == [f"fake-access-{owner.id}"]
    assert storage.uploads[ds_data["original_storage_path"]] == csv_payload

    # Non-destructive validation reports missingness, duplicates, units, and outliers
    val_resp = await client.post(
        f"/api/v1/projects/{project.id}/datasets/{ds_id}/validate",
        headers=headers,
        json={"column_mapping": v1["column_mapping"]},
    )
    assert val_resp.status_code == 200
    rep = val_resp.json()["data"]["report"]
    assert rep["total_rows"] == 5
    assert rep["exact_duplicate_count"] == 1
    assert rep["rows_with_missing"] == 1
    assert rep["rows_with_outliers"] >= 1

    # Attempting to overwrite v1-original returns 409 Conflict
    overwrite_resp = await client.post(
        f"/api/v1/projects/{project.id}/datasets/{ds_id}/versions",
        headers=headers,
        json={
            "version_tag": "v1-original",
            "processing_config": {
                "column_mapping": v1["column_mapping"],
                "duplicate_strategy": "drop_exact_duplicates",
            },
        },
    )
    assert overwrite_resp.status_code == 409
    assert overwrite_resp.json()["error"]["code"] == "DATASET_VERSION_IMMUTABLE"

    # Creating v2-processed drops duplicate & winsorizes outlier only in v2, keeping v1 intact
    v2_resp = await client.post(
        f"/api/v1/projects/{project.id}/datasets/{ds_id}/versions",
        headers=headers,
        json={
            "processing_config": {
                "column_mapping": v1["column_mapping"],
                "normalize_units": True,
                "missing_strategy": "impute_column_median",
                "outlier_strategy": "winsorize_to_fences",
                "duplicate_strategy": "drop_exact_duplicates",
                "invalid_row_strategy": "keep_and_flag",
            }
        },
    )
    assert v2_resp.status_code == 201, v2_resp.text
    v2 = v2_resp.json()["data"]
    assert v2["version_tag"] == "v2-processed"
    assert v2["row_count"] == 4
    assert v2["parent_version_id"] == v1["id"]

    # Verify v1-original still has all 5 untouched rows
    v1_rows_resp = await client.get(
        f"/api/v1/projects/{project.id}/datasets/{ds_id}/versions/{v1['id']}/rows",
        headers=headers,
    )
    assert v1_rows_resp.status_code == 200
    assert v1_rows_resp.json()["data"]["total_rows"] == 5

    # Reproducibility check re-runs stored config and matches SHA-256 identically
    repro_resp = await client.get(
        f"/api/v1/projects/{project.id}/datasets/{ds_id}/reproduce/{v2['id']}",
        headers=headers,
    )
    assert repro_resp.status_code == 200
    repro = repro_resp.json()["data"]
    assert repro["reproducible"] is True
    assert repro["stored_sha256"] == repro["recomputed_sha256"]


@pytest.mark.asyncio
async def test_experiments_results_provenance_isolation_and_project_acl(
    client: AsyncClient,
    fake_session: FakeAsyncSession,
) -> None:
    owner, project = _seed_owner_and_project(fake_session, "exp_owner@labgenius.org")
    outsider = User(id=uuid4(), email="outsider@labgenius.org", full_name="Outsider")
    fake_session.add(outsider)

    owner_headers = {"Authorization": f"Bearer fake-access-{owner.id}"}
    outsider_headers = {"Authorization": f"Bearer fake-access-{outsider.id}"}

    exp_resp = await client.post(
        f"/api/v1/projects/{project.id}/experiments",
        headers=owner_headers,
        json={
            "title": "Bench Screen DBU vs NaOtBu",
            "provenance_category": "user_entered",
            "status": "completed",
        },
    )
    assert exp_resp.status_code == 201
    exp_id = exp_resp.json()["data"]["id"]

    # Record structured result with inline unit conversions
    res_resp = await client.post(
        f"/api/v1/projects/{project.id}/experiments/{exp_id}/results",
        headers=owner_headers,
        json={
            "assay_type": "HPLC",
            "observed_yield_pct": 89.5,
            "provenance_category": "user_entered",
            "measurements": {
                "temperature_c": "358.15 K",
                "duration_s": "12 h",
                "solvent": "1,4-Dioxane",
                "base": "DBU",
                "yield_pct": 89.5,
            },
            "source_reference": "ELN-2026-109",
        },
    )
    assert res_resp.status_code == 201, res_resp.text
    res_data = res_resp.json()["data"]
    assert res_data["normalized_measurements"]["temperature_c"] == 85.0
    assert res_data["normalized_measurements"]["duration_s"] == 43200.0
    assert res_data["provenance_category"] == "user_entered"

    # Refuses to silently mix model_predicted result into a user_entered experiment
    mix_resp = await client.post(
        f"/api/v1/projects/{project.id}/experiments/{exp_id}/results",
        headers=owner_headers,
        json={
            "assay_type": "Surrogate",
            "provenance_category": "model_predicted",
            "measurements": {
                "temperature_c": 85,
                "duration_s": 14400,
                "solvent": "1,4-Dioxane",
                "base": "DBU",
                "yield_pct": 91.0,
            },
        },
    )
    assert mix_resp.status_code == 422
    assert mix_resp.json()["error"]["code"] == "PROVENANCE_MIXING_FORBIDDEN"

    # Unauthorized user cannot read project experiments
    deny_resp = await client.get(
        f"/api/v1/projects/{project.id}/experiments",
        headers=outsider_headers,
    )
    assert deny_resp.status_code == 403
    assert deny_resp.json()["error"]["code"] == "PROJECT_ACCESS_DENIED"
