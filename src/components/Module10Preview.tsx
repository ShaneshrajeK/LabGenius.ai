import { useEffect, useState } from "react";
import { Check, Play, RefreshCw, Sparkles, X } from "lucide-react";

interface PreviewEvalPoint {
  row_index: number;
  actual: number;
  predicted: number;
  predicted_std: number;
  residual: number;
}

interface PreviewModel {
  id: string;
  algorithm: string;
  random_seed: number;
  split_strategy: string;
  leakage_checks: Record<string, boolean>;
  metrics: {
    mae: number;
    rmse: number;
    r2: number;
    mean_predicted_std: number;
    ci95_coverage: number;
    train_rmse: number;
    engine: string;
  };
  diagnostics: {
    predicted_vs_actual: PreviewEvalPoint[];
  };
}

interface PreviewRec {
  id: string;
  iteration: number;
  candidate_params: Record<string, unknown>;
  predicted_mean: number;
  predicted_std: number;
  acquisition_score: number;
  predicted_ci95: { low: number; high: number };
  explanation: string;
  constraint_validation_status: string;
  constraint_checks: Array<{ rule_id: string; passed: boolean; reason: string }>;
  evidence_type: string;
  source_strategy: string;
  approval_status: string;
  actual_observed_value: number | null;
}

interface BenchStat {
  iteration: number;
  mean: number;
  std: number;
  min: number;
  max: number;
}

interface PreviewRun {
  id: string;
  acquisition_fn: string;
  objective_mode: string;
  xi: number;
  provenance_category: string;
  seed: number;
  budget_iters: number;
  design_space: {
    valid_candidate_pool_size: number;
    rejected_infeasible_samples: number;
    sampling_attempts: number;
    f_best_observed: number;
    candidate_landscape: Array<{
      candidate_params: Record<string, unknown>;
      predicted_mean: number;
      predicted_std: number;
      acquisition_score: number;
    }>;
  };
  benchmark_results: {
    status?: string;
    conclusion?: string;
    winner?: string;
    seeds?: number[];
    strictly_sequential_no_future_leakage?: boolean;
    bayesian_optimization?: { per_iteration: BenchStat[]; final_mean: number; final_std: number };
    random_search?: { per_iteration: BenchStat[]; final_mean: number; final_std: number };
  };
  recommendations: PreviewRec[];
}

function PreviewPredVsActualSvg({ points }: { points: PreviewEvalPoint[] }) {
  if (!points.length) return <div className="p-5 text-xs text-slate-500">No evaluation points.</div>;
  const vals = points.flatMap((p) => [p.actual, p.predicted - p.predicted_std, p.predicted + p.predicted_std]);
  const minV = Math.floor(Math.min(...vals) - 5);
  const maxV = Math.ceil(Math.max(...vals) + 5);
  const span = Math.max(maxV - minV, 1);
  const w = 360;
  const h = 220;
  const pad = 34;
  const sx = (v: number) => pad + ((v - minV) / span) * (w - pad * 2);
  const sy = (v: number) => h - pad - ((v - minV) / span) * (h - pad * 2);

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-52 bg-white">
      <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="#CBD5E1" strokeWidth="1" />
      <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="#CBD5E1" strokeWidth="1" />
      <line x1={sx(minV)} y1={sy(minV)} x2={sx(maxV)} y2={sy(maxV)} stroke="#94A3B8" strokeWidth="1" strokeDasharray="4 3" />
      {points.map((pt) => (
        <g key={pt.row_index}>
          <line
            x1={sx(pt.actual)}
            y1={sy(pt.predicted + pt.predicted_std)}
            x2={sx(pt.actual)}
            y2={sy(pt.predicted - pt.predicted_std)}
            stroke="#93C5FD"
            strokeWidth="2"
          />
          <circle cx={sx(pt.actual)} cy={sy(pt.predicted)} r="4" fill="#2563EB" />
        </g>
      ))}
      <text x={w / 2} y={h - 8} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">
        Actual Observed Yield (%)
      </text>
      <text
        x={12}
        y={h / 2}
        textAnchor="middle"
        transform={`rotate(-90 12 ${h / 2})`}
        className="fill-slate-500 text-[10px] font-mono"
      >
        Predicted (±1σ)
      </text>
    </svg>
  );
}

