"""Pure-Python OpenAlex & Crossref query-parameter builders and JSON response parsers.

Framework-agnostic so unit tests can validate real fixture parsing without external HTTP packages.
"""

from __future__ import annotations

from typing import Any

from app.core.literature_utils import (
    clean_crossref_abstract,
    doi_url,
    format_date_parts,
    is_reusable_license,
    normalize_doi,
    reconstruct_openalex_abstract,
)
from app.services.literature.base import LiteratureSearchQuery, ProviderSearchResult


def build_openalex_params(query: LiteratureSearchQuery, *, contact_email: str = "") -> dict[str, Any]:
    """Translate structured search facets into OpenAlex /works query parameters."""
    filters: list[str] = []
    normalized_doi = normalize_doi(query.doi)
    if normalized_doi:
        filters.append(f"doi:https://doi.org/{normalized_doi}")
    if query.title and query.title.strip():
        filters.append(f"title.search:{query.title.strip()}")
    if query.author and query.author.strip():
        filters.append(f"raw_author_name.search:{query.author.strip()}")
    if query.year_from and query.year_to:
        filters.append(f"publication_year:{query.year_from}-{query.year_to}")
    elif query.year_from:
        filters.append(f"publication_year:>={query.year_from}")
    elif query.year_to:
        filters.append(f"publication_year:<={query.year_to}")
    if query.open_access_only:
        filters.append("is_oa:true")

    params: dict[str, Any] = {
        "page": query.page,
        "per-page": query.per_page,
    }
    combined = query.combined_keyword_terms()
    if combined:
        params["search"] = combined
    if filters:
        params["filter"] = ",".join(filters)
    if contact_email.strip():
        params["mailto"] = contact_email.strip()
    return params


def parse_openalex_work(work: dict[str, Any]) -> dict[str, Any] | None:
    """Normalize a single OpenAlex Work JSON object into LABGENIUS publication metadata."""
    title_raw = work.get("title") or work.get("display_name")
    if not isinstance(title_raw, str) or not title_raw.strip():
        return None
    title = " ".join(title_raw.split())

    raw_doi = work.get("doi")
    ids_obj = work.get("ids") if isinstance(work.get("ids"), dict) else {}
    normalized_doi = normalize_doi(raw_doi or ids_obj.get("doi"))

    authors: list[dict[str, Any]] = []
    for authorship in work.get("authorships") or []:
        if not isinstance(authorship, dict):
            continue
        author_obj = authorship.get("author") if isinstance(authorship.get("author"), dict) else {}
        name = author_obj.get("display_name") or authorship.get("raw_author_name")
        if not isinstance(name, str) or not name.strip():
            continue
        institutions = authorship.get("institutions") or []
        affiliation = None
        if institutions and isinstance(institutions[0], dict):
            aff = institutions[0].get("display_name")
            if isinstance(aff, str) and aff.strip():
                affiliation = aff.strip()
        orcid = author_obj.get("orcid") if isinstance(author_obj.get("orcid"), str) else None
        authors.append(
            {
                "name": name.strip(),
                "orcid": orcid,
                "affiliation": affiliation,
            }
        )

    abstract = reconstruct_openalex_abstract(work.get("abstract_inverted_index"))
    pub_date = (
        str(work["publication_date"]).strip()
        if work.get("publication_date")
        else None
    )
    pub_year = work.get("publication_year") if isinstance(work.get("publication_year"), int) else None
    if pub_year is None and pub_date and len(pub_date) >= 4 and pub_date[:4].isdigit():
        pub_year = int(pub_date[:4])

    primary_loc = (
        work.get("primary_location") if isinstance(work.get("primary_location"), dict) else {}
    )
    source_obj = (
        primary_loc.get("source") if isinstance(primary_loc.get("source"), dict) else {}
    )
    venue = (
        source_obj.get("display_name").strip()
        if isinstance(source_obj.get("display_name"), str) and source_obj.get("display_name").strip()
        else None
    )

    oa_obj = work.get("open_access") if isinstance(work.get("open_access"), dict) else {}
    is_oa = bool(oa_obj.get("is_oa", False))
    oa_status = str(oa_obj.get("oa_status")).strip() if oa_obj.get("oa_status") else None
    oa_url = str(oa_obj.get("oa_url")).strip() if oa_obj.get("oa_url") else None

    license_note = (
        str(primary_loc.get("license")).strip()
        if primary_loc.get("license")
        else None
    )
    license_url = (
        str(primary_loc.get("license_id")).strip()
        if primary_loc.get("license_id")
        else None
    )

    best_oa = work.get("best_oa_location") if isinstance(work.get("best_oa_location"), dict) else {}
    if not license_note and best_oa.get("license"):
        license_note = str(best_oa["license"]).strip()
    if not oa_url and best_oa.get("landing_page_url"):
        oa_url = str(best_oa["landing_page_url"]).strip()

    landing_url = (
        str(primary_loc.get("landing_page_url")).strip()
        if primary_loc.get("landing_page_url")
        else None
    )
    openalex_id = str(work.get("id")).strip() if work.get("id") else None

    external_ids: dict[str, Any] = {}
    if openalex_id:
        external_ids["openalex_id"] = openalex_id
    if normalized_doi:
        external_ids["doi"] = normalized_doi
    for ext_k in ("pmid", "pmcid", "mag"):
        if ids_obj.get(ext_k):
            external_ids[ext_k] = str(ids_obj[ext_k])

    return {
        "title": title,
        "authors": authors,
        "abstract": abstract,
        "venue": venue,
        "doi": normalized_doi,
        "doi_url": doi_url(normalized_doi),
        "publication_date": pub_date or (str(pub_year) if pub_year else None),
        "publication_year": pub_year,
        "source_provider": "openalex",
        "sources": ["openalex"],
        "external_ids": external_ids,
        "is_open_access": is_oa,
        "oa_status": oa_status,
        "oa_url": oa_url,
        "source_url": landing_url or doi_url(normalized_doi) or openalex_id,
        "license_note": license_note,
        "license_url": license_url,
        "pdf_reusable_confirmed": is_reusable_license(license_url, license_note),
        "citation_count": (
            work.get("cited_by_count") if isinstance(work.get("cited_by_count"), int) else None
        ),
    }


