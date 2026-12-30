import { getPublicEnv } from "./env";
import type { ExperimentSchemaConfig } from "./schema-validation";

export type {
  ConstraintType,
  ExperimentalConstraintSpec,
  ExperimentSchemaConfig,
  ExperimentVariableSpec,
  VariableRole,
  VariableType,
} from "./schema-validation";

export interface ResponseMeta {
  request_id: string;
  evidence_types: string[];
}

export interface ApiEnvelope<T> {
  data: T;
  meta: ResponseMeta;
}

export interface ApiErrorDetail {
  code: string;
  message: string;
  details: Record<string, unknown>;
  request_id: string;
}

export interface ErrorEnvelope {
  error: ApiErrorDetail;
}

export interface HealthStatusData {
  status: "ok" | "degraded";
  service: string;
  environment: string;
  version: string;
  db: "ok" | "unavailable";
  pgvector?: "ok" | "unavailable";
}

export interface LivenessData {
  status: "alive";
  service: string;
  version: string;
}

export interface ReadinessData {
  status: "ready";
  db: "ok";
  pgvector?: "ok" | "unavailable";
  version: string;
}

export interface UserProfile {
  id: string;
  email: string;
  full_name: string | null;
  role: "admin" | "researcher" | "reviewer" | "viewer";
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface AuthSessionData {
  access_token: string | null;
  refresh_token: string | null;
  token_type: string;
  expires_in: number | null;
  email_confirmation_required: boolean;
  user: UserProfile;
}

export interface SessionValidationData {
  valid: boolean;
  user: UserProfile;
  auth_provider: string;
}

export type QuestionStatus = "open" | "investigating" | "answered" | "deferred";
export type ProjectStatus = "active" | "archived";

export interface ProjectHistoryEntry {
  timestamp: string;
  actor_id: string;
  event_type: string;
  summary: string;
  changed_fields: string[];
  details: Record<string, unknown>;
}

export interface ResearchQuestionData {
  id: string;
  project_id: string;
  created_by: string;
  question_text: string;
  objective: string | null;
  rationale: string | null;
  target_metric: string | null;
  status: QuestionStatus;
  priority: number;
  created_at: string;
  updated_at: string;
}

export interface ResearchProjectData {
  id: string;
  owner_id: string;
  workspace_id: string | null;
  title: string;
  slug: string;
  description: string | null;
  research_objective: string | null;
  domain: string;
  visibility: "private" | "shared" | "public";
  data_classification: "public" | "internal" | "confidential";
  status: ProjectStatus;
  experiment_schema: ExperimentSchemaConfig;
  research_history: ProjectHistoryEntry[];
  questions: ResearchQuestionData[];
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string;
  readonly details: Record<string, unknown>;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    requestId?: string;
    details?: Record<string, unknown>;
  }) {
    super(params.message);
    this.name = "ApiClientError";
    this.status = params.status;
    this.code = params.code;
    this.requestId = params.requestId ?? "-";
    this.details = params.details ?? {};
  }
}