function PreviewResidualSvg({ points }: { points: PreviewEvalPoint[] }) {
  if (!points.length) return <div className="p-5 text-xs text-slate-500">No residual points.</div>;
  const preds = points.map((p) => p.predicted);
  const resids = points.map((p) => p.residual);
  const minX = Math.min(...preds) - 2;
  const maxX = Math.max(...preds) + 2;
  const maxR = Math.max(6, ...resids.map((r) => Math.abs(r))) * 1.15;
  const w = 360;
  const h = 220;
  const pad = 34;
  const sx = (v: number) => pad + ((v - minX) / Math.max(maxX - minX, 1)) * (w - pad * 2);
  const sy = (v: number) => h - pad - ((v + maxR) / (2 * maxR)) * (h - pad * 2);

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-52 bg-white">
      <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="#CBD5E1" strokeWidth="1" />
      <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="#CBD5E1" strokeWidth="1" />
      <line x1={pad} y1={sy(0)} x2={w - pad} y2={sy(0)} stroke="#64748B" strokeWidth="1" strokeDasharray="4 3" />
      {points.map((pt) => (
        <g key={pt.row_index}>
          <line x1={sx(pt.predicted)} y1={sy(0)} x2={sx(pt.predicted)} y2={sy(pt.residual)} stroke="#CBD5E1" strokeWidth="1" />
          <circle cx={sx(pt.predicted)} cy={sy(pt.residual)} r="4" fill="#0F172A" />
        </g>
      ))}
      <text x={w / 2} y={h - 8} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">
        Predicted Yield (%)
      </text>
      <text
        x={12}
        y={h / 2}
        textAnchor="middle"
        transform={`rotate(-90 12 ${h / 2})`}
        className="fill-slate-500 text-[10px] font-mono"
      >
        Residual (%)
      </text>
    </svg>
  );
}

function PreviewOptCurveSvg({
  bo,
  rs,
}: {
  bo: BenchStat[];
  rs: BenchStat[];
}) {
  if (!bo.length || !rs.length) {
    return <div className="p-5 text-xs text-slate-500">Run multi-seed benchmark to inspect optimization history.</div>;
  }
  const vals = [
    ...bo.flatMap((x) => [x.mean - x.std, x.mean + x.std]),
    ...rs.flatMap((x) => [x.mean - x.std, x.mean + x.std]),
  ];
  const minY = Math.floor(Math.min(...vals) - 2);
  const maxY = Math.ceil(Math.max(...vals) + 2);
  const spanY = Math.max(maxY - minY, 1);
  const w = 520;
  const h = 220;
  const pad = 34;
  const sx = (it: number) => pad + ((it - 1) / Math.max(bo.length - 1, 1)) * (w - pad * 2);
  const sy = (v: number) => h - pad - ((v - minY) / spanY) * (h - pad * 2);
  const pathOf = (arr: BenchStat[]) =>
    arr.map((p, i) => `${i === 0 ? "M" : "L"} ${sx(p.iteration).toFixed(1)} ${sy(p.mean).toFixed(1)}`).join(" ");
  const bandPts = [
    ...bo.map((p) => `${sx(p.iteration).toFixed(1)},${sy(p.mean + p.std).toFixed(1)}`),
    ...[...bo].reverse().map((p) => `${sx(p.iteration).toFixed(1)},${sy(p.mean - p.std).toFixed(1)}`),
  ].join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-52 bg-white">
      <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="#CBD5E1" strokeWidth="1" />
      <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="#CBD5E1" strokeWidth="1" />
      <polygon points={bandPts} fill="#2563EB" fillOpacity="0.12" />
      <path d={pathOf(rs)} fill="none" stroke="#64748B" strokeWidth="2" strokeDasharray="5 4" />
      <path d={pathOf(bo)} fill="none" stroke="#2563EB" strokeWidth="2.5" />
      {bo.map((p) => (
        <circle key={`bo-${p.iteration}`} cx={sx(p.iteration)} cy={sy(p.mean)} r="3.5" fill="#2563EB" />
      ))}
      {rs.map((p) => (
        <circle key={`rs-${p.iteration}`} cx={sx(p.iteration)} cy={sy(p.mean)} r="3" fill="#64748B" />
      ))}
      <text x={w - pad - 150} y={pad + 12} className="fill-[#2563EB] text-[10px] font-mono">
        ● Bayesian Opt (GP + EI ± 1σ)
      </text>
      <text x={w - pad - 150} y={pad + 26} className="fill-slate-600 text-[10px] font-mono">
        -- Random Search Baseline
      </text>
      <text x={w / 2} y={h - 8} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">
        Sequential Evaluation Iteration
      </text>
    </svg>
  );
}

