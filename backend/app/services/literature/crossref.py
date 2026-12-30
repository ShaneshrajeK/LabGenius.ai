"""Crossref REST API adapter with polite pool headers, timeouts, and 429 handling."""

from __future__ import annotations

import asyncio
from urllib.parse import quote

import httpx

from app.core.literature_utils import normalize_doi
from app.services.literature.base import (
    LiteratureProviderError,
    LiteratureSearchQuery,
    ProviderRateLimitError,
    ProviderSearchResult,
)
from app.services.literature.parsers import (
    build_crossref_params,
    parse_crossref_response,
)


def _parse_retry_after(header_value: str | None) -> int | None:
    if not header_value:
        return None
    try:
        return max(1, int(float(header_value.strip())))
    except ValueError:
        return None


class CrossrefAdapter:
    """Async HTTP adapter for the Crossref /works REST API."""

    provider_name = "crossref"

    def __init__(
        self,
        *,
        base_url: str = "https://api.crossref.org",
        contact_email: str = "",
        timeout_s: float = 12.0,
        max_retries: int = 1,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._contact_email = contact_email.strip()
        self._timeout_s = timeout_s
        self._max_retries = max_retries
        self._transport = transport

    def _headers(self) -> dict[str, str]:
        ua = "LABGENIUS/1.0 (https://labgenius.local)"
        if self._contact_email:
            ua = f"LABGENIUS/1.0 (mailto:{self._contact_email})"
        return {
            "Accept": "application/json",
            "User-Agent": ua,
        }

    async def search(self, query: LiteratureSearchQuery) -> ProviderSearchResult:
        normalized_doi = normalize_doi(query.doi)
        use_single_doi = normalized_doi is not None
        if use_single_doi and normalized_doi:
            url = f"{self._base_url}/works/{quote(normalized_doi, safe='')}"
            params = {"mailto": self._contact_email} if self._contact_email else {}
        else:
            url = f"{self._base_url}/works"
            params = build_crossref_params(query, contact_email=self._contact_email)

        last_exc: Exception | None = None
        for attempt in range(self._max_retries + 1):
            try:
                async with httpx.AsyncClient(
                    timeout=self._timeout_s,
                    transport=self._transport,
                ) as client:
                    response = await client.get(url, params=params, headers=self._headers())

                if response.status_code == 404 and use_single_doi:
                    return ProviderSearchResult(
                        provider=self.provider_name,
                        records=[],
                        total_count=0,
                        page=1,
                        per_page=query.per_page,
                    )

                if response.status_code == 429:
                    retry_after = _parse_retry_after(response.headers.get("Retry-After"))
                    raise ProviderRateLimitError(
                        provider=self.provider_name,
                        message="Crossref API rate limit exceeded.",
                        retry_after_s=retry_after,
                    )

                if response.status_code >= 500 and attempt < self._max_retries:
                    await asyncio.sleep(0.15 * (attempt + 1))
                    continue

                if response.status_code >= 400:
                    raise LiteratureProviderError(
                        provider=self.provider_name,
                        code="CROSSREF_UPSTREAM_ERROR",
                        message=f"Crossref API returned HTTP {response.status_code}.",
                        status_code=502,
                    )

                payload = response.json()
                return parse_crossref_response(
                    payload,
                    page=1 if use_single_doi else query.page,
                    per_page=query.per_page,
                    open_access_only=query.open_access_only,
                )
            except (ProviderRateLimitError, LiteratureProviderError):
                raise
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                last_exc = exc
                if attempt < self._max_retries:
                    await asyncio.sleep(0.15 * (attempt + 1))
                    continue
                raise LiteratureProviderError(
                    provider=self.provider_name,
                    code="CROSSREF_NETWORK_ERROR",
                    message=f"Crossref request failed: {type(exc).__name__}.",
                    status_code=502,
                ) from exc
            except ValueError as exc:
                raise LiteratureProviderError(
                    provider=self.provider_name,
                    code="CROSSREF_INVALID_JSON",
                    message="Crossref returned invalid JSON.",
                    status_code=502,
                ) from exc

        raise LiteratureProviderError(
            provider=self.provider_name,
            code="CROSSREF_UPSTREAM_ERROR",
            message=f"Crossref request failed: {last_exc}",
            status_code=502,
        )
