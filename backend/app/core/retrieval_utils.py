"""Pure-Python scientific chunking, cosine math, source-aware ranking, deduplication, and IR evaluation."""

from __future__ import annotations

import hashlib
import math
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Any

from app.core.pdf_utils import (
    ParsedPage,
    SectionChunkDraft,
    detect_section_heading,
    estimate_tokens,
    sanitize_untrusted_pdf_text,
)

# Verified Hugging Face BAAI/bge-small-en-v1.5 specification
BGE_SMALL_MODEL_ID = "BAAI/bge-small-en-v1.5"
BGE_SMALL_DIMENSIONS = 384
BGE_SMALL_MAX_SEQ_TOKENS = 512
BGE_SMALL_LICENSE = "MIT"
BGE_SMALL_QUERY_INSTRUCTION = "Represent this sentence for searching relevant passages: "

_TOKEN_RE = re.compile(r"[a-z0-9][a-z0-9.\-+/°%]*", re.IGNORECASE)
_CORE_SCIENTIFIC_SECTIONS: frozenset[str] = frozenset(
    {
        "Abstract",
        "Experimental Section",
        "Results and Discussion",
        "Discussion",
        "Characterization",
        "Limitations",
        "Conclusions",
    }
)


@dataclass(frozen=True, slots=True)
class ScientificChunkRecord:
    """BGE-small-aligned scientific chunk preserving page, section, and content hash."""

    page_num: int
    chunk_index: int
    section_title: str
    content: str
    content_sha256: str
    token_count: int
    injection_signals: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class ScoreBreakdown:
    """Transparent breakdown of semantic, lexical, and provenance ranking components."""

    semantic_score: float
    lexical_score: float
    source_bonus: float
    section_adjustment: float
    retrieval_score: float


@dataclass(slots=True)
class RankedEvidenceCandidate:
    """Mutable intermediate candidate used for deduplication and final ranking."""

    chunk_id: str
    paper_id: str
    paper_title: str
    doi: str | None
    publication_year: int | None
    source_provider: str
    page_num: int
    section_title: str
    content: str
    content_sha256: str
    semantic_score: float
    retrieval_score: float
    breakdown: ScoreBreakdown
    approved_findings_count: int = 0
    total_findings_count: int = 0
    payload: Any = None
    duplicate_sources_count: int = 1


def compute_text_sha256(text: str) -> str:
    """Normalize whitespace and return deterministic SHA-256 hex digest for cache keying."""
    normalized = " ".join(text.split()).strip()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def format_bge_query(query: str, *, use_instruction: bool = True) -> str:
    """Format query with the verified BAAI/bge-small-en-v1.5 retrieval prompt."""
    clean = " ".join(query.split()).strip()
    if not use_instruction or not clean:
        return clean
    if clean.startswith(BGE_SMALL_QUERY_INSTRUCTION):
        return clean
    return f"{BGE_SMALL_QUERY_INSTRUCTION}{clean}"


def l2_normalize(vector: Sequence[float]) -> list[float]:
    """Normalize a vector to unit L2 norm matching pgvector cosine similarity geometry."""
    vals = [float(x) for x in vector]
    norm = math.sqrt(sum(x * x for x in vals))
    if norm <= 1e-12:
        return [0.0 for _ in vals]
    return [x / norm for x in vals]


def cosine_similarity(vec_a: Sequence[float], vec_b: Sequence[float]) -> float:
    """Exact cosine similarity clamped to [-1.0, 1.0], returning 0.0 on mismatched/zero vectors."""
    if not vec_a or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(float(a) * float(b) for a, b in zip(vec_a, vec_b, strict=True))
    norm_a = math.sqrt(sum(float(a) * float(a) for a in vec_a))
    norm_b = math.sqrt(sum(float(b) * float(b) for b in vec_b))
    denom = norm_a * norm_b
    if denom <= 1e-12:
        return 0.0
    score = dot / denom
    return max(-1.0, min(1.0, score))


