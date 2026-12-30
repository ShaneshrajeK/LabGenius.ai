"""Pure-Python CSV ingestion, schema validation, unit normalization, outlier/missing analysis,
strict 5-way provenance isolation, and deterministic dataset processing engine for Module 09.

Designed strictly around stdlib modules so both the FastAPI application and stdlib unit tests
verify numerical, unit, duplicate, provenance, and reproducibility guarantees identically.
"""

from __future__ import annotations

import copy
import csv
import hashlib
import io
import json
import math
import re
import statistics
from dataclasses import dataclass
from typing import Any

PROVENANCE_CATEGORIES: tuple[str, ...] = (
    "published_experimental",
    "user_entered",
    "simulated",
    "ai_interpreted",
    "model_predicted",
)

PROVENANCE_TO_EVIDENCE_TYPE: dict[str, str] = {
    "published_experimental": "observed",
    "user_entered": "observed",
    "simulated": "simulated",
    "ai_interpreted": "ai_interpreted",
    "model_predicted": "predicted",
}

PROVENANCE_LABELS: dict[str, str] = {
    "published_experimental": "Published Experimental Observation",
    "user_entered": "User-Entered Experimental Observation",
    "simulated": "Simulated Observation",
    "ai_interpreted": "AI-Generated Interpretation",
    "model_predicted": "Model Prediction",
}

MISSING_SENTINELS: frozenset[str] = frozenset(
    {
        "",
        "na",
        "n/a",
        "none",
        "null",
        "nil",
        "nan",
        "-",
        "—",
        "not reported",
        "not specified",
        "unspecified",
        "missing",
    }
)

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
_SIGNED_NUMBER_RE = re.compile(r"^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$")
_INLINE_VALUE_UNIT_RE = re.compile(
    r"^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z°µ/%·]+(?:/[a-zA-Z°µ]+)?)?\s*$"
)

# Unit registry: unit_alias -> (family, canonical_symbol, scale, offset)
# Conversion formula to canonical base unit of family: base = (val + offset) * scale
# Wait: using canonical affine maps cleanly:
#   to_base(v)   = v * scale + offset_to_base
#   from_base(b) = (b - offset_to_base) / scale
_UNIT_ALIASES: dict[str, tuple[str, str, float, float]] = {
    # Temperature (base: °C)
    "c": ("temperature", "°C", 1.0, 0.0),
    "°c": ("temperature", "°C", 1.0, 0.0),
    "degc": ("temperature", "°C", 1.0, 0.0),
    "celsius": ("temperature", "°C", 1.0, 0.0),
    "k": ("temperature", "°C", 1.0, -273.15),
    "kelvin": ("temperature", "°C", 1.0, -273.15),
    "f": ("temperature", "°C", 5.0 / 9.0, -32.0 * 5.0 / 9.0),
    "°f": ("temperature", "°C", 5.0 / 9.0, -32.0 * 5.0 / 9.0),
    "degf": ("temperature", "°C", 5.0 / 9.0, -32.0 * 5.0 / 9.0),
    "fahrenheit": ("temperature", "°C", 5.0 / 9.0, -32.0 * 5.0 / 9.0),
    # Time / Duration (base: s)
    "s": ("time", "s", 1.0, 0.0),
    "sec": ("time", "s", 1.0, 0.0),
    "secs": ("time", "s", 1.0, 0.0),
    "second": ("time", "s", 1.0, 0.0),
    "seconds": ("time", "s", 1.0, 0.0),
    "ms": ("time", "s", 0.001, 0.0),
    "min": ("time", "s", 60.0, 0.0),
    "mins": ("time", "s", 60.0, 0.0),
    "minute": ("time", "s", 60.0, 0.0),
    "minutes": ("time", "s", 60.0, 0.0),
    "h": ("time", "s", 3600.0, 0.0),
    "hr": ("time", "s", 3600.0, 0.0),
    "hrs": ("time", "s", 3600.0, 0.0),
    "hour": ("time", "s", 3600.0, 0.0),
    "hours": ("time", "s", 3600.0, 0.0),
    "d": ("time", "s", 86400.0, 0.0),
    "day": ("time", "s", 86400.0, 0.0),
    "days": ("time", "s", 86400.0, 0.0),
    # Mass (base: g)
    "ug": ("mass", "g", 1e-6, 0.0),
    "µg": ("mass", "g", 1e-6, 0.0),
    "mg": ("mass", "g", 1e-3, 0.0),
    "g": ("mass", "g", 1.0, 0.0),
    "kg": ("mass", "g", 1000.0, 0.0),
    # Volume (base: mL)
    "ul": ("volume", "mL", 1e-3, 0.0),
    "µl": ("volume", "mL", 1e-3, 0.0),
    "ml": ("volume", "mL", 1.0, 0.0),
    "l": ("volume", "mL", 1000.0, 0.0),
    # Molar Concentration (base: M)
    "m": ("concentration", "M", 1.0, 0.0),
    "mol/l": ("concentration", "M", 1.0, 0.0),
    "mm": ("concentration", "M", 1e-3, 0.0),
    "mmol/l": ("concentration", "M", 1e-3, 0.0),
    "um": ("concentration", "M", 1e-6, 0.0),
    "µm": ("concentration", "M", 1e-6, 0.0),
    "umol/l": ("concentration", "M", 1e-6, 0.0),
    # Catalyst Molar Loading (base: mol%)
    "mol%": ("molar_loading", "mol%", 1.0, 0.0),
    "mol_pct": ("molar_loading", "mol%", 1.0, 0.0),
    # Weight Percent (base: wt%)
    "wt%": ("weight_pct", "wt%", 1.0, 0.0),
    # Pressure (base: bar)
    "bar": ("pressure", "bar", 1.0, 0.0),
    "mbar": ("pressure", "bar", 1e-3, 0.0),
    "atm": ("pressure", "bar", 1.01325, 0.0),
    "kpa": ("pressure", "bar", 0.01, 0.0),
    "pa": ("pressure", "bar", 1e-5, 0.0),
    "psi": ("pressure", "bar", 0.06894757, 0.0),
    "torr": ("pressure", "bar", 1.01325 / 760.0, 0.0),
    "mmhg": ("pressure", "bar", 1.01325 / 760.0, 0.0),
    # Percentage / Yield / Efficiency (base: %)
    "%": ("percent", "%", 1.0, 0.0),
    "pct": ("percent", "%", 1.0, 0.0),
    "percent": ("percent", "%", 1.0, 0.0),
    "fraction": ("percent", "%", 100.0, 0.0),
}


