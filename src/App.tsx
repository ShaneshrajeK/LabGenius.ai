// src/App.tsx
// LABGENIUS Scientific Research Workstation powered by Cloud SQL PostgreSQL, Firebase Auth, Gemini API, OpenAlex, Crossref, and Plotly.
import { useCallback, useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { FolderKanban } from "lucide-react";
import { auth, authFetch, logOut, signInWithGoogle } from "./lib/firebase.ts";
import type {
  DbUserProfile,
  DocumentJobItem,
  ProjectRecord,
  WorkflowJobItem,
  WorkspaceScreenId,
} from "./lib/workspaceTypes.ts";
import { ALL_NAV_ITEMS, AppShell, getScreenLabel } from "./components/layout/AppShell.tsx";
import { EmptyState, PrimaryButton } from "./components/ui/DesignSystem.tsx";
import { AuthView, DashboardView, SettingsView } from "./components/workspace/DashboardAndAuth.tsx";
import { LiteratureView, WorkspaceView } from "./components/workspace/ProjectsAndLiterature.tsx";
import {
  ChemistryView,
  EvidenceView,
  HypothesisView,
} from "./components/workspace/EvidenceAndHypotheses.tsx";
import { AnalysisView, DesignerView } from "./components/workspace/DesignerAndAnalysis.tsx";
import {
  ModelingView,
  OptimizationView,
  ReportsView,
} from "./components/workspace/OptimizationAndReports.tsx";

export default function App() {
  const [activeScreen, setActiveScreen] = useState<WorkspaceScreenId>("dashboard");
  const [user, setUser] = useState<DbUserProfile | null>(null);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [workflowJobs, setWorkflowJobs] = useState<WorkflowJobItem[]>([]);
  const [documentJobs, setDocumentJobs] = useState<DocumentJobItem[]>([]);
  const [pollIntervalSec, setPollIntervalSec] = useState(20);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const selectedProject =
    projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;

  const loadProjects = useCallback(async (preferredId?: string) => {
    const res = await authFetch("/api/v1/projects");
    if (!res.ok) return;
    const json = (await res.json()) as { data?: ProjectRecord[] };
    const list = json.data ?? [];
    setProjects(list);
    if (preferredId && list.some((p) => p.id === preferredId)) {
      setSelectedProjectId(preferredId);
    } else if (list.length > 0) {
      setSelectedProjectId((prev) => (prev && list.some((p) => p.id === prev) ? prev : list[0].id));
    } else {
      setSelectedProjectId(null);
    }
  }, []);

  const loadProjectAlerts = useCallback(async (projectId: string) => {
    try {
      const [wfRes, djRes] = await Promise.all([
        authFetch(`/api/v1/projects/${projectId}/workflows`),
        authFetch(`/api/v1/projects/${projectId}/documents/jobs`),
      ]);
      if (wfRes.ok) {
        const wfJson = (await wfRes.json()) as { data?: WorkflowJobItem[] };
        setWorkflowJobs(wfJson.data ?? []);
      }
      if (djRes.ok) {
        const djJson = (await djRes.json()) as { data?: DocumentJobItem[] };
        setDocumentJobs(djJson.data ?? []);
      }
    } catch {
      // Non-blocking header alert refresh
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setUser(null);
        setProjects([]);
        setSelectedProjectId(null);
        setWorkflowJobs([]);
        setDocumentJobs([]);
        return;
      }
      try {
        const res = await authFetch("/api/v1/auth/me");
        if (!res.ok) {
          setAuthError("Unable to verify session with server.");
          return;
        }
        const json = (await res.json()) as { data?: { user: DbUserProfile } };
        if (json.data?.user) {
          setUser(json.data.user);
          setAuthError(null);
          await loadProjects();
        }
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : "Authentication failed.");
      }
    });
    return () => unsub();
  }, [loadProjects]);

  useEffect(() => {
    if (!user || !selectedProject) {
      setWorkflowJobs([]);
      setDocumentJobs([]);
      return;
    }
    void loadProjectAlerts(selectedProject.id);
    if (pollIntervalSec <= 0) return;
    const timer = window.setInterval(() => {
      void loadProjectAlerts(selectedProject.id);
    }, pollIntervalSec * 1000);
    return () => window.clearInterval(timer);
  }, [user, selectedProject?.id, pollIntervalSec, loadProjectAlerts]);

  async function handleSignIn() {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
      setActiveScreen("workspace");
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Google Sign-In cancelled or failed.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut() {
    await logOut();
    setUser(null);
    setProjects([]);
    setSelectedProjectId(null);
    setWorkflowJobs([]);
    setDocumentJobs([]);
    setActiveScreen("dashboard");
  }

  const navMeta = ALL_NAV_ITEMS.find((n) => n.id === activeScreen);
  const requiresAuth = navMeta?.requiresAuth ?? false;
  const requiresProject = navMeta?.requiresProject ?? false;
  const needsAuth = requiresAuth && !user;
  const needsProject = requiresProject && Boolean(user) && !selectedProject;

  return (
    <AppShell
      user={user}
      activeScreen={activeScreen}
      projects={projects}
      selectedProject={selectedProject}
      workflowJobs={workflowJobs}
      documentJobs={documentJobs}
      authBusy={authBusy}
      onSelectProject={setSelectedProjectId}
      onNavigate={setActiveScreen}
      onSignIn={() => void handleSignIn()}
      onSignOut={() => void handleSignOut()}
    >
      {needsAuth ? (
        <AuthView
          user={user}
          onSignIn={() => void handleSignIn()}
          onSignOut={() => void handleSignOut()}
          busy={authBusy}
          errorMsg={authError}
          onNavigate={setActiveScreen}
        />
      ) : needsProject ? (
        <EmptyState
          icon={<FolderKanban className="h-8 w-8 text-[var(--lg-text-muted)]" aria-hidden="true" />}
          title={`Select or create a project before opening ${getScreenLabel(activeScreen)}`}
          description="Research data, evidence, datasets, surrogate models, and optimization runs are scoped to an active project."
          action={
            <PrimaryButton onClick={() => setActiveScreen("workspace")}>
              Open Research Projects
            </PrimaryButton>
          }
        />
      ) : (
        <>
          {activeScreen === "dashboard" && (
            <DashboardView
              signedIn={Boolean(user)}
              user={user}
              projects={projects}
              selectedProject={selectedProject}
              onSelectProject={setSelectedProjectId}
              onProjectsChanged={loadProjects}
              onNavigate={setActiveScreen}
            />
          )}
          {activeScreen === "auth" && (
            <AuthView
              user={user}
              onSignIn={() => void handleSignIn()}
              onSignOut={() => void handleSignOut()}
              busy={authBusy}
              errorMsg={authError}
              onNavigate={setActiveScreen}
            />
          )}
          {activeScreen === "workspace" && (
            <WorkspaceView
              projects={projects}
              selectedProject={selectedProject}
              onSelectProject={setSelectedProjectId}
              onProjectsChanged={loadProjects}
              onNavigate={setActiveScreen}
            />
          )}
          {activeScreen === "literature" && selectedProject && (
            <LiteratureView projectId={selectedProject.id} />
          )}
          {activeScreen === "evidence" && selectedProject && (
            <EvidenceView projectId={selectedProject.id} />
          )}
          {activeScreen === "chemistry" && selectedProject && (
            <ChemistryView projectId={selectedProject.id} />
          )}
          {activeScreen === "hypotheses" && selectedProject && (
            <HypothesisView
              projectId={selectedProject.id}
              questions={selectedProject.questions}
            />
          )}
          {activeScreen === "designer" && selectedProject && (
            <DesignerView
              project={selectedProject}
              onProjectsChanged={loadProjects}
            />
          )}
          {activeScreen === "analysis" && selectedProject && (
            <AnalysisView projectId={selectedProject.id} />
          )}
          {activeScreen === "modeling" && selectedProject && (
            <ModelingView projectId={selectedProject.id} />
          )}
          {activeScreen === "optimization" && selectedProject && (
            <OptimizationView projectId={selectedProject.id} />
          )}
          {activeScreen === "reports" && selectedProject && (
            <ReportsView projectId={selectedProject.id} />
          )}
          {activeScreen === "settings" && (
            <SettingsView
              pollIntervalSec={pollIntervalSec}
              onChangePollInterval={setPollIntervalSec}
            />
          )}
        </>
      )}
    </AppShell>
  );
}
