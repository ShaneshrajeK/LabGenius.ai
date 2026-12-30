"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Activity,
  BarChart3,
  BookOpen,
  Compass,
  Database,
  FileText,
  FlaskConical,
  FolderKanban,
  KeyRound,
  Settings,
  Sparkles,
} from "lucide-react";
import {
  ApiClientError,
  listProjects,
  listWorkflowJobs,
  loginUser,
  logoutUser,
  registerUser,
  updateProjectSchema,
  validateSession,
  type ExperimentSchemaConfig,
  type ResearchProjectData,
  type UserProfile,
  type WorkflowJobRecord,
} from "@/lib/api-client";
import { getPublicEnv, type PublicFrontendEnv } from "@/lib/env";
import { ChemicalIntelligenceViewer } from "./chemistry/ChemicalIntelligenceViewer";
import {
  DashboardOverview,
  type WorkspaceScreenId,
} from "./dashboard/DashboardOverview";
import { ExperimentalDataWorkbench } from "./datasets/ExperimentalDataWorkbench";
import { DocumentExtractionWorkbench } from "./documents/DocumentExtractionWorkbench";
import { HypothesisLab } from "./hypotheses/HypothesisLab";
import { LiteratureExplorer } from "./literature/LiteratureExplorer";
import { OptimizationWorkbench } from "./optimization/OptimizationWorkbench";
import { ExperimentSchemaEditor } from "./projects/ExperimentSchemaEditor";
import { ProjectManagementWorkbench } from "./projects/ProjectManagementWorkbench";
import { EvidenceExplorer } from "./retrieval/EvidenceExplorer";
import { SettingsPanel } from "./settings/SettingsPanel";
import { WorkflowReportWorkbench } from "./workflow/WorkflowReportWorkbench";

interface AuthProjectPanelProps {
  apiBaseUrl: string;
  publicEnv?: PublicFrontendEnv;
}

const SCREEN_NAV: ReadonlyArray<{
  id: WorkspaceScreenId;
  label: string;
  requiresAuth: boolean;
}> = [
  { id: "dashboard", label: "Dashboard", requiresAuth: false },
  { id: "auth", label: "Authentication", requiresAuth: false },
  { id: "workspace", label: "Research Project Workspace", requiresAuth: true },
  { id: "literature", label: "Literature Explorer", requiresAuth: true },
  { id: "evidence", label: "Evidence Explorer", requiresAuth: true },
  { id: "hypotheses", label: "Hypothesis Lab", requiresAuth: true },
  { id: "designer", label: "Experiment Designer", requiresAuth: true },
  { id: "analysis", label: "Experiment Analysis", requiresAuth: true },
  { id: "optimization", label: "Optimization Recommendations", requiresAuth: true },
  { id: "reports", label: "Research Reports", requiresAuth: true },
  { id: "settings", label: "Settings", requiresAuth: false },
];

function ScreenIcon({ id }: { id: WorkspaceScreenId }) {
  const cls = "h-3.5 w-3.5 shrink-0";
  switch (id) {
    case "dashboard":
      return <Activity className={cls} aria-hidden="true" />;
    case "auth":
      return <KeyRound className={cls} aria-hidden="true" />;
    case "workspace":
      return <FolderKanban className={cls} aria-hidden="true" />;
    case "literature":
      return <BookOpen className={cls} aria-hidden="true" />;
    case "evidence":
      return <Database className={cls} aria-hidden="true" />;
    case "hypotheses":
      return <Sparkles className={cls} aria-hidden="true" />;
    case "designer":
      return <Compass className={cls} aria-hidden="true" />;
    case "analysis":
      return <FlaskConical className={cls} aria-hidden="true" />;
    case "optimization":
      return <BarChart3 className={cls} aria-hidden="true" />;
    case "reports":
      return <FileText className={cls} aria-hidden="true" />;
    case "settings":
      return <Settings className={cls} aria-hidden="true" />;
  }
}

