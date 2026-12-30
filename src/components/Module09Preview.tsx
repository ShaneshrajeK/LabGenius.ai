import { useEffect, useState, type FormEvent } from "react";
import { Check, FileUp, FlaskConical, GitBranch, Lock, RefreshCw, ShieldAlert } from "lucide-react";
import { MODULE_09_PROVENANCE_SPECS } from "../data/module09";

type ProvenanceCategory =
  | "published_experimental"
  | "user_entered"
  | "simulated"
  | "ai_interpreted"
  | "model_predicted";

interface PreviewSchemaVar {
  key: string;
  label: string;
  role: "independent" | "dependent";
  variable_type: "numerical" | "categorical";
  unit: string | null;
  required: boolean;
  min_value?: number | null;
  max_value?: number | null;
  allowed_values?: string[] | null;
}

interface PreviewDatasetVersion {
  id: string;
  version_tag: string;
  version_number: number;
  version_kind: "original" | "processed";
  parent_version_id: string | null;
  is_immutable: boolean;
  sha256: string;
  processing_config_sha256: string | null;
  row_count: number;
  column_mapping: Record<string, string>;
  validation_report: {
    total_rows: number;
    rows_with_errors: number;
    rows_with_outliers: number;
    rows_with_missing: number;
    exact_duplicate_count: number;
    unit_conversions_applied: number;
    missing_analysis: {
      total_cells: number;
      missing_cells: number;
      overall_missing_rate_pct: number;
      by_column: Array<{
        key: string;
        label: string;
        required: boolean;
        missing_count: number;
        present_count: number;
        missing_rate_pct: number;
      }>;
    };
    outlier_summary: Record<
      string,
      { count: number; q1: number; median: number; q3: number; iqr: number; lower_fence: number; upper_fence: number }
    >;
  };
  transformation_history: Array<Record<string, unknown>>;
  rows: Array<{
    source_row_index: number;
    provenance_category: ProvenanceCategory;
    raw?: Record<string, unknown>;
    normalized: Record<string, unknown>;
    unit_conversions: Array<{ field: string; from_unit: string; to_unit: string; raw_value: unknown; normalized_value: number }>;
    missing_fields: string[];
    is_outlier: boolean;
    outlier_reasons: Array<Record<string, unknown>>;
    issues: Array<{ severity: string; code: string; field?: string; message: string }>;
    duplicate_of?: number | null;
  }>;
  created_at: string;
}

interface PreviewDataset {
  id: string;
  name: string;
  original_filename: string;
  original_sha256: string;
  provenance_category: ProvenanceCategory;
  reaction_family: string | null;
  headers: string[];
  versions: PreviewDatasetVersion[];
}

interface PreviewExperiment {
  id: string;
  title: string;
  provenance_category: ProvenanceCategory;
  evidence_type: string;
  status: string;
  created_at: string;
  results: Array<{
    id: string;
    assay_type: string | null;
    observed_yield_pct: number | null;
    normalized_measurements: Record<string, unknown>;
    unit_normalizations: Array<Record<string, unknown>>;
    missing_fields: string[];
    validation_issues: Array<{ severity: string; code: string; message: string }>;
    is_outlier: boolean;
    outlier_reasons: Array<Record<string, unknown>>;
    provenance_category: ProvenanceCategory;
    source_reference: string | null;
    recorded_at: string;
  }>;
}

