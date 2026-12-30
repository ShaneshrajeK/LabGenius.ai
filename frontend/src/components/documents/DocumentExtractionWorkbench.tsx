"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Check, FileUp, RefreshCw, RotateCcw, X } from "lucide-react";
import {
  ApiClientError,
  listDocumentJobs,
  listPaperChunks,
  listProjectFindings,
  retryDocumentJob,
  uploadProjectPdf,
  verifyExtractedFinding,
  type DocumentChunkData,
  type DocumentJobData,
  type ExtractedFindingData,
  type VerificationStatus,
} from "@/lib/api-client";

interface DocumentExtractionWorkbenchProps {
  apiBaseUrl: string;
  accessToken: string;
  projectId: string;
  isReadOnly: boolean;
}

const CATEGORY_OPTIONS = [
  "all",
  "reactants",
  "products",
  "catalysts",
  "solvents",
  "temperature",
  "pressure",
  "reaction_duration",
  "experimental_methodology",
  "reaction_yield",
  "limitations",
  "scientific_observations",
  "ai_interpretation",
] as const;

export function DocumentExtractionWorkbench({
  apiBaseUrl,
  accessToken,
  projectId,
  isReadOnly,
}: DocumentExtractionWorkbenchProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [customTitle, setCustomTitle] = useState("");
  const [customDoi, setCustomDoi] = useState("");
  const [forceReprocess, setForceReprocess] = useState(false);

  const [jobs, setJobs] = useState<DocumentJobData[]>([]);
  const [findings, setFindings] = useState<ExtractedFindingData[]>([]);
  const [chunks, setChunks] = useState<DocumentChunkData[]>([]);
  const [selectedPaperId, setSelectedPaperId] = useState<string | null>(null);
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [verificationNote, setVerificationNote] = useState("");

  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function refreshAll(focusPaperId?: string) {
    setLoading(true);
    try {
      const [jobsRes, findingsRes] = await Promise.all([
        listDocumentJobs(projectId, { baseUrl: apiBaseUrl, accessToken }),
        listProjectFindings(projectId, {
          baseUrl: apiBaseUrl,
          accessToken,
          paperId: focusPaperId ?? undefined,
          category: categoryFilter !== "all" ? categoryFilter : undefined,
          verificationStatus: statusFilter !== "all" ? statusFilter : undefined,
        }),
      ]);
      setJobs(jobsRes.data);
      setFindings(findingsRes.data);

      const resolvedPaperId =
        focusPaperId ?? selectedPaperId ?? jobsRes.data[0]?.paper_id ?? findingsRes.data[0]?.paper_id ?? null;
      if (resolvedPaperId) {
        setSelectedPaperId(resolvedPaperId);
        const chunksRes = await listPaperChunks(projectId, resolvedPaperId, {
          baseUrl: apiBaseUrl,
          accessToken,
        });
        setChunks(chunksRes.data);
      } else {
        setChunks([]);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to load document state."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    void refreshAll(selectedPaperId ?? undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryFilter, statusFilter]);

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!selectedFile) {
      setErrorMsg("Select a .pdf file before uploading.");
      return;
    }
    setUploading(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await uploadProjectPdf(
        projectId,
        {
          file: selectedFile,
          filename: selectedFile.name,
          title: customTitle.trim() || undefined,
          doi: customDoi.trim() || undefined,
          processImmediately: true,
          forceReprocess,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      const { paper, job, findings_created } = res.data;
      setSelectedPaperId(paper.paper_id);
      setSelectedFile(null);
      setCustomTitle("");
      setCustomDoi("");
      if (job.duplicate_reused) {
        setNotice(`Reused idempotent extraction job (${job.status}) for '${paper.title}'.`);
      } else if (job.status === "succeeded") {
        setNotice(`Processed '${paper.title}' (${paper.page_count ?? "?"} pages) and stored ${findings_created} findings.`);
      } else {
        setNotice(`Job status: ${job.status} (${job.progress_pct}%). Check diagnostics below.`);
      }
      await refreshAll(paper.paper_id);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "PDF upload failed.");
    } finally {
      setUploading(false);
    }
  }

  async function handleRetryJob(jobId: string) {
    setLoading(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await retryDocumentJob(projectId, jobId, { baseUrl: apiBaseUrl, accessToken });
      setNotice(`Retried job ${jobId.slice(0, 8)}: status is now ${res.data.status}.`);
      await refreshAll(res.data.paper_id);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Retry failed.");
      setLoading(false);
    }
  }

  async function handleVerify(finding: ExtractedFindingData, nextStatus: VerificationStatus) {
    setVerifyingId(finding.id);
    setErrorMsg(null);
    try {
      const res = await verifyExtractedFinding(
        projectId,
        finding.id,
        {
          verification_status: nextStatus,
          verification_note: verificationNote.trim() || null,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setFindings((prev) => prev.map((row) => (row.id === res.data.id ? res.data : row)));
      setVerificationNote("");
      setNotice(`Finding marked as ${nextStatus}.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Verification update failed.");
    } finally {
      setVerifyingId(null);
    }
  }

  const activeFinding =
    findings.find((f) => f.id === selectedFindingId) ?? findings[0] ?? null;
  const pageChunks = activeFinding?.page_num
    ? chunks.filter((c) => c.page_num === activeFinding.page_num)
    : chunks.slice(0, 4);

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleUpload}
        className="rounded-lg border border-slate-200 bg-white p-5 space-y-4 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-slate-900">
            Upload Scientific PDF for Structured Extraction
          </h4>
          <span className="font-mono text-slate-500">
            PyMuPDF · Gemini JSON Schema · Private Storage · OCR not enabled
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="space-y-1">
            <span className="font-medium text-slate-700">PDF File (.pdf)</span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              disabled={isReadOnly || uploading}
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              className="w-full rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Title Override (optional)</span>
            <input
              type="text"
              disabled={isReadOnly || uploading}
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Defaults to PDF filename"
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">DOI (optional)</span>
            <input
              type="text"
              disabled={isReadOnly || uploading}
              value={customDoi}
              onChange={(e) => setCustomDoi(e.target.value)}
              placeholder="10.1021/..."
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <label className="inline-flex items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={forceReprocess}
              disabled={isReadOnly || uploading}
              onChange={(e) => setForceReprocess(e.target.checked)}
            />
            <span>Force reprocess (bypass idempotent cache)</span>
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshAll(selectedPaperId ?? undefined)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh Jobs
            </button>
            <button
              type="submit"
              disabled={isReadOnly || uploading || !selectedFile}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
              {uploading ? "Processing PDF..." : "Upload & Extract PDF"}
            </button>
          </div>
        </div>
      </form>

      {notice && <p className="text-xs text-emerald-700">{notice}</p>}
      {errorMsg && <p className="font-mono text-xs text-red-700">{errorMsg}</p>}

      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-900">Document Processing Jobs &amp; Checkpoints</span>
          <span className="font-mono text-slate-500 tabular-nums">{jobs.length} job(s)</span>
        </div>
        {jobs.length === 0 ? (
          <div className="p-4 text-xs text-slate-500">
            No PDF processing jobs yet. Upload a text-searchable PDF above to start extraction.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 text-xs">
            {jobs.map((job) => {
              const stage = String(job.checkpoint?.stage ?? "queued");
              const pdfStatus = String(job.checkpoint?.pdf_status ?? "pending");
              const totalPages = job.checkpoint?.total_pages;
              const findingsCount = job.checkpoint?.findings_count ?? 0;
              const errMessage = job.error_detail?.message
                ? String(job.error_detail.message)
                : null;
              const canRetry =
                !isReadOnly &&
                (job.status === "retry_wait" ||
                  (job.status === "failed" && job.error_detail?.retryable === true));

              return (
                <div key={job.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="font-mono text-slate-900">
                        Job {job.id.slice(0, 8)} · Status:{" "}
                        <strong className="font-semibold">{job.status}</strong> · Stage: {stage} ·
                        Attempt {job.attempt}/{job.max_attempts}
                      </div>
                      <div className="text-slate-500 tabular-nums">
                        PDF state: {pdfStatus}
                        {totalPages ? ` · ${totalPages} pages` : ""} · {String(findingsCount)} findings ·
                        OCR supported: {job.checkpoint?.ocr_supported ? "Yes" : "No"}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void refreshAll(job.paper_id)}
                        className="rounded border border-slate-200 px-2.5 py-1 text-slate-700 hover:bg-slate-50"
                      >
                        Inspect Paper
                      </button>
                      {canRetry && (
                        <button
                          type="button"
                          onClick={() => void handleRetryJob(job.id)}
                          className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          Resume Job
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="h-1.5 w-full rounded bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        job.status === "failed"
                          ? "bg-red-600"
                          : job.status === "succeeded"
                            ? "bg-emerald-600"
                            : "bg-[#2563EB]"
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, job.progress_pct))}%` }}
                    />
                  </div>

                  {errMessage && (
                    <p className="font-mono text-red-700 bg-red-50 border border-red-200 rounded px-3 py-1.5">
                      {String(job.error_detail?.code ?? "ERROR")}: {errMessage}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-7 rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900">Extraction Review Table</span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1"
              >
                {CATEGORY_OPTIONS.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === "all" ? "All Categories" : cat}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1"
              >
                <option value="all">All Statuses</option>
                <option value="pending">pending</option>
                <option value="approved">approved</option>
                <option value="rejected">rejected</option>
              </select>
            </div>
          </div>

          {findings.length === 0 ? (
            <div className="p-4 text-xs text-slate-500">
              No extracted findings match the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/60 text-slate-500">
                    <th className="px-3 py-2">Category &amp; Provenance</th>
                    <th className="px-3 py-2">Finding / Value</th>
                    <th className="px-3 py-2">Status &amp; Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {findings.map((finding) => {
                    const selected = activeFinding?.id === finding.id;
                    return (
                      <tr
                        key={finding.id}
                        onClick={() => setSelectedFindingId(finding.id)}
                        className={`cursor-pointer align-top ${
                          selected ? "bg-blue-50/60" : "hover:bg-slate-50"
                        }`}
                      >
                        <td className="px-3 py-2.5 space-y-1">
                          <div className="font-mono font-semibold text-slate-900">
                            {finding.category}
                          </div>
                          <div className="font-mono text-slate-500 tabular-nums">
                            p.{finding.page_num ?? "?"} · {finding.section_title ?? "Body"}
                          </div>
                          <div className="text-slate-600">
                            {finding.is_ai_interpretation
                              ? "AI Interpretation (not observed)"
                              : "Source Claim (AI-extracted)"}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 space-y-1">
                          <div className="text-slate-900">{finding.finding_text}</div>
                          <div className="font-mono text-slate-700 tabular-nums">
                            Value:{" "}
                            {finding.extracted_value !== null
                              ? `${finding.extracted_value}${finding.unit ? ` ${finding.unit}` : ""}`
                              : "Not reported"}
                            {finding.confidence !== null
                              ? ` · Conf: ${finding.confidence.toFixed(2)}`
                              : ""}
                          </div>
                          {finding.uncertainty_note && (
                            <div className="text-amber-800">{finding.uncertainty_note}</div>
                          )}
                        </td>
                        <td
                          className="px-3 py-2.5 space-y-1.5 whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="font-mono font-medium text-slate-800">
                            {finding.verification_status}
                          </div>
                          {!isReadOnly && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={verifyingId === finding.id}
                                onClick={() => void handleVerify(finding, "approved")}
                                className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-emerald-800 hover:bg-emerald-100"
                              >
                                <Check className="h-3 w-3" aria-hidden="true" />
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={verifyingId === finding.id}
                                onClick={() => void handleVerify(finding, "rejected")}
                                className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2 py-1 text-red-800 hover:bg-red-100"
                              >
                                <X className="h-3 w-3" aria-hidden="true" />
                                Reject
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <h4 className="text-sm font-semibold text-slate-900">
              Page-Level Evidence Viewer
            </h4>
            {activeFinding?.page_num && (
              <span className="font-mono text-slate-500 tabular-nums">
                Page {activeFinding.page_num} · {activeFinding.section_title ?? "Body"}
              </span>
            )}
          </div>

          {!activeFinding ? (
            <p className="text-slate-500">
              Select a finding from the review table to inspect its exact verbatim evidence and page
              text context.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1">
                <div className="font-medium text-slate-700">Cited Verbatim Evidence</div>
                <blockquote className="rounded border border-slate-200 bg-slate-50 p-3 text-slate-800 leading-relaxed">
                  {activeFinding.evidence_text ?? "No evidence snippet recorded."}
                </blockquote>
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono text-slate-600 tabular-nums">
                <div>Paper ID: {activeFinding.paper_id.slice(0, 8)}</div>
                <div>Evidence Type: {activeFinding.evidence_type}</div>
              </div>

              {!isReadOnly && (
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700">Reviewer Verification Note</span>
                  <input
                    type="text"
                    value={verificationNote}
                    onChange={(e) => setVerificationNote(e.target.value)}
                    placeholder="Optional note attached when approving or rejecting"
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
                  />
                </label>
              )}

              <div className="space-y-1.5 border-t border-slate-100 pt-2">
                <div className="font-medium text-slate-700">
                  Parsed Page Chunks ({pageChunks.length})
                </div>
                {pageChunks.length === 0 ? (
                  <p className="text-slate-500">No parsed chunks available for this page.</p>
                ) : (
                  <div className="max-h-72 overflow-y-auto space-y-2">
                    {pageChunks.map((chunk) => (
                      <div
                        key={chunk.id}
                        className="rounded border border-slate-200 bg-slate-50/70 p-2.5 space-y-1"
                      >
                        <div className="font-mono text-slate-500 tabular-nums">
                          p.{chunk.page_num} · chunk #{chunk.chunk_index} · {chunk.section_title}
                        </div>
                        <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">
                          {chunk.content}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
