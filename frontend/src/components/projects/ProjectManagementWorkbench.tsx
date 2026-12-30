"use client";

import { useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, FolderPlus } from "lucide-react";
import {
  ApiClientError,
  archiveProject,
  createProject,
  createQuestion,
  deleteQuestion,
  getProject,
  listProjects,
  restoreProject,
  updateProject,
  updateProjectSchema,
  updateQuestion,
  type ExperimentSchemaConfig,
  type ProjectStatus,
  type QuestionStatus,
  type ResearchProjectData,
} from "@/lib/api-client";
import { ExperimentSchemaEditor } from "./ExperimentSchemaEditor";
import { ObjectiveAndQuestionsEditor } from "./ObjectiveAndQuestionsEditor";
import { ProjectHistoryTimeline } from "./ProjectHistoryTimeline";
import { LiteratureExplorer } from "../literature/LiteratureExplorer";
import { DocumentExtractionWorkbench } from "../documents/DocumentExtractionWorkbench";
import { EvidenceExplorer } from "../retrieval/EvidenceExplorer";
import { ChemicalIntelligenceViewer } from "../chemistry/ChemicalIntelligenceViewer";
import { HypothesisLab } from "../hypotheses/HypothesisLab";
import { ExperimentalDataWorkbench } from "../datasets/ExperimentalDataWorkbench";
import { OptimizationWorkbench } from "../optimization/OptimizationWorkbench";
import { WorkflowReportWorkbench } from "../workflow/WorkflowReportWorkbench";

interface ProjectManagementWorkbenchProps {
  apiBaseUrl: string;
  accessToken: string;
  currentUserId: string;
  initialProjects: ResearchProjectData[];
  onProjectsUpdated?: (nextProjects: ResearchProjectData[], selectedProjectId: string | null) => void;
}

type WorkbenchTab =
  | "metadata"
  | "objectives"
  | "schema"
  | "literature"
  | "documents"
  | "evidence"
  | "chemistry"
  | "hypotheses"
  | "datasets"
  | "optimization"
  | "workflow"
  | "history";

