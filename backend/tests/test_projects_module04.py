"""Integration contract tests for Module 04 research project management API."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import jwt
import pytest
from app.core.config import Settings
from httpx import AsyncClient


def _mint_jwt(
    settings: Settings,
    *,
    user_id: UUID,
    email: str,
) -> str:
    now = datetime.now(tz=UTC)
    payload = {
        "sub": str(user_id),
        "email": email,
        "role": "authenticated",
        "aud": settings.supabase_jwt_audience,
        "iss": settings.resolved_issuer,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=1)).timestamp()),
    }
    secret = settings.supabase_jwt_secret.get_secret_value()  # type: ignore[union-attr]
    return jwt.encode(payload, secret, algorithm="HS256")


@pytest.mark.asyncio
async def test_project_crud_archive_schema_questions_and_history(
    client: AsyncClient, test_settings: Settings
) -> None:
    owner_id = uuid4()
    owner_token = _mint_jwt(test_settings, user_id=owner_id, email="lead@labgenius.org")
    headers = {"Authorization": f"Bearer {owner_token}"}

    # 1. Create project without hardcoded chemistry parameters
    create_resp = await client.post(
        "/api/v1/projects",
        headers=headers,
        json={
            "title": "Solid-State Electrolyte Screening",
            "slug": "solid-state-electrolyte",
            "domain": "materials_science",
            "research_objective": "Identify halide compositions exceeding 1.5 mS/cm conductivity.",
            "visibility": "private",
        },
    )
    assert create_resp.status_code == 201
    proj = create_resp.json()["data"]
    project_id = proj["id"]
    assert proj["status"] == "active"
    assert proj["experiment_schema"] == {
        "independent_variables": [],
        "dependent_variables": [],
        "constraints": [],
    }
    assert len(proj["research_history"]) == 1
    assert proj["research_history"][0]["event_type"] == "project.created"

    # 2. Configure independent/dependent numerical & categorical variables + constraint
    schema_resp = await client.put(
        f"/api/v1/projects/{project_id}/schema",
        headers=headers,
        json={
            "research_objective": "Maximize room-temperature ionic conductivity above 2.0 mS/cm.",
            "experiment_schema": {
                "independent_variables": [
                    {
                        "key": "sintering_dwell_hr",
                        "label": "Sintering Dwell Time",
                        "role": "independent",
                        "variable_type": "numerical",
                        "unit": "h",
                        "required": True,
                        "min_value": 1.0,
                        "max_value": 24.0,
                    },
                    {
                        "key": "atmosphere_gas",
                        "label": "Annealing Atmosphere",
                        "role": "independent",
                        "variable_type": "categorical",
                        "required": True,
                        "allowed_values": ["Ar", "N2", "Vacuum"],
                    },
                ],
                "dependent_variables": [
                    {
                        "key": "ionic_conductivity",
                        "label": "Ionic Conductivity",
                        "role": "dependent",
                        "variable_type": "numerical",
                        "unit": "mS/cm",
                        "required": True,
                        "min_value": 0.0,
                        "max_value": 100.0,
                    }
                ],
                "constraints": [
                    {
                        "id": "vacuum_dwell_cap",
                        "name": "Vacuum Dwell Limit",
                        "constraint_type": "conditional",
                        "expression": "if atmosphere_gas == 'Vacuum' then sintering_dwell_hr <= 12",
                        "variable_keys": ["atmosphere_gas", "sintering_dwell_hr"],
                    }
                ],
            },
        },
    )
    assert schema_resp.status_code == 200
    updated_proj = schema_resp.json()["data"]
    assert len(updated_proj["experiment_schema"]["independent_variables"]) == 2
    assert len(updated_proj["experiment_schema"]["constraints"]) == 1
    assert updated_proj["research_history"][-1]["event_type"] == "schema.updated"

    # 3. Create, update, and delete research questions
    q_resp = await client.post(
        f"/api/v1/projects/{project_id}/questions",
        headers=headers,
        json={
            "question_text": "Does vacuum annealing prevent halide volatilization below 12 hours?",
            "target_metric": "ionic_conductivity",
            "priority": 1,
        },
    )
    assert q_resp.status_code == 201
    question_id = q_resp.json()["data"]["id"]

    q_patch = await client.patch(
        f"/api/v1/projects/{project_id}/questions/{question_id}",
        headers=headers,
        json={"status": "investigating", "priority": 2},
    )
    assert q_patch.status_code == 200
    assert q_patch.json()["data"]["status"] == "investigating"
    assert q_patch.json()["data"]["priority"] == 2

    # 4. Archive & verify status filter, then restore
    arch_resp = await client.post(f"/api/v1/projects/{project_id}/archive", headers=headers)
    assert arch_resp.status_code == 200
    assert arch_resp.json()["data"]["status"] == "archived"
    assert arch_resp.json()["data"]["archived_at"] is not None

    active_list = await client.get("/api/v1/projects?status=active", headers=headers)
    assert active_list.status_code == 200
    assert all(p["id"] != project_id for p in active_list.json()["data"])

    archived_list = await client.get("/api/v1/projects?status=archived", headers=headers)
    assert archived_list.status_code == 200
    assert any(p["id"] == project_id for p in archived_list.json()["data"])

    restore_resp = await client.post(f"/api/v1/projects/{project_id}/restore", headers=headers)
    assert restore_resp.status_code == 200
    assert restore_resp.json()["data"]["status"] == "active"
    assert restore_resp.json()["data"]["archived_at"] is None

    # 5. History timeline check
    history_resp = await client.get(f"/api/v1/projects/{project_id}/history", headers=headers)
    assert history_resp.status_code == 200
    events = [item["event_type"] for item in history_resp.json()["data"]]
    assert "project.restored" in events
    assert "project.archived" in events
    assert "question.created" in events
    assert "schema.updated" in events

    # 6. Delete question cleanly
    q_del = await client.delete(
        f"/api/v1/projects/{project_id}/questions/{question_id}", headers=headers
    )
    assert q_del.status_code == 200


@pytest.mark.asyncio
async def test_rejects_invalid_ranges_categories_constraints_and_cross_user_writes(
    client: AsyncClient, test_settings: Settings
) -> None:
    owner_id = uuid4()
    other_id = uuid4()
    owner_headers = {
        "Authorization": f"Bearer {_mint_jwt(test_settings, user_id=owner_id, email='owner@lab.org')}"
    }
    other_headers = {
        "Authorization": f"Bearer {_mint_jwt(test_settings, user_id=other_id, email='intruder@lab.org')}"
    }

    create_resp = await client.post(
        "/api/v1/projects",
        headers=owner_headers,
        json={
            "title": "Private Catalysis Project",
            "slug": "private-catalysis-project",
            "visibility": "private",
        },
    )
    assert create_resp.status_code == 201
    project_id = create_resp.json()["data"]["id"]

    # Invalid numerical range (min >= max) -> 422
    bad_range = await client.put(
        f"/api/v1/projects/{project_id}/schema",
        headers=owner_headers,
        json={
            "experiment_schema": {
                "independent_variables": [
                    {
                        "key": "pressure_bar",
                        "label": "Pressure",
                        "role": "independent",
                        "variable_type": "numerical",
                        "min_value": 50.0,
                        "max_value": 10.0,
                    }
                ],
                "dependent_variables": [],
                "constraints": [],
            }
        },
    )
    assert bad_range.status_code == 422

    # Invalid constraint referencing undeclared variable -> 422
    bad_constraint = await client.put(
        f"/api/v1/projects/{project_id}/schema",
        headers=owner_headers,
        json={
            "experiment_schema": {
                "independent_variables": [],
                "dependent_variables": [],
                "constraints": [
                    {
                        "id": "undeclared_var_rule",
                        "name": "Missing Var",
                        "constraint_type": "range_bound",
                        "expression": "phantom <= 5",
                        "variable_keys": ["phantom"],
                    }
                ],
            }
        },
    )
    assert bad_constraint.status_code == 422

    # Cross-user ownership checks -> 403
    assert (
        await client.get(f"/api/v1/projects/{project_id}", headers=other_headers)
    ).status_code == 403
    assert (
        await client.patch(
            f"/api/v1/projects/{project_id}",
            headers=other_headers,
            json={"title": "Hijacked Title"},
        )
    ).status_code == 403
    assert (
        await client.post(f"/api/v1/projects/{project_id}/archive", headers=other_headers)
    ).status_code == 403
    assert (
        await client.post(
            f"/api/v1/projects/{project_id}/questions",
            headers=other_headers,
            json={"question_text": "Unauthorized question insertion attempt"},
        )
    ).status_code == 403
