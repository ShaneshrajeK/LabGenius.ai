"""Supabase Auth GoTrue REST client using public anon key (zero service-role secrets)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol
from uuid import UUID

import httpx
from fastapi import Depends, status

from app.core.config import Settings, get_settings
from app.core.errors import AppError


@dataclass(frozen=True, slots=True)
class SupabaseAuthSession:
    """Normalized auth response returned by Supabase GoTrue endpoints."""

    user_id: UUID
    email: str
    full_name: str | None
    access_token: str | None
    refresh_token: str | None
    expires_in: int | None
    token_type: str
    email_confirmation_required: bool


class SupabaseAuthClientProtocol(Protocol):
    """Abstraction allowing deterministic unit testing without live Supabase network calls."""

    async def sign_up(self, *, email: str, password: str, full_name: str | None) -> SupabaseAuthSession: ...

    async def sign_in_with_password(self, *, email: str, password: str) -> SupabaseAuthSession: ...

    async def refresh_session(self, *, refresh_token: str) -> SupabaseAuthSession: ...

    async def sign_out(self, *, access_token: str) -> None: ...


class HttpxSupabaseAuthClient:
    """Calls Supabase Auth (/auth/v1/*) strictly with SUPABASE_ANON_KEY."""

    def __init__(self, settings: Settings) -> None:
        self._base_url = settings.supabase_url.rstrip("/")
        self._anon_key = settings.supabase_anon_key.get_secret_value().strip()
        self._timeout = settings.auth_http_timeout_s

    def _require_anon_key(self) -> str:
        if not self._anon_key or self._anon_key.startswith("<"):
            raise AppError(
                code="AUTH_PROVIDER_NOT_CONFIGURED",
                message="Supabase anon key is not configured on the backend.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        return self._anon_key

    def _headers(self, *, access_token: str | None = None) -> dict[str, str]:
        anon_key = self._require_anon_key()
        headers = {
            "apikey": anon_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        if access_token:
            headers["Authorization"] = f"Bearer {access_token}"
        return headers

    @staticmethod
    def _parse_session(payload: dict[str, Any], *, fallback_email: str) -> SupabaseAuthSession:
        user_obj = payload.get("user") if isinstance(payload.get("user"), dict) else payload
        if not isinstance(user_obj, dict) or not isinstance(user_obj.get("id"), str):
            raise AppError(
                code="AUTH_PROVIDER_INVALID_RESPONSE",
                message="Authentication provider returned an incomplete user payload.",
                status_code=status.HTTP_502_BAD_GATEWAY,
            )
        try:
            user_uuid = UUID(user_obj["id"])
        except ValueError as exc:
            raise AppError(
                code="AUTH_PROVIDER_INVALID_RESPONSE",
                message="Authentication provider returned an invalid user UUID.",
                status_code=status.HTTP_502_BAD_GATEWAY,
            ) from exc

        meta = user_obj.get("user_metadata")
        full_name = meta.get("full_name") if isinstance(meta, dict) and isinstance(meta.get("full_name"), str) else None
        email = user_obj.get("email") if isinstance(user_obj.get("email"), str) else fallback_email

        access_token = payload.get("access_token") if isinstance(payload.get("access_token"), str) else None
        refresh_token = payload.get("refresh_token") if isinstance(payload.get("refresh_token"), str) else None
        expires_in = payload.get("expires_in") if isinstance(payload.get("expires_in"), int) else None
        token_type = payload.get("token_type") if isinstance(payload.get("token_type"), str) else "bearer"

        return SupabaseAuthSession(
            user_id=user_uuid,
            email=email,
            full_name=full_name,
            access_token=access_token,
            refresh_token=refresh_token,
            expires_in=expires_in,
            token_type=token_type,
            email_confirmation_required=access_token is None,
        )

    @staticmethod
    def _raise_upstream_error(resp: httpx.Response, *, default_code: str) -> None:
        detail: dict[str, Any] = {}
        try:
            body = resp.json()
            if isinstance(body, dict):
                detail = body
        except Exception:
            detail = {}

        msg = (
            detail.get("error_description")
            or detail.get("msg")
            or detail.get("message")
            or "Authentication request rejected by provider."
        )
        if resp.status_code in (400, 401, 422):
            raise AppError(
                code=default_code,
                message=str(msg),
                status_code=status.HTTP_401_UNAUTHORIZED if default_code == "INVALID_CREDENTIALS" else status.HTTP_400_BAD_REQUEST,
            )
        if resp.status_code == 429:
            raise AppError(
                code="AUTH_PROVIDER_RATE_LIMITED",
                message="Upstream authentication provider rate limit reached.",
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            )
        raise AppError(
            code="AUTH_PROVIDER_UNAVAILABLE",
            message="Authentication provider returned an unexpected error.",
            status_code=status.HTTP_502_BAD_GATEWAY,
        )

    async def sign_up(self, *, email: str, password: str, full_name: str | None) -> SupabaseAuthSession:
        body: dict[str, Any] = {"email": email, "password": password}
        if full_name:
            body["data"] = {"full_name": full_name}

        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.post(
                f"{self._base_url}/auth/v1/signup",
                headers=self._headers(),
                json=body,
            )
        if resp.status_code >= 400:
            self._raise_upstream_error(resp, default_code="REGISTRATION_FAILED")
        return self._parse_session(resp.json(), fallback_email=email)

    async def sign_in_with_password(self, *, email: str, password: str) -> SupabaseAuthSession:
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.post(
                f"{self._base_url}/auth/v1/token",
                params={"grant_type": "password"},
                headers=self._headers(),
                json={"email": email, "password": password},
            )
        if resp.status_code >= 400:
            self._raise_upstream_error(resp, default_code="INVALID_CREDENTIALS")
        return self._parse_session(resp.json(), fallback_email=email)

    async def refresh_session(self, *, refresh_token: str) -> SupabaseAuthSession:
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.post(
                f"{self._base_url}/auth/v1/token",
                params={"grant_type": "refresh_token"},
                headers=self._headers(),
                json={"refresh_token": refresh_token},
            )
        if resp.status_code >= 400:
            self._raise_upstream_error(resp, default_code="INVALID_REFRESH_TOKEN")
        return self._parse_session(resp.json(), fallback_email="")

    async def sign_out(self, *, access_token: str) -> None:
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            resp = await client.post(
                f"{self._base_url}/auth/v1/logout",
                headers=self._headers(access_token=access_token),
            )
        if resp.status_code >= 400 and resp.status_code != 401:
            self._raise_upstream_error(resp, default_code="LOGOUT_FAILED")


def get_supabase_auth_client(
    settings: Settings = Depends(get_settings),
) -> SupabaseAuthClientProtocol:
    """FastAPI dependency returning Supabase GoTrue REST client."""
    return HttpxSupabaseAuthClient(settings)
