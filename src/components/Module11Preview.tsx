import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, Download, FileText, Pause, Play, RefreshCw, RotateCcw, X } from "lucide-react";
import { WORKFLOW_NODE_DEFS } from "../data/module11";

interface PreviewApprovalItem {
  gate: string;
  item_type: "hypothesis" | "extraction_correction" | "recommendation";
  item_id: string;
  title: string;
  summary: string;
  status: "pending" | "approved" | "rejected";
  evidence_type: string;
  metadata: Record<string, unknown>;
}

interface PreviewWorkflowJob {
  id: string;
  idempotency_key: string;
  status: string;
  attempt: number;
  max_attempts: number;
  progress_pct: number;
  current_stage: string;
  checkpoint_ref: string;
  workflow_thread_id: string;
  duplicate_reused?: boolean;
  completed_nodes: string[];
  node_history: Array<{ node: string; label: string; outcome: string; timestamp: string; note?: string }>;
  pending_approvals: PreviewApprovalItem[];
  optimization_cycles: number;
  error_detail: { code: string; message: string; node: string; retryable: boolean } | null;
  infrastructure_notice: string;
}

interface PreviewResearchReport {
  id: string;
  title: string;
  report_sha256: string;
  report_markdown: string;
  dataset_version_ids: string[];
  model_version_ids: string[];
  optimization_run_ids: string[];
  evidence_summary: {
    observed_results: Array<Record<string, unknown>>;
    researcher_interpretations: Array<Record<string, unknown>>;
    ai_generated_interpretations: Array<Record<string, unknown>>;
    model_predictions: {
      surrogate_models: Array<Record<string, unknown>>;
      candidate_recommendations: Array<Record<string, unknown>>;
    };
  };
  limitations: string[];
  uncertainties: string[];
}