class DatasetValidationError(ValueError):
    """Domain error for CSV ingestion, schema mismatch, unit incompatibility, or provenance breach."""

    def __init__(self, code: str, message: str, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}


@dataclass(frozen=True, slots=True)
class ParsedCSVResult:
    headers: list[str]
    rows: list[dict[str, str]]
    original_sha256: str
    file_size_bytes: int
    formula_risk_cells: list[dict[str, Any]]


def canonical_json_sha256(payload: Any) -> str:
    """Compute a deterministic SHA-256 over canonicalized JSON data."""
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def normalize_provenance_category(raw: str | None, *, default: str = "user_entered") -> str:
    cleaned = (raw or default).strip().lower()
    if cleaned not in PROVENANCE_CATEGORIES:
        raise DatasetValidationError(
            "INVALID_PROVENANCE_CATEGORY",
            f"Unsupported provenance category '{raw}'. Must be one of {list(PROVENANCE_CATEGORIES)}.",
        )
    return cleaned


def evidence_type_for_provenance(category: str) -> str:
    normalized = normalize_provenance_category(category)
    return PROVENANCE_TO_EVIDENCE_TYPE[normalized]


def enforce_provenance_isolation(
    categories: list[str],
    *,
    expected_category: str | None = None,
    allow_mixed: bool = False,
) -> dict[str, int]:
    """Verify strict separation across the 5 provenance categories.

    Raises DatasetValidationError if mixed provenance categories would be silently merged.
    """
    counts: dict[str, int] = {}
    for raw in categories:
        cat = normalize_provenance_category(raw)
        counts[cat] = counts.get(cat, 0) + 1

    if not allow_mixed:
        if len(counts) > 1:
            raise DatasetValidationError(
                "PROVENANCE_MIXING_FORBIDDEN",
                (
                    "Mixed provenance categories detected "
                    f"({sorted(counts.keys())}). LABGENIUS refuses to silently merge "
                    "published, user-entered, simulated, AI-interpreted, or predicted data."
                ),
                {"provenance_counts": counts},
            )
        if expected_category is not None and counts:
            norm_exp = normalize_provenance_category(expected_category)
            found = next(iter(counts.keys()))
            if found != norm_exp:
                raise DatasetValidationError(
                    "PROVENANCE_CATEGORY_MISMATCH",
                    f"Row provenance '{found}' does not match declared dataset provenance '{norm_exp}'.",
                    {"expected": norm_exp, "found": found},
                )
    return counts


def sanitize_csv_cell_for_export(value: Any) -> str:
    """Neutralize spreadsheet formula-injection payloads on CSV export."""
    if value is None:
        return ""
    text = str(value)
    if text and text[0] in _FORMULA_PREFIXES and not _SIGNED_NUMBER_RE.match(text.strip()):
        return "'" + text
    return text


def _normalize_unit_key(unit: str | None) -> str | None:
    if unit is None:
        return None
    cleaned = unit.strip().lower().replace(" ", "")
    return cleaned or None


def is_unit_known(unit: str | None) -> bool:
    key = _normalize_unit_key(unit)
    return key is not None and key in _UNIT_ALIASES


def convert_unit(value: float, from_unit: str | None, to_unit: str | None) -> tuple[float, bool]:
    """Convert numeric value between compatible physical units.

    Returns (converted_value, did_convert). Raises DatasetValidationError on incompatible families.
    """
    src_key = _normalize_unit_key(from_unit)
    dst_key = _normalize_unit_key(to_unit)

    if src_key is None or dst_key is None or src_key == dst_key:
        return float(value), False

    src_spec = _UNIT_ALIASES.get(src_key)
    dst_spec = _UNIT_ALIASES.get(dst_key)
    if src_spec is None or dst_spec is None:
        if src_key == dst_key:
            return float(value), False
        raise DatasetValidationError(
            "UNSUPPORTED_UNIT_CONVERSION",
            f"Cannot safely convert from '{from_unit}' to '{to_unit}' without verified conversion factor.",
            {"from_unit": from_unit, "to_unit": to_unit},
        )

    src_family, _, src_scale, src_offset = src_spec
    dst_family, _, dst_scale, dst_offset = dst_spec
    if src_family != dst_family:
        raise DatasetValidationError(
            "INCOMPATIBLE_UNIT_FAMILIES",
            f"Unit '{from_unit}' ({src_family}) is incompatible with target unit '{to_unit}' ({dst_family}).",
            {"from_unit": from_unit, "to_unit": to_unit, "from_family": src_family, "to_family": dst_family},
        )

    base_val = float(value) * src_scale + src_offset
    converted = (base_val - dst_offset) / dst_scale
    return round(converted, 8), True


