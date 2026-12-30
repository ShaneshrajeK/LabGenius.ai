"""Predictive modelling service using Pandas, NumPy, Scikit-learn, and Statsmodels with strict leakage prevention."""

from __future__ import annotations

import hashlib
import importlib.metadata
import json
import math
import platform
import random
from typing import Any
from uuid import UUID

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.optimization_math import (
    LeakageViolationError,
    OptimizationMathError,
    compute_regression_metrics,
    fit_predict_gp_rbf_pure,
    plan_leakage_safe_split,
    validate_split_leakage,
)
from app.models.chemistry import Dataset, DatasetVersion, ModelVersion
from app.models.enums import EvidenceType
from app.models.research import ResearchProject
from app.schemas.modeling import TrainModelsRequest

# Allowed ground-truth provenance categories for supervised model training
_MODELING_ALLOWED_PROVENANCE = frozenset({"published_experimental", "user_entered", "simulated"})
_ENGINE_PACKAGES = ("numpy", "pandas", "scipy", "scikit-learn", "statsmodels")


def _collect_env_manifest() -> dict[str, str]:
    manifest = {"python": platform.python_version()}
    for pkg in _ENGINE_PACKAGES:
        try:
            manifest[pkg] = importlib.metadata.version(pkg)
        except importlib.metadata.PackageNotFoundError:
            manifest[pkg] = "not-installed-in-runtime"
    return manifest


