"use client";

import { useEffect, useState } from "react";
import { Check, Play, Sparkles, X } from "lucide-react";
import type { PlotlyTrace } from "plotly.js-dist-min";
import { PlotlyChart } from "@/components/charts/PlotlyChart";
import {
  ApiClientError,
  createOptimizationRun,
  listOptimizationRuns,
  listProjectDatasets,
  listProjectModels,
  reviewRecommendation,
  runOptimizationBenchmark,
  trainProjectModels,
  type AcquisitionFunction,
  type BenchmarkIterationStat,
  type DatasetRecord,
  type ExperimentSchemaConfig,
  type ModelEvalPoint,
  type ModelVersionRecord,
  type ObjectiveMode,
  type OptimizationRunRecord,
  type RecommendationRecord,
} from "@/lib/api-client";

interface OptimizationWorkbenchProps {
  apiBaseUrl: string;
  accessToken: string;
  projectId: string;
  experimentSchema: ExperimentSchemaConfig;
  isReadOnly: boolean;
}

function PredictedVsActualPlot({ points }: { points: ModelEvalPoint[] }) {
  if (points.length === 0) {
    return (
      <div className="p-6 text-xs text-slate-500">
        Train a model on a dataset version to inspect Predicted vs Actual evaluation points.
      </div>
    );
  }
  const vals = points.flatMap((p) => [p.actual, p.predicted - p.predicted_std, p.predicted + p.predicted_std]);
  const minV = Math.floor(Math.min(...vals) - 4);
  const maxV = Math.ceil(Math.max(...vals) + 4);
  const span = Math.max(maxV - minV, 1);
  const w = 360;
  const h = 230;
  const pad = 34;
  const sx = (v: number) => pad + ((v - minV) / span) * (w - pad * 2);
  const sy = (v: number) => h - pad - ((v - minV) / span) * (h - pad * 2);

  const traces: PlotlyTrace[] = [
    {
      type: "scatter",
      mode: "lines",
      name: "Ideal Parity (y = x)",
      x: [minV, maxV],
      y: [minV, maxV],
      line: { color: "#94A3B8", width: 1.5, dash: "dash" },
      hoverinfo: "skip",
    },
    {
      type: "scatter",
      mode: "markers",
      name: "Test Split (±1σ)",
      x: points.map((p) => p.actual),
      y: points.map((p) => p.predicted),
      text: points.map(
        (p) =>
          `row=${p.row_index} | actual=${p.actual.toFixed(2)} | pred=${p.predicted.toFixed(2)} ± ${p.predicted_std.toFixed(2)}`
      ),
      error_y: {
        type: "data",
        array: points.map((p) => p.predicted_std),
        visible: true,
        color: "#93C5FD",
        thickness: 1.5,
      },
      marker: { color: "#2563EB", size: 8 },
    },
  ];

  const svgFallback = (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-56 bg-white">
      <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="#CBD5E1" strokeWidth="1" />
      <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="#CBD5E1" strokeWidth="1" />
      <line
        x1={sx(minV)}
        y1={sy(minV)}
        x2={sx(maxV)}
        y2={sy(maxV)}
        stroke="#94A3B8"
        strokeWidth="1"
        strokeDasharray="4 3"
      />
      {points.map((pt) => (
        <g key={pt.row_index}>
          <line
            x1={sx(pt.actual)}
            y1={sy(pt.predicted + pt.predicted_std)}
            x2={sx(pt.actual)}
            y2={sy(pt.predicted - pt.predicted_std)}
            stroke="#93C5FD"
            strokeWidth="1.5"
          />
          <circle cx={sx(pt.actual)} cy={sy(pt.predicted)} r="3.5" fill="#2563EB" />
        </g>
      ))}
    </svg>
  );

  return (
    <div className="p-2">
      <PlotlyChart
        testId="plotly-predicted-vs-actual"
        title="Observed vs Predicted (±1σ Uncertainty)"
        data={traces}
        height={240}
        layout={{
          xaxis: { title: { text: "Observed Target" }, gridcolor: "#F1F5F9" },
          yaxis: { title: { text: "Predicted (±1σ)" }, gridcolor: "#F1F5F9" },
        }}
        fallback={svgFallback}
      />
    </div>
  );
}

