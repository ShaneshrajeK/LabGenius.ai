# MODULE 10 — PREDICTIVE MODELLING & BAYESIAN EXPERIMENTAL OPTIMIZATION

## Scope

Module 10 adds leakage-safe supervised predictive modelling and constrained Bayesian experimental optimization on top of Module 09's immutable dataset versions and Module 04's dynamic experiment schemas.

## Predictive Modelling (`backend/app/services/modeling/trainer.py`)

- **Libraries:** Pandas, NumPy, SciPy, Scikit-learn, and Statsmodels.
- **Models:**
  1. `DummyRegressor` (`strategy="mean"`) empirical baseline.
  2. `RandomForestRegressor` with ensemble-tree predictive uncertainty (`std`).
  3. `GaussianProcessRegressor` (`ConstantKernel * Matern(nu=2.5) + WhiteKernel`, `normalize_y=True`) with calibrated mean and posterior `std`.
- **Statsmodels Diagnostics:** `statsmodels.api.OLS` run on the training design matrix (when DOF allows) reporting Adjusted $R^2$, F-statistic p-value, AIC, and condition number.
- **Leakage Prevention (`backend/app/core/optimization_math.py`):**
  - Target exclusion enforced before splitting (`target_variable` cannot appear in feature columns).
  - Reproducible `ColumnTransformer` (`SimpleImputer` + `StandardScaler` / `OneHotEncoder`) fitted strictly on training folds.
  - Duplicate feature configurations grouped via canonical fingerprints so identical feature vectors never split across train and test.
  - Reaction-group splitting supported via `group_column` / `reaction_group`.
  - Provenance isolation enforced: rejects `model_predicted` / `ai_interpreted` contamination or mixed provenance batches.

## Bayesian Optimization & Benchmarking (`backend/app/services/optimization/bayesian.py`)

- **Expected Improvement:** Exact formula $\text{EI}(x) = (\mu(x) - f_{\text{best}} - \xi)\Phi(Z) + \sigma(x)\phi(Z)$ with safe zero-variance guard ($\sigma \le 10^{-12} \implies \text{EI} = 0.0$).
- **Constraint Enforcement:** Every proposed candidate is validated against numerical bounds, allowed categorical values, `Water + NaH` / invalid categorical combinations, schema `linear_sum` constraints, and observed-point deduplication.
- **Predicted vs Observed Separation:** Recommendations store `predicted_mean`, `predicted_std`, and `evidence_type='predicted'`; attaching wet-lab `observed_experiment_result_id` / `actual_observed_value` never overwrites predicted values.
- **Causal Multi-Seed Benchmark:** Compares GP+EI sequentially against Random Search across identical starting datasets, budgets, and fixed seeds with zero future-observation leakage, reporting mean/std/min/max curves and an honest statistical summary.
