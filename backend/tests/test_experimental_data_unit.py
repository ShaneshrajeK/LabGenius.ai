"""Stdlib unit tests for Module 09 experimental data management, unit conversion,
validation, duplicate/outlier detection, 5-way provenance isolation, and deterministic reproducibility."""

from __future__ import annotations

import copy
import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.dataset_utils import (  # noqa: E402
    PROVENANCE_CATEGORIES,
    DatasetValidationError,
    apply_dataset_processing,
    convert_unit,
    enforce_provenance_isolation,
    evidence_type_for_provenance,
    parse_csv_bytes,
    sanitize_csv_cell_for_export,
    suggest_column_mapping,
    validate_dataset_rows,
    validate_structured_experiment_measurements,
)

SAMPLE_SCHEMA = {
    "independent_variables": [
        {
            "key": "temperature_c",
            "label": "Temperature",
            "role": "independent",
            "variable_type": "numerical",
            "unit": "°C",
            "required": True,
            "min_value": -20,
            "max_value": 200,
        },
        {
            "key": "duration_s",
            "label": "Duration",
            "role": "independent",
            "variable_type": "numerical",
            "unit": "s",
            "required": True,
            "min_value": 60,
            "max_value": 259200,
        },
        {
            "key": "solvent",
            "label": "Solvent",
            "role": "independent",
            "variable_type": "categorical",
            "unit": None,
            "required": True,
            "allowed_values": ["1,4-Dioxane", "THF", "DMF", "Toluene", "Water"],
        },
        {
            "key": "base",
            "label": "Base",
            "role": "independent",
            "variable_type": "categorical",
            "unit": None,
            "required": True,
            "allowed_values": ["DBU", "NaOtBu", "K3PO4", "Cs2CO3", "NaH"],
        },
    ],
    "dependent_variables": [
        {
            "key": "yield_pct",
            "label": "Isolated Yield",
            "role": "dependent",
            "variable_type": "numerical",
            "unit": "%",
            "required": False,
            "min_value": 0,
            "max_value": 100,
        }
    ],
    "constraints": [],
}