export function Module09Preview() {
  const [provenanceFilter, setProvenanceFilter] = useState<"all" | ProvenanceCategory>("all");
  const [schemaVars, setSchemaVars] = useState<PreviewSchemaVar[]>([]);
  const [datasets, setDatasets] = useState<PreviewDataset[]>([]);
  const [experiments, setExperiments] = useState<PreviewExperiment[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);

  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [uploadName, setUploadName] = useState("");
  const [uploadProv, setUploadProv] = useState<ProvenanceCategory>("user_entered");

  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [unitOverrides, setUnitOverrides] = useState<Record<string, string>>({});
  const [normalizeUnits, setNormalizeUnits] = useState(true);
  const [missingStrategy, setMissingStrategy] = useState("keep_and_flag");
  const [outlierStrategy, setOutlierStrategy] = useState("keep_and_flag");
  const [duplicateStrategy, setDuplicateStrategy] = useState("keep_all");
  const [invalidRowStrategy, setInvalidRowStrategy] = useState("keep_and_flag");
  const [rowOverrides, setRowOverrides] = useState<Record<number, "keep" | "exclude">>({});

  const [reproResult, setReproResult] = useState<{
    reproducible: boolean;
    version_tag: string;
    stored_sha256: string;
    recomputed_sha256: string;
  } | null>(null);

  const [expTitle, setExpTitle] = useState("");
  const [expProv, setExpProv] = useState<ProvenanceCategory>("user_entered");
  const [selectedExpId, setSelectedExpId] = useState<string | null>(null);
  const [assayType, setAssayType] = useState("HPLC");
  const [observedYield, setObservedYield] = useState("89.5");
  const [tempInput, setTempInput] = useState("358.15 K");
  const [durationInput, setDurationInput] = useState("12 h");
  const [solventInput, setSolventInput] = useState("1,4-Dioxane");
  const [baseInput, setBaseInput] = useState("DBU");
  const [sourceRef, setSourceRef] = useState("ELN-2026-109");

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function refreshAll(focusDsId?: string, focusVerId?: string) {
    try {
      const qs = provenanceFilter === "all" ? "" : `?provenance_category=${encodeURIComponent(provenanceFilter)}`;
      const [dsRes, expRes] = await Promise.all([
        fetch(`/api/preview/datasets${qs}`),
        fetch(`/api/preview/experiments${qs}`),
      ]);
      const dsJson = (await dsRes.json()) as {
        data?: { schema_variables: PreviewSchemaVar[]; datasets: PreviewDataset[] };
      };
      const expJson = (await expRes.json()) as { data?: PreviewExperiment[] };

      if (dsJson.data) {
        setSchemaVars(dsJson.data.schema_variables);
        setDatasets(dsJson.data.datasets);
        const nextDs = focusDsId ?? selectedDatasetId ?? dsJson.data.datasets[0]?.id ?? null;
        setSelectedDatasetId(nextDs);
        const dsObj = dsJson.data.datasets.find((d) => d.id === nextDs) ?? null;
        const nextVer =
          focusVerId ??
          (dsObj?.versions.some((v) => v.id === selectedVersionId)
            ? selectedVersionId
            : dsObj?.versions[dsObj.versions.length - 1]?.id) ??
          null;
        setSelectedVersionId(nextVer);
        const verObj = dsObj?.versions.find((v) => v.id === nextVer);
        if (verObj) {
          setColumnMapping(verObj.column_mapping);
        }
      }
      if (expJson.data) {
        setExperiments(expJson.data);
        if (!selectedExpId && expJson.data[0]) setSelectedExpId(expJson.data[0].id);
      }
    } catch {
      // Initial preview poll handled cleanly
    }
  }

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provenanceFilter]);

  const activeDataset = datasets.find((d) => d.id === selectedDatasetId) ?? null;
  const activeVersion =
    activeDataset?.versions.find((v) => v.id === selectedVersionId) ??
    activeDataset?.versions[0] ??
    null;

  async function handleUploadCsv(e: FormEvent) {
    e.preventDefault();
    if (!csvFile || !uploadName.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const csvText = await csvFile.text();
      const resp = await fetch("/api/preview/datasets/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: uploadName.trim(),
          filename: csvFile.name,
          provenance_category: uploadProv,
          csv_text: csvText,
        }),
      });
      const json = (await resp.json()) as { data?: PreviewDataset; error?: { code: string; message: string } };
      if (!resp.ok || !json.data) {
        setErrorMsg(`${json.error?.code ?? "UPLOAD_FAILED"}: ${json.error?.message ?? "Could not ingest CSV."}`);
      } else {
        setCsvFile(null);
        setUploadName("");
        setReproResult(null);
        setNotice(`Preserved '${json.data.name}' as immutable v1-original (${json.data.versions[0]?.row_count ?? 0} rows).`);
        await refreshAll(json.data.id, json.data.versions[0]?.id);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateProcessedVersion() {
    if (!activeDataset) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const resp = await fetch(`/api/preview/datasets/${encodeURIComponent(activeDataset.id)}/versions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          processing_config: {
            column_mapping: columnMapping,
            unit_overrides: unitOverrides,
            normalize_units: normalizeUnits,
            missing_strategy: missingStrategy,
            outlier_strategy: outlierStrategy,
            duplicate_strategy: duplicateStrategy,
            invalid_row_strategy: invalidRowStrategy,
            row_overrides: rowOverrides,
          },
        }),
      });
      const json = (await resp.json()) as {
        data?: PreviewDatasetVersion;
        error?: { code: string; message: string };
      };
      if (!resp.ok || !json.data) {
        setErrorMsg(`${json.error?.code ?? "PROCESS_FAILED"}: ${json.error?.message ?? "Processing failed."}`);
      } else {
        setReproResult(null);
        setNotice(`Created immutable processed version '${json.data.version_tag}' without modifying v1-original.`);
        await refreshAll(activeDataset.id, json.data.id);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyReproducibility(versionId: string) {
    if (!activeDataset) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await fetch(
        `/api/preview/datasets/${encodeURIComponent(activeDataset.id)}/reproduce/${encodeURIComponent(versionId)}`
      );
      const json = (await resp.json()) as {
        data?: {
          reproducible: boolean;
          version_tag: string;
          stored_sha256: string;
          recomputed_sha256: string;
        };
      };
      if (json.data) setReproResult(json.data);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateExperiment(e: FormEvent) {
    e.preventDefault();
    if (!expTitle.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await fetch("/api/preview/experiments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: expTitle.trim(), provenance_category: expProv }),
      });
      const json = (await resp.json()) as { data?: PreviewExperiment; error?: { message: string } };
      if (!resp.ok || !json.data) {
        setErrorMsg(json.error?.message ?? "Failed to create experiment.");
      } else {
        setExpTitle("");
        setSelectedExpId(json.data.id);
        setNotice(`Created experiment '${json.data.title}' (${json.data.provenance_category}).`);
        await refreshAll();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordResult(e: FormEvent) {
    e.preventDefault();
    if (!selectedExpId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await fetch(
        `/api/preview/experiments/${encodeURIComponent(selectedExpId)}/results`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            assay_type: assayType,
            observed_yield_pct: observedYield.trim() ? Number(observedYield) : null,
            source_reference: sourceRef.trim() || null,
            measurements: {
              temperature_c: tempInput,
              duration_s: durationInput,
              solvent: solventInput,
              base: baseInput,
              yield_pct: observedYield,
            },
          }),
        }
      );
      const json = (await resp.json()) as { error?: { code: string; message: string } };
      if (!resp.ok) {
        setErrorMsg(`${json.error?.code ?? "RESULT_ERROR"}: ${json.error?.message ?? "Failed to record result."}`);
      } else {
        setNotice("Recorded structured experiment result with schema validation & unit normalization.");
        await refreshAll();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-8 text-xs">
      <div className="space-y-2">
        <p className="font-medium text-slate-500">
          Module 09 <span aria-hidden="true">·</span> Experimental Data Management, Versioning &amp; Provenance
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 [text-wrap:balance]">
          Immutable raw datasets, researcher-controlled cleaning, and strict provenance isolation
        </h1>
        <p className="max-w-[76ch] text-sm leading-relaxed text-slate-600">
          Original uploaded CSV observations remain immutable under <code className="font-mono text-xs">v1-original</code>{" "}
          while unit conversions, outlier handling, missing-value imputation, and duplicate drops produce
          reproducible <code className="font-mono text-xs">vN-processed</code> snapshots. Published, user-entered,
          simulated, AI-interpreted, and model-predicted data are strictly partitioned and never silently merged.
        </p>
      </div>

      {/* Provenance partition selector */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-900">
            5-Way Provenance Partition Filter
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setProvenanceFilter("all")}
              className={`rounded border px-2.5 py-1 font-medium ${
                provenanceFilter === "all"
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-700"
              }`}
            >
              All Partitions (Separated)
            </button>
            {MODULE_09_PROVENANCE_SPECS.map((spec) => (
              <button
                key={spec.key}
                type="button"
                onClick={() => setProvenanceFilter(spec.key)}
                className={`rounded border px-2.5 py-1 font-mono ${
                  provenanceFilter === spec.key
                    ? "border-[#2563EB] bg-[#2563EB] text-white"
                    : "border-slate-200 bg-white text-slate-700"
                }`}
              >
                {spec.key}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-2 border-t border-slate-100 pt-3">
          {MODULE_09_PROVENANCE_SPECS.map((spec) => (
            <div key={spec.key} className="rounded border border-slate-200 bg-slate-50/70 p-2.5 space-y-1">
              <div className="font-mono font-semibold text-slate-900">{spec.key}</div>
              <div className="text-slate-600">{spec.label}</div>
              <div className="font-mono text-slate-500">enum={spec.evidenceType}</div>
            </div>
          ))}
        </div>
      </div>

      {notice && <p className="text-emerald-700 font-medium">{notice}</p>}
      {errorMsg && <p className="font-mono text-red-700">{errorMsg}</p>}

      {/* CSV upload */}
      <form
        onSubmit={handleUploadCsv}
        className="rounded-lg border border-slate-200 bg-white p-5 space-y-3"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            01. CSV Dataset Upload (Preserves Immutable Original)
          </h2>
          <span className="font-mono text-slate-500">
            Never auto-deletes outliers or missing values
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <label className="space-y-1">
            <span className="font-medium text-slate-700">CSV File (.csv)</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => setCsvFile(e.target.files?.[0] ?? null)}
              className="w-full rounded border border-slate-300 bg-slate-50 px-2 py-1"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Dataset Name</span>
            <input
              type="text"
              value={uploadName}
              onChange={(e) => setUploadName(e.target.value)}
              placeholder="e.g. buchwald_batch_b2"
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Provenance Category</span>
            <select
              value={uploadProv}
              onChange={(e) => setUploadProv(e.target.value as ProvenanceCategory)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
            >
              {MODULE_09_PROVENANCE_SPECS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.key}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            disabled={busy || !csvFile || !uploadName.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            Upload &amp; Validate CSV
          </button>
        </div>
      </form>

      {activeDataset && activeVersion && (
        <div className="space-y-6">
          {/* Version History & Reproducibility */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={activeDataset.id}
                  onChange={(e) => void refreshAll(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-semibold text-slate-900"
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} [{d.provenance_category}]
                    </option>
                  ))}
                </select>
                <span className="font-mono text-slate-500">
                  Original File: {activeDataset.original_filename} · SHA-256{" "}
                  {activeDataset.original_sha256.slice(0, 12)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void refreshAll(activeDataset.id, activeVersion.id)}
                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Refresh
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {activeDataset.versions.map((ver) => (
                <div
                  key={ver.id}
                  onClick={() => void refreshAll(activeDataset.id, ver.id)}
                  className={`cursor-pointer rounded border p-3.5 space-y-1.5 ${
                    activeVersion.id === ver.id
                      ? "border-[#2563EB] bg-blue-50/40"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-slate-900">
                      <GitBranch className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                      {ver.version_tag} ({ver.version_kind})
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-slate-600 tabular-nums">
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      immutable · {ver.row_count} rows
                    </span>
                  </div>
                  <div className="font-mono text-slate-500">
                    Output SHA: {ver.sha256.slice(0, 16)} · Config SHA:{" "}
                    {ver.processing_config_sha256?.slice(0, 12) ?? "-"}
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-slate-600">
                      {ver.transformation_history.length} transformation step(s)
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleVerifyReproducibility(ver.id);
                      }}
                      className="rounded border border-slate-300 bg-white px-2.5 py-0.5 font-mono text-slate-700 hover:bg-slate-100"
                    >
                      Verify Reproducibility
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {reproResult && (
              <div
                className={`rounded border px-3 py-2 font-mono ${
                  reproResult.reproducible
                    ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                    : "border-red-300 bg-red-50 text-red-900"
                }`}
              >
                {reproResult.reproducible ? "REPRODUCIBLE CHECKSUM MATCH" : "MISMATCH"}:{" "}
                {reproResult.version_tag} · stored={reproResult.stored_sha256.slice(0, 18)} vs
                recomputed={reproResult.recomputed_sha256.slice(0, 18)}
              </div>
            )}
          </div>

          {/* Column mapping + Missingness & Validation Report */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                02. Column Mapping &amp; Unit Overrides
              </h2>
              <div className="space-y-2">
                {activeDataset.headers.map((hdr) => (
                  <div key={hdr} className="grid grid-cols-12 gap-2 items-center">
                    <span className="col-span-4 font-mono text-slate-800 truncate">{hdr}</span>
                    <select
                      value={columnMapping[hdr] ?? ""}
                      onChange={(e) =>
                        setColumnMapping((prev) => ({ ...prev, [hdr]: e.target.value }))
                      }
                      className="col-span-5 rounded border border-slate-300 bg-white px-2 py-1"
                    >
                      <option value="">-- unmapped --</option>
                      {schemaVars.map((v) => (
                        <option key={v.key} value={v.key}>
                          {v.key} ({v.variable_type}
                          {v.unit ? `, ${v.unit}` : ""})
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={unitOverrides[hdr] ?? ""}
                      onChange={(e) =>
                        setUnitOverrides((prev) => ({ ...prev, [hdr]: e.target.value }))
                      }
                      placeholder="src unit"
                      className="col-span-3 rounded border border-slate-300 px-2 py-1 font-mono"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  03. Validation Report &amp; Missing-Value Visualization
                </h2>
                <span className="font-mono tabular-nums text-slate-600">
                  Errors: {activeVersion.validation_report.rows_with_errors} · Outliers:{" "}
                  {activeVersion.validation_report.rows_with_outliers} · Exact Dups:{" "}
                  {activeVersion.validation_report.exact_duplicate_count} · Unit Conv:{" "}
                  {activeVersion.validation_report.unit_conversions_applied}
                </span>
              </div>

              <div className="space-y-2">
                <div className="font-mono text-slate-600 tabular-nums">
                  Overall Missingness:{" "}
                  {activeVersion.validation_report.missing_analysis.missing_cells}/
                  {activeVersion.validation_report.missing_analysis.total_cells} cells (
                  {activeVersion.validation_report.missing_analysis.overall_missing_rate_pct}%)
                </div>
                {activeVersion.validation_report.missing_analysis.by_column.map((col) => (
                  <div key={col.key} className="space-y-0.5">
                    <div className="flex justify-between font-mono tabular-nums text-slate-700">
                      <span>
                        {col.key}
                        {col.required ? " *" : ""}
                      </span>
                      <span>
                        {col.missing_count} missing ({col.missing_rate_pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full rounded bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-amber-500"
                        style={{ width: `${Math.min(100, col.missing_rate_pct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Researcher-controlled cleaning policy */}
              <div className="border-t border-slate-100 pt-3 space-y-3">
                <div className="font-semibold text-slate-900">
                  Researcher-Controlled Processing (Creates vN-processed; v1-original stays intact)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <label className="space-y-1">
                    <span className="text-slate-600">Missing Values</span>
                    <select
                      value={missingStrategy}
                      onChange={(e) => setMissingStrategy(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                    >
                      <option value="keep_and_flag">Keep &amp; Flag</option>
                      <option value="impute_column_median">Impute Median</option>
                      <option value="impute_column_mean">Impute Mean</option>
                      <option value="exclude_rows_with_missing_required">Exclude Missing Req</option>
                      <option value="exclude_any_missing">Exclude Any Missing</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">Outliers</span>
                    <select
                      value={outlierStrategy}
                      onChange={(e) => setOutlierStrategy(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                    >
                      <option value="keep_and_flag">Keep &amp; Flag</option>
                      <option value="winsorize_to_fences">Winsorize to Fences</option>
                      <option value="exclude_flagged_outliers">Exclude Flagged Outliers</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">Duplicates</span>
                    <select
                      value={duplicateStrategy}
                      onChange={(e) => setDuplicateStrategy(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                    >
                      <option value="keep_all">Keep All</option>
                      <option value="drop_exact_duplicates">Drop Exact Duplicates</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600">Invalid Rows</span>
                    <select
                      value={invalidRowStrategy}
                      onChange={(e) => setInvalidRowStrategy(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                    >
                      <option value="keep_and_flag">Keep &amp; Flag</option>
                      <option value="exclude_invalid_rows">Exclude Invalid Rows</option>
                    </select>
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-slate-700">
                    <input
                      type="checkbox"
                      checked={normalizeUnits}
                      onChange={(e) => setNormalizeUnits(e.target.checked)}
                    />
                    <span>Normalize compatible units (K to °C, h to s, fraction to %)</span>
                  </label>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCreateProcessedVersion()}
                    className="rounded-md bg-slate-900 px-3.5 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Create Processed Version
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Data Preview Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="font-semibold text-slate-900">
                04. Data Preview ({activeVersion.version_tag})
              </span>
              <span className="font-mono text-slate-500 tabular-nums">
                {activeVersion.rows.length} row(s) · provenance={activeDataset.provenance_category}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="px-3 py-2">Row</th>
                    <th className="px-3 py-2">Normalized Parameters &amp; Outcomes</th>
                    <th className="px-3 py-2">Flags / Unit Conversions / Validation</th>
                    <th className="px-3 py-2">Row Control</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeVersion.rows.map((r) => (
                    <tr key={r.source_row_index} className="align-top">
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-700">
                        #{r.source_row_index + 1}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-900">
                        {JSON.stringify(r.normalized)}
                      </td>
                      <td className="px-3 py-2 space-y-1">
                        {r.unit_conversions.map((u, idx) => (
                          <div key={idx} className="font-mono text-[#2563EB]">
                            unit: {u.field} ({String(u.raw_value)} to {u.normalized_value} {u.to_unit})
                          </div>
                        ))}
                        {r.is_outlier && (
                          <div className="font-mono text-amber-700">
                            Outlier: {r.outlier_reasons.map((o) => `${String(o.field)}=${String(o.value)} (${String(o.method)})`).join(", ")}
                          </div>
                        )}
                        {r.missing_fields.length > 0 && (
                          <div className="font-mono text-slate-600">
                            Missing: {r.missing_fields.join(", ")}
                          </div>
                        )}
                        {r.issues.map((iss, idx) => (
                          <div key={idx} className="text-red-700">
                            <ShieldAlert className="inline h-3 w-3 mr-1" aria-hidden="true" />
                            {iss.code}: {iss.message}
                          </div>
                        ))}
                        {!r.is_outlier &&
                          r.missing_fields.length === 0 &&
                          r.issues.length === 0 && (
                            <span className="font-mono text-emerald-700">
                              <Check className="inline h-3 w-3 mr-1" aria-hidden="true" />
                              schema_valid
                            </span>
                          )}
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={rowOverrides[r.source_row_index] ?? ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            setRowOverrides((prev) => {
                              const next = { ...prev };
                              if (val === "keep" || val === "exclude") {
                                next[r.source_row_index] = val;
                              } else {
                                delete next[r.source_row_index];
                              }
                              return next;
                            });
                          }}
                          className="rounded border border-slate-300 bg-white px-2 py-1"
                        >
                          <option value="">Policy default</option>
                          <option value="keep">Force keep</option>
                          <option value="exclude">Force exclude</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Manual Experiment & Structured Result Entry + History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <FlaskConical className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
            05. Manual Experiment &amp; Structured Result Entry
          </h2>
          <form onSubmit={handleCreateExperiment} className="space-y-2 border-b border-slate-100 pb-3">
            <input
              type="text"
              required
              minLength={3}
              value={expTitle}
              onChange={(e) => setExpTitle(e.target.value)}
              placeholder="Experiment title (e.g. DBU Thermal Screen #11)"
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={expProv}
                onChange={(e) => setExpProv(e.target.value as ProvenanceCategory)}
                className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono"
              >
                {MODULE_09_PROVENANCE_SPECS.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.key}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-[#2563EB] px-3 py-1.5 font-medium text-white hover:bg-blue-700"
              >
                Create Experiment
              </button>
            </div>
          </form>

          {experiments.length > 0 && (
            <form onSubmit={handleRecordResult} className="space-y-2">
              <select
                value={selectedExpId ?? ""}
                onChange={(e) => setSelectedExpId(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
              >
                {experiments.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title} [{ex.provenance_category}]
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={assayType}
                  onChange={(e) => setAssayType(e.target.value)}
                  placeholder="Assay e.g. HPLC"
                  className="rounded border border-slate-300 px-2 py-1"
                />
                <input
                  type="number"
                  step="0.1"
                  value={observedYield}
                  onChange={(e) => setObservedYield(e.target.value)}
                  placeholder="Yield %"
                  className="rounded border border-slate-300 px-2 py-1 font-mono tabular-nums"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={tempInput}
                  onChange={(e) => setTempInput(e.target.value)}
                  placeholder="Temperature (e.g. 358.15 K or 85 °C)"
                  className="rounded border border-slate-300 px-2 py-1 font-mono"
                />
                <input
                  type="text"
                  value={durationInput}
                  onChange={(e) => setDurationInput(e.target.value)}
                  placeholder="Duration (e.g. 12 h or 43200 s)"
                  className="rounded border border-slate-300 px-2 py-1 font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={solventInput}
                  onChange={(e) => setSolventInput(e.target.value)}
                  placeholder="Solvent (Water, 1,4-Dioxane...)"
                  className="rounded border border-slate-300 px-2 py-1"
                />
                <input
                  type="text"
                  value={baseInput}
                  onChange={(e) => setBaseInput(e.target.value)}
                  placeholder="Base (DBU, NaOtBu, NaH...)"
                  className="rounded border border-slate-300 px-2 py-1"
                />
              </div>
              <input
                type="text"
                value={sourceRef}
                onChange={(e) => setSourceRef(e.target.value)}
                placeholder="Notebook / DOI reference"
                className="w-full rounded border border-slate-300 px-2 py-1"
              />
              <button
                type="submit"
                disabled={busy || !selectedExpId}
                className="w-full rounded bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800"
              >
                Validate &amp; Record Structured Result
              </button>
            </form>
          )}
        </div>

        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="font-semibold text-slate-900">
              06. Experiment History (Strictly Separated by Provenance)
            </span>
            <span className="font-mono text-slate-500 tabular-nums">
              {experiments.length} record(s)
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {experiments.map((exp) => (
              <div key={exp.id} className="p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{exp.title}</span>
                  <span className="font-mono text-slate-600">
                    {exp.provenance_category} · {exp.evidence_type} · {exp.status}
                  </span>
                </div>
                {exp.results.map((r) => (
                  <div
                    key={r.id}
                    className="rounded border border-slate-200 bg-slate-50/70 p-2.5 space-y-1 font-mono"
                  >
                    <div className="flex justify-between text-slate-700 tabular-nums">
                      <span>
                        {r.assay_type ?? "Assay"} · Yield:{" "}
                        {r.observed_yield_pct !== null ? `${r.observed_yield_pct}%` : "n/r"}
                      </span>
                      <span>
                        {r.is_outlier ? "OUTLIER" : "OK"} · {r.provenance_category}
                      </span>
                    </div>
                    <div className="text-slate-900">{JSON.stringify(r.normalized_measurements)}</div>
                    {r.validation_issues.map((iss, idx) => (
                      <div key={idx} className="text-red-700">
                        {iss.code}: {iss.message}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
