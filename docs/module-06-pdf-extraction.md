# Module 06 — PDF Processing & Scientific Information Extraction

## Overview

Module 06 implements LABGENIUS's provenance-tracked scientific PDF upload, parsing, structured Gemini extraction, checkpointed job reliability, and researcher verification workflow.

## Architecture & Safeguards

1. **Upload Validation & Private Supabase Storage (`app/core/upload_security.py`, `app/services/documents/storage.py`)**
   - Enforces `.pdf` filename sanitization, `application/pdf` MIME type allowlist, `%PDF-` magic header check, bounded file size (`MAX_UPLOAD_SIZE_BYTES`), and SHA-256 deduplication.
   - Uploads raw files to private Supabase Storage under `{owner_id}/{project_id}/{sha256}_{filename}` using the caller's authenticated Bearer JWT without exposing `SUPABASE_SERVICE_ROLE_KEY`.

2. **PyMuPDF Parsing & Honest Classification (`app/services/documents/pdf_parser.py`, `app/core/pdf_utils.py`)**
   - Extracts page-bounded text (`page_num` 1-indexed) and image counts via `fitz` (`pymupdf`) up to `PDF_MAX_PAGES` and `PDF_MAX_CHUNKS_PER_JOB`.
   - Explicitly classifies scanned/image-only PDFs as `scanned_no_ocr` (`ocr_supported: false`) and rejects encrypted or corrupted files honestly without fabricating OCR capabilities.

3. **Prompt Injection Defense & Provider-Abstracted Gemini Extraction (`app/services/documents/extractor.py`)**
   - Strips control/zero-width characters, flags instruction-override/delimiter-injection patterns in `document_jobs.checkpoint`, and encloses all PDF text inside `<UNTRUSTED_DOCUMENT_CONTENT>` tags.
   - Calls Gemini behind `ScientificExtractionProvider` (`google-genai` in FastAPI backend; `@google/genai` `ai.interactions.create` on server in preview), enforcing strict Pydantic JSON validation (`GeminiExtractionBatchOutput`).
   - Normalizes missing/unspecified fields (`"N/A"`, `"not reported"`, etc.) to `null`, clears ungrounded numeric values absent from cited page/evidence text, and distinguishes `is_ai_interpretation` (`evidence_type = ai_interpreted`) from direct source claims.

4. **Checkpointed Database Jobs & Verification (`app/services/documents/pipeline.py`, `app/api/v1/documents.py`)**
   - Uses `document_jobs` (`idempotency_key`, `attempt`, `max_attempts`, `progress_pct`, `checkpoint`, `error_detail`) so duplicate uploads reuse existing work and transient errors enter `retry_wait` for checkpointed resumption.
   - Researchers inspect page chunks side-by-side in `DocumentExtractionWorkbench` and approve or reject findings via `PATCH /api/v1/projects/{project_id}/findings/{finding_id}/verify`.
