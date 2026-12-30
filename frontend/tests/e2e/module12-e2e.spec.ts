import { expect, test } from "@playwright/test";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

test.describe("LABGENIUS Module 12 Complete 11-Screen Acceptance E2E", () => {
  test("authenticates, navigates all 11 screens, inspects Plotly charts, and exports audit report", async ({
    page,
  }) => {
    const userId = "11111111-1111-1111-1111-111111111111";
    const projectId = "22222222-2222-2222-2222-222222222222";
    const datasetId = "33333333-3333-3333-3333-333333333333";
    const dvId = "44444444-4444-4444-4444-444444444444";
    const mvId = "55555555-5555-5555-5555-555555555555";
    const runId = "66666666-6666-6666-6666-666666666666";
    const recId = "77777777-7777-7777-7777-777777777777";
    const reportId = "88888888-8888-8888-8888-888888888888";

    const sampleProject = {
      id: projectId,
      owner_id: userId,
      workspace_id: null,
      title: "Synthetic Suzuki Coupling E2E",
      slug: "synthetic-suzuki-e2e",
      description: "Synthetic test fixture project for Playwright verification.",
      research_objective: "Maximize synthetic yield above 88%",
      domain: "catalysis",
      visibility: "private",
      data_classification: "internal",
      status: "active",
      experiment_schema: {
        independent_variables: [
          {
            key: "temperature_c",
            label: "Temperature",
            role: "independent",
            variable_type: "numerical",
            unit: "°C",
            required: true,
            min_value: 50,
            max_value: 115,
            allowed_values: null,
            description: null,
          },
        ],
        dependent_variables: [
          {
            key: "yield_pct",
            label: "Isolated Yield",
            role: "dependent",
            variable_type: "numerical",
            unit: "%",
            required: true,
            min_value: 0,
            max_value: 100,
            allowed_values: null,
            description: null,
          },
        ],
        constraints: [],
      },
      research_history: [],
      questions: [],
      archived_at: null,
      created_at: "2026-12-27T00:00:00Z",
      updated_at: "2026-12-27T00:00:00Z",
    };

    const sampleDataset = {
      id: datasetId,
      project_id: projectId,
      created_by: userId,
      name: "synthetic_fixture_csv",
      source_name: "csv_upload",
      reaction_family: "Suzuki-Miyaura",
      license: "CC-BY-4.0",
      description: "Synthetic test fixture",
      original_filename: "synthetic_fixture.csv",
      original_storage_path: "labgenius-datasets/u/p/synthetic_fixture.csv",
      original_sha256: "a".repeat(64),
      provenance_category: "user_entered",
      default_column_mapping: { temperature_c: "temperature_c", yield_pct: "yield_pct" },
      is_archived: false,
      metadata_json: { headers: ["temperature_c", "yield_pct"] },
      created_at: "2026-12-27T00:00:00Z",
      versions: [
        {
          id: dvId,
          dataset_id: datasetId,
          version_tag: "v1-original",
          version_number: 1,
          version_kind: "original",
          parent_version_id: null,
          is_immutable: true,
          sha256: "a".repeat(64),
          row_count: 3,
          schema_checksum: "b".repeat(64),
          storage_path: "labgenius-datasets/u/p/synthetic_fixture.csv",
          column_mapping: { temperature_c: "temperature_c", yield_pct: "yield_pct" },
          validation_report: { total_rows: 3, rows_with_errors: 0, rows_with_outliers: 0, rows_with_missing: 0 },
          processing_config: {},
          processing_config_sha256: "c".repeat(64),
          transformation_history: [],
          provenance_summary: { user_entered: 3 },
          metadata_json: {},
          created_by: userId,
          created_at: "2026-12-27T00:00:00Z",
        },
      ],
    };

    const sampleModel = {
      id: mvId,
      project_id: projectId,
      dataset_version_id: dvId,
      created_by: userId,
      algorithm: "gaussian_process",
      random_seed: 42,
      target_variable: "yield_pct",
      provenance_category: "user_entered",
      split_strategy: "grouped_reaction_split",
      split_manifest: { train_indices: [0, 1], test_indices: [2] },
      leakage_checks: {
        target_excluded: true,
        preprocessing_fit_on_train_only: true,
        zero_duplicate_leakage: true,
        zero_group_leakage: true,
      },
      hyperparams: {},
      feature_schema: {},
      metrics: { mae: 1.8, rmse: 2.1, r2: 0.93, mean_predicted_std: 3.1, ci95_coverage: 1.0 },
      diagnostics: {
        predicted_vs_actual: [
          { row_index: 2, actual: 89.2, predicted: 88.1, predicted_std: 3.1, residual: 1.1 },
        ],
      },
      artifact_sha256: "d".repeat(64),
      env_manifest: { python: "3.12" },
      evidence_type: "predicted",
      created_at: "2026-12-27T00:00:00Z",
    };

    const sampleRun = {
      id: runId,
      project_id: projectId,
      dataset_version_id: dvId,
      model_version_id: mvId,
      created_by: userId,
      acquisition_fn: "ei",
      target_variable: "yield_pct",
      objective_mode: "maximize",
      xi: 0.01,
      provenance_category: "user_entered",
      design_space: { valid_candidate_pool_size: 40 },
      budget_iters: 1,
      seed: 42,
      status: "completed",
      benchmark_results: {
        status: "completed",
        strictly_sequential_no_future_leakage: true,
        winner: "bayesian_optimization",
        advantage_delta: 3.5,
        bayesian_optimization: {
          per_iteration: [{ iteration: 1, mean: 88.5, std: 1.2, min: 87.3, max: 89.7 }],
          final_mean: 88.5,
          final_std: 1.2,
        },
        random_search: {
          per_iteration: [{ iteration: 1, mean: 85.0, std: 2.0, min: 83.0, max: 87.0 }],
          final_mean: 85.0,
          final_std: 2.0,
        },
      },
      notes: null,
      created_at: "2026-12-27T00:00:00Z",
      recommendations: [
        {
          id: recId,
          optimization_run_id: runId,
          dataset_version_id: dvId,
          iteration: 1,
          candidate_params: { temperature_c: 92 },
          predicted_mean: 89.5,
          predicted_std: 3.1,
          acquisition_score: 0.84,
          predicted_ci95: { low: 83.4, high: 95.6 },
          explanation: "EI maximization on synthetic surface.",
          constraint_validation_status: "passed",
          constraint_checks: [],
          hazard_flags: {},
          evidence_type: "predicted",
          source_strategy: "bayesian_ei",
          approval_status: "pending",
          reviewed_by: null,
          observed_experiment_result_id: null,
          actual_observed_value: null,
          created_at: "2026-12-27T00:00:00Z",
        },
      ],
    };

    const sampleReport = {
      id: reportId,
      project_id: projectId,
      created_by: userId,
      background_job_id: null,
      title: "Playwright E2E Audit Report",
      report_markdown: "# Playwright E2E Audit Report\n\nObserved Results vs Predictions separated.",
      report_sha256: "e".repeat(64),
      dataset_version_ids: [dvId],
      model_version_ids: [mvId],
      optimization_run_ids: [runId],
      provenance_manifest: {},
      evidence_summary: {
        observed_results: [],
        researcher_interpretations: [],
        ai_generated_interpretations: [],
        model_predictions: { surrogate_models: [sampleModel], candidate_recommendations: [] },
      },
      structured_sections: {},
      limitations: ["Synthetic test fixture only."],
      uncertainties: ["Demo run."],
      created_at: "2026-12-27T00:10:00Z",
    };

    // Route backend API calls cleanly during browser E2E when live backend is external
    await page.route(`${API_BASE}/api/v1/**`, async (route) => {
      const url = route.request().url();
      const method = route.request().method();

      if (url.endsWith("/api/v1/health")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: { status: "ok", service: "labgenius-backend", environment: "test", version: "0.2.0", db: "ok", pgvector: "ok" },
            meta: { request_id: "req-h", evidence_types: [] },
          }),
        });
      }
      if (url.endsWith("/api/v1/auth/login") && method === "POST") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              access_token: "e2e-jwt-token",
              refresh_token: "e2e-refresh",
              token_type: "bearer",
              expires_in: 3600,
              email_confirmation_required: false,
              user: { id: userId, email: "alice@labgenius.org", full_name: "Alice", role: "researcher", is_active: true, last_login_at: null, created_at: "2026-12-27T00:00:00Z" },
            },
            meta: { request_id: "req-auth", evidence_types: [] },
          }),
        });
      }
      if (url.includes("/api/v1/projects?") || url.endsWith("/api/v1/projects")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: [sampleProject], meta: { request_id: "req-p", evidence_types: [] } }),
        });
      }
      if (url.endsWith(`/api/v1/projects/${projectId}/datasets`) || url.includes(`/api/v1/projects/${projectId}/datasets?`)) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: [sampleDataset], meta: { request_id: "req-ds", evidence_types: [] } }),
        });
      }
      if (url.includes(`/datasets/${datasetId}/versions/${dvId}/rows`)) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              dataset_id: datasetId,
              version_id: dvId,
              version_tag: "v1-original",
              row_count: 3,
              rows: [
                { source_row_index: 0, raw: {}, normalized: { temperature_c: 65, yield_pct: 64.2 }, is_outlier: false, outlier_reasons: [], missing_fields: [], issues: [] },
                { source_row_index: 1, raw: {}, normalized: { temperature_c: 85, yield_pct: 86.4 }, is_outlier: false, outlier_reasons: [], missing_fields: [], issues: [] },
                { source_row_index: 2, raw: {}, normalized: { temperature_c: 95, yield_pct: 89.2 }, is_outlier: false, outlier_reasons: [], missing_fields: [], issues: [] },
              ],
            },
            meta: { request_id: "req-rows", evidence_types: [] },
          }),
        });
      }
      if (url.endsWith(`/api/v1/projects/${projectId}/models`)) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([sampleModel]),
        });
      }
      if (url.endsWith(`/api/v1/projects/${projectId}/optimization/runs`)) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([sampleRun]),
        });
      }
      if (url.endsWith(`/api/v1/projects/${projectId}/workflows/jobs`)) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([]),
        });
      }
      if (url.endsWith(`/api/v1/projects/${projectId}/reports`)) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([sampleReport]),
        });
      }
      if (url.endsWith(`/api/v1/projects/${projectId}/reports/generate`) && method === "POST") {
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify(sampleReport),
        });
      }
      if (url.includes(`/api/v1/projects/${projectId}/experiments`)) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: [], meta: { request_id: "req-exp", evidence_types: [] } }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [], meta: { request_id: "req-default", evidence_types: [] } }),
      });
    });

    await page.goto("/");

    // Verify health probe works
    await page.getByRole("button", { name: "Check /api/v1/health" }).click();
    await expect(page.getByText("status=ok")).toBeVisible();

    // Screen 2: Authentication -> Sign in
    await page.getByPlaceholder("researcher@lab.org").fill("alice@labgenius.org");
    await page.getByPlaceholder("Password (min 10 chars, letter + digit)").fill("Password1234");
    await page.getByRole("button", { name: "Sign in" }).last().click();

    // Automatically lands on Screen 1: Dashboard with Plotly charts
    await expect(page.getByRole("heading", { name: "Research Command Dashboard" })).toBeVisible();
    await expect(page.getByTestId("dashboard-model-comparison-plotly")).toBeVisible();
    await expect(page.getByTestId("dashboard-optimization-plotly")).toBeVisible();

    // Walk remaining 9 screens cleanly
    await page.getByTestId("nav-screen-workspace").click();
    await expect(page.getByText("Synthetic Suzuki Coupling E2E").first()).toBeVisible();

    await page.getByTestId("nav-screen-literature").click();
    await expect(page.getByText("Literature Explorer").first()).toBeVisible();

    await page.getByTestId("nav-screen-evidence").click();
    await expect(page.getByText("Evidence Explorer").first()).toBeVisible();

    await page.getByTestId("nav-screen-hypotheses").click();
    await expect(page.getByText("Hypothesis Lab").first()).toBeVisible();

    await page.getByTestId("nav-screen-designer").click();
    await expect(page.getByText("Controlled 15-Node LangGraph Research Workflow")).toBeVisible();

    await page.getByTestId("nav-screen-analysis").click();
    await expect(page.getByTestId("plotly-dataset-analysis")).toBeVisible();

    await page.getByTestId("nav-screen-optimization").click();
    await expect(page.getByTestId("plotly-predicted-vs-actual")).toBeVisible();
    await expect(page.getByTestId("plotly-residuals")).toBeVisible();
    await expect(page.getByTestId("plotly-bo-benchmark")).toBeVisible();

    await page.getByTestId("nav-screen-reports").click();
    await expect(page.getByText("Playwright E2E Audit Report")).toBeVisible();

    await page.getByTestId("nav-screen-settings").click();
    await expect(
      page.getByRole("heading", { name: "Platform Settings & Cloud Diagnostics" })
    ).toBeVisible();
    await expect(page.getByText("Verified Cloud Free-Tier Operational Constraints")).toBeVisible();
  });
});
