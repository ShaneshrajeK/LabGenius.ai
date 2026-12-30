export type PreviewVariableRole = "independent" | "dependent";
export type PreviewVariableType = "numerical" | "categorical";
export type PreviewConstraintType =
  | "range_bound"
  | "linear_sum"
  | "exclusion"
  | "conditional"
  | "custom";
export type PreviewQuestionStatus = "open" | "investigating" | "answered" | "deferred";

export interface PreviewVariableSpec {
  key: string;
  label: string;
  role: PreviewVariableRole;
  variable_type: PreviewVariableType;
  unit: string | null;
  required: boolean;
  min_value: number | null;
  max_value: number | null;
  allowed_values: string[] | null;
  description: string | null;
}

export interface PreviewConstraintSpec {
  id: string;
  name: string;
  constraint_type: PreviewConstraintType;
  expression: string;
  variable_keys: string[];
  description: string | null;
}

export interface PreviewExperimentSchema {
  independent_variables: PreviewVariableSpec[];
  dependent_variables: PreviewVariableSpec[];
  constraints: PreviewConstraintSpec[];
}

export interface PreviewQuestion {
  id: string;
  question_text: string;
  objective: string | null;
  rationale: string | null;
  target_metric: string | null;
  status: PreviewQuestionStatus;
  priority: number;
  created_at: string;
}

export interface PreviewHistoryEntry {
  timestamp: string;
  event_type: string;
  summary: string;
  changed_fields: string[];
}

export interface PreviewProject {
  id: string;
  title: string;
  slug: string;
  domain: string;
  description: string | null;
  research_objective: string | null;
  visibility: "private" | "shared" | "public";
  data_classification: "public" | "internal" | "confidential";
  status: "active" | "archived";
  experiment_schema: PreviewExperimentSchema;
  questions: PreviewQuestion[];
  research_history: PreviewHistoryEntry[];
  archived_at: string | null;
}

export interface Module04EndpointSpec {
  id: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  authz: string;
  summary: string;
  validationRule: string;
}

export const MODULE_04_ENDPOINTS: Module04EndpointSpec[] = [
  {
    id: "proj-list",
    method: "GET",
    path: "/api/v1/projects?status=active|archived|all&owned_only=bool",
    authz: "Authenticated caller (RLS + owner/public/workspace filter)",
    summary: "List user-owned or accessible projects with question counts and experiment schemas.",
    validationRule: "status in {active, archived, all}",
  },
  {
    id: "proj-create",
    method: "POST",
    path: "/api/v1/projects",
    authz: "Authenticated caller (assigned as owner_id)",
    summary: "Create a project with domain, research_objective, and configurable experiment_schema.",
    validationRule: "Unique slug; Pydantic ExperimentSchemaConfig; appends project.created history",
  },
  {
    id: "proj-detail",
    method: "GET",
    path: "/api/v1/projects/{project_id}",
    authz: "authorize_project_read (owner, public, or workspace member)",
    summary: "Retrieve full project metadata, experiment schema, ordered questions, and history.",
    validationRule: "403 PROJECT_ACCESS_DENIED on cross-user private access",
  },
  {
    id: "proj-patch",
    method: "PATCH",
    path: "/api/v1/projects/{project_id}",
    authz: "authorize_project_owner (strict owner-only)",
    summary: "Update title, description, domain, visibility, classification, objective, or schema.",
    validationRule: "Tracks changed_fields in research_history; manages archived_at on status change",
  },
  {
    id: "proj-schema",
    method: "PUT",
    path: "/api/v1/projects/{project_id}/schema",
    authz: "authorize_project_owner (strict owner-only)",
    summary: "Replace independent/dependent variables, bounds/categories, and constraints.",
    validationRule: "min_value < max_value; unique keys; constraint variable_keys must exist",
  },
  {
    id: "proj-archive",
    method: "POST",
    path: "/api/v1/projects/{project_id}/archive",
    authz: "authorize_project_owner",
    summary: "Archive project (status='archived', sets archived_at) while preserving history.",
    validationRule: "Appends project.archived entry to research_history",
  },
  {
    id: "proj-restore",
    method: "POST",
    path: "/api/v1/projects/{project_id}/restore",
    authz: "authorize_project_owner",
    summary: "Restore an archived project back to status='active' and clear archived_at.",
    validationRule: "Appends project.restored entry to research_history",
  },
  {
    id: "proj-history",
    method: "GET",
    path: "/api/v1/projects/{project_id}/history",
    authz: "authorize_project_read",
    summary: "Return project research history timeline (newest first).",
    validationRule: "Preserves timestamp, actor_id, event_type, summary, changed_fields",
  },
  {
    id: "q-crud",
    method: "POST",
    path: "/api/v1/projects/{project_id}/questions",
    authz: "authorize_project_owner (GET uses read authz; PATCH/DELETE owner-only)",
    summary: "Create, update status/priority, or delete structured research questions.",
    validationRule: "priority 1..5; status in {open, investigating, answered, deferred}; target_metric check",
  },
];