def parse_csv_bytes(
    payload: bytes,
    *,
    max_bytes: int = 10 * 1024 * 1024,
    max_rows: int = 10000,
    max_columns: int = 128,
) -> ParsedCSVResult:
    """Parse raw CSV bytes safely while keeping exact original cell values and SHA-256."""
    size = len(payload)
    if size == 0:
        raise DatasetValidationError("EMPTY_CSV", "Uploaded CSV file is empty.")
    if size > max_bytes:
        raise DatasetValidationError(
            "CSV_TOO_LARGE",
            f"CSV file ({size} bytes) exceeds maximum permitted {max_bytes} bytes.",
        )

    digest = hashlib.sha256(payload).hexdigest()
    try:
        text = payload.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise DatasetValidationError(
            "INVALID_CSV_ENCODING",
            "CSV file must be UTF-8 encoded text.",
        ) from exc

    if not text.strip():
        raise DatasetValidationError("EMPTY_CSV", "CSV file contains no rows.")

    reader = csv.reader(io.StringIO(text))
    try:
        raw_headers = next(reader)
    except StopIteration as exc:
        raise DatasetValidationError("EMPTY_CSV", "CSV header row is missing.") from exc

    if len(raw_headers) < 1 or len(raw_headers) > max_columns:
        raise DatasetValidationError(
            "INVALID_COLUMN_COUNT",
            f"CSV header count ({len(raw_headers)}) must be between 1 and {max_columns}.",
        )

    headers: list[str] = []
    seen_headers: set[str] = set()
    for idx, h in enumerate(raw_headers):
        cleaned = h.strip()
        if not cleaned:
            raise DatasetValidationError(
                "EMPTY_CSV_HEADER",
                f"Column #{idx + 1} has an empty header name.",
            )
        if cleaned in seen_headers:
            raise DatasetValidationError(
                "DUPLICATE_CSV_HEADER",
                f"Duplicate CSV header '{cleaned}' detected. Headers must be unique.",
            )
        seen_headers.add(cleaned)
        headers.append(cleaned)

    rows: list[dict[str, str]] = []
    formula_risks: list[dict[str, Any]] = []
    for row_idx, raw_row in enumerate(reader):
        if row_idx >= max_rows:
            raise DatasetValidationError(
                "CSV_ROW_LIMIT_EXCEEDED",
                f"CSV exceeds maximum supported row count of {max_rows}.",
            )
        if not any(cell.strip() for cell in raw_row):
            continue
        padded = list(raw_row[: len(headers)]) + [""] * max(0, len(headers) - len(raw_row))
        record: dict[str, str] = {}
        for col_name, raw_cell in zip(headers, padded, strict=True):
            cell_str = raw_cell.strip()
            if (
                cell_str
                and cell_str[0] in _FORMULA_PREFIXES
                and not _SIGNED_NUMBER_RE.match(cell_str)
            ):
                formula_risks.append(
                    {"row_index": len(rows), "column": col_name, "prefix": cell_str[0]}
                )
            record[col_name] = raw_cell
        rows.append(record)

    if not rows:
        raise DatasetValidationError("EMPTY_CSV_ROWS", "CSV contains headers but zero non-empty data rows.")

    return ParsedCSVResult(
        headers=headers,
        rows=rows,
        original_sha256=digest,
        file_size_bytes=size,
        formula_risk_cells=formula_risks,
    )


def _normalize_col_token(name: str) -> str:
    # Strip bracketed/parenthesized units such as "temperature (°C)" -> "temperature"
    without_unit = re.sub(r"\([^)]*\)|\[[^\]]*\]", "", name)
    return re.sub(r"[^a-z0-9]+", "_", without_unit.strip().lower()).strip("_")


def suggest_column_mapping(
    headers: list[str],
    experiment_schema: dict[str, Any] | None,
) -> dict[str, str]:
    """Suggest deterministic CSV column -> experiment schema key mappings."""
    schema = experiment_schema or {}
    vars_list = list(schema.get("independent_variables", [])) + list(
        schema.get("dependent_variables", [])
    )
    var_by_norm: dict[str, str] = {}
    unit_suffix_re = re.compile(r"_(?:c|k|f|s|min|h|pct|percent|g|mg|ug|ml|l|m|mm|bar|atm|kpa|mol|wt)$")
    common_aliases: dict[str, tuple[str, ...]] = {
        "temperature": ("temp", "temp_c", "temp_k", "reaction_temp"),
        "duration": ("time", "reaction_time", "dur"),
        "yield": ("isolated_yield", "crude_yield", "pct_yield"),
    }

    for v in vars_list:
        key = str(v["key"]).strip().lower()
        key_norm = _normalize_col_token(key)
        label_norm = _normalize_col_token(str(v.get("label", key)))
        var_by_norm[key] = key
        var_by_norm[key_norm] = key
        stripped = unit_suffix_re.sub("", key_norm)
        if stripped:
            var_by_norm.setdefault(stripped, key)
            for alias in common_aliases.get(stripped, ()):
                var_by_norm.setdefault(alias, key)
        if label_norm:
            var_by_norm.setdefault(label_norm, key)

    mapping: dict[str, str] = {}
    used_targets: set[str] = set()
    for header in headers:
        norm = _normalize_col_token(header)
        if norm in ("provenance", "provenance_category", "data_provenance", "source_category"):
            mapping[header] = "provenance_category"
            continue
        if norm in ("source_reference", "doi", "reference", "citation"):
            mapping[header] = "source_reference"
            continue
        target = var_by_norm.get(norm)
        if target and target not in used_targets:
            mapping[header] = target
            used_targets.add(target)
    return mapping


