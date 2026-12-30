"""Pure-Python unit tests for Module 07 chunking, cosine math, ranking, deduplication, and IR metrics."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.pdf_utils import ParsedPage  # noqa: E402
from app.core.retrieval_utils import (  # noqa: E402
    BGE_SMALL_DIMENSIONS,
    BGE_SMALL_LICENSE,
    BGE_SMALL_MAX_SEQ_TOKENS,
    BGE_SMALL_MODEL_ID,
    BGE_SMALL_QUERY_INSTRUCTION,
    EvaluationCorpusDoc,
    EvaluationQueryCase,
    RankedEvidenceCandidate,
    chunk_scientific_text_for_embedding,
    compute_ndcg_at_k,
    compute_precision_at_k,
    compute_recall_at_k,
    compute_reciprocal_rank,
    compute_source_aware_rank,
    cosine_similarity,
    deduplicate_evidence_candidates,
    evaluate_retrieval_benchmark,
    format_bge_query,
    l2_normalize,
    lexical_overlap_score,
)

FIXTURE_PATH = BACKEND_ROOT / "tests" / "fixtures" / "retrieval_eval_dataset.json"
MIGRATION_0006 = BACKEND_ROOT / "alembic" / "versions" / "0006_module_07_semantic_retrieval.py"


class TestModule07RetrievalUtilsUnit(unittest.TestCase):
    def test_verified_bge_small_constants_and_query_instruction(self) -> None:
        self.assertEqual(BGE_SMALL_MODEL_ID, "BAAI/bge-small-en-v1.5")
        self.assertEqual(BGE_SMALL_DIMENSIONS, 384)
        self.assertEqual(BGE_SMALL_MAX_SEQ_TOKENS, 512)
        self.assertEqual(BGE_SMALL_LICENSE, "MIT")
        formatted = format_bge_query("catalyst loading for Suzuki coupling")
        self.assertTrue(formatted.startswith(BGE_SMALL_QUERY_INSTRUCTION))
        # Idempotent if already prefixed
        self.assertEqual(format_bge_query(formatted), formatted)

    def test_scientific_chunking_respects_512_token_limit_and_page_section_metadata(self) -> None:
        long_methods = " ".join(
            f"Step {i}: Stirred aryl bromide with Pd(OAc)2 at 80 °C in ethanol for 4 hours."
            for i in range(45)
        )
        pages = [
            ParsedPage(
                page_num=1,
                text=f"Abstract\nMild cross-coupling summary.\n1. Experimental Section\n{long_methods}",
                char_count=len(long_methods) + 45,
            )
        ]
        chunks = chunk_scientific_text_for_embedding(
            pages,
            max_chunk_chars=1200,
            overlap_chars=150,
            max_chunks=50,
        )
        self.assertGreater(len(chunks), 2)
        for chunk in chunks:
            self.assertEqual(chunk.page_num, 1)
            self.assertLessEqual(chunk.token_count, BGE_SMALL_MAX_SEQ_TOKENS)
            self.assertEqual(len(chunk.content_sha256), 64)
            self.assertIn(chunk.section_title, ("Abstract", "Experimental Section"))

    def test_cosine_similarity_and_l2_normalization(self) -> None:
        unit = l2_normalize([3.0, 4.0, 0.0])
        self.assertAlmostEqual(sum(x * x for x in unit), 1.0, places=6)
        self.assertAlmostEqual(cosine_similarity(unit, unit), 1.0, places=6)
        self.assertAlmostEqual(cosine_similarity([1.0, 0.0], [0.0, 1.0]), 0.0, places=6)
        self.assertEqual(cosine_similarity([1.0, 2.0], [1.0]), 0.0)

    def test_source_aware_ranking_penalizes_references_and_rewards_approved_provenance(self) -> None:
        exp_rank = compute_source_aware_rank(
            semantic_score=0.82,
            query="Pd(OAc)2 45 C",
            content="Stirred with Pd(OAc)2 at 45 °C in TPGS-750-M.",
            paper_title="Micellar Suzuki Study",
            section_title="Experimental Section",
            doi="10.1021/jacs.0c12345",
            approved_findings_count=2,
            total_findings_count=2,
        )
        ref_rank = compute_source_aware_rank(
            semantic_score=0.82,
            query="Pd(OAc)2 45 C",
            content="Miyaura, N.; Suzuki, A. Chem. Rev. 1995.",
            paper_title="Micellar Suzuki Study",
            section_title="References",
            doi="10.1021/jacs.0c12345",
            approved_findings_count=0,
            total_findings_count=0,
        )
        self.assertGreater(exp_rank.retrieval_score, ref_rank.retrieval_score)
        self.assertGreater(exp_rank.source_bonus, 0.0)
        self.assertLess(ref_rank.section_adjustment, 0.0)

    def test_evidence_deduplication_merges_exact_and_near_duplicates(self) -> None:
        b1 = compute_source_aware_rank(
            semantic_score=0.91,
            query="yield",
            content="Isolated yield was 94% at 45 °C.",
            paper_title="Paper A",
            section_title="Results and Discussion",
            doi="10.1021/a",
        )
        b2 = compute_source_aware_rank(
            semantic_score=0.88,
            query="yield",
            content="Isolated yield was 94% at 45 °C.",
            paper_title="Paper B",
            section_title="Results and Discussion",
            doi="10.1021/a",
        )
        c1 = RankedEvidenceCandidate(
            chunk_id="c1",
            paper_id="p1",
            paper_title="Paper A",
            doi="10.1021/a",
            publication_year=2023,
            source_provider="researcher_upload",
            page_num=3,
            section_title="Results and Discussion",
            content="Isolated yield was 94% at 45 °C.",
            content_sha256="hash_same",
            semantic_score=0.91,
            retrieval_score=b1.retrieval_score,
            breakdown=b1,
        )
        c2 = RankedEvidenceCandidate(
            chunk_id="c2",
            paper_id="p2",
            paper_title="Paper B",
            doi="10.1021/a",
            publication_year=2023,
            source_provider="researcher_upload",
            page_num=3,
            section_title="Results and Discussion",
            content="Isolated yield was 94% at 45 °C.",
            content_sha256="hash_same",
            semantic_score=0.88,
            retrieval_score=b2.retrieval_score,
            breakdown=b2,
        )
        deduped, removed = deduplicate_evidence_candidates([c2, c1])
        self.assertEqual(len(deduped), 1)
        self.assertEqual(removed, 1)
        self.assertEqual(deduped[0].chunk_id, "c1")
        self.assertEqual(deduped[0].duplicate_sources_count, 2)

    def test_reproducible_ir_evaluation_metrics_and_fixture_corpus(self) -> None:
        self.assertAlmostEqual(compute_precision_at_k(["d1", "d2", "d3"], {"d1", "d3"}, 3), 2 / 3)
        self.assertAlmostEqual(compute_recall_at_k(["d1", "d2", "d3"], {"d1", "d3", "d4"}, 3), 2 / 3)
        self.assertAlmostEqual(compute_reciprocal_rank(["d0", "d3", "d1"], {"d1", "d3"}), 0.5)
        self.assertAlmostEqual(compute_ndcg_at_k(["d1", "d2"], {"d1": 2, "d2": 1}, 2), 1.0)

        raw = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
        corpus = [
            EvaluationCorpusDoc(
                doc_id=item["doc_id"],
                paper_id=item["paper_id"],
                paper_title=item["paper_title"],
                doi=item.get("doi"),
                page_num=item["page_num"],
                section_title=item["section_title"],
                content=item["content"],
                tags=tuple(item.get("tags", ())),
            )
            for item in raw["corpus"]
        ]
        queries = [
            EvaluationQueryCase(
                query_id=q["query_id"],
                query=q["query"],
                relevant_grades=q["relevant_grades"],
            )
            for q in raw["queries"]
        ]

        def lexical_rank(query_text: str, docs: list[EvaluationCorpusDoc], limit: int) -> list[str]:
            scored = []
            for d in docs:
                lex = lexical_overlap_score(
                    query_text,
                    d.content,
                    paper_title=d.paper_title,
                    section_title=d.section_title,
                    doi=d.doi,
                )
                adj = compute_source_aware_rank(
                    semantic_score=lex,
                    query=query_text,
                    content=d.content,
                    paper_title=d.paper_title,
                    section_title=d.section_title,
                    doi=d.doi,
                )
                scored.append((adj.retrieval_score, d.doc_id))
            scored.sort(reverse=True)
            return [doc_id for _, doc_id in scored[:limit]]

        report = evaluate_retrieval_benchmark(
            dataset_name=raw["dataset_name"],
            corpus=corpus,
            queries=queries,
            rank_query_fn=lexical_rank,
            k_values=(1, 3, 5),
        )
        self.assertEqual(report.query_count, 6)
        self.assertEqual(report.corpus_size, 12)
        self.assertGreaterEqual(report.mean_recall_at_k[3], 0.85)
        self.assertGreaterEqual(report.mean_reciprocal_rank, 0.85)
        self.assertGreaterEqual(report.mean_ndcg_at_k[3], 0.85)

    def test_migration_0006_chains_from_0005_with_cache_and_filter_indexes(self) -> None:
        text = MIGRATION_0006.read_text(encoding="utf-8")
        self.assertIn('down_revision: str | None = "0005_module_06_pdf_extraction"', text)
        self.assertIn('"content_sha256"', text)
        self.assertIn("ix_document_chunks_paper_section_page", text)
        self.assertIn("ix_evidence_references_finding_id", text)


if __name__ == "__main__":
    unittest.main()
