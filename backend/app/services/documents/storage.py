"""Supabase Storage adapter for private researcher PDF uploads (least-privilege user JWT)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

import httpx

from app.core.config import Settings, get_settings


class StorageError(RuntimeError):
    """Raised when private object storage upload or download fails."""

    def __init__(self, *, code: str, message: str, retryable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable


@dataclass(frozen=True, slots=True)
class StoredObjectInfo:
    bucket: str
    object_path: str
    size_bytes: int


class DocumentStorageProtocol(Protocol):
    async def upload_pdf(
        self,
        *,
        owner_id: UUID,
        project_id: UUID,
        sha256: str,
        filename: str,
        payload: bytes,
        access_token: str,
    ) -> StoredObjectInfo: ...

    async def download_pdf(
        self,
        *,
        object_path: str,
        access_token: str,
    ) -> bytes: ...


def build_private_storage_path(
    *, owner_id: UUID, project_id: UUID, sha256: str, filename: str
) -> str:
    """Construct an RLS-compatible object path scoped under owner_id/project_id."""
    return f"{owner_id}/{project_id}/{sha256}_{filename}"


class SupabaseStorageAdapter:
    """HTTP adapter against Supabase Storage REST API using authenticated user Bearer tokens."""

    def __init__(
        self,
        *,
        supabase_url: str,
        anon_key: str,
        bucket: str = "labgenius-papers",
        timeout_s: float = 20.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._base_url = supabase_url.rstrip("/")
        self._anon_key = anon_key
        self._bucket = bucket
        self._timeout_s = timeout_s
        self._client = client

    def _headers(self, *, access_token: str, content_type: str | None = None) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {access_token}",
            "apikey": self._anon_key,
        }
        if content_type:
            headers["Content-Type"] = content_type
        return headers

    async def upload_pdf(
        self,
        *,
        owner_id: UUID,
        project_id: UUID,
        sha256: str,
        filename: str,
        payload: bytes,
        access_token: str,
    ) -> StoredObjectInfo:
        object_path = build_private_storage_path(
            owner_id=owner_id,
            project_id=project_id,
            sha256=sha256,
            filename=filename,
        )
        if not access_token:
            raise StorageError(
                code="STORAGE_AUTH_REQUIRED",
                message="User authentication token is required to store files in Supabase Storage.",
                retryable=False,
            )

        url = f"{self._base_url}/storage/v1/object/{self._bucket}/{object_path}"
        headers = self._headers(access_token=access_token, content_type="application/pdf")
        headers["x-upsert"] = "true"

        try:
            if self._client is not None:
                resp = await self._client.post(url, content=payload, headers=headers)
            else:
                async with httpx.AsyncClient(timeout=self._timeout_s) as client:
                    resp = await client.post(url, content=payload, headers=headers)
        except httpx.TimeoutException as exc:
            raise StorageError(
                code="STORAGE_TIMEOUT",
                message="Timed out uploading PDF to Supabase Storage.",
                retryable=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise StorageError(
                code="STORAGE_NETWORK_ERROR",
                message=f"Network error contacting Supabase Storage: {exc}",
                retryable=True,
            ) from exc

        if resp.status_code in (429, 500, 502, 503, 504):
            raise StorageError(
                code="STORAGE_TRANSIENT_ERROR",
                message=f"Supabase Storage returned transient HTTP {resp.status_code}.",
                retryable=True,
            )
        if resp.status_code not in (200, 201):
            raise StorageError(
                code="STORAGE_UPLOAD_FAILED",
                message=f"Supabase Storage rejected upload (HTTP {resp.status_code}).",
                retryable=False,
            )

        return StoredObjectInfo(
            bucket=self._bucket,
            object_path=f"{self._bucket}/{object_path}",
            size_bytes=len(payload),
        )

    async def download_pdf(
        self,
        *,
        object_path: str,
        access_token: str,
    ) -> bytes:
        if not access_token:
            raise StorageError(
                code="STORAGE_AUTH_REQUIRED",
                message="User authentication token is required to retrieve stored PDFs.",
                retryable=False,
            )

        rel_path = object_path.removeprefix(f"{self._bucket}/")
        url = f"{self._base_url}/storage/v1/object/authenticated/{self._bucket}/{rel_path}"
        headers = self._headers(access_token=access_token)

        try:
            if self._client is not None:
                resp = await self._client.get(url, headers=headers)
            else:
                async with httpx.AsyncClient(timeout=self._timeout_s) as client:
                    resp = await client.get(url, headers=headers)
        except httpx.TimeoutException as exc:
            raise StorageError(
                code="STORAGE_TIMEOUT",
                message="Timed out downloading PDF from Supabase Storage.",
                retryable=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise StorageError(
                code="STORAGE_NETWORK_ERROR",
                message=f"Network error contacting Supabase Storage: {exc}",
                retryable=True,
            ) from exc

        if resp.status_code in (429, 500, 502, 503, 504):
            raise StorageError(
                code="STORAGE_TRANSIENT_ERROR",
                message=f"Supabase Storage returned transient HTTP {resp.status_code}.",
                retryable=True,
            )
        if resp.status_code != 200:
            raise StorageError(
                code="STORAGE_DOWNLOAD_FAILED",
                message=f"Could not download PDF from Supabase Storage (HTTP {resp.status_code}).",
                retryable=False,
            )

        return resp.content


def get_storage_adapter(settings: Settings | None = None) -> DocumentStorageProtocol:
    resolved = settings or get_settings()
    return SupabaseStorageAdapter(
        supabase_url=resolved.supabase_url,
        anon_key=resolved.supabase_anon_key.get_secret_value(),
        bucket=resolved.supabase_storage_bucket,
        timeout_s=resolved.storage_http_timeout_s,
    )