def _extract_numeric_and_unit(
    raw_value: Any,
    *,
    default_unit: str | None,
    target_unit: str | None,
) -> tuple[float | None, str | None, bool, str | None]:
    """Parse raw cell into (normalized_float, detected_unit, converted, error_message)."""
    if raw_value is None:
        return None, None, False, None
    if isinstance(raw_value, bool):
        return None, None, False, "Boolean value is not valid for a numerical variable."
    if isinstance(raw_value, (int, float)):
        num = float(raw_value)
        if not math.isfinite(num):
            return None, None, False, "Numerical value must be finite."
        if default_unit and target_unit:
            try:
                conv, did = convert_unit(num, default_unit, target_unit)
                return conv, default_unit, did, None
            except DatasetValidationError as exc:
                return None, default_unit, False, exc.message
        return num, default_unit, False, None

    text = str(raw_value).strip()
    if text.lower() in MISSING_SENTINELS:
        return None, None, False, None

    match = _INLINE_VALUE_UNIT_RE.match(text)
    if not match:
        return None, None, False, f"Value '{text}' is not a valid numeric measurement."

    num = float(match.group(1))
    if not math.isfinite(num):
        return None, None, False, "Numerical value must be finite."

    inline_unit = match.group(2)
    effective_src_unit = inline_unit or default_unit

    if target_unit and effective_src_unit:
        try:
            conv, did = convert_unit(num, effective_src_unit, target_unit)
            return conv, effective_src_unit, did, None
        except DatasetValidationError as exc:
            return None, effective_src_unit, False, exc.message

    if inline_unit and not target_unit:
        return num, inline_unit, False, None

    return num, effective_src_unit, False, None


def _is_missing_cell(raw_value: Any) -> bool:
    if raw_value is None:
        return True
    if isinstance(raw_value, str) and raw_value.strip().lower() in MISSING_SENTINELS:
        return True
    return False


