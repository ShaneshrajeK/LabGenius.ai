"""Contract tests for configuration, health endpoints, OpenAPI docs, CORS, and validation."""

from __future__ import annotations

import pytest
from app.core.config import Settings
from app.db.session import build_async_engine_kwargs
from httpx import AsyncClient
from pydantic import ValidationError
from tests.conftest import FakeAsyncSession


def test_async_engine_disables_prepared_statements(test_settings: Settings) -> None:
    kwargs = build_async_engine_kwargs(test_settings)
    assert kwargs["connect_args"]["prepare_threshold"] is None
    assert kwargs["pool_pre_ping"] is True


def test_wildcard_cors_rejected() -> None:
    with pytest.raises(ValidationError, match="Wildcard CORS"):
        Settings(
            database_url="postgresql+psycopg://u:p@localhost:6543/postgres",
            direct_migration_database_url="postgresql+psycopg://u:p@localhost:5432/postgres",
            supabase_url="https://example.supabase.co",
            cors_allowed_origins="*",
        )


def test_production_rejects_http_and_localhost_cors() -> None:
    with pytest.raises(ValidationError, match="https://"):
        Settings(
            app_env="production",
            database_url="postgresql+psycopg://u:p@localhost:6543/postgres",
            direct_migration_database_url="postgresql+psycopg://u:p@localhost:5432/postgres",
            supabase_url="https://example.supabase.co",
            cors_allowed_origins="http://app.labgenius.org",
        )


async def test_health_endpoints_return_expected_envelopes(client: AsyncClient) -> None:
    health_resp = await client.get("/api/v1/health")
    assert health_resp.status_code == 200
    assert health_resp.json()["data"]["status"] == "ok"
    assert health_resp.json()["data"]["db"] == "ok"
    assert health_resp.headers["x-content-type-options"] == "nosniff"
    assert "x-request-id" in health_resp.headers

    live_resp = await client.get("/api/v1/health/live")
    assert live_resp.status_code == 200
    assert live_resp.json()["data"]["status"] == "alive"

    ready_resp = await client.get("/api/v1/health/ready")
    assert ready_resp.status_code == 200
    assert ready_resp.json()["data"]["status"] == "ready"


async def test_readiness_returns_503_when_db_unavailable(
    client: AsyncClient, fake_session: FakeAsyncSession
) -> None:
    fake_session.fail_ping = True
    response = await client.get("/api/v1/health/ready")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "DB_UNAVAILABLE"


async def test_openapi_docs_and_cors_headers_work(client: AsyncClient) -> None:
    docs_resp = await client.get("/api/v1/docs")
    assert docs_resp.status_code == 200

    schema_resp = await client.get("/api/v1/openapi.json")
    assert schema_resp.status_code == 200
    assert schema_resp.json()["info"]["title"] == "LABGENIUS API"

    preflight = await client.options(
        "/api/v1/health",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == "http://localhost:3000"
