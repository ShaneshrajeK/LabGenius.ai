"""Bayesian experimental optimization (Gaussian Process + Expected Improvement) & causal benchmarking."""

from __future__ import annotations

import math
import random
from decimal import Decimal
from typing import Any
from uuid import UUID

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.optimization_math import (
    OptimizationMathError,
    canonical_feature_fingerprint,
    expected_improvement,
    fit_predict_gp_rbf_pure,
    generate_constrained_candidates,
    run_sequential_benchmark_pure,
    validate_candidate_constraints,
)
from app.models.chemistry import (
    Dataset,
    DatasetVersion,
    ExperimentResult,
    ModelVersion,
    OptimizationRun,
    Recommendation,
)
from app.models.enums import EvidenceType
from app.models.research import ResearchProject
from app.schemas.modeling import (
    BenchmarkRunRequest,
    OptimizationRunCreateRequest,
    RecommendationReviewRequest,
    TrainModelsRequest,
)
from app.services.modeling.trainer import _extract_clean_rows, train_models_for_project


def _fit_predict_gp_for_candidates(
    train_rows: list[dict[str, Any]],
    y_train: list[float],
    eval_rows: list[dict[str, Any]],
    *,
    independent_variables: list[dict[str, Any]],
    seed: int = 42,
) -> tuple[list[float], list[float], str]:
    """Predict posterior mean & std using Scikit-learn GPR when installed, or exact pure GP-RBF fallback."""
    try:
        import pandas as pd
        from sklearn.compose import ColumnTransformer
        from sklearn.gaussian_process import GaussianProcessRegressor
        from sklearn.gaussian_process.kernels import ConstantKernel, Matern, WhiteKernel
        from sklearn.impute import SimpleImputer
        from sklearn.pipeline import Pipeline
        from sklearn.preprocessing import OneHotEncoder, StandardScaler

        num_cols = [v["key"] for v in independent_variables if v["variable_type"] == "numerical"]
        cat_cols = [v["key"] for v in independent_variables if v["variable_type"] == "categorical"]
        feature_cols = num_cols + cat_cols

        df_tr = pd.DataFrame(train_rows)[feature_cols].copy()
        df_ev = pd.DataFrame(eval_rows)[feature_cols].copy()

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

        pre = ColumnTransformer(transformers=transformers, remainder="drop")
        X_tr = pre.fit_transform(df_tr)
        X_ev = pre.transform(df_ev)

        kernel = ConstantKernel(1.0, (1e-2, 1e3)) * Matern(length_scale=1.0, nu=2.5) + WhiteKernel(
            noise_level=1e-2, noise_level_bounds=(1e-6, 1e1)
        )
        gpr = GaussianProcessRegressor(
            kernel=kernel,
            normalize_y=True,
            n_restarts_optimizer=2,
            random_state=seed,
        )
        gpr.fit(X_tr, y_train)
        means, stds = gpr.predict(X_ev, return_std=True)
        return [float(m) for m in means], [max(0.0, float(s)) for s in stds], "sklearn-gpr"
    except ModuleNotFoundError:
        means, stds = fit_predict_gp_rbf_pure(
            train_rows,
            y_train,
            eval_rows,
            independent_variables=independent_variables,
        )
        return means, stds, "stdlib-gp-rbf"


