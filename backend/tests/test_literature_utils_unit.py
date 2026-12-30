"""Stdlib unit tests for DOI normalization, deduplication, caching, fixture parsing, and migration 0004."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.literature_cache import LiteratureTTLCache
from app.core.literature_utils import (
    clean_crossref_abstract,
    deduplicate_publications,
    is_reusable_license,
    normalize_doi,
    reconstruct_openalex_abstract,
)
from app.services.literature.base import LiteratureSearchQuery
from app.services.literature.parsers import (
    build_crossref_params,
    build_openalex_params,
    parse_crossref_response,
    parse_openalex_response,
)
from tests.fixtures.literature_fixtures import (
    CROSSREF_SEARCH_FIXTURE,
    OPENALEX_SEARCH_FIXTURE,
)

MIGRATION_0004 = BACKEND_ROOT / "alembic" / "versions" / "0004_module_05_literature.py"


class TestModule05LiteratureUnit(unittest.TestCase):
    def test_doi_normalization_across_urls_prefixes_and_invalid_inputs(self) -> None:
        self.assertEqual(
            normalize_doi("https://doi.org/10.1021/JACS.0C12345"),
            "10.1021/jacs.0c12345",
        )
        self.assertEqual(
            normalize_doi("http://dx.doi.org/10.1002/ANIE.202209876."),
            "10.1002/anie.202209876",
        )
        self.assertEqual(
            normalize_doi("doi: 10.1038/S41557-024-01400-1;"),
            "10.1038/s41557-024-01400-1",
        )
        self.assertEqual(
            normalize_doi("10.1021%2Facs.orglett.1c00001"),
            "10.1021/acs.orglett.1c00001",
        )
        self.assertIsNone(normalize_doi("not-a-doi"))
        self.assertIsNone(normalize_doi(""))
        self.assertIsNone(normalize_doi(None))

    def test_abstract_reconstruction_and_jats_cleaning(self) -> None:
        abstract = reconstruct_openalex_abstract(
            {"Catalytic": [0], "yield": [1], "reached": [2], "92%.": [3]}
        )
        self.assertEqual(abstract, "Catalytic yield reached 92%.")
        self.assertEqual(
            clean_crossref_abstract("<jats:p>Kinetics &amp; <jats:italic>mechanisms</jats:italic>.</jats:p>"),
            "Kinetics & mechanisms.",
        )

    def test_open_access_does_not_assume_reusable_pdf_without_permissive_license(self) -> None:
        oa_parsed = parse_openalex_response(OPENALEX_SEARCH_FIXTURE, page=1, per_page=10)
        bronze_paper = oa_parsed.records[0]
        ccby_paper = oa_parsed.records[1]

        self.assertTrue(bronze_paper["is_open_access"])
        self.assertFalse(bronze_paper["pdf_reusable_confirmed"])
        self.assertTrue(ccby_paper["is_open_access"])
        self.assertTrue(ccby_paper["pdf_reusable_confirmed"])
        self.assertTrue(is_reusable_license("https://creativecommons.org/licenses/by/4.0/", None))
        self.assertFalse(is_reusable_license(None, "elsevier-user-license"))

    def test_cross_provider_deduplication_merges_sources_and_preserves_provenance(self) -> None:
        oa = parse_openalex_response(OPENALEX_SEARCH_FIXTURE, page=1, per_page=10)
        cr = parse_crossref_response(CROSSREF_SEARCH_FIXTURE, page=1, per_page=10)

        merged, merged_count = deduplicate_publications([*oa.records, *cr.records])
        self.assertEqual(merged_count, 1)
        self.assertEqual(len(merged), 3)

        jacs = next(item for item in merged if item["doi"] == "10.1021/jacs.0c12345")
        self.assertEqual(jacs["sources"], ["openalex", "crossref"])
        self.assertEqual(jacs["source_provider"], "openalex+crossref")
        self.assertTrue(jacs["is_duplicate_merged"])
        self.assertEqual(jacs["duplicate_sources_count"], 2)
        self.assertIn("openalex_id", jacs["external_ids"])
        self.assertIn("crossref_doi", jacs["external_ids"])
        self.assertIn("issn", jacs["external_ids"])

    def test_multi_facet_search_param_builders_for_openalex_and_crossref(self) -> None:
        query = LiteratureSearchQuery(
            topic="cross-coupling",
            compound="aryl bromide",
            reaction_family="Suzuki-Miyaura",
            catalyst="Pd(OAc)2",
            solvent="THF",
            title="micellar",
            doi="https://doi.org/10.1021/JACS.0C12345",
            author="Rostova",
            year_from=2020,
            year_to=2025,
            open_access_only=True,
            page=2,
            per_page=15,
        )
        oa_params = build_openalex_params(query, contact_email="ops@labgenius.org")
        self.assertEqual(oa_params["page"], 2)
        self.assertEqual(oa_params["per-page"], 15)
        self.assertEqual(oa_params["mailto"], "ops@labgenius.org")
        self.assertIn("Pd(OAc)2", oa_params["search"])
        self.assertIn("THF", oa_params["search"])
        self.assertIn("doi:https://doi.org/10.1021/jacs.0c12345", oa_params["filter"])
        self.assertIn("is_oa:true", oa_params["filter"])

        cr_params = build_crossref_params(query, contact_email="ops@labgenius.org")
        self.assertEqual(cr_params["rows"], 15)
        self.assertEqual(cr_params["offset"], 15)
        self.assertEqual(cr_params["query.title"], "micellar")
        self.assertEqual(cr_params["query.author"], "Rostova")
        self.assertIn("from-pub-date:2020-01-01", cr_params["filter"])

    def test_ttl_lru_cache_expiration_and_capacity_eviction(self) -> None:
        now = 100.0
        cache = LiteratureTTLCache(ttl_seconds=60, max_entries=2, clock=lambda: now)
        cache.set("k1", {"v": 1})
        cache.set("k2", {"v": 2})
        self.assertEqual(cache.get("k1"), {"v": 1})

        # Evicts k2 (least recently used) when inserting k3
        cache.set("k3", {"v": 3})
        self.assertIsNone(cache.get("k2"))
        self.assertEqual(cache.get("k1"), {"v": 1})

        # Expires after TTL
        now = 170.0
        self.assertIsNone(cache.get("k1"))

    def test_migration_0004_extends_approved_papers_table_cleanly(self) -> None:
        text = MIGRATION_0004.read_text(encoding="utf-8")
        self.assertIn('revision: str = "0004_module_05_literature"', text)
        self.assertIn('down_revision: str | None = "0003_module_04_projects"', text)
        self.assertIn('op.add_column("papers"', text)
        self.assertNotIn("op.create_table", text)
        self.assertIn("uq_papers_uploaded_by_doi", text)


if __name__ == "__main__":
    unittest.main()