export function Module11Preview() {
  const [jobs, setJobs] = useState<PreviewWorkflowJob[]>([]);
  const [reports, setReports] = useState<PreviewResearchReport[]>([]);
  const [infraNotice, setInfraNotice] = useState<string>("");
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);

  const [idempotencyKey, setIdempotencyKey] = useState("suzuki-ester-retention-wf-02");
  const [budgetIters, setBudgetIters] = useState(3);
  const [maxNodesPerStep, setMaxNodesPerStep] = useState(15);
  const [injectFaultNode, setInjectFaultNode] = useState<string>("");
  const [loopRetrain, setLoopRetrain] = useState(false);

  const [notes, setNotes] = useState<Record<string, string>>({});
  const [correctedValues, setCorrectedValues] = useState<Record<string, string>>({});
  const [observedValues, setObservedValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadWorkspace = useCallback(async () => {
    try {
      const resp = await fetch("/api/preview/workflows/workspace");
      const json = (await resp.json()) as {
        data?: {
          jobs: PreviewWorkflowJob[];
          reports: PreviewResearchReport[];
          infrastructure_notice: string;
        };
      };
      if (json.data) {
        setJobs(json.data.jobs);
        setReports(json.data.reports);
        setInfraNotice(json.data.infrastructure_notice);
        if (json.data.jobs.length && !json.data.jobs.some((j) => j.id === selectedJobId)) {
          setSelectedJobId(json.data.jobs[0].id);
        }
        if (json.data.reports.length && !json.data.reports.some((r) => r.id === selectedReportId)) {
          setSelectedReportId(json.data.reports[0].id);
        }
      }
    } catch {
      setErrorMsg("Failed to load workflow preview state.");
    }
  }, [selectedJobId, selectedReportId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const activeJob = jobs.find((j) => j.id === selectedJobId) ?? jobs[0] ?? null;
  const activeReport = reports.find((r) => r.id === selectedReportId) ?? reports[0] ?? null;

  async function handleStart(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const resp = await fetch("/api/preview/workflows/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotency_key: idempotencyKey.trim(),
          budget_iters: budgetIters,
          max_nodes_per_invocation: maxNodesPerStep,
          loop_retrain_if_observed: loopRetrain,
          inject_transient_failure_once: injectFaultNode || null,
        }),
      });
      const json = (await resp.json()) as {
        data?: PreviewWorkflowJob;
        error?: { code?: string; message?: string };
      };
      if (!resp.ok || !json.data) {
        setErrorMsg(json.error?.message ?? "Could not start workflow.");
      } else {
        setSelectedJobId(json.data.id);
        setNotice(
          json.data.duplicate_reused
            ? `Idempotent job reused (${json.data.status}, checkpoint ${json.data.checkpoint_ref}).`
            : `Started run ${json.data.id} -> ${json.data.status} (${json.data.progress_pct}%).`
        );
        await loadWorkspace();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleAction(jobId: string, action: "pause" | "resume" | "retry") {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const resp = await fetch(`/api/preview/workflows/jobs/${encodeURIComponent(jobId)}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ max_nodes_per_invocation: maxNodesPerStep }),
      });
      const json = (await resp.json()) as {
        data?: PreviewWorkflowJob;
        error?: { code?: string; message?: string };
      };
      if (!resp.ok || !json.data) {
        setErrorMsg(`${json.error?.code ?? "ERROR"}: ${json.error?.message ?? "Action blocked."}`);
      } else {
        setSelectedJobId(json.data.id);
        setNotice(`Job ${json.data.id} -> ${json.data.status} (${json.data.progress_pct}%).`);
        await loadWorkspace();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove(jobId: string, item: PreviewApprovalItem, decision: "approved" | "rejected") {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    const key = `${item.item_type}:${item.item_id}`;
    const rawObs = observedValues[key]?.trim();
    try {
      const resp = await fetch(`/api/preview/workflows/jobs/${encodeURIComponent(jobId)}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_type: item.item_type,
          item_id: item.item_id,
          decision,
          note: notes[key]?.trim() || null,
          corrected_value: correctedValues[key]?.trim() || null,
          actual_observed_value: rawObs ? Number(rawObs) : null,
        }),
      });
      const json = (await resp.json()) as { error?: { message?: string } };
      if (!resp.ok) {
        setErrorMsg(json.error?.message ?? "Approval failed.");
      } else {
        setNotice(`Recorded '${decision}' for ${item.item_type}. Click Resume Workflow to continue.`);
        await loadWorkspace();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateReport() {
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await fetch("/api/preview/reports/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ background_job_id: activeJob?.id ?? null }),
      });
      const json = (await resp.json()) as { data?: PreviewResearchReport };
      if (json.data) {
        setSelectedReportId(json.data.id);
        setNotice(`Synthesized epistemic report (${json.data.report_sha256.slice(0, 12)}).`);
      }
      await loadWorkspace();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-8 text-xs">
      <div className="space-y-2">
        <p className="text-xs font-medium text-slate-500">
          Module 11 <span aria-hidden="true">·</span> Controlled LangGraph Research Workflow &amp; Report Generation
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 [text-wrap:balance]">
          Resumable 15-node scientific workflow with human approval gates
        </h1>
        <p className="max-w-[78ch] text-sm leading-relaxed text-slate-600">
          Executes a deterministic 15-node LangGraph StateGraph backed by PostgreSQL checkpoints
          without Redis or Celery. Interrupts automatically for human review of critical extractions,
          hypotheses, and optimization recommendations, then compiles an 11-section report strictly
          separating observed results, researcher interpretations, AI claims, and surrogate predictions.
        </p>
      </div>

      <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-amber-950">
        <strong>Railway Free-Tier Infrastructure Disclaimer:</strong> {infraNotice}
      </div>

      <form
        onSubmit={handleStart}
        className="rounded-lg border border-slate-200 bg-white p-5 grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
      >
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

        <label className="space-y-1">
          <span className="font-medium text-slate-700">BO Budget</span>
          <input
            type="number"
            min={1}
            max={10}
            value={budgetIters}
            onChange={(e) => setBudgetIters(Number(e.target.value))}
            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
          />
        </label>

        <label className="space-y-1">
          <span className="font-medium text-slate-700">Nodes / Request</span>
          <input
            type="number"
            min={1}
            max={20}
            value={maxNodesPerStep}
            onChange={(e) => setMaxNodesPerStep(Number(e.target.value))}
            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
          />
        </label>

        <label className="space-y-1 md:col-span-2">
          <span className="font-medium text-slate-700">Simulate Transient Sleep/Fault</span>
          <select
            value={injectFaultNode}
            onChange={(e) => setInjectFaultNode(e.target.value)}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
          >
            <option value="">None (clean execution)</option>
            <option value="literature_discovery">Inject once at Node 2 (Literature Discovery)</option>
            <option value="model_training">Inject once at Node 11 (Model Training)</option>
          </select>
        </label>

        <div className="md:col-span-4 flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={loopRetrain}
              onChange={(e) => setLoopRetrain(e.target.checked)}
            />
            <span>Loop back to Model Training when lab observations arrive (bounded to 3 cycles)</span>
          </label>
        </div>

        <div className="md:col-span-2 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Start / Reuse Run
          </button>
        </div>
      </form>

      {notice && <p className="text-emerald-700 font-medium">{notice}</p>}
      {errorMsg && <p className="font-mono text-red-700">{errorMsg}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="font-semibold text-slate-900">01. LangGraph 15-Node Stepper</span>
            {activeJob && (
              <span className="font-mono tabular-nums text-slate-600">
                {activeJob.progress_pct}% · {activeJob.status}
              </span>
            )}
          </div>
          <div className="divide-y divide-slate-100">
            {WORKFLOW_NODE_DEFS.map((node) => {
              const done = activeJob?.completed_nodes.includes(node.id) ?? false;
              const isStage = activeJob?.current_stage === node.id;
              const labelStatus = done
                ? "completed"
                : isStage
                  ? activeJob?.status === "awaiting_approval"
                    ? "awaiting_approval"
                    : activeJob?.status === "retry_wait"
                      ? "retry_wait"
                      : "checkpoint_next"
                  : "pending";
              return (
                <div
                  key={node.id}
                  className={`px-4 py-2 flex items-center justify-between gap-2 ${
                    isStage ? "bg-blue-50/70" : ""
                  }`}
                >
                  <div>
                    <div className={done ? "font-medium text-slate-900" : "text-slate-600"}>
                      {node.step}. {node.label}
                    </div>
                  </div>
                  <span
                    className={`font-mono text-[11px] shrink-0 ${
                      labelStatus === "completed"
                        ? "text-emerald-700"
                        : labelStatus === "awaiting_approval"
                          ? "text-amber-700 font-semibold"
                          : labelStatus === "retry_wait"
                            ? "text-red-700 font-semibold"
                            : "text-slate-400"
                    }`}
                  >
                    {labelStatus}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="font-semibold text-slate-900">02. PostgreSQL Checkpoints &amp; Job Queue</span>
              <span className="font-mono text-slate-500 tabular-nums">{jobs.length} run(s)</span>
            </div>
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
                    <div>
                      <div className="font-mono font-semibold text-slate-900">
                        {job.idempotency_key} · {job.status} ({job.progress_pct}%)
                      </div>
                      <div className="font-mono text-slate-500 tabular-nums">
                        Stage: {job.current_stage} · {job.checkpoint_ref} · Attempt {job.attempt}/
                        {job.max_attempts}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      {["queued", "awaiting_approval"].includes(job.status) && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAction(job.id, "pause")}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-100"
                          >
                            <Pause className="h-3 w-3" aria-hidden="true" />
                            Pause
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAction(job.id, "resume")}
                            className="inline-flex items-center gap-1 rounded bg-[#2563EB] px-2.5 py-1 font-medium text-white hover:bg-blue-700"
                          >
                            <Play className="h-3 w-3" aria-hidden="true" />
                            Resume
                          </button>
                        </>
                      )}
                      {["retry_wait", "failed"].includes(job.status) && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAction(job.id, "retry")}
                          className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          Retry from Checkpoint
                        </button>
                      )}
                    </div>
                  </div>
                  {job.error_detail && (
                    <div className="font-mono text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                      {job.error_detail.code}: {job.error_detail.message}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="font-semibold text-slate-900">03. Human-in-the-Loop Approval Gate</span>
              <span className="font-mono text-slate-500 tabular-nums">
                {activeJob?.pending_approvals.length ?? 0} item(s)
              </span>
            </div>
            {!activeJob || activeJob.pending_approvals.length === 0 ? (
              <div className="p-4 text-slate-500">
                No approvals pending on the selected run. Try starting a workflow or inspect a
                run paused at Node 8 or Node 13.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {activeJob.pending_approvals.map((item) => {
                  const key = `${item.item_type}:${item.item_id}`;
                  return (
                    <div key={key} className="p-4 space-y-2">
                      <div className="font-semibold text-slate-900">{item.title}</div>
                      <div className="font-mono text-slate-500">
                        Gate: {item.gate} · Class: {item.evidence_type} · Status: {item.status}
                      </div>
                      <p className="text-slate-700">{item.summary}</p>
                      {item.status === "pending" && (
                        <div className="space-y-2 pt-1">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              placeholder="Researcher rationale / verification note"
                              value={notes[key] ?? ""}
                              onChange={(e) =>
                                setNotes((prev) => ({ ...prev, [key]: e.target.value }))
                              }
                              className="rounded border border-slate-300 px-2 py-1 text-slate-900"
                            />
                            {item.item_type === "extraction_correction" && (
                              <input
                                type="text"
                                placeholder="Corrected value (optional)"
                                value={correctedValues[key] ?? ""}
                                onChange={(e) =>
                                  setCorrectedValues((prev) => ({ ...prev, [key]: e.target.value }))
                                }
                                className="rounded border border-slate-300 px-2 py-1 font-mono text-slate-900"
                              />
                            )}
                            {item.item_type === "recommendation" && (
                              <input
                                type="number"
                                step="any"
                                placeholder="Observed yield % (leave blank if unexecuted)"
                                value={observedValues[key] ?? ""}
                                onChange={(e) =>
                                  setObservedValues((prev) => ({ ...prev, [key]: e.target.value }))
                                }
                                className="rounded border border-slate-300 px-2 py-1 font-mono tabular-nums text-slate-900"
                              />
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleApprove(activeJob.id, item, "approved")}
                              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 hover:bg-emerald-100"
                            >
                              <Check className="h-3 w-3" aria-hidden="true" />
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleApprove(activeJob.id, item, "rejected")}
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

      {/* Report Viewer & Export */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              04. Research Reports &amp; Strict 4-Way Epistemic Separation
            </h2>
            <p className="text-slate-500">
              11 deterministic sections · SHA-256 verified · Dataset &amp; Model version IDs preserved
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGenerateReport()}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            Generate Snapshot Report
          </button>
        </div>

        {activeReport && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-900 text-sm">{activeReport.title}</div>
                <div className="font-mono text-slate-500">
                  SHA-256: {activeReport.report_sha256}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/preview/reports/${encodeURIComponent(activeReport.id)}/export?format=markdown`}
                  download
                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Export Markdown
                </a>
                <a
                  href={`/api/preview/reports/${encodeURIComponent(activeReport.id)}/export?format=json`}
                  download
                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Export JSON
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded border border-emerald-200 bg-emerald-50/40 p-3 space-y-1">
                <div className="font-semibold text-emerald-900">1. Observed Results</div>
                <div className="font-mono text-emerald-800 tabular-nums">
                  {activeReport.evidence_summary.observed_results.length} wet-lab record(s)
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1">
                <div className="font-semibold text-slate-900">2. Researcher Notes</div>
                <div className="font-mono text-slate-700 tabular-nums">
                  {activeReport.evidence_summary.researcher_interpretations.length} human decision(s)
                </div>
              </div>
              <div className="rounded border border-amber-200 bg-amber-50/40 p-3 space-y-1">
                <div className="font-semibold text-amber-900">3. AI Interpretations</div>
                <div className="font-mono text-amber-800 tabular-nums">
                  {activeReport.evidence_summary.ai_generated_interpretations.length} AI output(s)
                </div>
              </div>
              <div className="rounded border border-blue-200 bg-blue-50/40 p-3 space-y-1">
                <div className="font-semibold text-blue-900">4. Model Predictions</div>
                <div className="font-mono text-blue-800 tabular-nums">
                  {activeReport.evidence_summary.model_predictions.candidate_recommendations.length} candidate(s)
                </div>
              </div>
            </div>

            <pre className="max-h-80 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800 whitespace-pre-wrap">
              {activeReport.report_markdown}
            </pre>
          </div>
        )}
      </div>
    </section>
  );
}
