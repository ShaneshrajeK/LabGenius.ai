"""Pure-Python experiment schema, parameter range, constraint, and history validators.

Kept framework-agnostic so both Pydantic v2 validators and stdlib unittest suites
can verify schema invariants without external runtime dependencies.
"""

from __future__ import annotations

import math
import re
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

VARIABLE_KEY_RE = re.compile(r"^[a-z][a-z0-9_]{1,63}$")
CONSTRAINT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,63}$")

VALID_VARIABLE_ROLES = frozenset({"independent", "dependent"})
VALID_VARIABLE_TYPES = frozenset({"numerical", "categorical"})
VALID_CONSTRAINT_TYPES = frozenset(
    {"range_bound", "linear_sum", "exclusion", "conditional", "custom"}
)
VALID_QUESTION_STATUSES = frozenset({"open", "investigating", "answered", "deferred"})
VALID_PROJECT_STATUSES = frozenset({"active", "archived"})


class SchemaValidationError(ValueError):
    """Domain validation error raised on invalid experiment schemas or constraints."""


def default_experiment_schema() -> dict[str, Any]:
    """Return a clean empty experiment schema with no hardcoded domain parameters."""
    return {
        "independent_variables": [],
        "dependent_variables": [],
        "constraints": [],
    }


def _is_finite_number(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    if not isinstance(value, (int, float)):
        return False
    return math.isfinite(float(value))


def normalize_optional_text(value: str | None, *, max_length: int) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > max_length:
        raise SchemaValidationError(f"Text exceeds maximum length of {max_length} characters.")
    return cleaned


def validate_experiment_variable(
    raw: dict[str, Any], *, expected_role: str | None = None
) -> dict[str, Any]:
    """Validate and normalize a single independent or dependent variable definition."""
    if not isinstance(raw, dict):
        raise SchemaValidationError("Variable definition must be an object.")

    key_raw = raw.get("key")
    if not isinstance(key_raw, str):
        raise SchemaValidationError("Variable key must be a string.")
    key = key_raw.strip().lower()
    if not VARIABLE_KEY_RE.match(key):
        raise SchemaValidationError(
            "Variable key must be 2-64 lowercase alphanumeric/underscore characters starting with a letter."
        )

    label_raw = raw.get("label")
    if not isinstance(label_raw, str) or len(label_raw.strip()) < 2 or len(label_raw.strip()) > 120:
        raise SchemaValidationError(
            f"Variable '{key}' label must be 2-120 non-whitespace characters."
        )
    label = label_raw.strip()

    role = raw.get("role", expected_role)
    if role not in VALID_VARIABLE_ROLES:
        raise SchemaValidationError(
            f"Variable '{key}' role must be one of {sorted(VALID_VARIABLE_ROLES)}."
        )
    if expected_role is not None and role != expected_role:
        raise SchemaValidationError(
            f"Variable '{key}' has role '{role}' inside '{expected_role}_variables'."
        )

    variable_type = raw.get("variable_type")
    if variable_type not in VALID_VARIABLE_TYPES:
        raise SchemaValidationError(
            f"Variable '{key}' type must be 'numerical' or 'categorical'."
        )

    unit = normalize_optional_text(raw.get("unit"), max_length=40)
    description = normalize_optional_text(raw.get("description"), max_length=500)
    required_raw = raw.get("required", False)
    if not isinstance(required_raw, bool):
        raise SchemaValidationError(f"Variable '{key}' required flag must be a boolean.")

    min_value = raw.get("min_value")
    max_value = raw.get("max_value")
    allowed_values_raw = raw.get("allowed_values")

    if variable_type == "numerical":
        if allowed_values_raw not in (None, []):
            raise SchemaValidationError(
                f"Numerical variable '{key}' cannot specify categorical allowed_values."
            )
        if min_value is not None and not _is_finite_number(min_value):
            raise SchemaValidationError(f"Numerical variable '{key}' min_value must be finite.")
        if max_value is not None and not _is_finite_number(max_value):
            raise SchemaValidationError(f"Numerical variable '{key}' max_value must be finite.")
        min_num = float(min_value) if min_value is not None else None
        max_num = float(max_value) if max_value is not None else None
        if min_num is not None and max_num is not None and min_num >= max_num:
            raise SchemaValidationError(
                f"Numerical variable '{key}' must satisfy min_value ({min_num}) < max_value ({max_num})."
            )
        return {
            "key": key,
            "label": label,
            "role": role,
            "variable_type": variable_type,
            "unit": unit,
            "required": required_raw,
            "min_value": min_num,
            "max_value": max_num,
            "allowed_values": None,
            "description": description,
        }

    # categorical
    if min_value is not None or max_value is not None:
        raise SchemaValidationError(
            f"Categorical variable '{key}' cannot specify numerical min_value or max_value."
        )
    if not isinstance(allowed_values_raw, list) or len(allowed_values_raw) == 0:
        raise SchemaValidationError(
            f"Categorical variable '{key}' must define at least one allowed value."
        )
    if len(allowed_values_raw) > 100:
        raise SchemaValidationError(
            f"Categorical variable '{key}' exceeds maximum of 100 allowed values."
        )

    cleaned_options: list[str] = []
    seen_folded: set[str] = set()
    for item in allowed_values_raw:
        if not isinstance(item, str) or not item.strip():
            raise SchemaValidationError(
                f"Categorical variable '{key}' allowed values must be non-empty strings."
            )
        trimmed = item.strip()
        if len(trimmed) > 120:
            raise SchemaValidationError(
                f"Categorical variable '{key}' option '{trimmed[:20]}...' exceeds 120 characters."
            )
        folded = trimmed.casefold()
        if folded in seen_folded:
            raise SchemaValidationError(
                f"Categorical variable '{key}' contains duplicate option '{trimmed}'."
            )
        seen_folded.add(folded)
        cleaned_options.append(trimmed)

    return {
        "key": key,
        "label": label,
        "role": role,
        "variable_type": variable_type,
        "unit": unit,
        "required": required_raw,
        "min_value": None,
        "max_value": None,
        "allowed_values": cleaned_options,
        "description": description,
    }


def validate_experimental_constraint(
    raw: dict[str, Any], *, declared_variable_keys: set[str]
) -> dict[str, Any]:
    """Validate an experimental constraint and verify all referenced variables are declared."""
    if not isinstance(raw, dict):
        raise SchemaValidationError("Constraint definition must be an object.")

    cid_raw = raw.get("id")
    if not isinstance(cid_raw, str):
        raise SchemaValidationError("Constraint id must be a string.")
    cid = cid_raw.strip().lower()
    if not CONSTRAINT_ID_RE.match(cid):
        raise SchemaValidationError(
            "Constraint id must be 2-64 lowercase alphanumeric, hyphen, or underscore characters."
        )

    name_raw = raw.get("name")
    if not isinstance(name_raw, str) or len(name_raw.strip()) < 2 or len(name_raw.strip()) > 120:
        raise SchemaValidationError(f"Constraint '{cid}' name must be 2-120 characters.")
    name = name_raw.strip()

    constraint_type = raw.get("constraint_type", "custom")
    if constraint_type not in VALID_CONSTRAINT_TYPES:
        raise SchemaValidationError(
            f"Constraint '{cid}' type must be one of {sorted(VALID_CONSTRAINT_TYPES)}."
        )

    expression_raw = raw.get("expression")
    if (
        not isinstance(expression_raw, str)
        or len(expression_raw.strip()) < 3
        or len(expression_raw.strip()) > 500
    ):
        raise SchemaValidationError(
            f"Constraint '{cid}' expression must be 3-500 non-whitespace characters."
        )
    expression = expression_raw.strip()

    var_keys_raw = raw.get("variable_keys")
    if not isinstance(var_keys_raw, list) or len(var_keys_raw) == 0:
        raise SchemaValidationError(
            f"Constraint '{cid}' must reference at least one declared variable_key."
        )

    normalized_keys: list[str] = []
    seen_keys: set[str] = set()
    for vk in var_keys_raw:
        if not isinstance(vk, str) or not vk.strip():
            raise SchemaValidationError(f"Constraint '{cid}' variable_keys must be non-empty strings.")
        cleaned_vk = vk.strip().lower()
        if cleaned_vk not in declared_variable_keys:
            raise SchemaValidationError(
                f"Constraint '{cid}' references undeclared variable '{cleaned_vk}'."
            )
        if cleaned_vk not in seen_keys:
            seen_keys.add(cleaned_vk)
            normalized_keys.append(cleaned_vk)

    description = normalize_optional_text(raw.get("description"), max_length=500)
    return {
        "id": cid,
        "name": name,
        "constraint_type": constraint_type,
        "expression": expression,
        "variable_keys": normalized_keys,
        "description": description,
    }


def validate_experiment_schema(raw: dict[str, Any] | None) -> dict[str, Any]:
    """Validate an entire project experiment schema (variables, uniqueness, and constraints)."""
    if raw is None:
        return default_experiment_schema()
    if not isinstance(raw, dict):
        raise SchemaValidationError("Experiment schema must be an object.")

    raw_ind = raw.get("independent_variables", [])
    raw_dep = raw.get("dependent_variables", [])
    raw_constraints = raw.get("constraints", [])

    if not isinstance(raw_ind, list) or not isinstance(raw_dep, list) or not isinstance(raw_constraints, list):
        raise SchemaValidationError(
            "Experiment schema fields independent_variables, dependent_variables, and constraints must be lists."
        )

    independent_vars = [validate_experiment_variable(item, expected_role="independent") for item in raw_ind]
    dependent_vars = [validate_experiment_variable(item, expected_role="dependent") for item in raw_dep]

    all_keys: set[str] = set()
    for var in independent_vars + dependent_vars:
        key = var["key"]
        if key in all_keys:
            raise SchemaValidationError(
                f"Duplicate variable key '{key}' across experiment schema variables."
            )
        all_keys.add(key)

    constraints: list[dict[str, Any]] = []
    seen_constraint_ids: set[str] = set()
    for c_item in raw_constraints:
        validated_c = validate_experimental_constraint(c_item, declared_variable_keys=all_keys)
        if validated_c["id"] in seen_constraint_ids:
            raise SchemaValidationError(
                f"Duplicate constraint id '{validated_c['id']}' in experiment schema."
            )
        seen_constraint_ids.add(validated_c["id"])
        constraints.append(validated_c)

    return {
        "independent_variables": independent_vars,
        "dependent_variables": dependent_vars,
        "constraints": constraints,
    }


def append_research_history(
    existing_history: list[dict[str, Any]] | None,
    *,
    actor_id: UUID | str,
    event_type: str,
    summary: str,
    changed_fields: list[str] | None = None,
    details: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Return a new research_history list with an immutable timestamped entry appended."""
    history = list(existing_history or [])
    history.append(
        {
            "timestamp": datetime.now(tz=UTC).isoformat(),
            "actor_id": str(actor_id),
            "event_type": event_type,
            "summary": summary,
            "changed_fields": list(changed_fields or []),
            "details": dict(details or {}),
        }
    )
    return history
