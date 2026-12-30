"""Deterministic stdlib unit tests for Module 10 math, Expected Improvement, constraints, leakage guards, and causal benchmarking."""

from __future__ import annotations

import math
import unittest
from pathlib import Path

from app.core.optimization_math import (
    LeakageViolationError,
    OptimizationMathError,
    canonical_feature_fingerprint,
    compute_regression_metrics,
    expected_improvement,
    fit_predict_gp_rbf_pure,
    generate_constrained_candidates,
    normal_cdf,
    normal_pdf,
    plan_leakage_safe_split,
    run_sequential_benchmark_pure,
    validate_candidate_constraints,
    validate_split_leakage,
)

BACKEND_ROOT = Path(__file__).resolve().parents[1]
MIGRATION_0009 = BACKEND_ROOT / "alembic" / "versions" / "0009_module_10_modeling_optimization.py"

SAMPLE_INDEPENDENT_VARS = [
    {
        "key": "temperature_c",
        "label": "Temperature",
        "role": "independent",
        "variable_type": "numerical",
        "unit": "°C",
        "required": True,
        "min_value": 20.0,
        "max_value": 150.0,
    },
    {
        "key": "duration_hours",
        "label": "Duration",
        "role": "independent",
        "variable_type": "numerical",
        "unit": "h",
        "required": True,
        "min_value": 1.0,
        "max_value": 48.0,
    },
    {
        "key": "solvent",
        "label": "Solvent",
        "role": "independent",
        "variable_type": "categorical",
        "required": True,
        "allowed_values": ["1,4-Dioxane", "THF", "DMF", "Water"],
    },
    {
        "key": "base",
        "label": "Base",
        "role": "independent",
        "variable_type": "categorical",
        "required": True,
        "allowed_values": ["DBU", "K3PO4", "NaH"],
    },
]


