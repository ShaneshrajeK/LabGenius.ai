export interface Module06EndpointDoc {
  method: "GET" | "POST" | "PATCH";
  path: string;
  authz: string;
  detail: string;
}

export interface Module06FileDoc {
  path: string;
  layer: string;
  role: string;
}

export const MODULE_06_ENDPOINTS: Module06EndpointDoc[] = [
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/documents/upload",
    authz: "Owner / Researcher",
    detail:
      "Validates PDF MIME/magic bytes/size, stores in private Supabase Storage, creates idempotent DocumentJob, extracts pages with PyMuPDF and Gemini.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/papers/{paper_id}/extract",
    authz: "Owner / Researcher",
    detail: "Triggers or reuses idempotent PDF extraction job on a stored project paper.",
  },
  {
    method: "GET",
    path: "/api/v1/projects/{project_id}/documents/jobs",
    authz: "Project Read",
    detail: "Lists database-backed document jobs with stage checkpoints, progress_pct, and OCR diagnostics.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/documents/jobs/{job_id}/retry",
    authz: "Owner / Researcher",
    detail: "Resumes retryable failed/retry_wait jobs from last completed stage/batch checkpoint.",
  },
  {
    method: "GET",
    path: "/api/v1/projects/{project_id}/papers/{paper_id}/chunks",
    authz: "Project Read",
    detail: "Returns page-bounded section chunks for side-by-side Evidence Viewer inspection.",
  },
  {
    method: "GET",
    path: "/api/v1/projects/{project_id}/findings",
    authz: "Project Read",
    detail: "Lists extracted findings with paper_id, page_num, section, evidence_text, value, unit, and verification status.",
  },
  {
    method: "PATCH",
    path: "/api/v1/projects/{project_id}/findings/{finding_id}/verify",
    authz: "Owner / Researcher",
    detail: "Approves or rejects extracted findings while preserving AI-interpretation vs source-claim distinction.",
  },
];

export const MODULE_06_FILES: Module06FileDoc[] = [
  {
    path: "backend/alembic/versions/0005_module_06_pdf_extraction.py",
    layer: "Database",
    role: "Additive migration extending papers, document_jobs, and extracted_findings with provenance & job progress columns.",
  },
  {
    path: "backend/app/core/pdf_utils.py",
    layer: "Pure Core",
    role: "Scanned/incomplete/malformed classification (ocr_supported=False), section detection, prompt-injection isolation, grounding verification.",
  },
  {
    path: "backend/app/services/documents/storage.py",
    layer: "Storage Adapter",
    role: "Supabase Storage REST upload/download using authenticated user Bearer JWT without service-role credentials.",
  },
  {
    path: "backend/app/services/documents/pdf_parser.py",
    layer: "PDF Parser",
    role: "PyMuPDF (fitz) page-boundary extractor detecting encrypted, empty, and scanned documents honestly.",
  },
  {
    path: "backend/app/services/documents/extractor.py",
    layer: "AI Provider",
    role: "Server-side Gemini structured JSON extraction behind ScientificExtractionProvider abstraction.",
  },
  {
    path: "backend/app/services/documents/pipeline.py",
    layer: "Job Pipeline",
    role: "Idempotent, checkpoint-resumable DocumentJob runner with bounded batches and retry handling.",
  },
  {
    path: "backend/app/api/v1/documents.py",
    layer: "API Routes",
    role: "Versioned endpoints for upload, extraction, job telemetry/retry, chunks, and researcher verification.",
  },
  {
    path: "frontend/src/components/documents/DocumentExtractionWorkbench.tsx",
    layer: "Next.js UI",
    role: "Upload form, job progress bars, extraction review table, approval/rejection, and page-level evidence viewer.",
  },
];