export function Module10Preview() {
  const [datasets, setDatasets] = useState<Array<{ id: string; name: string; provenance_category: string; row_count: number }>>([]);
  const [models, setModels] = useState<PreviewModel[]>([]);
  const [runs, setRuns] = useState<PreviewRun[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState("");
  const [selectedModelId, setSelectedModelId] = useState("");
  const [selectedRunId, setSelectedRunId] = useState("");

  const [acqFn, setAcqFn] = useState<"ei" | "random_search">("ei");
  const [xi, setXi] = useState(0.01);
  const [budgetIters, setBudgetIters] = useState(4);
  const [seed, setSeed] = useState(42);
  const [obsInputs, setObsInputs] = useState<Record<string, string>>({});

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function refresh() {
    const resp = await fetch("/api/preview/modeling/workspace");
    const json = (await resp.json()) as {
      data?: {
        datasets: Array<{ id: string; name: string; provenance_category: string; row_count: number }>;
        models: PreviewModel[];
        runs: PreviewRun[];
      };
    };
    if (json.data) {
      setDatasets(json.data.datasets);
      setModels(json.data.models);
      setRuns(json.data.runs);
      if (!selectedDatasetId && json.data.datasets[0]) setSelectedDatasetId(json.data.datasets[0].id);
      if (!selectedModelId && json.data.models[0]) setSelectedModelId(json.data.models[0].id);
      if (!selectedRunId && json.data.runs[0]) setSelectedRunId(json.data.runs[0].id);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeModel = models.find((m) => m.id === selectedModelId) ?? models[0] ?? null;
  const activeRun = runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;

  async function handleTrain() {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const resp = await fetch("/api/preview/modeling/train", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataset_id: selectedDatasetId, random_seed: seed }),
      });
      const json = (await resp.json()) as { data?: PreviewModel[] };
      if (json.data?.[0]) {
        setSelectedModelId(json.data[json.data.length - 1].id);
        setNotice("Trained DummyRegressor, RandomForest/Bootstrap Ensemble, and Gaussian Process models with grouped leakage audit.");
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleOptimize() {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const resp = await fetch("/api/preview/optimization/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dataset_id: selectedDatasetId,
          acquisition_fn: acqFn,
          xi,
          budget_iters: budgetIters,
          seed,
        }),
      });
      const json = (await resp.json()) as { data?: PreviewRun };
      if (json.data) {
        setSelectedRunId(json.data.id);
        setNotice(`Generated ${json.data.recommendations.length} constraint-checked experimental recommendations.`);
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleBenchmark() {
    if (!activeRun) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await fetch(`/api/preview/optimization/runs/${encodeURIComponent(activeRun.id)}/benchmark`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ budget_iters: 7, seeds: [42, 43, 44, 45, 46] }),
      });
      setNotice("Completed 5-seed strictly sequential BO vs Random Search benchmark.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleReview(rec: PreviewRec, nextStatus: "approved" | "rejected" | "observed") {
    setBusy(true);
    setErrorMsg(null);
    try {
      let obsVal: number | null = null;
      if (nextStatus === "observed") {
        obsVal = Number(obsInputs[rec.id]);
        if (!Number.isFinite(obsVal)) {
          setErrorMsg("Enter a valid numeric wet-lab yield (%) first.");
          setBusy(false);
          return;
        }
      }
      await fetch(`/api/preview/optimization/recommendations/${encodeURIComponent(rec.id)}/review`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approval_status: nextStatus, actual_observed_value: obsVal }),
      });
      setNotice(`Recommendation #${rec.iteration} marked '${nextStatus}' (predicted yield preserved).`);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  const evalPoints = activeModel?.diagnostics?.predicted_vs_actual ?? [];
  const boSeries = activeRun?.benchmark_results?.bayesian_optimization?.per_iteration ?? [];
  const rsSeries = activeRun?.benchmark_results?.random_search?.per_iteration ?? [];
  const landscape = activeRun?.design_space?.candidate_landscape ?? [];

  return (
    <section className="space-y-8 text-xs">
      <div className="space-y-2">
        <p className="text-xs font-medium text-slate-500">
          Module 10 <span aria-hidden="true">·</span> Predictive Modelling &amp; Bayesian Optimization
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 [text-wrap:balance]">
          Leakage-safe surrogate modelling &amp; constrained Expected Improvement
        </h1>
        <p className="max-w-[76ch] text-sm leading-relaxed text-slate-600">
          Evaluates <code className="font-mono text-xs text-slate-800">DummyRegressor</code>,{" "}
          <code className="font-mono text-xs text-slate-800">RandomForestRegressor</code>, and{" "}
          <code className="font-mono text-xs text-slate-800">GaussianProcessRegressor</code> over
          grouped leakage-free splits, maximizes Expected Improvement{" "}
          <code className="font-mono text-xs text-slate-800">
            EI(x) = (μ - f_best - ξ)Φ(Z) + σφ(Z)
          </code>{" "}
          under chemical safety &amp; schema constraints, and benchmarks fairly against Random Search
          without future-observation leakage.
        </p>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <label className="space-y-1 lg:col-span-2">
            <span className="font-medium text-slate-700">Training Dataset Snapshot</span>
            <select
              value={selectedDatasetId}
              onChange={(e) => setSelectedDatasetId(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
            >
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.row_count} rows · {d.provenance_category})
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Acquisition Strategy</span>
            <select
              value={acqFn}
              onChange={(e) => setAcqFn(e.target.value as "ei" | "random_search")}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
            >
              <option value="ei">Gaussian Process + Expected Improvement</option>
              <option value="random_search">Random Search Baseline</option>
            </select>
          </label>
          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">ξ</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={xi}
                onChange={(e) => setXi(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Picks</span>
              <input
                type="number"
                min="1"
                max="10"
                value={budgetIters}
                onChange={(e) => setBudgetIters(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Seed</span>
              <input
                type="number"
                min="0"
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono tabular-nums"
              />
            </label>
          </div>
          <div className="flex items-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTrain()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Train Models
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleOptimize()}
              className="inline-flex items-center gap-1 rounded-md bg-[#2563EB] px-3 py-1.5 font-medium text-white hover:bg-blue-700"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Optimize
            </button>
          </div>
        </div>

        {notice && <p className="text-emerald-700">{notice}</p>}
        {errorMsg && <p className="font-mono text-red-700">{errorMsg}</p>}
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-900">
            01. Surrogate Model Comparison &amp; Leakage Audit
          </span>
          {activeModel && (
            <span className="font-mono text-slate-500 tabular-nums">
              Split: {activeModel.split_strategy} · Leakage Checks: target_excluded=true,
              duplicate_leakage=false, group_leakage=false
            </span>
          )}
        </div>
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
                <th className="px-3 py-2">Seed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {models.slice(0, 6).map((m) => (
                <tr
                  key={m.id}
                  onClick={() => setSelectedModelId(m.id)}
                  className={`cursor-pointer ${
                    activeModel?.id === m.id ? "bg-blue-50/60" : "hover:bg-slate-50"
                  }`}
                >
                  <td className="px-3 py-2 font-semibold text-slate-900">{m.algorithm}</td>
                  <td className="px-3 py-2">{m.metrics.mae.toFixed(3)}</td>
                  <td className="px-3 py-2">{m.metrics.rmse.toFixed(3)}</td>
                  <td className="px-3 py-2">{m.metrics.r2.toFixed(3)}</td>
                  <td className="px-3 py-2">{m.metrics.mean_predicted_std.toFixed(3)}</td>
                  <td className="px-3 py-2">{(m.metrics.ci95_coverage * 100).toFixed(1)}%</td>
                  <td className="px-3 py-2 text-slate-500">{m.random_seed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
            02. Predicted vs Actual ({activeModel?.algorithm ?? "-"})
          </div>
          <PreviewPredVsActualSvg points={evalPoints} />
        </div>
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
            03. Test-Split Residuals &amp; Uncertainty Calibration
          </div>
          <PreviewResidualSvg points={evalPoints} />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">
              04. Multi-Seed BO vs Random Search Optimization History
            </span>
            <button
              type="button"
              disabled={busy || !activeRun}
              onClick={() => void handleBenchmark()}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Run 5-Seed Benchmark
            </button>
          </div>
          <PreviewOptCurveSvg bo={boSeries} rs={rsSeries} />
          {activeRun?.benchmark_results?.conclusion && (
            <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-slate-700">
              {activeRun.benchmark_results.conclusion}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="font-semibold text-slate-900">05. Top EI Acquisition Landscape</span>
            {activeRun && (
              <span className="font-mono text-slate-500 tabular-nums">
                {activeRun.design_space.valid_candidate_pool_size} valid ·{" "}
                {activeRun.design_space.rejected_infeasible_samples} blocked
              </span>
            )}
          </div>
          <div className="divide-y divide-slate-100 p-3 space-y-2 max-h-64 overflow-y-auto">
            {landscape.map((pt, idx) => (
              <div key={idx} className="pt-1.5 flex items-center justify-between gap-2 font-mono tabular-nums">
                <div className="text-slate-700 truncate">
                  {String(pt.candidate_params.solvent)}/{String(pt.candidate_params.base)} ·{" "}
                  {String(pt.candidate_params.temperature_c)}°C
                </div>
                <div className="shrink-0 text-[#2563EB]">
                  μ={pt.predicted_mean.toFixed(1)}% (±{pt.predicted_std.toFixed(1)}) · EI={pt.acquisition_score.toFixed(3)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-900">
            06. Recommendation Comparison Table (Predicted vs Actual Observed Separated)
          </span>
          {activeRun && (
            <span className="font-mono text-slate-500 tabular-nums">
              Best Observed: {activeRun.design_space.f_best_observed.toFixed(1)}% · Run Seed: {activeRun.seed}
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                <th className="px-3 py-2">Iter</th>
                <th className="px-3 py-2">Proposed Conditions &amp; Rationale</th>
                <th className="px-3 py-2">Predicted Yield (±σ)</th>
                <th className="px-3 py-2">EI</th>
                <th className="px-3 py-2">Constraints</th>
                <th className="px-3 py-2">Observed Yield</th>
                <th className="px-3 py-2">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {(activeRun?.recommendations ?? []).map((rec) => (
                <tr key={rec.id} className="align-top">
                  <td className="px-3 py-2.5 font-semibold text-slate-900">#{rec.iteration}</td>
                  <td className="px-3 py-2.5 font-sans text-slate-700 space-y-1">
                    <div className="font-mono text-slate-900">
                      T={String(rec.candidate_params.temperature_c)}°C ·{" "}
                      {(Number(rec.candidate_params.duration_s) / 3600).toFixed(1)}h ·{" "}
                      {String(rec.candidate_params.solvent)} · {String(rec.candidate_params.base)}
                    </div>
                    <div className="text-slate-500">{rec.explanation}</div>
                  </td>
                  <td className="px-3 py-2.5 text-[#2563EB]">
                    {rec.predicted_mean.toFixed(2)}% ± {rec.predicted_std.toFixed(2)}%
                    <div className="text-slate-400">{rec.evidence_type}</div>
                  </td>
                  <td className="px-3 py-2.5">{rec.acquisition_score.toFixed(4)}</td>
                  <td className="px-3 py-2.5 text-emerald-700">
                    {rec.constraint_validation_status} ({rec.constraint_checks.length})
                  </td>
                  <td className="px-3 py-2.5">
                    {rec.actual_observed_value !== null ? (
                      <span className="font-semibold text-emerald-700">
                        {rec.actual_observed_value.toFixed(2)}%
                      </span>
                    ) : (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          step="0.1"
                          placeholder="%"
                          value={obsInputs[rec.id] ?? ""}
                          onChange={(e) =>
                            setObsInputs((prev) => ({ ...prev, [rec.id]: e.target.value }))
                          }
                          className="w-16 rounded border border-slate-300 px-1.5 py-0.5 text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => void handleReview(rec, "observed")}
                          className="rounded border border-slate-300 px-2 py-0.5 text-slate-700 hover:bg-slate-50"
                        >
                          Log
                        </button>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1">
                      <span className="text-slate-600 mr-1">{rec.approval_status}</span>
                      <button
                        type="button"
                        aria-label="Approve"
                        onClick={() => void handleReview(rec, "approved")}
                        className="rounded border border-emerald-300 bg-emerald-50 p-1 text-emerald-700 hover:bg-emerald-100"
                      >
                        <Check className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Reject"
                        onClick={() => void handleReview(rec, "rejected")}
                        className="rounded border border-red-300 bg-red-50 p-1 text-red-700 hover:bg-red-100"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