def _evaluate_categorical_combination_rules(
    normalized_row: dict[str, Any],
    *,
    invalid_combinations: list[dict[str, Any]],
    constraints: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Detect invalid categorical combinations from explicit rules & project exclusion constraints."""
    hits: list[dict[str, Any]] = []
    lower_row = {
        k: str(v).strip().casefold()
        for k, v in normalized_row.items()
        if v is not None and str(v).strip()
    }

    for idx, rule in enumerate(invalid_combinations):
        when = rule.get("when") if isinstance(rule, dict) else None
        if not isinstance(when, dict) or not when:
            continue
        matched = True
        for key, forbidden_val in when.items():
            k_norm = str(key).strip().lower()
            expected_vals = (
                [str(x).strip().casefold() for x in forbidden_val]
                if isinstance(forbidden_val, list)
                else [str(forbidden_val).strip().casefold()]
            )
            if lower_row.get(k_norm) not in expected_vals:
                matched = False
                break
        if matched:
            hits.append(
                {
                    "rule_id": str(rule.get("id") or f"combo_{idx + 1}"),
                    "when": when,
                    "reason": str(
                        rule.get("reason")
                        or f"Invalid categorical combination matched: {when}"
                    ),
                }
            )

    # Also support structured JSON exclusion patterns in project schema constraints
    # e.g., expression like "solvent='Water' AND base='NaH' => EXCLUDE" or "solvent != Water OR base != NaH"
    for c in constraints:
        if c.get("constraint_type") != "exclusion":
            continue
        expr = str(c.get("expression") or "").strip()
        # Support "key1=val1 + key2=val2" or "key1 == val1 AND key2 == val2"
        pairs = re.findall(r"([a-z][a-z0-9_]*)\s*={1,2}\s*['\"]?([^'\"&+]+?)['\"]?(?:\s+(?:AND|\+|&)\s+|$)", expr, flags=re.IGNORECASE)
        if len(pairs) >= 2:
            if all(lower_row.get(k.strip().lower()) == v.strip().casefold() for k, v in pairs):
                hits.append(
                    {
                        "rule_id": str(c.get("id") or "constraint_exclusion"),
                        "when": {k.strip().lower(): v.strip() for k, v in pairs},
                        "reason": str(c.get("description") or c.get("name") or expr),
                    }
                )
    return hits


def validate_dataset_rows(
    raw_rows: list[dict[str, Any]],
    *,
    experiment_schema: dict[str, Any] | None,
    column_mapping: dict[str, str],
    dataset_provenance_category: str = "user_entered",
    unit_overrides: dict[str, str] | None = None,
    invalid_combinations: list[dict[str, Any]] | None = None,
    allow_mixed_provenance: bool = False,
) -> dict[str, Any]:
    """Validate rows against project schema without mutating or deleting any input rows.

    Checks column mapping, data types, unit compatibility/normalization, missingness,
    exact/condition duplicates, Tukey IQR + Modified Z-score outliers, invalid categorical
    combinations, numerical bounds, and strict 5-way provenance isolation.
    """
    schema = experiment_schema or {}
    ind_vars = list(schema.get("independent_variables", []))
    dep_vars = list(schema.get("dependent_variables", []))
    all_vars = ind_vars + dep_vars
    var_map: dict[str, dict[str, Any]] = {str(v["key"]): v for v in all_vars}
    constraints = list(schema.get("constraints", []))
    unit_map = {str(k): str(v) for k, v in (unit_overrides or {}).items() if v}
    combo_rules = list(invalid_combinations or [])
    declared_prov = normalize_provenance_category(dataset_provenance_category)

    reverse_map: dict[str, str] = {}
    for csv_col, target_key in column_mapping.items():
        if target_key:
            reverse_map[str(target_key)] = str(csv_col)

    schema_match = {
        "mapped_variables": sorted([v for v in reverse_map if v in var_map]),
        "unmapped_required_variables": sorted(
            [v["key"] for v in all_vars if v.get("required") and v["key"] not in reverse_map]
        ),
        "unmapped_csv_columns": sorted(
            [
                col
                for col in (raw_rows[0].keys() if raw_rows else [])
                if col not in column_mapping or not column_mapping[col]
            ]
        ),
        "unknown_mapping_targets": sorted(
            [
                target
                for target in column_mapping.values()
                if target
                and target not in var_map
                and target not in ("provenance_category", "source_reference", "notes", "assay_type")
            ]
        ),
    }

    row_provenances: list[str] = []
    annotated_rows: list[dict[str, Any]] = []
    numeric_series: dict[str, list[tuple[int, float]]] = {}
    missing_per_col: dict[str, int] = {k: 0 for k in var_map}
    exact_fingerprints: dict[str, list[int]] = {}
    condition_fingerprints: dict[str, list[int]] = {}

    # Pass 1: parse, type-check, unit-normalize, range/categorical-check, collect numeric series
    for row_idx, raw in enumerate(raw_rows):
        row_issues: list[dict[str, Any]] = []
        missing_fields: list[str] = []
        unit_conversions: list[dict[str, Any]] = []
        normalized_values: dict[str, Any] = {}

        # Provenance extraction & strict separation
        prov_col = reverse_map.get("provenance_category")
        raw_prov = raw.get(prov_col) if prov_col else None
        if raw_prov is not None and str(raw_prov).strip():
            row_prov = normalize_provenance_category(str(raw_prov))
        else:
            row_prov = declared_prov
        row_provenances.append(row_prov)

        for var_key, var_spec in var_map.items():
            csv_col = reverse_map.get(var_key)
            raw_val = raw.get(csv_col) if csv_col else raw.get(var_key)
            if _is_missing_cell(raw_val):
                missing_fields.append(var_key)
                missing_per_col[var_key] = missing_per_col.get(var_key, 0) + 1
                normalized_values[var_key] = None
                if var_spec.get("required"):
                    row_issues.append(
                        {
                            "severity": "error",
                            "code": "MISSING_REQUIRED_VALUE",
                            "field": var_key,
                            "message": f"Required variable '{var_key}' is missing.",
                        }
                    )
                continue

            var_type = var_spec["variable_type"]
            if var_type == "numerical":
                src_unit = unit_map.get(csv_col or var_key) or unit_map.get(var_key) or var_spec.get("unit")
                target_unit = var_spec.get("unit")
                parsed_num, detected_unit, did_convert, parse_err = _extract_numeric_and_unit(
                    raw_val,
                    default_unit=src_unit,
                    target_unit=target_unit,
                )
                if parse_err is not None or parsed_num is None:
                    row_issues.append(
                        {
                            "severity": "error",
                            "code": "INVALID_NUMERICAL_OR_UNIT",
                            "field": var_key,
                            "raw_value": raw_val,
                            "message": parse_err or f"Invalid numerical value for '{var_key}'.",
                        }
                    )
                    normalized_values[var_key] = None
                    continue

                if did_convert and target_unit:
                    unit_conversions.append(
                        {
                            "field": var_key,
                            "from_unit": detected_unit,
                            "to_unit": target_unit,
                            "raw_value": raw_val,
                            "normalized_value": parsed_num,
                        }
                    )

                min_v = var_spec.get("min_value")
                max_v = var_spec.get("max_value")
                if min_v is not None and parsed_num < float(min_v):
                    row_issues.append(
                        {
                            "severity": "error",
                            "code": "OUT_OF_RANGE_LOW",
                            "field": var_key,
                            "value": parsed_num,
                            "min_value": min_v,
                            "message": f"'{var_key}' ({parsed_num}) is below schema minimum {min_v}.",
                        }
                    )
                if max_v is not None and parsed_num > float(max_v):
                    row_issues.append(
                        {
                            "severity": "error",
                            "code": "OUT_OF_RANGE_HIGH",
                            "field": var_key,
                            "value": parsed_num,
                            "max_value": max_v,
                            "message": f"'{var_key}' ({parsed_num}) exceeds schema maximum {max_v}.",
                        }
                    )

                normalized_values[var_key] = parsed_num
                numeric_series.setdefault(var_key, []).append((row_idx, parsed_num))
            else:
                text_val = str(raw_val).strip()
                allowed = var_spec.get("allowed_values") or []
                canonical_match = next(
                    (opt for opt in allowed if opt.casefold() == text_val.casefold()),
                    None,
                )
                if allowed and canonical_match is None:
                    row_issues.append(
                        {
                            "severity": "error",
                            "code": "INVALID_CATEGORICAL_VALUE",
                            "field": var_key,
                            "raw_value": text_val,
                            "allowed_values": allowed,
                            "message": f"Value '{text_val}' is not in allowed categorical values for '{var_key}'.",
                        }
                    )
                    normalized_values[var_key] = text_val
                else:
                    normalized_values[var_key] = canonical_match or text_val

        # Categorical combination & exclusion checks
        combo_hits = _evaluate_categorical_combination_rules(
            normalized_values,
            invalid_combinations=combo_rules,
            constraints=constraints,
        )
        for hit in combo_hits:
            row_issues.append(
                {
                    "severity": "error",
                    "code": "INVALID_CATEGORICAL_COMBINATION",
                    "rule_id": hit["rule_id"],
                    "when": hit["when"],
                    "message": hit["reason"],
                }
            )

        # Duplicate fingerprints
        exact_fp = canonical_json_sha256({"prov": row_prov, "vals": normalized_values})
        exact_fingerprints.setdefault(exact_fp, []).append(row_idx)

        cond_vals = {v["key"]: normalized_values.get(v["key"]) for v in ind_vars}
        cond_fp = canonical_json_sha256({"prov": row_prov, "conds": cond_vals})
        condition_fingerprints.setdefault(cond_fp, []).append(row_idx)

        annotated_rows.append(
            {
                "row_index": row_idx,
                "provenance_category": row_prov,
                "raw": copy.deepcopy(raw),
                "normalized": normalized_values,
                "missing_fields": missing_fields,
                "unit_conversions": unit_conversions,
                "issues": row_issues,
                "is_outlier": False,
                "outlier_reasons": [],
                "duplicate_of": None,
                "condition_duplicate_of": None,
            }
        )

    provenance_counts = enforce_provenance_isolation(
        row_provenances,
        expected_category=None if allow_mixed_provenance else declared_prov,
        allow_mixed=allow_mixed_provenance,
    )

    # Pass 2: Outlier identification (Tukey IQR + Modified Z-score via MAD) — NEVER deletes!
    outlier_summary: dict[str, Any] = {}
    for var_key, pairs in numeric_series.items():
        if len(pairs) < 4:
            continue
        vals = sorted(v for _, v in pairs)
        n = len(vals)
        q1 = statistics.median(vals[: n // 2])
        q3 = statistics.median(vals[(n + 1) // 2 :])
        iqr = q3 - q1
        med = statistics.median(vals)
        abs_devs = sorted(abs(v - med) for v in vals)
        mad = statistics.median(abs_devs)

        lower_fence = q1 - 1.5 * iqr
        upper_fence = q3 + 1.5 * iqr

        var_outliers = 0
        for row_idx, num_val in pairs:
            flagged_reason: dict[str, Any] | None = None
            if iqr > 0 and (num_val < lower_fence or num_val > upper_fence):
                flagged_reason = {
                    "field": var_key,
                    "value": num_val,
                    "method": "tukey_iqr",
                    "lower_fence": round(lower_fence, 6),
                    "upper_fence": round(upper_fence, 6),
                    "q1": round(q1, 6),
                    "q3": round(q3, 6),
                }
            elif mad > 0:
                mod_z = 0.6745 * (num_val - med) / mad
                if abs(mod_z) > 3.5:
                    flagged_reason = {
                        "field": var_key,
                        "value": num_val,
                        "method": "modified_zscore",
                        "modified_z": round(mod_z, 4),
                        "median": round(med, 6),
                        "mad": round(mad, 6),
                    }
            elif iqr == 0 and mad == 0 and num_val != med:
                flagged_reason = {
                    "field": var_key,
                    "value": num_val,
                    "method": "constant_baseline_deviation",
                    "median": round(med, 6),
                }

            if flagged_reason is not None:
                var_outliers += 1
                annotated_rows[row_idx]["is_outlier"] = True
                annotated_rows[row_idx]["outlier_reasons"].append(flagged_reason)

        outlier_summary[var_key] = {
            "count": var_outliers,
            "q1": round(q1, 6),
            "median": round(med, 6),
            "q3": round(q3, 6),
            "iqr": round(iqr, 6),
            "lower_fence": round(lower_fence, 6),
            "upper_fence": round(upper_fence, 6),
        }

    # Pass 3: Mark exact & condition duplicates cleanly
    exact_dup_groups: list[list[int]] = []
    for indices in exact_fingerprints.values():
        if len(indices) > 1:
            exact_dup_groups.append(indices)
            first = indices[0]
            for dup_idx in indices[1:]:
                annotated_rows[dup_idx]["duplicate_of"] = first
                annotated_rows[dup_idx]["issues"].append(
                    {
                        "severity": "warning",
                        "code": "EXACT_DUPLICATE_ROW",
                        "duplicate_of_row": first,
                        "message": f"Exact duplicate of row #{first + 1}.",
                    }
                )

    condition_dup_groups: list[list[int]] = []
    if ind_vars:
        for indices in condition_fingerprints.values():
            if len(indices) > 1:
                condition_dup_groups.append(indices)
                first = indices[0]
                for dup_idx in indices[1:]:
                    if annotated_rows[dup_idx]["duplicate_of"] is None:
                        annotated_rows[dup_idx]["condition_duplicate_of"] = first

    total_rows = len(annotated_rows)
    total_vars = max(1, len(var_map))
    total_cells = total_rows * total_vars
    missing_cells = sum(len(r["missing_fields"]) for r in annotated_rows)
    missing_by_column = [
        {
            "key": k,
            "label": var_map[k].get("label", k),
            "required": bool(var_map[k].get("required", False)),
            "missing_count": missing_per_col.get(k, 0),
            "present_count": max(0, total_rows - missing_per_col.get(k, 0)),
            "missing_rate_pct": round((missing_per_col.get(k, 0) / max(1, total_rows)) * 100.0, 2),
        }
        for k in var_map
    ]

    rows_with_errors = sum(
        1 for r in annotated_rows if any(iss["severity"] == "error" for iss in r["issues"])
    )
    rows_with_outliers = sum(1 for r in annotated_rows if r["is_outlier"])
    rows_with_missing = sum(1 for r in annotated_rows if len(r["missing_fields"]) > 0)
    unit_conv_count = sum(len(r["unit_conversions"]) for r in annotated_rows)

    return {
        "total_rows": total_rows,
        "rows_with_errors": rows_with_errors,
        "rows_with_outliers": rows_with_outliers,
        "rows_with_missing": rows_with_missing,
        "exact_duplicate_groups": exact_dup_groups,
        "exact_duplicate_count": sum(len(g) - 1 for g in exact_dup_groups),
        "condition_duplicate_groups": condition_dup_groups,
        "unit_conversions_applied": unit_conv_count,
        "missing_analysis": {
            "total_cells": total_cells,
            "missing_cells": missing_cells,
            "overall_missing_rate_pct": round((missing_cells / max(1, total_cells)) * 100.0, 2),
            "by_column": missing_by_column,
        },
        "outlier_summary": outlier_summary,
        "schema_match": schema_match,
        "provenance_counts": provenance_counts,
        "annotated_rows": annotated_rows,
    }


def apply_dataset_processing(
    original_rows: list[dict[str, Any]],
    *,
    experiment_schema: dict[str, Any] | None,
    processing_config: dict[str, Any],
    dataset_provenance_category: str = "user_entered",
    column_mapping: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Deterministically produce a new processed dataset version from immutable original rows.

    Never modifies original_rows in place. All outlier/missing/duplicate handling occurs
    exclusively per explicit researcher-controlled configuration.
    """
    cfg = copy.deepcopy(processing_config)
    effective_mapping = dict(column_mapping or cfg.get("column_mapping") or {})
    unit_overrides = dict(cfg.get("unit_overrides") or {})
    invalid_combos = list(cfg.get("invalid_combinations") or [])
    normalize_units_flag = bool(cfg.get("normalize_units", True))
    missing_strategy = str(cfg.get("missing_strategy", "keep_and_flag"))
    col_missing_strategies = dict(cfg.get("column_missing_strategies") or {})
    impute_constants = dict(cfg.get("impute_constants") or {})
    outlier_strategy = str(cfg.get("outlier_strategy", "keep_and_flag"))
    duplicate_strategy = str(cfg.get("duplicate_strategy", "keep_all"))
    invalid_row_strategy = str(cfg.get("invalid_row_strategy", "keep_and_flag"))
    raw_row_overrides = dict(cfg.get("row_overrides") or {})
    row_overrides: dict[int, str] = {int(k): str(v) for k, v in raw_row_overrides.items()}

    base_report = validate_dataset_rows(
        copy.deepcopy(original_rows),
        experiment_schema=experiment_schema,
        column_mapping=effective_mapping,
        dataset_provenance_category=dataset_provenance_category,
        unit_overrides=unit_overrides if normalize_units_flag else None,
        invalid_combinations=invalid_combos,
    )

    schema = experiment_schema or {}
    all_vars = list(schema.get("independent_variables", [])) + list(schema.get("dependent_variables", []))
    var_map = {str(v["key"]): v for v in all_vars}
    annotated = base_report["annotated_rows"]

    # Compute column statistics on valid values for deterministic researcher-requested imputation
    col_stats: dict[str, dict[str, float]] = {}
    for var_key, var_spec in var_map.items():
        if var_spec["variable_type"] != "numerical":
            continue
        vals = [
            float(r["normalized"][var_key])
            for r in annotated
            if isinstance(r["normalized"].get(var_key), (int, float))
        ]
        if vals:
            col_stats[var_key] = {
                "mean": round(statistics.fmean(vals), 6),
                "median": round(statistics.median(vals), 6),
            }

    outlier_summary = base_report["outlier_summary"]
    processed_rows: list[dict[str, Any]] = []
    excluded_rows: list[dict[str, Any]] = []
    imputed_count = 0
    winsorized_count = 0

    for item in annotated:
        r_idx = int(item["row_index"])
        override = row_overrides.get(r_idx)
        has_error = any(iss["severity"] == "error" for iss in item["issues"])
        is_dup = item["duplicate_of"] is not None
        is_outlier = bool(item["is_outlier"])
        missing_cols = list(item["missing_fields"])
        has_req_missing = any(var_map.get(c, {}).get("required") for c in missing_cols)

        exclude_reason: str | None = None
        if override == "exclude":
            exclude_reason = "researcher_row_override_exclude"
        elif override != "keep":
            if duplicate_strategy == "drop_exact_duplicates" and is_dup:
                exclude_reason = "drop_exact_duplicates"
            elif invalid_row_strategy == "exclude_invalid_rows" and has_error:
                exclude_reason = "exclude_invalid_rows"
            elif outlier_strategy == "exclude_flagged_outliers" and is_outlier:
                exclude_reason = "exclude_flagged_outliers"
            elif missing_strategy == "exclude_any_missing" and missing_cols:
                exclude_reason = "exclude_any_missing"
            elif missing_strategy == "exclude_rows_with_missing_required" and has_req_missing:
                exclude_reason = "exclude_rows_with_missing_required"

        if exclude_reason is not None:
            excluded_rows.append({"row_index": r_idx, "reason": exclude_reason})
            continue

        norm = copy.deepcopy(item["normalized"])
        # Apply researcher-controlled missing value imputation per column or global strategy
        for m_col in missing_cols:
            col_strat = col_missing_strategies.get(m_col, missing_strategy)
            if col_strat == "impute_column_mean" and m_col in col_stats:
                norm[m_col] = col_stats[m_col]["mean"]
                imputed_count += 1
            elif col_strat == "impute_column_median" and m_col in col_stats:
                norm[m_col] = col_stats[m_col]["median"]
                imputed_count += 1
            elif col_strat == "impute_constant" and m_col in impute_constants:
                norm[m_col] = impute_constants[m_col]
                imputed_count += 1

        # Apply researcher-controlled winsorization if explicitly selected
        if outlier_strategy == "winsorize_to_fences" and is_outlier:
            for reason in item["outlier_reasons"]:
                field = reason.get("field")
                lo = reason.get("lower_fence")
                hi = reason.get("upper_fence")
                val = norm.get(field)
                if isinstance(val, (int, float)) and lo is not None and hi is not None:
                    clamped = max(float(lo), min(float(hi), float(val)))
                    if clamped != val:
                        norm[field] = round(clamped, 6)
                        winsorized_count += 1

        processed_rows.append(
            {
                "source_row_index": r_idx,
                "provenance_category": item["provenance_category"],
                "normalized": norm,
                "unit_conversions": item["unit_conversions"],
                "missing_fields": [k for k in missing_cols if norm.get(k) is None],
                "is_outlier": False if outlier_strategy == "winsorize_to_fences" else is_outlier,
                "outlier_reasons": [] if outlier_strategy == "winsorize_to_fences" else item["outlier_reasons"],
                "issues": item["issues"],
            }
        )

    transformations = [
        {
            "step": 1,
            "operation": "unit_normalization",
            "enabled": normalize_units_flag,
            "unit_conversions_applied": base_report["unit_conversions_applied"],
        },
        {
            "step": 2,
            "operation": "duplicate_handling",
            "strategy": duplicate_strategy,
            "rows_excluded": sum(1 for e in excluded_rows if e["reason"] == "drop_exact_duplicates"),
        },
        {
            "step": 3,
            "operation": "missing_value_handling",
            "strategy": missing_strategy,
            "cells_imputed": imputed_count,
            "rows_excluded": sum(
                1
                for e in excluded_rows
                if e["reason"] in ("exclude_any_missing", "exclude_rows_with_missing_required")
            ),
        },
        {
            "step": 4,
            "operation": "outlier_handling",
            "strategy": outlier_strategy,
            "values_winsorized": winsorized_count,
            "rows_excluded": sum(
                1 for e in excluded_rows if e["reason"] == "exclude_flagged_outliers"
            ),
        },
        {
            "step": 5,
            "operation": "row_overrides_and_invalid_handling",
            "invalid_row_strategy": invalid_row_strategy,
            "manual_overrides_count": len(row_overrides),
            "rows_excluded": sum(
                1
                for e in excluded_rows
                if e["reason"] in ("researcher_row_override_exclude", "exclude_invalid_rows")
            ),
        },
    ]

    normalized_config = {
        "column_mapping": effective_mapping,
        "unit_overrides": unit_overrides,
        "invalid_combinations": invalid_combos,
        "normalize_units": normalize_units_flag,
        "missing_strategy": missing_strategy,
        "column_missing_strategies": col_missing_strategies,
        "impute_constants": impute_constants,
        "outlier_strategy": outlier_strategy,
        "duplicate_strategy": duplicate_strategy,
        "invalid_row_strategy": invalid_row_strategy,
        "row_overrides": {str(k): v for k, v in sorted(row_overrides.items())},
    }
    config_sha = canonical_json_sha256(normalized_config)
    output_sha = canonical_json_sha256(processed_rows)

    return {
        "processing_config": normalized_config,
        "processing_config_sha256": config_sha,
        "output_sha256": output_sha,
        "source_row_count": len(original_rows),
        "processed_row_count": len(processed_rows),
        "excluded_rows": excluded_rows,
        "transformation_history": transformations,
        "processed_rows": processed_rows,
        "validation_summary": {
            "total_rows": len(processed_rows),
            "excluded_count": len(excluded_rows),
            "imputed_cells": imputed_count,
            "winsorized_values": winsorized_count,
            "outlier_summary_before_processing": outlier_summary,
            "provenance_counts": base_report["provenance_counts"],
        },
    }


def validate_structured_experiment_measurements(
    measurements: dict[str, Any],
    *,
    experiment_schema: dict[str, Any] | None,
    provenance_category: str = "user_entered",
    unit_overrides: dict[str, str] | None = None,
    invalid_combinations: list[dict[str, Any]] | None = None,
    existing_numeric_history: dict[str, list[float]] | None = None,
) -> dict[str, Any]:
    """Validate manual structured experiment measurements against project schema & historical bounds."""
    norm_prov = normalize_provenance_category(provenance_category)
    schema = experiment_schema or {}
    all_vars = list(schema.get("independent_variables", [])) + list(schema.get("dependent_variables", []))
    mapping = {str(v["key"]): str(v["key"]) for v in all_vars}
    raw_row: dict[str, Any] = {k: v for k, v in (measurements or {}).items()}
    for v in all_vars:
        raw_row.setdefault(str(v["key"]), None)

    report = validate_dataset_rows(
        [raw_row],
        experiment_schema=schema,
        column_mapping=mapping,
        dataset_provenance_category=norm_prov,
        unit_overrides=unit_overrides,
        invalid_combinations=invalid_combinations,
    )
    row = report["annotated_rows"][0]
    norm_vals = dict(row["normalized"])
    issues = list(row["issues"])
    outlier_reasons: list[dict[str, Any]] = []
    is_outlier = False

    # Compare against historical values of the same provenance category if >=4 prior points
    history = existing_numeric_history or {}
    for var_key, prior_vals in history.items():
        val = norm_vals.get(var_key)
        if not isinstance(val, (int, float)) or len(prior_vals) < 4:
            continue
        sorted_vals = sorted(prior_vals)
        n = len(sorted_vals)
        q1 = statistics.median(sorted_vals[: n // 2])
        q3 = statistics.median(sorted_vals[(n + 1) // 2 :])
        iqr = q3 - q1
        lower = q1 - 1.5 * iqr
        upper = q3 + 1.5 * iqr
        if iqr > 0 and (val < lower or val > upper):
            is_outlier = True
            outlier_reasons.append(
                {
                    "field": var_key,
                    "value": val,
                    "method": "historical_tukey_iqr",
                    "lower_fence": round(lower, 6),
                    "upper_fence": round(upper, 6),
                }
            )

    return {
        "provenance_category": norm_prov,
        "evidence_type": evidence_type_for_provenance(norm_prov),
        "normalized_measurements": norm_vals,
        "unit_normalizations": row["unit_conversions"],
        "missing_fields": row["missing_fields"],
        "validation_issues": issues,
        "is_outlier": is_outlier,
        "outlier_reasons": outlier_reasons,
    }
