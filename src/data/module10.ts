export const MODULE_10_ENDPOINTS = [
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/models/train",
    authz: "Project owner",
    detail:
      "Trains DummyRegressor, RandomForestRegressor, and GaussianProcessRegressor with leakage-free grouped splits and Statsmodels OLS checks.",
  },
  {
    method: "GET",
    path: "/api/v1/projects/{project_id}/models",
    authz: "Project owner / public read",
    detail:
      "Lists versioned surrogate models with MAE, RMSE, R², predicted uncertainty, leakage audits, and SHA-256 artifact digests.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/optimization/runs",
    authz: "Project owner",
    detail:
      "Runs constrained Gaussian Process + Expected Improvement optimization and returns ranked novel experimental recommendations.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/optimization/runs/{run_id}/benchmark",
    authz: "Project owner",
    detail:
      "Compares Bayesian Optimization vs Random Search sequentially over repeated fixed seeds with zero future-observation leakage.",
  },
  {
    method: "PATCH",
    path: "/api/v1/projects/{project_id}/optimization/recommendations/{recommendation_id}/review",
    authz: "Project owner",
    detail:
      "Approves/rejects recommendations or records observed wet-lab yields without overwriting predicted yields.",
  },
] as const;

export const MODULE_10_FILES = [
  {
    path: "backend/alembic/versions/0009_module_10_modeling_optimization.py",
    layer: "Database Migration",
    role: "Extends model_versions, optimization_runs, and recommendations with leakage checks, constraint checks, and observed feedback columns.",
  },
  {
    path: "backend/app/core/optimization_math.py",
    layer: "Mathematical Core",
    role: "Exact Expected Improvement, zero-variance guard, numerical/categorical/exclusion/linear constraint validator, and grouped leakage checks.",
  },
  {
    path: "backend/app/services/modeling/trainer.py",
    layer: "Predictive Modelling",
    role: "Pandas/Scikit-learn/Statsmodels pipeline fitting DummyRegressor, RandomForestRegressor, GaussianProcessRegressor, and OLS diagnostics.",
  },
  {
    path: "backend/app/services/optimization/bayesian.py",
    layer: "Bayesian Optimization",
    role: "GP+EI candidate ranking, constraint validation, Kriging-believer sequential picking, and multi-seed BO vs Random Search benchmark.",
  },
  {
    path: "backend/app/api/v1/modeling.py",
    layer: "FastAPI Router",
    role: "Versioned endpoints for model training, diagnostics, optimization campaigns, sequential benchmarks, and recommendation review.",
  },
  {
    path: "frontend/src/components/optimization/OptimizationWorkbench.tsx",
    layer: "Next.js Dashboard",
    role: "Model comparison, Predicted-vs-Actual & Residual plots, multi-seed BO vs Random Search curves, and recommendation comparison table.",
  },
] as const;
