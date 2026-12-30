// src/lib/workspaceTypes.ts
export type WorkspaceScreenId =
  | "dashboard"
  | "workspace"
  | "literature"
  | "evidence"
  | "chemistry"
  | "hypotheses"
  | "designer"
  | "analysis"
  | "modeling"
  | "optimization"
  | "reports"
  | "settings"
  | "auth";

export type ProjectTabId =
  | "overview"
  | "literature"
  | "evidence"
  | "hypotheses"
  | "experiments"
  | "datasets"
  | "models"
  | "optimization"
  | "reports";

export interface DbUserProfile {
  id: number;
  uid: string;
  email: string;
  fullName: string | null;
  role: string;
}

export interface ExperimentVariableDef {
  key: string;
  label: string;
  variable_type: "numerical" | "categorical";
  unit?: string;
  min_value?: number | null;
  max_value?: number | null;
  allowed_values?: string[];
  required: boolean;
  description?: string;
}

export interface ExperimentConstraintDef {
  id: string;
  label: string;
  constraint_type: "range" | "sum_max" | "sum_min" | "exclude_combination";
  variables: string[];
  threshold?: number | null;
  forbidden_values?: Record<string, string>;
  description?: string;
}

export interface ExperimentSchemaConfig {
  independent_variables: ExperimentVariableDef[];
  dependent_variables: ExperimentVariableDef[];
  constraints: ExperimentConstraintDef[];
}

export interface ResearchQuestionItem {
  id: string;
  projectId: string;
  questionText: string;
  priority: string;
  status: string;
  createdAt: string;
}

export interface ProjectRecord {
  id: string;
  ownerId: number;
  title: string;
  description: string;
  researchObjective: string;
  domain: string;
  status: "active" | "archived";
  experimentSchema: ExperimentSchemaConfig;
  researchHistory: Array<{
    timestamp: string;
    actor_email: string;
    action: string;
    summary: string;
  }>;
  questions: ResearchQuestionItem[];
  createdAt: string;
  updatedAt: string;
}

export interface SavedPaperItem {
  linkId: string;
  paperId: string;
  doi: string | null;
  title: string;
  authors: string[];
  abstract: string | null;
  journal: string | null;
  publicationDate: string | null;
  publicationYear: number | null;
  sourceProvider: string;
  sourceUrl: string | null;
  isOpenAccess: boolean;
  license: string | null;
  pdfUrl: string | null;
  filename: string | null;
  fileSizeBytes: number | null;
  notes: string | null;
  createdAt: string;
}

export interface DocumentJobItem {
  id: string;
  projectId: string;
  paperId: string | null;
  filename: string;
  sha256: string;
  fileSizeBytes: number;
  status: string;
  progressPct: number;
  checkpoint: Record<string, unknown> | null;
  errorDetail: { code?: string; message?: string; retryable?: boolean } | null;
  createdAt: string;
  updatedAt: string;
}

export interface FindingItem {
  id: string;
  projectId: string;
  paperId: string;
  jobId: string | null;
  category: string;
  pageNum: number;
  sectionTitle: string;
  evidenceText: string;
  extractedValue: string | null;
  unit: string | null;
  uncertaintyNote: string | null;
  findingText: string;
  evidenceType: string;
  isAiInterpretation: boolean;
  confidence: number | null;
  quoteVerified: boolean;
  verificationStatus: "pending" | "approved" | "rejected";
  verificationNote: string | null;
  createdAt: string;
}

export interface ChemicalItem {
  id: string;
  name: string;
  smiles: string;
  canonicalSmiles: string | null;
  inchiKey: string;
  molecularFormula: string;
  molecularWeight: number;
  logp: number;
  tpsa: number;
  hbd: number;
  hba: number;
  rotatableBonds: number;
  role: string;
  sourceNote: string;
  createdAt: string;
}

export interface ReactionItem {
  id: string;
  projectId: string;
  name: string;
  reactionFamily: string;
  notes: string;
  createdAt: string;
}

