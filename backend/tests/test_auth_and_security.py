"""Pytest security suite: Supabase Auth, invalid tokens, cross-user isolation, rate limit, and pgvector."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import jwt
from app.core.config import Settings
from httpx import AsyncClient
from tests.conftest import FakeAsyncSession


def _mint_hs256_jwt(
    settings: Settings,
    *,
    user_id: UUID,
    email: str,
    expires_delta: timedelta = timedelta(minutes=30),
    secret_override: str | None = None,
) -> str:
    now = datetime.now(tz=UTC)
    payload = {
        "sub": str(user_id),
        "email": email,
        "role": "authenticated",
        "aud": settings.supabase_jwt_audience,
        "iss": settings.resolved_issuer,
        "iat": int(now.timestamp()),
        "exp": int((now + expires_delta).timestamp()),
    }
    secret = secret_override or settings.supabase_jwt_secret.get_secret_value()  # type: ignore[union-attr]
    return jwt.encode(payload, secret, algorithm="HS256")


async def test_register_login_session_and_logout_flow(
    client: AsyncClient, test_settings: Settings
) -> None:
    reg = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "alice@labgenius.org",
            "password": "Password1234",
            "full_name": "Alice Chemist",
        },
    )
    assert reg.status_code == 201
    user_id = UUID(reg.json()["data"]["user"]["id"])
    assert reg.json()["data"]["user"]["email"] == "alice@labgenius.org"

    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "alice@labgenius.org", "password": "Password1234"},
    )
    assert login.status_code == 200
    assert login.json()["data"]["access_token"] is not None

    valid_jwt = _mint_hs256_jwt(test_settings, user_id=user_id, email="alice@labgenius.org")
    session_resp = await client.get(
        "/api/v1/auth/session",
        headers={"Authorization": f"Bearer {valid_jwt}"},
    )
    assert session_resp.status_code == 200
    assert session_resp.json()["data"]["valid"] is True
    assert session_resp.json()["data"]["user"]["id"] == str(user_id)

    logout_resp = await client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": f"Bearer {valid_jwt}"},
    )
    assert logout_resp.status_code == 200
    assert logout_resp.json()["data"]["logged_out"] is True


async def test_invalid_expired_and_alg_none_tokens_rejected(
    client: AsyncClient, test_settings: Settings
) -> None:
    # Missing Authorization header
    no_auth = await client.get("/api/v1/projects")
    assert no_auth.status_code == 401
    assert no_auth.json()["error"]["code"] == "AUTHENTICATION_REQUIRED"

    # Malformed token
    malformed = await client.get(
        "/api/v1/auth/session",
        headers={"Authorization": "Bearer not-a-jwt"},
    )
    assert malformed.status_code == 401
    assert malformed.json()["error"]["code"] == "INVALID_TOKEN"

    # Wrong signature
    bad_sig = _mint_hs256_jwt(
        test_settings,
        user_id=uuid4(),
        email="mallory@labgenius.org",
        secret_override="wrong-signing-key-32-bytes-minimum!!",
    )
    bad_sig_resp = await client.get(
        "/api/v1/auth/session",
        headers={"Authorization": f"Bearer {bad_sig}"},
    )
    assert bad_sig_resp.status_code == 401
    assert bad_sig_resp.json()["error"]["code"] == "INVALID_TOKEN"

    # Expired token
    expired = _mint_hs256_jwt(
        test_settings,
        user_id=uuid4(),
        email="alice@labgenius.org",
        expires_delta=timedelta(minutes=-5),
    )
    expired_resp = await client.get(
        "/api/v1/auth/session",
        headers={"Authorization": f"Bearer {expired}"},
    )
    assert expired_resp.status_code == 401
    assert expired_resp.json()["error"]["code"] == "TOKEN_EXPIRED"

    # Unsigned alg=none attack
    none_token = jwt.encode(
        {"sub": str(uuid4()), "aud": "authenticated"},
        "",
        algorithm="none",
    )
    none_resp = await client.get(
        "/api/v1/projects",
        headers={"Authorization": f"Bearer {none_token}"},
    )
    assert none_resp.status_code == 401
    assert none_resp.json()["error"]["code"] == "UNSUPPORTED_TOKEN_ALG"


async def test_cross_user_project_isolation_and_ownership_enforcement(
    client: AsyncClient, test_settings: Settings
) -> None:
    alice_id = uuid4()
    bob_id = uuid4()
    alice_headers = {
        "Authorization": f"Bearer {_mint_hs256_jwt(test_settings, user_id=alice_id, email='alice@lab.org')}"
    }
    bob_headers = {
        "Authorization": f"Bearer {_mint_hs256_jwt(test_settings, user_id=bob_id, email='bob@lab.org')}"
    }

    # Alice creates a private project and a public project
    priv_resp = await client.post(
        "/api/v1/projects",
        headers=alice_headers,
        json={
            "title": "Confidential Ligand Screen",
            "slug": "alice-private-screen",
            "visibility": "private",
            "data_classification": "confidential",
        },
    )
    assert priv_resp.status_code == 201
    private_id = priv_resp.json()["data"]["id"]

    pub_resp = await client.post(
        "/api/v1/projects",
        headers=alice_headers,
        json={
            "title": "Open Buchwald Benchmark",
            "slug": "alice-public-benchmark",
            "visibility": "public",
            "data_classification": "public",
        },
    )
    assert pub_resp.status_code == 201
    public_id = pub_resp.json()["data"]["id"]

    # Bob's project list excludes Alice's private project
    bob_list = await client.get("/api/v1/projects", headers=bob_headers)
    assert bob_list.status_code == 200
    bob_ids = {item["id"] for item in bob_list.json()["data"]}
    assert private_id not in bob_ids
    assert public_id in bob_ids

    # Bob gets 403 PROJECT_ACCESS_DENIED reading Alice's private project
    bob_read_priv = await client.get(f"/api/v1/projects/{private_id}", headers=bob_headers)
    assert bob_read_priv.status_code == 403
    assert bob_read_priv.json()["error"]["code"] == "PROJECT_ACCESS_DENIED"

    # Bob gets 403 PROJECT_OWNERSHIP_REQUIRED attempting to modify or delete Alice's public project
    bob_patch_pub = await client.patch(
        f"/api/v1/projects/{public_id}",
        headers=bob_headers,
        json={"title": "Hijacked Project"},
    )
    assert bob_patch_pub.status_code == 403
    assert bob_patch_pub.json()["error"]["code"] == "PROJECT_OWNERSHIP_REQUIRED"

    bob_del_pub = await client.delete(f"/api/v1/projects/{public_id}", headers=bob_headers)
    assert bob_del_pub.status_code == 403
    assert bob_del_pub.json()["error"]["code"] == "PROJECT_OWNERSHIP_REQUIRED"

    # Owner Alice can update and delete
    alice_patch = await client.patch(
        f"/api/v1/projects/{private_id}",
        headers=alice_headers,
        json={"status": "archived"},
    )
    assert alice_patch.status_code == 200
    assert alice_patch.json()["data"]["status"] == "archived"


async def test_auth_rate_limiting_blocks_burst_requests(client: AsyncClient) -> None:
    for _ in range(5):
        resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "nobody@lab.org", "password": "wrongpassword"},
        )
        assert resp.status_code == 401

    limited = await client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@lab.org", "password": "wrongpassword"},
    )
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "RATE_LIMITED"


async def test_pgvector_extension_check_in_readiness_endpoint(
    client: AsyncClient, fake_session: FakeAsyncSession
) -> None:
    ok_resp = await client.get("/api/v1/health/ready")
    assert ok_resp.status_code == 200
    assert ok_resp.json()["data"]["pgvector"] == "ok"

    fake_session.fail_vector = True
    missing_resp = await client.get("/api/v1/health/ready")
    assert missing_resp.status_code == 503
    assert missing_resp.json()["error"]["code"] == "PGVECTOR_UNAVAILABLE"
