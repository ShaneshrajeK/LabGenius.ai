// src/components/workspace/DashboardAndAuth.tsx
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  FileUp,
  FolderPlus,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Upload,
} from "lucide-react";
import type { PlotlyTrace } from "plotly.js-dist-min";
import { PlotlyChart } from "../charts/PlotlyChart.tsx";
import { buildUncertaintyBandTraces, CHART_COLORS } from "../../lib/designTokens.ts";
import { authFetch } from "../../lib/firebase.ts";
import {
  extractErrorMessage,
  formatDateTime,
  formatShortDate,
  type DatasetItem,
  type DbUserProfile,
  type DocumentJobItem,
  type ExperimentItem,
  type HypothesisItem,
  type ModelVersionItem,
  type OptimizationRunItem,
  type ProjectRecord,
  type ReportItem,
  type SavedPaperItem,
  type WorkflowJobItem,
  type WorkspaceScreenId,
} from "../../lib/workspaceTypes.ts";
import {
  DataTable,
  EmptyState,
  FeedbackBanners,
  LoadingState,
  MetricCard,
  Modal,
  PageHeader,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
  StatusIndicator,
  TertiaryButton,
  toneForStatus,
  type DataColumn,
} from "../ui/DesignSystem.tsx";

interface ActivityEntry {
  id: string;
  category: string;
  summary: string;
  status: string;
  timestamp: string;
  target: WorkspaceScreenId;
}

