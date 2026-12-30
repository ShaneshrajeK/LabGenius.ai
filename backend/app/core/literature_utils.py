"""Framework-agnostic DOI normalization, abstract reconstruction, license evaluation, and deduplication."""

from __future__ import annotations

import hashlib
import html
import re
from collections.abc import Iterable
from typing import Any
from urllib.parse import unquote

_DOI_PREFIX_RE = re.compile(
    r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)",
    re.IGNORECASE,
)
_DOI_CORE_RE = re.compile(r"^10\.\d{4,9}/[-._;()/:a-z0-9\[\]+<>]+$", re.IGNORECASE)
_INLINE_XML_TAG_RE = re.compile(
    r"</?(?:jats:)?(?:italic|bold|sup|sub|sc|monospace|i|b|em|strong|span)[^>]*>",
    re.IGNORECASE,
)
_XML_TAG_RE = re.compile(r"<[^>]+>")
_WHITESPACE_RE = re.compile(r"\s+")
_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")

_REUSABLE_LICENSE_PATTERNS = (
    "creativecommons.org/licenses/by",
    "creativecommons.org/publicdomain/zero",
    "creativecommons.org/licenses/cc0",
    "cc-by",
    "cc by",
    "cc0",
    "mit license",
    "apache-2.0",
)


def normalize_doi(raw_doi: str | None) -> str | None:
    """Canonicalize a DOI string to lowercase '10.xxxx/...' or return None if invalid."""
    if not raw_doi or not isinstance(raw_doi, str):
        return None
    cleaned = unquote(raw_doi).strip()
    cleaned = _DOI_PREFIX_RE.sub("", cleaned).strip()
    cleaned = cleaned.rstrip(".,;")
    if not cleaned:
        return None
    lowered = cleaned.lower()
    if not _DOI_CORE_RE.match(lowered):
        return None
    return lowered


def doi_url(normalized_doi: str | None) -> str | None:
    if not normalized_doi:
        return None
    return f"https://doi.org/{normalized_doi}"


def reconstruct_openalex_abstract(inverted_index: dict[str, list[int]] | None) -> str | None:
    """Reconstruct plain abstract text from an OpenAlex abstract_inverted_index payload."""
    if not inverted_index or not isinstance(inverted_index, dict):
        return None
    positioned: list[tuple[int, str]] = []
    for token, positions in inverted_index.items():
        if not isinstance(token, str) or not isinstance(positions, list):
            continue
        for pos in positions:
            if isinstance(pos, int) and pos >= 0:
                positioned.append((pos, token))
    if not positioned:
        return None
    positioned.sort(key=lambda pair: pair[0])
    text = " ".join(tok for _, tok in positioned)
    cleaned = _WHITESPACE_RE.sub(" ", text).strip()
    return cleaned or None


def clean_crossref_abstract(raw_abstract: str | None) -> str | None:
    """Strip JATS XML markup from Crossref abstracts and normalize whitespace."""
    if not raw_abstract or not isinstance(raw_abstract, str):
        return None
    unescaped = html.unescape(raw_abstract)
    without_inline = _INLINE_XML_TAG_RE.sub("", unescaped)
    stripped = _XML_TAG_RE.sub(" ", without_inline)
    cleaned = _WHITESPACE_RE.sub(" ", stripped).strip()
    return cleaned or None


def format_date_parts(parts: list[int] | None) -> tuple[str | None, int | None]:
    """Convert Crossref date-parts ([YYYY, MM, DD]) to ISO date string and integer year."""
    if not parts or not isinstance(parts, list):
        return None, None
    nums = [p for p in parts if isinstance(p, int)]
    if not nums:
        return None, None
    year = nums[0]
    if year < 1000 or year > 2100:
        return None, None
    if len(nums) >= 3 and 1 <= nums[1] <= 12 and 1 <= nums[2] <= 31:
        return f"{year:04d}-{nums[1]:02d}-{nums[2]:02d}", year
    if len(nums) >= 2 and 1 <= nums[1] <= 12:
        return f"{year:04d}-{nums[1]:02d}", year
    return f"{year:04d}", year


def is_reusable_license(license_url: str | None, license_note: str | None) -> bool:
    """Return True only when explicit permissive reuse licensing (e.g. CC-BY/CC0) is present."""
    combined = " ".join(part.lower() for part in (license_url, license_note) if part)
    if not combined:
        return False
    return any(pattern in combined for pattern in _REUSABLE_LICENSE_PATTERNS)


def normalize_title_key(title: str | None) -> str:
    if not title:
        return ""
    return _NON_ALNUM_RE.sub(" ", title.lower()).strip()


