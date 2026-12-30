"""Stdlib unit tests for Module 04 configurable experiment schemas and migration 0003."""

from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.schema_validation import (
    SchemaValidationError,
    append_research_history,
    default_experiment_schema,
    validate_experiment_schema,
)

MIGRATION_0003 = (
    BACKEND_ROOT / "alembic" / "versions" / "0003_module_04_project_management.py"
)


class TestModule04SchemaValidation(unittest.TestCase):
    def test_default_schema_has_no_hardcoded_mandatory_chemistry_fields(self) -> None:
        schema = default_experiment_schema()
        self.assertEqual(schema["independent_variables"], [])
        self.assertEqual(schema["dependent_variables"], [])
        self.assertEqual(schema["constraints"], [])

    def test_valid_domain_agnostic_schema_and_constraints(self) -> None:
        validated = validate_experiment_schema(
            {
                "independent_variables": [
                    {
                        "key": "applied_potential",
                        "label": "Applied Potential",
                        "role": "independent",
                        "variable_type": "numerical",
                        "unit": "V vs RHE",
                        "required": True,
                        "min_value": -1.6,
                        "max_value": -0.2,
                    },
                    {
                        "key": "electrolyte_medium",
                        "label": "Electrolyte Medium",
                        "role": "independent",
                        "variable_type": "categorical",
                        "required": False,
                        "allowed_values": ["0.1M KHCO3", "0.5M KHCO3", "1.0M KOH"],
                    },
                ],
                "dependent_variables": [
                    {
                        "key": "faradaic_efficiency",
                        "label": "Faradaic Efficiency",
                        "role": "dependent",
                        "variable_type": "numerical",
                        "unit": "%",
                        "required": True,
                        "min_value": 0.0,
                        "max_value": 100.0,
                    }
                ],
                "constraints": [
                    {
                        "id": "cathodic_window",
                        "name": "Cathodic Stability Window",
                        "constraint_type": "conditional",
                        "expression": "if electrolyte_medium == '1.0M KOH' then applied_potential >= -1.2",
                        "variable_keys": ["electrolyte_medium", "applied_potential"],
                    }
                ],
            }
        )
        self.assertEqual(len(validated["independent_variables"]), 2)
        self.assertEqual(len(validated["dependent_variables"]), 1)
        self.assertEqual(validated["constraints"][0]["id"], "cathodic_window")

    def test_rejects_inverted_or_equal_numerical_ranges_and_non_finite_bounds(self) -> None:
        with self.assertRaisesRegex(SchemaValidationError, "min_value"):
            validate_experiment_schema(
                {
                    "independent_variables": [
                        {
                            "key": "scan_rate",
                            "label": "Scan Rate",
                            "role": "independent",
                            "variable_type": "numerical",
                            "min_value": 100.0,
                            "max_value": 50.0,
                        }
                    ],
                    "dependent_variables": [],
                    "constraints": [],
                }
            )

        with self.assertRaisesRegex(SchemaValidationError, "min_value"):
            validate_experiment_schema(
                {
                    "independent_variables": [
                        {
                            "key": "scan_rate",
                            "label": "Scan Rate",
                            "role": "independent",
                            "variable_type": "numerical",
                            "min_value": 25.0,
                            "max_value": 25.0,
                        }
                    ],
                    "dependent_variables": [],
                    "constraints": [],
                }
            )

        with self.assertRaisesRegex(SchemaValidationError, "finite"):
            validate_experiment_schema(
                {
                    "independent_variables": [
                        {
                            "key": "scan_rate",
                            "label": "Scan Rate",
                            "role": "independent",
                            "variable_type": "numerical",
                            "min_value": 0.0,
                            "max_value": math.inf,
                        }
                    ],
                    "dependent_variables": [],
                    "constraints": [],
                }
            )

    def test_rejects_categorical_mismatches_and_duplicates(self) -> None:
        with self.assertRaisesRegex(SchemaValidationError, "at least one allowed value"):
            validate_experiment_schema(
                {
                    "independent_variables": [
                        {
                            "key": "catalyst_support",
                            "label": "Catalyst Support",
                            "role": "independent",
                            "variable_type": "categorical",
                            "allowed_values": [],
                        }
                    ],
                    "dependent_variables": [],
                    "constraints": [],
                }
            )

        with self.assertRaisesRegex(SchemaValidationError, "duplicate option"):
            validate_experiment_schema(
                {
                    "independent_variables": [
                        {
                            "key": "catalyst_support",
                            "label": "Catalyst Support",
                            "role": "independent",
                            "variable_type": "categorical",
                            "allowed_values": ["Al2O3", "al2o3"],
                        }
                    ],
                    "dependent_variables": [],
                    "constraints": [],
                }
            )

        with self.assertRaisesRegex(SchemaValidationError, "cannot specify numerical"):
            validate_experiment_schema(
                {
                    "independent_variables": [
                        {
                            "key": "catalyst_support",
                            "label": "Catalyst Support",
                            "role": "independent",
                            "variable_type": "categorical",
                            "min_value": 1,
                            "allowed_values": ["SiO2"],
                        }
                    ],
                    "dependent_variables": [],
                    "constraints": [],
                }
            )

    def test_rejects_duplicate_variable_keys_and_undeclared_constraint_vars(self) -> None:
        with self.assertRaisesRegex(SchemaValidationError, "Duplicate variable key"):
            validate_experiment_schema(
                {
                    "independent_variables": [
                        {
                            "key": "conversion",
                            "label": "Input Conversion",
                            "role": "independent",
                            "variable_type": "numerical",
                        }
                    ],
                    "dependent_variables": [
                        {
                            "key": "conversion",
                            "label": "Measured Conversion",
                            "role": "dependent",
                            "variable_type": "numerical",
                        }
                    ],
                    "constraints": [],
                }
            )

        with self.assertRaisesRegex(SchemaValidationError, "undeclared variable"):
            validate_experiment_schema(
                {
                    "independent_variables": [
                        {
                            "key": "current_density",
                            "label": "Current Density",
                            "role": "independent",
                            "variable_type": "numerical",
                            "min_value": 1,
                            "max_value": 200,
                        }
                    ],
                    "dependent_variables": [],
                    "constraints": [
                        {
                            "id": "bad_ref",
                            "name": "Bad Reference",
                            "constraint_type": "range_bound",
                            "expression": "temperature <= 80",
                            "variable_keys": ["temperature"],
                        }
                    ],
                }
            )

    def test_append_research_history_returns_immutable_copy(self) -> None:
        original: list[dict[str, object]] = []
        updated = append_research_history(
            original,
            actor_id="11111111-1111-1111-1111-111111111111",
            event_type="project.created",
            summary="Initialized project.",
            changed_fields=["title"],
        )
        self.assertEqual(len(original), 0)
        self.assertEqual(len(updated), 1)
        self.assertEqual(updated[0]["event_type"], "project.created")

    def test_migration_0003_extends_only_approved_project_and_question_tables(self) -> None:
        text = MIGRATION_0003.read_text(encoding="utf-8")
        self.assertIn('revision: str = "0003_module_04_projects"', text)
        self.assertIn('down_revision: str | None = "0002_module_03_database"', text)
        self.assertIn('op.add_column("research_projects"', text)
        self.assertIn('op.add_column("research_questions"', text)
        self.assertNotIn("op.create_table", text)
        self.assertIn("experiment_schema", text)
        self.assertIn("research_history", text)
        self.assertIn("research_objective", text)
        self.assertIn("archived_at", text)


if __name__ == "__main__":
    unittest.main()
