"""Resumable, idempotent, checkpointed Module 06 PDF processing pipeline."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import AppError
from app.core.pdf_utils import (
    ParsedPage,
    SectionChunkDraft,
    batch_chunks_for_extraction,
    build_section_chunks,
    verify_finding_grounding,
)
from app.core.retrieval_utils import compute_text_sha256
from app.core.schema_validation import append_research_history
from app.models.enums import EvidenceType, JobStatus
from app.models.literature import (
    DocumentChunk,
    DocumentJob,
    ExtractedFinding,
    Paper,
    ProjectPaper,
)
from app.models.research import ResearchProject, User
from app.services.documents.extractor import (
    ExtractionProviderError,
    ScientificExtractionProvider,
)
from app.services.documents.pdf_parser import PDFParseError, PDFParserProtocol
from app.services.documents.storage import DocumentStorageProtocol, StorageError


def _chunk_rows_to_drafts(chunks: list[DocumentChunk]) -> list[SectionChunkDraft]:
    return [
        SectionChunkDraft(
            page_num=c.page_num,
            chunk_index=c.chunk_index,
            section_title=c.section_title or "Body",
            content=c.content,
            token_count=c.token_count,
        )
        for c in chunks
    ]


class DocumentProcessingService:
    """Orchestrates validated PDF storage, PyMuPDF parsing, Gemini extraction, and DB checkpoints."""

    def __init__(
        self,
        *,
        settings: Settings,
        storage: DocumentStorageProtocol,
        parser: PDFParserProtocol,
        extractor: ScientificExtractionProvider,
    ) -> None:
        self._settings = settings
        self._storage = storage
        self._parser = parser
        self._extractor = extractor

    async def process_uploaded_pdf(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        actor: User,
        access_token: str,
        filename: str,
        mime_type: str,
        payload: bytes,
        sha256: str,
        title: str | None = None,
        doi: str | None = None,
        idempotency_key: str | None = None,
        process_immediately: bool = True,
        force_reprocess: bool = False,
    ) -> tuple[Paper, DocumentJob, bool, bool, int]:
        """Store PDF, create/reuse Paper + DocumentJob idempotently, and run bounded pipeline."""
        resolved_title = (title or filename.rsplit(".", 1)[0]).strip()[:500] or "Untitled PDF"

        existing_paper_res = await db.execute(
            select(Paper).where(Paper.uploaded_by == actor.id, Paper.sha256 == sha256)
        )
        paper = existing_paper_res.scalar_one_or_none()
        duplicate_paper_reused = paper is not None

        if paper is None:
            stored = await self._upload_to_storage(
                owner_id=actor.id,
                project_id=project.id,
                sha256=sha256,
                filename=filename,
                payload=payload,
                access_token=access_token,
            )
            paper = Paper(
                uploaded_by=actor.id,
                title=resolved_title,
                authors=[],
                doi=doi,
                source_provider="researcher_upload",
                storage_path=stored.object_path,
                mime_type=mime_type,
                file_size_bytes=stored.size_bytes,
                sha256=sha256,
                ingest_status="uploaded",
            )
            db.add(paper)
            await db.flush()
        else:
            if not paper.storage_path:
                stored = await self._upload_to_storage(
                    owner_id=actor.id,
                    project_id=project.id,
                    sha256=sha256,
                    filename=filename,
                    payload=payload,
                    access_token=access_token,
                )
                paper.storage_path = stored.object_path
                paper.mime_type = mime_type
                paper.file_size_bytes = stored.size_bytes
                await db.flush()

        # Ensure ProjectPaper link exists cleanly
        link_res = await db.execute(
            select(ProjectPaper).where(
                ProjectPaper.project_id == project.id,
                ProjectPaper.paper_id == paper.id,
            )
        )
        if link_res.scalar_one_or_none() is None:
            db.add(
                ProjectPaper(
                    project_id=project.id,
                    paper_id=paper.id,
                    added_by=actor.id,
                )
            )
            project.research_history = append_research_history(
                project.research_history,
                actor_id=actor.id,
                event_type="document.uploaded",
                summary=f"Uploaded PDF '{paper.title[:80]}' for scientific extraction.",
                changed_fields=["project_papers"],
                details={"paper_id": str(paper.id), "sha256": paper.sha256[:12]},
            )
            await db.flush()

        resolved_key = (idempotency_key or f"pdf-extract:{paper.sha256}").strip()[:128]
        existing_job_res = await db.execute(
            select(DocumentJob).where(
                DocumentJob.project_id == project.id,
                DocumentJob.paper_id == paper.id,
                DocumentJob.idempotency_key == resolved_key,
            )
        )
        job = existing_job_res.scalar_one_or_none()

        if job is not None and not force_reprocess:
            # Idempotent return when active, retry_wait, or already succeeded
            if job.status in (JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.SUCCEEDED, JobStatus.RETRY_WAIT):
                await db.commit()
                await db.refresh(paper)
                await db.refresh(job)
                return paper, job, duplicate_paper_reused, True, 0

        if job is None:
            job = DocumentJob(
                project_id=project.id,
                paper_id=paper.id,
                created_by=actor.id,
                job_type="pdf_scientific_extraction",
                idempotency_key=resolved_key,
                status=JobStatus.QUEUED,
                parser_engine=self._parser.parser_engine,
                attempt=0,
                max_attempts=self._settings.pdf_job_max_attempts,
                progress_pct=15,
                checkpoint={
                    "stage": "uploaded_to_storage",
                    "storage_path": paper.storage_path,
                    "ocr_supported": False,
                    "batches_completed": 0,
                    "batches_total": 0,
                    "findings_count": 0,
                },
            )
            db.add(job)
            await db.flush()
        else:
            # force_reprocess resets job cleanly for a fresh execution
            job.status = JobStatus.QUEUED
            job.attempt = 0
            job.error_detail = None
            job.completed_at = None
            job.progress_pct = 15
            job.checkpoint = {
                "stage": "uploaded_to_storage",
                "storage_path": paper.storage_path,
                "ocr_supported": False,
                "batches_completed": 0,
                "batches_total": 0,
                "findings_count": 0,
            }
            await db.flush()

        findings_created = 0
        if process_immediately:
            findings_created = await self.run_job(
                db,
                job=job,
                paper=paper,
                project=project,
                actor=actor,
                access_token=access_token,
                in_memory_payload=payload,
                clear_existing_findings=force_reprocess,
            )
        else:
            await db.commit()

        await db.refresh(paper)
        await db.refresh(job)
        return paper, job, duplicate_paper_reused, False, findings_created

    async def _upload_to_storage(
        self,
        *,
        owner_id: UUID,
        project_id: UUID,
        sha256: str,
        filename: str,
        payload: bytes,
        access_token: str,
    ) -> Any:
        try:
            return await self._storage.upload_pdf(
                owner_id=owner_id,
                project_id=project_id,
                sha256=sha256,
                filename=filename,
                payload=payload,
                access_token=access_token,
            )
        except StorageError as exc:
            status_code = 503 if exc.retryable else 502
            raise AppError(
                code=exc.code,
                message=exc.message,
                status_code=status_code,
                details={"retryable": exc.retryable},
            ) from exc

    async def run_job(
        self,
        db: AsyncSession,
        *,
        job: DocumentJob,
        paper: Paper,
        project: ResearchProject,
        actor: User,
        access_token: str,
        in_memory_payload: bytes | None = None,
        clear_existing_findings: bool = False,
    ) -> int:
        """Execute or resume a DocumentJob from its persisted DB checkpoint."""
        if job.status == JobStatus.SUCCEEDED and not clear_existing_findings:
            return 0
        if job.attempt >= job.max_attempts and job.status == JobStatus.FAILED:
            raise AppError(
                code="JOB_MAX_ATTEMPTS_EXCEEDED",
                message=f"Job exhausted all {job.max_attempts} processing attempts.",
                status_code=409,
                details={"attempt": job.attempt, "max_attempts": job.max_attempts},
            )

        now = datetime.now(tz=UTC)
        job.status = JobStatus.RUNNING
        job.attempt += 1
        job.started_at = job.started_at or now
        job.error_detail = None
        checkpoint = dict(job.checkpoint or {})
        checkpoint.setdefault("ocr_supported", False)
        job.checkpoint = checkpoint
        await db.flush()

        findings_created = 0
        try:
            # Stage 1 -> 2: Parse PDF into page-bounded DocumentChunks if not yet parsed
            chunk_res = await db.execute(
                select(DocumentChunk)
                .where(DocumentChunk.paper_id == paper.id)
                .order_by(DocumentChunk.chunk_index.asc())
            )
            existing_chunks = list(chunk_res.scalars().all())

            if not existing_chunks or clear_existing_findings:
                pdf_bytes = in_memory_payload
                if pdf_bytes is None:
                    if not paper.storage_path:
                        raise StorageError(
                            code="MISSING_STORAGE_PATH",
                            message="Paper has no stored PDF path to resume processing.",
                            retryable=False,
                        )
                    pdf_bytes = await self._storage.download_pdf(
                        object_path=paper.storage_path,
                        access_token=access_token,
                    )

                raw_pages, total_pages = self._parser.extract_pages(
                    pdf_bytes,
                    max_pages=self._settings.pdf_max_pages,
                )
                report = build_section_chunks(
                    raw_pages,
                    parser_engine=self._parser.parser_engine,
                    total_pages_in_pdf=total_pages,
                    max_pages=self._settings.pdf_max_pages,
                    max_chunks=self._settings.pdf_max_chunks_per_job,
                )
                paper.page_count = report.total_pages
                paper.ocr_status = (
                    "not_implemented_scanned"
                    if report.status == "scanned_no_ocr"
                    else "not_needed"
                )

                if report.status in ("scanned_no_ocr", "malformed"):
                    paper.ingest_status = report.status
                    checkpoint.update(
                        {
                            "stage": "pdf_classification_failed",
                            "pdf_status": report.status,
                            "total_pages": report.total_pages,
                            "processed_pages": report.processed_pages,
                            "ocr_supported": False,
                            "ocr_note": report.diagnostic_message,
                            "empty_pages": list(report.empty_pages),
                        }
                    )
                    raise PDFParseError(
                        code="SCANNED_PDF_OCR_NOT_IMPLEMENTED"
                        if report.status == "scanned_no_ocr"
                        else "MALFORMED_PDF_UNREADABLE",
                        message=report.diagnostic_message,
                        pdf_status=report.status,
                        retryable=False,
                    )

                if clear_existing_findings and existing_chunks:
                    await db.execute(delete(DocumentChunk).where(DocumentChunk.paper_id == paper.id))
                    await db.flush()

                existing_chunks = []
                for draft in report.chunks:
                    chunk_row = DocumentChunk(
                        paper_id=paper.id,
                        page_num=draft.page_num,
                        chunk_index=draft.chunk_index,
                        section_title=draft.section_title,
                        content=draft.content,
                        content_sha256=compute_text_sha256(draft.content),
                        token_count=draft.token_count,
                        bbox_json={"injection_signals": list(draft.injection_signals)}
                        if draft.injection_signals
                        else None,
                    )
                    db.add(chunk_row)
                    existing_chunks.append(chunk_row)
                await db.flush()

                checkpoint.update(
                    {
                        "stage": "sections_identified",
                        "pdf_status": report.status,
                        "total_pages": report.total_pages,
                        "processed_pages": report.processed_pages,
                        "truncated": report.truncated,
                        "chunks_created": len(existing_chunks),
                        "sections_detected": list(report.sections_detected),
                        "ocr_supported": False,
                        "ocr_note": report.diagnostic_message,
                        "injection_signals_detected": list(report.injection_signals_detected),
                        "empty_pages": list(report.empty_pages),
                    }
                )
                job.checkpoint = checkpoint
                job.progress_pct = 55
                await db.flush()

            if clear_existing_findings:
                await db.execute(
                    delete(ExtractedFinding).where(
                        ExtractedFinding.project_id == project.id,
                        ExtractedFinding.paper_id == paper.id,
                    )
                )
                checkpoint["batches_completed"] = 0
                checkpoint["findings_count"] = 0
                await db.flush()

            # Build per-page text lookup for grounding verification
            pages_by_num: dict[int, str] = {}
            chunk_id_by_page_section: dict[tuple[int, str], UUID] = {}
            chunk_id_by_page: dict[int, UUID] = {}
            for chunk_row in existing_chunks:
                pages_by_num[chunk_row.page_num] = (
                    f"{pages_by_num.get(chunk_row.page_num, '')}\n{chunk_row.content}".strip()
                )
                chunk_id_by_page.setdefault(chunk_row.page_num, chunk_row.id)
                chunk_id_by_page_section.setdefault(
                    (chunk_row.page_num, (chunk_row.section_title or "Body").lower()),
                    chunk_row.id,
                )

            drafts = _chunk_rows_to_drafts(existing_chunks)
            batches = batch_chunks_for_extraction(
                drafts,
                max_chars_per_batch=self._settings.pdf_max_chars_per_batch,
            )
            total_batches = len(batches)
            batches_completed = int(checkpoint.get("batches_completed", 0))
            checkpoint["batches_total"] = total_batches
            checkpoint["gemini_model"] = self._extractor.model_name
            checkpoint["stage"] = "gemini_extracting"
            job.checkpoint = checkpoint
            await db.flush()

            valid_pages = set(pages_by_num.keys())
            existing_findings_count = int(checkpoint.get("findings_count", 0))

            for batch_idx in range(batches_completed, total_batches):
                batch = batches[batch_idx]
                batch_output = await self._extractor.extract_from_chunks(
                    chunks=batch,
                    paper_title=paper.title,
                )
                fallback_page = batch[0].page_num

                for item in batch_output.findings:
                    cited_page = item.page_num if item.page_num in valid_pages else fallback_page
                    page_adjusted_note = (
                        None
                        if item.page_num in valid_pages
                        else f"Provider cited out-of-range page {item.page_num}; anchored to page {cited_page}."
                    )
                    combined_uncertainty = " ".join(
                        p for p in (item.uncertainty_note, page_adjusted_note) if p
                    ) or None

                    grounded = verify_finding_grounding(
                        category=item.category,
                        finding_text=item.finding_text,
                        evidence_text=item.evidence_text,
                        extracted_value=item.extracted_value,
                        unit=item.unit,
                        page_num=cited_page,
                        pages_by_num=pages_by_num,
                        is_ai_interpretation=item.is_ai_interpretation,
                        confidence=item.confidence,
                        uncertainty_note=combined_uncertainty,
                    )

                    matched_chunk_id = chunk_id_by_page_section.get(
                        (cited_page, item.section_title.lower())
                    ) or chunk_id_by_page.get(cited_page)

                    conf_val = grounded["confidence"]
                    conf_dec = Decimal(f"{conf_val:.3f}") if conf_val is not None else None

                    finding = ExtractedFinding(
                        project_id=project.id,
                        paper_id=paper.id,
                        chunk_id=matched_chunk_id,
                        job_id=job.id,
                        category=grounded["category"],
                        page_num=cited_page,
                        section_title=item.section_title,
                        evidence_text=grounded["evidence_text"],
                        extracted_value=grounded["extracted_value"],
                        unit=grounded["unit"],
                        uncertainty_note=grounded["uncertainty_note"],
                        finding_text=grounded["finding_text"],
                        structured_data={
                            "category": grounded["category"],
                            "extracted_value": grounded["extracted_value"],
                            "unit": grounded["unit"],
                            "page_num": cited_page,
                            "section_title": item.section_title,
                            "evidence_text": grounded["evidence_text"],
                            "quote_verified": grounded["quote_verified"],
                            "is_ai_interpretation": grounded["is_ai_interpretation"],
                            "claim_nature": grounded["claim_nature"],
                            "structured_fields": item.structured_fields,
                            "provider": self._extractor.provider_name,
                            "model": self._extractor.model_name,
                        },
                        evidence_type=EvidenceType.AI_INTERPRETED,
                        confidence=conf_dec,
                        verification_status="pending",
                    )
                    db.add(finding)
                    findings_created += 1
                    existing_findings_count += 1

                checkpoint["batches_completed"] = batch_idx + 1
                checkpoint["findings_count"] = existing_findings_count
                job.checkpoint = checkpoint
                job.progress_pct = 55 + int(40 * ((batch_idx + 1) / max(1, total_batches)))
                await db.flush()

            job.status = JobStatus.SUCCEEDED
            job.progress_pct = 100
            job.completed_at = datetime.now(tz=UTC)
            checkpoint["stage"] = "validated_and_stored"
            job.checkpoint = checkpoint
            paper.ingest_status = (
                "partial_extracted"
                if checkpoint.get("pdf_status") == "incomplete"
                else "extracted"
            )
            project.research_history = append_research_history(
                project.research_history,
                actor_id=actor.id,
                event_type="document.extracted",
                summary=f"Extracted {findings_created} provenance-tracked finding(s) from '{paper.title[:80]}'.",
                changed_fields=["extracted_findings", "document_jobs"],
                details={
                    "paper_id": str(paper.id),
                    "job_id": str(job.id),
                    "findings_created": findings_created,
                },
            )
            await db.commit()
            return findings_created

        except (PDFParseError, StorageError, ExtractionProviderError) as exc:
            retryable = bool(exc.retryable and job.attempt < job.max_attempts)
            job.status = JobStatus.RETRY_WAIT if retryable else JobStatus.FAILED
            job.error_detail = {
                "code": exc.code,
                "message": exc.message,
                "retryable": exc.retryable,
                "stage": checkpoint.get("stage", "unknown"),
                "attempt": job.attempt,
                "max_attempts": job.max_attempts,
                "ocr_supported": False,
            }
            if isinstance(exc, PDFParseError):
                paper.ingest_status = exc.pdf_status
                if exc.pdf_status == "scanned_no_ocr":
                    paper.ocr_status = "not_implemented_scanned"
            elif not retryable:
                paper.ingest_status = "failed"
            job.checkpoint = checkpoint
            await db.commit()
            return findings_created