def canonical_dedup_key(record: dict[str, Any]) -> str:
    """Compute canonical deduplication key preferring normalized DOI over title+year."""
    doi = normalize_doi(record.get("doi"))
    if doi:
        return f"doi:{doi}"
    title_key = normalize_title_key(record.get("title"))
    year = record.get("publication_year")
    if year:
        return f"title:{title_key}:y:{year}"
    return f"title:{title_key}"


def compute_metadata_sha256(*, owner_id: str, canonical_key: str) -> str:
    """Deterministic per-owner metadata fingerprint when no PDF file binary has been uploaded."""
    digest_input = f"literature-metadata:{owner_id}:{canonical_key}".encode("utf-8")
    return hashlib.sha256(digest_input).hexdigest()


def _merge_authors(existing: list[dict[str, Any]], incoming: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not existing:
        return list(incoming)
    if not incoming:
        return list(existing)
    # Prefer the author list with more entries or richer ORCID/affiliation metadata.
    existing_richness = sum(
        1 + (1 if a.get("orcid") else 0) + (1 if a.get("affiliation") else 0) for a in existing
    )
    incoming_richness = sum(
        1 + (1 if a.get("orcid") else 0) + (1 if a.get("affiliation") else 0) for a in incoming
    )
    return list(incoming) if incoming_richness > existing_richness else list(existing)


def deduplicate_publications(
    records: Iterable[dict[str, Any]],
) -> tuple[list[dict[str, Any]], int]:
    """Deduplicate publication records across providers while preserving attribution and provenance."""
    merged_by_key: dict[str, dict[str, Any]] = {}
    ordered_keys: list[str] = []
    duplicate_records_merged = 0

    for raw in records:
        rec = dict(raw)
        rec["doi"] = normalize_doi(rec.get("doi"))
        if rec["doi"] and not rec.get("doi_url"):
            rec["doi_url"] = doi_url(rec["doi"])
        dedup_key = canonical_dedup_key(rec)
        rec["dedup_key"] = dedup_key

        source_name = str(rec.get("source_provider") or "").strip()
        sources = list(rec.get("sources") or ([source_name] if source_name else []))

        if dedup_key not in merged_by_key:
            rec["sources"] = list(dict.fromkeys(sources))
            rec["duplicate_sources_count"] = 1
            rec["is_duplicate_merged"] = False
            merged_by_key[dedup_key] = rec
            ordered_keys.append(dedup_key)
            continue

        duplicate_records_merged += 1
        existing = merged_by_key[dedup_key]

        # Merge provider attribution
        merged_sources = list(dict.fromkeys([*existing.get("sources", []), *sources]))
        existing["sources"] = merged_sources
        existing["source_provider"] = "+".join(merged_sources) if merged_sources else existing.get("source_provider")
        existing["duplicate_sources_count"] = int(existing.get("duplicate_sources_count", 1)) + 1
        existing["is_duplicate_merged"] = True

        # Merge external identifiers
        existing_ids = dict(existing.get("external_ids") or {})
        incoming_ids = dict(rec.get("external_ids") or {})
        for k, v in incoming_ids.items():
            if v and not existing_ids.get(k):
                existing_ids[k] = v
        existing["external_ids"] = existing_ids

        # Prefer richer descriptive fields without fabricating
        if not existing.get("abstract") and rec.get("abstract"):
            existing["abstract"] = rec["abstract"]
        if not existing.get("venue") and rec.get("venue"):
            existing["venue"] = rec["venue"]
        if not existing.get("publication_date") and rec.get("publication_date"):
            existing["publication_date"] = rec["publication_date"]
        elif (
            existing.get("publication_date")
            and rec.get("publication_date")
            and len(str(rec["publication_date"])) > len(str(existing["publication_date"]))
        ):
            existing["publication_date"] = rec["publication_date"]
        if not existing.get("publication_year") and rec.get("publication_year"):
            existing["publication_year"] = rec["publication_year"]

        existing["authors"] = _merge_authors(
            existing.get("authors") or [],
            rec.get("authors") or [],
        )

        # Open access and licensing attribution
        if rec.get("is_open_access") and not existing.get("is_open_access"):
            existing["is_open_access"] = True
        if not existing.get("oa_status") and rec.get("oa_status"):
            existing["oa_status"] = rec["oa_status"]
        if not existing.get("oa_url") and rec.get("oa_url"):
            existing["oa_url"] = rec["oa_url"]
        if not existing.get("source_url") and rec.get("source_url"):
            existing["source_url"] = rec["source_url"]
        if not existing.get("license_note") and rec.get("license_note"):
            existing["license_note"] = rec["license_note"]
        if not existing.get("license_url") and rec.get("license_url"):
            existing["license_url"] = rec["license_url"]

        existing["pdf_reusable_confirmed"] = is_reusable_license(
            existing.get("license_url"), existing.get("license_note")
        )

    return [merged_by_key[k] for k in ordered_keys], duplicate_records_merged