def run_heldout_dataset_benchmark(
    *,
    rows: list[dict[str, Any]],
    independent_variables: list[dict[str, Any]],
    target_var: str,
    budget_iters: int,
    seeds: list[int],
    xi: float,
    mode: str,
) -> dict[str, Any]:
    """Benchmark BO (GP+EI) vs Random Search sequentially over real held-out experimental records.

    Guarantees identical initial observations, identical evaluation budgets, repeated seeds,
    and zero future-observation leakage across iterations.
    """
    if len(rows) < 7:
        return {
            "status": "insufficient_rows_for_heldout_benchmark",
            "message": (
                f"At least 7 observed rows are required to partition a held-out sequential benchmark pool "
                f"(found {len(rows)})."
            ),
            "strictly_sequential_no_future_leakage": True,
        }

    feature_keys = [v["key"] for v in independent_variables]
    # Deduplicate by feature fingerprint so duplicate configs don't leak across initial/pool
    dedup_rows: list[dict[str, Any]] = []
    seen_fps: set[str] = set()
    for row in rows:
        fp = canonical_feature_fingerprint(row, feature_keys)
        if fp not in seen_fps:
            seen_fps.add(fp)
            dedup_rows.append(row)

    if len(dedup_rows) < 7:
        return {
            "status": "insufficient_unique_configs",
            "message": "At least 7 unique feature configurations are required for a leakage-free sequential benchmark.",
            "strictly_sequential_no_future_leakage": True,
        }

    init_count = max(4, min(len(dedup_rows) // 3, len(dedup_rows) - 4))
    pool_count = len(dedup_rows) - init_count
    effective_budget = min(budget_iters, pool_count)

    # Order initial split deterministically via first seed while varying trial seeds
    base_rng = random.Random(seeds[0])
    ordered = [dict(r) for r in dedup_rows]
    base_rng.shuffle(ordered)
    initial_rows = ordered[:init_count]
    pool_rows = ordered[init_count:]

    oracle_lookup: dict[str, float] = {
        canonical_feature_fingerprint(r, feature_keys): float(r[target_var]) for r in pool_rows
    }
    pool_candidates = [{k: r.get(k) for k in feature_keys} for r in pool_rows]

    def _oracle(params: dict[str, Any]) -> float:
        fp = canonical_feature_fingerprint(params, feature_keys)
        return oracle_lookup[fp]

    bench = run_sequential_benchmark_pure(
        initial_rows=initial_rows,
        candidate_pool=pool_candidates,
        independent_variables=independent_variables,
        target_key=target_var,
        oracle_fn=_oracle,
        budget_iters=effective_budget,
        seeds=seeds,
        xi=xi,
        mode=mode,
    )
    bench["status"] = "completed"
    bench["initial_observed_count"] = init_count
    bench["candidate_pool_size"] = pool_count
    return bench


async def create_optimization_campaign(
    session: AsyncSession,
    *,
    project: ResearchProject,
    actor_id: UUID,
    payload: OptimizationRunCreateRequest,
) -> OptimizationRun:
    """Create a constrained Bayesian optimization run and sequential recommendations."""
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

    schema = project.experiment_schema or {}
    ind_vars: list[dict[str, Any]] = list(schema.get("independent_variables") or [])
    dep_vars: list[dict[str, Any]] = list(schema.get("dependent_variables") or [])
    constraints: list[dict[str, Any]] = list(schema.get("constraints") or [])
    if not ind_vars:
        raise AppError(
            code="EXPERIMENT_SCHEMA_INCOMPLETE",
            message="Project experiment schema must define independent variables before optimization.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    target_var = payload.target_variable or (dep_vars[0]["key"] if dep_vars else "yield_pct")
    clean_rows, provenance_cat = _extract_clean_rows(
        version,
        feature_vars=ind_vars,
        target_var=target_var,
        max_rows=settings.modeling_max_rows,
    )

    # Resolve or train a Gaussian Process surrogate model tied to this project & dataset version
    model_version: ModelVersion | None = None
    if payload.model_version_id is not None:
        mv_res = await session.execute(
            select(ModelVersion).where(ModelVersion.id == payload.model_version_id)
        )
        model_version = mv_res.scalar_one_or_none()
        if model_version is None or model_version.project_id != project.id:
            raise AppError(
                code="MODEL_VERSION_NOT_FOUND",
                message="Surrogate model version not found in this project.",
                status_code=status.HTTP_404_NOT_FOUND,
            )
    else:
        mv_list = await session.execute(
            select(ModelVersion).where(ModelVersion.dataset_version_id == version.id)
        )
        existing_models = [
            m
            for m in mv_list.scalars().all()
            if m.project_id == project.id and m.algorithm == "gaussian_process"
        ]
        if existing_models:
            model_version = existing_models[0]
        else:
            batch = await train_models_for_project(
                session,
                project=project,
                actor_id=actor_id,
                payload=TrainModelsRequest(
                    dataset_version_id=version.id,
                    target_variable=target_var,
                    algorithms=["gaussian_process"],
                    random_seed=payload.seed,
                ),
            )
            model_version = batch["models"][0]

    invalid_combos = [item.model_dump() for item in payload.invalid_combinations]
    max_cands = min(payload.candidate_pool_size, settings.optimization_max_candidates)
    try:
        pool_info = generate_constrained_candidates(
            independent_variables=ind_vars,
            constraints=constraints,
            invalid_combinations=invalid_combos,
            observed_rows=clean_rows,
            max_candidates=max_cands,
            seed=payload.seed,
        )
    except OptimizationMathError as exc:
        raise AppError(
            code="EMPTY_CONSTRAINED_DESIGN_SPACE",
            message=str(exc),
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        ) from exc

    pool = list(pool_info["candidates"])
    y_obs = [float(r[target_var]) for r in clean_rows]
    f_best = max(y_obs) if payload.objective_mode == "maximize" else min(y_obs)

    # Sequential Kriging-believer batch generation using GP+EI (or Random Search if explicitly chosen)
    running_rows = [dict(r) for r in clean_rows]
    running_y = list(y_obs)
    remaining = list(pool)
    rng = random.Random(payload.seed)

    effective_iters = min(payload.budget_iters, len(remaining), settings.optimization_max_iterations)
    first_step_landscape: list[dict[str, Any]] = []
    surrogate_engine = "sklearn-gpr"
    generated_recs: list[Recommendation] = []

    for it in range(1, effective_iters + 1):
        eval_dicts = [item["params"] for item in remaining]
        means, stds, surrogate_engine = _fit_predict_gp_for_candidates(
            running_rows,
            running_y,
            eval_dicts,
            independent_variables=ind_vars,
            seed=payload.seed + it,
        )
        current_best = max(running_y) if payload.objective_mode == "maximize" else min(running_y)

        scored: list[tuple[int, float, float, float]] = []
        for idx, (mu, sd) in enumerate(zip(means, stds, strict=True)):
            ei_res = expected_improvement(
                mu,
                sd,
                current_best,
                xi=payload.xi,
                mode=payload.objective_mode,
            )
            scored.append((idx, mu, sd, ei_res["ei"]))

        if it == 1:
            top_scored = sorted(scored, key=lambda x: x[3], reverse=True)[:24]
            first_step_landscape = [
                {
                    "candidate_params": remaining[idx]["params"],
                    "predicted_mean": round(mu, 4),
                    "predicted_std": round(sd, 4),
                    "acquisition_score": round(ei_v, 6),
                }
                for idx, mu, sd, ei_v in top_scored
            ]

        if payload.acquisition_fn == "random_search":
            pick_pos = rng.randrange(len(remaining))
            chosen_idx, chosen_mu, chosen_sd, chosen_ei = scored[pick_pos]
            strategy_label = "random_search"
        else:
            chosen_idx, chosen_mu, chosen_sd, chosen_ei = max(scored, key=lambda x: x[3])
            strategy_label = "bayesian_ei"

        chosen_item = remaining.pop(chosen_idx)
        cand_params = chosen_item["params"]

        # Re-verify constraint compliance right before persisting Recommendation
        recheck = validate_candidate_constraints(
            cand_params,
            independent_variables=ind_vars,
            constraints=constraints,
            invalid_combinations=invalid_combos,
        )
        if not recheck["passed"]:
            raise AppError(
                code="CONSTRAINT_VALIDATION_FAILED",
                message=f"Generated candidate failed constraint re-verification: {recheck['reason_summary']}",
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        delta_vs_best = (
            chosen_mu - f_best if payload.objective_mode == "maximize" else f_best - chosen_mu
        )
        if strategy_label == "random_search":
            explanation = (
                f"Random Search baseline pick (iteration {it}): GP predicts {chosen_mu:.2f} ± {chosen_sd:.2f} "
                f"for {target_var} while passing all {len(recheck['checks'])} schema/exclusion checks."
            )
        else:
            driver = (
                "exploitation near high predicted yield"
                if delta_vs_best > chosen_sd * 0.5
                else "uncertainty-driven exploration in sparse region"
            )
            explanation = (
                f"Selected at iteration {it} via Expected Improvement (EI={chosen_ei:.4f}, ξ={payload.xi:.3f}) "
                f"combining {driver}: predicted {target_var} = {chosen_mu:.2f} ± {chosen_sd:.2f} "
                f"(current best observed = {f_best:.2f}). Validated against {len(recheck['checks'])} constraints."
            )

        rec = Recommendation(
            dataset_version_id=version.id,
            iteration=it,
            candidate_params=cand_params,
            predicted_mean=Decimal(f"{chosen_mu:.4f}"),
            predicted_std=Decimal(f"{chosen_sd:.4f}"),
            acquisition_score=Decimal(f"{chosen_ei:.6f}"),
            predicted_ci95={
                "low": round(chosen_mu - 1.96 * chosen_sd, 4),
                "high": round(chosen_mu + 1.96 * chosen_sd, 4),
            },
            explanation=explanation,
            constraint_validation_status="passed",
            constraint_checks=recheck["checks"],
            hazard_flags={
                "exclusion_rules_checked": len(invalid_combos)
                + sum(1 for c in constraints if c.get("constraint_type") == "exclusion")
            },
            evidence_type=EvidenceType.PREDICTED,
            source_strategy=strategy_label,
            approval_status="pending",
        )
        generated_recs.append(rec)

        # Sequential Kriging-believer step so iteration it+1 explores distinct regions
        running_rows.append({**cand_params, target_var: chosen_mu})
        running_y.append(chosen_mu)

    benchmark_payload: dict[str, Any] = {}
    if payload.run_benchmark:
        benchmark_payload = run_heldout_dataset_benchmark(
            rows=clean_rows,
            independent_variables=ind_vars,
            target_var=target_var,
            budget_iters=min(payload.budget_iters + 3, 12),
            seeds=payload.benchmark_seeds,
            xi=payload.xi,
            mode=payload.objective_mode,
        )

    run = OptimizationRun(
        project_id=project.id,
        dataset_version_id=version.id,
        model_version_id=model_version.id,
        created_by=actor_id,
        acquisition_fn=payload.acquisition_fn,
        target_variable=target_var,
        objective_mode=payload.objective_mode,
        xi=Decimal(f"{payload.xi:.4f}"),
        provenance_category=provenance_cat,
        design_space={
            "independent_variables": ind_vars,
            "constraints": constraints,
            "invalid_combinations": invalid_combos,
            "valid_candidate_pool_size": len(pool),
            "rejected_infeasible_samples": pool_info["rejected_count"],
            "sampling_attempts": pool_info["attempts"],
            "f_best_observed": round(f_best, 4),
            "surrogate_engine": surrogate_engine,
            "candidate_landscape": first_step_landscape,
        },
        budget_iters=effective_iters,
        seed=payload.seed,
        status="completed",
        benchmark_results=benchmark_payload,
        notes=payload.notes,
        recommendations=generated_recs,
    )
    session.add(run)
    for rec in generated_recs:
        rec.optimization_run_id = run.id
        session.add(rec)
    await session.flush()
    return run


async def execute_run_benchmark(
    session: AsyncSession,
    *,
    project: ResearchProject,
    run: OptimizationRun,
    payload: BenchmarkRunRequest,
) -> OptimizationRun:
    """Re-run multi-seed BO vs Random Search benchmark for an existing optimization run."""
    dv_res = await session.execute(
        select(DatasetVersion).where(DatasetVersion.id == run.dataset_version_id)
    )
    version = dv_res.scalar_one_or_none()
    if version is None:
        raise AppError(
            code="DATASET_VERSION_NOT_FOUND",
            message="Associated dataset version not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    settings = get_settings()
    ind_vars = list((run.design_space or {}).get("independent_variables") or [])
    if not ind_vars:
        ind_vars = list((project.experiment_schema or {}).get("independent_variables") or [])
    target_var = run.target_variable or "yield_pct"

    clean_rows, _prov = _extract_clean_rows(
        version,
        feature_vars=ind_vars,
        target_var=target_var,
        max_rows=settings.modeling_max_rows,
    )
    run.benchmark_results = run_heldout_dataset_benchmark(
        rows=clean_rows,
        independent_variables=ind_vars,
        target_var=target_var,
        budget_iters=payload.budget_iters,
        seeds=payload.seeds,
        xi=payload.xi,
        mode=run.objective_mode,
    )
    await session.flush()
    return run


async def review_recommendation(
    session: AsyncSession,
    *,
    project_id: UUID,
    recommendation_id: UUID,
    reviewer_id: UUID,
    payload: RecommendationReviewRequest,
) -> Recommendation:
    """Update researcher approval status or attach an observed experimental result without mutating predicted_mean."""
    rec_res = await session.execute(
        select(Recommendation).where(Recommendation.id == recommendation_id)
    )
    rec = rec_res.scalar_one_or_none()
    if rec is None:
        raise AppError(
            code="RECOMMENDATION_NOT_FOUND",
            message="Recommendation not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    run_res = await session.execute(
        select(OptimizationRun).where(OptimizationRun.id == rec.optimization_run_id)
    )
    run = run_res.scalar_one_or_none()
    if run is None or run.project_id != project_id:
        raise AppError(
            code="RECOMMENDATION_NOT_FOUND",
            message="Recommendation not found in this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    if payload.observed_experiment_result_id is not None:
        er_res = await session.execute(
            select(ExperimentResult).where(
                ExperimentResult.id == payload.observed_experiment_result_id
            )
        )
        er = er_res.scalar_one_or_none()
        if er is None:
            raise AppError(
                code="EXPERIMENT_RESULT_NOT_FOUND",
                message="Observed experiment result record not found.",
                status_code=status.HTTP_404_NOT_FOUND,
            )
        rec.observed_experiment_result_id = er.id
        if er.observed_yield_pct is not None and payload.actual_observed_value is None:
            rec.actual_observed_value = Decimal(str(er.observed_yield_pct))

    if payload.actual_observed_value is not None:
        if not math.isfinite(payload.actual_observed_value):
            raise AppError(
                code="INVALID_OBSERVED_VALUE",
                message="Observed value must be finite.",
                status_code=status.HTTP_400_BAD_REQUEST,
            )
        rec.actual_observed_value = Decimal(f"{payload.actual_observed_value:.4f}")

    # Preserve evidence_type=PREDICTED & predicted_mean strictly unchanged
    rec.approval_status = payload.approval_status
    rec.reviewed_by = reviewer_id
    await session.flush()
    return rec
