export type VariableRole = "independent" | "dependent";
export type VariableType = "numerical" | "categorical";
export type ConstraintType =
  | "range_bound"
  | "linear_sum"
  | "exclusion"
  | "conditional"
  | "custom";

export interface ExperimentVariableSpec {
  key: string;
  label: string;
  role: VariableRole;
  variable_type: VariableType;
  unit: string | null;
  required: boolean;
  min_value: number | null;
  max_value: number | null;
  allowed_values: string[] | null;
  description: string | null;
}

export interface ExperimentalConstraintSpec {
  id: string;
  name: string;
  constraint_type: ConstraintType;
  expression: string;
  variable_keys: string[];
  description: string | null;
}

export interface ExperimentSchemaConfig {
  independent_variables: ExperimentVariableSpec[];
  dependent_variables: ExperimentVariableSpec[];
  constraints: ExperimentalConstraintSpec[];
}

const VARIABLE_KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;
const CONSTRAINT_ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;

export function createEmptyExperimentSchema(): ExperimentSchemaConfig {
  return {
    independent_variables: [],
    dependent_variables: [],
    constraints: [],
  };
}

export function validateVariableDraft(
  variable: ExperimentVariableSpec,
  existingKeys: Set<string>,
  ignoreKey?: string
): string | null {
  const key = variable.key.trim().toLowerCase();
  if (!VARIABLE_KEY_RE.test(key)) {
    return "Variable key must be 2-64 lowercase letters, digits, or underscores starting with a letter.";
  }
  if (key !== ignoreKey && existingKeys.has(key)) {
    return `Variable key '${key}' is already declared in this project schema.`;
  }
  const label = variable.label.trim();
  if (label.length < 2 || label.length > 120) {
    return "Variable label must be 2-120 characters.";
  }

  if (variable.variable_type === "numerical") {
    if (
      variable.min_value !== null &&
      variable.max_value !== null &&
      variable.min_value >= variable.max_value
    ) {
      return `Numerical variable '${key}' requires min_value (${variable.min_value}) < max_value (${variable.max_value}).`;
    }
    if (variable.min_value !== null && !Number.isFinite(variable.min_value)) {
      return `Variable '${key}' min_value must be a finite number.`;
    }
    if (variable.max_value !== null && !Number.isFinite(variable.max_value)) {
      return `Variable '${key}' max_value must be a finite number.`;
    }
  } else {
    const options = (variable.allowed_values ?? []).map((v) => v.trim()).filter(Boolean);
    if (options.length === 0) {
      return `Categorical variable '${key}' requires at least one allowed value.`;
    }
    const seen = new Set<string>();
    for (const opt of options) {
      const folded = opt.toLowerCase();
      if (seen.has(folded)) {
        return `Categorical variable '${key}' contains duplicate option '${opt}'.`;
      }
      seen.add(folded);
    }
  }

  return null;
}

export function validateConstraintDraft(
  constraint: ExperimentalConstraintSpec,
  declaredKeys: Set<string>,
  existingIds: Set<string>,
  ignoreId?: string
): string | null {
  const id = constraint.id.trim().toLowerCase();
  if (!CONSTRAINT_ID_RE.test(id)) {
    return "Constraint id must be 2-64 lowercase alphanumeric, hyphen, or underscore characters.";
  }
  if (id !== ignoreId && existingIds.has(id)) {
    return `Constraint id '${id}' already exists in this schema.`;
  }
  if (constraint.name.trim().length < 2) {
    return "Constraint name must be at least 2 characters.";
  }
  if (constraint.expression.trim().length < 3) {
    return "Constraint expression must be at least 3 characters.";
  }
  if (constraint.variable_keys.length === 0) {
    return "Select at least one declared variable for this constraint.";
  }
  for (const vk of constraint.variable_keys) {
    if (!declaredKeys.has(vk)) {
      return `Constraint references undeclared variable '${vk}'.`;
    }
  }
  return null;
}
