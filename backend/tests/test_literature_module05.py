"""Contract & integration tests for Module 05 literature adapters, search API, and project collections."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import jwt
import pytest
from app.api.v1.literature import _literature_service_dep
from app.core.config import Settings
from app.core.literature_cache import LiteratureTTLCache
from app.services.literature.aggregator import LiteratureDiscoveryService
from app.services.literature.crossref import CrossrefAdapter
from app.services.literature.openalex import OpenAlexAdapter
from fastapi import FastAPI
from httpx import AsyncClient

from tests.fixtures.literature_fixtures import (
    CROSSREF_SEARCH_FIXTURE,
    OPENALEX_SEARCH_FIXTURE,
)


def _mint_jwt(settings: Settings, *, user_id: UUID, email: str) -> str:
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


def _build_service_with_transports(
    *,
    openalex_handler: httpx.MockTransport,
    crossref_handler: httpx.MockTransport,
    cache_ttl: int = 300,
) -> LiteratureDiscoveryService:
    return LiteratureDiscoveryService(
        adapters={
            "openalex": OpenAlexAdapter(
                contact_email="ci@labgenius.org",
                max_retries=0,
                transport=openalex_handler,
            ),
            "crossref": CrossrefAdapter(
                contact_email="ci@labgenius.org",
                max_retries=0,
                transport=crossref_handler,
            ),
        },
        cache=LiteratureTTLCache(ttl_seconds=cache_ttl, max_entries=64),
    )


@pytest.mark.asyncio
async def test_literature_search_deduplicates_caches_paginates_and_saves_to_project(
    app_instance: FastAPI,
    client: AsyncClient,
    test_settings: Settings,
) -> None:
    call_counts = {"openalex": 0, "crossref": 0}

    def oa_transport(request: httpx.Request) -> httpx.Response:
        call_counts["openalex"] += 1
        return httpx.Response(200, json=OPENALEX_SEARCH_FIXTURE)

    def cr_transport(request: httpx.Request) -> httpx.Response:
        call_counts["crossref"] += 1
        return httpx.Response(200, json=CROSSREF_SEARCH_FIXTURE)

    service = _build_service_with_transports(
        openalex_handler=httpx.MockTransport(oa_transport),
        crossref_handler=httpx.MockTransport(cr_transport),
    )
    app_instance.dependency_overrides[_literature_service_dep] = lambda: service

    owner_id = uuid4()
    other_id = uuid4()
    owner_headers = {
        "Authorization": f"Bearer {_mint_jwt(test_settings, user_id=owner_id, email='lit@lab.org')}"
    }
    other_headers = {
        "Authorization": f"Bearer {_mint_jwt(test_settings, user_id=other_id, email='other@lab.org')}"
    }

    proj_resp = await client.post(
        "/api/v1/projects",
        headers=owner_headers,
        json={"title": "Micellar Coupling Review", "slug": "micellar-coupling-review"},
    )
    assert proj_resp.status_code == 201
    project_id = proj_resp.json()["data"]["id"]

    # 1. Search across topic + catalyst + solvent + pagination
    search_payload = {
        "topic": "cross-coupling",
        "catalyst": "Pd(OAc)2",
        "solvent": "THF",
        "page": 1,
        "per_page": 10,
        "project_id": project_id,
    }
    resp1 = await client.post("/api/v1/literature/search", headers=owner_headers, json=search_payload)
    assert resp1.status_code == 200
    body1 = resp1.json()["data"]
    assert body1["duplicates_merged"] == 1
    assert len(body1["items"]) == 3
    assert body1["has_next_page"] is True
    assert body1["cache_hit"] is False
    assert call_counts == {"openalex": 1, "crossref": 1}

    # 2. Repeat identical search -> served from TTL cache without hitting adapters again
    resp2 = await client.post("/api/v1/literature/search", headers=owner_headers, json=search_payload)
    assert resp2.status_code == 200
    assert resp2.json()["data"]["cache_hit"] is True
    assert call_counts == {"openalex": 1, "crossref": 1}

    # 3. Save merged paper twice -> deduplicates in DB and marks already_in_project
    merged_paper = next(
        item for item in body1["items"] if item["doi"] == "10.1021/jacs.0c12345"
    )
    save1 = await client.post(
        f"/api/v1/projects/{project_id}/papers",
        headers=owner_headers,
        json={**merged_paper, "relevance_note": "Primary aqueous benchmark"},
    )
    assert save1.status_code == 201
    saved_data1 = save1.json()["data"]
    assert saved_data1["doi"] == "10.1021/jacs.0c12345"
    assert saved_data1["already_in_project"] is False
    assert saved_data1["pdf_reusable_confirmed"] is False

    save2 = await client.post(
        f"/api/v1/projects/{project_id}/papers",
        headers=owner_headers,
        json={**merged_paper, "relevance_note": "Updated note"},
    )
    assert save2.status_code == 201
    assert save2.json()["data"]["already_in_project"] is True
    assert save2.json()["data"]["duplicate_paper_reused"] is True

    # 4. List & ownership checks
    list_resp = await client.get(f"/api/v1/projects/{project_id}/papers", headers=owner_headers)
    assert list_resp.status_code == 200
    assert len(list_resp.json()["data"]) == 1

    assert (
        await client.get(f"/api/v1/projects/{project_id}/papers", headers=other_headers)
    ).status_code == 403

    # 5. Remove from project collection
    del_resp = await client.delete(
        f"/api/v1/projects/{project_id}/papers/{saved_data1['paper_id']}",
        headers=owner_headers,
    )
    assert del_resp.status_code == 200


@pytest.mark.asyncio
async def test_literature_handles_partial_and_total_provider_rate_limits_and_failures(
    app_instance: FastAPI,
    client: AsyncClient,
    test_settings: Settings,
) -> None:
    headers = {
        "Authorization": f"Bearer {_mint_jwt(test_settings, user_id=uuid4(), email='res@lab.org')}"
    }

    # Partial failure: Crossref returns HTTP 429 Retry-After: 45, OpenAlex succeeds
    partial_service = _build_service_with_transports(
        openalex_handler=httpx.MockTransport(
            lambda _req: httpx.Response(200, json=OPENALEX_SEARCH_FIXTURE)
        ),
        crossref_handler=httpx.MockTransport(
            lambda _req: httpx.Response(429, headers={"Retry-After": "45"})
        ),
    )
    app_instance.dependency_overrides[_literature_service_dep] = lambda: partial_service

    partial_resp = await client.post(
        "/api/v1/literature/search",
        headers=headers,
        json={"topic": "catalysis", "page": 1, "per_page": 10},
    )
    assert partial_resp.status_code == 200
    partial_data = partial_resp.json()["data"]
    assert len(partial_data["items"]) == 2
    assert partial_data["providers"]["openalex"]["status"] == "ok"
    assert partial_data["providers"]["crossref"]["status"] == "rate_limited"
    assert partial_data["providers"]["crossref"]["retry_after_s"] == 45

    # Total rate limit: both return 429 -> 429 LITERATURE_RATE_LIMITED
    total_rl_service = _build_service_with_transports(
        openalex_handler=httpx.MockTransport(
            lambda _req: httpx.Response(429, headers={"Retry-After": "20"})
        ),
        crossref_handler=httpx.MockTransport(
            lambda _req: httpx.Response(429, headers={"Retry-After": "60"})
        ),
    )
    app_instance.dependency_overrides[_literature_service_dep] = lambda: total_rl_service

    rl_resp = await client.post(
        "/api/v1/literature/search",
        headers=headers,
        json={"doi": "10.1021/jacs.0c12345"},
    )
    assert rl_resp.status_code == 429
    assert rl_resp.json()["error"]["code"] == "LITERATURE_RATE_LIMITED"
    assert rl_resp.json()["error"]["details"]["retry_after_s"] == 60

    # Total upstream outage -> 502 LITERATURE_PROVIDER_ERROR
    outage_service = _build_service_with_transports(
        openalex_handler=httpx.MockTransport(lambda _req: httpx.Response(503)),
        crossref_handler=httpx.MockTransport(lambda _req: httpx.Response(500)),
    )
    app_instance.dependency_overrides[_literature_service_dep] = lambda: outage_service

    outage_resp = await client.get(
        "/api/v1/literature/search?author=Rostova",
        headers=headers,
    )
    assert outage_resp.status_code == 502
    assert outage_resp.json()["error"]["code"] == "LITERATURE_PROVIDER_ERROR"