function ResidualsPlot({ points }: { points: ModelEvalPoint[] }) {
  if (points.length === 0) {
    return <div className="p-6 text-xs text-slate-500">No test-split residuals available yet.</div>;
  }
  const preds = points.map((p) => p.predicted);
  const resids = points.map((p) => p.residual);
  const minX = Math.min(...preds) - 2;
  const maxX = Math.max(...preds) + 2;
  const maxAbsR = Math.max(5, ...resids.map((r) => Math.abs(r))) * 1.15;
  const w = 360;
  const h = 230;
  const pad = 34;
  const sx = (v: number) => pad + ((v - minX) / Math.max(maxX - minX, 1)) * (w - pad * 2);
  const sy = (v: number) => h - pad - ((v + maxAbsR) / (2 * maxAbsR)) * (h - pad * 2);

  const traces: PlotlyTrace[] = [
    {
      type: "scatter",
      mode: "lines",
      name: "Zero Residual",
      x: [minX, maxX],
      y: [0, 0],
      line: { color: "#64748B", width: 1.5, dash: "dash" },
      hoverinfo: "skip",
    },
    {
      type: "scatter",
      mode: "markers",
      name: "Test Residuals",
      x: preds,
      y: resids,
      text: points.map(
        (p) => `row=${p.row_index} | residual=${p.residual.toFixed(2)} | actual=${p.actual.toFixed(2)}`
      ),
      marker: {
        size: 8,
        color: resids.map((r) => (Math.abs(r) > 8 ? "#D97706" : "#0F172A")),
      },
    },
  ];

  const svgFallback = (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-56 bg-white">
      <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="#CBD5E1" strokeWidth="1" />
      <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="#CBD5E1" strokeWidth="1" />
      <line x1={pad} y1={sy(0)} x2={w - pad} y2={sy(0)} stroke="#64748B" strokeWidth="1" strokeDasharray="4 3" />
      {points.map((pt) => (
        <circle
          key={pt.row_index}
          cx={sx(pt.predicted)}
          cy={sy(pt.residual)}
          r="3.5"
          fill={Math.abs(pt.residual) > 8 ? "#D97706" : "#0F172A"}
        />
      ))}
    </svg>
  );

  return (
    <div className="p-2">
      <PlotlyChart
        testId="plotly-residuals"
        title="Test-Split Residuals (Actual - Predicted)"
        data={traces}
        height={240}
        layout={{
          xaxis: { title: { text: "Predicted Mean" }, gridcolor: "#F1F5F9" },
          yaxis: { title: { text: "Residual" }, range: [-maxAbsR, maxAbsR], gridcolor: "#F1F5F9" },
        }}
        fallback={svgFallback}
      />
    </div>
  );
}

function BenchmarkHistoryChart({
  boSeries,
  rsSeries,
}: {
  boSeries: BenchmarkIterationStat[];
  rsSeries: BenchmarkIterationStat[];
}) {
  if (boSeries.length === 0 || rsSeries.length === 0) {
    return (
      <div className="p-6 text-xs text-slate-500">
        Run a sequential multi-seed benchmark to inspect Bayesian Optimization vs Random Search trajectories.
      </div>
    );
  }
  const boUpper = boSeries.map((s) => s.mean + s.std);
  const boLower = [...boSeries].reverse().map((s) => s.mean - s.std);
  const xBand = [
    ...boSeries.map((s) => s.iteration),
    ...[...boSeries].reverse().map((s) => s.iteration),
  ];

  const traces: PlotlyTrace[] = [
    {
      type: "scatter",
      mode: "lines",
      name: "BO ±1σ Envelope",
      x: xBand,
      y: [...boUpper, ...boLower],
      fill: "toself",
      fillcolor: "rgba(37, 99, 235, 0.12)",
      line: { color: "transparent" },
      hoverinfo: "skip",
      showlegend: true,
    },
    {
      type: "scatter",
      mode: "lines+markers",
      name: "Random Search Baseline",
      x: rsSeries.map((s) => s.iteration),
      y: rsSeries.map((s) => s.mean),
      line: { color: "#64748B", width: 2, dash: "dash" },
      marker: { color: "#64748B", size: 6 },
    },
    {
      type: "scatter",
      mode: "lines+markers",
      name: "Bayesian Opt (GP + EI)",
      x: boSeries.map((s) => s.iteration),
      y: boSeries.map((s) => s.mean),
      line: { color: "#2563EB", width: 2.5 },
      marker: { color: "#2563EB", size: 7 },
    },
  ];

  return (
    <div className="p-2">
      <PlotlyChart
        testId="plotly-bo-benchmark"
        title="Sequential Bayesian Optimization vs Random Search Trajectory"
        data={traces}
        height={250}
        layout={{
          xaxis: { title: { text: "Sequential Evaluation Iteration" }, dtick: 1, gridcolor: "#F1F5F9" },
          yaxis: { title: { text: "Best Objective Achieved" }, gridcolor: "#F1F5F9" },
        }}
      />
    </div>
  );
}

