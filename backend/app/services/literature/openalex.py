"""OpenAlex REST API adapter with polite pool headers, timeouts, and 429 handling."""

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
    build_openalex_params,
    parse_openalex_response,
    parse_openalex_work,
)


def _parse_retry_after(header_value: str | None) -> int | None:
    if not header_value:
        return None
    try:
        return max(1, int(float(header_value.strip())))
    except ValueError:
        return None


class OpenAlexAdapter:
    """Async HTTP adapter for the OpenAlex /works API."""

    provider_name = "openalex"

    def __init__(
        self,
        *,
        base_url: str = "https://api.openalex.org",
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
        ua = "LABGENIUS/1.0"
        if self._contact_email:
            ua = f"{ua} (mailto:{self._contact_email})"
        return {
            "Accept": "application/json",
            "User-Agent": ua,
        }

    async def search(self, query: LiteratureSearchQuery) -> ProviderSearchResult:
        normalized_doi = normalize_doi(query.doi)
        params = build_openalex_params(query, contact_email=self._contact_email)
        url = f"{self._base_url}/works"

        # If ONLY exact DOI lookup is requested without other filters, direct /works/doi endpoint is exact.
        use_single_doi_endpoint = (
            normalized_doi is not None
            and not query.combined_keyword_terms()
            and not query.title
            and not query.author
            and not query.year_from
            and not query.year_to
            and not query.open_access_only
        )
        if use_single_doi_endpoint and normalized_doi:
            url = f"{self._base_url}/works/{quote(f'https://doi.org/{normalized_doi}', safe='')}"
            params = {"mailto": self._contact_email} if self._contact_email else {}

        last_exc: Exception | None = None
        for attempt in range(self._max_retries + 1):
            try:
                async with httpx.AsyncClient(
                    timeout=self._timeout_s,
                    transport=self._transport,
                ) as client:
                    response = await client.get(url, params=params, headers=self._headers())

                if response.status_code == 404 and use_single_doi_endpoint:
                    return ProviderSearchResult(
                        provider=self.provider_name,
                        records=[],
                        total_count=0,
                        page=query.page,
                        per_page=query.per_page,
                    )

                if response.status_code == 429:
                    retry_after = _parse_retry_after(response.headers.get("Retry-After"))
                    raise ProviderRateLimitError(
                        provider=self.provider_name,
                        message="OpenAlex API rate limit exceeded.",
                        retry_after_s=retry_after,
                    )

                if response.status_code >= 500 and attempt < self._max_retries:
                    await asyncio.sleep(0.15 * (attempt + 1))
                    continue

                if response.status_code >= 400:
                    raise LiteratureProviderError(
                        provider=self.provider_name,
                        code="OPENALEX_UPSTREAM_ERROR",
                        message=f"OpenAlex API returned HTTP {response.status_code}.",
                        status_code=502,
                    )

                payload = response.json()
                if use_single_doi_endpoint:
                    work = parse_openalex_work(payload)
                    return ProviderSearchResult(
                        provider=self.provider_name,
                        records=[work] if work else [],
                        total_count=1 if work else 0,
                        page=1,
                        per_page=query.per_page,
                    )

                return parse_openalex_response(
                    payload, page=query.page, per_page=query.per_page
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
                    code="OPENALEX_NETWORK_ERROR",
                    message=f"OpenAlex request failed: {type(exc).__name__}.",
                    status_code=502,
                ) from exc
            except ValueError as exc:
                raise LiteratureProviderError(
                    provider=self.provider_name,
                    code="OPENALEX_INVALID_JSON",
                    message="OpenAlex returned invalid JSON.",
                    status_code=502,
                ) from exc

        raise LiteratureProviderError(
            provider=self.provider_name,
            code="OPENALEX_UPSTREAM_ERROR",
            message=f"OpenAlex request failed: {last_exc}",
            status_code=502,
        )
