import { describe, expect, it, vi } from "vitest";
import {
  buildResearchReportExportPath,
  fetchBackendHealth,
  generateProjectResearchReport,
  loginUser,
  trainProjectModels,
} from "@/lib/api-client";

describe("Module 12 Full Integration API Client Flow", () => {
  it("verifies health, auth, surrogate training, and report export URL construction", async () => {
    const projectId = "22222222-2222-2222-2222-222222222222";
    const reportId = "88888888-8888-8888-8888-888888888888";

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              status: "ok",
              service: "labgenius-backend",
              environment: "production",
              version: "0.2.0",
              db: "ok",
              pgvector: "ok",
            },
            meta: { request_id: "req-m12-h", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              access_token: "jwt-m12",
              refresh_token: "ref-m12",
              token_type: "bearer",
              expires_in: 3600,
              email_confirmation_required: false,
              user: {
                id: "11111111-1111-1111-1111-111111111111",
                email: "ops@labgenius.org",
                full_name: "Ops Researcher",
                role: "researcher",
                is_active: true,
                last_login_at: null,
                created_at: "2026-12-27T00:00:00Z",
              },
            },
            meta: { request_id: "req-m12-l", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            dataset_version_id: "44444444-4444-4444-4444-444444444444",
            target_variable: "yield_pct",
            provenance_category: "user_entered",
            split_strategy: "grouped_reaction_split",
            leakage_checks: { target_excluded: true },
            models: [],
            best_model_id: "55555555-5555-5555-5555-555555555555",
            best_algorithm: "gaussian_process",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: reportId,
            project_id: projectId,
            created_by: "11111111-1111-1111-1111-111111111111",
            background_job_id: null,
            title: "Module 12 Report",
            report_markdown: "# Module 12 Report",
            report_sha256: "f".repeat(64),
            dataset_version_ids: ["44444444-4444-4444-4444-444444444444"],
            model_version_ids: ["55555555-5555-5555-5555-555555555555"],
            optimization_run_ids: [],
            provenance_manifest: {},
            evidence_summary: {},
            structured_sections: {},
            limitations: [],
            uncertainties: [],
            created_at: "2026-12-27T00:00:00Z",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      );

    const health = await fetchBackendHealth({
      baseUrl: "https://api.labgenius.example",
      fetchImpl: mockFetch,
    });
    expect(health.data.pgvector).toBe("ok");

    const auth = await loginUser(
      { email: "ops@labgenius.org", password: "Password1234" },
      { baseUrl: "https://api.labgenius.example", fetchImpl: mockFetch }
    );
    expect(auth.data.access_token).toBe("jwt-m12");

    const trained = await trainProjectModels(
      projectId,
      { dataset_version_id: "44444444-4444-4444-4444-444444444444" },
      { baseUrl: "https://api.labgenius.example", accessToken: "jwt-m12", fetchImpl: mockFetch }
    );
    expect(trained.data.best_algorithm).toBe("gaussian_process");

    const report = await generateProjectResearchReport(
      projectId,
      { title: "Module 12 Report" },
      { baseUrl: "https://api.labgenius.example", accessToken: "jwt-m12", fetchImpl: mockFetch }
    );
    expect(report.data.report_sha256).toHaveLength(64);
    expect(
      buildResearchReportExportPath("https://api.labgenius.example/", projectId, reportId, "json")
    ).toBe(
      `https://api.labgenius.example/api/v1/projects/${projectId}/reports/${reportId}/export?format=json`
    );
  });
});