export interface HypothesisVersionItem {
  id: string;
  versionNumber: number;
  statement: string;
  scientificRationale: string;
  independentVariables: string[];
  dependentVariables: string[];
  supportingEvidence: Array<{ ref_id: string; target_type: string; rationale: string }>;
  contradictoryEvidence: Array<{ ref_id: string; target_type: string; rationale: string }>;
  assumptions: string[];
  limitations: string[];
  testPlan: string;
  confidenceScore: number | null;
  approvalStatus: string;
  reviewerNote: string | null;
  isImmutable: boolean;
  createdAt: string;
}

export interface HypothesisItem {
  id: string;
  projectId: string;
  questionId: string | null;
  title: string;
  status: string;
  currentVersion: number;
  createdAt: string;
  versions: HypothesisVersionItem[];
}

export interface DatasetVersionItem {
  id: string;
  datasetId: string;
  versionNumber: number;
  isOriginal: boolean;
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  dataSha256: string;
  validationReport: {
    row_count?: number;
    missing_cells?: Array<{ row_index: number; column: string }>;
    duplicate_row_indices?: number[];
    outlier_flags?: Array<{ row_index: number; column: string; value: number; z_score: number }>;
    range_violations?: Array<{ row_index: number; column: string; value: number; bound: string }>;
    categorical_violations?: Array<{ row_index: number; column: string; value: string }>;
  };
  notes: string;
  createdAt: string;
}

export interface DatasetItem {
  id: string;
  name: string;
  description: string;
  reactionFamily: string;
  provenanceCategory: string;
  originalFilename: string;
  originalSha256: string;
  versions: DatasetVersionItem[];
  createdAt: string;
}

export interface ModelVersionItem {
  id: string;
  datasetVersionId: string;
  algorithm: string;
  targetColumn: string;
  featureColumns: string[];
  randomSeed: number;
  metrics: { mae: number; rmse: number; r2: number; n_train: number; n_test: number };
  predictionsPreview: Array<{ actual: number; predicted: number; std: number; residual: number }>;
  createdAt: string;
}

export interface RecommendationItem {
  id: string;
  optimizationRunId: string;
  iteration: number;
  candidateParameters: Record<string, unknown>;
  predictedMean: number;
  predictedStd: number;
  acquisitionScore: number;
  evidenceType: string;
  reviewStatus: string;
  actualObservedValue: number | null;
  reviewerNote: string | null;
}

export interface OptimizationRunItem {
  id: string;
  datasetVersionId: string;
  objectiveMode: string;
  acquisitionFunction: string;
  xi: number;
  budgetIterations: number;
  status?: string;
  benchmarkReport: {
    steps?: number[];
    bo_best_mean?: number[];
    random_best_mean?: number[];
    observed_best?: number;
    objective_mode?: string;
  } | null;
  recommendations: RecommendationItem[];
  createdAt: string;
}

export interface WorkflowJobItem {
  id: string;
  idempotencyKey: string;
  status: string;
  currentNode: string;
  progressPct: number;
  checkpointHistory: Array<{ node: string; status: string; timestamp: string; note?: string }>;
  pendingApprovals: Array<{ gate_id: string; node: string; prompt: string; status: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface ReportItem {
  id: string;
  title: string;
  sections: Array<{ number: number; title: string; epistemic_class: string; content: string }>;
  reportMarkdown: string;
  contentSha256: string;
  createdAt: string;
}

export interface ExperimentItem {
  id: string;
  title: string;
  provenanceCategory: string;
  parameters: Record<string, unknown>;
  notes: string;
  createdAt: string;
  results: Array<{
    id: string;
    assayType: string;
    targetVariable: string;
    observedValue: number;
    unit: string;
  }>;
}

export function extractErrorMessage(json: unknown, fallback: string): string {
  if (json && typeof json === "object" && "error" in json) {
    const errObj = (json as { error?: { message?: string; code?: string } }).error;
    if (errObj?.message) return errObj.message;
  }
  return fallback;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
