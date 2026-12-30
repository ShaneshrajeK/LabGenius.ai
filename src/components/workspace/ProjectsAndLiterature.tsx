// src/components/workspace/ProjectsAndLiterature.tsx
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Archive,
  BookOpen,
  Compass,
  Eye,
  FileUp,
  FolderPlus,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { authFetch } from "../../lib/firebase.ts";
import {
  extractErrorMessage,
  formatDateTime,
  formatShortDate,
  type DocumentJobItem,
  type ProjectRecord,
  type ProjectTabId,
  type ResearchQuestionItem,
  type SavedPaperItem,
  type WorkspaceScreenId,
} from "../../lib/workspaceTypes.ts";
import {
  ConfirmationDialog,
  DataTable,
  DetailDrawer,
  EmptyState,
  FeedbackBanners,
  FilterBar,
  IconButton,
  MetricCard,
  Modal,
  PageHeader,
  PrimaryButton,
  SearchInput,
  SecondaryButton,
  SectionHeader,
  StatusIndicator,
  TertiaryButton,
  toneForStatus,
  type DataColumn,
} from "../ui/DesignSystem.tsx";
import { EvidenceView, HypothesisView } from "./EvidenceAndHypotheses.tsx";
import { AnalysisView } from "./DesignerAndAnalysis.tsx";
import { ModelingView, OptimizationView, ReportsView } from "./OptimizationAndReports.tsx";

const PROJECT_TABS: ReadonlyArray<{ id: ProjectTabId; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "literature", label: "Literature" },
  { id: "evidence", label: "Evidence" },
  { id: "hypotheses", label: "Hypotheses" },
  { id: "experiments", label: "Experiments" },
  { id: "datasets", label: "Datasets" },
  { id: "models", label: "Models" },
  { id: "optimization", label: "Optimization" },
  { id: "reports", label: "Reports" },
];