def _resolve_features_and_target(
    project: ResearchProject,
    version: DatasetVersion,
    payload: TrainModelsRequest,
) -> tuple[str, list[dict[str, Any]], list[dict[str, Any]]]:
    schema = project.experiment_schema or {}
    ind_vars: list[dict[str, Any]] = list(schema.get("independent_variables") or [])
    dep_vars: list[dict[str, Any]] = list(schema.get("dependent_variables") or [])

    if not ind_vars:
        raise AppError(
            code="EXPERIMENT_SCHEMA_INCOMPLETE",
            message="Project experiment schema must declare at least one independent variable before modelling.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    dep_keys = [v["key"] for v in dep_vars]
    target_var = payload.target_variable or (dep_keys[0] if dep_keys else None)
    if not target_var:
        # Infer common yield column if schema omitted dependent variables
        sample_row = (version.rows_data or [{}])[0]
        for candidate in ("yield_pct", "observed_yield_pct", "yield", "conversion_pct"):
            if candidate in sample_row:
                target_var = candidate
                break
    if not target_var:
        raise AppError(
            code="TARGET_VARIABLE_REQUIRED",
            message="No dependent target variable found in experiment schema or request.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    if payload.feature_variables is not None:
        requested = [f.strip().lower() for f in payload.feature_variables if f.strip()]
        if target_var in requested:
            raise AppError(
                code="LEAKAGE_RISK_DETECTED",
                message=f"Target leakage rejected: target '{target_var}' cannot be listed as a feature variable.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )
        selected_ind = [v for v in ind_vars if v["key"] in requested]
        missing = set(requested) - {v["key"] for v in selected_ind}
        if missing:
            raise AppError(
                code="INVALID_FEATURE_SELECTION",
                message=f"Unknown feature variable(s): {sorted(missing)}.",
                status_code=status.HTTP_400_BAD_REQUEST,
            )
    else:
        selected_ind = [v for v in ind_vars if v["key"] != target_var]

    if not selected_ind:
        raise AppError(
            code="NO_FEATURES_SELECTED",
            message="At least one independent feature variable must be selected for model training.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    return target_var, selected_ind, dep_vars


def _extract_clean_rows(
    version: DatasetVersion,
    *,
    feature_vars: list[dict[str, Any]],
    target_var: str,
    max_rows: int,
) -> tuple[list[dict[str, Any]], str]:
    raw_rows = list(version.rows_data or [])
    if not raw_rows:
        raise AppError(
            code="EMPTY_DATASET_VERSION",
            message="Selected dataset version contains no rows for model training.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    if len(raw_rows) > max_rows:
        raise AppError(
            code="DATASET_TOO_LARGE_FOR_SYNC_TRAINING",
            message=f"Dataset version exceeds synchronous modelling limit of {max_rows} rows.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    provenances_seen: set[str] = set()
    clean_rows: list[dict[str, Any]] = []
    for row in raw_rows:
        prov = str(row.get("_provenance") or "user_entered")
        if prov in ("model_predicted", "ai_interpreted"):
            raise AppError(
                code="PROVENANCE_CONTAMINATION_REJECTED",
                message=(
                    f"Cannot train surrogate model on '{prov}' records; "
                    "observed or approved simulation provenance is required."
                ),
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )
        provenances_seen.add(prov)

        target_raw = row.get(target_var)
        if target_raw is None or isinstance(target_raw, bool):
            continue
        try:
            target_val = float(target_raw)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(target_val):
            continue

        parsed = dict(row)
        parsed[target_var] = target_val
        clean_rows.append(parsed)

    if len(provenances_seen) > 1:
        raise AppError(
            code="MIXED_PROVENANCE_REJECTED",
            message=(
                f"Cannot mix provenance categories {sorted(provenances_seen)} in a single model training batch."
            ),
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        )
    provenance_cat = next(iter(provenances_seen), "user_entered")
    if provenance_cat not in _MODELING_ALLOWED_PROVENANCE:
        raise AppError(
            code="UNSUPPORTED_PROVENANCE_FOR_MODELING",
            message=f"Provenance '{provenance_cat}' cannot be used as supervised ground truth.",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        )

    if len(clean_rows) < 4:
        raise AppError(
            code="INSUFFICIENT_LABELED_ROWS",
            message=f"At least 4 rows with valid numeric target '{target_var}' are required (found {len(clean_rows)}).",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    return clean_rows, provenance_cat


def _train_with_sklearn_stack(
    *,
    algorithm: str,
    rows: list[dict[str, Any]],
    train_indices: list[int],
    test_indices: list[int],
    feature_vars: list[dict[str, Any]],
    target_var: str,
    seed: int,
    n_estimators: int,
) -> dict[str, Any]:
    """Train DummyRegressor, RandomForestRegressor, or GaussianProcessRegressor using Pandas/Sklearn/Statsmodels."""
    import numpy as np
    import pandas as pd
    import statsmodels.api as sm
    from sklearn.compose import ColumnTransformer
    from sklearn.dummy import DummyRegressor
    from sklearn.ensemble import RandomForestRegressor
    from sklearn.gaussian_process import GaussianProcessRegressor
    from sklearn.gaussian_process.kernels import ConstantKernel, Matern, WhiteKernel
    from sklearn.impute import SimpleImputer
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import OneHotEncoder, StandardScaler

    df = pd.DataFrame(rows)
    num_cols = [v["key"] for v in feature_vars if v["variable_type"] == "numerical"]
    cat_cols = [v["key"] for v in feature_vars if v["variable_type"] == "categorical"]
    feature_cols = num_cols + cat_cols

    X_train = df.iloc[train_indices][feature_cols].copy()
    y_train = df.iloc[train_indices][target_var].astype(float).to_numpy()
    X_test = df.iloc[test_indices][feature_cols].copy()
    y_test = df.iloc[test_indices][target_var].astype(float).to_numpy()

    transformers: list[tuple[str, Any, list[str]]] = []
    if num_cols:
        transformers.append(
            (
                "num",
                Pipeline([("imputer", SimpleImputer(strategy="median")), ("scaler", StandardScaler())]),
                num_cols,
            )
        )
    if cat_cols:
        transformers.append(
            (
                "cat",
                Pipeline(
                    [
                        ("imputer", SimpleImputer(strategy="most_frequent")),
                        ("ohe", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
                    ]
                ),
                cat_cols,
            )
        )

    # Strictly fitted ONLY on X_train below inside Pipeline.fit(X_train, y_train)
    preprocessor = ColumnTransformer(transformers=transformers, remainder="drop")
    X_train_enc = preprocessor.fit_transform(X_train)
    X_test_enc = preprocessor.transform(X_test)

    hyperparams: dict[str, Any] = {"random_seed": seed}
    if algorithm == "dummy":
        estimator = DummyRegressor(strategy="mean")
        estimator.fit(X_train_enc, y_train)
        train_pred = estimator.predict(X_train_enc)
        test_pred = estimator.predict(X_test_enc)
        train_std = np.zeros_like(train_pred)
        test_std = np.full_like(test_pred, float(np.std(y_train, ddof=1)) if len(y_train) > 1 else 0.0)
        hyperparams.update({"strategy": "mean"})
    elif algorithm == "random_forest":
        estimator = RandomForestRegressor(
            n_estimators=n_estimators,
            max_depth=min(8, max(3, len(train_indices) // 2)),
            min_samples_leaf=1,
            random_state=seed,
        )
        estimator.fit(X_train_enc, y_train)
        train_pred = estimator.predict(X_train_enc)
        test_pred = estimator.predict(X_test_enc)
        tree_preds_train = np.array([tree.predict(X_train_enc) for tree in estimator.estimators_])
        tree_preds_test = np.array([tree.predict(X_test_enc) for tree in estimator.estimators_])
        train_std = np.std(tree_preds_train, axis=0)
        test_std = np.std(tree_preds_test, axis=0)
        hyperparams.update(
            {
                "n_estimators": n_estimators,
                "max_depth": estimator.max_depth,
                "uncertainty_method": "tree_ensemble_std",
            }
        )
    elif algorithm == "gaussian_process":
        kernel = ConstantKernel(1.0, (1e-2, 1e3)) * Matern(length_scale=1.0, nu=2.5) + WhiteKernel(
            noise_level=1e-2, noise_level_bounds=(1e-6, 1e1)
        )
        estimator = GaussianProcessRegressor(
            kernel=kernel,
            normalize_y=True,
            n_restarts_optimizer=3,
            random_state=seed,
        )
        estimator.fit(X_train_enc, y_train)
        train_pred, train_std = estimator.predict(X_train_enc, return_std=True)
        test_pred, test_std = estimator.predict(X_test_enc, return_std=True)
        hyperparams.update(
            {
                "kernel": str(estimator.kernel_),
                "log_marginal_likelihood": round(float(estimator.log_marginal_likelihood_value_), 4),
                "normalize_y": True,
            }
        )
    else:
        raise AppError(
            code="UNSUPPORTED_ALGORITHM",
            message=f"Unsupported model algorithm '{algorithm}'.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    # Statsmodels OLS diagnostic check on training split when DOF allows
    ols_summary: dict[str, Any] = {"available": False}
    n_tr, p_enc = X_train_enc.shape
    if n_tr > p_enc + 2:
        try:
            X_sm = sm.add_constant(X_train_enc, has_constant="add")
            ols_fit = sm.OLS(y_train, X_sm).fit()
            ols_summary = {
                "available": True,
                "r2_adj": round(float(ols_fit.rsquared_adj), 4),
                "f_pvalue": round(float(ols_fit.f_pvalue), 6) if math.isfinite(float(ols_fit.f_pvalue)) else None,
                "aic": round(float(ols_fit.aic), 3),
                "condition_number": round(float(ols_fit.condition_number), 2),
                "n_obs": int(ols_fit.nobs),
                "df_resid": int(ols_fit.df_resid),
            }
        except Exception:
            ols_summary = {"available": False, "reason": "singular_design_matrix"}

    return {
        "engine": "pandas+sklearn+statsmodels",
        "hyperparams": hyperparams,
        "y_train": [float(v) for v in y_train],
        "train_pred": [float(v) for v in train_pred],
        "train_std": [float(v) for v in train_std],
        "y_test": [float(v) for v in y_test],
        "test_pred": [float(v) for v in test_pred],
        "test_std": [float(v) for v in test_std],
        "encoded_dim": int(p_enc),
        "ols_diagnostics": ols_summary,
    }


def _train_pure_fallback(
    *,
    algorithm: str,
    rows: list[dict[str, Any]],
    train_indices: list[int],
    test_indices: list[int],
    feature_vars: list[dict[str, Any]],
    target_var: str,
    seed: int,
    n_estimators: int,
) -> dict[str, Any]:
    """Deterministic zero-dependency surrogate evaluator when sklearn is absent in minimal test shells."""
    train_rows = [rows[i] for i in train_indices]
    test_rows = [rows[i] for i in test_indices]
    y_train = [float(r[target_var]) for r in train_rows]
    y_test = [float(r[target_var]) for r in test_rows]
    mean_y = sum(y_train) / len(y_train)
    pop_std = math.sqrt(sum((y - mean_y) ** 2 for y in y_train) / max(len(y_train) - 1, 1))

    if algorithm == "dummy":
        train_pred = [mean_y] * len(train_rows)
        test_pred = [mean_y] * len(test_rows)
        train_std = [0.0] * len(train_rows)
        test_std = [pop_std] * len(test_rows)
        hyperparams: dict[str, Any] = {"strategy": "mean", "random_seed": seed}
    elif algorithm == "gaussian_process":
        train_pred, train_std = fit_predict_gp_rbf_pure(
            train_rows, y_train, train_rows, independent_variables=feature_vars
        )
        test_pred, test_std = fit_predict_gp_rbf_pure(
            train_rows, y_train, test_rows, independent_variables=feature_vars
        )
        hyperparams = {"kernel": "ConstantKernel * RBF(1.25) + WhiteKernel(1e-3)", "random_seed": seed}
    elif algorithm == "random_forest":
        rng = random.Random(seed)
        num_trees = min(max(n_estimators, 12), 40)
        tree_preds_train: list[list[float]] = []
        tree_preds_test: list[list[float]] = []
        for _ in range(num_trees):
            boot_idx = [rng.randrange(len(train_rows)) for _ in range(len(train_rows))]
            b_rows = [train_rows[i] for i in boot_idx]
            b_y = [y_train[i] for i in boot_idx]
            p_tr, _ = fit_predict_gp_rbf_pure(
                b_rows, b_y, train_rows, independent_variables=feature_vars, length_scale=1.6, noise=0.05
            )
            p_te, _ = fit_predict_gp_rbf_pure(
                b_rows, b_y, test_rows, independent_variables=feature_vars, length_scale=1.6, noise=0.05
            )
            tree_preds_train.append(p_tr)
            tree_preds_test.append(p_te)

        def _agg(mat: list[list[float]]) -> tuple[list[float], list[float]]:
            m_out: list[float] = []
            s_out: list[float] = []
            cols = len(mat[0])
            for c in range(cols):
                vals = [mat[r][c] for r in range(len(mat))]
                mu = sum(vals) / len(vals)
                sd = math.sqrt(sum((v - mu) ** 2 for v in vals) / max(len(vals), 1))
                m_out.append(mu)
                s_out.append(sd)
            return m_out, s_out

        train_pred, train_std = _agg(tree_preds_train)
        test_pred, test_std = _agg(tree_preds_test)
        hyperparams = {
            "n_estimators": n_estimators,
            "uncertainty_method": "bootstrap_ensemble_std",
            "random_seed": seed,
        }
    else:
        raise AppError(
            code="UNSUPPORTED_ALGORITHM",
            message=f"Unsupported algorithm '{algorithm}'.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    return {
        "engine": "stdlib-deterministic-surrogate",
        "hyperparams": hyperparams,
        "y_train": y_train,
        "train_pred": train_pred,
        "train_std": train_std,
        "y_test": y_test,
        "test_pred": test_pred,
        "test_std": test_std,
        "encoded_dim": len(feature_vars),
        "ols_diagnostics": {"available": False, "reason": "statsmodels_not_installed_in_shell"},
    }


def run_model_training_pipeline(
    *,
    algorithm: str,
    rows: list[dict[str, Any]],
    train_indices: list[int],
    test_indices: list[int],
    feature_vars: list[dict[str, Any]],
    target_var: str,
    seed: int,
    n_estimators: int,
) -> dict[str, Any]:
    """Dispatch training to full sklearn/statsmodels stack (or stdlib deterministic fallback if absent)."""
    try:
        import numpy  # noqa: F401
        import pandas  # noqa: F401
        import sklearn  # noqa: F401
        import statsmodels  # noqa: F401

        return _train_with_sklearn_stack(
            algorithm=algorithm,
            rows=rows,
            train_indices=train_indices,
            test_indices=test_indices,
            feature_vars=feature_vars,
            target_var=target_var,
            seed=seed,
            n_estimators=n_estimators,
        )
    except ModuleNotFoundError:
        return _train_pure_fallback(
            algorithm=algorithm,
            rows=rows,
            train_indices=train_indices,
            test_indices=test_indices,
            feature_vars=feature_vars,
            target_var=target_var,
            seed=seed,
            n_estimators=n_estimators,
        )


async def train_models_for_project(
    session: AsyncSession,
    *,
    project: ResearchProject,
    actor_id: UUID,
    payload: TrainModelsRequest,
) -> dict[str, Any]:
    """Validate provenance, enforce leakage-safe splitting, train requested models, and persist ModelVersion rows."""
    settings = get_settings()
    dv_res = await session.execute(
        select(DatasetVersion).where(DatasetVersion.id == payload.dataset_version_id)
    )
    version = dv_res.scalar_one_or_none()
    if version is None:
        raise AppError(
            code="DATASET_VERSION_NOT_FOUND",
            message="Dataset version not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    ds_res = await session.execute(select(Dataset).where(Dataset.id == version.dataset_id))
    dataset = ds_res.scalar_one_or_none()
    if dataset is None or dataset.project_id != project.id:
        raise AppError(
            code="DATASET_NOT_IN_PROJECT",
            message="Dataset version does not belong to this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    target_var, feature_vars, _dep_vars = _resolve_features_and_target(project, version, payload)
    clean_rows, provenance_cat = _extract_clean_rows(
        version,
        feature_vars=feature_vars,
        target_var=target_var,
        max_rows=settings.modeling_max_rows,
    )

    feature_keys = [v["key"] for v in feature_vars]
    try:
        split_plan = plan_leakage_safe_split(
            clean_rows,
            feature_keys,
            target_var,
            group_column=payload.group_column,
            test_size=payload.test_size,
            seed=payload.random_seed,
        )
        # Redundant explicit leakage assertion for runtime safety
        validate_split_leakage(
            train_rows=[clean_rows[i] for i in split_plan["train_indices"]],
            test_rows=[clean_rows[i] for i in split_plan["test_indices"]],
            train_indices=split_plan["train_indices"],
            test_indices=split_plan["test_indices"],
            feature_keys=feature_keys,
            target_key=target_var,
            group_column=payload.group_column,
        )
    except LeakageViolationError as exc:
        raise AppError(
            code="LEAKAGE_RISK_DETECTED",
            message=str(exc),
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        ) from exc
    except OptimizationMathError as exc:
        raise AppError(
            code="INVALID_MODELING_SPLIT",
            message=str(exc),
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc

    env_manifest = _collect_env_manifest()
    trained_models: list[ModelVersion] = []

    for algo in payload.algorithms:
        result = run_model_training_pipeline(
            algorithm=algo,
            rows=clean_rows,
            train_indices=split_plan["train_indices"],
            test_indices=split_plan["test_indices"],
            feature_vars=feature_vars,
            target_var=target_var,
            seed=payload.random_seed,
            n_estimators=payload.n_estimators,
        )
        test_metrics = compute_regression_metrics(
            result["y_test"], result["test_pred"], result["test_std"]
        )
        train_metrics = compute_regression_metrics(
            result["y_train"], result["train_pred"], result["train_std"]
        )

        # Residual & predicted-vs-actual diagnostics (never claim better fit than computed)
        eval_points = [
            {
                "row_index": split_plan["test_indices"][i],
                "actual": round(result["y_test"][i], 4),
                "predicted": round(result["test_pred"][i], 4),
                "predicted_std": round(result["test_std"][i], 4),
                "residual": round(result["y_test"][i] - result["test_pred"][i], 4),
            }
            for i in range(len(result["y_test"]))
        ]

        full_metrics = {
            **test_metrics,
            "train_mae": train_metrics["mae"],
            "train_rmse": train_metrics["rmse"],
            "train_r2": train_metrics["r2"],
            "generalization_gap_r2": round(train_metrics["r2"] - test_metrics["r2"], 4),
            "engine": result["engine"],
        }
        diagnostics_payload = {
            "predicted_vs_actual": eval_points,
            "ols_summary": result["ols_diagnostics"],
            "encoded_feature_count": result["encoded_dim"],
        }
        feature_schema_payload = {
            "target_variable": target_var,
            "independent_variables": feature_vars,
            "numerical_features": [v["key"] for v in feature_vars if v["variable_type"] == "numerical"],
            "categorical_features": [v["key"] for v in feature_vars if v["variable_type"] == "categorical"],
        }
        artifact_digest_src = json.dumps(
            {
                "dataset_version_id": str(version.id),
                "dataset_sha256": version.sha256,
                "algorithm": algo,
                "seed": payload.random_seed,
                "hyperparams": result["hyperparams"],
                "metrics": full_metrics,
            },
            sort_keys=True,
        )
        artifact_sha = hashlib.sha256(artifact_digest_src.encode("utf-8")).hexdigest()

        mv = ModelVersion(
            project_id=project.id,
            dataset_version_id=version.id,
            created_by=actor_id,
            algorithm=algo,
            random_seed=payload.random_seed,
            target_variable=target_var,
            provenance_category=provenance_cat,
            split_strategy=split_plan["split_strategy"],
            split_manifest={
                "train_indices": split_plan["train_indices"],
                "test_indices": split_plan["test_indices"],
                "n_groups_total": split_plan["n_groups_total"],
                "n_groups_train": split_plan["n_groups_train"],
                "n_groups_test": split_plan["n_groups_test"],
                "group_column": payload.group_column,
            },
            leakage_checks=split_plan["leakage_checks"],
            hyperparams=result["hyperparams"],
            feature_schema=feature_schema_payload,
            metrics=full_metrics,
            diagnostics=diagnostics_payload,
            artifact_sha256=artifact_sha,
            env_manifest=env_manifest,
            evidence_type=EvidenceType.PREDICTED,
        )
        session.add(mv)
        trained_models.append(mv)

    await session.flush()

    best_model = min(trained_models, key=lambda m: (float(m.metrics.get("rmse", 1e9)), -float(m.metrics.get("r2", -1e9))))
    return {
        "dataset_version_id": version.id,
        "target_variable": target_var,
        "provenance_category": provenance_cat,
        "split_strategy": split_plan["split_strategy"],
        "leakage_checks": split_plan["leakage_checks"],
        "models": trained_models,
        "best_model_id": best_model.id,
        "best_algorithm": best_model.algorithm,
    }
