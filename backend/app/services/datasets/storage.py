"""Supabase Storage adapter for private immutable CSV datasets (least-privilege user JWT)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

import httpx

from app.core.config import Settings, get_settings
from app.services.documents.storage import StorageError, build_private_storage_path


@dataclass(frozen=True, slots=True)
class StoredDatasetObject:
    bucket: str
    object_path: str
    size_bytes: int


class DatasetStorageProtocol(Protocol):
    async def upload_csv(
        self,
        *,
        owner_id: UUID,
        project_id: UUID,
        sha256: str,
        filename: str,
        payload: bytes,
        access_token: str,
    ) -> StoredDatasetObject: ...


class SupabaseDatasetStorageAdapter:
    """HTTP adapter storing immutable original CSV uploads in Supabase Storage under user Bearer JWT."""

    def __init__(
        self,
        *,
        supabase_url: str,
        anon_key: str,
        bucket: str = "labgenius-datasets",
        timeout_s: float = 20.0,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._base_url = supabase_url.rstrip("/")
        self._anon_key = anon_key
        self._bucket = bucket
        self._timeout_s = timeout_s
        self._client = client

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
        object_path = build_private_storage_path(
            owner_id=owner_id,
            project_id=project_id,
            sha256=sha256,
            filename=filename,
        )
        if not access_token:
            raise StorageError(
                code="STORAGE_AUTH_REQUIRED",
                message="User authentication token is required to preserve original datasets in Supabase Storage.",
                retryable=False,
            )

        url = f"{self._base_url}/storage/v1/object/{self._bucket}/{object_path}"
        headers = {
            "Authorization": f"Bearer {access_token}",
            "apikey": self._anon_key,
            "Content-Type": "text/csv",
            "x-upsert": "false",
        }

        try:
            if self._client is not None:
                resp = await self._client.post(url, content=payload, headers=headers)
            else:
                async with httpx.AsyncClient(timeout=self._timeout_s) as client:
                    resp = await client.post(url, content=payload, headers=headers)
        except httpx.TimeoutException as exc:
            raise StorageError(
                code="STORAGE_TIMEOUT",
                message="Timed out uploading CSV to Supabase Storage.",
                retryable=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise StorageError(
                code="STORAGE_NETWORK_ERROR",
                message=f"Network error contacting Supabase Storage: {exc}",
                retryable=True,
            ) from exc

        # 409/200/201 all guarantee immutable original exists at content-addressed SHA-256 path
        if resp.status_code not in (200, 201, 409):
            raise StorageError(
                code="STORAGE_UPLOAD_FAILED",
                message=f"Supabase Storage rejected CSV upload (HTTP {resp.status_code}).",
                retryable=resp.status_code in (429, 500, 502, 503, 504),
            )

        return StoredDatasetObject(
            bucket=self._bucket,
            object_path=f"{self._bucket}/{object_path}",
            size_bytes=len(payload),
        )


def get_dataset_storage_adapter(settings: Settings | None = None) -> DatasetStorageProtocol:
    resolved = settings or get_settings()
    return SupabaseDatasetStorageAdapter(
        supabase_url=resolved.supabase_url,
        anon_key=resolved.supabase_anon_key.get_secret_value(),
        bucket=resolved.supabase_datasets_bucket,
        timeout_s=resolved.storage_http_timeout_s,
    )