class TestOptimizationMathUnit(unittest.TestCase):
    def test_expected_improvement_exact_closed_form_and_zero_sigma_guard(self) -> None:
        mu = 88.5
        sigma = 6.2
        f_best = 84.0
        xi = 0.01
        improvement = mu - f_best - xi
        z = improvement / sigma
        expected = improvement * normal_cdf(z) + sigma * normal_pdf(z)

        out = expected_improvement(mu, sigma, f_best, xi=xi, mode="maximize")
        self.assertAlmostEqual(out["z"], z, places=10)
        self.assertAlmostEqual(out["ei"], expected, places=10)
        self.assertGreater(out["ei"], 0.0)

        # Sigma <= 1e-12 must return EI=0.0 safely without division by zero
        collapsed = expected_improvement(95.0, 0.0, 84.0, xi=0.01, mode="maximize")
        self.assertEqual(collapsed["ei"], 0.0)
        self.assertEqual(collapsed["z"], 0.0)

        # Minimization mode symmetry
        min_out = expected_improvement(12.0, 3.0, 15.0, xi=0.01, mode="minimize")
        min_imp = 15.0 - 12.0 - 0.01
        min_z = min_imp / 3.0
        self.assertAlmostEqual(
            min_out["ei"],
            min_imp * normal_cdf(min_z) + 3.0 * normal_pdf(min_z),
            places=10,
        )

        # Higher xi penalizes tiny exploitation gains when mean barely beats f_best
        low_xi = expected_improvement(84.2, 1.0, 84.0, xi=0.0, mode="maximize")["ei"]
        high_xi = expected_improvement(84.2, 1.0, 84.0, xi=2.0, mode="maximize")["ei"]
        self.assertGreater(low_xi, high_xi)

    def test_regression_metrics_exactness(self) -> None:
        y_true = [50.0, 70.0, 90.0, 80.0]
        y_pred = [52.0, 68.0, 88.0, 82.0]
        y_std = [2.5, 2.5, 2.5, 2.5]
        metrics = compute_regression_metrics(y_true, y_pred, y_std)
        self.assertEqual(metrics["mae"], 2.0)
        self.assertEqual(metrics["rmse"], 2.0)
        self.assertGreater(metrics["r2"], 0.95)
        self.assertEqual(metrics["ci95_coverage"], 1.0)

    def test_constraint_enforcement_rejects_infeasible_and_duplicates(self) -> None:
        constraints = [
            {
                "id": "thermal_budget",
                "name": "Thermal Budget",
                "constraint_type": "linear_sum",
                "expression": "temperature_c + 2 * duration_hours <= 180",
            },
            {
                "id": "water_nah_exclusion",
                "name": "Water + NaH Hazard",
                "constraint_type": "exclusion",
                "expression": "!(solvent == 'Water' && base == 'NaH')",
            },
        ]
        invalid_combos = [
            {"id": "water_nah", "when": {"solvent": "Water", "base": "NaH"}, "reason": "NaH reacts violently with Water."}
        ]
        observed = [
            {"temperature_c": 80.0, "duration_hours": 10.0, "solvent": "1,4-Dioxane", "base": "DBU", "yield_pct": 85.0}
        ]
        obs_fps = {canonical_feature_fingerprint(observed[0], [v["key"] for v in SAMPLE_INDEPENDENT_VARS])}

        # Valid novel candidate
        ok = validate_candidate_constraints(
            {"temperature_c": 90.0, "duration_hours": 12.0, "solvent": "THF", "base": "K3PO4"},
            independent_variables=SAMPLE_INDEPENDENT_VARS,
            constraints=constraints,
            invalid_combinations=invalid_combos,
            observed_fingerprints=obs_fps,
        )
        self.assertTrue(ok["passed"])

        # Out of bounds temperature
        oob = validate_candidate_constraints(
            {"temperature_c": 195.0, "duration_hours": 4.0, "solvent": "THF", "base": "DBU"},
            independent_variables=SAMPLE_INDEPENDENT_VARS,
        )
        self.assertFalse(oob["passed"])

        # Invalid categorical value
        bad_cat = validate_candidate_constraints(
            {"temperature_c": 80.0, "duration_hours": 4.0, "solvent": "Acetone", "base": "DBU"},
            independent_variables=SAMPLE_INDEPENDENT_VARS,
        )
        self.assertFalse(bad_cat["passed"])

        # Water + NaH forbidden combination
        hazard = validate_candidate_constraints(
            {"temperature_c": 50.0, "duration_hours": 4.0, "solvent": "Water", "base": "NaH"},
            independent_variables=SAMPLE_INDEPENDENT_VARS,
            constraints=constraints,
            invalid_combinations=invalid_combos,
        )
        self.assertFalse(hazard["passed"])

        # Linear sum violation: 140 + 2 * 30 = 200 > 180
        lin_fail = validate_candidate_constraints(
            {"temperature_c": 140.0, "duration_hours": 30.0, "solvent": "THF", "base": "DBU"},
            independent_variables=SAMPLE_INDEPENDENT_VARS,
            constraints=constraints,
        )
        self.assertFalse(lin_fail["passed"])

        # Duplicate of observed condition
        dup = validate_candidate_constraints(
            {"temperature_c": 80.0, "duration_hours": 10.0, "solvent": "1,4-Dioxane", "base": "DBU"},
            independent_variables=SAMPLE_INDEPENDENT_VARS,
            observed_fingerprints=obs_fps,
        )
        self.assertFalse(dup["passed"])

        # Generator must produce 100% valid & novel candidates
        pool = generate_constrained_candidates(
            independent_variables=SAMPLE_INDEPENDENT_VARS,
            constraints=constraints,
            invalid_combinations=invalid_combos,
            observed_rows=observed,
            max_candidates=120,
            seed=42,
        )
        self.assertEqual(len(pool["candidates"]), 120)
        for item in pool["candidates"]:
            p = item["params"]
            self.assertFalse(p["solvent"] == "Water" and p["base"] == "NaH")
            self.assertLessEqual(p["temperature_c"] + 2.0 * p["duration_hours"], 180.0 + 1e-6)
            self.assertNotIn(item["fingerprint"], obs_fps)

    def test_leakage_prevention_target_duplicate_and_reaction_group(self) -> None:
        feature_keys = ["temperature_c", "duration_hours", "solvent", "base"]

        # 1) Target inside features -> LeakageViolationError
        with self.assertRaises(LeakageViolationError):
            plan_leakage_safe_split(
                rows=[
                    {"temperature_c": 50, "duration_hours": 4, "solvent": "THF", "base": "DBU", "yield_pct": 60},
                    {"temperature_c": 70, "duration_hours": 6, "solvent": "DMF", "base": "DBU", "yield_pct": 75},
                    {"temperature_c": 90, "duration_hours": 8, "solvent": "1,4-Dioxane", "base": "K3PO4", "yield_pct": 88},
                    {"temperature_c": 110, "duration_hours": 10, "solvent": "THF", "base": "K3PO4", "yield_pct": 91},
                ],
                feature_keys=[*feature_keys, "yield_pct"],
                target_key="yield_pct",
            )

        # 2) Duplicate configs must never split across train & test
        dup_rows = [
            {"temperature_c": 60, "duration_hours": 4, "solvent": "THF", "base": "DBU", "yield_pct": 61.0},
            {"temperature_c": 60, "duration_hours": 4, "solvent": "THF", "base": "DBU", "yield_pct": 62.0},
            {"temperature_c": 80, "duration_hours": 6, "solvent": "1,4-Dioxane", "base": "DBU", "yield_pct": 82.0},
            {"temperature_c": 80, "duration_hours": 6, "solvent": "1,4-Dioxane", "base": "DBU", "yield_pct": 83.0},
            {"temperature_c": 100, "duration_hours": 8, "solvent": "DMF", "base": "K3PO4", "yield_pct": 90.0},
            {"temperature_c": 120, "duration_hours": 10, "solvent": "THF", "base": "K3PO4", "yield_pct": 93.0},
        ]
        split = plan_leakage_safe_split(dup_rows, feature_keys, "yield_pct", seed=7)
        self.assertEqual(split["split_strategy"], "grouped_dedup_split")
        self.assertTrue(split["leakage_checks"]["zero_duplicate_leakage"])
        train_fps = {canonical_feature_fingerprint(dup_rows[i], feature_keys) for i in split["train_indices"]}
        test_fps = {canonical_feature_fingerprint(dup_rows[i], feature_keys) for i in split["test_indices"]}
        self.assertFalse(train_fps & test_fps)

        # 3) Explicit reaction_group column stays strictly isolated per split
        grouped_rows = [
            {"temperature_c": 55, "duration_hours": 4, "solvent": "THF", "base": "DBU", "reaction_group": "aryl_bromide_A", "yield_pct": 58.0},
            {"temperature_c": 75, "duration_hours": 4, "solvent": "THF", "base": "DBU", "reaction_group": "aryl_bromide_A", "yield_pct": 71.0},
            {"temperature_c": 65, "duration_hours": 6, "solvent": "DMF", "base": "K3PO4", "reaction_group": "aryl_bromide_B", "yield_pct": 77.0},
            {"temperature_c": 95, "duration_hours": 6, "solvent": "DMF", "base": "K3PO4", "reaction_group": "aryl_bromide_B", "yield_pct": 86.0},
            {"temperature_c": 110, "duration_hours": 8, "solvent": "1,4-Dioxane", "base": "DBU", "reaction_group": "aryl_bromide_C", "yield_pct": 92.0},
        ]
        g_split = plan_leakage_safe_split(
            grouped_rows, feature_keys, "yield_pct", group_column="reaction_group", seed=11
        )
        self.assertEqual(g_split["split_strategy"], "grouped_reaction_split")
        self.assertTrue(g_split["leakage_checks"]["zero_group_leakage"])

        # Direct overlap validator catches group leak
        with self.assertRaises(LeakageViolationError):
            validate_split_leakage(
                train_rows=[grouped_rows[0], grouped_rows[2]],
                test_rows=[grouped_rows[1]],
                train_indices=[0, 2],
                test_indices=[1],
                feature_keys=feature_keys,
                target_key="yield_pct",
                group_column="reaction_group",
            )

    def test_pure_gp_rbf_uncertainty_is_smaller_near_observed_points(self) -> None:
        vars_2d = SAMPLE_INDEPENDENT_VARS[:2]
        train = [
            {"temperature_c": 40.0, "duration_hours": 4.0},
            {"temperature_c": 80.0, "duration_hours": 8.0},
            {"temperature_c": 110.0, "duration_hours": 12.0},
        ]
        y_tr = [52.0, 86.0, 91.0]
        eval_pts = [
            {"temperature_c": 80.0, "duration_hours": 8.0},
            {"temperature_c": 148.0, "duration_hours": 45.0},
        ]
        means, stds = fit_predict_gp_rbf_pure(train, y_tr, eval_pts, independent_variables=vars_2d)
        self.assertAlmostEqual(means[0], 86.0, delta=0.5)
        self.assertLess(stds[0], stds[1])
        self.assertTrue(all(math.isfinite(m) and math.isfinite(s) for m, s in zip(means, stds, strict=True)))

    def test_causal_sequential_benchmark_determinism_and_no_future_leakage(self) -> None:
        vars_num = SAMPLE_INDEPENDENT_VARS[:2]
        initial_rows = [
            {"temperature_c": 35.0, "duration_hours": 4.0, "yield_pct": 42.0},
            {"temperature_c": 50.0, "duration_hours": 6.0, "yield_pct": 55.0},
            {"temperature_c": 140.0, "duration_hours": 36.0, "yield_pct": 63.0},
        ]
        candidate_pool = [
            {"temperature_c": float(t), "duration_hours": float(d)}
            for t in (45, 65, 85, 95, 105, 125)
            for d in (6, 12, 20)
        ]

        def oracle(params: dict[str, float]) -> float:
            # Smooth unimodal surface peaking around T=95, t=12 (yield ~95%)
            dt = (params["temperature_c"] - 95.0) / 28.0
            dd = (params["duration_hours"] - 12.0) / 10.0
            return max(5.0, min(98.0, 95.0 * math.exp(-0.5 * (dt * dt + dd * dd))))

        bench1 = run_sequential_benchmark_pure(
            initial_rows=initial_rows,
            candidate_pool=candidate_pool,
            independent_variables=vars_num,
            target_key="yield_pct",
            oracle_fn=oracle,
            budget_iters=8,
            seeds=[101, 102, 103],
            xi=0.01,
            mode="maximize",
        )
        bench2 = run_sequential_benchmark_pure(
            initial_rows=initial_rows,
            candidate_pool=candidate_pool,
            independent_variables=vars_num,
            target_key="yield_pct",
            oracle_fn=oracle,
            budget_iters=8,
            seeds=[101, 102, 103],
            xi=0.01,
            mode="maximize",
        )
        self.assertEqual(bench1, bench2)
        self.assertTrue(bench1["strictly_sequential_no_future_leakage"])
        trace = bench1["causal_trace"]
        self.assertEqual(len(trace), 8)
        for idx, step in enumerate(trace):
            self.assertEqual(step["training_row_count_before_pick"], len(initial_rows) + idx)

        # On a smooth unimodal surface over 3 seeds, GP+EI should outperform or match initial best
        self.assertGreater(bench1["bayesian_optimization"]["final_mean"], bench1["initial_best"])
        self.assertIn(bench1["winner"], ("bayesian_optimization", "random_search", "tie"))
        self.assertTrue(len(bench1["conclusion"]) > 10)

        # Flat constant oracle forces honest tie reporting (never falsely claiming BO > Random)
        flat_bench = run_sequential_benchmark_pure(
            initial_rows=[
                {"temperature_c": 40.0, "duration_hours": 4.0, "yield_pct": 70.0},
                {"temperature_c": 80.0, "duration_hours": 8.0, "yield_pct": 70.0},
            ],
            candidate_pool=candidate_pool[:6],
            independent_variables=vars_num,
            target_key="yield_pct",
            oracle_fn=lambda _p: 70.0,
            budget_iters=4,
            seeds=[1, 2],
        )
        self.assertEqual(flat_bench["winner"], "tie")

    def test_migration_0009_chain_and_columns(self) -> None:
        text = MIGRATION_0009.read_text(encoding="utf-8")
        self.assertIn('revision: str = "0009_module_10_modeling_optimization"', text)
        self.assertIn('down_revision: str | None = "0008_module_09_experimental_data"', text)
        for col in ("split_manifest", "leakage_checks", "diagnostics", "predicted_ci95", "actual_observed_value"):
            self.assertIn(col, text)


if __name__ == "__main__":
    unittest.main()
