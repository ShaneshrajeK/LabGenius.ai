# Module 05 — Scientific Literature Discovery

## Architecture & Provider Adapters
- **OpenAlex Adapter (`backend/app/services/literature/openalex.py`)**: Queries `/works` (or `/works/https://doi.org/{doi}` for exact DOI lookup), reconstructs `abstract_inverted_index`, preserves authors with ORCID/affiliations, OA status, and license fields.
- **Crossref Adapter (`backend/app/services/literature/crossref.py`)**: Queries `/works` (or `/works/{doi}` for exact DOI lookup), strips JATS XML markup safely, extracts `published` / `published-print` / `published-online` date parts, and inspects explicit `license` entries.
- **Aggregator (`backend/app/services/literature/aggregator.py`)**: Executes enabled providers concurrently, applies TTL + LRU caching (`LiteratureTTLCache`), deduplicates via normalized DOI or title+year fallback, handles partial provider outages without hiding errors, and surfaces HTTP `429 Retry-After` diagnostics.

## Licensing & Compliance Guardrails
- Open-access status (`is_open_access`) is explicitly separated from `pdf_reusable_confirmed`, which is `True` only when permissive licensing (`CC-BY`, `CC0`, public domain) is declared in provider metadata.
- No HTML scraping or PDF bypassing is performed.

## Database Persistence (`0004_module_05_literature.py`)
Extends the approved `papers` table with `abstract`, `venue`, `publication_date`, `source_provider`, `external_ids`, `is_open_access`, `oa_status`, `oa_url`, `license_url`, and `uq_papers_uploaded_by_doi`. Project associations are stored in `project_papers` with `uq_project_papers_pair` deduplication.

## Endpoints (`/api/v1`)
- `POST /api/v1/literature/search` & `GET /api/v1/literature/search`
- `GET /api/v1/projects/{project_id}/papers`
- `POST /api/v1/projects/{project_id}/papers`
- `DELETE /api/v1/projects/{project_id}/papers/{paper_id}`
