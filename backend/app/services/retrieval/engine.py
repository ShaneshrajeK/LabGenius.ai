"""Module 07 semantic indexing, pgvector cosine search, evidence hydration, and evaluation service."""

from __future__ import annotations

import json
from collections.abc import Sequence
from pathlib import Path
from typing import Any
from uuid import UUID

from fastapi import status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import AppError
from app.core.pdf_utils import ParsedPage, SectionChunkDraft
from app.core.retrieval_utils import (
    EvaluationCorpusDoc,
    EvaluationQueryCase,
    RankedEvidenceCandidate,
    RetrievalEvaluationReport,
    chunk_scientific_text_for_embedding,
    compute_source_aware_rank,
    compute_text_sha256,
    cosine_similarity,
    deduplicate_evidence_candidates,
    evaluate_retrieval_benchmark,
    resegment_existing_chunks,
)
from app.core.schema_validation import append_research_history
from app.models.literature import (
    DocumentChunk,
    EvidenceReference,
    ExtractedFinding,
    Paper,
    ProjectPaper,
)
from app.models.research import ResearchProject, User
from app.services.retrieval.embeddings import CachedEmbeddingService, EmbeddingProviderError

_BENCHMARK_FIXTURE_PATH = (
    Path(__file__).resolve().parents[3] / "tests" / "fixtures" / "retrieval_eval_dataset.json"
)


def _doi_url(doi: str | None) -> str | None:
    return f"https://doi.org/{doi}" if doi else None


def _is_postgres_session(db: AsyncSession) -> bool:
    bind = getattr(db, "bind", None)
    dialect = getattr(bind, "dialect", None)
    return getattr(dialect, "name", "") == "postgresql"


