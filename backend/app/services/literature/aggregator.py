"""Multi-provider literature search orchestrator with caching, deduplication, and fault tolerance."""

from __future__ import annotations

import asyncio
from dataclasses import asdict
from typing import Any

from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.literature_cache import LiteratureTTLCache
from app.core.literature_utils import deduplicate_publications
from app.services.literature.base import (
    LiteratureProviderAdapter,
    LiteratureProviderError,
    LiteratureSearchQuery,
    ProviderRateLimitError,
    ProviderSearchResult,
)
from app.services.literature.crossref import CrossrefAdapter
from app.services.literature.openalex import OpenAlexAdapter


class LiteratureDiscoveryService:
    """Coordinates OpenAlex + Crossref adapters with caching, deduplication, and partial-failure reporting."""

    def __init__(
        self,
        *,
        adapters: dict[str, LiteratureProviderAdapter],
        cache: LiteratureTTLCache,
    ) -> None:
        self._adapters = adapters
        self._cache = cache

    async def search(self, query: LiteratureSearchQuery) -> dict[str, Any]:
        selected = [p for p in query.providers if p in self._adapters]
        if not selected:
            raise AppError(
                code="INVALID_LITERATURE_PROVIDER",
                message="At least one supported literature provider ('openalex', 'crossref') must be selected.",
                status_code=422,
            )

        cache_payload = asdict(query)
        cache_payload["providers"] = sorted(selected)
        cache_key = self._cache.build_key(cache_payload)
        cached = self._cache.get(cache_key)
        if cached is not None:
            response_copy = dict(cached)
            response_copy["cache_hit"] = True
            return response_copy

        tasks = [self._adapters[name].search(query) for name in selected]
        outcomes = await asyncio.gather(*tasks, return_exceptions=True)

        provider_statuses: dict[str, dict[str, Any]] = {}
        combined_records: list[dict[str, Any]] = []
        provider_totals: list[int] = []
        successful_count = 0
        errors: list[LiteratureProviderError] = []

        for name, outcome in zip(selected, outcomes, strict=True):
            if isinstance(outcome, ProviderSearchResult):
                successful_count += 1
                combined_records.extend(outcome.records)
                provider_totals.append(outcome.total_count)
                provider_statuses[name] = {
                    "status": "ok",
                    "returned_count": len(outcome.records),
                    "total_available": outcome.total_count,
                    "error_code": None,
                    "message": None,
                    "retry_after_s": None,
                }
            elif isinstance(outcome, LiteratureProviderError):
                errors.append(outcome)
                provider_statuses[name] = {
                    "status": "rate_limited"
                    if isinstance(outcome, ProviderRateLimitError)
                    else "error",
                    "returned_count": 0,
                    "total_available": 0,
                    "error_code": outcome.code,
                    "message": outcome.message,
                    "retry_after_s": outcome.retry_after_s,
                }
            else:
                err = LiteratureProviderError(
                    provider=name,
                    code="PROVIDER_FAILURE",
                    message=f"Unexpected {name} adapter failure: {type(outcome).__name__}.",
                    status_code=502,
                )
                errors.append(err)
                provider_statuses[name] = {
                    "status": "error",
                    "returned_count": 0,
                    "total_available": 0,
                    "error_code": err.code,
                    "message": err.message,
                    "retry_after_s": None,
                }

        if successful_count == 0 and errors:
            all_rate_limited = all(isinstance(e, ProviderRateLimitError) for e in errors)
            retry_after = max((e.retry_after_s or 0) for e in errors) or None
            raise AppError(
                code="LITERATURE_RATE_LIMITED" if all_rate_limited else "LITERATURE_PROVIDER_ERROR",
                message="; ".join(f"{e.provider}: {e.message}" for e in errors),
                status_code=429 if all_rate_limited else 502,
                details={
                    "providers": provider_statuses,
                    "retry_after_s": retry_after,
                },
            )

        deduped_items, duplicates_merged = deduplicate_publications(combined_records)
        if query.open_access_only:
            deduped_items = [item for item in deduped_items if item.get("is_open_access")]

        max_provider_total = max(provider_totals) if provider_totals else len(deduped_items)
        has_next_page = (query.page * query.per_page) < max_provider_total

        result_payload: dict[str, Any] = {
            "items": deduped_items,
            "page": query.page,
            "per_page": query.per_page,
            "total_estimated": max_provider_total,
            "has_next_page": has_next_page,
            "duplicates_merged": duplicates_merged,
            "cache_hit": False,
            "providers": provider_statuses,
        }

        # Cache only when all requested providers succeeded cleanly so degraded states recover quickly.
        if successful_count == len(selected):
            self._cache.set(cache_key, result_payload)

        return result_payload


_GLOBAL_CACHE: LiteratureTTLCache | None = None


def get_literature_cache(settings: Settings | None = None) -> LiteratureTTLCache:
    global _GLOBAL_CACHE
    cfg = settings or get_settings()
    if _GLOBAL_CACHE is None:
        _GLOBAL_CACHE = LiteratureTTLCache(
            ttl_seconds=cfg.literature_cache_ttl_s,
            max_entries=cfg.literature_cache_max_entries,
        )
    return _GLOBAL_CACHE


def reset_literature_cache() -> None:
    global _GLOBAL_CACHE
    if _GLOBAL_CACHE is not None:
        _GLOBAL_CACHE.clear()
    _GLOBAL_CACHE = None


def get_literature_service(settings: Settings | None = None) -> LiteratureDiscoveryService:
    cfg = settings or get_settings()
    adapters: dict[str, LiteratureProviderAdapter] = {
        "openalex": OpenAlexAdapter(
            base_url=cfg.openalex_base_url,
            contact_email=cfg.literature_contact_email,
            timeout_s=cfg.literature_http_timeout_s,
        ),
        "crossref": CrossrefAdapter(
            base_url=cfg.crossref_base_url,
            contact_email=cfg.literature_contact_email,
            timeout_s=cfg.literature_http_timeout_s,
        ),
    }
    return LiteratureDiscoveryService(
        adapters=adapters,
        cache=get_literature_cache(cfg),
    )
