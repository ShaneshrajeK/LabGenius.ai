"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Check,
  Download,
  FileText,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import {
  ApiClientError,
  buildResearchReportExportPath,
  cancelWorkflowJob,
  generateProjectResearchReport,
  listDatasets,
  listProjectResearchReports,
  listWorkflowJobs,
  pauseWorkflowJob,
  resumeWorkflowJob,
  retryWorkflowJob,
  startResearchWorkflow,
  submitWorkflowApproval,
  type DatasetRecord,
  type ResearchReportRecord,
  type WorkflowApprovalQueueItem,
  type WorkflowJobRecord,
} from "@/lib/api-client";

interface WorkflowReportWorkbenchProps {
  apiBaseUrl: string;
  accessToken: string;
  projectId: string;
  isReadOnly: boolean;
  viewMode?: "all" | "workflow" | "reports";
}

const WORKFLOW_NODES: ReadonlyArray<{ id: string; label: string }> = [
  { id: "research_input_validation", label: "1. Research Input Validation" },
  { id: "literature_discovery", label: "2. Literature Discovery" },
  { id: "document_processing", label: "3. Document Processing" },
  { id: "scientific_information_extraction", label: "4. Scientific Information Extraction" },
  { id: "evidence_validation", label: "5. Evidence Validation" },
  { id: "context_construction", label: "6. Context Construction" },
  { id: "hypothesis_generation", label: "7. Hypothesis Generation" },
  { id: "human_approval", label: "8. Human Approval" },
  { id: "experimental_dataset_loading", label: "9. Experimental Dataset Loading" },
  { id: "data_validation", label: "10. Data Validation" },
  { id: "model_training", label: "11. Model Training" },
  { id: "experiment_optimization", label: "12. Experiment Optimization" },
  { id: "recommendation_review", label: "13. Recommendation Review" },
  { id: "result_ingestion", label: "14. Result Ingestion" },
  { id: "report_generation", label: "15. Report Generation" },
];