export function AuthProjectPanel({ apiBaseUrl, publicEnv }: AuthProjectPanelProps) {
  const resolvedEnv = publicEnv ?? getPublicEnv();

  // Keep Bearer access token strictly in React memory rather than browser web storage.
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [projects, setProjects] = useState<ResearchProjectData[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [activeScreen, setActiveScreen] = useState<WorkspaceScreenId>("auth");

  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");

  const [pollIntervalSec, setPollIntervalSec] = useState<number>(15);
  const [activeJobs, setActiveJobs] = useState<WorkflowJobRecord[]>([]);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedProject =
    projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;
  const isOwner =
    selectedProject && user ? selectedProject.owner_id === user.id : false;

  const refreshProjectList = useCallback(
    async (token: string, preferredId?: string | null) => {
      const list = await listProjects({
        baseUrl: apiBaseUrl,
        accessToken: token,
        status: "all",
      });
      setProjects(list.data);
      const nextId =
        preferredId && list.data.some((p) => p.id === preferredId)
          ? preferredId
          : list.data.find((p) => p.status === "active")?.id ??
            list.data[0]?.id ??
            null;
      setSelectedProjectId(nextId);
      return list.data;
    },
    [apiBaseUrl]
  );

  // Bounded polling of workflow job state when authenticated on a project with non-terminal tasks.
  useEffect(() => {
    if (!accessToken || !selectedProject?.id || pollIntervalSec <= 0) {
      setActiveJobs([]);
      return;
    }

    let cancelled = false;
    async function pollJobs() {
      if (!accessToken || !selectedProject?.id) return;
      try {
        const res = await listWorkflowJobs(selectedProject.id, {
          baseUrl: apiBaseUrl,
          accessToken,
        });
        if (!cancelled) {
          setActiveJobs(
            res.data.filter(
              (j) =>
                j.status === "queued" ||
                j.status === "running" ||
                j.status === "awaiting_approval" ||
                j.status === "retry_wait"
            )
          );
        }
      } catch {
        // Ignore background poll error cleanly without spamming UI alerts.
      }
    }

    void pollJobs();
    const timerId = window.setInterval(() => {
      void pollJobs();
    }, pollIntervalSec * 1000);

    return () => {
      cancelled = true;
      window.clearInterval(timerId);
    };
  }, [accessToken, apiBaseUrl, pollIntervalSec, selectedProject?.id]);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const resp =
        mode === "register"
          ? await registerUser(
              { email, password, full_name: fullName || undefined },
              { baseUrl: apiBaseUrl }
            )
          : await loginUser({ email, password }, { baseUrl: apiBaseUrl });

      setUser(resp.data.user);
      if (resp.data.access_token) {
        setAccessToken(resp.data.access_token);
        const loaded = await refreshProjectList(resp.data.access_token);
        setNotice("Authenticated session verified via backend.");
        setActiveScreen(loaded.length > 0 ? "dashboard" : "workspace");
      } else if (resp.data.email_confirmation_required) {
        setNotice("Registration submitted. Confirm your email before signing in.");
      }
      setPassword("");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : "Authentication failed."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifySession() {
    if (!accessToken) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await validateSession({ baseUrl: apiBaseUrl, accessToken });
      setUser(res.data.user);
      await refreshProjectList(accessToken, selectedProjectId);
      setNotice("Session token verified by server.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Session invalid."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    if (!accessToken) return;
    setBusy(true);
    try {
      await logoutUser({ baseUrl: apiBaseUrl, accessToken });
    } finally {
      setAccessToken(null);
      setUser(null);
      setProjects([]);
      setSelectedProjectId(null);
      setActiveJobs([]);
      setActiveScreen("auth");
      setNotice("Signed out and cleared in-memory token.");
      setBusy(false);
    }
  }

  async function handleSaveDesignerSchema(nextSchema: ExperimentSchemaConfig) {
    if (!accessToken || !selectedProject) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await updateProjectSchema(
        selectedProject.id,
        {
          research_objective: selectedProject.research_objective,
          experiment_schema: nextSchema,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setProjects((prev) =>
        prev.map((p) => (p.id === res.data.id ? res.data : p))
      );
      setNotice("Experiment variable schema and constraints saved.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Schema update failed."
      );
    } finally {
      setBusy(false);
    }
  }

  const currentNavMeta =
    SCREEN_NAV.find((item) => item.id === activeScreen) ?? SCREEN_NAV[0];
  const needsAuthForCurrent = currentNavMeta.requiresAuth && !accessToken;
  const needsProjectForCurrent =
    currentNavMeta.requiresAuth &&
    Boolean(accessToken) &&
    activeScreen !== "workspace" &&
    !selectedProject;

  return (
    <div className="space-y-5">
      {/* 11-Screen Top Navigation Rail */}
      <nav
        aria-label="LABGENIUS 11-Screen Workspace Navigation"
        className="rounded-lg border border-slate-200 bg-white p-2 flex flex-wrap gap-1"
      >
        {SCREEN_NAV.map((screen) => {
          const isCurrent = activeScreen === screen.id;
          return (
            <button
              key={screen.id}
              type="button"
              data-testid={`nav-screen-${screen.id}`}
              onClick={() => setActiveScreen(screen.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                isCurrent
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <ScreenIcon id={screen.id} />
              <span>{screen.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Active Session & Project Context Strip */}
      {accessToken && user && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-slate-600">
              Researcher:{" "}
              <span className="font-mono font-semibold text-slate-900">{user.email}</span> (
              {user.role})
            </span>
            {projects.length > 0 && (
              <label className="inline-flex items-center gap-1.5 text-slate-600">
                <span>Project:</span>
                <select
                  aria-label="Active workspace project"
                  value={selectedProject?.id ?? ""}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-900"
                >
                  {projects.map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.title} ({proj.status})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeJobs.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveScreen("designer")}
                className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 font-mono text-[11px] font-medium text-amber-900 hover:bg-amber-100"
              >
                {activeJobs.length} active workflow job(s) · {activeJobs[0].status} (
                {activeJobs[0].progress_pct}%)
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleVerifySession()}
              disabled={busy}
              className="rounded border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
            >
              Validate Session
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={busy}
              className="rounded bg-slate-900 px-2.5 py-1 font-medium text-white hover:bg-slate-800"
            >
              Sign out
            </button>
          </div>
        </div>
      )}

      {notice && (
        <p className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-800">
          {notice}
        </p>
      )}
      {errorMsg && (
        <p className="rounded-md border border-red-200 bg-red-50 px-4 py-2 font-mono text-xs text-red-700">
          {errorMsg}
        </p>
      )}

      {/* Auth Gate for Protected Screens */}
      {needsAuthForCurrent ? (
        <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-3 text-xs">
          <h2 className="text-base font-semibold text-slate-900">
            Authentication Required — {currentNavMeta.label}
          </h2>
          <p className="text-slate-600">
            Sign in with Supabase Auth to access project-scoped research workflows, evidence search,
            dataset versioning, Bayesian optimization, and research reports.
          </p>
          <button
            type="button"
            onClick={() => setActiveScreen("auth")}
            className="rounded-md bg-[#2563EB] px-4 py-2 font-medium text-white hover:bg-blue-700"
          >
            Open Authentication Screen
          </button>
        </section>
      ) : needsProjectForCurrent ? (
        <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-3 text-xs">
          <h2 className="text-base font-semibold text-slate-900">
            Select or Create a Research Project First
          </h2>
          <p className="text-slate-600">
            Your account currently has no active research project selected. Create a project in the
            Research Project Workspace before opening {currentNavMeta.label}.
          </p>
          <button
            type="button"
            onClick={() => setActiveScreen("workspace")}
            className="rounded-md bg-[#2563EB] px-4 py-2 font-medium text-white hover:bg-blue-700"
          >
            Open Research Project Workspace
          </button>
        </section>
      ) : (
        <>
          {/* 1. Dashboard */}
          {activeScreen === "dashboard" && (
            <DashboardOverview
              apiBaseUrl={apiBaseUrl}
              accessToken={accessToken}
              projects={projects}
              selectedProject={selectedProject}
              onSelectProject={(id) => setSelectedProjectId(id)}
              onNavigate={setActiveScreen}
            />
          )}

          {/* 2. Authentication */}
          {activeScreen === "auth" && (
            <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-slate-900">
                    Researcher Authentication &amp; Session Control
                  </h2>
                  <p className="text-xs text-slate-600">
                    Bearer JWT tokens remain strictly in React memory and are validated per request
                    via Supabase JWKS against{" "}
                    <code className="font-mono text-slate-800">/api/v1/auth/*</code>.
                  </p>
                </div>

                {!accessToken && (
                  <div className="inline-flex rounded-md bg-slate-100 p-1 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setMode("login")}
                      className={`rounded px-3 py-1 ${
                        mode === "login" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                      }`}
                    >
                      Sign in
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode("register")}
                      className={`rounded px-3 py-1 ${
                        mode === "register"
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-600"
                      }`}
                    >
                      Register
                    </button>
                  </div>
                )}
              </div>

              {!accessToken ? (
                <form onSubmit={handleAuthSubmit} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {mode === "register" && (
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Full name"
                      className="rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"
                    />
                  )}
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="researcher@lab.org"
                    className="rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                  <input
                    type="password"
                    required
                    minLength={10}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password (min 10 chars, letter + digit)"
                    className="rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                  >
                    {mode === "register" ? "Create Account" : "Sign in"}
                  </button>
                </form>
              ) : (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                      <div className="text-slate-500">Authenticated Identity</div>
                      <div className="mt-1 font-mono font-semibold text-slate-900">
                        {user?.email}
                      </div>
                    </div>
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                      <div className="text-slate-500">Assigned Role</div>
                      <div className="mt-1 font-mono font-semibold text-slate-900">
                        {user?.role}
                      </div>
                    </div>
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                      <div className="text-slate-500">Accessible Projects</div>
                      <div className="mt-1 font-mono font-semibold text-slate-900">
                        {projects.length}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveScreen("workspace")}
                      className="rounded-md bg-[#2563EB] px-4 py-2 font-medium text-white hover:bg-blue-700"
                    >
                      Open Research Project Workspace
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveScreen("dashboard")}
                      className="rounded-md border border-slate-200 bg-white px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      View Dashboard
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* 3. Research Project Workspace */}
          {activeScreen === "workspace" && accessToken && user && (
            <ProjectManagementWorkbench
              apiBaseUrl={apiBaseUrl}
              accessToken={accessToken}
              currentUserId={user.id}
              initialProjects={projects}
              onProjectsUpdated={(nextProjects, nextSelectedId) => {
                setProjects(nextProjects);
                if (nextSelectedId) setSelectedProjectId(nextSelectedId);
              }}
            />
          )}

          {/* 4. Literature Explorer */}
          {activeScreen === "literature" && accessToken && selectedProject && (
            <div className="space-y-6">
              <LiteratureExplorer
                apiBaseUrl={apiBaseUrl}
                accessToken={accessToken}
                projectId={selectedProject.id}
                isReadOnly={!isOwner}
              />
              <DocumentExtractionWorkbench
                apiBaseUrl={apiBaseUrl}
                accessToken={accessToken}
                projectId={selectedProject.id}
                isReadOnly={!isOwner}
              />
            </div>
          )}

          {/* 5. Evidence Explorer */}
          {activeScreen === "evidence" && accessToken && selectedProject && (
            <EvidenceExplorer
              apiBaseUrl={apiBaseUrl}
              accessToken={accessToken}
              projectId={selectedProject.id}
              isReadOnly={!isOwner}
            />
          )}

          {/* 6. Hypothesis Lab */}
          {activeScreen === "hypotheses" && accessToken && selectedProject && (
            <div className="space-y-6">
              <ChemicalIntelligenceViewer
                apiBaseUrl={apiBaseUrl}
                accessToken={accessToken}
                projectId={selectedProject.id}
                isReadOnly={!isOwner}
              />
              <HypothesisLab
                apiBaseUrl={apiBaseUrl}
                accessToken={accessToken}
                projectId={selectedProject.id}
                questions={selectedProject.questions}
                isReadOnly={!isOwner}
              />
            </div>
          )}

          {/* 7. Experiment Designer */}
          {activeScreen === "designer" && accessToken && selectedProject && (
            <div className="space-y-6">
              <ExperimentSchemaEditor
                schema={selectedProject.experiment_schema}
                isReadOnly={!isOwner}
                isSaving={busy}
                onSaveSchema={handleSaveDesignerSchema}
              />
              <WorkflowReportWorkbench
                apiBaseUrl={apiBaseUrl}
                accessToken={accessToken}
                projectId={selectedProject.id}
                isReadOnly={!isOwner}
                viewMode="workflow"
              />
            </div>
          )}

          {/* 8. Experiment Analysis */}
          {activeScreen === "analysis" && accessToken && selectedProject && (
            <ExperimentalDataWorkbench
              apiBaseUrl={apiBaseUrl}
              accessToken={accessToken}
              projectId={selectedProject.id}
              experimentSchema={selectedProject.experiment_schema}
              isReadOnly={!isOwner}
            />
          )}

          {/* 9. Optimization Recommendations */}
          {activeScreen === "optimization" && accessToken && selectedProject && (
            <OptimizationWorkbench
              apiBaseUrl={apiBaseUrl}
              accessToken={accessToken}
              projectId={selectedProject.id}
              experimentSchema={selectedProject.experiment_schema}
              isReadOnly={!isOwner}
            />
          )}

          {/* 10. Research Reports */}
          {activeScreen === "reports" && accessToken && selectedProject && (
            <WorkflowReportWorkbench
              apiBaseUrl={apiBaseUrl}
              accessToken={accessToken}
              projectId={selectedProject.id}
              isReadOnly={!isOwner}
              viewMode="reports"
            />
          )}

          {/* 11. Settings */}
          {activeScreen === "settings" && (
            <SettingsPanel
              env={resolvedEnv}
              pollIntervalSec={pollIntervalSec}
              onChangePollIntervalSec={setPollIntervalSec}
            />
          )}
        </>
      )}
    </div>
  );
}