export function OptimizationWorkbench({
  apiBaseUrl,
  accessToken,
  projectId,
  experimentSchema,
  isReadOnly,
}: OptimizationWorkbenchProps) {
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [models, setModels] = useState<ModelVersionRecord[]>([]);
  const [runs, setRuns] = useState<OptimizationRunRecord[]>([]);
  const [selectedDatasetVersionId, setSelectedDatasetVersionId] = useState<string>("");
  const [selectedModelId, setSelectedModelId] = useState<string>("");
  const [selectedRunId, setSelectedRunId] = useState<string>("");

  const [targetVar, setTargetVar] = useState<string>(
    experimentSchema.dependent_variables[0]?.key ?? "yield_pct"
  );
  const [acquisitionFn, setAcquisitionFn] = useState<AcquisitionFunction>("ei");
  const [objectiveMode, setObjectiveMode] = useState<ObjectiveMode>("maximize");
  const [xi, setXi] = useState<number>(0.01);
  const [budgetIters, setBudgetIters] = useState<number>(4);
  const [seed, setSeed] = useState<number>(42);
  const [observedInputs, setObservedInputs] = useState<Record<string, string>>({});

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function refreshAll() {
    const [dsRes, modRes, runRes] = await Promise.all([
      listProjectDatasets(projectId, { baseUrl: apiBaseUrl, accessToken }),
      listProjectModels(projectId, { baseUrl: apiBaseUrl, accessToken }),
      listOptimizationRuns(projectId, { baseUrl: apiBaseUrl, accessToken }),
    ]);
    setDatasets(dsRes.data);
    setModels(modRes.data);
    setRuns(runRes.data);
    if (!selectedDatasetVersionId && dsRes.data[0]?.versions?.length) {
      const vers = dsRes.data[0].versions;
      setSelectedDatasetVersionId(vers[vers.length - 1].id);
    }
    if (!selectedModelId && modRes.data[0]) {
      setSelectedModelId(modRes.data[0].id);
    }
    if (!selectedRunId && runRes.data[0]) {
      setSelectedRunId(runRes.data[0].id);
    }
  }

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const activeModel = models.find((m) => m.id === selectedModelId) ?? models[0] ?? null;
  const activeRun = runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;

  async function handleTrainModels() {
    if (!selectedDatasetVersionId) {
      setErrorMsg("Select a dataset version first.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await trainProjectModels(
        projectId,
        {
          dataset_version_id: selectedDatasetVersionId,
          target_variable: targetVar,
          algorithms: ["dummy", "random_forest", "gaussian_process"],
          random_seed: seed,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      await refreshAll();
      setSelectedModelId(res.data.best_model_id);
      setNotice(`Trained 3 models (${res.data.split_strategy}). Best test RMSE: ${res.data.best_algorithm}.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Model training failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStartOptimization() {
    if (!selectedDatasetVersionId) {
      setErrorMsg("Select a dataset version before starting optimization.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await createOptimizationRun(
        projectId,
        {
          dataset_version_id: selectedDatasetVersionId,
          model_version_id: activeModel?.id ?? null,
          target_variable: targetVar,
          acquisition_fn: acquisitionFn,
          objective_mode: objectiveMode,
          xi,
          budget_iters: budgetIters,
          seed,
          run_benchmark: true,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      await refreshAll();
      setSelectedRunId(res.data.id);
      setNotice(`Generated ${res.data.recommendations.length} constraint-validated recommendations.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Optimization run failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReRunBenchmark() {
    if (!activeRun) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await runOptimizationBenchmark(
        projectId,
        activeRun.id,
        { budget_iters: 8, seeds: [42, 43, 44, 45, 46], xi },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setRuns((prev) => prev.map((r) => (r.id === res.data.id ? res.data : r)));
      setNotice("Completed multi-seed BO vs Random Search benchmark.");
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Benchmark failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewRecommendation(
    rec: RecommendationRecord,
    statusVal: "approved" | "rejected" | "observed"
  ) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const rawObs = observedInputs[rec.id];
      const obsNum = statusVal === "observed" && rawObs ? Number(rawObs) : null;
      if (statusVal === "observed" && (obsNum === null || !Number.isFinite(obsNum))) {
        setErrorMsg("Enter a valid numeric wet-lab yield before recording observation.");
        setBusy(false);
        return;
      }
      const res = await reviewRecommendation(
        projectId,
        rec.id,
        {
          approval_status: statusVal,
          actual_observed_value: obsNum,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setRuns((prev) =>
        prev.map((run) =>
          run.id === rec.optimization_run_id
            ? {
                ...run,
                recommendations: run.recommendations.map((item) =>
                  item.id === rec.id ? res.data : item
                ),
              }
            : run
        )
      );
      setNotice(`Recommendation #${rec.iteration} updated to '${statusVal}'.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Update failed.");
    } finally {
      setBusy(false);
    }
  }

  const allVersions = datasets.flatMap((ds) =>
    (ds.versions || []).map((v) => ({
      id: v.id,
      label: `${ds.name} · ${v.version_tag} (${v.row_count} rows · ${ds.provenance_category})`,
    }))
  );

  const evalPoints = activeModel?.diagnostics?.predicted_vs_actual ?? [];
  const bench = activeRun?.benchmark_results;
  const boSeries = bench?.bayesian_optimization?.per_iteration ?? [];
  const rsSeries = bench?.random_search?.per_iteration ?? [];

  return (
    <div className="space-y-6 text-xs">
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">
              Predictive Modelling &amp; Bayesian Experimental Optimization
            </h4>
            <p className="text-slate-500">
              Compare Dummy, Random Forest, and Gaussian Process models with strict leakage checks,
              then rank constrained next experiments via Expected Improvement.
            </p>
          </div>
          {!isReadOnly && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTrainModels()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Train Model Suite
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStartOptimization()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-3 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Run Bayesian Optimization
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <label className="space-y-1 lg:col-span-2">
            <span className="font-medium text-slate-700">Dataset Snapshot</span>
            <select
              value={selectedDatasetVersionId}
              onChange={(e) => setSelectedDatasetVersionId(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
            >
              {allVersions.length === 0 ? (
                <option value="">No dataset versions available</option>
              ) : (
                allVersions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))
              )}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Target Variable</span>
            <input
              type="text"
              value={targetVar}
              onChange={(e) => setTargetVar(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Strategy &amp; Mode</span>
            <select
              value={`${acquisitionFn}:${objectiveMode}`}
              onChange={(e) => {
                const [fn, mode] = e.target.value.split(":");
                setAcquisitionFn(fn as AcquisitionFunction);
                setObjectiveMode(mode as ObjectiveMode);
              }}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
            >
              <option value="ei:maximize">GP + EI (Maximize)</option>
              <option value="ei:minimize">GP + EI (Minimize)</option>
              <option value="random_search:maximize">Random Search Baseline</option>
            </select>
          </label>
          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">ξ</span>
              <input
                type="number"
                step={0.01}
                min={0}
                value={xi}
                onChange={(e) => setXi(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Picks</span>
              <input
                type="number"
                min={1}
                max={20}
                value={budgetIters}
                onChange={(e) => setBudgetIters(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Seed</span>
              <input
                type="number"
                min={0}
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono tabular-nums"
              />
            </label>
          </div>
        </div>
      </div>

      {notice && <p className="text-emerald-700">{notice}</p>}
      {errorMsg && <p className="font-mono text-red-700">{errorMsg}</p>}

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <span className="font-semibold text-slate-900">01. Model Comparison &amp; Leakage Audit</span>
          {activeModel && (
            <span className="font-mono text-slate-500 tabular-nums">
              Split: {activeModel.split_strategy} · Leakage Checks:{" "}
              {Object.values(activeModel.leakage_checks).every(Boolean) ? "ALL PASSED" : "CHECK"}
            </span>
          )}
        </div>
        {models.length === 0 ? (
          <div className="p-5 text-slate-500">No trained model versions yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="px-3 py-2">Algorithm</th>
                  <th className="px-3 py-2">Test MAE</th>
                  <th className="px-3 py-2">Test RMSE</th>
                  <th className="px-3 py-2">Test R²</th>
                  <th className="px-3 py-2">Mean σ</th>
                  <th className="px-3 py-2">95% CI Cov</th>
                  <th className="px-3 py-2">Seed / Split</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {models.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => setSelectedModelId(m.id)}
                    className={`cursor-pointer ${
                      activeModel?.id === m.id ? "bg-blue-50/60" : "hover:bg-slate-50"
                    }`}
                  >
                    <td className="px-3 py-2 font-semibold text-slate-900">{m.algorithm}</td>
                    <td className="px-3 py-2">{(m.metrics.mae ?? 0).toFixed(3)}</td>
                    <td className="px-3 py-2">{(m.metrics.rmse ?? 0).toFixed(3)}</td>
                    <td className="px-3 py-2">{(m.metrics.r2 ?? 0).toFixed(3)}</td>
                    <td className="px-3 py-2">
                      {m.metrics.mean_predicted_std !== undefined
                        ? m.metrics.mean_predicted_std.toFixed(3)
                        : "-"}
                    </td>
                    <td className="px-3 py-2">
                      {m.metrics.ci95_coverage !== undefined
                        ? `${(m.metrics.ci95_coverage * 100).toFixed(1)}%`
                        : "-"}
                    </td>
                    <td className="px-3 py-2 text-slate-500">
                      seed={m.random_seed} · {m.split_strategy}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
            02. Predicted vs Actual ({activeModel?.algorithm ?? "Select Model"})
          </div>
          <PredictedVsActualPlot points={evalPoints} />
        </div>
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
            03. Test-Split Residual Analysis
          </div>
          <ResidualsPlot points={evalPoints} />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-900">
            04. Sequential BO vs Random Search Benchmark
          </span>
          {activeRun && !isReadOnly && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleReRunBenchmark()}
              className="rounded border border-slate-200 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-50"
            >
              Run 5-Seed Benchmark
            </button>
          )}
        </div>
        <BenchmarkHistoryChart boSeries={boSeries} rsSeries={rsSeries} />
        {bench?.conclusion && (
          <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-slate-700">
            {bench.conclusion}
          </div>
        )}
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <span className="font-semibold text-slate-900">
            05. Constrained Experimental Recommendations (Predicted vs Observed Separated)
          </span>
          {activeRun && (
            <span className="font-mono text-slate-500 tabular-nums">
              {activeRun.recommendations.length} recommendation(s) · provenance={activeRun.provenance_category}
            </span>
          )}
        </div>
        {!activeRun || activeRun.recommendations.length === 0 ? (
          <div className="p-5 text-slate-500">
            Start a Bayesian Optimization campaign above to inspect ranked candidate conditions.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="px-3 py-2">Iter</th>
                  <th className="px-3 py-2">Candidate Conditions</th>
                  <th className="px-3 py-2">Predicted Yield (±σ)</th>
                  <th className="px-3 py-2">EI Score</th>
                  <th className="px-3 py-2">Constraints</th>
                  <th className="px-3 py-2">Actual Observed Yield</th>
                  <th className="px-3 py-2">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {activeRun.recommendations.map((rec) => (
                  <tr key={rec.id} className="align-top">
                    <td className="px-3 py-2.5 font-semibold text-slate-900">#{rec.iteration}</td>
                    <td className="px-3 py-2.5 font-sans text-slate-700 space-y-1">
                      <div className="font-mono text-slate-900">
                        {Object.entries(rec.candidate_params)
                          .map(([k, v]) => `${k}=${String(v)}`)
                          .join(", ")}
                      </div>
                      {rec.explanation && <div className="text-slate-500">{rec.explanation}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-[#2563EB]">
                      {rec.predicted_mean !== null
                        ? `${rec.predicted_mean.toFixed(2)} ± ${(rec.predicted_std ?? 0).toFixed(2)}`
                        : "-"}
                      <div className="text-slate-400">type: {rec.evidence_type}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      {rec.acquisition_score !== null ? rec.acquisition_score.toFixed(4) : "-"}
                    </td>
                    <td className="px-3 py-2.5 text-emerald-700">{rec.constraint_validation_status}</td>
                    <td className="px-3 py-2.5">
                      {rec.actual_observed_value !== null ? (
                        <span className="font-semibold text-emerald-700">
                          {rec.actual_observed_value.toFixed(2)}
                        </span>
                      ) : !isReadOnly ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            step="0.1"
                            placeholder="Observed"
                            value={observedInputs[rec.id] ?? ""}
                            onChange={(e) =>
                              setObservedInputs((prev) => ({ ...prev, [rec.id]: e.target.value }))
                            }
                            className="w-20 rounded border border-slate-300 px-1.5 py-0.5 text-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() => void handleReviewRecommendation(rec, "observed")}
                            className="rounded border border-slate-300 px-2 py-0.5 text-slate-700 hover:bg-slate-50"
                          >
                            Log
                          </button>
                        </div>
                      ) : (
                        "Pending"
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1">
                        <span className="text-slate-600 mr-1">{rec.approval_status}</span>
                        {!isReadOnly && (
                          <>
                            <button
                              type="button"
                              aria-label="Approve recommendation"
                              onClick={() => void handleReviewRecommendation(rec, "approved")}
                              className="rounded border border-emerald-300 bg-emerald-50 p-1 text-emerald-700 hover:bg-emerald-100"
                            >
                              <Check className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Reject recommendation"
                              onClick={() => void handleReviewRecommendation(rec, "rejected")}
                              className="rounded border border-red-300 bg-red-50 p-1 text-red-700 hover:bg-red-100"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