export function DashboardView({
  signedIn,
  user,
  projects,
  selectedProject,
  onSelectProject,
  onProjectsChanged,
  onNavigate,
}: {
  signedIn: boolean;
  user: DbUserProfile | null;
  projects: ProjectRecord[];
  selectedProject: ProjectRecord | null;
  onSelectProject: (id: string) => void;
  onProjectsChanged: (preferredId?: string) => Promise<void>;
  onNavigate: (s: WorkspaceScreenId) => void;
}) {
  const [papers, setPapers] = useState<SavedPaperItem[]>([]);
  const [docJobs, setDocJobs] = useState<DocumentJobItem[]>([]);
  const [hypotheses, setHypotheses] = useState<HypothesisItem[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [experiments, setExperiments] = useState<ExperimentItem[]>([]);
  const [models, setModels] = useState<ModelVersionItem[]>([]);
  const [runs, setRuns] = useState<OptimizationRunItem[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowJobItem[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Focused Quick-Create Project Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newObj, setNewObj] = useState("");
  const [creating, setCreating] = useState(false);

  async function loadDashboard() {
    if (!signedIn) return;
    if (!selectedProject) {
      setPapers([]);
      setDocJobs([]);
      setHypotheses([]);
      setDatasets([]);
      setExperiments([]);
      setModels([]);
      setRuns([]);
      setWorkflows([]);
      setReports([]);
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const pid = selectedProject.id;
      const [pR, djR, hR, dsR, expR, modR, wfR, repR] = await Promise.all([
        authFetch(`/api/v1/projects/${pid}/papers`),
        authFetch(`/api/v1/projects/${pid}/documents/jobs`),
        authFetch(`/api/v1/projects/${pid}/hypotheses`),
        authFetch(`/api/v1/projects/${pid}/datasets`),
        authFetch(`/api/v1/projects/${pid}/experiments`),
        authFetch(`/api/v1/projects/${pid}/modeling/workspace`),
        authFetch(`/api/v1/projects/${pid}/workflows`),
        authFetch(`/api/v1/projects/${pid}/reports`),
      ]);
      const [pJ, djJ, hJ, dsJ, expJ, modJ, wfJ, repJ] = await Promise.all([
        pR.json(),
        djR.json(),
        hR.json(),
        dsR.json(),
        expR.json(),
        modR.json(),
        wfR.json(),
        repR.json(),
      ]);
      setPapers(pJ.data ?? []);
      setDocJobs(djJ.data ?? []);
      setHypotheses(hJ.data ?? []);
      setDatasets(dsJ.data ?? []);
      setExperiments(expJ.data ?? []);
      setModels(modJ.data?.models ?? []);
      setRuns(modJ.data?.runs ?? []);
      setWorkflows(wfJ.data ?? []);
      setReports(repJ.data ?? []);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Unable to load workspace overview.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDashboard();
  }, [signedIn, selectedProject?.id]);

  async function handleQuickCreateProject(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    setErr(null);
    try {
      const res = await authFetch("/api/v1/projects", {
        method: "POST",
        body: JSON.stringify({
          title: newTitle,
          description: newDesc,
          research_objective: newObj,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Failed to create project."));
      setNewTitle("");
      setNewDesc("");
      setNewObj("");
      setCreateOpen(false);
      await onProjectsChanged(json.data.id);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to create project.");
    } finally {
      setCreating(false);
    }
  }

  const approvedHypotheses = useMemo(
    () => hypotheses.filter((h) => h.status === "approved").length,
    [hypotheses]
  );
  const processedDocs = useMemo(
    () => docJobs.filter((j) => j.status === "succeeded").length,
    [docJobs]
  );
  const pendingApprovals = useMemo(
    () => workflows.reduce((acc, j) => acc + (j.pendingApprovals?.length ?? 0), 0),
    [workflows]
  );

  const recentActivity = useMemo<ActivityEntry[]>(() => {
    const items: ActivityEntry[] = [];
    if (selectedProject) {
      for (const h of (selectedProject.researchHistory ?? []).slice(-4)) {
        items.push({
          id: `hist-${h.timestamp}-${h.action}`,
          category: "Project",
          summary: h.summary,
          status: h.action,
          timestamp: h.timestamp,
          target: "workspace",
        });
      }
    }
    for (const dj of docJobs.slice(0, 4)) {
      items.push({
        id: `doc-${dj.id}`,
        category: "Document",
        summary: `${dj.filename} (${dj.progressPct}%)`,
        status: dj.status,
        timestamp: dj.updatedAt,
        target: "literature",
      });
    }
    for (const exp of experiments.slice(0, 4)) {
      const firstRes = exp.results[0];
      items.push({
        id: `exp-${exp.id}`,
        category: "Experiment",
        summary: firstRes
          ? `${exp.title} — ${firstRes.targetVariable}=${firstRes.observedValue}${firstRes.unit}`
          : exp.title,
        status: exp.provenanceCategory,
        timestamp: exp.createdAt,
        target: "analysis",
      });
    }
    for (const r of runs.slice(0, 4)) {
      items.push({
        id: `opt-${r.id}`,
        category: "Optimization",
        summary: `${r.acquisitionFunction} (${r.objectiveMode}) · ${r.recommendations.length} candidate(s)`,
        status: r.status ?? "completed",
        timestamp: r.createdAt,
        target: "optimization",
      });
    }
    return items
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 8);
  }, [selectedProject, docJobs, experiments, runs]);

  const latestRun = runs[0] ?? null;

  const modelTraces: PlotlyTrace[] =
    models.length > 0
      ? [
          {
            type: "bar",
            name: "Test RMSE",
            x: models.slice(0, 6).map((m) => m.algorithm),
            y: models.slice(0, 6).map((m) => m.metrics.rmse),
            marker: { color: CHART_COLORS.rmseBar },
          },
          {
            type: "bar",
            name: "Test MAE",
            x: models.slice(0, 6).map((m) => m.algorithm),
            y: models.slice(0, 6).map((m) => m.metrics.mae),
            marker: { color: CHART_COLORS.maeBar },
          },
        ]
      : [];

  const optTraces: PlotlyTrace[] =
    latestRun && latestRun.recommendations.length > 0
      ? [
          ...buildUncertaintyBandTraces(
            latestRun.recommendations.map((r) => `Iter #${r.iteration}`),
            latestRun.recommendations.map((r) => r.predictedMean),
            latestRun.recommendations.map((r) => r.predictedStd),
            "Model Predicted Mean"
          ),
          ...(latestRun.recommendations.some((r) => r.actualObservedValue !== null)
            ? [
                {
                  type: "scatter",
                  mode: "markers",
                  name: "Actual Observed",
                  x: latestRun.recommendations
                    .filter((r) => r.actualObservedValue !== null)
                    .map((r) => `Iter #${r.iteration}`),
                  y: latestRun.recommendations
                    .filter((r) => r.actualObservedValue !== null)
                    .map((r) => r.actualObservedValue ?? 0),
                  marker: { color: CHART_COLORS.actualObserved, size: 10, symbol: "diamond" },
                } satisfies PlotlyTrace,
              ]
            : []),
        ]
      : [];

  const projectColumns: DataColumn<ProjectRecord>[] = [
    {
      key: "title",
      header: "Project Name",
      sortValue: (p) => p.title,
      render: (p) => (
        <div>
          <div className="font-semibold leading-[1.4] text-[var(--lg-text-primary)]">{p.title}</div>
          <div className="lg-secondary line-clamp-1">
            {p.researchObjective || p.description || "No research objective specified."}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortValue: (p) => p.status,
      render: (p) => <StatusIndicator label={p.status} tone={toneForStatus(p.status)} />,
    },
    {
      key: "questions",
      header: "Questions",
      align: "right",
      sortValue: (p) => p.questions.length,
      render: (p) => p.questions.length,
    },
    {
      key: "updated",
      header: "Last Updated",
      sortValue: (p) => new Date(p.updatedAt).getTime(),
      render: (p) => (
        <span className="lg-meta lg-num">
          {formatShortDate(p.updatedAt)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      render: (p) => (
        <div className="inline-flex items-center gap-1.5">
          <SecondaryButton
            onClick={(e) => {
              e.stopPropagation();
              onSelectProject(p.id);
              onNavigate("workspace");
            }}
          >
            Open Workspace
          </SecondaryButton>
          <TertiaryButton
            onClick={(e) => {
              e.stopPropagation();
              onSelectProject(p.id);
              onNavigate("optimization");
            }}
          >
            Optimize
          </TertiaryButton>
        </div>
      ),
    },
  ];

  const activityColumns: DataColumn<ActivityEntry>[] = [
    {
      key: "category",
      header: "Area",
      render: (a) => <span className="font-semibold text-[var(--lg-text-primary)]">{a.category}</span>,
    },
    {
      key: "summary",
      header: "Activity",
      render: (a) => <span className="text-[var(--lg-text-secondary)]">{a.summary}</span>,
    },
    {
      key: "status",
      header: "State",
      render: (a) => <StatusIndicator label={a.status} tone={toneForStatus(a.status)} />,
    },
    {
      key: "time",
      header: "Timestamp",
      align: "right",
      render: (a) => (
        <span className="lg-meta lg-num">
          {formatDateTime(a.timestamp)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* A. Welcome & Workspace Context + Primary Action */}
      <PageHeader
        title={user ? `Research Control Center` : "LABGENIUS Research Workstation"}
        description={
          user
            ? `Signed in as ${user.fullName || user.email}. ${
                selectedProject
                  ? `Active project: "${selectedProject.title}" (${selectedProject.status}).`
                  : "Create or select a research project to begin literature ingestion and Bayesian optimization."
              }`
            : "Evidence-grounded scientific research workspace integrating OpenAlex/Crossref literature, PDF extraction, hypothesis review, modeling, and constrained Bayesian optimization."
        }
        primaryAction={
          signedIn ? (
            <PrimaryButton
              icon={<FolderPlus className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setCreateOpen(true)}
            >
              Create Research Project
            </PrimaryButton>
          ) : (
            <PrimaryButton
              icon={<LogIn className="h-4 w-4" aria-hidden="true" />}
              onClick={() => onNavigate("auth")}
            >
              Sign in with Google
            </PrimaryButton>
          )
        }
        secondaryActions={
          signedIn ? (
            <SecondaryButton
              icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              loading={loading}
              onClick={() => void loadDashboard()}
            >
              Refresh Data
            </SecondaryButton>
          ) : undefined
        }
      />

      <FeedbackBanners msg={null} err={err} onClearErr={() => setErr(null)} />

      {!signedIn ? (
        <EmptyState
          icon={<Activity className="h-8 w-8 text-[var(--lg-accent-primary)]" aria-hidden="true" />}
          title="Sign in to access your private research workspace"
          description="Projects, saved papers, extracted PDF provenance, hypotheses, datasets, trained surrogates, optimization runs, and audit reports are saved to your authenticated researcher account."
          action={
            <PrimaryButton onClick={() => onNavigate("auth")}>
              Continue to Sign In <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </PrimaryButton>
          }
        />
      ) : (
        <>
          {/* B. Quick Actions */}
          <section className="lg-card p-4 space-y-3">
            <SectionHeader
              level="card"
              title="Quick Actions"
              description="Jump directly into core scientific workflows for the active project."
            />
            <div className="flex flex-wrap gap-2">
              <SecondaryButton
                icon={<FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => setCreateOpen(true)}
              >
                Create Project
              </SecondaryButton>
              <SecondaryButton
                disabled={!selectedProject}
                icon={<BookOpen className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => onNavigate("literature")}
              >
                Search Literature
              </SecondaryButton>
              <SecondaryButton
                disabled={!selectedProject}
                icon={<FileUp className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => onNavigate("literature")}
              >
                Upload PDF
              </SecondaryButton>
              <SecondaryButton
                disabled={!selectedProject}
                icon={<Upload className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => onNavigate("analysis")}
              >
                Upload Experimental Dataset
              </SecondaryButton>
              <SecondaryButton
                disabled={!selectedProject}
                icon={<BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => onNavigate("optimization")}
              >
                Open Optimization Laboratory
              </SecondaryButton>
            </div>
          </section>

          {/* C. Research Activity Overview (Live Database Counts) */}
          <section className="space-y-3">
            <SectionHeader
              title="Research Activity Overview"
              description={
                selectedProject
                  ? `Database counts across your workspace and active project "${selectedProject.title}".`
                  : "Database counts across your workspace."
              }
            />
            {loading && projects.length > 0 && papers.length === 0 ? (
              <LoadingState label="Loading project metrics..." rows={2} />
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                <MetricCard
                  label="Research Projects"
                  value={projects.length}
                  sublabel={`${projects.filter((p) => p.status === "active").length} active`}
                  onClick={() => onNavigate("workspace")}
                />
                <MetricCard
                  label="Papers Collected"
                  value={papers.length}
                  sublabel="OpenAlex & Crossref"
                  onClick={() => onNavigate("literature")}
                />
                <MetricCard
                  label="Documents Processed"
                  value={processedDocs}
                  sublabel={`${docJobs.length} total job(s)`}
                  onClick={() => onNavigate("literature")}
                />
                <MetricCard
                  label="Approved Hypotheses"
                  value={approvedHypotheses}
                  sublabel={`${hypotheses.length} total`}
                  onClick={() => onNavigate("hypotheses")}
                />
                <MetricCard
                  label="Experimental Datasets"
                  value={datasets.length}
                  sublabel={`${experiments.length} manual run(s)`}
                  onClick={() => onNavigate("analysis")}
                />
                <MetricCard
                  label="Trained Models"
                  value={models.length}
                  sublabel={`${reports.length} audit report(s)`}
                  onClick={() => onNavigate("modeling")}
                />
                <MetricCard
                  label="Optimization Runs"
                  value={runs.length}
                  sublabel={`${pendingApprovals} pending gate(s)`}
                  onClick={() => onNavigate("optimization")}
                />
              </div>
            )}
          </section>

          {/* D. Diagnostic Plots */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="lg-card p-4 space-y-2">
              <SectionHeader
                level="card"
                title="Surrogate Model Error (Test RMSE / MAE)"
                description="Lower error indicates stronger holdout generalization."
                actions={
                  <TertiaryButton onClick={() => onNavigate("modeling")}>
                    Predictive Modelling
                  </TertiaryButton>
                }
              />
              <PlotlyChart
                data={modelTraces}
                layout={{
                  barmode: "group",
                  xaxis: { title: { text: "Surrogate Algorithm" } },
                  yaxis: { title: { text: "Error (Target Units)" } },
                }}
                emptyLabel="Train surrogate models in Predictive Modelling to compare test RMSE and MAE."
              />
            </div>

            <div className="lg-card p-4 space-y-2">
              <SectionHeader
                level="card"
                title="Latest Bayesian Optimization (Predicted ±1σ vs. Observed)"
                description="Distinguishes surrogate predictions from verified experimental outcomes."
                actions={
                  <TertiaryButton onClick={() => onNavigate("optimization")}>
                    Optimization Lab
                  </TertiaryButton>
                }
              />
              <PlotlyChart
                data={optTraces}
                layout={{
                  xaxis: { title: { text: "Recommendation Iteration" } },
                  yaxis: { title: { text: "Target Value" } },
                }}
                emptyLabel="Run Bayesian Optimization to inspect ranked candidates and uncertainty."
              />
            </div>
          </section>

          {/* E. Recent Activity & Project Overview */}
          <section className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <div className="space-y-3">
              <SectionHeader
                title="Recent Activity"
                description="Latest recorded events across projects, PDF extraction, experiments, and optimization."
              />
              <DataTable
                rows={recentActivity}
                columns={activityColumns}
                rowKey={(r) => r.id}
                pageSize={5}
                emptyTitle="No activity recorded yet"
                emptyDescription="Create a project, upload a PDF, or log an experiment to populate your audit timeline."
                onRowClick={(r) => onNavigate(r.target)}
              />
            </div>

            <div className="space-y-3">
              <SectionHeader
                title="Project Overview"
                description="Select any research project to inspect its 9-section workspace."
                actions={
                  <TertiaryButton onClick={() => onNavigate("workspace")}>
                    Manage All Projects
                  </TertiaryButton>
                }
              />
              <DataTable
                rows={projects}
                columns={projectColumns}
                rowKey={(p) => p.id}
                pageSize={5}
                defaultSortKey="updated"
                defaultSortDir="desc"
                emptyTitle="No research projects yet"
                emptyDescription="Create your first chemical or scientific research project to begin."
                emptyAction={
                  <PrimaryButton onClick={() => setCreateOpen(true)}>
                    Create Research Project
                  </PrimaryButton>
                }
              />
            </div>
          </section>
        </>
      )}

      {/* Quick Create Project Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Research Project"
        description="Initialize a scoped scientific workspace with isolated papers, findings, datasets, and models."
      >
        <form onSubmit={handleQuickCreateProject} className="space-y-3.5">
          <div className="space-y-1">
            <label className="lg-label">
              Project Title <span className="text-[var(--lg-error-text)]">*</span>
            </label>
            <input
              required
              minLength={2}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g. Aqueous Suzuki-Miyaura Catalysis Screening"
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">Short Description</label>
            <textarea
              rows={2}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Scope and reaction family..."
              className="lg-textarea w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">Primary Scientific Objective</label>
            <textarea
              rows={2}
              value={newObj}
              onChange={(e) => setNewObj(e.target.value)}
              placeholder="Primary measurable objective (e.g. Maximize isolated yield above 90% under mild temperature)..."
              className="lg-textarea w-full px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <TertiaryButton onClick={() => setCreateOpen(false)}>Cancel</TertiaryButton>
            <PrimaryButton type="submit" loading={creating}>
              Create Project
            </PrimaryButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AuthView({
  user,
  onSignIn,
  onSignOut,
  busy,
  errorMsg,
  onNavigate,
}: {
  user: DbUserProfile | null;
  onSignIn: () => void;
  onSignOut: () => void;
  busy: boolean;
  errorMsg: string | null;
  onNavigate: (s: WorkspaceScreenId) => void;
}) {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Account & Authentication"
        description="Sign in securely with Google to unlock owner-scoped research projects, persistent Cloud SQL storage, and Gemini extraction workflows."
      />
      <section className="lg-card mx-auto max-w-xl p-6 space-y-5">
        <FeedbackBanners msg={null} err={errorMsg} />

        {!user ? (
          <div className="space-y-4">
            <p className="lg-body">
              LABGENIUS stores research projects privately per authenticated researcher account. Tokens remain strictly in memory and are verified server-side on every request.
            </p>
            <PrimaryButton
              loading={busy}
              onClick={onSignIn}
              icon={<LogIn className="h-4 w-4" aria-hidden="true" />}
              className="w-full"
            >
              Sign in with Google
            </PrimaryButton>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-[var(--lg-radius-sm)] border border-[var(--lg-success-border)] bg-[var(--lg-success-bg)] p-4 flex items-center gap-3">
              <ShieldCheck className="h-5 w-5 text-[var(--lg-success-text)] shrink-0" aria-hidden="true" />
              <div>
                <div className="text-[13.5px] font-semibold text-[var(--lg-text-primary)]">Signed in as {user.email}</div>
                <div className="text-[12.5px] text-[var(--lg-success-text)]">
                  Role: {user.role} {user.fullName ? `· ${user.fullName}` : ""}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex flex-wrap gap-2">
                <PrimaryButton onClick={() => onNavigate("workspace")}>
                  Open Research Projects
                </PrimaryButton>
                <SecondaryButton onClick={() => onNavigate("dashboard")}>
                  View Dashboard
                </SecondaryButton>
              </div>
              <TertiaryButton
                onClick={onSignOut}
                icon={<LogOut className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Sign out
              </TertiaryButton>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export function SettingsView({
  pollIntervalSec,
  onChangePollInterval,
}: {
  pollIntervalSec: number;
  onChangePollInterval: (sec: number) => void;
}) {
  const [health, setHealth] = useState<{
    status: string;
    service: string;
    runtime: string;
    version: string;
    gemini_configured: boolean;
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function probe() {
    setChecking(true);
    setErr(null);
    try {
      const res = await fetch("/api/v1/health");
      const json = (await res.json()) as { data?: typeof health };
      if (!res.ok) throw new Error("Health endpoint returned an error.");
      if (json.data) setHealth(json.data);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Service check failed.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        description="Runtime service readiness, background job polling cadence, and scientific capability boundaries."
        primaryAction={
          <PrimaryButton
            loading={checking}
            onClick={() => void probe()}
            icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            Check Service Health
          </PrimaryButton>
        }
      />

      <FeedbackBanners msg={null} err={err} onClearErr={() => setErr(null)} />

      <div className="lg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="lg-card-title">Background Workflow Poll Interval</h3>
            <p className="lg-secondary mt-0.5">
              Controls how frequently active approval gates and document jobs refresh automatically.
            </p>
          </div>
          <select
            aria-label="Workflow polling interval"
            value={pollIntervalSec}
            onChange={(e) => onChangePollInterval(Number(e.target.value))}
            className="lg-select px-3 py-1.5 lg-num"
          >
            <option value={0}>Manual only</option>
            <option value={10}>Every 10s</option>
            <option value={20}>Every 20s</option>
            <option value={30}>Every 30s</option>
          </select>
        </div>

        {health && (
          <div className="rounded-[var(--lg-radius-sm)] border border-[var(--lg-success-border)] bg-[var(--lg-success-bg)] p-3 flex items-center gap-2 text-[var(--lg-success-text)] lg-code-id">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              status={health.status} · runtime={health.runtime} · version={health.version} · ai_ready=
              {String(health.gemini_configured)}
            </span>
          </div>
        )}
      </div>

      <div className="lg-card p-5 space-y-2.5">
        <h3 className="lg-card-title">Scientific &amp; Runtime Boundaries</h3>
        <ul className="list-disc pl-5 space-y-1.5 lg-prose">
          <li>
            Digital PDFs up to 15 MB with embedded text are parsed via pdfjs-dist; scanned image-only PDFs return <span className="lg-code-id">OCR_UNSUPPORTED</span>.
          </li>
          <li>
            Chemical descriptors are computed via a TypeScript SMILES estimator and do not replace native RDKit or validate synthetic feasibility/safety.
          </li>
          <li>
            Semantic retrieval uses Gemini embeddings stored in PostgreSQL and scored via cosine similarity.
          </li>
          <li>
            Authentication tokens stay strictly in memory and are fetched on demand before API requests.
          </li>
        </ul>
      </div>
    </div>
  );
}
