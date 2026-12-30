"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Check, GitBranch, Lock, Sparkles, X } from "lucide-react";
import {
  ApiClientError,
  createHypothesisRevision,
  createManualHypothesis,
  generateHypothesisWithGemini,
  listChemicals,
  listProjectFindings,
  listProjectHypotheses,
  listProjectReactions,
  reviewHypothesisVersion,
  type ChemicalCatalogRecord,
  type EvidenceCitationInput,
  type ExtractedFindingData,
  type HypothesisRecord,
  type HypothesisVariableSpec,
  type HypothesisVersionRecord,
  type ProjectReactionRecord,
  type ResearchQuestionData,
} from "@/lib/api-client";

interface HypothesisLabProps {
  apiBaseUrl: string;
  accessToken: string;
  projectId: string;
  questions: ResearchQuestionData[];
  isReadOnly: boolean;
}

export function HypothesisLab({
  apiBaseUrl,
  accessToken,
  projectId,
  questions,
  isReadOnly,
}: HypothesisLabProps) {
  const [hypotheses, setHypotheses] = useState<HypothesisRecord[]>([]);
  const [findings, setFindings] = useState<ExtractedFindingData[]>([]);
  const [reactions, setReactions] = useState<ProjectReactionRecord[]>([]);
  const [chemicals, setChemicals] = useState<ChemicalCatalogRecord[]>([]);

  const [selectedHypothesisId, setSelectedHypothesisId] = useState<string | null>(null);
  const [selectedVersionNumber, setSelectedVersionNumber] = useState<number | null>(null);

  const [questionId, setQuestionId] = useState<string>(questions[0]?.id ?? "");
  const [titleHint, setTitleHint] = useState("");
  const [additionalContext, setAdditionalContext] = useState("");
  const [selectedFindingIds, setSelectedFindingIds] = useState<string[]>([]);
  const [selectedReactionIds, setSelectedReactionIds] = useState<string[]>([]);
  const [selectedChemicalIds, setSelectedChemicalIds] = useState<string[]>([]);

  const [mode, setMode] = useState<"gemini" | "manual" | "revision">("gemini");
  const [manualTitle, setManualTitle] = useState("");
  const [manualStatement, setManualStatement] = useState("");
  const [manualFalsification, setManualFalsification] = useState("");
  const [manualRationale, setManualRationale] = useState("");
  const [manualValidation, setManualValidation] = useState("");
  const [manualLimitations, setManualLimitations] = useState("");
  const [manualIndepVar, setManualIndepVar] = useState("Base Identity");
  const [manualDepVar, setManualDepVar] = useState("Isolated Yield (%)");
  const [manualAssumptions, setManualAssumptions] = useState("");
  const [manualUnverified, setManualUnverified] = useState("");
  const [supportingRefId, setSupportingRefId] = useState("");
  const [contradictoryRefId, setContradictoryRefId] = useState("");

  const [reviewNote, setReviewNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function refreshAll(focusHypothesisId?: string) {
    try {
      const [hypRes, findRes, rxnRes, chemRes] = await Promise.all([
        listProjectHypotheses(projectId, { baseUrl: apiBaseUrl, accessToken }),
        listProjectFindings(projectId, { baseUrl: apiBaseUrl, accessToken }),
        listProjectReactions(projectId, { baseUrl: apiBaseUrl, accessToken }),
        listChemicals({ baseUrl: apiBaseUrl, accessToken }),
      ]);
      setHypotheses(hypRes.data);
      const approvedFindings = findRes.data.filter((f) => f.verification_status === "approved");
      setFindings(approvedFindings);
      setReactions(rxnRes.data);
      setChemicals(chemRes.data);

      const nextHypId = focusHypothesisId ?? selectedHypothesisId ?? hypRes.data[0]?.id ?? null;
      setSelectedHypothesisId(nextHypId);
      const active = hypRes.data.find((h) => h.id === nextHypId);
      if (active) {
        setSelectedVersionNumber(active.current_version_number);
      }
      if (!supportingRefId && approvedFindings[0]) {
        setSupportingRefId(approvedFindings[0].id);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : "Could not load Hypothesis Lab data."
      );
    }
  }

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiBaseUrl, accessToken, projectId]);

  const activeHypothesis =
    hypotheses.find((h) => h.id === selectedHypothesisId) ?? hypotheses[0] ?? null;
  const activeVersion: HypothesisVersionRecord | null =
    activeHypothesis?.versions.find((v) => v.version_number === selectedVersionNumber) ??
    activeHypothesis?.versions[activeHypothesis.versions.length - 1] ??
    null;

  function toggleSelection(id: string, current: string[], setter: (next: string[]) => void) {
    setter(current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  async function handleGenerateGemini(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await generateHypothesisWithGemini(
        projectId,
        {
          question_id: questionId || null,
          title_hint: titleHint.trim() || null,
          finding_ids: selectedFindingIds,
          reaction_ids: selectedReactionIds,
          chemical_ids: selectedChemicalIds,
          additional_context: additionalContext.trim() || null,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setTitleHint("");
      setAdditionalContext("");
      setNotice(`Generated hypothesis '${res.data.title}' (v${res.data.current_version_number}).`);
      await refreshAll(res.data.id);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : "Gemini hypothesis generation failed."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleManualOrRevision(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);

    const indep: HypothesisVariableSpec[] = [{ name: manualIndepVar.trim() || "Variable", role: "independent" }];
    const dep: HypothesisVariableSpec[] = [{ name: manualDepVar.trim() || "Outcome", role: "dependent" }];
    const supportList: EvidenceCitationInput[] = supportingRefId
      ? [{ ref_id: supportingRefId, target_type: "finding", rationale: "Supporting verified project finding." }]
      : [];
    const contraList: EvidenceCitationInput[] = contradictoryRefId
      ? [{ ref_id: contradictoryRefId, target_type: "finding", rationale: "Contradictory project finding." }]
      : [];
    const assumptions = manualAssumptions
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const unverified = manualUnverified
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      if (mode === "revision" && activeHypothesis) {
        const res = await createHypothesisRevision(
          projectId,
          activeHypothesis.id,
          {
            statement: manualStatement.trim(),
            falsification_criteria: manualFalsification.trim(),
            rationale: manualRationale.trim(),
            independent_variables: indep,
            dependent_variables: dep,
            supporting_citations: supportList,
            contradictory_citations: contraList,
            assumptions,
            unverified_claims: unverified,
            proposed_validation_method: manualValidation.trim(),
            limitations: manualLimitations.trim(),
          },
          { baseUrl: apiBaseUrl, accessToken }
        );
        setNotice(
          `Created immutable-preserving revision v${res.data.current_version_number} for '${res.data.title}'.`
        );
        setMode("gemini");
        await refreshAll(res.data.id);
      } else {
        const res = await createManualHypothesis(
          projectId,
          {
            question_id: questionId || null,
            title: manualTitle.trim(),
            statement: manualStatement.trim(),
            falsification_criteria: manualFalsification.trim(),
            rationale: manualRationale.trim(),
            independent_variables: indep,
            dependent_variables: dep,
            supporting_citations: supportList,
            contradictory_citations: contraList,
            assumptions,
            unverified_claims: unverified,
            proposed_validation_method: manualValidation.trim(),
            limitations: manualLimitations.trim(),
          },
          { baseUrl: apiBaseUrl, accessToken }
        );
        setManualTitle("");
        setManualStatement("");
        setNotice(`Created manual hypothesis '${res.data.title}' (v1).`);
        setMode("gemini");
        await refreshAll(res.data.id);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to save hypothesis."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewDecision(decision: "approved" | "rejected") {
    if (!activeHypothesis || !activeVersion) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await reviewHypothesisVersion(
        projectId,
        activeHypothesis.id,
        activeVersion.id,
        { decision, review_note: reviewNote.trim() || null },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setReviewNote("");
      setNotice(
        `Version v${activeVersion.version_number} ${decision} and locked as an immutable historical record.`
      );
      await refreshAll(res.data.id);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Review decision failed."
      );
    } finally {
      setBusy(false);
    }
  }

  function startRevisionFromActive() {
    if (!activeVersion) return;
    setMode("revision");
    setManualStatement(activeVersion.statement);
    setManualFalsification(activeVersion.falsification_criteria);
    setManualRationale(activeVersion.rationale ?? "");
    setManualValidation(activeVersion.proposed_validation_method ?? "");
    setManualLimitations(activeVersion.limitations ?? "");
    setManualAssumptions(activeVersion.assumptions.join("\n"));
    setManualUnverified(activeVersion.unverified_claims.join("\n"));
  }

  return (
    <div className="space-y-6 text-xs">
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">
              Evidence-Grounded Hypothesis Lab
            </h4>
            <p className="text-slate-500">
              Synthesizes testable, falsifiable hypotheses grounded in approved findings, chemical properties, and experimental observations.
            </p>
          </div>
          {!isReadOnly && (
            <div className="inline-flex items-center gap-1 rounded-md bg-slate-100 p-1 font-medium">
              <button
                type="button"
                onClick={() => setMode("gemini")}
                className={`rounded px-2.5 py-1 ${
                  mode === "gemini" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                }`}
              >
                Gemini Generate
              </button>
              <button
                type="button"
                onClick={() => setMode("manual")}
                className={`rounded px-2.5 py-1 ${
                  mode === "manual" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                }`}
              >
                Manual Authoring
              </button>
              {activeHypothesis && (
                <button
                  type="button"
                  onClick={startRevisionFromActive}
                  className={`rounded px-2.5 py-1 ${
                    mode === "revision" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                  }`}
                >
                  Revise v{activeHypothesis.current_version_number} &rarr; v
                  {activeHypothesis.current_version_number + 1}
                </button>
              )}
            </div>
          )}
        </div>

        {!isReadOnly && mode === "gemini" && (
          <form onSubmit={handleGenerateGemini} className="space-y-3 border-t border-slate-100 pt-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Research Question</span>
                <select
                  value={questionId}
                  onChange={(e) => setQuestionId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="">Project Objective Only</option>
                  {questions.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.question_text}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Focus / Title Hint (optional)</span>
                <input
                  type="text"
                  value={titleHint}
                  onChange={(e) => setTitleHint(e.target.value)}
                  placeholder="e.g. Base steric bulk vs ester cleavage"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded border border-slate-200 bg-slate-50 p-2.5 space-y-1.5 max-h-36 overflow-y-auto">
                <div className="font-medium text-slate-700">
                  Approved Findings ({selectedFindingIds.length}/{findings.length})
                </div>
                {findings.length === 0 ? (
                  <p className="text-slate-500">Approve findings in PDF Extraction first.</p>
                ) : (
                  findings.map((f) => (
                    <label key={f.id} className="flex items-start gap-1.5 text-slate-700">
                      <input
                        type="checkbox"
                        checked={selectedFindingIds.includes(f.id)}
                        onChange={() =>
                          toggleSelection(f.id, selectedFindingIds, setSelectedFindingIds)
                        }
                      />
                      <span className="line-clamp-2">
                        [{f.category}] {f.finding_text}
                      </span>
                    </label>
                  ))
                )}
              </div>

              <div className="rounded border border-slate-200 bg-slate-50 p-2.5 space-y-1.5 max-h-36 overflow-y-auto">
                <div className="font-medium text-slate-700">
                  Reactions ({selectedReactionIds.length}/{reactions.length})
                </div>
                {reactions.length === 0 ? (
                  <p className="text-slate-500">No project reactions saved yet.</p>
                ) : (
                  reactions.map((r) => (
                    <label key={r.id} className="flex items-start gap-1.5 text-slate-700">
                      <input
                        type="checkbox"
                        checked={selectedReactionIds.includes(r.id)}
                        onChange={() =>
                          toggleSelection(r.id, selectedReactionIds, setSelectedReactionIds)
                        }
                      />
                      <span className="font-mono line-clamp-2">
                        {r.reaction_family ?? "Reaction"} ({r.yield_pct ?? "n/r"}%)
                      </span>
                    </label>
                  ))
                )}
              </div>

              <div className="rounded border border-slate-200 bg-slate-50 p-2.5 space-y-1.5 max-h-36 overflow-y-auto">
                <div className="font-medium text-slate-700">
                  Chemicals ({selectedChemicalIds.length}/{chemicals.length})
                </div>
                {chemicals.length === 0 ? (
                  <p className="text-slate-500">Normalize compounds in Chemical Intelligence.</p>
                ) : (
                  chemicals.map((c) => (
                    <label key={c.id} className="flex items-start gap-1.5 text-slate-700">
                      <input
                        type="checkbox"
                        checked={selectedChemicalIds.includes(c.id)}
                        onChange={() =>
                          toggleSelection(c.id, selectedChemicalIds, setSelectedChemicalIds)
                        }
                      />
                      <span>
                        {c.name} (LogP {c.logp?.toFixed(1) ?? "-"})
                      </span>
                    </label>
                  ))
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={additionalContext}
                onChange={(e) => setAdditionalContext(e.target.value)}
                placeholder="Optional experimental constraint reminder or scope boundary..."
                className="flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {busy ? "Generating..." : "Generate Grounded Hypothesis"}
              </button>
            </div>
          </form>
        )}

        {!isReadOnly && (mode === "manual" || mode === "revision") && (
          <form onSubmit={handleManualOrRevision} className="space-y-3 border-t border-slate-100 pt-4">
            {mode === "manual" && (
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Hypothesis Title</span>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
                />
              </label>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Hypothesis Statement (Testable)</span>
                <textarea
                  rows={2}
                  required
                  minLength={10}
                  value={manualStatement}
                  onChange={(e) => setManualStatement(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Falsification Criteria</span>
                <textarea
                  rows={2}
                  required
                  minLength={8}
                  value={manualFalsification}
                  onChange={(e) => setManualFalsification(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Scientific Rationale</span>
                <textarea
                  rows={2}
                  required
                  minLength={8}
                  value={manualRationale}
                  onChange={(e) => setManualRationale(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Proposed Validation Method</span>
                <textarea
                  rows={2}
                  required
                  minLength={8}
                  value={manualValidation}
                  onChange={(e) => setManualValidation(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
                />
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Supporting Finding ID (required citation)</span>
                <select
                  value={supportingRefId}
                  onChange={(e) => setSupportingRefId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="">None selected</option>
                  {findings.map((f) => (
                    <option key={f.id} value={f.id}>
                      [{f.category}] {f.finding_text.slice(0, 60)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Contradictory Finding (optional)</span>
                <select
                  value={contradictoryRefId}
                  onChange={(e) => setContradictoryRefId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="">None</option>
                  {findings.map((f) => (
                    <option key={f.id} value={f.id}>
                      [{f.category}] {f.finding_text.slice(0, 60)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Limitations &amp; Causal Caveats</span>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={manualLimitations}
                  onChange={(e) => setManualLimitations(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Independent Variable</span>
                <input
                  type="text"
                  value={manualIndepVar}
                  onChange={(e) => setManualIndepVar(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Dependent Variable</span>
                <input
                  type="text"
                  value={manualDepVar}
                  onChange={(e) => setManualDepVar(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Assumptions (one per line)</span>
                <input
                  type="text"
                  value={manualAssumptions}
                  onChange={(e) => setManualAssumptions(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Unverified Claims (one per line)</span>
                <input
                  type="text"
                  value={manualUnverified}
                  onChange={(e) => setManualUnverified(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                />
              </label>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-[#2563EB] px-4 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {mode === "revision" ? "Commit New Revision" : "Create Hypothesis v1"}
              </button>
            </div>
          </form>
        )}
      </section>

      {notice && <p className="text-emerald-700">{notice}</p>}
      {errorMsg && <p className="font-mono text-red-700">{errorMsg}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-4 rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
          <div className="px-4 py-3 bg-slate-50 flex items-center justify-between">
            <span className="font-semibold text-slate-900">Hypotheses</span>
            <span className="font-mono text-slate-500 tabular-nums">{hypotheses.length} total</span>
          </div>
          {hypotheses.length === 0 ? (
            <div className="p-4 text-slate-500">
              No hypotheses generated or authored yet.
            </div>
          ) : (
            hypotheses.map((h) => {
              const active = h.id === activeHypothesis?.id;
              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => {
                    setSelectedHypothesisId(h.id);
                    setSelectedVersionNumber(h.current_version_number);
                  }}
                  className={`w-full text-left p-4 space-y-1 transition-colors ${
                    active ? "bg-blue-50/70" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{h.title}</span>
                    <span className="font-mono text-slate-600 shrink-0">{h.status}</span>
                  </div>
                  <div className="font-mono text-slate-500 tabular-nums">
                    v{h.current_version_number} · {h.versions.length} version(s) · {h.evidence_type}
                  </div>
                </button>
              );
            })
          )}
        </aside>

        <section className="lg:col-span-8 rounded-lg border border-slate-200 bg-white p-5 space-y-5">
          {!activeHypothesis || !activeVersion ? (
            <p className="text-slate-500">
              Select or generate a hypothesis to inspect traceable evidence, epistemic boundaries, contradictory evidence, and version approval controls.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="space-y-1">
                  <div className="font-mono text-slate-500 tabular-nums">
                    Version History: v{activeVersion.version_number} · Status: {activeVersion.approval_status} ·{" "}
                    {activeVersion.is_immutable ? "Immutable Historical Record" : "Editable Pending Draft"}
                  </div>
                  <h4 className="text-base font-semibold text-slate-900">{activeHypothesis.title}</h4>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeHypothesis.versions.map((ver) => (
                    <button
                      key={ver.id}
                      type="button"
                      onClick={() => setSelectedVersionNumber(ver.version_number)}
                      className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 font-mono tabular-nums ${
                        ver.version_number === activeVersion.version_number
                          ? "border-[#2563EB] bg-blue-50 text-[#2563EB] font-semibold"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <GitBranch className="h-3 w-3" aria-hidden="true" />
                      v{ver.version_number} ({ver.approval_status})
                      {ver.is_immutable && <Lock className="h-3 w-3" aria-hidden="true" />}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-semibold text-slate-900">Hypothesis Statement</div>
                <p className="rounded border border-slate-200 bg-slate-50 p-3 text-slate-900 leading-relaxed">
                  {activeVersion.statement}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <div className="font-semibold text-slate-900">Scientific Rationale</div>
                  <p className="text-slate-700 leading-relaxed">{activeVersion.rationale}</p>
                </div>
                <div className="space-y-1">
                  <div className="font-semibold text-slate-900">Falsification Criteria</div>
                  <p className="text-slate-700 leading-relaxed">
                    {activeVersion.falsification_criteria}
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="font-semibold text-slate-900">Proposed Validation Method</div>
                  <p className="text-slate-700 leading-relaxed">
                    {activeVersion.proposed_validation_method}
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="font-semibold text-slate-900">Limitations &amp; Causal Guardrails</div>
                  <p className="text-slate-700 leading-relaxed">{activeVersion.limitations}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-slate-100 pt-3">
                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-900">Independent &amp; Dependent Variables</div>
                  {activeVersion.independent_variables.map((v, i) => (
                    <div key={`iv-${i}`} className="font-mono text-slate-700">
                      IV: {v.name} {v.unit ? `(${v.unit})` : ""}{" "}
                      {v.range_or_values ? `· ${v.range_or_values}` : ""}
                    </div>
                  ))}
                  {activeVersion.dependent_variables.map((v, i) => (
                    <div key={`dv-${i}`} className="font-mono text-slate-700">
                      DV: {v.name} {v.unit ? `(${v.unit})` : ""}
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-900">
                    Traceable Evidence References ({activeVersion.evidence_references.length})
                  </div>
                  {activeVersion.evidence_references.map((ref) => (
                    <div key={ref.id} className="font-mono text-slate-600">
                      [{ref.support_stance}] {ref.target_type} ·{" "}
                      {(ref.finding_id ?? ref.reaction_id ?? ref.experiment_result_id ?? "").slice(0, 8)}
                      {ref.rationale ? ` — ${ref.rationale}` : ""}
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-slate-100 pt-3">
                <div className="rounded border border-emerald-200 bg-emerald-50/40 p-3 space-y-1.5">
                  <div className="font-semibold text-emerald-950">
                    Supporting Direct Evidence ({activeVersion.supporting_evidence.length})
                  </div>
                  {activeVersion.supporting_evidence.length === 0 ? (
                    <p className="text-slate-500">None linked.</p>
                  ) : (
                    activeVersion.supporting_evidence.map((item, idx) => (
                      <div key={idx} className="text-slate-800">
                        <span className="font-mono text-emerald-800">[{item.target_type}]</span>{" "}
                        {item.summary ?? item.rationale}
                      </div>
                    ))
                  )}
                </div>

                <div className="rounded border border-amber-200 bg-amber-50/50 p-3 space-y-1.5">
                  <div className="font-semibold text-amber-950">
                    Contradictory Evidence Panel ({activeVersion.contradictory_evidence.length})
                  </div>
                  {activeVersion.contradictory_evidence.length === 0 ? (
                    <p className="text-amber-900/75">
                      No contradictory findings recorded for this version.
                    </p>
                  ) : (
                    activeVersion.contradictory_evidence.map((item, idx) => (
                      <div key={idx} className="text-amber-950">
                        <span className="font-mono">[{item.target_type}]</span>{" "}
                        {item.summary ?? item.rationale}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-100 pt-3">
                <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <div className="font-semibold text-slate-900">
                    AI Interpretation (Non-Finding)
                  </div>
                  {activeVersion.ai_interpretations.length === 0 ? (
                    <p className="text-slate-500">None recorded.</p>
                  ) : (
                    activeVersion.ai_interpretations.map((ai, i) => (
                      <p key={i} className="text-slate-700">
                        {ai.statement ?? String(ai)}
                      </p>
                    ))
                  )}
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <div className="font-semibold text-slate-900">Researcher Assumptions</div>
                  {activeVersion.assumptions.length === 0 ? (
                    <p className="text-slate-500">None listed.</p>
                  ) : (
                    <ul className="list-disc pl-4 space-y-1 text-slate-700">
                      {activeVersion.assumptions.map((a, i) => (
                        <li key={i}>{a}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <div className="font-semibold text-slate-900">Unverified Claims</div>
                  {activeVersion.unverified_claims.length === 0 ? (
                    <p className="text-slate-500">None listed.</p>
                  ) : (
                    <ul className="list-disc pl-4 space-y-1 text-slate-700">
                      {activeVersion.unverified_claims.map((u, i) => (
                        <li key={i}>{u}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="border-t border-slate-200 pt-4 space-y-3">
                {activeVersion.is_immutable ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-700">
                    <span>
                      Decision: {activeVersion.approval_status} · Locked at{" "}
                      {activeVersion.reviewed_at ?? "recorded"}
                      {activeVersion.review_note ? ` · Note: ${activeVersion.review_note}` : ""}
                    </span>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={startRevisionFromActive}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-800 hover:bg-slate-100"
                      >
                        Create New Revision (v{activeHypothesis.current_version_number + 1})
                      </button>
                    )}
                  </div>
                ) : (
                  !isReadOnly && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder="Optional review note before locking version..."
                        className="flex-1 rounded-md border border-slate-300 px-2.5 py-1.5"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleReviewDecision("approved")}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 font-medium text-emerald-800 hover:bg-emerald-100"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Approve &amp; Lock v{activeVersion.version_number}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleReviewDecision("rejected")}
                        className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-red-50 px-3 py-1.5 font-medium text-red-800 hover:bg-red-100"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        Reject &amp; Lock v{activeVersion.version_number}
                      </button>
                    </div>
                  )
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