class Module09UnitTests(unittest.TestCase):
    def test_physical_unit_conversions_and_incompatible_unit_rejection(self) -> None:
        c_val, did_conv = convert_unit(358.15, "K", "°C")
        self.assertTrue(did_conv)
        self.assertAlmostEqual(c_val, 85.0, places=4)

        f_val, _ = convert_unit(212.0, "°F", "°C")
        self.assertAlmostEqual(f_val, 100.0, places=4)

        s_val, _ = convert_unit(12.0, "h", "s")
        self.assertEqual(s_val, 43200.0)

        g_val, _ = convert_unit(250.0, "mg", "g")
        self.assertAlmostEqual(g_val, 0.25, places=6)

        pct_val, _ = convert_unit(0.89, "fraction", "%")
        self.assertAlmostEqual(pct_val, 89.0, places=6)

        with self.assertRaises(DatasetValidationError) as ctx:
            convert_unit(100.0, "°C", "s")
        self.assertEqual(ctx.exception.code, "INCOMPATIBLE_UNIT_FAMILIES")

    def test_csv_parsing_and_formula_injection_defense(self) -> None:
        raw_csv = (
            "temp,duration,solvent,base,yield\n"
            '85 C,4 h,"1,4-Dioxane",DBU,89\n'
            '=CMD("calc"),4 h,THF,K3PO4,75\n'
        ).encode("utf-8")
        parsed = parse_csv_bytes(raw_csv)
        self.assertEqual(len(parsed.rows), 2)
        self.assertEqual(len(parsed.formula_risk_cells), 1)
        self.assertEqual(sanitize_csv_cell_for_export('=CMD("calc")'), '\'=CMD("calc")')
        self.assertEqual(sanitize_csv_cell_for_export("-20"), "-20")

    def test_validation_catches_invalid_values_duplicates_missing_and_outliers_without_auto_delete(
        self,
    ) -> None:
        rows = [
            {"temp": "85 C", "duration": "4 h", "solvent": "1,4-Dioxane", "base": "DBU", "yield": "89"},
            {"temp": "358.15 K", "duration": "14400 s", "solvent": "1,4-Dioxane", "base": "DBU", "yield": "0.89 fraction"},
            {"temp": "75 C", "duration": "6 h", "solvent": "THF", "base": "K3PO4", "yield": "82"},
            {"temp": "90 C", "duration": "8 h", "solvent": "DMF", "base": "Cs2CO3", "yield": ""},
            {"temp": "60 C", "duration": "2 h", "solvent": "Water", "base": "NaH", "yield": "45"},
            {"temp": "95 C", "duration": "12 h", "solvent": "Toluene", "base": "NaOtBu", "yield": "142"},
            {"temp": "not_a_number", "duration": "12 h", "solvent": "Acetone", "base": "DBU", "yield": "80"},
        ]
        mapping = suggest_column_mapping(list(rows[0].keys()), SAMPLE_SCHEMA)
        report = validate_dataset_rows(
            rows,
            experiment_schema=SAMPLE_SCHEMA,
            column_mapping=mapping,
            dataset_provenance_category="user_entered",
            invalid_combinations=[
                {
                    "id": "water_nah",
                    "when": {"solvent": "Water", "base": "NaH"},
                    "reason": "Water reacts violently with NaH.",
                }
            ],
        )

        # Crucially: no row is ever silently deleted during validation
        self.assertEqual(report["total_rows"], 7)
        self.assertEqual(len(report["annotated_rows"]), 7)
        self.assertEqual(report["exact_duplicate_count"], 1)
        self.assertGreaterEqual(report["unit_conversions_applied"], 6)
        self.assertEqual(report["rows_with_missing"], 1)
        self.assertGreaterEqual(report["rows_with_outliers"], 1)

        # Verify Water + NaH invalid categorical combination flagged
        combo_codes = [iss["code"] for iss in report["annotated_rows"][4]["issues"]]
        self.assertIn("INVALID_CATEGORICAL_COMBINATION", combo_codes)

        # Verify invalid data type & categorical value flagged on row 6
        bad_codes = [iss["code"] for iss in report["annotated_rows"][6]["issues"]]
        self.assertIn("INVALID_NUMERICAL_OR_UNIT", bad_codes)
        self.assertIn("INVALID_CATEGORICAL_VALUE", bad_codes)

        # Verify 142% yield flagged both out-of-range and Tukey outlier
        self.assertTrue(report["annotated_rows"][5]["is_outlier"])

    def test_processing_never_mutates_original_and_is_sha256_reproducible(self) -> None:
        raw_rows = [
            {"temperature_c": "85 C", "duration_s": "4 h", "solvent": "1,4-Dioxane", "base": "DBU", "yield_pct": "89"},
            {"temperature_c": "358.15 K", "duration_s": "14400 s", "solvent": "1,4-Dioxane", "base": "DBU", "yield_pct": "89"},
            {"temperature_c": "75 C", "duration_s": "6 h", "solvent": "THF", "base": "K3PO4", "yield_pct": "82"},
            {"temperature_c": "80 C", "duration_s": "5 h", "solvent": "DMF", "base": "Cs2CO3", "yield_pct": ""},
            {"temperature_c": "95 C", "duration_s": "12 h", "solvent": "Toluene", "base": "NaOtBu", "yield_pct": "142"},
        ]
        snapshot_copy = copy.deepcopy(raw_rows)
        cfg = {
            "column_mapping": {k: k for k in raw_rows[0]},
            "normalize_units": True,
            "missing_strategy": "impute_column_median",
            "outlier_strategy": "winsorize_to_fences",
            "duplicate_strategy": "drop_exact_duplicates",
            "invalid_row_strategy": "keep_and_flag",
        }
        run1 = apply_dataset_processing(
            raw_rows,
            experiment_schema=SAMPLE_SCHEMA,
            processing_config=cfg,
            dataset_provenance_category="user_entered",
        )
        run2 = apply_dataset_processing(
            raw_rows,
            experiment_schema=SAMPLE_SCHEMA,
            processing_config=cfg,
            dataset_provenance_category="user_entered",
        )

        # Original rows remain byte-for-byte untouched
        self.assertEqual(raw_rows, snapshot_copy)
        # Re-executing stored config yields identical output & config hashes
        self.assertEqual(run1["output_sha256"], run2["output_sha256"])
        self.assertEqual(run1["processing_config_sha256"], run2["processing_config_sha256"])
        # Exact duplicate dropped only in processed output (5 -> 4 rows)
        self.assertEqual(run1["source_row_count"], 5)
        self.assertEqual(run1["processed_row_count"], 4)

    def test_strict_5_way_provenance_separation(self) -> None:
        self.assertEqual(
            PROVENANCE_CATEGORIES,
            (
                "published_experimental",
                "user_entered",
                "simulated",
                "ai_interpreted",
                "model_predicted",
            ),
        )
        self.assertEqual(evidence_type_for_provenance("published_experimental"), "observed")
        self.assertEqual(evidence_type_for_provenance("user_entered"), "observed")
        self.assertEqual(evidence_type_for_provenance("simulated"), "simulated")
        self.assertEqual(evidence_type_for_provenance("ai_interpreted"), "ai_interpreted")
        self.assertEqual(evidence_type_for_provenance("model_predicted"), "predicted")

        with self.assertRaises(DatasetValidationError) as ctx:
            enforce_provenance_isolation(
                ["published_experimental", "model_predicted"],
                expected_category="published_experimental",
                allow_mixed=False,
            )
        self.assertEqual(ctx.exception.code, "PROVENANCE_MIXING_FORBIDDEN")

        with self.assertRaises(DatasetValidationError) as ctx2:
            enforce_provenance_isolation(
                ["simulated"],
                expected_category="user_entered",
                allow_mixed=False,
            )
        self.assertEqual(ctx2.exception.code, "PROVENANCE_CATEGORY_MISMATCH")

    def test_structured_experiment_measurements_and_historical_outliers(self) -> None:
        res = validate_structured_experiment_measurements(
            {
                "temperature_c": "358.15 K",
                "duration_s": "12 h",
                "solvent": "1,4-Dioxane",
                "base": "DBU",
                "yield_pct": 145.0,
            },
            experiment_schema=SAMPLE_SCHEMA,
            provenance_category="user_entered",
            existing_numeric_history={"yield_pct": [82.0, 84.0, 86.0, 85.0, 83.0]},
        )
        self.assertAlmostEqual(res["normalized_measurements"]["temperature_c"], 85.0, places=4)
        self.assertEqual(res["normalized_measurements"]["duration_s"], 43200.0)
        self.assertTrue(res["is_outlier"])
        self.assertEqual(res["outlier_reasons"][0]["method"], "historical_tukey_iqr")

    def test_migration_0008_chains_from_0007(self) -> None:
        mig_path = BACKEND_DIR / "alembic" / "versions" / "0008_module_09_experimental_data.py"
        text = mig_path.read_text(encoding="utf-8")
        self.assertIn('revision: str = "0008_module_09_experimental_data"', text)
        self.assertIn('down_revision: str | None = "0007_module_08_chem_hypotheses"', text)
        self.assertIn("provenance_category", text)
        self.assertIn("processing_config_sha256", text)


if __name__ == "__main__":
    unittest.main()
