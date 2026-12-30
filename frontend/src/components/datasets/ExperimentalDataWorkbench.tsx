"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Check, FileUp, FlaskConical, GitBranch, Lock, RefreshCw, ShieldAlert } from "lucide-react";
import type { PlotlyTrace } from "plotly.js-dist-min";
import { PlotlyChart } from "@/components/charts/PlotlyChart";
import {
  ApiClientError,
  createExperiment,
  createProcessedDatasetVersion,
  getDatasetVersionRows,
  listProjectDatasets,
  listProjectExperiments,
  recordExperimentResult,
  uploadDatasetCsv,
  validateDataset,
  verifyDatasetReproducibility,
  type DatasetRecord,
  type DatasetReproducibilityData,
  type DatasetValidationReport,
  type DatasetVersionRowItem,
  type DuplicateHandlingStrategy,
  type ExperimentRecord,
  type ExperimentSchemaConfig,
  type InvalidRowStrategy,
  type MissingHandlingStrategy,
  type OutlierHandlingStrategy,
  type ProvenanceCategory,
} from "@/lib/api-client";

interface ExperimentalDataWorkbenchProps {
  apiBaseUrl: string;
  accessToken: string;
  projectId: string;
  experimentSchema: ExperimentSchemaConfig;
  isReadOnly: boolean;
}

const PROVENANCE_OPTIONS: Array<{ value: ProvenanceCategory; label: string }> = [
  { value: "user_entered", label: "User-Entered Experimental" },
  { value: "published_experimental", label: "Published Experimental" },
  { value: "simulated", label: "Simulated Observation" },
  { value: "ai_interpreted", label: "AI Interpretation" },
  { value: "model_predicted", label: "Model Prediction" },
];

