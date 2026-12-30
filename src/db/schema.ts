// src/db/schema.ts
// Complete 23-entity LABGENIUS PostgreSQL schema managed via Drizzle ORM.
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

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

export interface HistoryEntry {
  timestamp: string;
  actor_email: string;
  action: string;
  summary: string;
}

// 1. users
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  uid: text("uid").notNull().unique(),
  email: text("email").notNull(),
  fullName: text("full_name"),
  role: text("role").notNull().default("researcher"),
  isActive: boolean("is_active").notNull().default(true),
  lastLoginAt: timestamp("last_login_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 2. research_projects
export const researchProjects = pgTable("research_projects", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerId: integer("owner_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  researchObjective: text("research_objective").notNull().default(""),
  domain: text("domain").notNull().default("general"),
  status: text("status").notNull().default("active"),
  visibility: text("visibility").notNull().default("private"),
  experimentSchema: jsonb("experiment_schema")
    .$type<ExperimentSchemaConfig>()
    .notNull()
    .default({
      independent_variables: [],
      dependent_variables: [],
      constraints: [],
    }),
  researchHistory: jsonb("research_history")
    .$type<HistoryEntry[]>()
    .notNull()
    .default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 3. research_questions
export const researchQuestions = pgTable("research_questions", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  questionText: text("question_text").notNull(),
  priority: text("priority").notNull().default("medium"),
  status: text("status").notNull().default("open"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 4. papers
export const papers = pgTable("papers", {
  id: uuid("id").defaultRandom().primaryKey(),
  doi: text("doi").unique(),
  title: text("title").notNull(),
  authors: jsonb("authors").$type<string[]>().notNull().default([]),
  abstract: text("abstract"),
  journal: text("journal"),
  publicationDate: text("publication_date"),
  publicationYear: integer("publication_year"),
  sourceProvider: text("source_provider").notNull().default("manual"),
  sourceUrl: text("source_url"),
  isOpenAccess: boolean("is_open_access").notNull().default(false),
  license: text("license"),
  pdfUrl: text("pdf_url"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 5. project_papers
export const projectPapers = pgTable("project_papers", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  paperId: uuid("paper_id")
    .references(() => papers.id, { onDelete: "cascade" })
    .notNull(),
  storageKey: text("storage_key"),
  filename: text("filename"),
  fileSizeBytes: integer("file_size_bytes"),
  sha256: text("sha256"),
  notes: text("notes"),
  addedByUserId: integer("added_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 6. document_jobs
export const documentJobs = pgTable("document_jobs", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  paperId: uuid("paper_id")
    .references(() => papers.id, { onDelete: "cascade" })
    .notNull(),
  filename: text("filename").notNull(),
  sha256: text("sha256").notNull(),
  fileSizeBytes: integer("file_size_bytes").notNull().default(0),
  status: text("status").notNull().default("queued"),
  parserEngine: text("parser_engine").notNull().default("pdfjs-dist+gemini"),
  attempt: integer("attempt").notNull().default(1),
  maxAttempts: integer("max_attempts").notNull().default(3),
  progressPct: integer("progress_pct").notNull().default(0),
  checkpoint: jsonb("checkpoint").$type<Record<string, unknown>>().notNull().default({}),
  errorDetail: jsonb("error_detail").$type<{ code: string; message: string; retryable: boolean } | null>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 7. document_chunks
export const documentChunks = pgTable("document_chunks", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  paperId: uuid("paper_id")
    .references(() => papers.id, { onDelete: "cascade" })
    .notNull(),
  pageNum: integer("page_num").notNull().default(1),
  chunkIndex: integer("chunk_index").notNull().default(0),
  sectionTitle: text("section_title").notNull().default("Body"),
  content: text("content").notNull(),
  tokenCount: integer("token_count").notNull().default(0),
  embedding: jsonb("embedding").$type<number[] | null>(),
  embeddingModel: text("embedding_model"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 8. extracted_findings
export const extractedFindings = pgTable("extracted_findings", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  paperId: uuid("paper_id")
    .references(() => papers.id, { onDelete: "cascade" })
    .notNull(),
  jobId: uuid("job_id").references(() => documentJobs.id, { onDelete: "set null" }),
  category: text("category").notNull(),
  pageNum: integer("page_num").notNull().default(1),
  sectionTitle: text("section_title").notNull().default("Body"),
  evidenceText: text("evidence_text").notNull(),
  extractedValue: text("extracted_value"),
  unit: text("unit"),
  uncertaintyNote: text("uncertainty_note"),
  findingText: text("finding_text").notNull(),
  evidenceType: text("evidence_type").notNull().default("published_experimental"),
  isAiInterpretation: boolean("is_ai_interpretation").notNull().default(false),
  confidence: doublePrecision("confidence"),
  verificationStatus: text("verification_status").notNull().default("pending"),
  verificationNote: text("verification_note"),
  quoteVerified: boolean("quote_verified").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 9. evidence_references
export const evidenceReferences = pgTable("evidence_references", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  findingId: uuid("finding_id")
    .references(() => extractedFindings.id, { onDelete: "cascade" })
    .notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  supportStance: text("support_stance").notNull().default("supporting"),
  rationale: text("rationale"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 10. chemicals
export const chemicals = pgTable("chemicals", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  name: text("name").notNull(),
  smiles: text("smiles").notNull(),
  canonicalSmiles: text("canonical_smiles").notNull(),
  inchiKey: text("inchi_key").notNull(),
  molecularFormula: text("molecular_formula").notNull(),
  molecularWeight: doublePrecision("molecular_weight").notNull(),
  logp: doublePrecision("logp").notNull(),
  tpsa: doublePrecision("tpsa").notNull(),
  hbd: integer("hbd").notNull(),
  hba: integer("hba").notNull(),
  rotatableBonds: integer("rotatable_bonds").notNull(),
  role: text("role").notNull().default("component"),
  sourceNote: text("source_note").notNull().default("estimated_ts_smiles_parser"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 11. reactions
export const reactions = pgTable("reactions", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  name: text("name").notNull(),
  reactionFamily: text("reaction_family").notNull().default("general"),
  notes: text("notes").notNull().default(""),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 12. reaction_components
export const reactionComponents = pgTable("reaction_components", {
  id: uuid("id").defaultRandom().primaryKey(),
  reactionId: uuid("reaction_id")
    .references(() => reactions.id, { onDelete: "cascade" })
    .notNull(),
  chemicalId: uuid("chemical_id")
    .references(() => chemicals.id, { onDelete: "cascade" })
    .notNull(),
  role: text("role").notNull().default("reactant"),
  stoichiometry: doublePrecision("stoichiometry"),
  unit: text("unit"),
});

// 13. hypotheses
export const hypotheses = pgTable("hypotheses", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  questionId: uuid("question_id").references(() => researchQuestions.id, {
    onDelete: "set null",
  }),
  title: text("title").notNull(),
  status: text("status").notNull().default("draft"),
  currentVersion: integer("current_version").notNull().default(1),
  createdByUserId: integer("created_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 14. hypothesis_versions
export const hypothesisVersions = pgTable("hypothesis_versions", {
  id: uuid("id").defaultRandom().primaryKey(),
  hypothesisId: uuid("hypothesis_id")
    .references(() => hypotheses.id, { onDelete: "cascade" })
    .notNull(),
  versionNumber: integer("version_number").notNull().default(1),
  statement: text("statement").notNull(),
  scientificRationale: text("scientific_rationale").notNull(),
  independentVariables: jsonb("independent_variables").$type<string[]>().notNull().default([]),
  dependentVariables: jsonb("dependent_variables").$type<string[]>().notNull().default([]),
  supportingEvidence: jsonb("supporting_evidence")
    .$type<Array<{ ref_id: string; target_type: string; rationale: string }>>()
    .notNull()
    .default([]),
  contradictoryEvidence: jsonb("contradictory_evidence")
    .$type<Array<{ ref_id: string; target_type: string; rationale: string }>>()
    .notNull()
    .default([]),
  assumptions: jsonb("assumptions").$type<string[]>().notNull().default([]),
  limitations: jsonb("limitations").$type<string[]>().notNull().default([]),
  testPlan: text("test_plan").notNull().default(""),
  confidenceScore: doublePrecision("confidence_score"),
  approvalStatus: text("approval_status").notNull().default("draft"),
  reviewerNote: text("reviewer_note"),
  isImmutable: boolean("is_immutable").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 15. experiments
export const experiments = pgTable("experiments", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  title: text("title").notNull(),
  provenanceCategory: text("provenance_category").notNull().default("user_entered"),
  parameters: jsonb("parameters").$type<Record<string, unknown>>().notNull().default({}),
  notes: text("notes").notNull().default(""),
  sourceRef: text("source_ref"),
  status: text("status").notNull().default("completed"),
  createdByUserId: integer("created_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 16. experiment_results
export const experimentResults = pgTable("experiment_results", {
  id: uuid("id").defaultRandom().primaryKey(),
  experimentId: uuid("experiment_id")
    .references(() => experiments.id, { onDelete: "cascade" })
    .notNull(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  assayType: text("assay_type").notNull().default("HPLC"),
  targetVariable: text("target_variable").notNull().default("yield"),
  observedValue: doublePrecision("observed_value").notNull(),
  unit: text("unit").notNull().default("%"),
  uncertainty: doublePrecision("uncertainty"),
  measurements: jsonb("measurements").$type<Record<string, unknown>>().notNull().default({}),
  provenanceCategory: text("provenance_category").notNull().default("user_entered"),
  notes: text("notes").notNull().default(""),
  recordedAt: timestamp("recorded_at").defaultNow().notNull(),
});

// 17. datasets
export const datasets = pgTable("datasets", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  reactionFamily: text("reaction_family").notNull().default(""),
  provenanceCategory: text("provenance_category").notNull().default("user_entered"),
  originalFilename: text("original_filename").notNull(),
  originalCsv: text("original_csv").notNull(),
  originalSha256: text("original_sha256").notNull(),
  createdByUserId: integer("created_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 18. dataset_versions
export const datasetVersions = pgTable("dataset_versions", {
  id: uuid("id").defaultRandom().primaryKey(),
  datasetId: uuid("dataset_id")
    .references(() => datasets.id, { onDelete: "cascade" })
    .notNull(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  versionNumber: integer("version_number").notNull().default(1),
  isOriginal: boolean("is_original").notNull().default(false),
  rows: jsonb("rows").$type<Array<Record<string, unknown>>>().notNull().default([]),
  rowCount: integer("row_count").notNull().default(0),
  columnMapping: jsonb("column_mapping").$type<Record<string, string>>().notNull().default({}),
  processingConfig: jsonb("processing_config").$type<Record<string, unknown>>().notNull().default({}),
  validationReport: jsonb("validation_report").$type<Record<string, unknown>>().notNull().default({}),
  dataSha256: text("data_sha256").notNull(),
  notes: text("notes").notNull().default(""),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 19. model_versions
export const modelVersions = pgTable("model_versions", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  datasetVersionId: uuid("dataset_version_id")
    .references(() => datasetVersions.id, { onDelete: "cascade" })
    .notNull(),
  algorithm: text("algorithm").notNull(),
  targetColumn: text("target_column").notNull(),
  featureColumns: jsonb("feature_columns").$type<string[]>().notNull().default([]),
  hyperparameters: jsonb("hyperparameters").$type<Record<string, unknown>>().notNull().default({}),
  randomSeed: integer("random_seed").notNull().default(42),
  splitStrategy: text("split_strategy").notNull().default("group_aware_holdout"),
  metrics: jsonb("metrics")
    .$type<{ mae: number; rmse: number; r2: number; n_train: number; n_test: number }>()
    .notNull(),
  predictionsPreview: jsonb("predictions_preview")
    .$type<Array<{ actual: number; predicted: number; std: number; residual: number }>>()
    .notNull()
    .default([]),
  trainingMetadata: jsonb("training_metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 20. optimization_runs
export const optimizationRuns = pgTable("optimization_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  datasetVersionId: uuid("dataset_version_id")
    .references(() => datasetVersions.id, { onDelete: "cascade" })
    .notNull(),
  modelVersionId: uuid("model_version_id").references(() => modelVersions.id, {
    onDelete: "set null",
  }),
  objectiveMode: text("objective_mode").notNull().default("maximize"),
  acquisitionFunction: text("acquisition_function").notNull().default("EI"),
  xi: doublePrecision("xi").notNull().default(0.01),
  budgetIterations: integer("budget_iterations").notNull().default(5),
  randomSeed: integer("random_seed").notNull().default(42),
  status: text("status").notNull().default("completed"),
  benchmarkReport: jsonb("benchmark_report").$type<Record<string, unknown> | null>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 21. recommendations
export const recommendations = pgTable("recommendations", {
  id: uuid("id").defaultRandom().primaryKey(),
  optimizationRunId: uuid("optimization_run_id")
    .references(() => optimizationRuns.id, { onDelete: "cascade" })
    .notNull(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  iteration: integer("iteration").notNull().default(1),
  candidateParameters: jsonb("candidate_parameters").$type<Record<string, unknown>>().notNull(),
  predictedMean: doublePrecision("predicted_mean").notNull(),
  predictedStd: doublePrecision("predicted_std").notNull(),
  acquisitionScore: doublePrecision("acquisition_score").notNull(),
  evidenceType: text("evidence_type").notNull().default("model_predicted"),
  reviewStatus: text("review_status").notNull().default("pending"),
  actualObservedValue: doublePrecision("actual_observed_value"),
  reviewerNote: text("reviewer_note"),
  linkedExperimentId: uuid("linked_experiment_id").references(() => experiments.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 22. research_reports
export const researchReports = pgTable("research_reports", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  title: text("title").notNull(),
  backgroundJobId: uuid("background_job_id"),
  sections: jsonb("sections")
    .$type<Array<{ number: number; title: string; epistemic_class: string; content: string }>>()
    .notNull()
    .default([]),
  reportMarkdown: text("report_markdown").notNull(),
  contentSha256: text("content_sha256").notNull(),
  createdByUserId: integer("created_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 23. background_jobs
export const backgroundJobs = pgTable("background_jobs", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .references(() => researchProjects.id, { onDelete: "cascade" })
    .notNull(),
  jobType: text("job_type").notNull().default("research_workflow"),
  idempotencyKey: text("idempotency_key").notNull(),
  status: text("status").notNull().default("queued"),
  currentNode: text("current_node").notNull().default("research_input_validation"),
  progressPct: integer("progress_pct").notNull().default(0),
  attempt: integer("attempt").notNull().default(1),
  maxAttempts: integer("max_attempts").notNull().default(3),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
  checkpointHistory: jsonb("checkpoint_history")
    .$type<Array<{ node: string; status: string; timestamp: string; note?: string }>>()
    .notNull()
    .default([]),
  pendingApprovals: jsonb("pending_approvals")
    .$type<Array<{ gate_id: string; node: string; prompt: string; status: string }>>()
    .notNull()
    .default([]),
  errorDetail: jsonb("error_detail").$type<{ code: string; message: string; retryable: boolean } | null>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
