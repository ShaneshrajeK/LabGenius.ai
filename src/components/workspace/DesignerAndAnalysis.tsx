// src/components/workspace/DesignerAndAnalysis.tsx
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Check,
  FileUp,
  Filter,
  FlaskConical,
  Pause,
  Play,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import type { PlotlyTrace } from "plotly.js-dist-min";
import { PlotlyChart } from "../charts/PlotlyChart.tsx";
import { CHART_COLORS } from "../../lib/designTokens.ts";
import { authFetch } from "../../lib/firebase.ts";
import {
  extractErrorMessage,
  formatDateTime,
  type DatasetItem,
  type ExperimentItem,
  type ExperimentSchemaConfig,
  type ExperimentVariableDef,
  type ProjectRecord,
  type WorkflowJobItem,
} from "../../lib/workspaceTypes.ts";
import {
  ConfirmationDialog,
  DataTable,
  EmptyState,
  FeedbackBanners,
  IconButton,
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

export function DesignerView({
  project,
  onProjectsChanged,
  embedded = false,
}: {
  project: ProjectRecord;
  onProjectsChanged: (id?: string) => Promise<void>;
  embedded?: boolean;
}) {
  const [schema, setSchema] = useState<ExperimentSchemaConfig>(project.experimentSchema);
  const [role, setRole] = useState<"independent" | "dependent">("independent");
  const [varKey, setVarKey] = useState("");
  const [varLabel, setVarLabel] = useState("");
  const [varType, setVarType] = useState<"numerical" | "categorical">("numerical");
  const [unit, setUnit] = useState("");
  const [minVal, setMinVal] = useState("");
  const [maxVal, setMaxVal] = useState("");
  const [allowed, setAllowed] = useState("");
  const [jobs, setJobs] = useState<WorkflowJobItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmCancelJobId, setConfirmCancelJobId] = useState<string | null>(null);
  const [confirmRemoveVar, setConfirmRemoveVar] = useState<{
    bucket: "independent_variables" | "dependent_variables";
    index: number;
    key: string;
  } | null>(null);

  useEffect(() => {
    setSchema(project.experimentSchema);
    setMsg(null);
    setErr(null);
  }, [project.id, project.experimentSchema]);

  async function refreshJobs() {
    setLoading(true);
    try {
      const res = await authFetch(`/api/v1/projects/${project.id}/workflows`);
      const json = (await res.json()) as { data?: WorkflowJobItem[] };
      if (!res.ok) throw new Error(extractErrorMessage(json, "Unable to load workflows."));
      setJobs(json.data ?? []);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Unable to load workflows.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshJobs();
  }, [project.id]);

  function addVariable(e: FormEvent) {
    e.preventDefault();
    if (!varKey.trim()) return;
    const def: ExperimentVariableDef = {
      key: varKey.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_"),
      label: varLabel.trim() || varKey.trim(),
      variable_type: varType,
      unit: unit.trim() || undefined,
      min_value: varType === "numerical" && minVal !== "" ? Number(minVal) : null,
      max_value: varType === "numerical" && maxVal !== "" ? Number(maxVal) : null,
      allowed_values:
        varType === "categorical" && allowed.trim()
          ? allowed
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
      required: true,
    };
    setSchema((prev) => ({
      ...prev,
      independent_variables:
        role === "independent" ? [...prev.independent_variables, def] : prev.independent_variables,
      dependent_variables:
        role === "dependent" ? [...prev.dependent_variables, def] : prev.dependent_variables,
    }));
    setVarKey("");
    setVarLabel("");
    setUnit("");
    setMinVal("");
    setMaxVal("");
    setAllowed("");
    setMsg(`Added ${varType} variable "${def.key}". Click "Save Schema" to persist.`);
  }

  async function saveSchema() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${project.id}`, {
        method: "PATCH",
        body: JSON.stringify({ experiment_schema: schema }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Failed to save schema."));
      await onProjectsChanged(project.id);
      setMsg("Experiment variable schema saved.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to save schema.");
    } finally {
      setBusy(false);
    }
  }

  async function startWorkflow() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${project.id}/workflows/start`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Failed to start workflow."));
      await refreshJobs();
      setMsg("15-node workflow started and paused at the Evidence Validation human gate.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to start workflow.");
    } finally {
      setBusy(false);
    }
  }

  async function actWorkflow(jobId: string, action: "approve" | "pause" | "resume" | "cancel") {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${project.id}/workflows/${jobId}/action`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Workflow action failed."));
      setConfirmCancelJobId(null);
      await refreshJobs();
      setMsg(`Workflow action "${action}" applied.`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Workflow action failed.");
    } finally {
      setBusy(false);
    }
  }

  function makeVarCols(bucket: "independent_variables" | "dependent_variables"): DataColumn<ExperimentVariableDef & { __idx: number }>[] {
    return [
      {
        key: "key",
        header: "Variable Key",
        render: (v) => <span className="lg-code-id font-semibold text-[var(--lg-text-primary)]">{v.key}</span>,
      },
      {
        key: "type",
        header: "Type",
        render: (v) => <span className="capitalize text-[var(--lg-text-secondary)]">{v.variable_type}</span>,
      },
      {
        key: "bounds",
        header: "Domain / Unit",
        render: (v) => (
          <span className="lg-num text-[var(--lg-text-secondary)]">
            {v.variable_type === "numerical"
              ? `${v.min_value ?? "−∞"} .. ${v.max_value ?? "+∞"}${v.unit ? ` ${v.unit}` : ""}`
              : (v.allowed_values ?? []).join(", ") || "Any"}
          </span>
        ),
      },
      {
        key: "action",
        header: "Remove",
        align: "right",
        render: (v) => (
          <IconButton
            label={`Remove variable ${v.key}`}
            tone="danger"
            onClick={() => setConfirmRemoveVar({ bucket, index: v.__idx, key: v.key })}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
        ),
      },
    ];
  }

  const wfCols: DataColumn<WorkflowJobItem>[] = [
    {
      key: "key",
      header: "Workflow Run ID",
      render: (j) => (
        <div>
          <div className="lg-code-id font-semibold text-[var(--lg-text-primary)]">{j.idempotencyKey}</div>
          {j.pendingApprovals.map((pa) => (
            <div key={pa.gate_id} className="mt-1 lg-helper text-[var(--lg-warning-text)]">
              Gate: {pa.prompt}
            </div>
          ))}
        </div>
      ),
    },
    {
      key: "node",
      header: "Current Stage",
      render: (j) => <span className="lg-code-id text-[var(--lg-text-secondary)]">{j.currentNode}</span>,
    },
    {
      key: "progress",
      header: "Progress",
      align: "right",
      render: (j) => <span className="lg-num">{j.progressPct}%</span>,
    },
    {
      key: "status",
      header: "Status",
      render: (j) => <StatusIndicator label={j.status} tone={toneForStatus(j.status)} />,
    },
    {
      key: "actions",
      header: "Gate Actions",
      align: "right",
      render: (j) => (
        <div className="inline-flex items-center gap-1.5">
          {j.status === "awaiting_approval" && (
            <SecondaryButton onClick={() => void actWorkflow(j.id, "approve")}>
              <Check className="h-3.5 w-3.5 text-[var(--lg-success-text)]" aria-hidden="true" /> Approve Gate
            </SecondaryButton>
          )}
          {j.status === "paused" && (
            <SecondaryButton onClick={() => void actWorkflow(j.id, "resume")}>
              Resume
            </SecondaryButton>
          )}
          {j.status === "awaiting_approval" && (
            <IconButton label="Pause workflow" onClick={() => void actWorkflow(j.id, "pause")}>
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
          )}
          {j.status !== "succeeded" && j.status !== "cancelled" && (
            <IconButton
              label="Cancel workflow"
              tone="danger"
              onClick={() => setConfirmCancelJobId(j.id)}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {!embedded ? (
        <PageHeader
          title="Experiment Designer"
          description="Configure project-specific numerical and categorical variable bounds and manage the 15-node human-gated research workflow."
          secondaryActions={
            <SecondaryButton
              loading={busy}
              icon={<Play className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => void startWorkflow()}
            >
              Start 15-Node Workflow
            </SecondaryButton>
          }
          primaryAction={
            <PrimaryButton
              loading={busy}
              icon={<Save className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void saveSchema()}
            >
              Save Schema
            </PrimaryButton>
          }
        />
      ) : (
        <SectionHeader
          title="Experiment Schema & Workflow Orchestration"
          actions={
            <>
              <SecondaryButton
                loading={busy}
                icon={<Play className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => void startWorkflow()}
              >
                Start Workflow
              </SecondaryButton>
              <PrimaryButton
                loading={busy}
                icon={<Save className="h-4 w-4" aria-hidden="true" />}
                onClick={() => void saveSchema()}
              >
                Save Schema
              </PrimaryButton>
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

      {/* Variable Builder Form (Section 8: grouped numerical & categorical sections) */}
      <form
        onSubmit={addVariable}
        className="lg-card p-5 space-y-4"
      >
        <SectionHeader
          level="card"
          title="Add Experimental Variable"
          description="Group numerical parameters with physical bounds and units separately from categorical options."
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1">
            <label className="lg-label">Variable Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as "independent" | "dependent")}
              className="lg-select w-full px-2.5 py-2"
            >
              <option value="independent">Independent (Input)</option>
              <option value="dependent">Dependent (Response)</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="lg-label">
              Key <span className="text-[var(--lg-error-text)]">*</span>
            </label>
            <input
              required
              value={varKey}
              onChange={(e) => setVarKey(e.target.value)}
              placeholder="e.g. temperature_c"
              className="lg-input w-full px-3 py-2 font-mono"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">Display Label</label>
            <input
              value={varLabel}
              onChange={(e) => setVarLabel(e.target.value)}
              placeholder="e.g. Reaction Temperature"
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">Data Type</label>
            <select
              value={varType}
              onChange={(e) => setVarType(e.target.value as "numerical" | "categorical")}
              className="lg-select w-full px-2.5 py-2"
            >
              <option value="numerical">Numerical (Bounded)</option>
              <option value="categorical">Categorical (Discrete Set)</option>
            </select>
          </div>
        </div>

        <div className="border-t border-[var(--lg-border-subtle)] pt-3 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          {varType === "numerical" ? (
            <>
              <div className="sm:col-span-3 space-y-1">
                <label className="lg-label">Minimum Bound</label>
                <input
                  type="number"
                  step="any"
                  value={minVal}
                  onChange={(e) => setMinVal(e.target.value)}
                  placeholder="e.g. 25"
                  className="lg-input w-full px-3 py-2 lg-num"
                />
              </div>
              <div className="sm:col-span-3 space-y-1">
                <label className="lg-label">Maximum Bound</label>
                <input
                  type="number"
                  step="any"
                  value={maxVal}
                  onChange={(e) => setMaxVal(e.target.value)}
                  placeholder="e.g. 120"
                  className="lg-input w-full px-3 py-2 lg-num"
                />
              </div>
              <div className="sm:col-span-3 space-y-1">
                <label className="lg-label">Measurement Unit</label>
                <input
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="e.g. °C, mol%, %"
                  className="lg-input w-full px-3 py-2"
                />
              </div>
            </>
          ) : (
            <div className="sm:col-span-9 space-y-1">
              <label className="lg-label">
                Allowed Categorical Values (comma-separated)
              </label>
              <input
                value={allowed}
                onChange={(e) => setAllowed(e.target.value)}
                placeholder="e.g. Water, DMF, Toluene, THF"
                className="lg-input w-full px-3 py-2"
              />
            </div>
          )}
          <div className="sm:col-span-3 flex justify-end">
            <SecondaryButton type="submit" icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />} className="w-full">
              Add Variable to Schema
            </SecondaryButton>
          </div>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="space-y-2">
          <SectionHeader level="card" title={`Independent Variables (${schema.independent_variables.length})`} />
          <DataTable
            rows={schema.independent_variables.map((v, i) => ({ ...v, __idx: i }))}
            columns={makeVarCols("independent_variables")}
            rowKey={(v) => `${v.key}-${v.__idx}`}
            pageSize={6}
            emptyTitle="No independent variables"
            emptyDescription="Add input factors (e.g. temperature, catalyst loading) above."
          />
        </div>
        <div className="space-y-2">
          <SectionHeader level="card" title={`Dependent Variables (${schema.dependent_variables.length})`} />
          <DataTable
            rows={schema.dependent_variables.map((v, i) => ({ ...v, __idx: i }))}
            columns={makeVarCols("dependent_variables")}
            rowKey={(v) => `${v.key}-${v.__idx}`}
            pageSize={6}
            emptyTitle="No dependent variables"
            emptyDescription="Add response metrics (e.g. yield_pct, selectivity) above."
          />
        </div>
      </div>

      {/* 15-Node Workflow Table */}
      <section className="space-y-3">
        <SectionHeader
          title={`15-Node Checkpointed Workflow Runs (${jobs.length})`}
          description="Human-in-the-loop gates pause before hypothesis grounding, candidate selection, and final reporting."
        />
        <DataTable
          rows={jobs}
          columns={wfCols}
          rowKey={(j) => j.id}
          loading={loading}
          pageSize={5}
          emptyTitle="No workflow runs started"
          emptyDescription="Start a checkpointed workflow to advance through human-approved research stages."
        />
      </section>

      <ConfirmationDialog
        open={Boolean(confirmRemoveVar)}
        onClose={() => setConfirmRemoveVar(null)}
        onConfirm={() => {
          if (!confirmRemoveVar) return;
          setSchema((prev) => ({
            ...prev,
            [confirmRemoveVar.bucket]: prev[confirmRemoveVar.bucket].filter(
              (_, idx) => idx !== confirmRemoveVar.index
            ),
          }));
          setConfirmRemoveVar(null);
          setMsg(`Removed "${confirmRemoveVar.key}". Remember to click "Save Schema".`);
        }}
        title="Remove Variable from Schema?"
        message={`Remove variable "${confirmRemoveVar?.key ?? ""}" from this experiment schema?`}
        confirmLabel="Remove Variable"
        destructive
      />

      <ConfirmationDialog
        open={Boolean(confirmCancelJobId)}
        onClose={() => setConfirmCancelJobId(null)}
        onConfirm={() => {
          if (confirmCancelJobId) void actWorkflow(confirmCancelJobId, "cancel");
        }}
        title="Cancel Workflow Run?"
        message="Cancelling stops this workflow run permanently and clears pending approval gates."
        confirmLabel="Cancel Workflow"
        destructive
        loading={busy}
      />
    </div>
  );
}

const SAMPLE_CSV = `temperature_c,catalyst_loading_mol_pct,time_min,yield_pct
60,1.0,30,52.4
70,1.5,45,64.8
75,2.0,60,74.2
80,2.5,60,81.5
85,3.0,90,88.1
90,2.0,45,83.0
65,2.5,75,70.2
95,3.5,90,91.4
72,1.0,30,58.9
82,3.0,60,85.3
55,0.5,20,38.0
88,2.5,75,86.7`;

export function AnalysisView({
  projectId,
  embedded = false,
  sectionMode = "all",
}: {
  projectId: string;
  embedded?: boolean;
  sectionMode?: "all" | "experiments" | "datasets";
}) {
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [experiments, setExperiments] = useState<ExperimentItem[]>([]);
  const [selectedDsId, setSelectedDsId] = useState("");
  const [dsName, setDsName] = useState("Catalytic Optimization Screening");
  const [provenance, setProvenance] = useState("user_entered");
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [expTitle, setExpTitle] = useState("");
  const [targetVar, setTargetVar] = useState("yield_pct");
  const [observedYield, setObservedYield] = useState("");
  const [unit, setUnit] = useState("%");
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [expModalOpen, setExpModalOpen] = useState(false);
  const [versionModalOpen, setVersionModalOpen] = useState(false);
  const [excludedIndices, setExcludedIndices] = useState<number[]>([]);
  const [versionNotes, setVersionNotes] = useState("Cleaned outlier rows");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    try {
      const [dRes, eRes] = await Promise.all([
        authFetch(`/api/v1/projects/${projectId}/datasets`),
        authFetch(`/api/v1/projects/${projectId}/experiments`),
      ]);
      const dJson = (await dRes.json()) as { data?: DatasetItem[] };
      const eJson = (await eRes.json()) as { data?: ExperimentItem[] };
      if (!dRes.ok) throw new Error(extractErrorMessage(dJson, "Unable to load datasets."));
      if (!eRes.ok) throw new Error(extractErrorMessage(eJson, "Unable to load experiments."));
      const list = dJson.data ?? [];
      setDatasets(list);
      setExperiments(eJson.data ?? []);
      setSelectedDsId((prev) => (prev && list.some((d) => d.id === prev) ? prev : list[0]?.id ?? ""));
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to load experiment analysis workspace.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setMsg(null);
    setErr(null);
    setSelectedDsId("");
    void refresh();
  }, [projectId]);

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/datasets/upload`, {
        method: "POST",
        body: JSON.stringify({
          name: dsName,
          filename: `${dsName.toLowerCase().replace(/[^a-z0-9]+/g, "_")}.csv`,
          provenance_category: provenance,
          csv_text: csvText,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "CSV upload failed."));
      setUploadModalOpen(false);
      await refresh();
      setSelectedDsId(json.data.id);
      setMsg("Immutable original dataset (v1) saved and validated.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateProcessedVersion(e: FormEvent) {
    e.preventDefault();
    if (!activeDs) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/datasets/${activeDs.id}/versions`, {
        method: "POST",
        body: JSON.stringify({
          excluded_row_indices: excludedIndices,
          notes: versionNotes,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Failed to create processed version."));
      setVersionModalOpen(false);
      setExcludedIndices([]);
      await refresh();
      setMsg(`Created processed dataset version v${json.data.versionNumber} (${json.data.rowCount} rows).`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to create processed version.");
    } finally {
      setBusy(false);
    }
  }

  async function handleFileSelect(file: File | null) {
    if (!file) return;
    setDsName(file.name.replace(/\.csv$/i, ""));
    setCsvText(await file.text());
  }

  async function handleManualExp(e: FormEvent) {
    e.preventDefault();
    if (!expTitle.trim()) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const trimmedObs = observedYield.trim();
      const res = await authFetch(`/api/v1/projects/${projectId}/experiments`, {
        method: "POST",
        body: JSON.stringify({
          title: expTitle,
          target_variable: targetVar,
          unit,
          provenance_category: provenance,
          observed_value: trimmedObs !== "" ? Number(trimmedObs) : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Failed to record experiment."));
      setExpTitle("");
      setObservedYield("");
      setExpModalOpen(false);
      await refresh();
      setMsg("Wet-lab experimental observation recorded.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to record experiment.");
    } finally {
      setBusy(false);
    }
  }

  const activeDs = datasets.find((d) => d.id === selectedDsId) ?? datasets[0] ?? null;
  const latestVer = activeDs?.versions[0] ?? null;
  const numericCols = latestVer?.rows[0]
    ? Object.keys(latestVer.rows[0]).filter((k) => k !== "__row_index" && Number.isFinite(Number(latestVer.rows[0][k])))
    : [];
  const targetCol = numericCols[numericCols.length - 1] ?? "yield_pct";
  const targetValues = useMemo(
    () => (latestVer ? latestVer.rows.map((r) => Number(r[targetCol])).filter(Number.isFinite) : []),
    [latestVer, targetCol]
  );

  const plotTraces: PlotlyTrace[] = latestVer
    ? [
        {
          type: "scatter",
          mode: "lines+markers",
          name: `Observed ${targetCol}`,
          x: latestVer.rows.map((r, i) => `Row ${r.__row_index ?? i + 1}`),
          y: latestVer.rows.map((r) => Number(r[targetCol]) || 0),
          line: { color: CHART_COLORS.actualObserved, width: 2 },
          marker: { color: CHART_COLORS.actualObserved, size: 7 },
        },
      ]
    : [];

  const expCols: DataColumn<ExperimentItem>[] = [
    {
      key: "id",
      header: "Experiment ID",
      render: (e) => <span className="lg-code-id text-[var(--lg-text-muted)]">{e.id.slice(0, 8)}</span>,
    },
    {
      key: "title",
      header: "Experiment & Parameters",
      sortValue: (e) => e.title,
      render: (e) => (
        <div>
          <div className="font-semibold text-[var(--lg-text-primary)]">{e.title}</div>
          {Object.keys(e.parameters ?? {}).length > 0 && (
            <div className="lg-code-id text-[11px] text-[var(--lg-text-muted)] break-words">
              {JSON.stringify(e.parameters)}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "target",
      header: "Dependent Variable",
      render: (e) => (
        <span className="lg-code-id text-[var(--lg-text-secondary)]">{e.results[0]?.targetVariable ?? "—"}</span>
      ),
    },
    {
      key: "yield",
      header: "Observed Outcome (Wet-Lab)",
      align: "right",
      render: (e) =>
        e.results.length > 0 ? (
          <span className="lg-num font-semibold text-[var(--lg-success-text)]">
            {e.results[0].observedValue} {e.results[0].unit}
          </span>
        ) : (
          <span className="text-[var(--lg-text-muted)]">Pending</span>
        ),
    },
    {
      key: "status",
      header: "Provenance",
      render: (e) => (
        <StatusIndicator label={e.provenanceCategory} tone={toneForStatus(e.provenanceCategory)} />
      ),
    },
    {
      key: "date",
      header: "Recorded Date",
      align: "right",
      sortValue: (e) => new Date(e.createdAt).getTime(),
      render: (e) => (
        <span className="lg-meta lg-num">
          {formatDateTime(e.createdAt)}
        </span>
      ),
    },
  ];

  const showDatasets = sectionMode === "all" || sectionMode === "datasets";
  const showExperiments = sectionMode === "all" || sectionMode === "experiments";

  return (
    <div className="space-y-6">
      {!embedded ? (
        <PageHeader
          title="Experiment Analysis"
          description="Ingest immutable CSV datasets, curate cleaned dataset versions, inspect observed wet-lab records, and diagnose target distributions."
          secondaryActions={
            <SecondaryButton
              icon={<FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setExpModalOpen(true)}
            >
              Record Wet-Lab Result
            </SecondaryButton>
          }
          primaryAction={
            <PrimaryButton
              icon={<FileUp className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setUploadModalOpen(true)}
            >
              Upload Dataset (CSV)
            </PrimaryButton>
          }
        />
      ) : (
        <SectionHeader
          title={sectionMode === "experiments" ? "Wet-Lab Experimental Records" : "Datasets & Experimental Analysis"}
          actions={
            <>
              {showExperiments && (
                <SecondaryButton
                  icon={<FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => setExpModalOpen(true)}
                >
                  Record Wet-Lab Result
                </SecondaryButton>
              )}
              {showDatasets && (
                <PrimaryButton
                  icon={<FileUp className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => setUploadModalOpen(true)}
                >
                  Upload Dataset (CSV)
                </PrimaryButton>
              )}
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

      {showDatasets && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionHeader
              title={`Experimental Datasets (${datasets.length})`}
              description="Original v1 uploads remain cryptographically immutable; create processed v2+ versions without overwriting raw observations."
            />
            {activeDs && latestVer && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Select dataset"
                  value={activeDs.id}
                  onChange={(e) => setSelectedDsId(e.target.value)}
                  className="lg-select px-3 py-1.5"
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.versions.length} ver.)
                    </option>
                  ))}
                </select>
                <SecondaryButton
                  icon={<Filter className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => {
                    setExcludedIndices([]);
                    setVersionModalOpen(true);
                  }}
                >
                  Create Cleaned Version
                </SecondaryButton>
              </div>
            )}
          </div>

          {!activeDs || !latestVer ? (
            <EmptyState
              icon={<FileUp className="h-7 w-7" aria-hidden="true" />}
              title="No experimental datasets uploaded"
              description="Upload a CSV file or sample table to validate ranges, detect outliers, and unlock predictive modeling."
              action={
                <PrimaryButton onClick={() => setUploadModalOpen(true)}>
                  Upload First Dataset
                </PrimaryButton>
              }
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="lg-card lg:col-span-2 p-4 space-y-2">
                <SectionHeader
                  level="card"
                  title={`${activeDs.name} — Observed ${targetCol} Profile (v${latestVer.versionNumber})`}
                  description={`${latestVer.rowCount} rows · Provenance: ${activeDs.provenanceCategory}`}
                />
                <PlotlyChart
                  data={plotTraces}
                  layout={{
                    xaxis: { title: { text: "Dataset Row Index" } },
                    yaxis: { title: { text: `${targetCol} (Observed)` } },
                  }}
                  emptyLabel="No numeric target rows found."
                />
              </div>

              <div className="lg-card p-4 space-y-3">
                <SectionHeader level="card" title="Dataset Validation Summary" />
                <dl className="space-y-2.5 text-[13px]">
                  <div className="flex justify-between gap-2 border-b border-[var(--lg-border-subtle)] pb-1.5">
                    <dt className="text-[var(--lg-text-muted)]">Active Version</dt>
                    <dd className="lg-num text-[var(--lg-text-primary)] font-semibold">
                      v{latestVer.versionNumber} ({latestVer.isOriginal ? "immutable v1" : "processed"})
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-[var(--lg-border-subtle)] pb-1.5">
                    <dt className="text-[var(--lg-text-muted)]">Row Count</dt>
                    <dd className="lg-num font-medium text-[var(--lg-text-primary)]">{latestVer.rowCount}</dd>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-[var(--lg-border-subtle)] pb-1.5">
                    <dt className="text-[var(--lg-text-muted)]">Missing Cells</dt>
                    <dd className="lg-num font-medium text-[var(--lg-text-primary)]">{latestVer.validationReport?.missing_cells?.length ?? 0}</dd>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-[var(--lg-border-subtle)] pb-1.5">
                    <dt className="text-[var(--lg-text-muted)]">Outlier Flags</dt>
                    <dd className="lg-num font-medium text-[var(--lg-text-primary)]">{latestVer.validationReport?.outlier_flags?.length ?? 0}</dd>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-[var(--lg-border-subtle)] pb-1.5">
                    <dt className="text-[var(--lg-text-muted)]">Duplicate Rows</dt>
                    <dd className="lg-num font-medium text-[var(--lg-text-primary)]">{latestVer.validationReport?.duplicate_row_indices?.length ?? 0}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--lg-text-muted)]">Target Mean / Max</dt>
                    <dd className="lg-num font-medium text-[var(--lg-text-primary)]">
                      {targetValues.length > 0
                        ? `${(targetValues.reduce((a, b) => a + b, 0) / targetValues.length).toFixed(2)} / ${Math.max(...targetValues).toFixed(2)}`
                        : "—"}
                    </dd>
                  </div>
                </dl>
                <div className="lg-code-id text-[11px] text-[var(--lg-text-muted)] break-all" title={latestVer.dataSha256}>
                  SHA-256: {latestVer.dataSha256}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {showExperiments && (
        <section className="space-y-3">
          <SectionHeader
            title={`Observed Wet-Lab Experiments (${experiments.length})`}
            description="Actual experimental measurements logged manually—kept strictly separate from model predictions."
          />
          <DataTable
            rows={experiments}
            columns={expCols}
            rowKey={(e) => e.id}
            loading={loading}
            pageSize={8}
            emptyTitle="No manual wet-lab experiments recorded"
            emptyDescription="Record individual laboratory runs alongside observed assay yields."
            emptyAction={
              <SecondaryButton onClick={() => setExpModalOpen(true)}>
                Record First Wet-Lab Result
              </SecondaryButton>
            }
          />
        </section>
      )}

      {/* Upload Dataset Modal */}
      <Modal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        title="Upload Experimental Dataset (Immutable v1)"
        description="Preserves exact original CSV rows with SHA-256 digest and schema validation."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleUpload} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="lg-label">
                Dataset Name <span className="text-[var(--lg-error-text)]">*</span>
              </label>
              <input
                required
                value={dsName}
                onChange={(e) => setDsName(e.target.value)}
                className="lg-input w-full px-3 py-2"
              />
            </div>
            <div className="space-y-1">
              <label className="lg-label">Data Provenance</label>
              <select
                value={provenance}
                onChange={(e) => setProvenance(e.target.value)}
                className="lg-select w-full px-2.5 py-2"
              >
                <option value="user_entered">User-Entered Experimental</option>
                <option value="published_experimental">Published Experimental</option>
                <option value="simulated">Simulated Test Fixture</option>
                <option value="ai_interpreted">AI Interpretation</option>
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <label className="lg-label">Select CSV File (Optional)</label>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void handleFileSelect(e.target.files?.[0] ?? null)}
              className="lg-file-input w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">
              CSV Content <span className="text-[var(--lg-error-text)]">*</span>
            </label>
            <textarea
              required
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="lg-textarea w-full p-2.5 font-mono text-xs leading-relaxed"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <TertiaryButton onClick={() => setUploadModalOpen(false)}>Cancel</TertiaryButton>
            <PrimaryButton type="submit" loading={busy}>
              Save &amp; Validate v1
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Create Processed Dataset Version Modal */}
      <Modal
        open={versionModalOpen}
        onClose={() => setVersionModalOpen(false)}
        title="Create Processed Dataset Version"
        description="Select rows to exclude from immutable v1 while keeping the original dataset untouched."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleCreateProcessedVersion} className="space-y-3.5">
          <div className="space-y-1">
            <label className="lg-label">Version Notes</label>
            <input
              value={versionNotes}
              onChange={(e) => setVersionNotes(e.target.value)}
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">
              Exclude Rows ({excludedIndices.length} selected)
            </label>
            <div className="max-h-48 overflow-y-auto rounded-[var(--lg-radius-sm)] border border-[var(--lg-border-subtle)] divide-y divide-[var(--lg-border-subtle)]">
              {(activeDs?.versions.find((v) => v.isOriginal)?.rows ?? latestVer?.rows ?? []).map((r) => {
                const idx = Number(r.__row_index);
                const checked = excludedIndices.includes(idx);
                return (
                  <label key={idx} className="flex items-center gap-2 px-3 py-1.5 cursor-pointer hover:bg-[var(--lg-row-hover)] lg-code-id">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setExcludedIndices((prev) =>
                          e.target.checked ? [...prev, idx] : prev.filter((x) => x !== idx)
                        )
                      }
                      className="lg-checkbox"
                    />
                    <span className="text-[var(--lg-text-primary)]">Row #{idx}:</span>
                    <span className="text-[var(--lg-text-muted)] truncate">
                      {Object.entries(r)
                        .filter(([k]) => k !== "__row_index")
                        .map(([k, v]) => `${k}=${v}`)
                        .join(", ")}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <TertiaryButton onClick={() => setVersionModalOpen(false)}>Cancel</TertiaryButton>
            <PrimaryButton type="submit" loading={busy}>
              Save Processed Version
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Record Manual Wet-Lab Experiment Modal */}
      <Modal
        open={expModalOpen}
        onClose={() => setExpModalOpen(false)}
        title="Record Wet-Lab Experimental Observation"
        description="Log an observed outcome directly into the project experiment ledger."
      >
        <form onSubmit={handleManualExp} className="space-y-3.5">
          <div className="space-y-1">
            <label className="lg-label">
              Experiment Title <span className="text-[var(--lg-error-text)]">*</span>
            </label>
            <input
              required
              value={expTitle}
              onChange={(e) => setExpTitle(e.target.value)}
              placeholder="e.g. Run #13 Verification Batch"
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="lg-label">Target Variable</label>
              <input
                value={targetVar}
                onChange={(e) => setTargetVar(e.target.value)}
                className="lg-input w-full px-3 py-2 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="lg-label">Observed Value</label>
              <input
                type="number"
                step="any"
                value={observedYield}
                onChange={(e) => setObservedYield(e.target.value)}
                placeholder="e.g. 92.4"
                className="lg-input w-full px-3 py-2 lg-num"
              />
            </div>
            <div className="space-y-1">
              <label className="lg-label">Unit</label>
              <input
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="lg-input w-full px-3 py-2"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <TertiaryButton onClick={() => setExpModalOpen(false)}>Cancel</TertiaryButton>
            <PrimaryButton type="submit" loading={busy}>
              Save Observation
            </PrimaryButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}
