// src/components/workspace/OptimizationAndReports.tsx
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Cpu, Download, Eye, FileText, FlaskConical, Play } from "lucide-react";
import type { PlotlyTrace } from "plotly.js-dist-min";
import { PlotlyChart } from "../charts/PlotlyChart.tsx";
import { buildUncertaintyBandTraces, CHART_COLORS } from "../../lib/designTokens.ts";
import { authFetch } from "../../lib/firebase.ts";
import {
  extractErrorMessage,
  formatDateTime,
  type DatasetItem,
  type ModelVersionItem,
  type OptimizationRunItem,
  type RecommendationItem,
  type ReportItem,
} from "../../lib/workspaceTypes.ts";
import {
  DataTable,
  DetailDrawer,
  EmptyState,
  FeedbackBanners,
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

export function ModelingView({
  projectId,
  embedded = false,
}: {
  projectId: string;
  embedded?: boolean;
}) {
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [models, setModels] = useState<ModelVersionItem[]>([]);
  const [selectedVerId, setSelectedVerId] = useState("");
  const [targetCol, setTargetCol] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function refresh(resetSelection = false) {
    setLoading(true);
    try {
      const [dRes, mRes] = await Promise.all([
        authFetch(`/api/v1/projects/${projectId}/datasets`),
        authFetch(`/api/v1/projects/${projectId}/modeling/workspace`),
      ]);
      const dJson = (await dRes.json()) as { data?: DatasetItem[] };
      const mJson = (await mRes.json()) as {
        data?: { models: ModelVersionItem[]; runs: OptimizationRunItem[] };
      };
      if (!dRes.ok) throw new Error(extractErrorMessage(dJson, "Unable to load datasets."));
      if (!mRes.ok) throw new Error(extractErrorMessage(mJson, "Unable to load modeling workspace."));
      const dsList = dJson.data ?? [];
      setDatasets(dsList);
      setModels(mJson.data?.models ?? []);
      const firstVer = dsList[0]?.versions[0];
      if (resetSelection || !selectedVerId) {
        if (firstVer) {
          setSelectedVerId(firstVer.id);
          const cols = Object.keys(firstVer.rows[0] ?? {}).filter((k) => k !== "__row_index");
          setTargetCol(cols[cols.length - 1] ?? "");
        } else {
          setSelectedVerId("");
          setTargetCol("");
        }
      }
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to load modeling workspace.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setMsg(null);
    setErr(null);
    void refresh(true);
  }, [projectId]);

  async function handleTrain() {
    if (!selectedVerId || !targetCol) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/models/train`, {
        method: "POST",
        body: JSON.stringify({ dataset_version_id: selectedVerId, target_column: targetCol }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Training failed."));
      await refresh();
      setMsg("Trained DummyRegressor, RandomForestRegressor, and GaussianProcessRegressor.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Training failed.");
    } finally {
      setBusy(false);
    }
  }

  const allVersions = datasets.flatMap((d) =>
    d.versions.map((v) => ({
      id: v.id,
      label: `${d.name} (v${v.versionNumber}, ${v.rowCount} rows)`,
      cols: Object.keys(v.rows[0] ?? {}).filter((k) => k !== "__row_index"),
    }))
  );
  const selectedCols = allVersions.find((v) => v.id === selectedVerId)?.cols ?? [];
  const latestGp = models.find((m) => m.algorithm === "GaussianProcessRegressor") ?? models[0];
  const bestR2 = models.length > 0 ? Math.max(...models.map((m) => m.metrics.r2)) : null;

  const predActualTraces: PlotlyTrace[] = latestGp?.predictionsPreview?.length
    ? (() => {
        const vals = latestGp.predictionsPreview.flatMap((p) => [p.actual, p.predicted]);
        const minV = Math.min(...vals);
        const maxV = Math.max(...vals);
        return [
          {
            type: "scatter",
            mode: "lines",
            name: "1:1 Ideal Parity",
            x: [minV, maxV],
            y: [minV, maxV],
            line: { color: CHART_COLORS.baselineRandom, dash: "dash", width: 1.5 },
          },
          {
            type: "scatter",
            mode: "markers",
            name: `${latestGp.algorithm} Prediction (±1σ)`,
            x: latestGp.predictionsPreview.map((p) => p.actual),
            y: latestGp.predictionsPreview.map((p) => p.predicted),
            error_y: {
              type: "data",
              array: latestGp.predictionsPreview.map((p) => p.std),
              visible: true,
              color: CHART_COLORS.uncertaintyErrorBar,
            },
            marker: { color: CHART_COLORS.modelPrediction, size: 9 },
          },
        ] satisfies PlotlyTrace[];
      })()
    : [];

  const modelCols: DataColumn<ModelVersionItem>[] = [
    {
      key: "algo",
      header: "Model Name",
      sortValue: (m) => m.algorithm,
      render: (m) => (
        <div>
          <div className="font-semibold text-[var(--lg-text-primary)]">{m.algorithm}</div>
          <div className="lg-meta">
            Target: <span className="lg-code-id">{m.targetColumn}</span>
          </div>
        </div>
      ),
    },
    {
      key: "id",
      header: "Model Version",
      render: (m) => <span className="lg-code-id text-[var(--lg-text-muted)]">{m.id.slice(0, 8)}</span>,
    },
    {
      key: "ds",
      header: "Dataset Version",
      render: (m) => (
        <span className="text-xs text-[var(--lg-text-muted)]">
          {allVersions.find((v) => v.id === m.datasetVersionId)?.label ?? m.datasetVersionId.slice(0, 8)}
        </span>
      ),
    },
    {
      key: "mae",
      header: "MAE",
      align: "right",
      sortValue: (m) => m.metrics.mae,
      render: (m) => m.metrics.mae.toFixed(3),
    },
    {
      key: "rmse",
      header: "RMSE",
      align: "right",
      sortValue: (m) => m.metrics.rmse,
      render: (m) => m.metrics.rmse.toFixed(3),
    },
    {
      key: "r2",
      header: "R²",
      align: "right",
      sortValue: (m) => m.metrics.r2,
      render: (m) => m.metrics.r2.toFixed(3),
    },
    {
      key: "split",
      header: "Split (Train/Test)",
      align: "right",
      render: (m) => `${m.metrics.n_train} / ${m.metrics.n_test}`,
    },
    {
      key: "date",
      header: "Training Date",
      align: "right",
      sortValue: (m) => new Date(m.createdAt).getTime(),
      render: (m) => <span className="lg-meta lg-num">{formatDateTime(m.createdAt)}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      {!embedded ? (
        <PageHeader
          title="Predictive Modelling"
          description="Train deterministic baseline, Random Forest, and Gaussian Process surrogates with out-of-sample uncertainty quantification."
          primaryAction={
            <PrimaryButton
              loading={busy}
              disabled={!selectedVerId || !targetCol}
              icon={<Cpu className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleTrain()}
            >
              Train Surrogate Models
            </PrimaryButton>
          }
        />
      ) : (
        <SectionHeader
          title="Predictive Modelling & Surrogate Evaluation"
          actions={
            <PrimaryButton
              loading={busy}
              disabled={!selectedVerId || !targetCol}
              icon={<Cpu className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleTrain()}
            >
              Train Surrogate Models
            </PrimaryButton>
          }
        />
      )}

      <FeedbackBanners
        msg={msg}
        err={err}
        onClearMsg={() => setMsg(null)}
        onClearErr={() => setErr(null)}
      />

      {/* Training Configuration */}
      <div className="lg-card p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="lg-label">Dataset Version</label>
          <select
            aria-label="Dataset version for modeling"
            value={selectedVerId}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedVerId(nextId);
              const nextVer = allVersions.find((v) => v.id === nextId);
              if (nextVer && nextVer.cols.length > 0 && !nextVer.cols.includes(targetCol)) {
                setTargetCol(nextVer.cols[nextVer.cols.length - 1]);
              }
            }}
            className="lg-select w-full px-3 py-2"
          >
            <option value="">Select dataset version...</option>
            {allVersions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="lg-label">Target Response Variable</label>
          <select
            aria-label="Target column"
            value={targetCol}
            onChange={(e) => setTargetCol(e.target.value)}
            className="lg-select w-full px-3 py-2"
          >
            {selectedCols.length === 0 && <option value="">No columns available</option>}
            {selectedCols.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Model Comparison Table */}
      <section className="space-y-3">
        <SectionHeader title={`Trained Surrogate Models (${models.length})`} />
        <DataTable
          rows={models}
          columns={modelCols}
          rowKey={(m) => m.id}
          loading={loading}
          pageSize={8}
          emptyTitle="No trained surrogate models yet"
          emptyDescription="Select a dataset version and target variable above, then click 'Train Surrogate Models'."
        />
      </section>

      {/* Predicted vs Actual Diagnostic Chart + Supporting Metrics */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg-card lg:col-span-2 p-4 space-y-2">
          <SectionHeader
            level="card"
            title="Predicted Mean (±1σ Uncertainty) vs. Actual Holdout Observations"
            description={
              latestGp
                ? `Evaluating ${latestGp.algorithm} on holdout test observations.`
                : "Train models to inspect calibration and uncertainty."
            }
          />
          <PlotlyChart
            data={predActualTraces}
            layout={{
              xaxis: { title: { text: `Actual Observed (${targetCol || "Target"})` } },
              yaxis: { title: { text: `Model Predicted (${targetCol || "Target"}) ± 1σ` } },
            }}
            emptyLabel="Train surrogate models to visualize predicted vs. actual calibration."
          />
        </div>

        <div className="space-y-3">
          <MetricCard
            label="Best Surrogate R²"
            value={bestR2 !== null ? bestR2.toFixed(3) : "—"}
            sublabel={latestGp ? `Latest: ${latestGp.algorithm}` : "No models trained"}
          />
          <MetricCard
            label="Latest GP Test RMSE"
            value={latestGp ? latestGp.metrics.rmse.toFixed(3) : "—"}
            sublabel={latestGp ? `MAE: ${latestGp.metrics.mae.toFixed(3)}` : "Pending training"}
          />
        </div>
      </section>
    </div>
  );
}

export function OptimizationView({
  projectId,
  embedded = false,
}: {
  projectId: string;
  embedded?: boolean;
}) {
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [runs, setRuns] = useState<OptimizationRunItem[]>([]);
  const [selectedVerId, setSelectedVerId] = useState("");
  const [targetCol, setTargetCol] = useState("");
  const [objectiveMode, setObjectiveMode] = useState<"maximize" | "minimize">("maximize");
  const [acq, setAcq] = useState<"EI" | "UCB">("EI");
  const [budget, setBudget] = useState(5);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [obsTargetRec, setObsTargetRec] = useState<RecommendationItem | null>(null);
  const [obsValue, setObsValue] = useState("");

  async function refresh(resetSelection = false) {
    setLoading(true);
    try {
      const [dRes, mRes] = await Promise.all([
        authFetch(`/api/v1/projects/${projectId}/datasets`),
        authFetch(`/api/v1/projects/${projectId}/modeling/workspace`),
      ]);
      const dJson = (await dRes.json()) as { data?: DatasetItem[] };
      const mJson = (await mRes.json()) as {
        data?: { models: ModelVersionItem[]; runs: OptimizationRunItem[] };
      };
      if (!dRes.ok) throw new Error(extractErrorMessage(dJson, "Unable to load datasets."));
      if (!mRes.ok) throw new Error(extractErrorMessage(mJson, "Unable to load optimization runs."));
      const dsList = dJson.data ?? [];
      setDatasets(dsList);
      setRuns(mJson.data?.runs ?? []);
      const firstVer = dsList[0]?.versions[0];
      if (resetSelection || !selectedVerId) {
        if (firstVer) {
          setSelectedVerId(firstVer.id);
          const cols = Object.keys(firstVer.rows[0] ?? {}).filter((k) => k !== "__row_index");
          setTargetCol(cols[cols.length - 1] ?? "");
        } else {
          setSelectedVerId("");
          setTargetCol("");
        }
      }
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to load optimization workspace.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setMsg(null);
    setErr(null);
    setObsTargetRec(null);
    void refresh(true);
  }, [projectId]);

  async function handleOptimize() {
    if (!selectedVerId || !targetCol) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/optimization/runs`, {
        method: "POST",
        body: JSON.stringify({
          dataset_version_id: selectedVerId,
          target_column: targetCol,
          objective_mode: objectiveMode,
          acquisition_function: acq,
          budget_iterations: budget,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Optimization failed."));
      await refresh();
      setMsg(`Generated ${json.data.recommendations.length} constrained BO candidate(s).`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Optimization failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveObserved(e: FormEvent) {
    e.preventDefault();
    if (!obsTargetRec || obsValue.trim() === "") return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(
        `/api/v1/projects/${projectId}/recommendations/${obsTargetRec.id}/review`,
        {
          method: "PATCH",
          body: JSON.stringify({
            review_status: "observed",
            actual_observed_value: Number(obsValue),
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Unable to save observation."));
      setObsTargetRec(null);
      setObsValue("");
      await refresh();
      setMsg("Actual wet-lab observation logged against recommendation.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Unable to save observation.");
    } finally {
      setBusy(false);
    }
  }

  const allVersions = datasets.flatMap((d) =>
    d.versions.map((v) => ({
      id: v.id,
      label: `${d.name} (v${v.versionNumber}, ${v.rowCount} rows)`,
      cols: Object.keys(v.rows[0] ?? {}).filter((k) => k !== "__row_index"),
    }))
  );
  const selectedCols = allVersions.find((v) => v.id === selectedVerId)?.cols ?? [];
  const latestRun = runs[0] ?? null;

  const recRows = useMemo(
    () =>
      latestRun
        ? latestRun.recommendations.map((r) => ({
            ...r,
            acquisitionLabel: latestRun.acquisitionFunction,
          }))
        : [],
    [latestRun]
  );

  const benchTraces: PlotlyTrace[] = latestRun?.benchmarkReport?.steps?.length
    ? [
        {
          type: "scatter",
          mode: "lines+markers",
          name: "Bayesian Optimization Best",
          x: latestRun.benchmarkReport.steps,
          y: latestRun.benchmarkReport.bo_best_mean ?? [],
          line: { color: CHART_COLORS.optimizationCandidate, width: 2 },
          marker: { color: CHART_COLORS.optimizationCandidate, size: 7 },
        },
        {
          type: "scatter",
          mode: "lines+markers",
          name: "Random Search Best",
          x: latestRun.benchmarkReport.steps,
          y: latestRun.benchmarkReport.random_best_mean ?? [],
          line: { color: CHART_COLORS.baselineRandom, dash: "dash", width: 1.5 },
          marker: { color: CHART_COLORS.baselineRandom, size: 6 },
        },
      ]
    : [];

  const candTraces: PlotlyTrace[] =
    latestRun && latestRun.recommendations.length > 0
      ? [
          ...buildUncertaintyBandTraces(
            latestRun.recommendations.map((r) => `Candidate #${r.iteration}`),
            latestRun.recommendations.map((r) => r.predictedMean),
            latestRun.recommendations.map((r) => r.predictedStd),
            "Model Predicted Mean"
          ),
          ...(latestRun.recommendations.some((r) => r.actualObservedValue !== null)
            ? [
                {
                  type: "scatter",
                  mode: "markers",
                  name: "Actual Wet-Lab Observed",
                  x: latestRun.recommendations
                    .filter((r) => r.actualObservedValue !== null)
                    .map((r) => `Candidate #${r.iteration}`),
                  y: latestRun.recommendations
                    .filter((r) => r.actualObservedValue !== null)
                    .map((r) => r.actualObservedValue ?? 0),
                  marker: { color: CHART_COLORS.actualObserved, size: 10, symbol: "diamond" },
                } satisfies PlotlyTrace,
              ]
            : []),
        ]
      : [];

  const recCols: DataColumn<RecommendationItem & { acquisitionLabel: string }>[] = [
    {
      key: "id",
      header: "Rec. ID",
      sortValue: (r) => r.iteration,
      render: (r) => <span className="lg-code-id font-semibold text-[var(--lg-text-primary)]">#{r.iteration}</span>,
    },
    {
      key: "params",
      header: "Proposed Conditions",
      render: (r) => (
        <div className="lg-code-id text-[var(--lg-text-secondary)] max-w-xs break-words">
          {Object.entries(r.candidateParameters)
            .map(([k, v]) => `${k}=${v}`)
            .join(", ")}
        </div>
      ),
    },
    {
      key: "pred",
      header: "Predicted Yield (Model)",
      align: "right",
      sortValue: (r) => r.predictedMean,
      render: (r) => <span className="lg-num text-[var(--lg-accent-secondary)] font-semibold">{r.predictedMean.toFixed(2)}</span>,
    },
    {
      key: "std",
      header: "Uncertainty (±1σ)",
      align: "right",
      sortValue: (r) => r.predictedStd,
      render: (r) => `±${r.predictedStd.toFixed(2)}`,
    },
    {
      key: "acq",
      header: "Acquisition (EI/UCB)",
      align: "right",
      sortValue: (r) => r.acquisitionScore,
      render: (r) => r.acquisitionScore.toFixed(4),
    },
    {
      key: "obs",
      header: "Actual Observed (Wet-Lab)",
      align: "right",
      render: (r) =>
        r.actualObservedValue !== null ? (
          <span className="lg-num font-semibold text-[var(--lg-success-text)]">{r.actualObservedValue}</span>
        ) : (
          <span className="text-[var(--lg-text-muted)]">Not run yet</span>
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (r) => <StatusIndicator label={r.reviewStatus} tone={toneForStatus(r.reviewStatus)} />,
    },
    {
      key: "actions",
      header: "Action",
      align: "right",
      render: (r) => (
        <SecondaryButton
          onClick={() => {
            setObsTargetRec(r);
            setObsValue(r.actualObservedValue !== null ? String(r.actualObservedValue) : "");
          }}
        >
          <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
          {r.actualObservedValue !== null ? "Update Observed" : "Log Lab Outcome"}
        </SecondaryButton>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {!embedded ? (
        <PageHeader
          title="Optimization Laboratory"
          description="Generate constrained Bayesian Optimization candidates, benchmark against Random Search, and log wet-lab validation outcomes."
          primaryAction={
            <PrimaryButton
              loading={busy}
              disabled={!selectedVerId || !targetCol}
              icon={<Play className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleOptimize()}
            >
              Run Optimization
            </PrimaryButton>
          }
        />
      ) : (
        <SectionHeader
          title="Bayesian Optimization Laboratory"
          actions={
            <PrimaryButton
              loading={busy}
              disabled={!selectedVerId || !targetCol}
              icon={<Play className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleOptimize()}
            >
              Run Optimization
            </PrimaryButton>
          }
        />
      )}

      <FeedbackBanners
        msg={msg}
        err={err}
        onClearMsg={() => setMsg(null)}
        onClearErr={() => setErr(null)}
      />

      {/* Optimization Parameter Form */}
      <div className="lg-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="lg:col-span-2 space-y-1">
          <label className="lg-label">Dataset Version</label>
          <select
            value={selectedVerId}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedVerId(nextId);
              const nextVer = allVersions.find((v) => v.id === nextId);
              if (nextVer && nextVer.cols.length > 0 && !nextVer.cols.includes(targetCol)) {
                setTargetCol(nextVer.cols[nextVer.cols.length - 1]);
              }
            }}
            className="lg-select w-full px-2.5 py-2"
          >
            <option value="">Select dataset version...</option>
            {allVersions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="lg-label">Target Variable</label>
          <select
            value={targetCol}
            onChange={(e) => setTargetCol(e.target.value)}
            className="lg-select w-full px-2.5 py-2"
          >
            {selectedCols.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="lg-label">Objective &amp; Acquisition</label>
          <div className="flex gap-1.5">
            <select
              aria-label="Objective mode"
              value={objectiveMode}
              onChange={(e) => setObjectiveMode(e.target.value as "maximize" | "minimize")}
              className="lg-select w-1/2 px-2 py-2"
            >
              <option value="maximize">Maximize</option>
              <option value="minimize">Minimize</option>
            </select>
            <select
              aria-label="Acquisition function"
              value={acq}
              onChange={(e) => setAcq(e.target.value as "EI" | "UCB")}
              className="lg-select w-1/2 px-2 py-2"
            >
              <option value="EI">EI</option>
              <option value="UCB">UCB</option>
            </select>
          </div>
        </div>
        <div className="space-y-1">
          <label className="lg-label">Budget (Candidates)</label>
          <input
            type="number"
            min={1}
            max={10}
            value={budget}
            onChange={(e) => setBudget(Number(e.target.value))}
            className="lg-input w-full px-3 py-2 lg-num"
          />
        </div>
      </div>

      {/* Recommendations DataTable */}
      <section className="space-y-3">
        <SectionHeader
          title={`Ranked Optimization Recommendations${latestRun ? ` (${latestRun.acquisitionFunction} · ${latestRun.objectiveMode})` : ""}`}
          description="Model predictions (±1σ) remain strictly separated from wet-lab observed outcomes."
        />
        <DataTable
          rows={recRows}
          columns={recCols}
          rowKey={(r) => r.id}
          loading={loading}
          pageSize={10}
          emptyTitle="No optimization runs executed yet"
          emptyDescription="Choose a validated dataset version above and click 'Run Optimization' to generate next-experiment recommendations."
        />
      </section>

      {/* Optimization Visualisations */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="lg-card p-4 space-y-2">
          <SectionHeader
            level="card"
            title="Candidate Predictions (±1σ) vs. Actual Wet-Lab Observations"
            description="Blue curve and shaded band show surrogate mean ±1σ; emerald diamonds mark confirmed wet-lab results."
          />
          <PlotlyChart
            data={candTraces}
            layout={{
              xaxis: { title: { text: "Candidate Recommendation" } },
              yaxis: { title: { text: targetCol || "Target Value" } },
            }}
            emptyLabel="Run Bayesian Optimization to plot candidate uncertainty."
          />
        </div>

        <div className="lg-card p-4 space-y-2">
          <SectionHeader
            level="card"
            title="BO vs. Random Search Benchmark Trajectory"
            description="Compares cumulative best objective found by Bayesian Optimization against uniform random sampling."
          />
          <PlotlyChart
            data={benchTraces}
            layout={{
              xaxis: { title: { text: "Evaluation Step" } },
              yaxis: { title: { text: `Cumulative Best (${targetCol || "Target"})` } },
            }}
            emptyLabel="Run Bayesian Optimization to view Random Search benchmark comparison."
          />
        </div>
      </section>

      {/* Log Wet-Lab Result Modal */}
      <Modal
        open={Boolean(obsTargetRec)}
        onClose={() => setObsTargetRec(null)}
        title={`Log Wet-Lab Observation for Candidate #${obsTargetRec?.iteration ?? ""}`}
        description="Records an empirical laboratory measurement without altering the model's original prediction."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveObserved} className="space-y-4">
          {obsTargetRec && (
            <div className="lg-panel-subtle p-3 space-y-1.5 lg-secondary">
              <div className="lg-code-id text-[var(--lg-text-secondary)]">
                Conditions: {JSON.stringify(obsTargetRec.candidateParameters)}
              </div>
              <div className="lg-num font-medium text-[var(--lg-accent-secondary)]">
                Model Prediction: {obsTargetRec.predictedMean.toFixed(2)} ±{" "}
                {obsTargetRec.predictedStd.toFixed(2)}
              </div>
            </div>
          )}
          <div className="space-y-1">
            <label className="lg-label">
              Actual Observed Outcome ({targetCol || "Target"}) <span className="text-[var(--lg-error-text)]">*</span>
            </label>
            <input
              required
              type="number"
              step="any"
              value={obsValue}
              onChange={(e) => setObsValue(e.target.value)}
              placeholder="e.g. 93.1"
              className="lg-input w-full px-3 py-2 lg-num"
            />
          </div>
          <div className="flex justify-end gap-2">
            <TertiaryButton onClick={() => setObsTargetRec(null)}>Cancel</TertiaryButton>
            <PrimaryButton type="submit" loading={busy}>
              Save Observation
            </PrimaryButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ReportsView({
  projectId,
  embedded = false,
}: {
  projectId: string;
  embedded?: boolean;
}) {
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [title, setTitle] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  async function refresh(resetSelection = false) {
    setLoading(true);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/reports`);
      const json = (await res.json()) as { data?: ReportItem[] };
      if (!res.ok) throw new Error(extractErrorMessage(json, "Unable to load research reports."));
      const list = json.data ?? [];
      setReports(list);
      if (resetSelection) {
        setSelectedId(list[0]?.id ?? null);
      } else if (list.length > 0 && !selectedId) {
        setSelectedId(list[0].id);
      }
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Unable to load research reports.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setMsg(null);
    setErr(null);
    void refresh(true);
  }, [projectId]);

  async function handleGenerate(e?: FormEvent) {
    if (e) e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/reports/generate`, {
        method: "POST",
        body: JSON.stringify({ title }),
      });
      const json = (await res.json()) as { data?: ReportItem };
      if (!res.ok) throw new Error(extractErrorMessage(json, "Report generation failed."));
      setTitle("");
      setCreateOpen(false);
      await refresh();
      if (json.data) setSelectedId(json.data.id);
      setMsg("Reproducible 11-section report generated with SHA-256 checksum.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Report generation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload(rep: ReportItem, format: "markdown" | "json") {
    setErr(null);
    try {
      const res = await authFetch(
        `/api/v1/projects/${projectId}/reports/${rep.id}/export?format=${format}`
      );
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(extractErrorMessage(json, "Export download failed."));
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `labgenius-${rep.id.slice(0, 8)}.${format === "json" ? "json" : "md"}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Export download failed.");
    }
  }

  const active = reports.find((r) => r.id === selectedId) ?? reports[0] ?? null;

  const repCols: DataColumn<ReportItem>[] = [
    {
      key: "title",
      header: "Report Title",
      render: (r) => (
        <div>
          <div
            className={`font-semibold ${
              active?.id === r.id ? "text-[var(--lg-accent-primary)]" : "text-[var(--lg-text-primary)]"
            }`}
          >
            {r.title}
          </div>
          <div className="lg-code-id text-[11px] text-[var(--lg-text-muted)]">
            SHA-256: {r.contentSha256.slice(0, 16)}...
          </div>
        </div>
      ),
    },
    {
      key: "date",
      header: "Generated",
      align: "right",
      render: (r) => (
        <span className="lg-meta lg-num">
          {formatDateTime(r.createdAt)}
        </span>
      ),
    },
    {
      key: "inspect",
      header: "View",
      align: "right",
      render: (r) => (
        <SecondaryButton onClick={() => setSelectedId(r.id)}>
          <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Open
        </SecondaryButton>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {!embedded ? (
        <PageHeader
          title="Research Reports"
          description="Compile reproducible 11-section scientific audit reports with explicit epistemic labels and cryptographic SHA-256 checksums."
          primaryAction={
            <PrimaryButton
              loading={busy}
              icon={<FileText className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setCreateOpen(true)}
            >
              Generate Research Report
            </PrimaryButton>
          }
        />
      ) : (
        <SectionHeader
          title="Research Reports"
          actions={
            <PrimaryButton
              loading={busy}
              icon={<FileText className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setCreateOpen(true)}
            >
              Generate Research Report
            </PrimaryButton>
          }
        />
      )}

      <FeedbackBanners
        msg={msg}
        err={err}
        onClearMsg={() => setMsg(null)}
        onClearErr={() => setErr(null)}
      />

      {reports.length === 0 && !loading ? (
        <EmptyState
          icon={<FileText className="h-8 w-8" aria-hidden="true" />}
          title="No audit reports generated yet"
          description="Compile literature findings, approved hypotheses, dataset versions, model performance, and Bayesian optimization outcomes into a reproducible 11-section report."
          action={
            <PrimaryButton onClick={() => setCreateOpen(true)}>
              Generate First Report
            </PrimaryButton>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          <div className="space-y-2">
            <SectionHeader title={`Report Archive (${reports.length})`} />
            <DataTable
              rows={reports}
              columns={repCols}
              rowKey={(r) => r.id}
              loading={loading}
              pageSize={6}
            />
          </div>

          {active && (
            <div className="lg-card lg:col-span-2 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--lg-border-subtle)] pb-3">
                <div className="min-w-0 space-y-0.5">
                  <h3 className="lg-section-title">{active.title}</h3>
                  <div className="lg-code-id text-[11px] text-[var(--lg-text-muted)] break-all">
                    SHA-256: {active.contentSha256}
                  </div>
                </div>
                <div className="flex gap-2">
                  <SecondaryButton
                    icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => void handleDownload(active, "markdown")}
                  >
                    Export Markdown
                  </SecondaryButton>
                  <SecondaryButton
                    icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => void handleDownload(active, "json")}
                  >
                    Export JSON
                  </SecondaryButton>
                </div>
              </div>
              <div className="space-y-3">
                {active.sections.map((s) => (
                  <div key={s.number} className="lg-panel-subtle p-4 space-y-1.5">
                    <div className="flex flex-wrap justify-between gap-2 items-baseline">
                      <h4 className="lg-card-title">
                        {s.number}. {s.title}
                      </h4>
                      <span className="lg-code-id text-[11px] text-[var(--lg-text-muted)]">{s.epistemic_class}</span>
                    </div>
                    <pre className="whitespace-pre-wrap font-sans lg-prose">
                      {s.content}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Generate 11-Section Research Report"
        description="Compiles live project records into an immutable Markdown + JSON audit document."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleGenerate} className="space-y-4">
          <div className="space-y-1">
            <label className="lg-label">Report Title (Optional)</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Defaults to Project Title — Research Audit Report"
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2">
            <TertiaryButton onClick={() => setCreateOpen(false)}>Cancel</TertiaryButton>
            <PrimaryButton type="submit" loading={busy}>
              Generate Report
            </PrimaryButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}
