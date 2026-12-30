"""Pydantic v2 contracts for Module 05 scientific literature discovery and project collections."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.core.literature_utils import normalize_doi

ProviderName = Literal["openalex", "crossref"]


class AuthorInfo(BaseModel):
    name: str
    orcid: str | None = None
    affiliation: str | None = None


class ProviderStatusInfo(BaseModel):
    status: Literal["ok", "rate_limited", "error"]
    returned_count: int = 0
    total_available: int = 0
    error_code: str | None = None
    message: str | None = None
    retry_after_s: int | None = None


class LiteratureSearchRequest(BaseModel):
    query: str | None = Field(default=None, max_length=300)
    topic: str | None = Field(default=None, max_length=200)
    compound: str | None = Field(default=None, max_length=200)
    reaction_family: str | None = Field(default=None, max_length=200)
    catalyst: str | None = Field(default=None, max_length=200)
    solvent: str | None = Field(default=None, max_length=200)
    title: str | None = Field(default=None, max_length=400)
    doi: str | None = Field(default=None, max_length=256)
    author: str | None = Field(default=None, max_length=200)
    year_from: int | None = Field(default=None, ge=1800, le=2100)
    year_to: int | None = Field(default=None, ge=1800, le=2100)
    open_access_only: bool = False
    providers: list[ProviderName] = Field(default_factory=lambda: ["openalex", "crossref"])
    page: int = Field(default=1, ge=1, le=200)
    per_page: int = Field(default=20, ge=1, le=50)
    project_id: UUID | None = None

    @model_validator(mode="after")
    def validate_search_facets(self) -> LiteratureSearchRequest:
        if self.doi and self.doi.strip():
            normalized = normalize_doi(self.doi)
            if normalized is None:
                raise ValueError(
                    "Invalid DOI format. Expected canonical or URL form such as '10.1021/...'."
                )
            self.doi = normalized

        has_any = any(
            isinstance(val, str) and val.strip()
            for val in (
                self.query,
                self.topic,
                self.compound,
                self.reaction_family,
                self.catalyst,
                self.solvent,
                self.title,
                self.doi,
                self.author,
            )
        )
        if not has_any:
            raise ValueError(
                "Provide at least one search parameter (query, topic, compound, reaction_family, catalyst, solvent, title, doi, or author)."
            )
        if self.year_from is not None and self.year_to is not None and self.year_from > self.year_to:
            raise ValueError("year_from must be less than or equal to year_to.")
        if not self.providers:
            raise ValueError("At least one literature provider must be specified.")
        return self


class DiscoveredPaperItem(BaseModel):
    dedup_key: str
    title: str
    authors: list[AuthorInfo] = Field(default_factory=list)
    abstract: str | None = None
    venue: str | None = None
    doi: str | None = None
    doi_url: str | None = None
    publication_date: str | None = None
    publication_year: int | None = None
    source_provider: str
    sources: list[str] = Field(default_factory=list)
    external_ids: dict[str, Any] = Field(default_factory=dict)
    is_open_access: bool = False
    oa_status: str | None = None
    oa_url: str | None = None
    source_url: str | None = None
    license_note: str | None = None
    license_url: str | None = None
    pdf_reusable_confirmed: bool = False
    citation_count: int | None = None
    duplicate_sources_count: int = 1
    is_duplicate_merged: bool = False
    saved_paper_id: UUID | None = None
    already_in_project: bool = False


class LiteratureSearchResponse(BaseModel):
    items: list[DiscoveredPaperItem]
    page: int
    per_page: int
    total_estimated: int
    has_next_page: bool
    duplicates_merged: int
    cache_hit: bool
    providers: dict[str, ProviderStatusInfo]


class ProjectPaperSaveRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=500)
    authors: list[AuthorInfo | str] = Field(default_factory=list)
    abstract: str | None = Field(default=None, max_length=20000)
    venue: str | None = Field(default=None, max_length=300)
    doi: str | None = Field(default=None, max_length=256)
    publication_date: str | None = Field(default=None, max_length=32)
    publication_year: int | None = Field(default=None, ge=1800, le=2100)
    source_provider: str = Field(..., min_length=2, max_length=64)
    external_ids: dict[str, Any] = Field(default_factory=dict)
    is_open_access: bool = False
    oa_status: str | None = Field(default=None, max_length=32)
    oa_url: str | None = Field(default=None, max_length=2000)
    source_url: str | None = Field(default=None, max_length=2000)
    license_note: str | None = Field(default=None, max_length=200)
    license_url: str | None = Field(default=None, max_length=2000)
    relevance_note: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="after")
    def normalize_fields(self) -> ProjectPaperSaveRequest:
        self.title = " ".join(self.title.split())
        if self.doi:
            normalized = normalize_doi(self.doi)
            if normalized is None:
                raise ValueError("Invalid DOI format.")
            self.doi = normalized
        return self


class ProjectPaperRecordResponse(BaseModel):
    link_id: UUID
    project_id: UUID
    paper_id: UUID
    title: str
    authors: list[AuthorInfo] = Field(default_factory=list)
    abstract: str | None = None
    venue: str | None = None
    doi: str | None = None
    doi_url: str | None = None
    publication_date: str | None = None
    publication_year: int | None = None
    source_provider: str
    external_ids: dict[str, Any] = Field(default_factory=dict)
    is_open_access: bool = False
    oa_status: str | None = None
    oa_url: str | None = None
    source_url: str | None = None
    license_note: str | None = None
    license_url: str | None = None
    pdf_reusable_confirmed: bool = False
    relevance_note: str | None = None
    ingest_status: str
    already_in_project: bool = False
    duplicate_paper_reused: bool = False
    added_at: datetime