def parse_openalex_response(
    payload: dict[str, Any], *, page: int, per_page: int
) -> ProviderSearchResult:
    results = payload.get("results") or []
    records = [
        parsed
        for item in results
        if isinstance(item, dict)
        for parsed in [parse_openalex_work(item)]
        if parsed is not None
    ]
    meta = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
    total_count = int(meta.get("count", len(records)))
    return ProviderSearchResult(
        provider="openalex",
        records=records,
        total_count=total_count,
        page=page,
        per_page=per_page,
    )


def build_crossref_params(query: LiteratureSearchQuery, *, contact_email: str = "") -> dict[str, Any]:
    """Translate structured search facets into Crossref /works query parameters."""
    params: dict[str, Any] = {
        "rows": query.per_page,
        "offset": (query.page - 1) * query.per_page,
    }
    combined = query.combined_keyword_terms()
    if combined:
        params["query"] = combined
    if query.title and query.title.strip():
        params["query.title"] = query.title.strip()
    if query.author and query.author.strip():
        params["query.author"] = query.author.strip()

    filters: list[str] = []
    if query.year_from:
        filters.append(f"from-pub-date:{query.year_from}-01-01")
    if query.year_to:
        filters.append(f"until-pub-date:{query.year_to}-12-31")
    if filters:
        params["filter"] = ",".join(filters)
    if contact_email.strip():
        params["mailto"] = contact_email.strip()
    return params


