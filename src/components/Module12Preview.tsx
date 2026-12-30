import { useEffect, useState } from "react";
import { CheckCircle2, Cloud, Layers, RefreshCw, ShieldCheck } from "lucide-react";
import {
  ACCEPTANCE_CHECKLIST_STEPS,
  DEPLOYMENT_TARGETS,
  MODULE_12_SCREENS,
} from "../data/module12";

interface ReadinessSummary {
  jobs_count: number;
  findings_count: number;
  approved_findings: number;
  hypotheses_count: number;
  datasets_count: number;
  models_count: number;
  optimization_runs_count: number;
  workflow_jobs_count: number;
  reports_count: number;
  screens_integrated: number;
  deployment_manifests_ready: boolean;
}

export function Module12Preview({
  onJumpView,
}: {
  onJumpView: (view: "workflow" | "optimization" | "datasets" | "hypothesis" | "retrieval" | "extraction") => void;
}) {
  const [summary, setSummary] = useState<ReadinessSummary | null>(null);
  const [loading, setLoading] = useState(false);

  async function refreshReadiness() {
    setLoading(true);
    try {
      const res = await fetch("/api/preview/platform/readiness");
      const json = (await res.json()) as { data?: ReadinessSummary };
      if (json.data) setSummary(json.data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshReadiness();
  }, []);

  return (
    <section className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-500">
            Module 12 <span aria-hidden="true">·</span> Complete System Integration, Testing &amp; Cloud Deployment
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-900">
            LABGENIUS Production Command &amp; Acceptance Readiness
          </h1>
          <p className="max-w-[76ch] text-sm leading-relaxed text-slate-600">
            Live integration telemetry across Modules 01–12. In the full monorepo,{" "}
            <code className="font-mono text-xs text-slate-800">/frontend</code> renders all 11
            Next.js + Tailwind + Plotly screens backed strictly by FastAPI{" "}
            <code className="font-mono text-xs text-slate-800">/api/v1</code> endpoints, PostgreSQL +
            pgvector, RDKit, Scikit-learn, and LangGraph.
          </p>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void refreshReadiness()}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          {loading ? "Refreshing..." : "Refresh Live State"}
        </button>
      </div>

      {/* Live Preview Telemetry Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
        {[
          { label: "Frontend Screens", value: summary?.screens_integrated ?? 11, view: "workflow" as const },
          { label: "Verified Findings", value: summary?.approved_findings ?? 0, view: "extraction" as const },
          { label: "Hypotheses", value: summary?.hypotheses_count ?? 0, view: "hypothesis" as const },
          { label: "Datasets", value: summary?.datasets_count ?? 0, view: "datasets" as const },
          { label: "BO Runs", value: summary?.optimization_runs_count ?? 0, view: "optimization" as const },
          { label: "Audit Reports", value: summary?.reports_count ?? 0, view: "workflow" as const },
        ].map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => onJumpView(item.view)}
            className="rounded-lg border border-slate-200 bg-white p-4 text-left hover:border-slate-300 transition-colors"
          >
            <div className="text-slate-500">{item.label}</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
              {item.value}
            </div>
          </button>
        ))}
      </div>

      {/* 11 Integrated Frontend Screens */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-900 flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
            All 11 Next.js Frontend Screens &amp; Real /api/v1 Wiring
          </span>
          <span className="font-mono text-slate-500">frontend/src/components/AuthProjectPanel.tsx</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/60 text-slate-500">
                <th className="px-4 py-2">Screen</th>
                <th className="px-4 py-2">UI Modules</th>
                <th className="px-4 py-2">Live FastAPI Endpoints</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {MODULE_12_SCREENS.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-2 font-semibold text-slate-900 whitespace-nowrap">{s.name}</td>
                  <td className="px-4 py-2 font-mono text-slate-700">{s.components}</td>
                  <td className="px-4 py-2 font-mono text-slate-600">{s.endpoints}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Cloud Deployment Targets & Verified Free-Tier Limits */}
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden text-xs">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="font-semibold text-slate-900 flex items-center gap-1.5">
              <Cloud className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
              Cloud Deployment Configs &amp; Verified Free-Tier Limits
            </span>
            <span className="font-mono text-emerald-700">Manifests Ready</span>
          </div>
          <div className="divide-y divide-slate-100">
            {DEPLOYMENT_TARGETS.map((d) => (
              <div key={d.provider} className="p-4 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    {d.provider} — {d.role}
                  </span>
                  <span className="font-mono text-slate-500">{d.configPath}</span>
                </div>
                <p className="text-slate-600 leading-relaxed">{d.freeTierLimits}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Final 13-Step Acceptance Checklist */}
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden text-xs">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="font-semibold text-slate-900 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              13-Step End-to-End Acceptance Suite Coverage
            </span>
            <span className="font-mono text-slate-500">HTTPX + Playwright</span>
          </div>
          <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
            {ACCEPTANCE_CHECKLIST_STEPS.map((st) => (
              <div key={st.step} className="px-4 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                  <span className="font-medium text-slate-900">
                    {st.step}. {st.title}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                  {st.module} · {st.verifiedBy}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