class SemanticRetrievalService:
    """Orchestrates chunk embedding caching, pgvector similarity retrieval, and evidence grounding."""

    def __init__(
        self,
        *,
        settings: Settings,
        embedding_service: CachedEmbeddingService,
    ) -> None:
        self._settings = settings
        self._embeddings = embedding_service

    async def index_project_chunks(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        actor: User,
        paper_id: UUID | None = None,
        resegment_oversized: bool = True,
        force_reindex: bool = False,
    ) -> dict[str, Any]:
        """Generate and cache BGE-small embeddings for project (or paper) DocumentChunks."""
        link_stmt = select(ProjectPaper).where(ProjectPaper.project_id == project.id)
        if paper_id is not None:
            link_stmt = link_stmt.where(ProjectPaper.paper_id == paper_id)
        link_res = await db.execute(link_stmt)
        links = list(link_res.scalars().all())
        if paper_id is not None and not links:
            raise AppError(
                code="PROJECT_PAPER_NOT_FOUND",
                message="Paper is not attached to this research project.",
                status_code=status.HTTP_404_NOT_FOUND,
            )

        target_paper_ids = [link.paper_id for link in links]
        if not target_paper_ids:
            return {
                "project_id": project.id,
                "paper_id": paper_id,
                "papers_scanned": 0,
                "chunks_evaluated": 0,
                "chunks_embedded": 0,
                "chunks_skipped_cached": 0,
                "cache_hits": 0,
                "cache_misses": 0,
                "embedding_model": self._embeddings.model_id,
                "dimensions": self._embeddings.dimensions,
            }

        papers_res = await db.execute(select(Paper).where(Paper.id.in_(target_paper_ids)))
        papers_by_id = {p.id: p for p in papers_res.scalars().all()}

        chunks_evaluated = 0
        chunks_embedded = 0
        chunks_skipped = 0
        total_cache_hits = 0
        total_cache_misses = 0

        # Build reusable embedding map from existing chunks in this project by content_sha256
        reusable_by_sha: dict[str, list[float]] = {}
        chunks_by_paper: dict[UUID, list[DocumentChunk]] = {}
        for pid in target_paper_ids:
            c_res = await db.execute(
                select(DocumentChunk)
                .where(DocumentChunk.paper_id == pid)
                .order_by(DocumentChunk.chunk_index.asc())
            )
            paper_chunks = list(c_res.scalars().all())

            # Bootstrap abstract chunk if metadata-only paper has an abstract and zero chunks yet
            paper = papers_by_id.get(pid)
            if not paper_chunks and paper is not None and paper.abstract and paper.abstract.strip():
                records = chunk_scientific_text_for_embedding(
                    [
                        ParsedPage(
                            page_num=1,
                            text=f"Abstract\n{paper.abstract.strip()}",
                            char_count=len(paper.abstract),
                        )
                    ],
                    max_chunk_chars=self._settings.retrieval_chunk_max_chars,
                    overlap_chars=self._settings.retrieval_chunk_overlap_chars,
                    max_chunks=self._settings.pdf_max_chunks_per_job,
                )
                for rec in records:
                    new_row = DocumentChunk(
                        paper_id=pid,
                        page_num=rec.page_num,
                        chunk_index=rec.chunk_index,
                        section_title=rec.section_title,
                        content=rec.content,
                        content_sha256=rec.content_sha256,
                        token_count=rec.token_count,
                        embedding_model=self._embeddings.model_id,
                    )
                    db.add(new_row)
                    paper_chunks.append(new_row)
                await db.flush()

            # Resegment oversized chunks so all chunks fit inside BGE-small's 512-token limit
            if resegment_oversized and any(
                len(c.content) > self._settings.retrieval_chunk_max_chars for c in paper_chunks
            ):
                drafts = [
                    SectionChunkDraft(
                        page_num=c.page_num,
                        chunk_index=c.chunk_index,
                        section_title=c.section_title or "Body",
                        content=c.content,
                        token_count=c.token_count,
                    )
                    for c in paper_chunks
                ]
                rechunked = resegment_existing_chunks(
                    drafts,
                    max_chunk_chars=self._settings.retrieval_chunk_max_chars,
                    overlap_chars=self._settings.retrieval_chunk_overlap_chars,
                    max_chunks=max(self._settings.pdf_max_chunks_per_job * 2, len(drafts) * 2),
                )
                await db.execute(delete(DocumentChunk).where(DocumentChunk.paper_id == pid))
                await db.flush()
                paper_chunks = []
                for rec in rechunked:
                    new_row = DocumentChunk(
                        paper_id=pid,
                        page_num=rec.page_num,
                        chunk_index=rec.chunk_index,
                        section_title=rec.section_title,
                        content=rec.content,
                        content_sha256=rec.content_sha256,
                        token_count=rec.token_count,
                        embedding_model=self._embeddings.model_id,
                    )
                    db.add(new_row)
                    paper_chunks.append(new_row)
                await db.flush()

            chunks_by_paper[pid] = paper_chunks
            for chunk in paper_chunks:
                sha = chunk.content_sha256 or compute_text_sha256(chunk.content)
                chunk.content_sha256 = sha
                if (
                    not force_reindex
                    and chunk.embedding is not None
                    and len(chunk.embedding) == self._embeddings.dimensions
                    and chunk.embedding_model == self._embeddings.model_id
                ):
                    reusable_by_sha.setdefault(sha, list(chunk.embedding))

        chunks_needing_encode: list[DocumentChunk] = []
        for pid in target_paper_ids:
            for chunk in chunks_by_paper.get(pid, []):
                chunks_evaluated += 1
                sha = chunk.content_sha256 or compute_text_sha256(chunk.content)
                has_current = (
                    not force_reindex
                    and chunk.embedding is not None
                    and len(chunk.embedding) == self._embeddings.dimensions
                    and chunk.embedding_model == self._embeddings.model_id
                )
                if has_current:
                    chunks_skipped += 1
                    continue

                if not force_reindex and sha in reusable_by_sha:
                    chunk.embedding = list(reusable_by_sha[sha])
                    chunk.embedding_model = self._embeddings.model_id
                    chunks_skipped += 1
                    total_cache_hits += 1
                    continue

                chunks_needing_encode.append(chunk)

        if chunks_needing_encode:
            try:
                batch_res = self._embeddings.embed_passages(
                    [c.content for c in chunks_needing_encode]
                )
            except EmbeddingProviderError as exc:
                raise AppError(
                    code=exc.code,
                    message=exc.message,
                    status_code=exc.status_code,
                ) from exc

            total_cache_hits += batch_res.cache_hits
            total_cache_misses += batch_res.cache_misses
            for chunk, vec in zip(chunks_needing_encode, batch_res.vectors, strict=True):
                chunk.embedding = vec
                chunk.embedding_model = self._embeddings.model_id
                chunks_embedded += 1

        if chunks_embedded > 0:
            project.research_history = append_research_history(
                project.research_history,
                actor_id=actor.id,
                event_type="retrieval.indexed",
                summary=f"Indexed {chunks_embedded} scientific chunk(s) with {self._embeddings.model_id}.",
                changed_fields=["document_chunks"],
                details={
                    "paper_id": str(paper_id) if paper_id else None,
                    "chunks_embedded": chunks_embedded,
                    "chunks_skipped_cached": chunks_skipped,
                },
            )

        await db.commit()
        return {
            "project_id": project.id,
            "paper_id": paper_id,
            "papers_scanned": len(target_paper_ids),
            "chunks_evaluated": chunks_evaluated,
            "chunks_embedded": chunks_embedded,
            "chunks_skipped_cached": chunks_skipped,
            "cache_hits": total_cache_hits,
            "cache_misses": total_cache_misses,
            "embedding_model": self._embeddings.model_id,
            "dimensions": self._embeddings.dimensions,
        }

    async def retrieve_evidence(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        query: str,
        paper_id: UUID | None = None,
        section_titles: Sequence[str] = (),
        page_min: int | None = None,
        page_max: int | None = None,
        publication_year_min: int | None = None,
        publication_year_max: int | None = None,
        finding_categories: Sequence[str] = (),
        verification_statuses: Sequence[str] = (),
        top_k: int = 8,
        min_similarity: float = 0.25,
        deduplicate: bool = True,
        include_unverified_findings: bool = True,
    ) -> dict[str, Any]:
        """Search project-scoped pgvector chunks, hydrate findings & references, and rank honestly."""
        try:
            q_batch = self._embeddings.embed_queries([query])
        except EmbeddingProviderError as exc:
            raise AppError(
                code=exc.code,
                message=exc.message,
                status_code=exc.status_code,
            ) from exc

        query_vec = q_batch.vectors[0]
        query_cache_hit = q_batch.cache_hits > 0

        # Project isolation gate: ensure paper_id (if provided) belongs to THIS project
        link_stmt = select(ProjectPaper).where(ProjectPaper.project_id == project.id)
        if paper_id is not None:
            link_stmt = link_stmt.where(ProjectPaper.paper_id == paper_id)
        links = list((await db.execute(link_stmt)).scalars().all())
        if paper_id is not None and not links:
            raise AppError(
                code="PROJECT_PAPER_NOT_FOUND",
                message="Paper is not attached to this research project.",
                status_code=status.HTTP_404_NOT_FOUND,
            )

        project_paper_ids = [link.paper_id for link in links]
        if not project_paper_ids:
            return {
                "project_id": project.id,
                "query": query,
                "paper_id": paper_id,
                "top_k": top_k,
                "min_similarity": min_similarity,
                "embedding_model": self._embeddings.model_id,
                "query_cache_hit": query_cache_hit,
                "total_candidates_evaluated": 0,
                "duplicates_removed": 0,
                "results": [],
            }

        papers_res = await db.execute(select(Paper).where(Paper.id.in_(project_paper_ids)))
        papers_by_id = {p.id: p for p in papers_res.scalars().all()}

        # Apply publication year metadata filter safely
        filtered_paper_ids: list[UUID] = []
        for pid in project_paper_ids:
            paper = papers_by_id.get(pid)
            if paper is None:
                continue
            if publication_year_min is not None and (
                paper.publication_year is None or paper.publication_year < publication_year_min
            ):
                continue
            if publication_year_max is not None and (
                paper.publication_year is None or paper.publication_year > publication_year_max
            ):
                continue
            filtered_paper_ids.append(pid)

        if not filtered_paper_ids:
            return {
                "project_id": project.id,
                "query": query,
                "paper_id": paper_id,
                "top_k": top_k,
                "min_similarity": min_similarity,
                "embedding_model": self._embeddings.model_id,
                "query_cache_hit": query_cache_hit,
                "total_candidates_evaluated": 0,
                "duplicates_removed": 0,
                "results": [],
            }

        section_set = {s.lower() for s in section_titles}
        candidate_rows: list[tuple[DocumentChunk, float]] = []

        if _is_postgres_session(db):
            # Parameterized SQLAlchemy pgvector cosine distance query strictly joined to ProjectPaper
            distance_expr = DocumentChunk.embedding.cosine_distance(query_vec)
            stmt = (
                select(DocumentChunk, (1.0 - distance_expr).label("similarity"))
                .join(ProjectPaper, ProjectPaper.paper_id == DocumentChunk.paper_id)
                .join(Paper, Paper.id == DocumentChunk.paper_id)
                .where(
                    ProjectPaper.project_id == project.id,
                    DocumentChunk.paper_id.in_(filtered_paper_ids),
                    DocumentChunk.embedding.is_not(None),
                )
            )
            if section_titles:
                stmt = stmt.where(DocumentChunk.section_title.in_(list(section_titles)))
            if page_min is not None:
                stmt = stmt.where(DocumentChunk.page_num >= page_min)
            if page_max is not None:
                stmt = stmt.where(DocumentChunk.page_num <= page_max)
            stmt = stmt.order_by(distance_expr.asc()).limit(max(top_k * 4, 32))
            rows = (await db.execute(stmt)).all()
            for chunk, sim in rows:
                sim_val = float(sim or 0.0)
                if sim_val >= min_similarity:
                    candidate_rows.append((chunk, sim_val))
        else:
            # Test / non-Postgres path computing exact cosine similarity on persisted vectors
            all_chunks: list[DocumentChunk] = []
            for pid in filtered_paper_ids:
                c_res = await db.execute(
                    select(DocumentChunk)
                    .where(DocumentChunk.paper_id == pid)
                    .order_by(DocumentChunk.chunk_index.asc())
                )
                all_chunks.extend(c_res.scalars().all())

            for chunk in all_chunks:
                if chunk.embedding is None:
                    continue
                if section_set and (chunk.section_title or "").lower() not in section_set:
                    continue
                if page_min is not None and chunk.page_num < page_min:
                    continue
                if page_max is not None and chunk.page_num > page_max:
                    continue
                sim_val = cosine_similarity(query_vec, list(chunk.embedding))
                if sim_val >= min_similarity:
                    candidate_rows.append((chunk, sim_val))

        if not candidate_rows:
            await db.commit()
            return {
                "project_id": project.id,
                "query": query,
                "paper_id": paper_id,
                "top_k": top_k,
                "min_similarity": min_similarity,
                "embedding_model": self._embeddings.model_id,
                "query_cache_hit": query_cache_hit,
                "total_candidates_evaluated": 0,
                "duplicates_removed": 0,
                "results": [],
            }

        # Hydrate findings & evidence references strictly within project_id
        findings_res = await db.execute(
            select(ExtractedFinding).where(ExtractedFinding.project_id == project.id)
        )
        all_project_findings = list(findings_res.scalars().all())

        cat_filter = {c.lower() for c in finding_categories}
        status_filter = {v.lower() for v in verification_statuses}

        filtered_findings: list[ExtractedFinding] = []
        for f in all_project_findings:
            if not include_unverified_findings and f.verification_status != "approved":
                continue
            if cat_filter and f.category.lower() not in cat_filter:
                continue
            if status_filter and f.verification_status.lower() not in status_filter:
                continue
            filtered_findings.append(f)

        findings_by_chunk: dict[UUID, list[ExtractedFinding]] = {}
        findings_by_paper_page: dict[tuple[UUID, int], list[ExtractedFinding]] = {}
        relevant_finding_ids: set[UUID] = set()
        for f in filtered_findings:
            if f.chunk_id is not None:
                findings_by_chunk.setdefault(f.chunk_id, []).append(f)
            if f.page_num is not None:
                findings_by_paper_page.setdefault((f.paper_id, f.page_num), []).append(f)
            relevant_finding_ids.add(f.id)

        refs_by_finding: dict[UUID, list[EvidenceReference]] = {}
        if relevant_finding_ids:
            refs_res = await db.execute(
                select(EvidenceReference).where(EvidenceReference.project_id == project.id)
            )
            for ref in refs_res.scalars().all():
                if ref.finding_id is not None and ref.finding_id in relevant_finding_ids:
                    refs_by_finding.setdefault(ref.finding_id, []).append(ref)

        ranked_candidates: list[RankedEvidenceCandidate] = []
        for chunk, sem_score in candidate_rows:
            paper = papers_by_id.get(chunk.paper_id)
            if paper is None:
                continue

            # Associate direct chunk findings plus same-page findings (without duplicates)
            linked_map: dict[UUID, ExtractedFinding] = {}
            for f in findings_by_chunk.get(chunk.id, []):
                linked_map[f.id] = f
            for f in findings_by_paper_page.get((chunk.paper_id, chunk.page_num), []):
                linked_map.setdefault(f.id, f)
            linked_findings = list(linked_map.values())

            # If caller requested specific finding category/verification filters, keep chunks matching them
            if (cat_filter or status_filter) and not linked_findings:
                continue

            linked_refs: list[EvidenceReference] = []
            seen_ref_ids: set[UUID] = set()
            for f in linked_findings:
                for ref in refs_by_finding.get(f.id, []):
                    if ref.id not in seen_ref_ids:
                        seen_ref_ids.add(ref.id)
                        linked_refs.append(ref)

            approved_count = sum(1 for f in linked_findings if f.verification_status == "approved")
            breakdown = compute_source_aware_rank(
                semantic_score=sem_score,
                query=query,
                content=chunk.content,
                paper_title=paper.title,
                section_title=chunk.section_title,
                doi=paper.doi,
                approved_findings_count=approved_count,
                total_findings_count=len(linked_findings),
            )
            sha = chunk.content_sha256 or compute_text_sha256(chunk.content)
            ranked_candidates.append(
                RankedEvidenceCandidate(
                    chunk_id=str(chunk.id),
                    paper_id=str(paper.id),
                    paper_title=paper.title,
                    doi=paper.doi,
                    publication_year=paper.publication_year,
                    source_provider=paper.source_provider,
                    page_num=chunk.page_num,
                    section_title=chunk.section_title or "Body",
                    content=chunk.content,
                    content_sha256=sha,
                    semantic_score=breakdown.semantic_score,
                    retrieval_score=breakdown.retrieval_score,
                    breakdown=breakdown,
                    approved_findings_count=approved_count,
                    total_findings_count=len(linked_findings),
                    payload={
                        "chunk": chunk,
                        "paper": paper,
                        "findings": linked_findings,
                        "refs": linked_refs,
                    },
                )
            )

        if deduplicate:
            deduped, removed = deduplicate_evidence_candidates(ranked_candidates)
        else:
            deduped = sorted(
                ranked_candidates,
                key=lambda c: (c.retrieval_score, c.semantic_score),
                reverse=True,
            )
            removed = 0

        final_items = deduped[:top_k]
        await db.commit()

        results_payload: list[dict[str, Any]] = []
        for item in final_items:
            chunk = item.payload["chunk"]
            paper = item.payload["paper"]
            linked_findings = item.payload["findings"]
            linked_refs = item.payload["refs"]

            results_payload.append(
                {
                    "chunk_id": chunk.id,
                    "relevant_text": chunk.content,
                    "page_num": chunk.page_num,
                    "chunk_index": chunk.chunk_index,
                    "section_title": item.section_title,
                    "source_paper": {
                        "paper_id": paper.id,
                        "title": paper.title,
                        "doi": paper.doi,
                        "doi_url": _doi_url(paper.doi),
                        "authors": list(paper.authors or []),
                        "publication_year": paper.publication_year,
                        "publication_date": paper.publication_date,
                        "venue": paper.venue,
                        "source_provider": paper.source_provider,
                    },
                    "doi": paper.doi,
                    "semantic_score": item.semantic_score,
                    "retrieval_score": item.retrieval_score,
                    "score_breakdown": {
                        "semantic_score": item.breakdown.semantic_score,
                        "lexical_score": item.breakdown.lexical_score,
                        "source_bonus": item.breakdown.source_bonus,
                        "section_adjustment": item.breakdown.section_adjustment,
                        "retrieval_score": item.breakdown.retrieval_score,
                    },
                    "extracted_findings": [
                        {
                            "id": f.id,
                            "category": f.category,
                            "finding_text": f.finding_text,
                            "extracted_value": f.extracted_value,
                            "unit": f.unit,
                            "page_num": f.page_num,
                            "section_title": f.section_title,
                            "evidence_text": f.evidence_text,
                            "evidence_type": (
                                f.evidence_type.value
                                if hasattr(f.evidence_type, "value")
                                else str(f.evidence_type)
                            ),
                            "is_ai_interpretation": bool(
                                (f.structured_data or {}).get("is_ai_interpretation")
                                or f.category == "ai_interpretation"
                            ),
                            "confidence": float(f.confidence) if f.confidence is not None else None,
                            "verification_status": f.verification_status,
                            "uncertainty_note": f.uncertainty_note,
                        }
                        for f in linked_findings
                    ],
                    "evidence_references": [
                        {
                            "id": ref.id,
                            "hypothesis_id": ref.hypothesis_id,
                            "finding_id": ref.finding_id,
                            "target_type": ref.target_type,
                            "support_stance": ref.support_stance,
                            "rationale": ref.rationale,
                            "created_at": ref.created_at,
                        }
                        for ref in linked_refs
                    ],
                    "embedding_model": chunk.embedding_model,
                    "duplicate_sources_count": item.duplicate_sources_count,
                }
            )

        return {
            "project_id": project.id,
            "query": query,
            "paper_id": paper_id,
            "top_k": top_k,
            "min_similarity": min_similarity,
            "embedding_model": self._embeddings.model_id,
            "query_cache_hit": query_cache_hit,
            "total_candidates_evaluated": len(ranked_candidates),
            "duplicates_removed": removed,
            "results": results_payload,
        }

    def run_benchmark_evaluation(
        self,
        *,
        k_values: Sequence[int] = (1, 3, 5),
        fixture_path: Path | None = None,
    ) -> RetrievalEvaluationReport:
        """Evaluate active embedding + source-aware ranking against the reproducible dataset."""
        path = fixture_path or _BENCHMARK_FIXTURE_PATH
        raw = json.loads(path.read_text(encoding="utf-8"))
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

        try:
            doc_vecs = self._embeddings.embed_passages([doc.content for doc in corpus]).vectors
        except EmbeddingProviderError as exc:
            raise AppError(
                code=exc.code,
                message=exc.message,
                status_code=exc.status_code,
            ) from exc

        doc_vec_map = {doc.doc_id: vec for doc, vec in zip(corpus, doc_vecs, strict=True)}

        def rank_fn(query_text: str, docs: Sequence[EvaluationCorpusDoc], limit: int) -> list[str]:
            try:
                q_vec = self._embeddings.embed_queries([query_text]).vectors[0]
            except EmbeddingProviderError as exc:
                raise AppError(
                    code=exc.code,
                    message=exc.message,
                    status_code=exc.status_code,
                ) from exc

            scored: list[tuple[float, str]] = []
            for d in docs:
                sem = max(0.0, cosine_similarity(q_vec, doc_vec_map[d.doc_id]))
                breakdown = compute_source_aware_rank(
                    semantic_score=sem,
                    query=query_text,
                    content=d.content,
                    paper_title=d.paper_title,
                    section_title=d.section_title,
                    doi=d.doi,
                )
                scored.append((breakdown.retrieval_score, d.doc_id))
            scored.sort(reverse=True)
            return [doc_id for _, doc_id in scored[:limit]]

        return evaluate_retrieval_benchmark(
            dataset_name=raw["dataset_name"],
            corpus=corpus,
            queries=queries,
            rank_query_fn=rank_fn,
            k_values=k_values,
        )
