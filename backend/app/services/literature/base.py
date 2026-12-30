"""Shared literature query contracts, provider status types, and adapter exceptions."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol


class LiteratureProviderError(Exception):
    """Base error raised by an upstream scientific literature API adapter."""

    def __init__(
        self,
        *,
        provider: str,
        code: str,
        message: str,
        status_code: int = 502,
        retry_after_s: int | None = None,
    ) -> None:
        super().__init__(message)
        self.provider = provider
        self.code = code
        self.message = message
        self.status_code = status_code
        self.retry_after_s = retry_after_s


class ProviderRateLimitError(LiteratureProviderError):
    """Raised when an upstream provider enforces HTTP 429 rate limiting."""

    def __init__(self, *, provider: str, message: str, retry_after_s: int | None = None) -> None:
        super().__init__(
            provider=provider,
            code="PROVIDER_RATE_LIMITED",
            message=message,
            status_code=429,
            retry_after_s=retry_after_s,
        )


@dataclass(frozen=True, slots=True)
class LiteratureSearchQuery:
    """Structured multi-facet literature query mapped to OpenAlex and Crossref."""

    query: str | None = None
    topic: str | None = None
    compound: str | None = None
    reaction_family: str | None = None
    catalyst: str | None = None
    solvent: str | None = None
    title: str | None = None
    doi: str | None = None
    author: str | None = None
    year_from: int | None = None
    year_to: int | None = None
    open_access_only: bool = False
    providers: tuple[str, ...] = ("openalex", "crossref")
    page: int = 1
    per_page: int = 20

    def combined_keyword_terms(self) -> str:
        parts = [
            p.strip()
            for p in (
                self.query,
                self.topic,
                self.compound,
                self.reaction_family,
                self.catalyst,
                self.solvent,
            )
            if p and p.strip()
        ]
        return " ".join(parts)


@dataclass(slots=True)
class ProviderSearchResult:
    """Normalized single-provider page outcome preserving raw counts and attribution."""

    provider: str
    records: list[dict[str, Any]] = field(default_factory=list)
    total_count: int = 0
    page: int = 1
    per_page: int = 20


class LiteratureProviderAdapter(Protocol):
    """Protocol implemented by OpenAlex, Crossref, and deterministic test adapters."""

    provider_name: str

    async def search(self, query: LiteratureSearchQuery) -> ProviderSearchResult: ...