def chunk_scientific_text_for_embedding(
    pages: Sequence[ParsedPage],
    *,
    max_chunk_chars: int = 1400,
    overlap_chars: int = 160,
    max_chunks: int = 200,
) -> list[ScientificChunkRecord]:
    """Chunk page-bounded scientific text safely inside BGE-small's 512-token context limit."""
    safe_max_chars = max(300, min(max_chunk_chars, 2200))
    safe_overlap = max(0, min(overlap_chars, safe_max_chars // 3))

    current_section = "Title & Front Matter"
    records: list[ScientificChunkRecord] = []
    chunk_idx = 0

    for page in pages:
        if chunk_idx >= max_chunks:
            break
        cleaned, signals = sanitize_untrusted_pdf_text(page.text)
        if not cleaned:
            continue

        section_buffers: list[tuple[str, list[str]]] = []
        for raw_line in cleaned.splitlines():
            detected = detect_section_heading(raw_line)
            if detected:
                current_section = detected
                if not section_buffers or section_buffers[-1][0] != current_section:
                    section_buffers.append((current_section, []))
            else:
                if not section_buffers:
                    section_buffers.append((current_section, []))
                section_buffers[-1][1].append(raw_line)

        for section_name, lines in section_buffers:
            if chunk_idx >= max_chunks:
                break
            block = "\n".join(lines).strip()
            if not block:
                continue

            start = 0
            while start < len(block):
                if chunk_idx >= max_chunks:
                    break
                end = min(len(block), start + safe_max_chars)
                if end < len(block):
                    # Prefer sentence or word boundary inside the trailing 40% window
                    window_start = start + int(safe_max_chars * 0.6)
                    sentence_split = max(
                        block.rfind(". ", window_start, end),
                        block.rfind("\n", window_start, end),
                    )
                    if sentence_split > start:
                        end = sentence_split + 1
                    else:
                        word_split = block.rfind(" ", window_start, end)
                        if word_split > start:
                            end = word_split

                piece = block[start:end].strip()
                if piece:
                    tokens = estimate_tokens(piece)
                    records.append(
                        ScientificChunkRecord(
                            page_num=page.page_num,
                            chunk_index=chunk_idx,
                            section_title=section_name[:200],
                            content=piece,
                            content_sha256=compute_text_sha256(piece),
                            token_count=min(BGE_SMALL_MAX_SEQ_TOKENS, tokens),
                            injection_signals=signals,
                        )
                    )
                    chunk_idx += 1

                if end >= len(block):
                    break
                next_start = max(start + 1, end - safe_overlap)
                # Align overlap back to clean word boundary
                if safe_overlap > 0 and next_start < len(block):
                    ws_back = block.rfind(" ", start, next_start + 24)
                    if ws_back > start:
                        next_start = ws_back + 1
                start = next_start

    return records


def resegment_existing_chunks(
    chunks: Sequence[SectionChunkDraft],
    *,
    max_chunk_chars: int = 1400,
    overlap_chars: int = 160,
    max_chunks: int = 200,
) -> list[ScientificChunkRecord]:
    """Re-chunk oversized Module 06 drafts into BGE-small-safe windows preserving page/section."""
    out: list[ScientificChunkRecord] = []
    idx = 0
    for draft in chunks:
        if idx >= max_chunks:
            break
        if len(draft.content) <= max_chunk_chars and draft.token_count <= BGE_SMALL_MAX_SEQ_TOKENS:
            out.append(
                ScientificChunkRecord(
                    page_num=draft.page_num,
                    chunk_index=idx,
                    section_title=draft.section_title,
                    content=draft.content,
                    content_sha256=compute_text_sha256(draft.content),
                    token_count=draft.token_count,
                    injection_signals=draft.injection_signals,
                )
            )
            idx += 1
            continue

        split_records = chunk_scientific_text_for_embedding(
            [ParsedPage(page_num=draft.page_num, text=draft.content, char_count=len(draft.content))],
            max_chunk_chars=max_chunk_chars,
            overlap_chars=overlap_chars,
            max_chunks=max_chunks - idx,
        )
        for rec in split_records:
            out.append(
                ScientificChunkRecord(
                    page_num=draft.page_num,
                    chunk_index=idx,
                    section_title=draft.section_title,
                    content=rec.content,
                    content_sha256=rec.content_sha256,
                    token_count=rec.token_count,
                    injection_signals=draft.injection_signals or rec.injection_signals,
                )
            )
            idx += 1
    return out


def _tokenize_terms(text: str) -> set[str]:
    return {t.lower() for t in _TOKEN_RE.findall(text) if len(t) >= 2}


def lexical_overlap_score(
    query: str,
    content: str,
    *,
    paper_title: str = "",
    section_title: str = "",
    doi: str | None = None,
) -> float:
    """Compute normalized query token overlap across passage, title, section, and DOI."""
    q_terms = _tokenize_terms(query)
    if not q_terms:
        return 0.0
    if doi and doi.lower() in query.lower():
        return 1.0
    doc_terms = _tokenize_terms(f"{paper_title} {section_title} {content}")
    if not doc_terms:
        return 0.0
    hits = len(q_terms & doc_terms)
    return min(1.0, hits / len(q_terms))


def compute_source_aware_rank(
    *,
    semantic_score: float,
    query: str,
    content: str,
    paper_title: str,
    section_title: str | None,
    doi: str | None,
    approved_findings_count: int = 0,
    total_findings_count: int = 0,
) -> ScoreBreakdown:
    """Rank semantic matches with transparent provenance, verification, and section signals."""
    sem = max(0.0, min(1.0, float(semantic_score)))
    sec = section_title or "Body"
    lex = lexical_overlap_score(
        query,
        content,
        paper_title=paper_title,
        section_title=sec,
        doi=doi,
    )

    source_bonus = 0.0
    if doi:
        source_bonus += 0.025
    if approved_findings_count > 0:
        source_bonus += min(0.055, 0.025 + 0.015 * approved_findings_count)
    elif total_findings_count > 0:
        source_bonus += 0.015

    section_adj = 0.0
    if sec in _CORE_SCIENTIFIC_SECTIONS:
        section_adj += 0.02
    elif sec == "References":
        section_adj -= 0.08

    combined = (0.82 * sem) + (0.10 * lex) + source_bonus + section_adj
    bounded = round(max(0.0, min(1.0, combined)), 6)
    return ScoreBreakdown(
        semantic_score=round(sem, 6),
        lexical_score=round(lex, 6),
        source_bonus=round(source_bonus, 6),
        section_adjustment=round(section_adj, 6),
        retrieval_score=bounded,
    )


def _jaccard_tokens(text_a: str, text_b: str) -> float:
    a = _tokenize_terms(text_a)
    b = _tokenize_terms(text_b)
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def deduplicate_evidence_candidates(
    candidates: Sequence[RankedEvidenceCandidate],
    *,
    near_duplicate_jaccard: float = 0.86,
) -> tuple[list[RankedEvidenceCandidate], int]:
    """Deduplicate identical or near-duplicate chunks, preserving highest-ranked provenance."""
    sorted_items = sorted(
        candidates,
        key=lambda c: (c.retrieval_score, c.semantic_score, c.approved_findings_count),
        reverse=True,
    )
    kept: list[RankedEvidenceCandidate] = []
    seen_hashes: dict[str, RankedEvidenceCandidate] = {}
    duplicates_removed = 0

    for item in sorted_items:
        existing_exact = seen_hashes.get(item.content_sha256)
        if existing_exact is not None:
            existing_exact.duplicate_sources_count += 1
            duplicates_removed += 1
            continue

        matched_near: RankedEvidenceCandidate | None = None
        for prior in kept:
            if (
                prior.paper_id == item.paper_id
                and prior.section_title == item.section_title
                and abs(prior.page_num - item.page_num) <= 1
                and _jaccard_tokens(prior.content, item.content) >= near_duplicate_jaccard
            ):
                matched_near = prior
                break

        if matched_near is not None:
            matched_near.duplicate_sources_count += 1
            duplicates_removed += 1
            continue

        seen_hashes[item.content_sha256] = item
        kept.append(item)

    return kept, duplicates_removed


# ---------------------------------------------------------------------------
# Reproducible Retrieval Evaluation Metrics (Precision@k, Recall@k, MRR, nDCG)
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class EvaluationCorpusDoc:
    doc_id: str
    paper_id: str
    paper_title: str
    doi: str | None
    page_num: int
    section_title: str
    content: str
    tags: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class EvaluationQueryCase:
    query_id: str
    query: str
    relevant_grades: dict[str, int]


@dataclass(frozen=True, slots=True)
class PerQueryEvalResult:
    query_id: str
    query: str
    retrieved_doc_ids: tuple[str, ...]
    expected_doc_ids: tuple[str, ...]
    precision_at_k: dict[int, float]
    recall_at_k: dict[int, float]
    reciprocal_rank: float
    ndcg_at_k: dict[int, float]


@dataclass(frozen=True, slots=True)
class RetrievalEvaluationReport:
    dataset_name: str
    corpus_size: int
    query_count: int
    k_values: tuple[int, ...]
    mean_precision_at_k: dict[int, float]
    mean_recall_at_k: dict[int, float]
    hit_rate_at_k: dict[int, float]
    mean_reciprocal_rank: float
    mean_ndcg_at_k: dict[int, float]
    per_query: tuple[PerQueryEvalResult, ...] = field(default_factory=tuple)


def compute_precision_at_k(retrieved_ids: Sequence[str], relevant_ids: set[str], k: int) -> float:
    if k <= 0:
        return 0.0
    top = list(retrieved_ids[:k])
    if not top:
        return 0.0
    hits = sum(1 for doc_id in top if doc_id in relevant_ids)
    return hits / k


def compute_recall_at_k(retrieved_ids: Sequence[str], relevant_ids: set[str], k: int) -> float:
    if k <= 0 or not relevant_ids:
        return 0.0
    top = list(retrieved_ids[:k])
    hits = sum(1 for doc_id in top if doc_id in relevant_ids)
    return hits / len(relevant_ids)


def compute_reciprocal_rank(retrieved_ids: Sequence[str], relevant_ids: set[str]) -> float:
    for idx, doc_id in enumerate(retrieved_ids, start=1):
        if doc_id in relevant_ids:
            return 1.0 / idx
    return 0.0


def compute_ndcg_at_k(
    retrieved_ids: Sequence[str], relevant_grades: dict[str, int], k: int
) -> float:
    if k <= 0 or not relevant_grades:
        return 0.0
    dcg = 0.0
    for idx, doc_id in enumerate(retrieved_ids[:k], start=1):
        rel = max(0, relevant_grades.get(doc_id, 0))
        if rel > 0:
            dcg += (2**rel - 1) / math.log2(idx + 1)

    ideal_rels = sorted((max(0, r) for r in relevant_grades.values() if r > 0), reverse=True)[:k]
    idcg = sum((2**rel - 1) / math.log2(idx + 1) for idx, rel in enumerate(ideal_rels, start=1))
    if idcg <= 0.0:
        return 0.0
    return dcg / idcg


def evaluate_retrieval_benchmark(
    *,
    dataset_name: str,
    corpus: Sequence[EvaluationCorpusDoc],
    queries: Sequence[EvaluationQueryCase],
    rank_query_fn: Callable[[str, Sequence[EvaluationCorpusDoc], int], Sequence[str]],
    k_values: Sequence[int] = (1, 3, 5),
) -> RetrievalEvaluationReport:
    """Measure Precision@k, Recall@k, HitRate@k, MRR, and nDCG@k deterministically."""
    normalized_ks = tuple(sorted({int(k) for k in k_values if k > 0})) or (1, 3, 5)
    max_k = max(normalized_ks)

    per_query_results: list[PerQueryEvalResult] = []
    prec_sums: dict[int, float] = {k: 0.0 for k in normalized_ks}
    rec_sums: dict[int, float] = {k: 0.0 for k in normalized_ks}
    hit_sums: dict[int, float] = {k: 0.0 for k in normalized_ks}
    ndcg_sums: dict[int, float] = {k: 0.0 for k in normalized_ks}
    rr_sum = 0.0

    for q in queries:
        ranked_ids = list(rank_query_fn(q.query, corpus, max_k))
        relevant_set = {doc_id for doc_id, grade in q.relevant_grades.items() if grade > 0}

        p_map: dict[int, float] = {}
        r_map: dict[int, float] = {}
        n_map: dict[int, float] = {}
        for k in normalized_ks:
            p_val = round(compute_precision_at_k(ranked_ids, relevant_set, k), 4)
            r_val = round(compute_recall_at_k(ranked_ids, relevant_set, k), 4)
            n_val = round(compute_ndcg_at_k(ranked_ids, q.relevant_grades, k), 4)
            h_val = 1.0 if any(doc_id in relevant_set for doc_id in ranked_ids[:k]) else 0.0
            p_map[k] = p_val
            r_map[k] = r_val
            n_map[k] = n_val
            prec_sums[k] += p_val
            rec_sums[k] += r_val
            hit_sums[k] += h_val
            ndcg_sums[k] += n_val

        rr = round(compute_reciprocal_rank(ranked_ids, relevant_set), 4)
        rr_sum += rr
        per_query_results.append(
            PerQueryEvalResult(
                query_id=q.query_id,
                query=q.query,
                retrieved_doc_ids=tuple(ranked_ids),
                expected_doc_ids=tuple(sorted(relevant_set)),
                precision_at_k=p_map,
                recall_at_k=r_map,
                reciprocal_rank=rr,
                ndcg_at_k=n_map,
            )
        )

    n_q = max(1, len(queries))
    return RetrievalEvaluationReport(
        dataset_name=dataset_name,
        corpus_size=len(corpus),
        query_count=len(queries),
        k_values=normalized_ks,
        mean_precision_at_k={k: round(prec_sums[k] / n_q, 4) for k in normalized_ks},
        mean_recall_at_k={k: round(rec_sums[k] / n_q, 4) for k in normalized_ks},
        hit_rate_at_k={k: round(hit_sums[k] / n_q, 4) for k in normalized_ks},
        mean_reciprocal_rank=round(rr_sum / n_q, 4),
        mean_ndcg_at_k={k: round(ndcg_sums[k] / n_q, 4) for k in normalized_ks},
        per_query=tuple(per_query_results),
    )
