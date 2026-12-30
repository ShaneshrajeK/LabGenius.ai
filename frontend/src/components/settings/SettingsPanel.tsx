"use client";

import { useState } from "react";
import { CheckCircle2, RefreshCw, ShieldAlert } from "lucide-react";
import {
  ApiClientError,
  fetchBackendHealth,
  type HealthStatusData,
} from "@/lib/api-client";
import type { PublicFrontendEnv } from "@/lib/env";

interface SettingsPanelProps {
  env: PublicFrontendEnv;
  pollIntervalSec: number;
  onChangePollIntervalSec: (sec: number) => void;
}

const FREE_TIER_LIMITATIONS: ReadonlyArray<{
  service: string;
  tier: string;
  limitNote: string;
}> = [
  {
    service: "Vercel (Frontend)",
    tier: "Hobby Free",
    limitNote:
      "Personal / non-commercial use only; Pro required for commercial deployments. 300s max serverless route duration, 100 GB bandwidth/mo.",
  },
  {
    service: "Railway (FastAPI Backend)",
    tier: "Trial -> Free ($5/mo credit)",
    limitNote:
      "30-day one-time $5 trial transitions to Free Plan: max 3 services, 0.5 GB (505 MB) RAM & 1 vCPU per service, sleeps after 5-10 min outbound inactivity. Heavy local PyTorch + BGE-small + RDKit containers require Hobby/Pro RAM or external embedding worker.",
  },
  {
    service: "Supabase (Postgres + pgvector + Auth + Storage)",
    tier: "Free Tier",
    limitNote:
      "500 MB DB cap, 1 GB storage (50 MB max single upload), 5 GB egress, pauses after 7 days of zero DB activity, no automated daily backups or PITR.",
  },
  {
    service: "Google Gemini API",
    tier: "Free Tier",
    limitNote:
      "Strict project-wide RPM/TPM/RPD rate limits resetting midnight PT (HTTP 429 under bursts); upgrade to paid billing for higher quotas and privacy terms.",
  },
];

export function SettingsPanel({
  env,
  pollIntervalSec,
  onChangePollIntervalSec,
}: SettingsPanelProps) {
  const [health, setHealth] = useState<HealthStatusData | null>(null);
  const [checking, setChecking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleRunProbe() {
    setChecking(true);
    setErrorMsg(null);
    try {
      const res = await fetchBackendHealth({ baseUrl: env.apiBaseUrl });
      setHealth(res.data);
    } catch (err) {
      setHealth(null);
      setErrorMsg(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : "Unable to reach backend /api/v1/health."
      );
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="space-y-6 text-xs">
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Platform Settings &amp; Cloud Diagnostics
            </h2>
            <p className="text-slate-600">
              Non-secret public configuration, backend PostgreSQL/pgvector readiness checks, and
              workflow polling cadence (held in session memory).
            </p>
          </div>
          <button
            type="button"
            disabled={checking}
            onClick={() => void handleRunProbe()}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            {checking ? "Checking..." : "Verify Backend Readiness"}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-1">
            <div className="text-slate-500">NEXT_PUBLIC_APP_ENV</div>
            <div className="font-mono font-semibold text-slate-900">{env.appEnv}</div>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-1">
            <div className="text-slate-500">NEXT_PUBLIC_API_BASE_URL</div>
            <div className="font-mono font-semibold text-slate-900 truncate">{env.apiBaseUrl}</div>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-1">
            <div className="text-slate-500">NEXT_PUBLIC_SUPABASE_URL</div>
            <div className="font-mono font-semibold text-slate-900 truncate">
              {env.supabaseUrl || "Not configured"}
            </div>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-1">
            <div className="text-slate-500">Supabase Public Anon Key</div>
            <div className="font-mono font-semibold text-slate-900">
              {env.supabaseAnonKeyConfigured ? "Configured (publishable)" : "Pending env vars"}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div>
            <div className="font-semibold text-slate-900">
              Active Background Job Polling Interval
            </div>
            <div className="text-slate-500">
              Polls active LangGraph / PDF jobs only while authenticated with non-terminal tasks.
            </div>
          </div>
          <select
            aria-label="Job polling interval"
            value={pollIntervalSec}
            onChange={(e) => onChangePollIntervalSec(Number(e.target.value))}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-slate-900"
          >
            <option value={0}>Manual refresh only</option>
            <option value={5}>Every 5 seconds</option>
            <option value={15}>Every 15 seconds</option>
            <option value={30}>Every 30 seconds</option>
          </select>
        </div>

        {health && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 flex items-center gap-2 text-emerald-900 font-mono">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              status={health.status} · service={health.service} · db={health.db} · pgvector=
              {health.pgvector ?? "ok"} · version={health.version}
            </span>
          </div>
        )}
        {errorMsg && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 flex items-center gap-2 text-red-800 font-mono">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
          Security &amp; Secret Boundary Guarantees
        </div>
        <ul className="divide-y divide-slate-100 p-4 space-y-2 text-slate-700">
          <li className="pt-1">
            All Gemini extraction/hypothesis requests run server-side on FastAPI;{" "}
            <code className="font-mono">GEMINI_API_KEY</code> is never exposed to the browser.
          </li>
          <li className="pt-2">
            Supabase Bearer JWT tokens are stored strictly in React memory (never persisted to web
            storage) and validated per request against Supabase JWKS.
          </li>
          <li className="pt-2">
            <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code> is intentionally omitted
            from both frontend and backend runtime configurations.
          </li>
        </ul>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
          Verified Cloud Free-Tier Operational Constraints
        </div>
        <div className="divide-y divide-slate-100">
          {FREE_TIER_LIMITATIONS.map((item) => (
            <div key={item.service} className="p-4 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">{item.service}</span>
                <span className="font-mono text-slate-500">{item.tier}</span>
              </div>
              <p className="text-slate-600 leading-relaxed">{item.limitNote}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
