import { AuthProjectPanel } from "@/components/AuthProjectPanel";
import { HealthProbeCard } from "@/components/HealthProbeCard";
import { getPublicEnv } from "@/lib/env";

export default function HomePage() {
  const env = getPublicEnv();

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-8 px-6 py-4">
          <div className="flex items-baseline gap-3">
            <span className="text-lg font-semibold tracking-tight text-slate-900">LABGENIUS</span>
            <span className="font-mono text-xs text-slate-500">
              Evidence-Grounded Optimization Platform
            </span>
          </div>
          <nav className="flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="/api/health" className="hover:text-slate-900">
              Frontend Health
            </a>
            <a
              href={`${env.apiBaseUrl}/api/v1/docs`}
              target="_blank"
              rel="noreferrer"
              className="hover:text-slate-900"
            >
              API Docs
            </a>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-6 py-10 space-y-6">
        <section className="space-y-2">
          <p className="text-xs font-medium text-slate-500">
            Integrated Research Workspace · 11 Scientific Screens · Live FastAPI /api/v1
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-900">
            LABGENIUS Scientific Research &amp; Optimization Workbench
          </h1>
          <p className="max-w-[70ch] text-sm leading-relaxed text-slate-600">
            Full research lifecycle connecting literature discovery, PyMuPDF + Gemini provenance
            extraction, BGE-small pgvector retrieval, RDKit descriptors, dataset versioning,
            predictive modeling, Bayesian experimental optimization, and human-approved research
            reports.
          </p>
        </section>

        <section className="grid grid-cols-1 sm:grid-cols-3 gap-px bg-slate-200 border border-slate-200 rounded-lg overflow-hidden">
          <div className="bg-white p-4 space-y-1">
            <div className="text-xs text-slate-500">Environment</div>
            <div className="font-mono text-sm font-semibold text-slate-900">{env.appEnv}</div>
          </div>
          <div className="bg-white p-4 space-y-1">
            <div className="text-xs text-slate-500">Backend API Base</div>
            <div className="font-mono text-sm font-semibold text-slate-900 truncate">
              {env.apiBaseUrl}
            </div>
          </div>
          <div className="bg-white p-4 space-y-1">
            <div className="text-xs text-slate-500">Supabase Auth Config</div>
            <div className="font-mono text-sm font-semibold text-slate-900">
              {env.supabaseAnonKeyConfigured ? "Configured" : "Pending env vars"}
            </div>
          </div>
        </section>

        <HealthProbeCard apiBaseUrl={env.apiBaseUrl} />
        <AuthProjectPanel apiBaseUrl={env.apiBaseUrl} publicEnv={env} />
      </main>
    </div>
  );
}