export interface RequestOptions {
  baseUrl?: string;
  accessToken?: string;
  requestId?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

async function requestV1<T>(
  path: string,
  init: RequestInit = {},
  options: RequestOptions = {}
): Promise<ApiEnvelope<T>> {
  const baseUrl = (options.baseUrl ?? getPublicEnv().apiBaseUrl).replace(/\/+$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${baseUrl}/api/v1${normalizedPath}`;
  const fetchFn = options.fetchImpl ?? fetch;

  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (options.accessToken) {
    headers.set("Authorization", `Bearer ${options.accessToken}`);
  }
  if (options.requestId) {
    headers.set("X-Request-ID", options.requestId);
  }

  const response = await fetchFn(url, {
    ...init,
    headers,
    signal: options.signal,
  });

  const payload = (await response.json().catch(() => null)) as
    | ApiEnvelope<T>
    | ErrorEnvelope
    | null;

  if (!response.ok) {
    if (payload && "error" in payload && payload.error) {
      throw new ApiClientError({
        status: response.status,
        code: payload.error.code,
        message: payload.error.message,
        requestId: payload.error.request_id,
        details: payload.error.details,
      });
    }
    throw new ApiClientError({
      status: response.status,
      code: `HTTP_${response.status}`,
      message: response.statusText || "Request failed.",
      requestId: response.headers.get("X-Request-ID") ?? "-",
    });
  }

  if (!payload || !("data" in payload)) {
    throw new ApiClientError({
      status: response.status,
      code: "INVALID_RESPONSE",
      message: "Backend returned an unexpected response envelope.",
      requestId: response.headers.get("X-Request-ID") ?? "-",
    });
  }

  return payload;
}

export async function fetchHealth(
  options: RequestOptions = {}
): Promise<ApiEnvelope<HealthStatusData>> {
  return requestV1<HealthStatusData>("/health", { method: "GET", cache: "no-store" }, options);
}

export async function fetchLiveness(
  options: RequestOptions = {}
): Promise<ApiEnvelope<LivenessData>> {
  return requestV1<LivenessData>("/health/live", { method: "GET", cache: "no-store" }, options);
}

export async function fetchReadiness(
  options: RequestOptions = {}
): Promise<ApiEnvelope<ReadinessData>> {
  return requestV1<ReadinessData>("/health/ready", { method: "GET", cache: "no-store" }, options);
}

export async function registerUser(
  body: { email: string; password: string; full_name?: string },
  options: RequestOptions = {}
): Promise<ApiEnvelope<AuthSessionData>> {
  return requestV1<AuthSessionData>(
    "/auth/register",
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function loginUser(
  body: { email: string; password: string },
  options: RequestOptions = {}
): Promise<ApiEnvelope<AuthSessionData>> {
  return requestV1<AuthSessionData>(
    "/auth/login",
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function validateSession(
  options: RequestOptions = {}
): Promise<ApiEnvelope<SessionValidationData>> {
  return requestV1<SessionValidationData>(
    "/auth/session",
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function logoutUser(
  options: RequestOptions = {}
): Promise<ApiEnvelope<{ logged_out: boolean }>> {
  return requestV1<{ logged_out: boolean }>("/auth/logout", { method: "POST" }, options);
}

export async function listProjects(
  options: RequestOptions & { status?: "active" | "archived" | "all"; ownedOnly?: boolean } = {}
): Promise<ApiEnvelope<ResearchProjectData[]>> {
  const params = new URLSearchParams();
  if (options.status) params.set("status", options.status);
  if (options.ownedOnly) params.set("owned_only", "true");
  const qs = params.toString();
  return requestV1<ResearchProjectData[]>(
    qs ? `/projects?${qs}` : "/projects",
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function createProject(
  body: {
    title: string;
    slug: string;
    description?: string | null;
    research_objective?: string | null;
    domain?: string;
    visibility?: "private" | "shared" | "public";
    data_classification?: "public" | "internal" | "confidential";
    experiment_schema?: ExperimentSchemaConfig;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchProjectData>> {
  return requestV1<ResearchProjectData>(
    "/projects",
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function getProject(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchProjectData>> {
  return requestV1<ResearchProjectData>(
    `/projects/${encodeURIComponent(projectId)}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function updateProject(
  projectId: string,
  body: {
    title?: string;
    description?: string | null;
    research_objective?: string | null;
    domain?: string;
    visibility?: "private" | "shared" | "public";
    data_classification?: "public" | "internal" | "confidential";
    status?: ProjectStatus;
    experiment_schema?: ExperimentSchemaConfig;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchProjectData>> {
  return requestV1<ResearchProjectData>(
    `/projects/${encodeURIComponent(projectId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
    options
  );
}

export async function updateProjectSchema(
  projectId: string,
  body: {
    research_objective?: string | null;
    experiment_schema: ExperimentSchemaConfig;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchProjectData>> {
  return requestV1<ResearchProjectData>(
    `/projects/${encodeURIComponent(projectId)}/schema`,
    { method: "PUT", body: JSON.stringify(body) },
    options
  );
}

export async function archiveProject(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchProjectData>> {
  return requestV1<ResearchProjectData>(
    `/projects/${encodeURIComponent(projectId)}/archive`,
    { method: "POST" },
    options
  );
}

export async function restoreProject(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchProjectData>> {
  return requestV1<ResearchProjectData>(
    `/projects/${encodeURIComponent(projectId)}/restore`,
    { method: "POST" },
    options
  );
}

export async function getProjectHistory(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<ProjectHistoryEntry[]>> {
  return requestV1<ProjectHistoryEntry[]>(
    `/projects/${encodeURIComponent(projectId)}/history`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function listQuestions(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchQuestionData[]>> {
  return requestV1<ResearchQuestionData[]>(
    `/projects/${encodeURIComponent(projectId)}/questions`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function createQuestion(
  projectId: string,
  body: {
    question_text: string;
    objective?: string | null;
    rationale?: string | null;
    target_metric?: string | null;
    status?: QuestionStatus;
    priority?: number;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchQuestionData>> {
  return requestV1<ResearchQuestionData>(
    `/projects/${encodeURIComponent(projectId)}/questions`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function updateQuestion(
  projectId: string,
  questionId: string,
  body: {
    question_text?: string;
    objective?: string | null;
    rationale?: string | null;
    target_metric?: string | null;
    status?: QuestionStatus;
    priority?: number;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchQuestionData>> {
  return requestV1<ResearchQuestionData>(
    `/projects/${encodeURIComponent(projectId)}/questions/${encodeURIComponent(questionId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
    options
  );
}

export async function deleteQuestion(
  projectId: string,
  questionId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<{ deleted_question_id: string }>> {
  return requestV1<{ deleted_question_id: string }>(
    `/projects/${encodeURIComponent(projectId)}/questions/${encodeURIComponent(questionId)}`,
    { method: "DELETE" },
    options
  );
}

export type LiteratureProviderName = "openalex" | "crossref";

export interface AuthorInfo {
  name: string;
  orcid: string | null;
  affiliation: string | null;
}

export interface ProviderStatusInfo {
  status: "ok" | "rate_limited" | "error";
  returned_count: number;
  total_available: number;
  error_code: string | null;
  message: string | null;
  retry_after_s: number | null;
}

export interface DiscoveredPaperItem {
  dedup_key: string;
  title: string;
  authors: AuthorInfo[];
  abstract: string | null;
  venue: string | null;
  doi: string | null;
  doi_url: string | null;
  publication_date: string | null;
  publication_year: number | null;
  source_provider: string;
  sources: string[];
  external_ids: Record<string, unknown>;
  is_open_access: boolean;
  oa_status: string | null;
  oa_url: string | null;
  source_url: string | null;
  license_note: string | null;
  license_url: string | null;
  pdf_reusable_confirmed: boolean;
  citation_count: number | null;
  duplicate_sources_count: number;
  is_duplicate_merged: boolean;
  saved_paper_id: string | null;
  already_in_project: boolean;
}

export interface LiteratureSearchRequestBody {
  query?: string;
  topic?: string;
  compound?: string;
  reaction_family?: string;
  catalyst?: string;
  solvent?: string;
  title?: string;
  doi?: string;
  author?: string;
  year_from?: number;
  year_to?: number;
  open_access_only?: boolean;
  providers?: LiteratureProviderName[];
  page?: number;
  per_page?: number;
  project_id?: string;
}

export interface LiteratureSearchResponseData {
  items: DiscoveredPaperItem[];
  page: number;
  per_page: number;
  total_estimated: number;
  has_next_page: boolean;
  duplicates_merged: number;
  cache_hit: boolean;
  providers: Record<string, ProviderStatusInfo>;
}

export interface ProjectPaperRecord {
  link_id: string;
  project_id: string;
  paper_id: string;
  title: string;
  authors: AuthorInfo[];
  abstract: string | null;
  venue: string | null;
  doi: string | null;
  doi_url: string | null;
  publication_date: string | null;
  publication_year: number | null;
  source_provider: string;
  external_ids: Record<string, unknown>;
  is_open_access: boolean;
  oa_status: string | null;
  oa_url: string | null;
  source_url: string | null;
  license_note: string | null;
  license_url: string | null;
  pdf_reusable_confirmed: boolean;
  relevance_note: string | null;
  ingest_status: string;
  already_in_project: boolean;
  duplicate_paper_reused: boolean;
  added_at: string;
}

export async function searchLiterature(
  body: LiteratureSearchRequestBody,
  options: RequestOptions = {}
): Promise<ApiEnvelope<LiteratureSearchResponseData>> {
  return requestV1<LiteratureSearchResponseData>(
    "/literature/search",
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function listProjectPapers(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<ProjectPaperRecord[]>> {
  return requestV1<ProjectPaperRecord[]>(
    `/projects/${encodeURIComponent(projectId)}/papers`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function savePaperToProject(
  projectId: string,
  body: {
    title: string;
    authors: AuthorInfo[];
    abstract: string | null;
    venue: string | null;
    doi: string | null;
    publication_date: string | null;
    publication_year: number | null;
    source_provider: string;
    external_ids: Record<string, unknown>;
    is_open_access: boolean;
    oa_status: string | null;
    oa_url: string | null;
    source_url: string | null;
    license_note: string | null;
    license_url: string | null;
    relevance_note?: string | null;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ProjectPaperRecord>> {
  return requestV1<ProjectPaperRecord>(
    `/projects/${encodeURIComponent(projectId)}/papers`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function removePaperFromProject(
  projectId: string,
  paperId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<{ removed_paper_id: string }>> {
  return requestV1<{ removed_paper_id: string }>(
    `/projects/${encodeURIComponent(projectId)}/papers/${encodeURIComponent(paperId)}`,
    { method: "DELETE" },
    options
  );
}

export type ExtractionCategory =
  | "reactants"
  | "products"
  | "catalysts"
  | "solvents"
  | "temperature"
  | "pressure"
  | "reaction_duration"
  | "experimental_methodology"
  | "reaction_yield"
  | "limitations"
  | "scientific_observations"
  | "ai_interpretation";

export type VerificationStatus = "pending" | "approved" | "rejected";

export interface DocumentJobData {
  id: string;
  project_id: string;
  paper_id: string;
  created_by: string;
  job_type: string;
  idempotency_key: string;
  status:
    | "queued"
    | "running"
    | "awaiting_approval"
    | "retry_wait"
    | "succeeded"
    | "failed"
    | "cancelled";
  parser_engine: string | null;
  attempt: number;
  max_attempts: number;
  progress_pct: number;
  checkpoint: Record<string, unknown>;
  error_detail: Record<string, unknown> | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  duplicate_reused: boolean;
}

export interface PDFUploadPaperSummary {
  paper_id: string;
  project_id: string;
  title: string;
  doi: string | null;
  storage_path: string | null;
  mime_type: string;
  file_size_bytes: number | null;
  sha256: string;
  page_count: number | null;
  ocr_status: string | null;
  ingest_status: string;
  duplicate_paper_reused: boolean;
}

export interface PDFUploadAndJobResponse {
  paper: PDFUploadPaperSummary;
  job: DocumentJobData;
  findings_created: number;
}

export interface DocumentChunkData {
  id: string;
  paper_id: string;
  page_num: number;
  chunk_index: number;
  section_title: string | null;
  content: string;
  token_count: number;
  created_at: string;
}

export interface ExtractedFindingData {
  id: string;
  project_id: string;
  paper_id: string;
  chunk_id: string | null;
  job_id: string | null;
  category: ExtractionCategory | string;
  page_num: number | null;
  section_title: string | null;
  evidence_text: string | null;
  extracted_value: string | null;
  unit: string | null;
  uncertainty_note: string | null;
  finding_text: string;
  structured_data: Record<string, unknown>;
  evidence_type: string;
  is_ai_interpretation: boolean;
  confidence: number | null;
  verification_status: VerificationStatus;
  verification_note: string | null;
  verified_by: string | null;
  verified_at: string | null;
  created_at: string;
}

export async function uploadProjectPdf(
  projectId: string,
  params: {
    file: File | Blob;
    filename?: string;
    title?: string;
    doi?: string;
    idempotencyKey?: string;
    processImmediately?: boolean;
    forceReprocess?: boolean;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<PDFUploadAndJobResponse>> {
  const baseUrl = (options.baseUrl ?? getPublicEnv().apiBaseUrl).replace(/\/+$/, "");
  const url = `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/documents/upload`;
  const fetchFn = options.fetchImpl ?? fetch;

  const form = new FormData();
  form.append("file", params.file, params.filename ?? "document.pdf");
  if (params.title) form.append("title", params.title);
  if (params.doi) form.append("doi", params.doi);
  if (params.idempotencyKey) form.append("idempotency_key", params.idempotencyKey);
  form.append("process_immediately", String(params.processImmediately ?? true));
  form.append("force_reprocess", String(params.forceReprocess ?? false));

  const headers = new Headers();
  headers.set("Accept", "application/json");
  if (options.accessToken) {
    headers.set("Authorization", `Bearer ${options.accessToken}`);
  }
  if (options.requestId) {
    headers.set("X-Request-ID", options.requestId);
  }

  const response = await fetchFn(url, {
    method: "POST",
    headers,
    body: form,
    signal: options.signal,
  });
  const payload = (await response.json().catch(() => null)) as
    | ApiEnvelope<PDFUploadAndJobResponse>
    | ErrorEnvelope
    | null;

  if (!response.ok) {
    if (payload && "error" in payload && payload.error) {
      throw new ApiClientError({
        status: response.status,
        code: payload.error.code,
        message: payload.error.message,
        requestId: payload.error.request_id,
        details: payload.error.details,
      });
    }
    throw new ApiClientError({
      status: response.status,
      code: `HTTP_${response.status}`,
      message: response.statusText || "Upload failed.",
      requestId: response.headers.get("X-Request-ID") ?? "-",
    });
  }

  if (!payload || !("data" in payload)) {
    throw new ApiClientError({
      status: response.status,
      code: "INVALID_RESPONSE",
      message: "Backend returned an unexpected upload response envelope.",
      requestId: response.headers.get("X-Request-ID") ?? "-",
    });
  }

  return payload;
}

export async function listDocumentJobs(
  projectId: string,
  options: RequestOptions & { paperId?: string } = {}
): Promise<ApiEnvelope<DocumentJobData[]>> {
  const qs = options.paperId ? `?paper_id=${encodeURIComponent(options.paperId)}` : "";
  return requestV1<DocumentJobData[]>(
    `/projects/${encodeURIComponent(projectId)}/documents/jobs${qs}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function retryDocumentJob(
  projectId: string,
  jobId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<DocumentJobData>> {
  return requestV1<DocumentJobData>(
    `/projects/${encodeURIComponent(projectId)}/documents/jobs/${encodeURIComponent(jobId)}/retry`,
    { method: "POST" },
    options
  );
}

export async function listPaperChunks(
  projectId: string,
  paperId: string,
  options: RequestOptions & { pageNum?: number } = {}
): Promise<ApiEnvelope<DocumentChunkData[]>> {
  const qs = options.pageNum ? `?page_num=${options.pageNum}` : "";
  return requestV1<DocumentChunkData[]>(
    `/projects/${encodeURIComponent(projectId)}/papers/${encodeURIComponent(paperId)}/chunks${qs}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function listProjectFindings(
  projectId: string,
  options: RequestOptions & {
    paperId?: string;
    category?: string;
    verificationStatus?: string;
  } = {}
): Promise<ApiEnvelope<ExtractedFindingData[]>> {
  const params = new URLSearchParams();
  if (options.paperId) params.set("paper_id", options.paperId);
  if (options.category) params.set("category", options.category);
  if (options.verificationStatus) params.set("verification_status", options.verificationStatus);
  const qs = params.toString();
  return requestV1<ExtractedFindingData[]>(
    `/projects/${encodeURIComponent(projectId)}/findings${qs ? `?${qs}` : ""}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function verifyExtractedFinding(
  projectId: string,
  findingId: string,
  body: {
    verification_status: VerificationStatus;
    verification_note?: string | null;
    corrected_value?: string | null;
    corrected_unit?: string | null;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ExtractedFindingData>> {
  return requestV1<ExtractedFindingData>(
    `/projects/${encodeURIComponent(projectId)}/findings/${encodeURIComponent(findingId)}/verify`,
    { method: "PATCH", body: JSON.stringify(body) },
    options
  );
}

export interface EmbeddingCacheStatsData {
  hits: number;
  misses: number;
  entries: number;
  max_entries: number;
  ttl_seconds: number;
}

export interface EmbeddingModelInfoData {
  provider_name: string;
  model_id: string;
  dimensions: number;
  max_seq_tokens: number;
  license: string;
  normalization: string;
  query_instruction: string;
  pgvector_operator: string;
  pgvector_index: string;
  runtime_dependencies: string[];
  cache_stats: EmbeddingCacheStatsData;
}

export interface IndexEmbeddingsResponseData {
  project_id: string;
  paper_id: string | null;
  papers_scanned: number;
  chunks_evaluated: number;
  chunks_embedded: number;
  chunks_skipped_cached: number;
  cache_hits: number;
  cache_misses: number;
  embedding_model: string;
  dimensions: number;
}

export interface SemanticRetrievalRequestBody {
  query: string;
  paper_id?: string | null;
  section_titles?: string[];
  page_min?: number | null;
  page_max?: number | null;
  publication_year_min?: number | null;
  publication_year_max?: number | null;
  finding_categories?: string[];
  verification_statuses?: string[];
  top_k?: number;
  min_similarity?: number;
  deduplicate?: boolean;
  include_unverified_findings?: boolean;
}

export interface SourcePaperSummaryData {
  paper_id: string;
  title: string;
  doi: string | null;
  doi_url: string | null;
  authors: Record<string, unknown>[];
  publication_year: number | null;
  publication_date: string | null;
  venue: string | null;
  source_provider: string;
}

export interface RetrievedFindingSummaryData {
  id: string;
  category: string;
  finding_text: string;
  extracted_value: string | null;
  unit: string | null;
  page_num: number | null;
  section_title: string | null;
  evidence_text: string | null;
  evidence_type: string;
  is_ai_interpretation: boolean;
  confidence: number | null;
  verification_status: string;
  uncertainty_note: string | null;
}

export interface EvidenceReferenceSummaryData {
  id: string;
  hypothesis_id: string | null;
  finding_id: string | null;
  target_type: string;
  support_stance: string;
  rationale: string | null;
  created_at: string;
}

export interface ScoreBreakdownData {
  semantic_score: number;
  lexical_score: number;
  source_bonus: number;
  section_adjustment: number;
  retrieval_score: number;
}

export interface RetrievedEvidenceItemData {
  chunk_id: string;
  relevant_text: string;
  page_num: number;
  chunk_index: number;
  section_title: string;
  source_paper: SourcePaperSummaryData;
  doi: string | null;
  semantic_score: number;
  retrieval_score: number;
  score_breakdown: ScoreBreakdownData;
  extracted_findings: RetrievedFindingSummaryData[];
  evidence_references: EvidenceReferenceSummaryData[];
  embedding_model: string;
  duplicate_sources_count: number;
}

export interface SemanticRetrievalResponseData {
  project_id: string;
  query: string;
  paper_id: string | null;
  top_k: number;
  min_similarity: number;
  embedding_model: string;
  query_cache_hit: boolean;
  total_candidates_evaluated: number;
  duplicates_removed: number;
  results: RetrievedEvidenceItemData[];
}

export interface PerQueryEvaluationSummaryData {
  query_id: string;
  query: string;
  retrieved_doc_ids: string[];
  expected_doc_ids: string[];
  precision_at_k: Record<string, number>;
  recall_at_k: Record<string, number>;
  reciprocal_rank: number;
  ndcg_at_k: Record<string, number>;
}

export interface RetrievalEvaluationResponseData {
  dataset_name: string;
  embedding_model: string;
  corpus_size: number;
  query_count: number;
  k_values: number[];
  mean_precision_at_k: Record<string, number>;
  mean_recall_at_k: Record<string, number>;
  hit_rate_at_k: Record<string, number>;
  mean_reciprocal_rank: number;
  mean_ndcg_at_k: Record<string, number>;
  per_query: PerQueryEvaluationSummaryData[];
}

export async function getEmbeddingModelInfo(
  options: RequestOptions = {}
): Promise<ApiEnvelope<EmbeddingModelInfoData>> {
  return requestV1<EmbeddingModelInfoData>(
    "/retrieval/model-info",
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function indexProjectEmbeddings(
  projectId: string,
  body: {
    paper_id?: string | null;
    resegment_oversized?: boolean;
    force_reindex?: boolean;
  } = {},
  options: RequestOptions = {}
): Promise<ApiEnvelope<IndexEmbeddingsResponseData>> {
  return requestV1<IndexEmbeddingsResponseData>(
    `/projects/${encodeURIComponent(projectId)}/retrieval/index`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function searchProjectEvidence(
  projectId: string,
  body: SemanticRetrievalRequestBody,
  options: RequestOptions = {}
): Promise<ApiEnvelope<SemanticRetrievalResponseData>> {
  return requestV1<SemanticRetrievalResponseData>(
    `/projects/${encodeURIComponent(projectId)}/retrieval/search`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function evaluateRetrievalBenchmark(
  projectId: string,
  body: { k_values?: number[]; include_per_query?: boolean } = {},
  options: RequestOptions = {}
): Promise<ApiEnvelope<RetrievalEvaluationResponseData>> {
  return requestV1<RetrievalEvaluationResponseData>(
    `/projects/${encodeURIComponent(projectId)}/retrieval/evaluate`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export interface ChemicalDescriptorsData {
  input_smiles: string;
  canonical_smiles: string;
  inchi: string | null;
  inchikey: string | null;
  molecular_formula: string | null;
  molecular_weight: number | null;
  exact_mass: number | null;
  logp: number | null;
  tpsa: number | null;
  hbd: number | null;
  hba: number | null;
  rotatable_bonds: number | null;
  heavy_atom_count: number | null;
  formal_charge: number | null;
  rdkit_version: string;
  claims_policy: {
    validates_reaction_feasibility?: boolean;
    validates_synthesis_safety?: boolean;
    validates_reaction_mechanism?: boolean;
    computes_2d_topology_descriptors?: boolean;
    normalizes_chemical_identity?: boolean;
    [key: string]: boolean | undefined;
  };
  limitations: string[];
}

export interface ChemicalCatalogRecord {
  id: string;
  name: string;
  smiles: string;
  canonical_smiles: string;
  inchikey: string | null;
  inchi: string | null;
  molecular_formula: string | null;
  molecular_weight: number | null;
  exact_mass: number | null;
  logp: number | null;
  tpsa: number | null;
  hbd: number | null;
  hba: number | null;
  rotatable_bonds: number | null;
  heavy_atom_count: number | null;
  formal_charge: number | null;
  hazard_flags: Record<string, unknown>;
  descriptor_meta: Record<string, unknown>;
  reused_existing: boolean;
  created_at: string;
}

export type ReactionRole =
  | "reactant"
  | "reagent"
  | "catalyst"
  | "ligand"
  | "solvent"
  | "base"
  | "product";

export type ComponentSide = "reactant" | "agent" | "product";

export interface ReactionComponentInput {
  smiles: string;
  name?: string | null;
  role: ReactionRole;
  component_side: ComponentSide;
  amount_value?: number | null;
  amount_unit?: string | null;
  is_specified?: boolean;
  role_notes?: string | null;
}

export interface ReactionComponentRecord {
  id: string;
  reaction_id: string;
  chemical_id: string | null;
  chemical_name: string | null;
  role: string;
  component_side: string;
  component_index: number;
  smiles: string | null;
  canonical_smiles: string | null;
  inchikey: string | null;
  molecular_weight: number | null;
  logp: number | null;
  tpsa: number | null;
  amount_value: number | null;
  amount_unit: string | null;
  is_specified: boolean;
  role_notes: string | null;
  created_at: string;
}

export interface ProjectReactionRecord {
  id: string;
  project_id: string;
  reaction_smiles: string;
  canonical_smiles: string | null;
  reaction_family: string | null;
  temperature_c: number | null;
  temperature_specified: boolean;
  duration_s: number | null;
  duration_specified: boolean;
  yield_pct: number | null;
  yield_status: string;
  evidence_type: string;
  provenance_meta: Record<string, unknown>;
  components: ReactionComponentRecord[];
  created_at: string;
}

export interface HypothesisVariableSpec {
  name: string;
  role: "independent" | "dependent";
  unit?: string | null;
  range_or_values?: string | null;
  rationale?: string | null;
}

export interface EvidenceCitationInput {
  ref_id: string;
  target_type: "finding" | "reaction" | "experiment_result";
  rationale?: string | null;
}

export interface EpistemicEvidenceItem {
  ref_id?: string;
  target_type?: string;
  stance?: string;
  summary?: string;
  rationale?: string;
  evidence_class?: string;
  statement?: string;
  promotable_to_finding?: boolean;
  verified_as_finding?: boolean;
  [key: string]: unknown;
}

export interface EvidenceReferenceDetail {
  id: string;
  hypothesis_id: string | null;
  hypothesis_version_id: string | null;
  finding_id: string | null;
  reaction_id: string | null;
  experiment_result_id: string | null;
  target_type: string;
  support_stance: string;
  rationale: string | null;
  created_at: string;
}

export interface HypothesisVersionRecord {
  id: string;
  hypothesis_id: string;
  version_number: number;
  statement: string;
  falsification_criteria: string;
  rationale: string | null;
  independent_variables: HypothesisVariableSpec[];
  dependent_variables: HypothesisVariableSpec[];
  supporting_evidence: EpistemicEvidenceItem[];
  contradictory_evidence: EpistemicEvidenceItem[];
  direct_evidence_items: EpistemicEvidenceItem[];
  ai_interpretations: EpistemicEvidenceItem[];
  assumptions: string[];
  unverified_claims: string[];
  proposed_validation_method: string | null;
  limitations: string | null;
  generation_context: Record<string, unknown>;
  approval_status: "pending_review" | "approved" | "rejected";
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  is_immutable: boolean;
  evidence_type: string;
  evidence_references: EvidenceReferenceDetail[];
  created_by: string;
  created_at: string;
}

export interface HypothesisRecord {
  id: string;
  project_id: string;
  question_id: string | null;
  created_by: string;
  title: string;
  status: string;
  current_version_number: number;
  approved_version_id: string | null;
  evidence_type: string;
  versions: HypothesisVersionRecord[];
  created_at: string;
  updated_at: string;
}

export async function analyzeChemicalSmiles(
  body: { smiles: string; name?: string | null },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ChemicalDescriptorsData>> {
  return requestV1<ChemicalDescriptorsData>(
    "/chemistry/analyze",
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function normalizeChemical(
  body: { name: string; smiles: string; hazard_flags?: Record<string, unknown> },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ChemicalCatalogRecord>> {
  return requestV1<ChemicalCatalogRecord>(
    "/chemistry/normalize",
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function listChemicals(
  options: RequestOptions = {}
): Promise<ApiEnvelope<ChemicalCatalogRecord[]>> {
  return requestV1<ChemicalCatalogRecord[]>(
    "/chemistry",
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function createProjectReaction(
  projectId: string,
  body: {
    reaction_smiles?: string | null;
    reaction_family?: string | null;
    temperature_c?: number | null;
    duration_s?: number | null;
    yield_pct?: number | null;
    yield_status?: "reported" | "not_reported" | "failed" | "trace";
    components?: ReactionComponentInput[];
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ProjectReactionRecord>> {
  return requestV1<ProjectReactionRecord>(
    `/projects/${encodeURIComponent(projectId)}/reactions`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function listProjectReactions(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<ProjectReactionRecord[]>> {
  return requestV1<ProjectReactionRecord[]>(
    `/projects/${encodeURIComponent(projectId)}/reactions`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function generateHypothesisWithGemini(
  projectId: string,
  body: {
    question_id?: string | null;
    title_hint?: string | null;
    finding_ids?: string[];
    reaction_ids?: string[];
    experiment_result_ids?: string[];
    chemical_ids?: string[];
    additional_context?: string | null;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<HypothesisRecord>> {
  return requestV1<HypothesisRecord>(
    `/projects/${encodeURIComponent(projectId)}/hypotheses/generate`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function createManualHypothesis(
  projectId: string,
  body: {
    question_id?: string | null;
    title: string;
    statement: string;
    falsification_criteria: string;
    rationale: string;
    independent_variables: HypothesisVariableSpec[];
    dependent_variables: HypothesisVariableSpec[];
    supporting_citations?: EvidenceCitationInput[];
    contradictory_citations?: EvidenceCitationInput[];
    ai_interpretations?: string[];
    assumptions?: string[];
    unverified_claims?: string[];
    proposed_validation_method: string;
    limitations: string;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<HypothesisRecord>> {
  return requestV1<HypothesisRecord>(
    `/projects/${encodeURIComponent(projectId)}/hypotheses`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function listProjectHypotheses(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<HypothesisRecord[]>> {
  return requestV1<HypothesisRecord[]>(
    `/projects/${encodeURIComponent(projectId)}/hypotheses`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function getProjectHypothesis(
  projectId: string,
  hypothesisId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<HypothesisRecord>> {
  return requestV1<HypothesisRecord>(
    `/projects/${encodeURIComponent(projectId)}/hypotheses/${encodeURIComponent(hypothesisId)}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function createHypothesisRevision(
  projectId: string,
  hypothesisId: string,
  body: {
    statement: string;
    falsification_criteria: string;
    rationale: string;
    independent_variables: HypothesisVariableSpec[];
    dependent_variables: HypothesisVariableSpec[];
    supporting_citations?: EvidenceCitationInput[];
    contradictory_citations?: EvidenceCitationInput[];
    ai_interpretations?: string[];
    assumptions?: string[];
    unverified_claims?: string[];
    proposed_validation_method: string;
    limitations: string;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<HypothesisRecord>> {
  return requestV1<HypothesisRecord>(
    `/projects/${encodeURIComponent(projectId)}/hypotheses/${encodeURIComponent(hypothesisId)}/revisions`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function updateDraftHypothesisVersion(
  projectId: string,
  hypothesisId: string,
  versionId: string,
  body: {
    statement: string;
    falsification_criteria: string;
    rationale: string;
    independent_variables: HypothesisVariableSpec[];
    dependent_variables: HypothesisVariableSpec[];
    supporting_citations?: EvidenceCitationInput[];
    contradictory_citations?: EvidenceCitationInput[];
    ai_interpretations?: string[];
    assumptions?: string[];
    unverified_claims?: string[];
    proposed_validation_method: string;
    limitations: string;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<HypothesisVersionRecord>> {
  return requestV1<HypothesisVersionRecord>(
    `/projects/${encodeURIComponent(projectId)}/hypotheses/${encodeURIComponent(hypothesisId)}/versions/${encodeURIComponent(versionId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
    options
  );
}

export async function reviewHypothesisVersion(
  projectId: string,
  hypothesisId: string,
  versionId: string,
  body: { decision: "approved" | "rejected"; review_note?: string | null },
  options: RequestOptions = {}
): Promise<ApiEnvelope<HypothesisRecord>> {
  return requestV1<HypothesisRecord>(
    `/projects/${encodeURIComponent(projectId)}/hypotheses/${encodeURIComponent(hypothesisId)}/versions/${encodeURIComponent(versionId)}/review`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export type ProvenanceCategory =
  | "published_experimental"
  | "user_entered"
  | "simulated"
  | "ai_interpreted"
  | "model_predicted";

export type MissingHandlingStrategy =
  | "keep_and_flag"
  | "exclude_rows_with_missing_required"
  | "exclude_any_missing"
  | "impute_column_mean"
  | "impute_column_median"
  | "impute_constant";

export type OutlierHandlingStrategy =
  | "keep_and_flag"
  | "exclude_flagged_outliers"
  | "winsorize_to_fences";

export type DuplicateHandlingStrategy = "keep_all" | "drop_exact_duplicates";
export type InvalidRowStrategy = "keep_and_flag" | "exclude_invalid_rows";

export interface InvalidCombinationRule {
  id?: string | null;
  when: Record<string, string | string[]>;
  reason: string;
}

export interface DatasetProcessingConfig {
  column_mapping: Record<string, string>;
  unit_overrides?: Record<string, string>;
  invalid_combinations?: InvalidCombinationRule[];
  normalize_units?: boolean;
  missing_strategy?: MissingHandlingStrategy;
  column_missing_strategies?: Record<string, MissingHandlingStrategy>;
  impute_constants?: Record<string, number | string>;
  outlier_strategy?: OutlierHandlingStrategy;
  duplicate_strategy?: DuplicateHandlingStrategy;
  invalid_row_strategy?: InvalidRowStrategy;
  row_overrides?: Record<number, "keep" | "exclude">;
}

export interface MissingColumnStat {
  key: string;
  label: string;
  required: boolean;
  missing_count: number;
  present_count: number;
  missing_rate_pct: number;
}

export interface DatasetValidationReport {
  total_rows: number;
  rows_with_errors: number;
  rows_with_outliers: number;
  rows_with_missing: number;
  exact_duplicate_groups: number[][];
  exact_duplicate_count: number;
  condition_duplicate_groups: number[][];
  unit_conversions_applied: number;
  missing_analysis: {
    total_cells: number;
    missing_cells: number;
    overall_missing_rate_pct: number;
    by_column: MissingColumnStat[];
  };
  outlier_summary: Record<
    string,
    {
      count: number;
      q1: number;
      median: number;
      q3: number;
      iqr: number;
      lower_fence: number;
      upper_fence: number;
    }
  >;
  schema_match: {
    mapped_variables: string[];
    unmapped_required_variables: string[];
    unmapped_csv_columns: string[];
    unknown_mapping_targets: string[];
  };
  provenance_counts: Record<string, number>;
}

export interface DatasetVersionRecord {
  id: string;
  dataset_id: string;
  version_tag: string;
  version_number: number;
  version_kind: "original" | "processed";
  parent_version_id: string | null;
  is_immutable: boolean;
  sha256: string;
  row_count: number;
  schema_checksum: string | null;
  storage_path: string | null;
  column_mapping: Record<string, string>;
  validation_report: Partial<DatasetValidationReport> & Record<string, unknown>;
  processing_config: Record<string, unknown>;
  processing_config_sha256: string | null;
  transformation_history: Array<Record<string, unknown>>;
  provenance_summary: Record<string, number>;
  metadata_json: Record<string, unknown>;
  created_by: string;
  created_at: string;
}

export interface DatasetRecord {
  id: string;
  project_id: string;
  created_by: string;
  name: string;
  source_name: string;
  reaction_family: string | null;
  license: string;
  description: string | null;
  original_filename: string | null;
  original_storage_path: string | null;
  original_sha256: string | null;
  provenance_category: ProvenanceCategory;
  default_column_mapping: Record<string, string>;
  is_archived: boolean;
  metadata_json: Record<string, unknown>;
  created_at: string;
  versions: DatasetVersionRecord[];
}

export interface DatasetVersionRowItem {
  source_row_index: number;
  provenance_category: ProvenanceCategory;
  raw?: Record<string, unknown>;
  normalized: Record<string, unknown>;
  unit_conversions: Array<{
    field: string;
    from_unit: string;
    to_unit: string;
    raw_value: unknown;
    normalized_value: number;
  }>;
  missing_fields: string[];
  is_outlier: boolean;
  outlier_reasons: Array<Record<string, unknown>>;
  issues: Array<{
    severity: string;
    code: string;
    field?: string;
    message: string;
  }>;
  duplicate_of?: number | null;
  condition_duplicate_of?: number | null;
}

export interface DatasetVersionRowsData {
  dataset_id: string;
  version_id: string;
  version_tag: string;
  version_kind: string;
  is_immutable: boolean;
  provenance_category: string;
  provenance_counts: Record<string, number>;
  total_rows: number;
  rows: DatasetVersionRowItem[];
}

export interface DatasetReproducibilityData {
  dataset_id: string;
  version_id: string;
  version_tag: string;
  reproducible: boolean;
  stored_sha256: string;
  recomputed_sha256: string;
  processing_config_sha256: string | null;
  source_row_count: number;
  processed_row_count: number;
}

export interface ExperimentResultRecord {
  id: string;
  experiment_id: string;
  reaction_id: string | null;
  dataset_version_id: string | null;
  recorded_by: string;
  observed_yield_pct: number | null;
  assay_type: string | null;
  measurements: Record<string, unknown>;
  normalized_measurements: Record<string, unknown>;
  unit_normalizations: Array<Record<string, unknown>>;
  validation_issues: Array<{
    severity: string;
    code: string;
    field?: string;
    message: string;
  }>;
  missing_fields: string[];
  is_outlier: boolean;
  outlier_reasons: Array<Record<string, unknown>>;
  evidence_type: string;
  provenance_category: ProvenanceCategory;
  source_reference: string | null;
  notes: string | null;
  recorded_at: string;
}

export interface ExperimentRecord {
  id: string;
  project_id: string;
  hypothesis_version_id: string | null;
  dataset_version_id: string | null;
  created_by: string;
  title: string;
  protocol_spec: Record<string, unknown>;
  status: string;
  provenance_category: ProvenanceCategory;
  evidence_type: string;
  schema_snapshot: Record<string, unknown>;
  notes: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
  results: ExperimentResultRecord[];
}

export async function uploadDatasetCsv(
  projectId: string,
  params: {
    file: File | Blob;
    filename?: string;
    name: string;
    provenance_category: ProvenanceCategory;
    source_name?: string;
    reaction_family?: string;
    license_name?: string;
    description?: string;
    column_mapping?: Record<string, string>;
    unit_overrides?: Record<string, string>;
    invalid_combinations?: InvalidCombinationRule[];
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<DatasetRecord>> {
  const baseUrl = (options.baseUrl ?? getPublicEnv().apiBaseUrl).replace(/\/+$/, "");
  const url = `${baseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/datasets/upload`;
  const fetchFn = options.fetchImpl ?? fetch;

  const form = new FormData();
  form.append("file", params.file, params.filename ?? "dataset.csv");
  form.append("name", params.name);
  form.append("provenance_category", params.provenance_category);
  if (params.source_name) form.append("source_name", params.source_name);
  if (params.reaction_family) form.append("reaction_family", params.reaction_family);
  if (params.license_name) form.append("license_name", params.license_name);
  if (params.description) form.append("description", params.description);
  if (params.column_mapping) {
    form.append("column_mapping_json", JSON.stringify(params.column_mapping));
  }
  if (params.unit_overrides) {
    form.append("unit_overrides_json", JSON.stringify(params.unit_overrides));
  }
  if (params.invalid_combinations) {
    form.append("invalid_combinations_json", JSON.stringify(params.invalid_combinations));
  }

  const headers = new Headers();
  headers.set("Accept", "application/json");
  if (options.accessToken) headers.set("Authorization", `Bearer ${options.accessToken}`);
  if (options.requestId) headers.set("X-Request-ID", options.requestId);

  const response = await fetchFn(url, {
    method: "POST",
    headers,
    body: form,
    signal: options.signal,
  });
  const payload = (await response.json().catch(() => null)) as
    | ApiEnvelope<DatasetRecord>
    | ErrorEnvelope
    | null;

  if (!response.ok) {
    if (payload && "error" in payload && payload.error) {
      throw new ApiClientError({
        status: response.status,
        code: payload.error.code,
        message: payload.error.message,
        requestId: payload.error.request_id,
        details: payload.error.details,
      });
    }
    throw new ApiClientError({
      status: response.status,
      code: `HTTP_${response.status}`,
      message: response.statusText || "CSV dataset upload failed.",
      requestId: response.headers.get("X-Request-ID") ?? "-",
    });
  }
  if (!payload || !("data" in payload)) {
    throw new ApiClientError({
      status: response.status,
      code: "INVALID_RESPONSE",
      message: "Backend returned an unexpected dataset upload envelope.",
      requestId: response.headers.get("X-Request-ID") ?? "-",
    });
  }
  return payload;
}

export async function listProjectDatasets(
  projectId: string,
  options: RequestOptions & { provenanceCategory?: ProvenanceCategory } = {}
): Promise<ApiEnvelope<DatasetRecord[]>> {
  const qs = options.provenanceCategory
    ? `?provenance_category=${encodeURIComponent(options.provenanceCategory)}`
    : "";
  return requestV1<DatasetRecord[]>(
    `/projects/${encodeURIComponent(projectId)}/datasets${qs}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function getProjectDataset(
  projectId: string,
  datasetId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<DatasetRecord>> {
  return requestV1<DatasetRecord>(
    `/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function validateDataset(
  projectId: string,
  datasetId: string,
  body: {
    version_id?: string | null;
    column_mapping: Record<string, string>;
    unit_overrides?: Record<string, string>;
    invalid_combinations?: InvalidCombinationRule[];
  },
  options: RequestOptions = {}
): Promise<
  ApiEnvelope<{
    dataset_id: string;
    version_id: string;
    version_tag: string;
    provenance_category: ProvenanceCategory;
    report: DatasetValidationReport & { annotated_rows: DatasetVersionRowItem[] };
  }>
> {
  return requestV1(
    `/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}/validate`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function createProcessedDatasetVersion(
  projectId: string,
  datasetId: string,
  body: {
    version_tag?: string | null;
    parent_version_id?: string | null;
    processing_config: DatasetProcessingConfig;
    notes?: string | null;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<DatasetVersionRecord>> {
  return requestV1<DatasetVersionRecord>(
    `/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}/versions`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function getDatasetVersionRows(
  projectId: string,
  datasetId: string,
  versionId: string,
  options: RequestOptions & { onlyOutliers?: boolean; onlyMissing?: boolean } = {}
): Promise<ApiEnvelope<DatasetVersionRowsData>> {
  const params = new URLSearchParams();
  if (options.onlyOutliers) params.set("only_outliers", "true");
  if (options.onlyMissing) params.set("only_missing", "true");
  const qs = params.toString();
  return requestV1<DatasetVersionRowsData>(
    `/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}/versions/${encodeURIComponent(versionId)}/rows${qs ? `?${qs}` : ""}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function verifyDatasetReproducibility(
  projectId: string,
  datasetId: string,
  versionId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<DatasetReproducibilityData>> {
  return requestV1<DatasetReproducibilityData>(
    `/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}/reproduce/${encodeURIComponent(versionId)}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function createExperiment(
  projectId: string,
  body: {
    title: string;
    hypothesis_version_id?: string | null;
    dataset_version_id?: string | null;
    provenance_category: ProvenanceCategory;
    status?: "planned" | "in_progress" | "completed" | "cancelled";
    protocol_spec?: Record<string, unknown>;
    notes?: string | null;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ExperimentRecord>> {
  return requestV1<ExperimentRecord>(
    `/projects/${encodeURIComponent(projectId)}/experiments`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function listProjectExperiments(
  projectId: string,
  options: RequestOptions & { provenanceCategory?: ProvenanceCategory } = {}
): Promise<ApiEnvelope<ExperimentRecord[]>> {
  const qs = options.provenanceCategory
    ? `?provenance_category=${encodeURIComponent(options.provenanceCategory)}`
    : "";
  return requestV1<ExperimentRecord[]>(
    `/projects/${encodeURIComponent(projectId)}/experiments${qs}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function recordExperimentResult(
  projectId: string,
  experimentId: string,
  body: {
    observed_yield_pct?: number | null;
    assay_type?: string | null;
    measurements: Record<string, unknown>;
    unit_overrides?: Record<string, string>;
    invalid_combinations?: InvalidCombinationRule[];
    provenance_category?: ProvenanceCategory;
    source_reference?: string | null;
    notes?: string | null;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ExperimentResultRecord>> {
  return requestV1<ExperimentResultRecord>(
    `/projects/${encodeURIComponent(projectId)}/experiments/${encodeURIComponent(experimentId)}/results`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export type ModelAlgorithm = "dummy" | "random_forest" | "gaussian_process";
export type AcquisitionFunction = "ei" | "random_search";
export type ObjectiveMode = "maximize" | "minimize";
export type RecommendationReviewStatus = "pending" | "approved" | "rejected" | "observed";

export interface ModelEvalPoint {
  row_index: number;
  actual: number;
  predicted: number;
  predicted_std: number;
  residual: number;
}

export interface ModelVersionRecord {
  id: string;
  project_id: string;
  dataset_version_id: string;
  created_by: string;
  algorithm: ModelAlgorithm | string;
  random_seed: number;
  target_variable: string | null;
  provenance_category: string;
  split_strategy: string | null;
  split_manifest: Record<string, unknown>;
  leakage_checks: Record<string, unknown>;
  hyperparams: Record<string, unknown>;
  feature_schema: Record<string, unknown>;
  metrics: {
    n_eval?: number;
    mae?: number;
    rmse?: number;
    r2?: number;
    max_abs_error?: number;
    mean_predicted_std?: number;
    ci95_coverage?: number;
    train_mae?: number;
    train_rmse?: number;
    train_r2?: number;
    generalization_gap_r2?: number;
    engine?: string;
    [key: string]: unknown;
  };
  diagnostics: {
    predicted_vs_actual?: ModelEvalPoint[];
    ols_summary?: Record<string, unknown>;
    encoded_feature_count?: number;
    [key: string]: unknown;
  };
  artifact_sha256: string | null;
  env_manifest: Record<string, string>;
  evidence_type: string;
  created_at: string;
}

export interface ModelComparisonBatchResponse {
  dataset_version_id: string;
  target_variable: string;
  provenance_category: string;
  split_strategy: string;
  leakage_checks: Record<string, unknown>;
  models: ModelVersionRecord[];
  best_model_id: string;
  best_algorithm: string;
}

export interface ConstraintCheckItem {
  rule_id: string;
  rule_type: string;
  passed: boolean;
  reason: string;
}

export interface RecommendationRecord {
  id: string;
  optimization_run_id: string;
  dataset_version_id: string | null;
  iteration: number;
  candidate_params: Record<string, unknown>;
  predicted_mean: number | null;
  predicted_std: number | null;
  acquisition_score: number | null;
  predicted_ci95: { low?: number; high?: number };
  explanation: string | null;
  constraint_validation_status: string;
  constraint_checks: ConstraintCheckItem[];
  hazard_flags: Record<string, unknown>;
  evidence_type: string;
  source_strategy: string;
  approval_status: RecommendationReviewStatus | string;
  reviewed_by: string | null;
  observed_experiment_result_id: string | null;
  actual_observed_value: number | null;
  created_at: string;
}

export interface BenchmarkIterationStat {
  iteration: number;
  mean: number;
  std: number;
  min: number;
  max: number;
}

export interface BenchmarkResultsData {
  status?: string;
  message?: string;
  objective_mode?: ObjectiveMode;
  initial_best?: number;
  budget_iters?: number;
  seeds?: number[];
  strictly_sequential_no_future_leakage?: boolean;
  bayesian_optimization?: {
    per_iteration: BenchmarkIterationStat[];
    final_mean: number;
    final_std: number;
  };
  random_search?: {
    per_iteration: BenchmarkIterationStat[];
    final_mean: number;
    final_std: number;
  };
  winner?: string;
  advantage_delta?: number;
  conclusion?: string;
  [key: string]: unknown;
}

export interface OptimizationRunRecord {
  id: string;
  project_id: string;
  dataset_version_id: string;
  model_version_id: string;
  created_by: string;
  acquisition_fn: AcquisitionFunction | string;
  target_variable: string | null;
  objective_mode: ObjectiveMode | string;
  xi: number;
  provenance_category: string;
  design_space: Record<string, unknown>;
  budget_iters: number;
  seed: number;
  status: string;
  benchmark_results: BenchmarkResultsData;
  notes: string | null;
  created_at: string;
  recommendations: RecommendationRecord[];
}

export async function trainProjectModels(
  projectId: string,
  body: {
    dataset_version_id: string;
    target_variable?: string | null;
    feature_variables?: string[] | null;
    algorithms?: ModelAlgorithm[];
    group_column?: string | null;
    test_size?: number;
    random_seed?: number;
    n_estimators?: number;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<ModelComparisonBatchResponse>> {
  return requestV1<ModelComparisonBatchResponse>(
    `/projects/${encodeURIComponent(projectId)}/models/train`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function listProjectModels(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<ModelVersionRecord[]>> {
  return requestV1<ModelVersionRecord[]>(
    `/projects/${encodeURIComponent(projectId)}/models`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function getProjectModel(
  projectId: string,
  modelId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<ModelVersionRecord>> {
  return requestV1<ModelVersionRecord>(
    `/projects/${encodeURIComponent(projectId)}/models/${encodeURIComponent(modelId)}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function createOptimizationRun(
  projectId: string,
  body: {
    dataset_version_id: string;
    model_version_id?: string | null;
    target_variable?: string | null;
    acquisition_fn?: AcquisitionFunction;
    objective_mode?: ObjectiveMode;
    xi?: number;
    budget_iters?: number;
    candidate_pool_size?: number;
    seed?: number;
    invalid_combinations?: InvalidCombinationRule[];
    run_benchmark?: boolean;
    benchmark_seeds?: number[];
    notes?: string | null;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<OptimizationRunRecord>> {
  return requestV1<OptimizationRunRecord>(
    `/projects/${encodeURIComponent(projectId)}/optimization/runs`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function listOptimizationRuns(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<OptimizationRunRecord[]>> {
  return requestV1<OptimizationRunRecord[]>(
    `/projects/${encodeURIComponent(projectId)}/optimization/runs`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function runOptimizationBenchmark(
  projectId: string,
  runId: string,
  body: { budget_iters?: number; seeds?: number[]; xi?: number },
  options: RequestOptions = {}
): Promise<ApiEnvelope<OptimizationRunRecord>> {
  return requestV1<OptimizationRunRecord>(
    `/projects/${encodeURIComponent(projectId)}/optimization/runs/${encodeURIComponent(runId)}/benchmark`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function reviewRecommendation(
  projectId: string,
  recommendationId: string,
  body: {
    approval_status: RecommendationReviewStatus;
    observed_experiment_result_id?: string | null;
    actual_observed_value?: number | null;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<RecommendationRecord>> {
  return requestV1<RecommendationRecord>(
    `/projects/${encodeURIComponent(projectId)}/optimization/recommendations/${encodeURIComponent(recommendationId)}/review`,
    { method: "PATCH", body: JSON.stringify(body) },
    options
  );
}

export type WorkflowApprovalDecision = "approved" | "rejected";
export type WorkflowApprovalItemType = "hypothesis" | "extraction_correction" | "recommendation";

export interface WorkflowApprovalQueueItem {
  gate: string;
  item_type: WorkflowApprovalItemType;
  item_id: string;
  title: string;
  summary: string;
  status: string;
  evidence_type: string;
  metadata: Record<string, unknown>;
}

export interface WorkflowNodeHistoryEntry {
  node: string;
  label: string;
  outcome: string;
  pending_count?: number;
  error_code?: string;
  summary?: Record<string, unknown>;
  timestamp: string;
}

export interface WorkflowJobRecord {
  id: string;
  project_id: string | null;
  created_by: string | null;
  job_type: string;
  idempotency_key: string;
  status: string;
  priority: number;
  attempt: number;
  max_attempts: number;
  progress_pct: number;
  current_stage: string | null;
  checkpoint_ref: string | null;
  workflow_thread_id: string | null;
  pause_requested: boolean;
  cancel_requested: boolean;
  lease_owner: string | null;
  lease_expires_at: string | null;
  next_run_at: string;
  checkpoint: Record<string, unknown>;
  result_refs: Record<string, unknown>;
  error_detail: { code?: string; message?: string; node?: string; retryable?: boolean } | null;
  pending_approvals: WorkflowApprovalQueueItem[];
  completed_nodes: string[];
  node_history: WorkflowNodeHistoryEntry[];
  infrastructure_notice: string;
  duplicate_reused: boolean;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResearchReportEpistemicSeparation {
  observed_results?: Array<Record<string, unknown>>;
  researcher_interpretations?: Array<Record<string, unknown>>;
  ai_generated_interpretations?: Array<Record<string, unknown>>;
  model_predictions?:
    | Array<Record<string, unknown>>
    | {
        surrogate_models?: Array<Record<string, unknown>>;
        candidate_recommendations?: Array<Record<string, unknown>>;
      };
}

export interface ResearchReportRecord {
  id: string;
  project_id: string;
  created_by: string;
  background_job_id: string | null;
  title: string;
  report_markdown: string;
  report_sha256: string | null;
  dataset_version_ids: string[];
  model_version_ids: string[];
  optimization_run_ids: string[];
  provenance_manifest: Record<string, unknown>;
  evidence_summary: ResearchReportEpistemicSeparation & Record<string, unknown>;
  structured_sections: {
    epistemic_separation?: ResearchReportEpistemicSeparation;
    [key: string]: unknown;
  };
  limitations: string[];
  uncertainties: string[];
  created_at: string;
}

export async function startResearchWorkflow(
  projectId: string,
  body: {
    idempotency_key: string;
    dataset_version_id?: string | null;
    question_id?: string | null;
    budget_iters?: number;
    xi?: number;
    random_seed?: number;
    max_nodes_per_invocation?: number;
    max_attempts?: number;
    loop_retrain_if_observed?: boolean;
    inject_transient_failure_once?: string | null;
    auto_draft_hypothesis?: boolean;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<WorkflowJobRecord>> {
  return requestV1<WorkflowJobRecord>(
    `/projects/${encodeURIComponent(projectId)}/workflows/start`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function listWorkflowJobs(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<WorkflowJobRecord[]>> {
  return requestV1<WorkflowJobRecord[]>(
    `/projects/${encodeURIComponent(projectId)}/workflows/jobs`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function getWorkflowJob(
  projectId: string,
  jobId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<WorkflowJobRecord>> {
  return requestV1<WorkflowJobRecord>(
    `/projects/${encodeURIComponent(projectId)}/workflows/jobs/${encodeURIComponent(jobId)}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function pauseWorkflowJob(
  projectId: string,
  jobId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<WorkflowJobRecord>> {
  return requestV1<WorkflowJobRecord>(
    `/projects/${encodeURIComponent(projectId)}/workflows/jobs/${encodeURIComponent(jobId)}/pause`,
    { method: "POST" },
    options
  );
}

export async function resumeWorkflowJob(
  projectId: string,
  jobId: string,
  body: { max_nodes_per_invocation?: number; reclaim_stale_lease?: boolean } = {},
  options: RequestOptions = {}
): Promise<ApiEnvelope<WorkflowJobRecord>> {
  return requestV1<WorkflowJobRecord>(
    `/projects/${encodeURIComponent(projectId)}/workflows/jobs/${encodeURIComponent(jobId)}/resume`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function retryWorkflowJob(
  projectId: string,
  jobId: string,
  body: { max_nodes_per_invocation?: number; reclaim_stale_lease?: boolean } = {},
  options: RequestOptions = {}
): Promise<ApiEnvelope<WorkflowJobRecord>> {
  return requestV1<WorkflowJobRecord>(
    `/projects/${encodeURIComponent(projectId)}/workflows/jobs/${encodeURIComponent(jobId)}/retry`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function cancelWorkflowJob(
  projectId: string,
  jobId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<WorkflowJobRecord>> {
  return requestV1<WorkflowJobRecord>(
    `/projects/${encodeURIComponent(projectId)}/workflows/jobs/${encodeURIComponent(jobId)}/cancel`,
    { method: "POST" },
    options
  );
}

export async function submitWorkflowApproval(
  projectId: string,
  jobId: string,
  body: {
    item_type: WorkflowApprovalItemType;
    item_id: string;
    decision: WorkflowApprovalDecision;
    note?: string | null;
    corrected_value?: string | null;
    corrected_unit?: string | null;
    observed_experiment_result_id?: string | null;
    actual_observed_value?: number | null;
    auto_resume?: boolean;
  },
  options: RequestOptions = {}
): Promise<ApiEnvelope<WorkflowJobRecord>> {
  return requestV1<WorkflowJobRecord>(
    `/projects/${encodeURIComponent(projectId)}/workflows/jobs/${encodeURIComponent(jobId)}/approve`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function generateProjectResearchReport(
  projectId: string,
  body: {
    background_job_id?: string | null;
    title?: string | null;
    extra_limitations?: string[];
    extra_uncertainties?: string[];
  } = {},
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchReportRecord>> {
  return requestV1<ResearchReportRecord>(
    `/projects/${encodeURIComponent(projectId)}/reports/generate`,
    { method: "POST", body: JSON.stringify(body) },
    options
  );
}

export async function listProjectResearchReports(
  projectId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchReportRecord[]>> {
  return requestV1<ResearchReportRecord[]>(
    `/projects/${encodeURIComponent(projectId)}/reports`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export async function getProjectResearchReport(
  projectId: string,
  reportId: string,
  options: RequestOptions = {}
): Promise<ApiEnvelope<ResearchReportRecord>> {
  return requestV1<ResearchReportRecord>(
    `/projects/${encodeURIComponent(projectId)}/reports/${encodeURIComponent(reportId)}`,
    { method: "GET", cache: "no-store" },
    options
  );
}

export function buildResearchReportExportPath(
  baseUrl: string,
  projectId: string,
  reportId: string,
  format: "markdown" | "json" = "markdown"
): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return `${cleanBase}/api/v1/projects/${encodeURIComponent(projectId)}/reports/${encodeURIComponent(reportId)}/export?format=${format}`;
}