export function ExperimentalDataWorkbench({
  apiBaseUrl,
  accessToken,
  projectId,
  experimentSchema,
  isReadOnly,
}: ExperimentalDataWorkbenchProps) {
  const allSchemaVars = [
    ...experimentSchema.independent_variables,
    ...experimentSchema.dependent_variables,
  ];

  const [provenanceView, setProvenanceView] = useState<"all" | ProvenanceCategory>("all");
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [experiments, setExperiments] = useState<ExperimentRecord[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [rows, setRows] = useState<DatasetVersionRowItem[]>([]);
  const [reproCheck, setReproCheck] = useState<DatasetReproducibilityData | null>(null);

  // CSV upload state
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [dsName, setDsName] = useState("");
  const [dsProvenance, setDsProvenance] = useState<ProvenanceCategory>("user_entered");
  const [dsReactionFamily, setDsReactionFamily] = useState("");
  const [dsDescription, setDsDescription] = useState("");

  // Column mapping & researcher processing controls
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [unitOverrides, setUnitOverrides] = useState<Record<string, string>>({});
  const [normalizeUnits, setNormalizeUnits] = useState(true);
  const [missingStrategy, setMissingStrategy] = useState<MissingHandlingStrategy>("keep_and_flag");
  const [outlierStrategy, setOutlierStrategy] = useState<OutlierHandlingStrategy>("keep_and_flag");
  const [duplicateStrategy, setDuplicateStrategy] = useState<DuplicateHandlingStrategy>("keep_all");
  const [invalidRowStrategy, setInvalidRowStrategy] = useState<InvalidRowStrategy>("keep_and_flag");
  const [rowOverrides, setRowOverrides] = useState<Record<number, "keep" | "exclude">>({});
  const [versionNotes, setVersionNotes] = useState("");
  const [dryRunReport, setDryRunReport] = useState<DatasetValidationReport | null>(null);

  // Manual experiment + structured result state
  const [expTitle, setExpTitle] = useState("");
  const [expProvenance, setExpProvenance] = useState<ProvenanceCategory>("user_entered");
  const [expNotes, setExpNotes] = useState("");
  const [selectedExpId, setSelectedExpId] = useState<string | null>(null);
  const [assayType, setAssayType] = useState("HPLC");
  const [observedYield, setObservedYield] = useState("");
  const [sourceRef, setSourceRef] = useState("");
  const [measurementDrafts, setMeasurementDrafts] = useState<Record<string, string>>({});

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function refreshAll(focusDatasetId?: string, focusVersionId?: string) {
    try {
      const provParam = provenanceView === "all" ? undefined : provenanceView;
      const [dsRes, expRes] = await Promise.all([
        listProjectDatasets(projectId, {
          baseUrl: apiBaseUrl,
          accessToken,
          provenanceCategory: provParam,
        }),
        listProjectExperiments(projectId, {
          baseUrl: apiBaseUrl,
          accessToken,
          provenanceCategory: provParam,
        }),
      ]);
      setDatasets(dsRes.data);
      setExperiments(expRes.data);

      const nextDsId = focusDatasetId ?? selectedDatasetId ?? dsRes.data[0]?.id ?? null;
      setSelectedDatasetId(nextDsId);
      const dsObj = dsRes.data.find((d) => d.id === nextDsId) ?? null;

      const nextVerId =
        focusVersionId ??
        (dsObj?.versions.some((v) => v.id === selectedVersionId)
          ? selectedVersionId
          : dsObj?.versions[dsObj.versions.length - 1]?.id) ??
        null;
      setSelectedVersionId(nextVerId);

      if (dsObj && nextVerId) {
        const activeVer = dsObj.versions.find((v) => v.id === nextVerId);
        if (activeVer) {
          setColumnMapping(activeVer.column_mapping || dsObj.default_column_mapping || {});
        }
        const rowsRes = await getDatasetVersionRows(projectId, dsObj.id, nextVerId, {
          baseUrl: apiBaseUrl,
          accessToken,
        });
        setRows(rowsRes.data.rows);
      } else {
        setRows([]);
      }

      if (!selectedExpId && expRes.data[0]) {
        setSelectedExpId(expRes.data[0].id);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to load experimental data."
      );
    }
  }

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, provenanceView]);

  const activeDataset = datasets.find((d) => d.id === selectedDatasetId) ?? null;
  const activeVersion =
    activeDataset?.versions.find((v) => v.id === selectedVersionId) ??
    activeDataset?.versions[0] ??
    null;

  const activeReport =
    dryRunReport ?? (activeVersion?.validation_report as Partial<DatasetValidationReport> | undefined);
  const rawHeaders = Array.isArray(activeDataset?.metadata_json?.headers)
    ? (activeDataset.metadata_json.headers as string[])
    : Object.keys(columnMapping);

  async function handleCsvUpload(e: FormEvent) {
    e.preventDefault();
    if (!csvFile || !dsName.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await uploadDatasetCsv(
        projectId,
        {
          file: csvFile,
          filename: csvFile.name,
          name: dsName.trim(),
          provenance_category: dsProvenance,
          reaction_family: dsReactionFamily.trim() || undefined,
          description: dsDescription.trim() || undefined,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setCsvFile(null);
      setDsName("");
      setDryRunReport(null);
      setNotice(`Uploaded '${res.data.name}' and preserved immutable original v1-original.`);
      await refreshAll(res.data.id, res.data.versions[0]?.id);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "CSV upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleValidateMapping() {
    if (!activeDataset || !activeVersion) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await validateDataset(
        projectId,
        activeDataset.id,
        {
          version_id: activeVersion.id,
          column_mapping: columnMapping,
          unit_overrides: unitOverrides,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setDryRunReport(res.data.report);
      setRows(res.data.report.annotated_rows);
      setNotice("Validated schema mapping, unit compatibility, outliers, and missing values.");
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Validation failed.");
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
      const res = await createProcessedDatasetVersion(
        projectId,
        activeDataset.id,
        {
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
          notes: versionNotes.trim() || null,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setDryRunReport(null);
      setReproCheck(null);
      setNotice(`Created immutable processed version '${res.data.version_tag}'.`);
      await refreshAll(activeDataset.id, res.data.id);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to create processed version."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckReproducibility(versionId: string) {
    if (!activeDataset) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await verifyDatasetReproducibility(projectId, activeDataset.id, versionId, {
        baseUrl: apiBaseUrl,
        accessToken,
      });
      setReproCheck(res.data);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Reproducibility check failed.");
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
      const res = await createExperiment(
        projectId,
        {
          title: expTitle.trim(),
          provenance_category: expProvenance,
          notes: expNotes.trim() || null,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setExpTitle("");
      setExpNotes("");
      setSelectedExpId(res.data.id);
      setNotice(`Created experiment '${res.data.title}' under '${res.data.provenance_category}'.`);
      await refreshAll();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to create experiment."
      );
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
      const measurements: Record<string, unknown> = {};
      for (const v of allSchemaVars) {
        const raw = measurementDrafts[v.key];
        if (raw !== undefined && raw.trim() !== "") {
          measurements[v.key] = raw.trim();
        }
      }
      const res = await recordExperimentResult(
        projectId,
        selectedExpId,
        {
          assay_type: assayType.trim() || null,
          observed_yield_pct: observedYield.trim() ? Number(observedYield) : null,
          measurements,
          source_reference: sourceRef.trim() || null,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setNotice(
        `Recorded structured result (${res.data.provenance_category}, ${res.data.validation_issues.length} issue(s)).`
      );
      await refreshAll();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to record result."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 text-xs">
      <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="text-sm font-semibold text-slate-900">
            Provenance Isolation Partition
          </div>
          <p className="text-slate-500">
            Published, user-entered, simulated, AI-interpreted, and model-predicted records remain strictly separated.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setProvenanceView("all")}
            className={`rounded border px-2.5 py-1 font-medium ${
              provenanceView === "all"
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-200 bg-white text-slate-700"
            }`}
          >
            Partitioned Overview
          </button>
          {PROVENANCE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setProvenanceView(opt.value)}
              className={`rounded border px-2.5 py-1 font-mono ${
                provenanceView === opt.value
                  ? "border-[#2563EB] bg-[#2563EB] text-white"
                  : "border-slate-200 bg-white text-slate-700"
              }`}
            >
              {opt.value}
            </button>
          ))}
        </div>
      </div>

      {notice && <p className="text-emerald-700">{notice}</p>}
      {errorMsg && <p className="font-mono text-red-700">{errorMsg}</p>}

      {!isReadOnly && (
        <form
          onSubmit={handleCsvUpload}
          className="rounded-lg border border-slate-200 bg-white p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-slate-900">
              1. CSV Dataset Upload &amp; Immutable Original Capture
            </h4>
            <span className="font-mono text-slate-500">v1-original preserved read-only</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
                required
                minLength={2}
                value={dsName}
                onChange={(e) => setDsName(e.target.value)}
                placeholder="e.g. suzuki_screening_batch_01"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Strict Provenance Category</span>
              <select
                value={dsProvenance}
                onChange={(e) => setDsProvenance(e.target.value as ProvenanceCategory)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
              >
                {PROVENANCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label} ({opt.value})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Reaction Family / Context</span>
              <input
                type="text"
                value={dsReactionFamily}
                onChange={(e) => setDsReactionFamily(e.target.value)}
                placeholder="Optional e.g. Suzuki-Miyaura"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={dsDescription}
              onChange={(e) => setDsDescription(e.target.value)}
              placeholder="Optional dataset provenance notes"
              className="flex-1 min-w-[220px] rounded border border-slate-300 px-2.5 py-1.5"
            />
            <button
              type="submit"
              disabled={busy || !csvFile || !dsName.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
              Upload &amp; Validate CSV
            </button>
          </div>
        </form>
      )}

      {datasets.length > 0 && activeDataset && (
        <div className="space-y-5">
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={activeDataset.id}
                  onChange={(e) => void refreshAll(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-900"
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} [{d.provenance_category}]
                    </option>
                  ))}
                </select>
                <span className="font-mono text-slate-500">
                  SHA-256: {activeDataset.original_sha256?.slice(0, 12)}...
                </span>
              </div>
              <button
                type="button"
                onClick={() => void refreshAll(activeDataset.id, activeVersion?.id)}
                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Refresh
              </button>
            </div>

            {/* Dataset version history */}
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                Dataset Version History ({activeDataset.versions.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {activeDataset.versions.map((ver) => (
                  <div
                    key={ver.id}
                    onClick={() => void refreshAll(activeDataset.id, ver.id)}
                    className={`cursor-pointer rounded border p-3 space-y-1 ${
                      activeVersion?.id === ver.id
                        ? "border-[#2563EB] bg-blue-50/40"
                        : "border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-slate-900">
                        {ver.version_tag} ({ver.version_kind})
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-slate-600">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        immutable · {ver.row_count} rows
                      </span>
                    </div>
                    <div className="font-mono text-slate-500">
                      Data SHA: {ver.sha256.slice(0, 14)} · Config SHA:{" "}
                      {ver.processing_config_sha256?.slice(0, 10) ?? "-"}
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-slate-600">
                        {ver.transformation_history.length} transform step(s)
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCheckReproducibility(ver.id);
                        }}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-slate-700 hover:bg-slate-100"
                      >
                        Verify Reproducibility
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              {reproCheck && (
                <div
                  className={`rounded border px-3 py-2 font-mono ${
                    reproCheck.reproducible
                      ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                      : "border-red-300 bg-red-50 text-red-900"
                  }`}
                >
                  {reproCheck.reproducible ? "VERIFIED REPRODUCIBLE" : "CHECKSUM MISMATCH"}:{" "}
                  {reproCheck.version_tag} · stored={reproCheck.stored_sha256.slice(0, 16)} vs
                  recomputed={reproCheck.recomputed_sha256.slice(0, 16)}
                </div>
              )}
            </div>
          </div>

          {/* Column mapping & Researcher-controlled handling */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-slate-900">2. Column Mapping &amp; Units</h4>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleValidateMapping()}
                  className="rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Validate Mapping
                </button>
              </div>
              <div className="space-y-2">
                {rawHeaders.map((hdr) => (
                  <div key={hdr} className="grid grid-cols-12 gap-2 items-center">
                    <span className="col-span-4 font-mono text-slate-800 truncate" title={hdr}>
                      {hdr}
                    </span>
                    <select
                      value={columnMapping[hdr] ?? ""}
                      onChange={(e) =>
                        setColumnMapping((prev) => ({ ...prev, [hdr]: e.target.value }))
                      }
                      className="col-span-5 rounded border border-slate-300 bg-white px-2 py-1"
                    >
                      <option value="">-- unmapped --</option>
                      {allSchemaVars.map((v) => (
                        <option key={v.key} value={v.key}>
                          {v.key} ({v.variable_type}
                          {v.unit ? `, ${v.unit}` : ""})
                        </option>
                      ))}
                      <option value="provenance_category">provenance_category</option>
                      <option value="source_reference">source_reference</option>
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

            <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-slate-900">
                  3. Validation Report &amp; Missing-Value Visualization
                </h4>
                <span className="font-mono tabular-nums text-slate-600">
                  {activeReport?.total_rows ?? rows.length} rows ·{" "}
                  {activeReport?.rows_with_outliers ?? 0} outlier(s) ·{" "}
                  {activeReport?.exact_duplicate_count ?? 0} exact dup(s)
                </span>
              </div>

              {activeReport?.missing_analysis && (
                <div className="space-y-2">
                  <div className="font-mono text-slate-600 tabular-nums">
                    Missing cells: {activeReport.missing_analysis.missing_cells}/
                    {activeReport.missing_analysis.total_cells} (
                    {activeReport.missing_analysis.overall_missing_rate_pct}%)
                  </div>
                  <div className="space-y-1.5">
                    {activeReport.missing_analysis.by_column.map((col) => (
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
                </div>
              )}

              {!isReadOnly && (
                <div className="border-t border-slate-100 pt-3 space-y-3">
                  <div className="font-semibold text-slate-900">
                    Researcher-Controlled Processing Policy (Creates New Version; Never Mutates Original)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    <label className="space-y-1">
                      <span className="text-slate-600">Missing Values</span>
                      <select
                        value={missingStrategy}
                        onChange={(e) =>
                          setMissingStrategy(e.target.value as MissingHandlingStrategy)
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                      >
                        <option value="keep_and_flag">Keep &amp; Flag</option>
                        <option value="impute_column_median">Impute Median</option>
                        <option value="impute_column_mean">Impute Mean</option>
                        <option value="exclude_rows_with_missing_required">
                          Exclude Missing Required
                        </option>
                        <option value="exclude_any_missing">Exclude Any Missing</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">Outliers</span>
                      <select
                        value={outlierStrategy}
                        onChange={(e) =>
                          setOutlierStrategy(e.target.value as OutlierHandlingStrategy)
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                      >
                        <option value="keep_and_flag">Keep &amp; Flag</option>
                        <option value="winsorize_to_fences">Winsorize to IQR Fences</option>
                        <option value="exclude_flagged_outliers">Exclude Flagged Outliers</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">Duplicates</span>
                      <select
                        value={duplicateStrategy}
                        onChange={(e) =>
                          setDuplicateStrategy(e.target.value as DuplicateHandlingStrategy)
                        }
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
                        onChange={(e) =>
                          setInvalidRowStrategy(e.target.value as InvalidRowStrategy)
                        }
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
                      <span>Normalize compatible units</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={versionNotes}
                        onChange={(e) => setVersionNotes(e.target.value)}
                        placeholder="Version processing rationale"
                        className="rounded border border-slate-300 px-2 py-1"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCreateProcessedVersion()}
                        className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        Save Processed Version
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Interactive Plotly Data Distribution & Yield Trend */}
          {rows.length > 0 && (() => {
            const depKey =
              experimentSchema.dependent_variables[0]?.key ??
              Object.keys(rows[0]?.normalized ?? {}).find(
                (k) => typeof rows[0]?.normalized[k] === "number"
              ) ??
              "yield_pct";
            const numericPoints = rows
              .map((r) => ({
                idx: r.source_row_index + 1,
                val: Number(r.normalized[depKey]),
                outlier: r.is_outlier,
              }))
              .filter((pt) => Number.isFinite(pt.val));
            if (numericPoints.length === 0) return null;
            const traces: PlotlyTrace[] = [
              {
                type: "scatter",
                mode: "markers+lines",
                name: `${depKey} (Valid)`,
                x: numericPoints.filter((p) => !p.outlier).map((p) => p.idx),
                y: numericPoints.filter((p) => !p.outlier).map((p) => p.val),
                line: { color: "#2563EB", width: 1.5 },
                marker: { color: "#2563EB", size: 7 },
              },
              ...(numericPoints.some((p) => p.outlier)
                ? [
                    {
                      type: "scatter",
                      mode: "markers",
                      name: "Flagged Outlier",
                      x: numericPoints.filter((p) => p.outlier).map((p) => p.idx),
                      y: numericPoints.filter((p) => p.outlier).map((p) => p.val),
                      marker: { color: "#D97706", size: 10, symbol: "diamond" },
                    } satisfies PlotlyTrace,
                  ]
                : []),
            ];
            return (
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <PlotlyChart
                  testId="plotly-dataset-analysis"
                  title={`Dataset Distribution: ${depKey} (${activeVersion?.version_tag})`}
                  data={traces}
                  height={230}
                  layout={{
                    xaxis: { title: { text: "Source Row Index" }, gridcolor: "#F1F5F9" },
                    yaxis: { title: { text: depKey }, gridcolor: "#F1F5F9" },
                  }}
                />
              </div>
            );
          })()}

          {/* Data preview */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="font-semibold text-slate-900">
                4. Data Preview ({activeVersion?.version_tag})
              </span>
              <span className="font-mono text-slate-500 tabular-nums">{rows.length} row(s)</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Normalized Values</th>
                    <th className="px-3 py-2">Validation / Outlier / Missing</th>
                    {!isReadOnly && <th className="px-3 py-2">Row Override</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.slice(0, 50).map((row) => {
                    const ov = rowOverrides[row.source_row_index];
                    return (
                      <tr key={row.source_row_index} className="align-top">
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-700">
                          {row.source_row_index + 1}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-800">
                          {JSON.stringify(row.normalized)}
                        </td>
                        <td className="px-3 py-2 space-y-1">
                          {row.is_outlier && (
                            <div className="text-amber-700 font-mono">
                              Outlier: {row.outlier_reasons.map((o) => String(o.field)).join(", ")}
                            </div>
                          )}
                          {row.missing_fields.length > 0 && (
                            <div className="text-slate-600 font-mono">
                              Missing: {row.missing_fields.join(", ")}
                            </div>
                          )}
                          {row.issues.map((iss, idx) => (
                            <div key={idx} className="text-red-700">
                              <ShieldAlert className="inline h-3 w-3 mr-1" aria-hidden="true" />
                              {iss.code}: {iss.message}
                            </div>
                          ))}
                          {!row.is_outlier &&
                            row.missing_fields.length === 0 &&
                            row.issues.length === 0 && (
                              <span className="text-emerald-700 font-mono">
                                <Check className="inline h-3 w-3 mr-1" aria-hidden="true" />
                                valid
                              </span>
                            )}
                        </td>
                        {!isReadOnly && (
                          <td className="px-3 py-2">
                            <select
                              value={ov ?? ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                setRowOverrides((prev) => {
                                  const next = { ...prev };
                                  if (val === "keep" || val === "exclude") {
                                    next[row.source_row_index] = val;
                                  } else {
                                    delete next[row.source_row_index];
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
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Manual experiment & structured result entry + history */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {!isReadOnly && (
          <div className="lg:col-span-5 space-y-4 rounded-lg border border-slate-200 bg-white p-4">
            <h4 className="font-semibold text-slate-900 flex items-center gap-1.5">
              <FlaskConical className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
              5. Manual Experiment &amp; Result Entry
            </h4>
            <form onSubmit={handleCreateExperiment} className="space-y-2 border-b border-slate-100 pb-3">
              <input
                type="text"
                required
                minLength={3}
                value={expTitle}
                onChange={(e) => setExpTitle(e.target.value)}
                placeholder="Experiment title (e.g. DBU Coupling Run #07)"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={expProvenance}
                  onChange={(e) => setExpProvenance(e.target.value as ProvenanceCategory)}
                  className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono"
                >
                  {PROVENANCE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.value}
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
                    step="0.01"
                    value={observedYield}
                    onChange={(e) => setObservedYield(e.target.value)}
                    placeholder="Yield %"
                    className="rounded border border-slate-300 px-2 py-1 font-mono tabular-nums"
                  />
                </div>
                {allSchemaVars.map((v) => (
                  <input
                    key={v.key}
                    type="text"
                    value={measurementDrafts[v.key] ?? ""}
                    onChange={(e) =>
                      setMeasurementDrafts((prev) => ({ ...prev, [v.key]: e.target.value }))
                    }
                    placeholder={`${v.label} (${v.unit ?? v.variable_type})`}
                    className="w-full rounded border border-slate-300 px-2 py-1 font-mono"
                  />
                ))}
                <input
                  type="text"
                  value={sourceRef}
                  onChange={(e) => setSourceRef(e.target.value)}
                  placeholder="Notebook ID / DOI / Reference"
                  className="w-full rounded border border-slate-300 px-2 py-1"
                />
                <button
                  type="submit"
                  disabled={busy || !selectedExpId}
                  className="w-full rounded bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800"
                >
                  Record Structured Result
                </button>
              </form>
            )}
          </div>
        )}

        <div className={`${isReadOnly ? "lg:col-span-12" : "lg:col-span-7"} rounded-lg border border-slate-200 bg-white overflow-hidden`}>
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="font-semibold text-slate-900">6. Experiment History</span>
            <span className="font-mono text-slate-500 tabular-nums">{experiments.length} record(s)</span>
          </div>
          {experiments.length === 0 ? (
            <div className="p-4 text-slate-500">
              No experiments recorded under the active provenance filter yet.
            </div>
          ) : (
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
                      className="rounded border border-slate-200 bg-slate-50/60 p-2.5 space-y-1 font-mono"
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
                      <div className="text-slate-800">
                        {JSON.stringify(r.normalized_measurements)}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