export function ProjectManagementWorkbench({
  apiBaseUrl,
  accessToken,
  currentUserId,
  initialProjects,
  onProjectsUpdated,
}: ProjectManagementWorkbenchProps) {
  const [projects, setProjects] = useState<ResearchProjectData[]>(initialProjects);
  const [statusFilter, setStatusFilter] = useState<"active" | "archived" | "all">("active");
  const [selectedId, setSelectedId] = useState<string | null>(initialProjects[0]?.id ?? null);
  const [activeTab, setActiveTab] = useState<WorkbenchTab>("objectives");
  const [showCreateForm, setShowCreateForm] = useState(initialProjects.length === 0);

  const [newTitle, setNewTitle] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newDomain, setNewDomain] = useState("chemistry");
  const [newDescription, setNewDescription] = useState("");
  const [newObjective, setNewObjective] = useState("");
  const [newVisibility, setNewVisibility] = useState<"private" | "shared" | "public">("private");

  const [editTitle, setEditTitle] = useState("");
  const [editDomain, setEditDomain] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editVisibility, setEditVisibility] = useState<"private" | "shared" | "public">("private");
  const [editClassification, setEditClassification] = useState<"public" | "internal" | "confidential">("internal");

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedProject = projects.find((p) => p.id === selectedId) ?? null;
  const isOwner = selectedProject ? selectedProject.owner_id === currentUserId : false;

  function syncEditDrafts(proj: ResearchProjectData) {
    setEditTitle(proj.title);
    setEditDomain(proj.domain);
    setEditDescription(proj.description ?? "");
    setEditVisibility(proj.visibility);
    setEditClassification(proj.data_classification);
  }

  async function refreshProjects(filterOverride?: "active" | "archived" | "all", selectProjectId?: string) {
    const filterToUse = filterOverride ?? statusFilter;
    const res = await listProjects({
      baseUrl: apiBaseUrl,
      accessToken,
      status: filterToUse,
    });
    setProjects(res.data);
    const nextSelected =
      selectProjectId && res.data.some((p) => p.id === selectProjectId)
        ? selectProjectId
        : res.data[0]?.id ?? null;
    setSelectedId(nextSelected);
    onProjectsUpdated?.(res.data, nextSelected);
    const found = res.data.find((p) => p.id === nextSelected);
    if (found) syncEditDrafts(found);
  }

  async function handleFilterChange(nextFilter: "active" | "archived" | "all") {
    setStatusFilter(nextFilter);
    setBusy(true);
    setErrorMsg(null);
    try {
      await refreshProjects(nextFilter, selectedId ?? undefined);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to load projects.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectProject(proj: ResearchProjectData) {
    setSelectedId(proj.id);
    onProjectsUpdated?.(projects, proj.id);
    syncEditDrafts(proj);
    setNotice(null);
    setErrorMsg(null);
    try {
      const detail = await getProject(proj.id, { baseUrl: apiBaseUrl, accessToken });
      const nextList = projects.map((p) => (p.id === proj.id ? detail.data : p));
      setProjects(nextList);
      onProjectsUpdated?.(nextList, detail.data.id);
      syncEditDrafts(detail.data);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Could not load project details.");
    }
  }

  async function handleCreateProject(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const created = await createProject(
        {
          title: newTitle,
          slug: newSlug,
          domain: newDomain || "chemistry",
          description: newDescription.trim() || null,
          research_objective: newObjective.trim() || null,
          visibility: newVisibility,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setNewTitle("");
      setNewSlug("");
      setNewDescription("");
      setNewObjective("");
      setShowCreateForm(false);
      await refreshProjects(statusFilter === "archived" ? "all" : statusFilter, created.data.id);
      setNotice(`Created project '${created.data.title}'.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to create project.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveMetadata(e: FormEvent) {
    e.preventDefault();
    if (!selectedProject) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const updated = await updateProject(
        selectedProject.id,
        {
          title: editTitle,
          domain: editDomain,
          description: editDescription.trim() || null,
          visibility: editVisibility,
          data_classification: editClassification,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setProjects((prev) => prev.map((p) => (p.id === updated.data.id ? updated.data : p)));
      setNotice("Project metadata updated.");
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to update project.");
    } finally {
      setBusy(false);
    }
  }

  async function handleArchiveToggle(targetStatus: ProjectStatus) {
    if (!selectedProject) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res =
        targetStatus === "archived"
          ? await archiveProject(selectedProject.id, { baseUrl: apiBaseUrl, accessToken })
          : await restoreProject(selectedProject.id, { baseUrl: apiBaseUrl, accessToken });
      await refreshProjects(statusFilter, res.data.id);
      setNotice(
        targetStatus === "archived"
          ? `Archived project '${res.data.title}'.`
          : `Restored project '${res.data.title}' to active.`
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Archive operation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveObjective(objective: string | null) {
    if (!selectedProject) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await updateProject(
        selectedProject.id,
        { research_objective: objective },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setProjects((prev) => prev.map((p) => (p.id === res.data.id ? res.data : p)));
      setNotice("Research objective saved.");
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to save objective.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSchema(nextSchema: ExperimentSchemaConfig) {
    if (!selectedProject) return;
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
      setProjects((prev) => prev.map((p) => (p.id === res.data.id ? res.data : p)));
      setNotice("Experiment schema and constraints saved.");
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Schema update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateQuestion(payload: {
    question_text: string;
    objective: string | null;
    rationale: string | null;
    target_metric: string | null;
    priority: number;
  }) {
    if (!selectedProject) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await createQuestion(selectedProject.id, payload, { baseUrl: apiBaseUrl, accessToken });
      const detail = await getProject(selectedProject.id, { baseUrl: apiBaseUrl, accessToken });
      setProjects((prev) => prev.map((p) => (p.id === detail.data.id ? detail.data : p)));
      setNotice("Research question added.");
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to add question.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateQuestionStatus(questionId: string, nextStatus: QuestionStatus) {
    if (!selectedProject) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateQuestion(
        selectedProject.id,
        questionId,
        { status: nextStatus },
        { baseUrl: apiBaseUrl, accessToken }
      );
      const detail = await getProject(selectedProject.id, { baseUrl: apiBaseUrl, accessToken });
      setProjects((prev) => prev.map((p) => (p.id === detail.data.id ? detail.data : p)));
      setNotice(`Question marked as ${nextStatus}.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to update question.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteQuestion(questionId: string) {
    if (!selectedProject) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await deleteQuestion(selectedProject.id, questionId, { baseUrl: apiBaseUrl, accessToken });
      const detail = await getProject(selectedProject.id, { baseUrl: apiBaseUrl, accessToken });
      setProjects((prev) => prev.map((p) => (p.id === detail.data.id ? detail.data : p)));
      setNotice("Research question removed.");
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to delete question.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 text-xs font-medium">
          {(["active", "archived", "all"] as const).map((statusKey) => (
            <button
              key={statusKey}
              type="button"
              onClick={() => handleFilterChange(statusKey)}
              className={`rounded-md px-3 py-1 transition-colors ${
                statusFilter === statusKey
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {statusKey === "active"
                ? "Active Projects"
                : statusKey === "archived"
                  ? "Archived"
                  : "All Projects"}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
        >
          <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
          {showCreateForm ? "Close Creation Form" : "New Research Project"}
        </button>
      </div>

      {showCreateForm && (
        <form
          onSubmit={handleCreateProject}
          className="rounded-lg border border-slate-200 bg-slate-50 p-5 space-y-4"
        >
          <h3 className="text-sm font-semibold text-slate-900">Create Research Project</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Title</span>
              <input
                type="text"
                required
                minLength={3}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Project title"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Slug</span>
              <input
                type="text"
                required
                minLength={3}
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
                placeholder="project-slug"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Scientific Domain</span>
              <input
                type="text"
                required
                minLength={2}
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                placeholder="e.g. catalysis, electrochemistry, biology"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Visibility</span>
              <select
                value={newVisibility}
                onChange={(e) => setNewVisibility(e.target.value as "private" | "shared" | "public")}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              >
                <option value="private">private</option>
                <option value="shared">shared</option>
                <option value="public">public</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Description (optional)</span>
              <input
                type="text"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Scope and experimental system summary"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Research Objective (optional)</span>
              <input
                type="text"
                value={newObjective}
                onChange={(e) => setNewObjective(e.target.value)}
                placeholder="Primary measurable objective"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[#2563EB] px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              Create Project
            </button>
          </div>
        </form>
      )}

      {notice && <p className="text-xs text-emerald-700">{notice}</p>}
      {errorMsg && <p className="font-mono text-xs text-red-700">{errorMsg}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-4 rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
          <div className="px-4 py-3 bg-slate-50 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900">Project Dashboard</span>
            <span className="font-mono text-slate-500 tabular-nums">{projects.length} shown</span>
          </div>
          {projects.length === 0 ? (
            <div className="p-4 text-xs text-slate-500">
              No projects match this filter.
            </div>
          ) : (
            projects.map((proj) => {
              const active = proj.id === selectedId;
              const varCount =
                proj.experiment_schema.independent_variables.length +
                proj.experiment_schema.dependent_variables.length;
              return (
                <button
                  key={proj.id}
                  type="button"
                  onClick={() => handleSelectProject(proj)}
                  className={`w-full text-left px-4 py-3 space-y-1 transition-colors ${
                    active ? "bg-blue-50/70" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900 truncate">{proj.title}</span>
                    <span className="font-mono text-slate-500 shrink-0">{proj.status}</span>
                  </div>
                  <div className="font-mono text-xs text-slate-500 truncate">
                    {proj.slug} · {proj.domain}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {varCount} variables · {proj.questions.length} questions · {proj.visibility}
                  </div>
                </button>
              );
            })
          )}
        </aside>

        <div className="lg:col-span-8 space-y-5">
          {!selectedProject ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-xs text-slate-500">
              Select or create a research project to configure objectives, research questions,
              variable schemas, and experimental constraints.
            </div>
          ) : (
            <>
              <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-xs text-slate-500">
                      <span className="font-mono">{selectedProject.slug}</span> ·{" "}
                      {selectedProject.domain} · {selectedProject.status}
                    </div>
                    <h3 className="text-lg font-semibold text-slate-900">
                      {selectedProject.title}
                    </h3>
                  </div>

                  {isOwner && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        handleArchiveToggle(
                          selectedProject.status === "active" ? "archived" : "active"
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {selectedProject.status === "active" ? (
                        <>
                          <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                          Archive Project
                        </>
                      ) : (
                        <>
                          <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
                          Restore Project
                        </>
                      )}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1 border-t border-slate-100 pt-3 text-xs font-medium">
                  {(
                    [
                      ["objectives", "Objectives & Questions"],
                      ["schema", "Variables & Constraints"],
                      ["literature", "Literature Explorer"],
                      ["documents", "PDF Extraction"],
                      ["evidence", "Evidence Explorer"],
                      ["chemistry", "Chemical Intelligence"],
                      ["hypotheses", "Hypothesis Lab"],
                      ["datasets", "Experimental Data"],
                      ["optimization", "Modeling & Optimization"],
                      ["workflow", "Workflow & Reports"],
                      ["metadata", "Project Configuration"],
                      ["history", "Research History"],
                    ] as const
                  ).map(([tabKey, label]) => (
                    <button
                      key={tabKey}
                      type="button"
                      onClick={() => setActiveTab(tabKey)}
                      className={`rounded-md px-3 py-1.5 transition-colors ${
                        activeTab === tabKey
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {activeTab === "objectives" && (
                <ObjectiveAndQuestionsEditor
                  researchObjective={selectedProject.research_objective}
                  questions={selectedProject.questions}
                  schema={selectedProject.experiment_schema}
                  isReadOnly={!isOwner}
                  isSaving={busy}
                  onSaveObjective={handleSaveObjective}
                  onCreateQuestion={handleCreateQuestion}
                  onUpdateQuestionStatus={handleUpdateQuestionStatus}
                  onDeleteQuestion={handleDeleteQuestion}
                />
              )}

              {activeTab === "schema" && (
                <ExperimentSchemaEditor
                  schema={selectedProject.experiment_schema}
                  isReadOnly={!isOwner}
                  isSaving={busy}
                  onSaveSchema={handleSaveSchema}
                />
              )}

              {activeTab === "literature" && (
                <LiteratureExplorer
                  apiBaseUrl={apiBaseUrl}
                  accessToken={accessToken}
                  projectId={selectedProject.id}
                  isReadOnly={!isOwner}
                />
              )}

              {activeTab === "documents" && (
                <DocumentExtractionWorkbench
                  apiBaseUrl={apiBaseUrl}
                  accessToken={accessToken}
                  projectId={selectedProject.id}
                  isReadOnly={!isOwner}
                />
              )}

              {activeTab === "evidence" && (
                <EvidenceExplorer
                  apiBaseUrl={apiBaseUrl}
                  accessToken={accessToken}
                  projectId={selectedProject.id}
                  isReadOnly={!isOwner}
                />
              )}

              {activeTab === "chemistry" && (
                <ChemicalIntelligenceViewer
                  apiBaseUrl={apiBaseUrl}
                  accessToken={accessToken}
                  projectId={selectedProject.id}
                  isReadOnly={!isOwner}
                />
              )}

              {activeTab === "hypotheses" && (
                <HypothesisLab
                  apiBaseUrl={apiBaseUrl}
                  accessToken={accessToken}
                  projectId={selectedProject.id}
                  questions={selectedProject.questions}
                  isReadOnly={!isOwner}
                />
              )}

              {activeTab === "datasets" && (
                <ExperimentalDataWorkbench
                  apiBaseUrl={apiBaseUrl}
                  accessToken={accessToken}
                  projectId={selectedProject.id}
                  experimentSchema={selectedProject.experiment_schema}
                  isReadOnly={!isOwner}
                />
              )}

              {activeTab === "optimization" && (
                <OptimizationWorkbench
                  apiBaseUrl={apiBaseUrl}
                  accessToken={accessToken}
                  projectId={selectedProject.id}
                  experimentSchema={selectedProject.experiment_schema}
                  isReadOnly={!isOwner}
                />
              )}

              {activeTab === "workflow" && (
                <WorkflowReportWorkbench
                  apiBaseUrl={apiBaseUrl}
                  accessToken={accessToken}
                  projectId={selectedProject.id}
                  isReadOnly={!isOwner}
                />
              )}

              {activeTab === "metadata" && (
                <form
                  onSubmit={handleSaveMetadata}
                  className="rounded-lg border border-slate-200 bg-white p-5 space-y-4 text-xs"
                >
                  <h4 className="text-sm font-semibold text-slate-900">
                    Project Metadata &amp; Governance
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Title</span>
                      <input
                        type="text"
                        required
                        minLength={3}
                        disabled={!isOwner}
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900 disabled:bg-slate-50"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Scientific Domain</span>
                      <input
                        type="text"
                        required
                        minLength={2}
                        disabled={!isOwner}
                        value={editDomain}
                        onChange={(e) => setEditDomain(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900 disabled:bg-slate-50"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Visibility</span>
                      <select
                        disabled={!isOwner}
                        value={editVisibility}
                        onChange={(e) =>
                          setEditVisibility(e.target.value as "private" | "shared" | "public")
                        }
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900 disabled:bg-slate-50"
                      >
                        <option value="private">private</option>
                        <option value="shared">shared</option>
                        <option value="public">public</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Data Classification</span>
                      <select
                        disabled={!isOwner}
                        value={editClassification}
                        onChange={(e) =>
                          setEditClassification(
                            e.target.value as "public" | "internal" | "confidential"
                          )
                        }
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900 disabled:bg-slate-50"
                      >
                        <option value="public">public</option>
                        <option value="internal">internal</option>
                        <option value="confidential">confidential</option>
                      </select>
                    </label>
                  </div>
                  <label className="block space-y-1">
                    <span className="font-medium text-slate-700">Description</span>
                    <textarea
                      rows={3}
                      disabled={!isOwner}
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900 disabled:bg-slate-50"
                    />
                  </label>
                  {isOwner && (
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded-md bg-[#2563EB] px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                      >
                        Save Configuration
                      </button>
                    </div>
                  )}
                </form>
              )}

              {activeTab === "history" && (
                <ProjectHistoryTimeline entries={selectedProject.research_history} />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
