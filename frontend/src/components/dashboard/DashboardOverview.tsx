"use client";

import { useEffect, useState } from "react";
import { Activity, ArrowRight, RefreshCw } from "lucide-react";
import type { PlotlyTrace } from "plotly.js-dist-min";
import { PlotlyChart } from "@/components/charts/PlotlyChart";
import {
  ApiClientError,
  listOptimizationRuns,
  listProjectDatasets,
  listProjectModels,
  listProjectResearchReports,
  listWorkflowJobs,
  type DatasetRecord,
  type ModelVersionRecord,
  type OptimizationRunRecord,
  type ResearchProjectData,
  type ResearchReportRecord,
  type WorkflowJobRecord,
} from "@/lib/api-client";

export type WorkspaceScreenId =
  | "dashboard"
  | "auth"
  | "workspace"
  | "literature"
  | "evidence"
  | "hypotheses"
  | "designer"
  | "analysis"
  | "optimization"
  | "reports"
  | "settings";

interface DashboardOverviewProps {
  apiBaseUrl: string;
  accessToken: string | null;
  projects: ResearchProjectData[];
  selectedProject: ResearchProjectData | null;
  onSelectProject: (projectId: string) => void;
  onNavigate: (screen: WorkspaceScreenId) => void;
}

export function DashboardOverview({
  apiBaseUrl,
  accessToken,
  projects,
  selectedProject,
  onSelectProject,
  onNavigate,
}: DashboardOverviewProps) {
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [models, setModels] = useState<ModelVersionRecord[]>([]);
  const [runs, setRuns] = useState<OptimizationRunRecord[]>([]);
  const [jobs, setJobs] = useState<WorkflowJobRecord[]>([]);
  const [reports, setReports] = useState<ResearchReportRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function loadProjectTelemetry() {
    if (!accessToken || !selectedProject) {
      setDatasets([]);
      setModels([]);
      setRuns([]);
      setJobs([]);
      setReports([]);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const [dsRes, modRes, runRes, jobRes, repRes] = await Promise.all([
        listProjectDatasets(selectedProject.id, { baseUrl: apiBaseUrl, accessToken }),
        listProjectModels(selectedProject.id, { baseUrl: apiBaseUrl, accessToken }),
        listOptimizationRuns(selectedProject.id, { baseUrl: apiBaseUrl, accessToken }),
        listWorkflowJobs(selectedProject.id, { baseUrl: apiBaseUrl, accessToken }),
        listProjectResearchReports(selectedProject.id, { baseUrl: apiBaseUrl, accessToken }),
      ]);
      setDatasets(dsRes.data);
      setModels(modRes.data);
      setRuns(runRes.data);
      setJobs(jobRes.data);
      setReports(repRes.data);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : "Unable to load project dashboard metrics."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadProjectTelemetry();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, selectedProject?.id]);

  const activeProjects = projects.filter((p) => p.status === "active").length;
  const pendingApprovals = jobs.reduce((acc, j) => acc + j.pending_approvals.length, 0);
  const latestRun = runs[0] ?? null;

  const modelTraces: PlotlyTrace[] =
    models.length > 0
      ? [
          {
            type: "bar",
            name: "Test RMSE (lower is better)",
            x: models.map((m) => m.algorithm),
            y: models.map((m) => Number((m.metrics.rmse ?? 0).toFixed(3))),
            marker: { color: "#0F172A" },
          },
          {
            type: "bar",
            name: "Test MAE",
            x: models.map((m) => m.algorithm),
            y: models.map((m) => Number((m.metrics.mae ?? 0).toFixed(3))),
            marker: { color: "#2563EB" },
          },
        ]
      : [];

  const optTraces: PlotlyTrace[] =
    latestRun && latestRun.recommendations.length > 0
      ? [
          {
            type: "scatter",
            mode: "lines+markers",
            name: "Predicted Mean (±1σ)",
            x: latestRun.recommendations.map((r) => `Iter #${r.iteration}`),
            y: latestRun.recommendations.map((r) => r.predicted_mean ?? 0),
            error_y: {
              type: "data",
              array: latestRun.recommendations.map((r) => r.predicted_std ?? 0),
              visible: true,
              color: "#93C5FD",
            },
            line: { color: "#2563EB", width: 2 },
            marker: { color: "#2563EB", size: 7 },
          },
          ...(latestRun.recommendations.some((r) => r.actual_observed_value !== null)
            ? [
                {
                  type: "scatter",
                  mode: "markers",
                  name: "Actual Wet-Lab Observed",
                  x: latestRun.recommendations
                    .filter((r) => r.actual_observed_value !== null)
                    .map((r) => `Iter #${r.iteration}`),
                  y: latestRun.recommendations
                    .filter((r) => r.actual_observed_value !== null)
                    .map((r) => r.actual_observed_value ?? 0),
                  marker: { color: "#059669", size: 10, symbol: "diamond" },
                } satisfies PlotlyTrace,
              ]
            : []),
        ]
      : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Research Command Dashboard</h2>
          <p className="text-xs text-slate-600">
            End-to-end overview across evidence retrieval, dataset versioning, predictive modeling,
            Bayesian optimization, and LangGraph execution state.
          </p>
        </div>
        {accessToken && selectedProject && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadProjectTelemetry()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            {loading ? "Refreshing..." : "Refresh Metrics"}
          </button>
        )}
      </div>

      {!accessToken ? (
        <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Activity className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
            Sign in required to load project telemetry
          </div>
          <p className="text-xs text-slate-600 max-w-2xl">
            Authenticate via Supabase Auth on the Authentication screen to access your owned research
            projects, provenance-tracked datasets, surrogate models, and optimization runs.
          </p>
          <button
            type="button"
            onClick={() => onNavigate("auth")}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            Go to Authentication
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <>
          {errorMsg && (
            <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 font-mono text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          {projects.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-3 text-xs">
              <p className="text-slate-700 font-medium">No research projects created yet.</p>
              <button
                type="button"
                onClick={() => onNavigate("workspace")}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-3.5 py-1.5 font-medium text-white hover:bg-blue-700"
              >
                Create First Project in Workspace
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-600">Active Project Focus:</span>
                  <select
                    aria-label="Select active research project"
                    value={selectedProject?.id ?? ""}
                    onChange={(e) => onSelectProject(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-900"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} ({p.domain} · {p.status})
                      </option>
                    ))}
                  </select>
                </div>
                <span className="font-mono text-slate-500">
                  {activeProjects} active / {projects.length} total project(s)
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                {[
                  { label: "Datasets", value: datasets.length, target: "analysis" as const },
                  { label: "Trained Models", value: models.length, target: "optimization" as const },
                  { label: "BO Campaigns", value: runs.length, target: "optimization" as const },
                  { label: "Pending Approvals", value: pendingApprovals, target: "designer" as const },
                  { label: "Research Reports", value: reports.length, target: "reports" as const },
                ].map((kpi) => (
                  <button
                    key={kpi.label}
                    type="button"
                    onClick={() => onNavigate(kpi.target)}
                    className="rounded-lg border border-slate-200 bg-white p-4 text-left hover:border-slate-300 transition-colors"
                  >
                    <div className="text-xs text-slate-500">{kpi.label}</div>
                    <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                      {loading ? "..." : kpi.value}
                    </div>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <PlotlyChart
                    testId="dashboard-model-comparison-plotly"
                    title="Surrogate Model Error Comparison (Test Split)"
                    data={modelTraces}
                    height={250}
                    emptyMessage="Train surrogate models on a dataset version to compare Dummy, Random Forest, and Gaussian Process test RMSE/MAE."
                    layout={{
                      barmode: "group",
                      xaxis: { title: { text: "Algorithm" } },
                      yaxis: { title: { text: "Error Metric" }, gridcolor: "#F1F5F9" },
                    }}
                  />
                </div>

                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <PlotlyChart
                    testId="dashboard-optimization-plotly"
                    title="Latest BO Recommendations: Predicted (±1σ) vs Observed"
                    data={optTraces}
                    height={250}
                    emptyMessage="Run Bayesian Optimization to inspect candidate predictions, uncertainties, and wet-lab outcomes."
                    layout={{
                      xaxis: { title: { text: "Candidate Iteration" } },
                      yaxis: { title: { text: "Target Value" }, gridcolor: "#F1F5F9" },
                    }}
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Quick Screen Navigation</span>
                  <span className="font-mono text-slate-500">11 Integrated LABGENIUS Screens</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  {(
                    [
                      ["Literature Explorer", "literature"],
                      ["Evidence Explorer", "evidence"],
                      ["Hypothesis Lab", "hypotheses"],
                      ["Experiment Designer", "designer"],
                      ["Experiment Analysis", "analysis"],
                      ["Optimization Recs", "optimization"],
                      ["Research Reports", "reports"],
                      ["Settings & Diagnostics", "settings"],
                    ] as const
                  ).map(([label, screen]) => (
                    <button
                      key={screen}
                      type="button"
                      onClick={() => onNavigate(screen)}
                      className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2 text-left text-slate-700 hover:bg-slate-50"
                    >
                      <span>{label}</span>
                      <ArrowRight className="h-3 w-3 text-slate-400" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