export const MODULE_04_FILES = [
  {
    path: "backend/alembic/versions/0003_module_04_project_management.py",
    layer: "Database Migration",
    responsibility:
      "Extends approved research_projects and research_questions tables with research_objective, experiment_schema JSONB, research_history JSONB, archived_at, rationale, target_metric, and CHECK constraints.",
  },
  {
    path: "backend/app/core/schema_validation.py",
    layer: "Validation Core",
    responsibility:
      "Framework-agnostic validators for numerical bounds (min < max), categorical unique options, variable key uniqueness, constraint variable bindings, and history appending.",
  },
  {
    path: "backend/app/schemas/projects.py",
    layer: "Pydantic v2 Schemas",
    responsibility:
      "ExperimentVariableSpec, ExperimentalConstraintSpec, ExperimentSchemaConfig, ProjectCreate/Update/SchemaUpdate, and ResearchQuestion CRUD contracts.",
  },
  {
    path: "backend/app/api/v1/projects.py",
    layer: "FastAPI Router",
    responsibility:
      "Versioned CRUD endpoints for projects, archive/restore, schema updates, research questions, and history with ownership RBAC and audit events.",
  },
  {
    path: "frontend/src/components/projects/*",
    layer: "Next.js UI",
    responsibility:
      "Project dashboard, creation/configuration forms, objective & research question editor, variable & constraint configurator, and research history table.",
  },
  {
    path: "backend/tests/test_projects_module04.py",
    layer: "Tests",
    responsibility:
      "Verifies project CRUD, cross-user 403 isolation, Pydantic 422 invalid ranges/categories/constraints, question lifecycle, and research history.",
  },
] as const;

export const SCHEMA_VALIDATION_RULES = [
  {
    rule: "No globally mandatory parameters",
    detail:
      "Temperature, catalyst loading, reaction time, and solvent are NOT hardcoded or globally required. Every project declares its own variables cleanly from an empty schema.",
  },
  {
    rule: "Numerical range validation",
    detail:
      "Numerical variables reject allowed_values, NaN/Inf, booleans, and min_value >= max_value.",
  },
  {
    rule: "Categorical option validation",
    detail:
      "Categorical variables reject min_value/max_value, require >= 1 non-empty option, and reject case-insensitive duplicates.",
  },
  {
    rule: "Global variable key uniqueness",
    detail:
      "Keys (^[a-z][a-z0-9_]{1,63}$) must be unique across both independent_variables and dependent_variables.",
  },
  {
    rule: "Referential constraint integrity",
    detail:
      "Every experimental constraint must reference at least one declared variable_key existing in the project schema.",
  },
] as const;

const VAR_KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;
const CONSTRAINT_ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;

export function validatePreviewVariable(
  draft: PreviewVariableSpec,
  existingKeys: Set<string>
): string | null {
  const key = draft.key.trim().toLowerCase();
  if (!VAR_KEY_RE.test(key)) {
    return "Variable key must be 2-64 lowercase letters, digits, or underscores starting with a letter.";
  }
  if (existingKeys.has(key)) {
    return `Duplicate variable key '${key}' in project schema.`;
  }
  if (draft.label.trim().length < 2) {
    return "Display label must be at least 2 characters.";
  }
  if (draft.variable_type === "numerical") {
    if (
      draft.min_value !== null &&
      draft.max_value !== null &&
      draft.min_value >= draft.max_value
    ) {
      return `Invalid range on '${key}': min_value (${draft.min_value}) must be strictly less than max_value (${draft.max_value}).`;
    }
  } else {
    const opts = (draft.allowed_values ?? []).map((x) => x.trim()).filter(Boolean);
    if (opts.length === 0) {
      return `Categorical variable '${key}' must specify at least one allowed value.`;
    }
    const seen = new Set<string>();
    for (const o of opts) {
      const f = o.toLowerCase();
      if (seen.has(f)) {
        return `Categorical variable '${key}' contains duplicate allowed value '${o}'.`;
      }
      seen.add(f);
    }
  }
  return null;
}

export function validatePreviewConstraint(
  draft: PreviewConstraintSpec,
  declaredKeys: Set<string>,
  existingIds: Set<string>
): string | null {
  const id = draft.id.trim().toLowerCase();
  if (!CONSTRAINT_ID_RE.test(id)) {
    return "Constraint id must be 2-64 lowercase alphanumeric, hyphen, or underscore characters.";
  }
  if (existingIds.has(id)) {
    return `Duplicate constraint id '${id}'.`;
  }
  if (draft.name.trim().length < 2) {
    return "Constraint name must be at least 2 characters.";
  }
  if (draft.expression.trim().length < 3) {
    return "Constraint expression must be at least 3 characters.";
  }
  if (draft.variable_keys.length === 0) {
    return "Select at least one declared variable for the constraint.";
  }
  for (const vk of draft.variable_keys) {
    if (!declaredKeys.has(vk)) {
      return `Constraint references undeclared variable '${vk}'.`;
    }
  }
  return null;
}