export function WorkflowReportWorkbench({
  apiBaseUrl,
  accessToken,
  projectId,
  isReadOnly,
  viewMode = "all",
}: WorkflowReportWorkbenchProps) {
  const [jobs, setJobs] = useState<WorkflowJobRecord[]>([]);
  const [reports, setReports] = useState<ResearchReportRecord[]>([]);
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);

  const [idempotencyKey, setIdempotencyKey] = useState(`wf-${projectId.slice(0, 8)}-run-01`);
  const [selectedDatasetVersionId, setSelectedDatasetVersionId] = useState<string>("");
  const [budgetIters, setBudgetIters] = useState<number>(3);
  const [xi, setXi] = useState<number>(0.01);
  const [maxNodesPerStep, setMaxNodesPerStep] = useState<number>(15);
  const [loopRetrain, setLoopRetrain] = useState<boolean>(false);

  const [approvalNotes, setApprovalNotes] = useState<Record<string, string>>({});
  const [correctedValues, setCorrectedValues] = useState<Record<string, string>>({});
  const [correctedUnits, setCorrectedUnits] = useState<Record<string, string>>({});
  const [observedValues, setObservedValues] = useState<Record<string, string>>({});

  const [reportTitle, setReportTitle] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshData = useCallback(async () => {
    try {
      const [jobsRes, reportsRes, datasetsRes] = await Promise.all([
        listWorkflowJobs(projectId, { baseUrl: apiBaseUrl, accessToken }),
        listProjectResearchReports(projectId, { baseUrl: apiBaseUrl, accessToken }),
        listDatasets(projectId, { baseUrl: apiBaseUrl, accessToken }),
      ]);
      setJobs(jobsRes.data);
      setReports(reportsRes.data);
      setDatasets(datasetsRes.data);
      if (jobsRes.data.length > 0 && !jobsRes.data.some((j) => j.id === selectedJobId)) {
        setSelectedJobId(jobsRes.data[0].id);
      }
      if (reportsRes.data.length > 0 && !reportsRes.data.some((r) => r.id === selectedReportId)) {
        setSelectedReportId(reportsRes.data[0].id);
      }
      if (!selectedDatasetVersionId && datasetsRes.data[0]?.versions?.length) {
        const vers = datasetsRes.data[0].versions;
        setSelectedDatasetVersionId(vers[vers.length - 1].id);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to load workflow state."
      );
    }
  }, [accessToken, apiBaseUrl, projectId, selectedDatasetVersionId, selectedJobId, selectedReportId]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const activeJob = jobs.find((j) => j.id === selectedJobId) ?? jobs[0] ?? null;
  const activeReport = reports.find((r) => r.id === selectedReportId) ?? reports[0] ?? null;

  async function handleStartWorkflow(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await startResearchWorkflow(
        projectId,
        {
          idempotency_key: idempotencyKey.trim(),
          dataset_version_id: selectedDatasetVersionId || null,
          budget_iters: budgetIters,
          xi,
          max_nodes_per_invocation: maxNodesPerStep,
          loop_retrain_if_observed: loopRetrain,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setSelectedJobId(res.data.id);
      setNotice(
        res.data.duplicate_reused
          ? `Idempotent job reused (${res.data.status}, checkpoint ${res.data.checkpoint_ref ?? "pending"}).`
          : `Started LangGraph run '${res.data.id.slice(0, 8)}' -> ${res.data.status} (${res.data.progress_pct}%).`
      );
      await refreshData();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Workflow start failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleJobControl(action: "pause" | "resume" | "retry" | "cancel", jobId: string) {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const opts = { baseUrl: apiBaseUrl, accessToken };
      const res =
        action === "pause"
          ? await pauseWorkflowJob(projectId, jobId, opts)
          : action === "resume"
            ? await resumeWorkflowJob(
                projectId,
                jobId,
                { max_nodes_per_invocation: maxNodesPerStep, reclaim_stale_lease: true },
                opts
              )
            : action === "retry"
              ? await retryWorkflowJob(
                  projectId,
                  jobId,
                  { max_nodes_per_invocation: maxNodesPerStep, reclaim_stale_lease: true },
                  opts
                )
              : await cancelWorkflowJob(projectId, jobId, opts);
      setSelectedJobId(res.data.id);
      setNotice(
        `Job ${res.data.id.slice(0, 8)} updated -> ${res.data.status} (stage: ${res.data.current_stage ?? "none"}).`
      );
      await refreshData();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : `Job ${action} failed.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleApprovalDecision(
    jobId: string,
    item: WorkflowApprovalQueueItem,
    decision: "approved" | "rejected"
  ) {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    const key = `${item.item_type}:${item.item_id}`;
    const rawObserved = observedValues[key]?.trim();
    const parsedObserved = rawObserved ? Number(rawObserved) : null;
    try {
      const res = await submitWorkflowApproval(
        projectId,
        jobId,
        {
          item_type: item.item_type,
          item_id: item.item_id,
          decision,
          note: approvalNotes[key]?.trim() || null,
          corrected_value: correctedValues[key]?.trim() || null,
          corrected_unit: correctedUnits[key]?.trim() || null,
          actual_observed_value: parsedObserved !== null && Number.isFinite(parsedObserved) ? parsedObserved : null,
          auto_resume: false,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setNotice(`${item.item_type} marked as ${decision}. Click Resume when ready to advance.`);
      setSelectedJobId(res.data.id);
      await refreshData();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Approval update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateReport() {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await generateProjectResearchReport(
        projectId,
        {
          background_job_id: activeJob?.id ?? null,
          title: reportTitle.trim() || null,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setSelectedReportId(res.data.id);
      setReportTitle("");
      setNotice(`Generated reproducible report '${res.data.title}' (SHA-256 ${res.data.report_sha256?.slice(0, 12)}).`);
      await refreshData();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Report generation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadExport(reportId: string, format: "markdown" | "json") {
    try {
      const url = buildResearchReportExportPath(apiBaseUrl, projectId, reportId, format);
      const resp = await fetch(url, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      if (!resp.ok) {
        setErrorMsg(`Export failed (${resp.status}).`);
        return;
      }
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objUrl;
      link.download = `labgenius-report-${reportId.slice(0, 8)}.${format === "json" ? "json" : "md"}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objUrl);
    } catch {
      setErrorMsg("Failed to export report file.");
    }
  }

  const showWorkflow = viewMode === "all" || viewMode === "workflow";
  const showReports = viewMode === "all" || viewMode === "reports";

  return (
    <section className="space-y-6 text-xs">
      {showWorkflow && (
        <>
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h4 className="text-sm font-semibold text-slate-900">
              Controlled 15-Node LangGraph Research Workflow
            </h4>
            <p className="text-slate-600 max-w-3xl leading-relaxed">
              Typed PostgreSQL-checkpointed execution across literature ingestion, human approval
              gates, Bayesian experiment optimization, and epistemic report synthesis. No Redis or
              Celery required.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshData()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh Jobs
          </button>
        </div>

        <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-amber-950">
          <strong>Infrastructure Notice:</strong> Checkpoints persist to PostgreSQL after every node.
          Free-tier Railway containers may sleep or restart between requests — resume interrupted
          threads from their latest PostgreSQL checkpoint without losing completed steps.
        </div>

        {!isReadOnly && (
          <form onSubmit={handleStartWorkflow} className="grid grid-cols-1 md:grid-cols-6 gap-3 border-t border-slate-100 pt-4 items-end">
            <label className="space-y-1 md:col-span-2">
              <span className="font-medium text-slate-700">Idempotency Key</span>
              <input
                type="text"
                required
                minLength={4}
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-slate-900"
              />
            </label>

            <label className="space-y-1 md:col-span-2">
              <span className="font-medium text-slate-700">Target Dataset Version</span>
              <select
                value={selectedDatasetVersionId}
                onChange={(e) => setSelectedDatasetVersionId(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              >
                <option value="">Latest Project DatasetVersion</option>
                {datasets.flatMap((ds) =>
                  ds.versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {ds.name} ({v.version_tag}) · {v.row_count} rows
                    </option>
                  ))
                )}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700">BO Budget</span>
              <input
                type="number"
                min={1}
                max={15}
                value={budgetIters}
                onChange={(e) => setBudgetIters(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700">Max Nodes / Step</span>
              <input
                type="number"
                min={1}
                max={30}
                value={maxNodesPerStep}
                onChange={(e) => setMaxNodesPerStep(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
              />
            </label>

            <div className="md:col-span-4 flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5 text-slate-700">
                <input
                  type="checkbox"
                  checked={loopRetrain}
                  onChange={(e) => setLoopRetrain(e.target.checked)}
                />
                <span>Loop re-training when wet-lab observations are attached</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700">
                <span>EI xi:</span>
                <input
                  type="number"
                  step={0.01}
                  min={0}
                  max={10}
                  value={xi}
                  onChange={(e) => setXi(Number(e.target.value))}
                  className="w-20 rounded border border-slate-300 px-2 py-1 font-mono tabular-nums"
                />
              </label>
            </div>

            <div className="md:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Start Workflow
              </button>
            </div>
          </form>
        )}

        {notice && <p className="text-emerald-700 font-medium">{notice}</p>}
        {errorMsg && <p className="font-mono text-red-700">{errorMsg}</p>}
      </div>

      {/* 15-Node Stepper & Checkpoint Inspection */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="font-semibold text-slate-900">15-Node Workflow Progress</span>
            {activeJob && (
              <span className="font-mono tabular-nums text-slate-600">
                {activeJob.progress_pct}% · {activeJob.status}
              </span>
            )}
          </div>
          <div className="divide-y divide-slate-100">
            {WORKFLOW_NODES.map((node) => {
              const done = activeJob?.completed_nodes.includes(node.id) ?? false;
              const isCurrent = activeJob?.current_stage === node.id;
              const statusText = done
                ? "completed"
                : isCurrent
                  ? activeJob?.status === "awaiting_approval"
                    ? "awaiting_approval"
                    : activeJob?.status === "retry_wait"
                      ? "retry_wait"
                      : "next"
                  : "pending";
              return (
                <div
                  key={node.id}
                  className={`px-4 py-2 flex items-center justify-between gap-2 ${
                    isCurrent ? "bg-blue-50/70" : ""
                  }`}
                >
                  <span className={done ? "text-slate-900 font-medium" : "text-slate-600"}>
                    {node.label}
                  </span>
                  <span
                    className={`font-mono text-[11px] ${
                      statusText === "completed"
                        ? "text-emerald-700"
                        : statusText === "awaiting_approval"
                          ? "text-amber-700 font-semibold"
                          : statusText === "retry_wait"
                            ? "text-red-700 font-semibold"
                            : "text-slate-400"
                    }`}
                  >
                    {statusText}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 space-y-5">
          {/* Job History & Controls */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="font-semibold text-slate-900">Background Jobs &amp; Checkpoints</span>
              <span className="font-mono text-slate-500 tabular-nums">{jobs.length} job(s)</span>
            </div>
            {jobs.length === 0 ? (
              <div className="p-4 text-slate-500">
                No workflow runs recorded yet. Start a workflow above to inspect checkpoints and
                human approval gates.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {jobs.map((job) => (
                  <div
                    key={job.id}
                    onClick={() => setSelectedJobId(job.id)}
                    className={`p-4 space-y-2 cursor-pointer ${
                      activeJob?.id === job.id ? "bg-blue-50/40" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="font-mono font-semibold text-slate-900">
                          {job.idempotency_key} · {job.status} ({job.progress_pct}%)
                        </div>
                        <div className="font-mono text-slate-500 tabular-nums">
                          Stage: {job.current_stage ?? "none"} · Checkpoint:{" "}
                          {job.checkpoint_ref ?? "pending"} · Attempt {job.attempt}/{job.max_attempts}
                        </div>
                      </div>
                      {!isReadOnly && (
                        <div
                          className="flex flex-wrap items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {["queued", "awaiting_approval", "running"].includes(job.status) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleJobControl("pause", job.id)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100"
                            >
                              <Pause className="h-3 w-3" aria-hidden="true" />
                              Pause
                            </button>
                          )}
                          {["queued", "awaiting_approval"].includes(job.status) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleJobControl("resume", job.id)}
                              className="inline-flex items-center gap-1 rounded bg-[#2563EB] px-2.5 py-1 font-medium text-white hover:bg-blue-700"
                            >
                              <Play className="h-3 w-3" aria-hidden="true" />
                              Resume
                            </button>
                          )}
                          {["retry_wait", "failed"].includes(job.status) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleJobControl("retry", job.id)}
                              className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              Retry
                            </button>
                          )}
                          {!["succeeded", "cancelled"].includes(job.status) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleJobControl("cancel", job.id)}
                              className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-red-700 hover:bg-red-100"
                            >
                              <Square className="h-3 w-3" aria-hidden="true" />
                              Cancel
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {job.error_detail && (
                      <div className="font-mono text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                        {job.error_detail.code}: {job.error_detail.message}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Human Approval Queue */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="font-semibold text-slate-900">Human-in-the-Loop Approval Queue</span>
              <span className="font-mono text-slate-500 tabular-nums">
                {activeJob?.pending_approvals.length ?? 0} item(s)
              </span>
            </div>
            {!activeJob || activeJob.pending_approvals.length === 0 ? (
              <div className="p-4 text-slate-500">
                No pending human approvals on the selected job. Workflows automatically pause here
                before using unverified extractions, draft hypotheses, or unreviewed optimization
                recommendations.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {activeJob.pending_approvals.map((item) => {
                  const key = `${item.item_type}:${item.item_id}`;
                  return (
                    <div key={key} className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900">{item.title}</div>
                          <div className="font-mono text-slate-500">
                            Gate: {item.gate} · Class: {item.evidence_type} · Status: {item.status}
                          </div>
                        </div>
                      </div>
                      <p className="text-slate-700 leading-relaxed">{item.summary}</p>
                      {!isReadOnly && item.status === "pending" && (
                        <div className="space-y-2 pt-1">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              type="text"
                              placeholder="Reviewer rationale / note"
                              value={approvalNotes[key] ?? ""}
                              onChange={(e) =>
                                setApprovalNotes((prev) => ({ ...prev, [key]: e.target.value }))
                              }
                              className="rounded border border-slate-300 px-2 py-1 text-slate-900"
                            />
                            {item.item_type === "extraction_correction" && (
                              <>
                                <input
                                  type="text"
                                  placeholder="Corrected value (optional)"
                                  value={correctedValues[key] ?? ""}
                                  onChange={(e) =>
                                    setCorrectedValues((prev) => ({
                                      ...prev,
                                      [key]: e.target.value,
                                    }))
                                  }
                                  className="rounded border border-slate-300 px-2 py-1 font-mono text-slate-900"
                                />
                                <input
                                  type="text"
                                  placeholder="Corrected unit (optional)"
                                  value={correctedUnits[key] ?? ""}
                                  onChange={(e) =>
                                    setCorrectedUnits((prev) => ({
                                      ...prev,
                                      [key]: e.target.value,
                                    }))
                                  }
                                  className="rounded border border-slate-300 px-2 py-1 font-mono text-slate-900"
                                />
                              </>
                            )}
                            {item.item_type === "recommendation" && (
                              <input
                                type="number"
                                step="any"
                                placeholder="Observed lab yield (leave blank if unexecuted)"
                                value={observedValues[key] ?? ""}
                                onChange={(e) =>
                                  setObservedValues((prev) => ({
                                    ...prev,
                                    [key]: e.target.value,
                                  }))
                                }
                                className="sm:col-span-2 rounded border border-slate-300 px-2 py-1 font-mono tabular-nums text-slate-900"
                              />
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleApprovalDecision(activeJob.id, item, "approved")}
                              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 hover:bg-emerald-100"
                            >
                              <Check className="h-3 w-3" aria-hidden="true" />
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleApprovalDecision(activeJob.id, item, "rejected")}
                              className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2.5 py-1 font-medium text-red-800 hover:bg-red-100"
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                              Reject
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
        </>
      )}

      {/* Research Report Viewer & Epistemic Separation */}
      {showReports && (
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="space-y-0.5">
            <h4 className="text-sm font-semibold text-slate-900">
              Research Reports &amp; Epistemic Provenance
            </h4>
            <p className="text-slate-500">
              Strictly separates Observed Results, Researcher Interpretations, AI Interpretations, and
              Model Predictions with Dataset/Model Version hashes.
            </p>
          </div>
          {!isReadOnly && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={reportTitle}
                onChange={(e) => setReportTitle(e.target.value)}
                placeholder="Optional custom report title"
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGenerateReport()}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Generate Report
              </button>
            </div>
          )}
        </div>

        {reports.length === 0 ? (
          <p className="text-slate-500">
            No reports generated yet. Complete node 15 or click Generate Report above.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-4 space-y-2">
              {reports.map((rep) => (
                <button
                  key={rep.id}
                  type="button"
                  onClick={() => setSelectedReportId(rep.id)}
                  className={`w-full text-left rounded-md border p-3 space-y-1 ${
                    activeReport?.id === rep.id
                      ? "border-[#2563EB] bg-blue-50/50"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <div className="font-semibold text-slate-900">{rep.title}</div>
                  <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                    SHA-256: {rep.report_sha256?.slice(0, 14) ?? "n/a"} ·{" "}
                    {rep.dataset_version_ids.length} dataset(s) · {rep.model_version_ids.length} model(s)
                  </div>
                </button>
              ))}
            </div>

            {activeReport && (
              <div className="lg:col-span-8 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h5 className="text-sm font-semibold text-slate-900">{activeReport.title}</h5>
                    <div className="font-mono text-slate-500">
                      Digest: {activeReport.report_sha256}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDownloadExport(activeReport.id, "markdown")}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Export Markdown
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadExport(activeReport.id, "json")}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Export JSON
                    </button>
                  </div>
                </div>

                {(() => {
                  const epi = activeReport.structured_sections.epistemic_separation ?? activeReport.evidence_summary;
                  const obsCount = (epi.observed_results ?? []).length;
                  const resCount = (epi.researcher_interpretations ?? []).length;
                  const aiCount = (epi.ai_generated_interpretations ?? []).length;
                  const predCount = Array.isArray(epi.model_predictions)
                    ? epi.model_predictions.length
                    : (epi.model_predictions?.candidate_recommendations ?? []).length;
                  return (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="rounded border border-emerald-200 bg-emerald-50/40 p-3 space-y-1">
                        <div className="font-semibold text-emerald-900">1. Observed Results</div>
                        <div className="font-mono text-emerald-800 tabular-nums">
                          {obsCount} verified observation(s)
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1">
                        <div className="font-semibold text-slate-900">2. Researcher Interpretations</div>
                        <div className="font-mono text-slate-700 tabular-nums">
                          {resCount} human note(s)
                        </div>
                      </div>
                      <div className="rounded border border-amber-200 bg-amber-50/40 p-3 space-y-1">
                        <div className="font-semibold text-amber-900">3. AI-Generated Interpretations</div>
                        <div className="font-mono text-amber-800 tabular-nums">
                          {aiCount} unpromoted AI statement(s)
                        </div>
                      </div>
                      <div className="rounded border border-blue-200 bg-blue-50/40 p-3 space-y-1">
                        <div className="font-semibold text-blue-900">4. Model Predictions</div>
                        <div className="font-mono text-blue-800 tabular-nums">
                          {predCount} surrogate candidate(s)
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <div className="font-mono text-slate-600 space-y-1 border-t border-slate-100 pt-3">
                  <div>
                    Dataset Version IDs:{" "}
                    {activeReport.dataset_version_ids.length
                      ? activeReport.dataset_version_ids.join(", ")
                      : "None linked"}
                  </div>
                  <div>
                    Model Version IDs:{" "}
                    {activeReport.model_version_ids.length
                      ? activeReport.model_version_ids.join(", ")
                      : "None linked"}
                  </div>
                </div>

                <pre className="max-h-96 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800 whitespace-pre-wrap">
                  {activeReport.report_markdown}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
      )}
    </section>
  );
}