export function WorkspaceView({
  projects,
  selectedProject,
  onSelectProject,
  onProjectsChanged,
  onNavigate,
}: {
  projects: ProjectRecord[];
  selectedProject: ProjectRecord | null;
  onSelectProject: (id: string) => void;
  onProjectsChanged: (preferredId?: string) => Promise<void>;
  onNavigate: (screen: WorkspaceScreenId) => void;
}) {
  const [activeTab, setActiveTab] = useState<ProjectTabId>("overview");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "archived">("all");
  const [projectSearch, setProjectSearch] = useState("");

  // Create Project Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [objective, setObjective] = useState("");

  // Edit Project Modal
  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editObjective, setEditObjective] = useState("");

  // Research Question Form
  const [newQuestion, setNewQuestion] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high">("medium");

  // Confirmation dialogs
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [confirmDeleteQ, setConfirmDeleteQ] = useState<ResearchQuestionItem | null>(null);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (selectedProject) {
      setEditTitle(selectedProject.title);
      setEditDescription(selectedProject.description);
      setEditObjective(selectedProject.researchObjective);
    }
  }, [
    selectedProject?.id,
    selectedProject?.title,
    selectedProject?.description,
    selectedProject?.researchObjective,
  ]);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (
        q &&
        !p.title.toLowerCase().includes(q) &&
        !p.researchObjective.toLowerCase().includes(q) &&
        !p.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [projects, statusFilter, projectSearch]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch("/api/v1/projects", {
        method: "POST",
        body: JSON.stringify({ title, description, research_objective: objective }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Failed to create project."));
      setTitle("");
      setDescription("");
      setObjective("");
      setCreateOpen(false);
      await onProjectsChanged(json.data.id);
      setActiveTab("overview");
      setMsg("Research project created and selected.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to create project.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveProjectDetails(e: FormEvent) {
    e.preventDefault();
    if (!selectedProject) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${selectedProject.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: editTitle,
          description: editDescription,
          research_objective: editObjective,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Unable to update project."));
      setEditOpen(false);
      await onProjectsChanged(selectedProject.id);
      setMsg("Project details updated.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleArchive() {
    if (!selectedProject) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const nextStatus = selectedProject.status === "archived" ? "active" : "archived";
      const res = await authFetch(`/api/v1/projects/${selectedProject.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Unable to update project status."));
      setConfirmArchiveOpen(false);
      await onProjectsChanged(selectedProject.id);
      setMsg(`Project marked ${nextStatus}.`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Status update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddQuestion(e: FormEvent) {
    e.preventDefault();
    if (!selectedProject || !newQuestion.trim()) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${selectedProject.id}/questions`, {
        method: "POST",
        body: JSON.stringify({ question_text: newQuestion, priority }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Unable to add question."));
      setNewQuestion("");
      await onProjectsChanged(selectedProject.id);
      setMsg("Research question added.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Unable to add question.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteQuestion(qid: string) {
    if (!selectedProject) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${selectedProject.id}/questions/${qid}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Unable to delete question."));
      setConfirmDeleteQ(null);
      await onProjectsChanged(selectedProject.id);
      setMsg("Research question deleted.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Unable to delete question.");
    } finally {
      setBusy(false);
    }
  }

  const projectCols: DataColumn<ProjectRecord>[] = [
    {
      key: "title",
      header: "Project Name",
      sortValue: (p) => p.title,
      render: (p) => (
        <div className="min-w-[200px] max-w-sm">
          <div className="font-semibold leading-[1.4] text-[var(--lg-text-primary)] break-words">{p.title}</div>
          <div className="lg-secondary line-clamp-2">
            {p.researchObjective || p.description || "No objective set"}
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
      key: "variables",
      header: "Schema Vars",
      align: "right",
      sortValue: (p) =>
        (p.experimentSchema?.independent_variables?.length ?? 0) +
        (p.experimentSchema?.dependent_variables?.length ?? 0),
      render: (p) =>
        (p.experimentSchema?.independent_variables?.length ?? 0) +
        (p.experimentSchema?.dependent_variables?.length ?? 0),
    },
    {
      key: "updated",
      header: "Last Updated",
      align: "right",
      sortValue: (p) => new Date(p.updatedAt).getTime(),
      render: (p) => (
        <span className="lg-meta lg-num">{formatShortDate(p.updatedAt)}</span>
      ),
    },
    {
      key: "select",
      header: "Workspace",
      align: "right",
      render: (p) =>
        selectedProject?.id === p.id ? (
          <StatusIndicator label="active" tone="info" />
        ) : (
          <SecondaryButton
            onClick={(e) => {
              e.stopPropagation();
              onSelectProject(p.id);
            }}
          >
            Select
          </SecondaryButton>
        ),
    },
  ];

  const questionCols: DataColumn<ResearchQuestionItem>[] = [
    {
      key: "question",
      header: "Research Question",
      sortValue: (q) => q.questionText,
      render: (q) => <span className="text-[var(--lg-text-primary)] font-medium">{q.questionText}</span>,
    },
    {
      key: "priority",
      header: "Priority",
      sortValue: (q) => q.priority,
      render: (q) => (
        <StatusIndicator
          label={q.priority}
          tone={q.priority === "high" ? "warning" : q.priority === "low" ? "neutral" : "info"}
        />
      ),
    },
    {
      key: "created",
      header: "Created",
      align: "right",
      sortValue: (q) => new Date(q.createdAt).getTime(),
      render: (q) => (
        <span className="lg-meta lg-num">{formatShortDate(q.createdAt)}</span>
      ),
    },
    {
      key: "actions",
      header: "Action",
      align: "right",
      render: (q) => (
        <IconButton
          label="Delete research question"
          tone="danger"
          onClick={() => setConfirmDeleteQ(q)}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </IconButton>
      ),
    },
  ];

  const historyRows = useMemo(
    () =>
      (selectedProject?.researchHistory ?? [])
        .map((h, idx) => ({ ...h, __idx: idx }))
        .reverse(),
    [selectedProject?.researchHistory]
  );

  const historyCols: DataColumn<(typeof historyRows)[number]>[] = [
    {
      key: "time",
      header: "Timestamp",
      render: (h) => (
        <span className="lg-meta lg-num">{formatDateTime(h.timestamp)}</span>
      ),
    },
    {
      key: "action",
      header: "Event",
      render: (h) => <span className="lg-code-id text-[11px] text-[var(--lg-text-secondary)]">{h.action}</span>,
    },
    {
      key: "summary",
      header: "Summary",
      render: (h) => <span className="text-[var(--lg-text-primary)]">{h.summary}</span>,
    },
    {
      key: "actor",
      header: "Actor",
      align: "right",
      render: (h) => <span className="lg-code-id text-[11px] text-[var(--lg-text-muted)]">{h.actor_email}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Research Projects"
        description="Manage isolated scientific projects, organize research questions, and work across literature, evidence, datasets, models, and reports."
        primaryAction={
          <PrimaryButton
            icon={<FolderPlus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => setCreateOpen(true)}
          >
            Create Research Project
          </PrimaryButton>
        }
      />

      <FeedbackBanners
        msg={msg}
        err={err}
        onClearMsg={() => setMsg(null)}
        onClearErr={() => setErr(null)}
      />

      {/* Project Directory */}
      <section className="space-y-3">
        <SectionHeader
          title={`All Projects (${filteredProjects.length})`}
          description="Select a project row to open its full scientific workspace."
        />
        <FilterBar>
          <div className="flex flex-wrap items-center gap-1.5">
            {(["all", "active", "archived"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`rounded-[var(--lg-radius-sm)] px-3 py-1.5 text-xs font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)] ${
                  statusFilter === s
                    ? "bg-[var(--lg-surface-sidebar)] text-[var(--lg-text-inverse)]"
                    : "text-[var(--lg-text-muted)] hover:bg-[var(--lg-hover-surface)] hover:text-[var(--lg-text-primary)]"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
          <SearchInput
            value={projectSearch}
            onChange={setProjectSearch}
            placeholder="Filter projects by title or objective..."
            ariaLabel="Filter research projects"
            className="w-full sm:w-72"
          />
        </FilterBar>

        <DataTable
          rows={filteredProjects}
          columns={projectCols}
          rowKey={(p) => p.id}
          pageSize={5}
          defaultSortKey="updated"
          defaultSortDir="desc"
          onRowClick={(p) => onSelectProject(p.id)}
          emptyTitle="No research projects found"
          emptyDescription="Create a new research project to start collecting papers, datasets, and hypotheses."
          emptyAction={
            <PrimaryButton onClick={() => setCreateOpen(true)}>
              Create Research Project
            </PrimaryButton>
          }
        />
      </section>

      {/* Active Project Workspace */}
      {selectedProject ? (
        <section className="space-y-4 pt-2">
          {/* Project Header Card */}
          <div className="lg-card p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="lg-section-title">{selectedProject.title}</h2>
                  <StatusIndicator
                    label={selectedProject.status}
                    tone={toneForStatus(selectedProject.status)}
                  />
                </div>
                <p className="lg-body">
                  {selectedProject.description || "No description provided."}
                </p>
                {selectedProject.researchObjective && (
                  <p className="lg-prose pt-1">
                    <span className="font-semibold text-[var(--lg-text-primary)]">Objective: </span>
                    {selectedProject.researchObjective}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <SecondaryButton
                  icon={<Pencil className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => setEditOpen(true)}
                >
                  Edit Project
                </SecondaryButton>
                <TertiaryButton
                  icon={
                    selectedProject.status === "archived" ? (
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                    )
                  }
                  onClick={() => setConfirmArchiveOpen(true)}
                >
                  {selectedProject.status === "archived" ? "Restore" : "Archive"}
                </TertiaryButton>
              </div>
            </div>

            {/* Logical Secondary Tabs */}
            <div
              role="tablist"
              aria-label="Project Workspace Sections"
              className="flex items-center gap-1 overflow-x-auto border-t border-[var(--lg-border-subtle)] pt-3"
            >
              {PROJECT_TABS.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    className={`shrink-0 rounded-[var(--lg-radius-sm)] px-3 py-1.5 text-xs font-medium transition-colors min-h-[34px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)] ${
                      isActive
                        ? "bg-[var(--lg-surface-sidebar)] text-[var(--lg-text-inverse)]"
                        : "text-[var(--lg-text-muted)] hover:bg-[var(--lg-hover-surface)] hover:text-[var(--lg-text-primary)]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Tab Content */}
          {activeTab === "overview" && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <MetricCard
                  label="Research Questions"
                  value={selectedProject.questions.length}
                  sublabel="Testable scientific inquiries"
                />
                <MetricCard
                  label="Independent Variables"
                  value={selectedProject.experimentSchema?.independent_variables?.length ?? 0}
                  sublabel="Configured experimental factors"
                  onClick={() => onNavigate("designer")}
                />
                <MetricCard
                  label="Dependent Targets"
                  value={selectedProject.experimentSchema?.dependent_variables?.length ?? 0}
                  sublabel="Measured response metrics"
                  onClick={() => onNavigate("designer")}
                />
                <MetricCard
                  label="Audit History Events"
                  value={(selectedProject.researchHistory ?? []).length}
                  sublabel={`Updated ${formatShortDate(selectedProject.updatedAt)}`}
                />
              </div>

              {/* Research Questions */}
              <div className="space-y-3">
                <SectionHeader
                  title={`Research Questions (${selectedProject.questions.length})`}
                  description="Define testable scientific questions to guide literature extraction and hypothesis generation."
                />
                <form
                  onSubmit={handleAddQuestion}
                  className="lg-card p-3.5 flex flex-wrap items-center gap-2.5"
                >
                  <input
                    value={newQuestion}
                    onChange={(e) => setNewQuestion(e.target.value)}
                    placeholder="Add a testable scientific question (min. 5 characters)..."
                    className="lg-input flex-1 min-w-[220px] px-3 py-2"
                  />
                  <select
                    aria-label="Question priority"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as "low" | "medium" | "high")}
                    className="lg-select px-2.5 py-2"
                  >
                    <option value="low">Low Priority</option>
                    <option value="medium">Medium Priority</option>
                    <option value="high">High Priority</option>
                  </select>
                  <PrimaryButton
                    type="submit"
                    loading={busy}
                    disabled={newQuestion.trim().length < 5}
                    icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Add Question
                  </PrimaryButton>
                </form>

                <DataTable
                  rows={selectedProject.questions}
                  columns={questionCols}
                  rowKey={(q) => q.id}
                  pageSize={6}
                  emptyTitle="No research questions defined"
                  emptyDescription="Add a testable scientific question above so Hypothesis Lab can link evidence to it."
                />
              </div>

              {/* Research Audit History */}
              <div className="space-y-3">
                <SectionHeader
                  title="Research Audit History"
                  description="Append-only provenance log of project configuration, literature, dataset, and model actions."
                />
                <DataTable
                  rows={historyRows}
                  columns={historyCols}
                  rowKey={(h) => `${h.timestamp}-${h.__idx}`}
                  pageSize={8}
                  emptyTitle="No audit history entries"
                  emptyDescription="Actions taken in this project are recorded here automatically."
                />
              </div>
            </div>
          )}

          {activeTab === "literature" && (
            <LiteratureView projectId={selectedProject.id} embedded />
          )}

          {activeTab === "evidence" && (
            <EvidenceView projectId={selectedProject.id} embedded />
          )}

          {activeTab === "hypotheses" && (
            <HypothesisView
              projectId={selectedProject.id}
              questions={selectedProject.questions}
              embedded
            />
          )}

          {activeTab === "experiments" && (
            <div className="space-y-4">
              <div className="lg-card p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="lg-card-title">Experimental Schema &amp; Workflow Controls</h3>
                  <p className="lg-secondary mt-0.5">
                    Configure independent/dependent variables and approve 15-node workflow gates in Experiment Designer.
                  </p>
                </div>
                <SecondaryButton
                  icon={<Compass className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => onNavigate("designer")}
                >
                  Open Experiment Designer
                </SecondaryButton>
              </div>
              <AnalysisView projectId={selectedProject.id} embedded sectionMode="experiments" />
            </div>
          )}

          {activeTab === "datasets" && (
            <AnalysisView projectId={selectedProject.id} embedded sectionMode="datasets" />
          )}

          {activeTab === "models" && (
            <ModelingView projectId={selectedProject.id} embedded />
          )}

          {activeTab === "optimization" && (
            <OptimizationView projectId={selectedProject.id} embedded />
          )}

          {activeTab === "reports" && (
            <ReportsView projectId={selectedProject.id} embedded />
          )}
        </section>
      ) : (
        <EmptyState
          title="No research project selected"
          description="Create or select a research project above to access its overview, literature, evidence, experiments, and optimization tabs."
          action={
            <PrimaryButton onClick={() => setCreateOpen(true)}>Create Research Project</PrimaryButton>
          }
        />
      )}

      {/* Create Project Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Research Project"
        description="Initialize an owner-scoped research project in Cloud SQL PostgreSQL."
      >
        <form onSubmit={handleCreate} className="space-y-3.5">
          <div className="space-y-1">
            <label className="lg-label">
              Project Title <span className="text-[var(--lg-error-text)]">*</span>
            </label>
            <input
              required
              minLength={2}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Aqueous Suzuki-Miyaura Catalysis Screening"
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">Short Description</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Scope, chemical system, or experimental campaign summary..."
              rows={2}
              className="lg-textarea w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">Primary Scientific Objective</label>
            <textarea
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              placeholder="Primary measurable target (e.g. Maximize isolated yield above 90% under mild temperature)..."
              rows={2}
              className="lg-textarea w-full px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <TertiaryButton onClick={() => setCreateOpen(false)}>Cancel</TertiaryButton>
            <PrimaryButton type="submit" loading={busy}>
              Create Project
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Edit Project Modal */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit Project Details"
        description="Update project metadata and primary research objective."
      >
        <form onSubmit={handleSaveProjectDetails} className="space-y-3.5">
          <div className="space-y-1">
            <label className="lg-label">
              Project Title <span className="text-[var(--lg-error-text)]">*</span>
            </label>
            <input
              required
              minLength={2}
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">Description</label>
            <textarea
              rows={2}
              value={editDescription}
              onChange={(e) => setEditDescription(e.target.value)}
              className="lg-textarea w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">Research Objective</label>
            <textarea
              rows={3}
              value={editObjective}
              onChange={(e) => setEditObjective(e.target.value)}
              className="lg-textarea w-full px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <TertiaryButton onClick={() => setEditOpen(false)}>Cancel</TertiaryButton>
            <PrimaryButton type="submit" loading={busy}>
              Save Changes
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Archive / Restore Confirmation */}
      <ConfirmationDialog
        open={confirmArchiveOpen}
        onClose={() => setConfirmArchiveOpen(false)}
        onConfirm={() => void handleToggleArchive()}
        title={
          selectedProject?.status === "archived"
            ? "Restore Research Project?"
            : "Archive Research Project?"
        }
        message={
          selectedProject?.status === "archived"
            ? `Restoring "${selectedProject?.title}" returns it to active status while preserving all papers, findings, datasets, and models.`
            : `Archiving "${selectedProject?.title}" marks it inactive in your workspace without deleting any scientific records.`
        }
        confirmLabel={selectedProject?.status === "archived" ? "Restore Project" : "Archive Project"}
        destructive={selectedProject?.status !== "archived"}
        loading={busy}
      />

      {/* Delete Question Confirmation */}
      <ConfirmationDialog
        open={Boolean(confirmDeleteQ)}
        onClose={() => setConfirmDeleteQ(null)}
        onConfirm={() => {
          if (confirmDeleteQ) void handleDeleteQuestion(confirmDeleteQ.id);
        }}
        title="Delete Research Question?"
        message={`Remove "${confirmDeleteQ?.questionText ?? ""}" from this project?`}
        confirmLabel="Delete Question"
        destructive
        loading={busy}
      />
    </div>
  );
}

interface SearchPaper {
  doi: string | null;
  title: string;
  authors: string[];
  abstract: string | null;
  journal: string | null;
  publication_year: number | null;
  source_provider: string;
  source_url: string | null;
  is_open_access: boolean;
  license: string | null;
  pdf_url: string | null;
}

export function LiteratureView({
  projectId,
  embedded = false,
}: {
  projectId: string;
  embedded?: boolean;
}) {
  const [query, setQuery] = useState("Suzuki-Miyaura cross-coupling aqueous surfactant");
  const [provider, setProvider] = useState<"both" | "openalex" | "crossref">("both");
  const [searchResults, setSearchResults] = useState<SearchPaper[]>([]);
  const [savedPapers, setSavedPapers] = useState<SavedPaperItem[]>([]);
  const [docJobs, setDocJobs] = useState<DocumentJobItem[]>([]);
  const [paperFilter, setPaperFilter] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfTitle, setPdfTitle] = useState("");
  const [pdfDoi, setPdfDoi] = useState("");
  const [inspectedPaper, setInspectedPaper] = useState<{
    title: string;
    authors: string[];
    journal: string | null;
    year: number | null;
    doi: string | null;
    provider: string;
    abstract: string | null;
    filename?: string | null;
    isOpenAccess: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function refreshProjectLit() {
    setLoading(true);
    try {
      const [pRes, jRes] = await Promise.all([
        authFetch(`/api/v1/projects/${projectId}/papers`),
        authFetch(`/api/v1/projects/${projectId}/documents/jobs`),
      ]);
      const pJson = (await pRes.json()) as { data?: SavedPaperItem[] };
      const jJson = (await jRes.json()) as { data?: DocumentJobItem[] };
      if (!pRes.ok) throw new Error(extractErrorMessage(pJson, "Unable to load saved papers."));
      if (!jRes.ok) throw new Error(extractErrorMessage(jJson, "Unable to load document jobs."));
      setSavedPapers(pJson.data ?? []);
      setDocJobs(jJson.data ?? []);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to load literature workspace.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setMsg(null);
    setErr(null);
    setInspectedPaper(null);
    void refreshProjectLit();
  }, [projectId]);

  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (query.trim().length < 2) return;
    setSearching(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch("/api/v1/literature/search", {
        method: "POST",
        body: JSON.stringify({ query, provider, limit: 10 }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Search failed."));
      const results = (json.data?.results ?? []) as SearchPaper[];
      setSearchResults(results);
      setMsg(`Retrieved ${results.length} deduplicated paper(s) from ${provider}.`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Search failed.");
    } finally {
      setSearching(false);
    }
  }

  async function handleSavePaper(paper: SearchPaper) {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/papers`, {
        method: "POST",
        body: JSON.stringify(paper),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Could not save paper."));
      await refreshProjectLit();
      if (json.data?.duplicate) {
        setMsg(`"${paper.title.slice(0, 50)}" is already saved in this project.`);
      } else {
        setMsg(`Saved "${paper.title.slice(0, 50)}" to project.`);
      }
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadPdf(e: FormEvent) {
    e.preventDefault();
    if (!pdfFile) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const bytes = new Uint8Array(await pdfFile.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const base64 = btoa(bin);
      const res = await authFetch(`/api/v1/projects/${projectId}/documents/upload`, {
        method: "POST",
        body: JSON.stringify({
          filename: pdfFile.name,
          title: pdfTitle || pdfFile.name.replace(/\.pdf$/i, ""),
          doi: pdfDoi.trim() || undefined,
          file_base64: base64,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "PDF upload failed."));
      setPdfFile(null);
      setPdfTitle("");
      setPdfDoi("");
      setUploadOpen(false);
      await refreshProjectLit();
      if (json.data?.duplicate) {
        setMsg(`This exact PDF was already uploaded (${json.data.findings_count} existing finding(s)).`);
      } else if (json.data?.job?.status === "failed") {
        setErr(
          json.data?.job?.errorDetail?.message ??
            "PDF parsed, but AI finding extraction failed. Check server configuration."
        );
      } else {
        setMsg(
          `PDF processed cleanly. Extracted ${json.data.findings_count} grounded finding(s) — verify them in Evidence Explorer.`
        );
      }
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "PDF processing failed.");
    } finally {
      setBusy(false);
    }
  }

  function isPaperSaved(p: SearchPaper): boolean {
    const normDoi = p.doi?.toLowerCase().trim() ?? null;
    const normTitle = p.title.toLowerCase().trim();
    return savedPapers.some(
      (sp) =>
        (normDoi && sp.doi && sp.doi.toLowerCase().trim() === normDoi) ||
        sp.title.toLowerCase().trim() === normTitle
    );
  }

  const filteredSavedPapers = useMemo(() => {
    const q = paperFilter.trim().toLowerCase();
    if (!q) return savedPapers;
    return savedPapers.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        (p.doi ?? "").toLowerCase().includes(q) ||
        (p.filename ?? "").toLowerCase().includes(q) ||
        p.authors.join(" ").toLowerCase().includes(q)
    );
  }, [savedPapers, paperFilter]);

  const searchCols: DataColumn<SearchPaper>[] = [
    {
      key: "title",
      header: "Paper Title & Authors",
      sortValue: (p) => p.title,
      render: (p) => (
        <div className="max-w-md space-y-0.5">
          <div className="text-[13.5px] font-semibold leading-[1.4] text-[var(--lg-text-primary)]">{p.title}</div>
          <div className="lg-secondary">
            {p.authors.slice(0, 4).join(", ") || "Unknown authors"}
            {p.journal ? ` · ${p.journal}` : ""}
          </div>
        </div>
      ),
    },
    {
      key: "provider",
      header: "Source / Year",
      sortValue: (p) => p.publication_year ?? 0,
      render: (p) => (
        <span className="lg-num text-xs text-[var(--lg-text-secondary)]">
          {p.source_provider} {p.publication_year ? `(${p.publication_year})` : ""}
        </span>
      ),
    },
    {
      key: "doi",
      header: "DOI & Access",
      render: (p) => (
        <div className="space-y-0.5">
          <div className="lg-code-id text-[11px] text-[var(--lg-text-muted)]">{p.doi ?? "No DOI"}</div>
          {p.is_open_access && <StatusIndicator label="open access" tone="success" />}
        </div>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      render: (p) => {
        const saved = isPaperSaved(p);
        return (
          <div className="inline-flex items-center gap-1.5">
            <IconButton
              label="Inspect paper details"
              onClick={() =>
                setInspectedPaper({
                  title: p.title,
                  authors: p.authors,
                  journal: p.journal,
                  year: p.publication_year,
                  doi: p.doi,
                  provider: p.source_provider,
                  abstract: p.abstract,
                  isOpenAccess: p.is_open_access,
                })
              }
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <SecondaryButton
              disabled={saved || busy}
              onClick={() => void handleSavePaper(p)}
            >
              {saved ? "Saved" : "Save to Project"}
            </SecondaryButton>
          </div>
        );
      },
    },
  ];

  const savedCols: DataColumn<SavedPaperItem>[] = [
    {
      key: "title",
      header: "Saved Paper",
      sortValue: (p) => p.title,
      render: (p) => (
        <div className="max-w-md space-y-0.5">
          <div className="text-[13.5px] font-semibold leading-[1.4] text-[var(--lg-text-primary)]">{p.title}</div>
          <div className="lg-secondary">
            {p.authors.slice(0, 4).join(", ") || "Saved entry"}
            {p.journal ? ` · ${p.journal}` : ""}
          </div>
        </div>
      ),
    },
    {
      key: "source",
      header: "Provider / Year",
      sortValue: (p) => p.publicationYear ?? 0,
      render: (p) => (
        <span className="lg-num text-xs text-[var(--lg-text-secondary)]">
          {p.sourceProvider} {p.publicationYear ? `(${p.publicationYear})` : ""}
        </span>
      ),
    },
    {
      key: "doi",
      header: "DOI",
      render: (p) => <span className="lg-code-id text-[11px] text-[var(--lg-text-muted)]">{p.doi ?? "—"}</span>,
    },
    {
      key: "pdf",
      header: "PDF Attachment",
      render: (p) =>
        p.filename ? (
          <span className="lg-code-id text-[11px] text-[var(--lg-success-text)]">{p.filename}</span>
        ) : (
          <span className="text-xs text-[var(--lg-text-muted)]">Metadata only</span>
        ),
    },
    {
      key: "added",
      header: "Added",
      align: "right",
      sortValue: (p) => new Date(p.createdAt).getTime(),
      render: (p) => (
        <span className="lg-meta lg-num">{formatShortDate(p.createdAt)}</span>
      ),
    },
    {
      key: "inspect",
      header: "Inspect",
      align: "right",
      render: (p) => (
        <IconButton
          label="Inspect saved paper"
          onClick={() =>
            setInspectedPaper({
              title: p.title,
              authors: p.authors,
              journal: p.journal,
              year: p.publicationYear,
              doi: p.doi,
              provider: p.sourceProvider,
              abstract: p.abstract,
              filename: p.filename,
              isOpenAccess: p.isOpenAccess,
            })
          }
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
        </IconButton>
      ),
    },
  ];

  const jobCols: DataColumn<DocumentJobItem>[] = [
    {
      key: "file",
      header: "PDF Filename",
      sortValue: (j) => j.filename,
      render: (j) => (
        <div>
          <div className="font-medium text-[var(--lg-text-primary)]">{j.filename}</div>
          {j.errorDetail?.message && (
            <div className="lg-helper text-[var(--lg-error-text)] mt-0.5">{j.errorDetail.message}</div>
          )}
        </div>
      ),
    },
    {
      key: "size",
      header: "Size",
      align: "right",
      sortValue: (j) => j.fileSizeBytes,
      render: (j) => `${(j.fileSizeBytes / 1024).toFixed(1)} KB`,
    },
    {
      key: "progress",
      header: "Progress",
      align: "right",
      sortValue: (j) => j.progressPct,
      render: (j) => `${j.progressPct}%`,
    },
    {
      key: "status",
      header: "Status",
      sortValue: (j) => j.status,
      render: (j) => <StatusIndicator label={j.status} tone={toneForStatus(j.status)} />,
    },
    {
      key: "updated",
      header: "Updated",
      align: "right",
      sortValue: (j) => new Date(j.updatedAt).getTime(),
      render: (j) => (
        <span className="lg-meta lg-num">{formatDateTime(j.updatedAt)}</span>
      ),
    },
  ];

  const headerActions = (
    <PrimaryButton
      icon={<FileUp className="h-4 w-4" aria-hidden="true" />}
      onClick={() => setUploadOpen(true)}
    >
      Upload Research Paper
    </PrimaryButton>
  );

  return (
    <div className="space-y-6">
      {!embedded ? (
        <PageHeader
          title="Literature Explorer"
          description="Search OpenAlex and Crossref metadata, save papers to your project, and ingest digital PDFs for grounded finding extraction."
          secondaryActions={
            <SecondaryButton
              icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => void refreshProjectLit()}
              loading={loading}
            >
              Refresh
            </SecondaryButton>
          }
          primaryAction={headerActions}
        />
      ) : (
        <SectionHeader
          title="Literature Explorer & PDF Ingestion"
          actions={
            <>
              <SecondaryButton
                icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => void refreshProjectLit()}
                loading={loading}
              >
                Refresh
              </SecondaryButton>
              {headerActions}
            </>
          }
        />
      )}

      <FeedbackBanners
        msg={msg}
        err={err}
        onClearMsg={() => setMsg(null)}
        onClearErr={() => setErr(null)}
      />

      {/* OpenAlex & Crossref Search */}
      <form
        onSubmit={handleSearch}
        className="lg-card p-5 space-y-3"
      >
        <SectionHeader
          level="card"
          title="OpenAlex & Crossref Discovery"
          description="Queries live bibliographic APIs and deduplicates matches by normalized DOI or title."
        />
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Topic, catalyst, compound, DOI, or author..."
            className="lg-input flex-1 min-w-[240px] px-3 py-2"
          />
          <select
            aria-label="Literature search provider"
            value={provider}
            onChange={(e) => setProvider(e.target.value as "both" | "openalex" | "crossref")}
            className="lg-select px-2.5 py-2"
          >
            <option value="both">OpenAlex + Crossref</option>
            <option value="openalex">OpenAlex only</option>
            <option value="crossref">Crossref only</option>
          </select>
          <SecondaryButton
            type="submit"
            loading={searching}
            icon={<Search className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            Search Literature
          </SecondaryButton>
        </div>
      </form>

      {/* Search Results Table */}
      {searchResults.length > 0 && (
        <section className="space-y-3">
          <SectionHeader title={`Discovery Results (${searchResults.length})`} />
          <DataTable
            rows={searchResults}
            columns={searchCols}
            rowKey={(p) => p.doi ?? p.title}
            pageSize={8}
          />
        </section>
      )}

      {/* Saved Project Papers Table */}
      <section className="space-y-3">
        <SectionHeader
          title={`Saved Project Papers (${savedPapers.length})`}
          description="Papers linked to this project; abstracts are automatically chunked for Evidence Explorer."
        />
        <FilterBar>
          <span className="text-[var(--lg-text-secondary)] flex items-center gap-1.5">
            <BookOpen className="h-3.5 w-3.5 text-[var(--lg-accent-primary)]" aria-hidden="true" />
            <span>Showing {filteredSavedPapers.length} linked paper(s)</span>
          </span>
          <SearchInput
            value={paperFilter}
            onChange={setPaperFilter}
            placeholder="Filter saved papers by title, DOI, or filename..."
            ariaLabel="Filter saved papers"
            className="w-full sm:w-72"
          />
        </FilterBar>
        <DataTable
          rows={filteredSavedPapers}
          columns={savedCols}
          rowKey={(p) => p.paperId}
          loading={loading}
          pageSize={8}
          defaultSortKey="added"
          defaultSortDir="desc"
          onRowClick={(p) =>
            setInspectedPaper({
              title: p.title,
              authors: p.authors,
              journal: p.journal,
              year: p.publicationYear,
              doi: p.doi,
              provider: p.sourceProvider,
              abstract: p.abstract,
              filename: p.filename,
              isOpenAccess: p.isOpenAccess,
            })
          }
          emptyTitle="No papers saved in this project"
          emptyDescription="Search OpenAlex/Crossref above or upload a digital research PDF to populate your project library."
          emptyAction={
            <PrimaryButton onClick={() => setUploadOpen(true)}>Upload Research Paper</PrimaryButton>
          }
        />
      </section>

      {/* Document Processing Jobs Table */}
      <section className="space-y-3">
        <SectionHeader
          title={`PDF Extraction Jobs (${docJobs.length})`}
          description="Tracks digital PDF parsing (pdfjs-dist) and Gemini structured finding extraction."
        />
        <DataTable
          rows={docJobs}
          columns={jobCols}
          rowKey={(j) => j.id}
          loading={loading}
          pageSize={6}
          emptyTitle="No PDF extraction jobs yet"
          emptyDescription="Upload a digital PDF paper (up to 15 MB) to extract verbatim page-cited findings."
        />
      </section>

      {/* Upload Research Paper Modal */}
      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload Research Paper (Digital PDF)"
        description="Parses embedded PDF text via pdfjs-dist (up to 15 MB) and extracts page-cited scientific findings."
      >
        <form onSubmit={handleUploadPdf} className="space-y-3.5">
          <div className="space-y-1">
            <label className="lg-label">
              Digital PDF File <span className="text-[var(--lg-error-text)]">*</span>
            </label>
            <input
              required
              type="file"
              accept="application/pdf"
              onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)}
              className="lg-file-input w-full px-3 py-2"
            />
            <p className="lg-helper">
              Scanned image-only PDFs without embedded text cannot be OCR-extracted here.
            </p>
          </div>
          <div className="space-y-1">
            <label className="lg-label">Paper Title Override (Optional)</label>
            <input
              type="text"
              value={pdfTitle}
              onChange={(e) => setPdfTitle(e.target.value)}
              placeholder="Defaults to PDF filename if left blank"
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">DOI (Optional)</label>
            <input
              type="text"
              value={pdfDoi}
              onChange={(e) => setPdfDoi(e.target.value)}
              placeholder="e.g. 10.1021/jacs.0c00001"
              className="lg-input w-full px-3 py-2 font-mono"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <TertiaryButton onClick={() => setUploadOpen(false)}>Cancel</TertiaryButton>
            <PrimaryButton type="submit" loading={busy} disabled={!pdfFile}>
              Upload &amp; Extract Findings
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Paper Detail Drawer */}
      <DetailDrawer
        open={Boolean(inspectedPaper)}
        onClose={() => setInspectedPaper(null)}
        title={inspectedPaper?.title ?? "Paper Details"}
        subtitle={
          inspectedPaper
            ? `${inspectedPaper.provider}${inspectedPaper.year ? ` · ${inspectedPaper.year}` : ""}${
                inspectedPaper.doi ? ` · ${inspectedPaper.doi}` : ""
              }`
            : undefined
        }
        footer={
          <SecondaryButton onClick={() => setInspectedPaper(null)}>Close</SecondaryButton>
        }
      >
        {inspectedPaper && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusIndicator
                label={inspectedPaper.isOpenAccess ? "open access" : "metadata"}
                tone={inspectedPaper.isOpenAccess ? "success" : "neutral"}
              />
              {inspectedPaper.filename && (
                <span className="lg-code-id text-[11px] text-[var(--lg-text-secondary)]">
                  File: {inspectedPaper.filename}
                </span>
              )}
            </div>
            <div>
              <div className="lg-label mb-1">Authors</div>
              <p className="lg-body">
                {inspectedPaper.authors.length > 0 ? inspectedPaper.authors.join(", ") : "Not listed"}
              </p>
            </div>
            {inspectedPaper.journal && (
              <div>
                <div className="lg-label mb-1">Journal / Venue</div>
                <p className="lg-body">{inspectedPaper.journal}</p>
              </div>
            )}
            <div>
              <div className="lg-label mb-1">Abstract</div>
              <p className="lg-prose whitespace-pre-wrap">
                {inspectedPaper.abstract || "No abstract metadata returned by provider."}
              </p>
            </div>
          </div>
        )}
      </DetailDrawer>
    </div>
  );
}