def parse_crossref_work(item: dict[str, Any]) -> dict[str, Any] | None:
    """Normalize a single Crossref Work JSON object into LABGENIUS publication metadata."""
    titles = item.get("title")
    title_raw: str | None = None
    if isinstance(titles, list) and titles:
        title_raw = str(titles[0])
    elif isinstance(titles, str):
        title_raw = titles
    if not title_raw or not title_raw.strip():
        return None
    title = " ".join(title_raw.split())

    normalized_doi = normalize_doi(item.get("DOI") or item.get("doi"))

    authors: list[dict[str, Any]] = []
    for author in item.get("author") or []:
        if not isinstance(author, dict):
            continue
        given = str(author.get("given") or "").strip()
        family = str(author.get("family") or "").strip()
        literal = str(author.get("name") or "").strip()
        full_name = " ".join(p for p in (given, family) if p) or literal
        if not full_name:
            continue
        affiliation = None
        aff_list = author.get("affiliation") or []
        if aff_list and isinstance(aff_list[0], dict):
            aff_name = aff_list[0].get("name")
            if isinstance(aff_name, str) and aff_name.strip():
                affiliation = aff_name.strip()
        orcid = author.get("ORCID") if isinstance(author.get("ORCID"), str) else None
        authors.append({"name": full_name, "orcid": orcid, "affiliation": affiliation})

    abstract = clean_crossref_abstract(item.get("abstract"))

    # Preserve best available publication date from published-print, published-online, published, or issued
    pub_date: str | None = None
    pub_year: int | None = None
    for date_key in ("published", "published-print", "published-online", "issued"):
        date_obj = item.get(date_key)
        if isinstance(date_obj, dict) and isinstance(date_obj.get("date-parts"), list):
            parts_outer = date_obj["date-parts"]
            if parts_outer and isinstance(parts_outer[0], list):
                pub_date, pub_year = format_date_parts(parts_outer[0])
                if pub_date:
                    break

    container = item.get("container-title")
    venue = None
    if isinstance(container, list) and container and isinstance(container[0], str):
        venue = container[0].strip() or None

    license_url: str | None = None
    license_note: str | None = None
    licenses = item.get("license") or []
    if isinstance(licenses, list):
        # Prefer VOR/unspecified license entry with explicit URL
        for lic in licenses:
            if not isinstance(lic, dict):
                continue
            url = lic.get("URL")
            if isinstance(url, str) and url.strip():
                license_url = url.strip()
                content_ver = lic.get("content-version")
                license_note = (
                    f"{license_url} ({content_ver})" if isinstance(content_ver, str) else license_url
                )
                break

    reusable_confirmed = is_reusable_license(license_url, license_note)

    # Crossref exposes full-text links in `link`, but presence alone does not guarantee OA or reusable PDF.
    oa_url: str | None = None
    links = item.get("link") or []
    if isinstance(links, list):
        for link in links:
            if not isinstance(link, dict):
                continue
            if link.get("URL") and str(link.get("content-type", "")).lower() == "application/pdf":
                if reusable_confirmed:
                    oa_url = str(link["URL"]).strip()
                    break

    external_ids: dict[str, Any] = {}
    if normalized_doi:
        external_ids["doi"] = normalized_doi
        external_ids["crossref_doi"] = normalized_doi
    issn = item.get("ISSN")
    if isinstance(issn, list) and issn:
        external_ids["issn"] = str(issn[0])

    landing_url = str(item.get("URL")).strip() if item.get("URL") else doi_url(normalized_doi)

    return {
        "title": title,
        "authors": authors,
        "abstract": abstract,
        "venue": venue,
        "doi": normalized_doi,
        "doi_url": doi_url(normalized_doi),
        "publication_date": pub_date,
        "publication_year": pub_year,
        "source_provider": "crossref",
        "sources": ["crossref"],
        "external_ids": external_ids,
        # Only mark is_open_access=True from Crossref if permissive OA license is explicitly declared;
        # Crossref does not replace OpenAlex's OA registry and we never guess OA status.
        "is_open_access": reusable_confirmed,
        "oa_status": "open_licensed" if reusable_confirmed else None,
        "oa_url": oa_url,
        "source_url": landing_url,
        "license_note": license_note,
        "license_url": license_url,
        "pdf_reusable_confirmed": reusable_confirmed,
        "citation_count": (
            item.get("is-referenced-by-count")
            if isinstance(item.get("is-referenced-by-count"), int)
            else None
        ),
    }


def parse_crossref_response(
    payload: dict[str, Any], *, page: int, per_page: int, open_access_only: bool = False
) -> ProviderSearchResult:
    message = payload.get("message") if isinstance(payload.get("message"), dict) else {}
    # Single-work lookup (/works/{doi}) returns message as the work itself
    if "items" in message and isinstance(message["items"], list):
        items = message["items"]
        total_count = int(message.get("total-results", len(items)))
    elif message.get("DOI") or message.get("title"):
        items = [message]
        total_count = 1
    else:
        items = []
        total_count = 0

    records = [
        parsed
        for item in items
        if isinstance(item, dict)
        for parsed in [parse_crossref_work(item)]
        if parsed is not None and (not open_access_only or parsed["is_open_access"])
    ]
    return ProviderSearchResult(
        provider="crossref",
        records=records,
        total_count=total_count,
        page=page,
        per_page=per_page,
    )
