"use client";

import { useState } from "react";
import { ApiClientError, fetchHealth, type HealthStatusData } from "@/lib/api-client";

interface HealthProbeCardProps {
  apiBaseUrl: string;
}

type ProbeState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; data: HealthStatusData; requestId: string }
  | { status: "error"; code: string; message: string; requestId: string };

export function HealthProbeCard({ apiBaseUrl }: HealthProbeCardProps) {
  const [probe, setProbe] = useState<ProbeState>({ status: "idle" });

  async function runProbe() {
    setProbe({ status: "loading" });
    try {
      const envelope = await fetchHealth({ baseUrl: apiBaseUrl });
      setProbe({
        status: "ok",
        data: envelope.data,
        requestId: envelope.meta.request_id,
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setProbe({
          status: "error",
          code: err.code,
          message: err.message,
          requestId: err.requestId,
        });
      } else {
        setProbe({
          status: "error",
          code: "NETWORK_ERROR",
          message: err instanceof Error ? err.message : "Unable to reach backend /api/v1/health.",
          requestId: "-",
        });
      }
    }
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900">Backend API Connectivity</h2>
          <p className="text-xs text-slate-600">
            Probes <code className="font-mono text-slate-800">{apiBaseUrl}/api/v1/health</code>{" "}
            using the typed client wrapper.
          </p>
        </div>
        <button
          type="button"
          onClick={runProbe}
          disabled={probe.status === "loading"}
          className="rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
        >
          {probe.status === "loading" ? "Checking..." : "Check /api/v1/health"}
        </button>
      </div>

      {probe.status === "ok" && (
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-slate-100 pt-4 text-xs">
          <div>
            <dt className="text-slate-500">Service</dt>
            <dd className="font-mono font-medium text-slate-900">{probe.data.service}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Database</dt>
            <dd className="font-mono font-medium text-emerald-700">{probe.data.db}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Version</dt>
            <dd className="font-mono font-medium text-slate-900 tabular-nums">
              {probe.data.version}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Request ID</dt>
            <dd className="font-mono text-slate-700 truncate">{probe.requestId}</dd>
          </div>
        </dl>
      )}

      {probe.status === "error" && (
        <div className="border-t border-slate-100 pt-4 text-xs text-red-700 space-y-1">
          <div className="font-mono font-semibold">{probe.code}</div>
          <p>{probe.message}</p>
        </div>
      )}
    </div>
  );
}
