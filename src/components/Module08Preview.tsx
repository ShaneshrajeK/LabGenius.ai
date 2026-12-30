import { useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Check,
  FlaskConical,
  GitBranch,
  Lock,
  Sparkles,
  X,
} from "lucide-react";
import { RDKIT_CLAIMS_POLICY_ITEMS } from "../data/module08";

interface PreviewChemical {
  id: string;
  name: string;
  smiles: string;
  canonical_smiles: string;
  inchi: string;
  inchikey: string;
  molecular_formula: string;
  molecular_weight: number;
  exact_mass: number;
  logp: number;
  tpsa: number;
  hbd: number;
  hba: number;
  rotatable_bonds: number;
  heavy_atom_count: number;
  formal_charge: number;
  descriptor_source: string;
}

interface PreviewDescriptors {
  input_smiles: string;
  canonical_smiles: string;
  inchi: string | null;
  inchikey: string | null;
  molecular_formula: string | null;
  molecular_weight: number | null;
  exact_mass: number | null;
  logp: number | null;
  tpsa: number | null;
  hbd: number | null;
  hba: number | null;
  rotatable_bonds: number | null;
  heavy_atom_count: number | null;
  formal_charge: number | null;
  rdkit_version: string;
  claims_policy: Record<string, boolean>;
  limitations: string[];
}

interface PreviewReactionComponent {
  id: string;
  chemical_name: string | null;
  role: string;
  component_side: "reactant" | "agent" | "product";
  smiles: string;
  canonical_smiles: string | null;
  molecular_weight: number | null;
}

interface PreviewReaction {
  id: string;
  reaction_smiles: string;
  canonical_smiles: string;
  reaction_family: string | null;
  temperature_c: number | null;
  yield_pct: number | null;
  yield_status: string;
  components: PreviewReactionComponent[];
}

interface PreviewEvidenceContextItem {
  ref_id: string;
  target_type: "finding" | "reaction" | "experiment_result";
  label: string;
  summary: string;
  source: string;
}

interface PreviewHypothesisVersion {
  id: string;
  version_number: number;
  statement: string;
  falsification_criteria: string;
  rationale: string;
  independent_variables: Array<{
    name: string;
    role: string;
    unit?: string | null;
    range_or_values?: string | null;
  }>;
  dependent_variables: Array<{ name: string; role: string; unit?: string | null }>;
  supporting_evidence: Array<{
    ref_id: string;
    target_type: string;
    summary: string;
    rationale: string;
  }>;
  contradictory_evidence: Array<{
    ref_id: string;
    target_type: string;
    summary: string;
    rationale: string;
  }>;
  ai_interpretations: Array<{
    statement: string;
    evidence_class: string;
    promotable_to_finding: boolean;
  }>;
  assumptions: string[];
  unverified_claims: string[];
  proposed_validation_method: string;
  limitations: string;
  approval_status: "pending_review" | "approved" | "rejected";
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  is_immutable: boolean;
}

interface PreviewHypothesis {
  id: string;
  title: string;
  question: string;
  status: string;
  current_version_number: number;
  approved_version_id: string | null;
  versions: PreviewHypothesisVersion[];
}

const SAMPLE_SMILES = [
  { label: "4-Bromoanisole", smiles: "COc1ccc(Br)cc1" },
  { label: "Phenylboronic acid", smiles: "OB(O)c1ccccc1" },
  { label: "Morpholine", smiles: "C1COCCN1" },
  { label: "2,2,2-Trifluoroethanol", smiles: "OCC(F)(F)F" },
] as const;

export function Module08Preview() {
  const [subTab, setSubTab] = useState<"hypothesis" | "chemistry">("hypothesis");

  const [chemicals, setChemicals] = useState<PreviewChemical[]>([]);
  const [reactions, setReactions] = useState<PreviewReaction[]>([]);
  const [limitations, setLimitations] = useState<string[]>([]);
  const [smilesInput, setSmilesInput] = useState("COc1ccc(Br)cc1");
  const [descriptorResult, setDescriptorResult] = useState<PreviewDescriptors | null>(null);

  const [rxnSmiles, setRxnSmiles] = useState(
    "COc1ccc(Br)cc1.OB(O)c1ccccc1>C1COCCO1>COc1ccc(-c2ccccc2)cc1"
  );
  const [rxnFamily, setRxnFamily] = useState("Suzuki-Miyaura");
  const [rxnTemp, setRxnTemp] = useState("65");
  const [rxnYield, setRxnYield] = useState("91");

  const [evidenceItems, setEvidenceItems] = useState<PreviewEvidenceContextItem[]>([]);
  const [selectedRefIds, setSelectedRefIds] = useState<string[]>([
    "finding-dbu-89",
    "exp-lowtemp-dbu-65c",
  ]);
  const [hypotheses, setHypotheses] = useState<PreviewHypothesis[]>([]);
  const [activeHypId, setActiveHypId] = useState<string | null>(null);
  const [activeVersionNum, setActiveVersionNum] = useState<number>(1);

  const [authorMode, setAuthorMode] = useState<"gemini" | "manual" | "revision">("gemini");
  const [questionInput, setQuestionInput] = useState(
    "Does DBU preserve methyl esters in BrettPhos Pd G3 amination above 80 C?"
  );
  const [additionalContext, setAdditionalContext] = useState(
    "Maintain anhydrous 1,4-dioxane (<50 ppm H2O) and temperature <= 100 C."
  );

  const [manualTitle, setManualTitle] = useState("");
  const [manualStatement, setManualStatement] = useState("");
  const [manualFalsification, setManualFalsification] = useState("");
  const [manualRationale, setManualRationale] = useState("");
  const [manualValidation, setManualValidation] = useState("");
  const [manualLimitations, setManualLimitations] = useState("");
  const [suppRefId, setSuppRefId] = useState("finding-dbu-89");
  const [contraRefId, setContraRefId] = useState("exp-lowtemp-dbu-65c");

  const [reviewNote, setReviewNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function refreshAll(focusHypId?: string) {
    try {
      const [chemRes, ctxRes, hypRes] = await Promise.all([
        fetch("/api/preview/chemistry/catalog"),
        fetch("/api/preview/hypotheses/context"),
        fetch("/api/preview/hypotheses"),
      ]);
      const chemJson = (await chemRes.json()) as {
        data?: {
          chemicals: PreviewChemical[];
          reactions: PreviewReaction[];
          limitations: string[];
        };
      };
      const ctxJson = (await ctxRes.json()) as {
        data?: { evidence_items: PreviewEvidenceContextItem[] };
      };
      const hypJson = (await hypRes.json()) as { data?: PreviewHypothesis[] };

      if (chemJson.data) {
        setChemicals(chemJson.data.chemicals);
        setReactions(chemJson.data.reactions);
        setLimitations(chemJson.data.limitations);
      }
      if (ctxJson.data) {
        setEvidenceItems(ctxJson.data.evidence_items);
      }
      if (hypJson.data) {
        setHypotheses(hypJson.data);
        const nextId = focusHypId ?? activeHypId ?? hypJson.data[0]?.id ?? null;
        setActiveHypId(nextId);
        const found = hypJson.data.find((h) => h.id === nextId);
        if (found) setActiveVersionNum(found.current_version_number);
      }
    } catch {
      // Initial preview poll handled cleanly
    }
  }

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleAnalyzeSmiles(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const resp = await fetch("/api/preview/chemistry/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ smiles: smilesInput.trim() }),
      });
      const json = (await resp.json()) as {
        data?: PreviewDescriptors;
        error?: { code?: string; message?: string };
      };
      if (!resp.ok || !json.data) {
        setDescriptorResult(null);
        setErrorMsg(`${json.error?.code ?? "SMILES_ERROR"}: ${json.error?.message ?? "Failed."}`);
      } else {
        setDescriptorResult(json.data);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateReaction(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const resp = await fetch("/api/preview/chemistry/reactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reaction_smiles: rxnSmiles.trim(),
          reaction_family: rxnFamily.trim() || null,
          temperature_c: rxnTemp.trim() ? Number(rxnTemp) : null,
          yield_pct: rxnYield.trim() ? Number(rxnYield) : null,
        }),
      });
      const json = (await resp.json()) as {
        data?: PreviewReaction;
        error?: { code?: string; message?: string };
      };
      if (!resp.ok || !json.data) {
        setErrorMsg(`${json.error?.code ?? "REACTION_ERROR"}: ${json.error?.message ?? "Failed."}`);
      } else {
        setNotice(
          `Parsed reaction '${json.data.reaction_family ?? "Reaction"}' into ${json.data.components.length} reactant/agent/product components.`
        );
        await refreshAll();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateGemini(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const resp = await fetch("/api/preview/hypotheses/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: questionInput,
          additional_context: additionalContext,
          selected_ref_ids: selectedRefIds,
        }),
      });
      const json = (await resp.json()) as {
        data?: PreviewHypothesis;
        error?: { code?: string; message?: string };
      };
      if (!resp.ok || !json.data) {
        setErrorMsg(`${json.error?.code ?? "GEMINI_ERROR"}: ${json.error?.message ?? "Failed."}`);
      } else {
        setNotice(`Generated grounded hypothesis '${json.data.title}' via Gemini.`);
        await refreshAll(json.data.id);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleManualOrRevision(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const url =
        authorMode === "revision" && activeHypothesis
          ? `/api/preview/hypotheses/${encodeURIComponent(activeHypothesis.id)}/revisions`
          : "/api/preview/hypotheses";
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: manualTitle,
          question: questionInput,
          statement: manualStatement,
          falsification_criteria: manualFalsification,
          rationale: manualRationale,
          proposed_validation_method: manualValidation,
          limitations: manualLimitations,
          supporting_ref_id: suppRefId,
          contradictory_ref_id: contraRefId,
        }),
      });
      const json = (await resp.json()) as {
        data?: PreviewHypothesis;
        error?: { code?: string; message?: string };
      };
      if (!resp.ok || !json.data) {
        setErrorMsg(`${json.error?.code ?? "SAVE_ERROR"}: ${json.error?.message ?? "Failed."}`);
      } else {
        setNotice(
          authorMode === "revision"
            ? `Added revision v${json.data.current_version_number} while keeping prior historical versions intact.`
            : `Created manual hypothesis '${json.data.title}' (v1).`
        );
        setAuthorMode("gemini");
        await refreshAll(json.data.id);
      }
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
      const resp = await fetch(
        `/api/preview/hypotheses/${encodeURIComponent(activeHypothesis.id)}/versions/${encodeURIComponent(activeVersion.id)}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision, review_note: reviewNote.trim() || null }),
        }
      );
      const json = (await resp.json()) as {
        data?: PreviewHypothesis;
        error?: { code?: string; message?: string };
      };
      if (!resp.ok || !json.data) {
        setErrorMsg(`${json.error?.code ?? "REVIEW_ERROR"}: ${json.error?.message ?? "Failed."}`);
      } else {
        setReviewNote("");
        setNotice(
          `Version v${activeVersion.version_number} ${decision} and locked as immutable record.`
        );
        await refreshAll(json.data.id);
      }
    } finally {
      setBusy(false);
    }
  }

  const activeHypothesis =
    hypotheses.find((h) => h.id === activeHypId) ?? hypotheses[0] ?? null;
  const activeVersion =
    activeHypothesis?.versions.find((v) => v.version_number === activeVersionNum) ??
    activeHypothesis?.versions[activeHypothesis.versions.length - 1] ??
    null;

  return (
    <section className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-500">
            Module 08 <span aria-hidden="true">·</span> Chemical Intelligence &amp; Hypothesis Generation
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-900 [text-wrap:balance]">
            RDKit molecular normalization &amp; evidence-grounded hypothesis lab
          </h1>
          <p className="max-w-[74ch] text-sm leading-relaxed text-slate-600">
            Separates deterministic 2D chemical representation (Part A) from Gemini hypothesis
            synthesis (Part B). Every hypothesis links directly to verified findings or
            observations, surfaces contradictory evidence, isolates AI interpretations from direct
            findings, and locks approved/rejected versions permanently.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => setSubTab("hypothesis")}
            className={`rounded-md px-3 py-1.5 transition-colors ${
              subTab === "hypothesis"
                ? "bg-[#2563EB] text-white"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Part B: Hypothesis Lab
          </button>
          <button
            type="button"
            onClick={() => setSubTab("chemistry")}
            className={`rounded-md px-3 py-1.5 transition-colors ${
              subTab === "chemistry"
                ? "bg-[#2563EB] text-white"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Part A: Chemical Intelligence
          </button>
        </div>
      </div>

      {notice && <p className="text-xs text-emerald-700">{notice}</p>}
      {errorMsg && <p className="font-mono text-xs text-red-700">{errorMsg}</p>}

      {subTab === "chemistry" ? (
        <div className="space-y-6 text-xs">
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 space-y-2">
            <div className="flex items-center gap-2 font-semibold text-amber-950">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Explicit RDKit Descriptor Limitations</span>
            </div>
            <ul className="list-disc pl-5 space-y-1 text-amber-900">
              {limitations.map((lim) => (
                <li key={lim}>{lim}</li>
              ))}
            </ul>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {RDKIT_CLAIMS_POLICY_ITEMS.map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-slate-200 bg-white px-4 py-3 space-y-1"
              >
                <div className="text-slate-500">{item.label}</div>
                <div className="font-medium text-slate-900 leading-snug">{item.value}</div>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-slate-900">
                01. SMILES Parser &amp; Precomputed RDKit Reference Analyzer
              </h2>
              <p className="text-slate-500">
                Production FastAPI runs live <code className="font-mono">RDKitChemistryService</code>;
                this Node preview serves exact RDKit reference descriptors for benchmark compounds and
                rejects unlisted SMILES honestly with <code className="font-mono">503</code> instead of estimating.
              </p>
            </div>

            <form onSubmit={handleAnalyzeSmiles} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={smilesInput}
                onChange={(e) => setSmilesInput(e.target.value)}
                placeholder="Enter SMILES..."
                className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-slate-900"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                Analyze SMILES
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2 text-slate-600">
              <span className="font-medium text-slate-700">Reference Compounds:</span>
              {SAMPLE_SMILES.map((sample) => (
                <button
                  key={sample.smiles}
                  type="button"
                  onClick={() => setSmilesInput(sample.smiles)}
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 hover:bg-slate-100"
                >
                  {sample.label} (<span className="font-mono">{sample.smiles}</span>)
                </button>
              ))}
            </div>

            {descriptorResult && (
              <div className="rounded border border-slate-200 bg-slate-50 p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                  <span className="font-mono font-semibold text-slate-900">
                    Canonical: {descriptorResult.canonical_smiles}
                  </span>
                  <span className="font-mono text-slate-500">
                    Feasibility check:{" "}
                    {String(Boolean(descriptorResult.claims_policy.validates_reaction_feasibility))}{" "}
                    · Safety check:{" "}
                    {String(Boolean(descriptorResult.claims_policy.validates_synthesis_safety))}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums text-slate-700">
                  <div>Formula: {descriptorResult.molecular_formula}</div>
                  <div>MW: {descriptorResult.molecular_weight?.toFixed(3)}</div>
                  <div>Exact Mass: {descriptorResult.exact_mass?.toFixed(4)}</div>
                  <div>LogP: {descriptorResult.logp?.toFixed(2)}</div>
                  <div>TPSA: {descriptorResult.tpsa?.toFixed(2)} A2</div>
                  <div>
                    HBD / HBA: {descriptorResult.hbd} / {descriptorResult.hba}
                  </div>
                  <div>Rot. Bonds: {descriptorResult.rotatable_bonds}</div>
                  <div>Heavy Atoms: {descriptorResult.heavy_atom_count}</div>
                </div>
                <div className="font-mono text-slate-600 break-all">
                  InChIKey: {descriptorResult.inchikey} · InChI: {descriptorResult.inchi}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-6 rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
                02. Normalized Chemical Identity Catalog ({chemicals.length})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                      <th className="px-3 py-2">Compound &amp; SMILES</th>
                      <th className="px-3 py-2">Formula / MW</th>
                      <th className="px-3 py-2">LogP / TPSA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {chemicals.map((c) => (
                      <tr key={c.id} className="align-top">
                        <td className="px-3 py-2">
                          <div className="font-semibold text-slate-900">{c.name}</div>
                          <div className="font-mono text-slate-600">{c.canonical_smiles}</div>
                          <div className="font-mono text-slate-400">{c.inchikey}</div>
                        </td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {c.molecular_formula}
                          <br />
                          {c.molecular_weight.toFixed(2)}
                        </td>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          LogP {c.logp.toFixed(2)}
                          <br />
                          TPSA {c.tpsa.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-6 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
                03. Reaction Component Parser (`reactants&gt;agents&gt;products`)
              </h2>
              <form onSubmit={handleCreateReaction} className="space-y-3">
                <input
                  type="text"
                  value={rxnSmiles}
                  onChange={(e) => setRxnSmiles(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono"
                />
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={rxnFamily}
                    onChange={(e) => setRxnFamily(e.target.value)}
                    placeholder="Reaction Family"
                    className="rounded-md border border-slate-300 px-2.5 py-1.5"
                  />
                  <input
                    type="number"
                    value={rxnTemp}
                    onChange={(e) => setRxnTemp(e.target.value)}
                    placeholder="Temp C"
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                  <input
                    type="number"
                    value={rxnYield}
                    onChange={(e) => setRxnYield(e.target.value)}
                    placeholder="Yield %"
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-md bg-[#2563EB] px-4 py-1.5 font-medium text-white hover:bg-blue-700"
                  >
                    Parse &amp; Bind Reaction
                  </button>
                </div>
              </form>

              <div className="space-y-2 border-t border-slate-100 pt-3">
                {reactions.map((rxn) => (
                  <div
                    key={rxn.id}
                    className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1.5"
                  >
                    <div className="flex justify-between font-semibold text-slate-900">
                      <span>{rxn.reaction_family ?? "Reaction"}</span>
                      <span className="font-mono text-slate-600 tabular-nums">
                        {rxn.temperature_c ?? "n/r"} C · {rxn.yield_pct ?? "n/r"}% yield
                      </span>
                    </div>
                    <div className="font-mono text-slate-600 break-all">{rxn.canonical_smiles}</div>
                    <div className="space-y-0.5 font-mono text-slate-700">
                      {rxn.components.map((c) => (
                        <div key={c.id}>
                          [{c.component_side}] {c.chemical_name ?? c.smiles}{" "}
                          {c.molecular_weight ? `(MW ${c.molecular_weight.toFixed(1)})` : ""}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6 text-xs">
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  01. Hypothesis Synthesis &amp; Revision Controls
                </h2>
                <p className="text-slate-500">
                  Uses server-side Gemini <code className="font-mono">gemini-helium</code> or
                  researcher-authored evidence citations. Approved PDF findings from Module 06
                  appear automatically below.
                </p>
              </div>
              <div className="inline-flex items-center gap-1 rounded-md bg-slate-100 p-1 font-medium">
                <button
                  type="button"
                  onClick={() => setAuthorMode("gemini")}
                  className={`rounded px-2.5 py-1 ${
                    authorMode === "gemini" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                  }`}
                >
                  Gemini Generate
                </button>
                <button
                  type="button"
                  onClick={() => setAuthorMode("manual")}
                  className={`rounded px-2.5 py-1 ${
                    authorMode === "manual" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                  }`}
                >
                  Manual Authoring
                </button>
                {activeHypothesis && activeVersion && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthorMode("revision");
                      setManualStatement(activeVersion.statement);
                      setManualFalsification(activeVersion.falsification_criteria);
                      setManualRationale(activeVersion.rationale);
                      setManualValidation(activeVersion.proposed_validation_method);
                      setManualLimitations(activeVersion.limitations);
                    }}
                    className={`rounded px-2.5 py-1 ${
                      authorMode === "revision"
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600"
                    }`}
                  >
                    Revise v{activeHypothesis.current_version_number} &rarr; v
                    {activeHypothesis.current_version_number + 1}
                  </button>
                )}
              </div>
            </div>

            {authorMode === "gemini" ? (
              <form onSubmit={handleGenerateGemini} className="space-y-3 border-t border-slate-100 pt-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Research Question</span>
                    <input
                      type="text"
                      required
                      value={questionInput}
                      onChange={(e) => setQuestionInput(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Experimental Constraints</span>
                    <input
                      type="text"
                      value={additionalContext}
                      onChange={(e) => setAdditionalContext(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                    />
                  </label>
                </div>

                <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-2 max-h-40 overflow-y-auto">
                  <div className="font-medium text-slate-700">
                    Ground Hypothesis in Verified Evidence ({selectedRefIds.length} selected)
                  </div>
                  {evidenceItems.map((ev) => (
                    <label key={ev.ref_id} className="flex items-start gap-2 text-slate-700">
                      <input
                        type="checkbox"
                        checked={selectedRefIds.includes(ev.ref_id)}
                        onChange={() =>
                          setSelectedRefIds((prev) =>
                            prev.includes(ev.ref_id)
                              ? prev.filter((id) => id !== ev.ref_id)
                              : [...prev, ev.ref_id]
                          )
                        }
                      />
                      <span>
                        <strong className="text-slate-900">{ev.label}</strong> — {ev.summary}{" "}
                        <span className="font-mono text-slate-500">({ev.source})</span>
                      </span>
                    </label>
                  ))}
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {busy ? "Synthesizing..." : "Generate Grounded Hypothesis"}
                  </button>
                </div>
              </form>
            ) : (
              <form
                onSubmit={handleManualOrRevision}
                className="space-y-3 border-t border-slate-100 pt-4"
              >
                {authorMode === "manual" && (
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder="Hypothesis Title"
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                  />
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <textarea
                    rows={2}
                    required
                    minLength={10}
                    value={manualStatement}
                    onChange={(e) => setManualStatement(e.target.value)}
                    placeholder="Testable hypothesis statement..."
                    className="rounded-md border border-slate-300 px-2.5 py-1.5"
                  />
                  <textarea
                    rows={2}
                    required
                    minLength={8}
                    value={manualFalsification}
                    onChange={(e) => setManualFalsification(e.target.value)}
                    placeholder="Explicit falsification criteria..."
                    className="rounded-md border border-slate-300 px-2.5 py-1.5"
                  />
                  <textarea
                    rows={2}
                    required
                    minLength={8}
                    value={manualRationale}
                    onChange={(e) => setManualRationale(e.target.value)}
                    placeholder="Scientific rationale grounded in cited evidence..."
                    className="rounded-md border border-slate-300 px-2.5 py-1.5"
                  />
                  <textarea
                    rows={2}
                    required
                    minLength={8}
                    value={manualValidation}
                    onChange={(e) => setManualValidation(e.target.value)}
                    placeholder="Proposed experimental validation method..."
                    className="rounded-md border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <select
                    value={suppRefId}
                    onChange={(e) => setSuppRefId(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">Supporting Citation (none)</option>
                    {evidenceItems.map((ev) => (
                      <option key={ev.ref_id} value={ev.ref_id}>
                        {ev.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={contraRefId}
                    onChange={(e) => setContraRefId(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">Contradictory Evidence (none)</option>
                    {evidenceItems.map((ev) => (
                      <option key={ev.ref_id} value={ev.ref_id}>
                        {ev.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    minLength={8}
                    value={manualLimitations}
                    onChange={(e) => setManualLimitations(e.target.value)}
                    placeholder="Limitations & caveats..."
                    className="rounded-md border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-md bg-[#2563EB] px-4 py-1.5 font-medium text-white hover:bg-blue-700"
                  >
                    {authorMode === "revision" ? "Commit Revision" : "Create Hypothesis v1"}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <aside className="lg:col-span-4 rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
              <div className="px-4 py-3 bg-slate-50 font-semibold text-slate-900">
                02. Hypotheses ({hypotheses.length})
              </div>
              {hypotheses.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => {
                    setActiveHypId(h.id);
                    setActiveVersionNum(h.current_version_number);
                  }}
                  className={`w-full text-left p-4 space-y-1 transition-colors ${
                    activeHypothesis?.id === h.id ? "bg-blue-50/70" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold text-slate-900">{h.title}</span>
                    <span className="font-mono text-slate-600 shrink-0">{h.status}</span>
                  </div>
                  <div className="font-mono text-slate-500 tabular-nums">
                    v{h.current_version_number} · {h.versions.length} version(s)
                  </div>
                </button>
              ))}
            </aside>

            <section className="lg:col-span-8 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              {activeHypothesis && activeVersion ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                    <div>
                      <div className="font-mono text-slate-500 tabular-nums">
                        v{activeVersion.version_number} · {activeVersion.approval_status} ·{" "}
                        {activeVersion.is_immutable ? "Immutable Historical Lock" : "Pending Review"}
                      </div>
                      <h2 className="text-base font-semibold text-slate-900">
                        {activeHypothesis.title}
                      </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeHypothesis.versions.map((ver) => (
                        <button
                          key={ver.id}
                          type="button"
                          onClick={() => setActiveVersionNum(ver.version_number)}
                          className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 font-mono tabular-nums ${
                            ver.version_number === activeVersion.version_number
                              ? "border-[#2563EB] bg-blue-50 text-[#2563EB] font-semibold"
                              : "border-slate-200 bg-white text-slate-700"
                          }`}
                        >
                          <GitBranch className="h-3 w-3" aria-hidden="true" />
                          v{ver.version_number} ({ver.approval_status})
                          {ver.is_immutable && <Lock className="h-3 w-3" aria-hidden="true" />}
                        </button>
                      ))}
                    </div>
                  </div>

                  <p className="rounded border border-slate-200 bg-slate-50 p-3 text-slate-900 leading-relaxed">
                    {activeVersion.statement}
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <div className="font-semibold text-slate-900">Scientific Rationale</div>
                      <p className="text-slate-700 mt-1 leading-relaxed">{activeVersion.rationale}</p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-900">Falsification Criteria</div>
                      <p className="text-slate-700 mt-1 leading-relaxed">
                        {activeVersion.falsification_criteria}
                      </p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-900">Proposed Validation Method</div>
                      <p className="text-slate-700 mt-1 leading-relaxed">
                        {activeVersion.proposed_validation_method}
                      </p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-900">
                        Limitations &amp; Causal Guardrail
                      </div>
                      <p className="text-slate-700 mt-1 leading-relaxed">
                        {activeVersion.limitations}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-slate-100 pt-3">
                    <div className="rounded border border-emerald-200 bg-emerald-50/40 p-3 space-y-1.5">
                      <div className="font-semibold text-emerald-950">
                        Supporting Direct Evidence ({activeVersion.supporting_evidence.length})
                      </div>
                      {activeVersion.supporting_evidence.map((ev, i) => (
                        <div key={i} className="text-slate-800">
                          <span className="font-mono text-emerald-800">
                            [{ev.target_type} · {ev.ref_id}]
                          </span>{" "}
                          {ev.summary}
                        </div>
                      ))}
                    </div>

                    <div className="rounded border border-amber-200 bg-amber-50/50 p-3 space-y-1.5">
                      <div className="font-semibold text-amber-950">
                        Contradictory Evidence Panel ({activeVersion.contradictory_evidence.length})
                      </div>
                      {activeVersion.contradictory_evidence.length === 0 ? (
                        <p className="text-amber-900/70">None cited.</p>
                      ) : (
                        activeVersion.contradictory_evidence.map((ev, i) => (
                          <div key={i} className="text-amber-950">
                            <span className="font-mono">
                              [{ev.target_type} · {ev.ref_id}]
                            </span>{" "}
                            {ev.summary}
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
                            {ai.statement}
                          </p>
                        ))
                      )}
                    </div>
                    <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1">
                      <div className="font-semibold text-slate-900">Researcher Assumptions</div>
                      {activeVersion.assumptions.map((a, i) => (
                        <p key={i} className="text-slate-700">
                          · {a}
                        </p>
                      ))}
                    </div>
                    <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1">
                      <div className="font-semibold text-slate-900">Unverified Claims</div>
                      {activeVersion.unverified_claims.map((u, i) => (
                        <p key={i} className="text-slate-700">
                          · {u}
                        </p>
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-3">
                    {activeVersion.is_immutable ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-700">
                        <span>
                          Locked ({activeVersion.approval_status}) at {activeVersion.reviewed_at}
                          {activeVersion.review_note ? ` · ${activeVersion.review_note}` : ""}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setAuthorMode("revision");
                            setManualStatement(activeVersion.statement);
                            setManualFalsification(activeVersion.falsification_criteria);
                            setManualRationale(activeVersion.rationale);
                            setManualValidation(activeVersion.proposed_validation_method);
                            setManualLimitations(activeVersion.limitations);
                          }}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-800 hover:bg-slate-100"
                        >
                          Revise as v{activeHypothesis.current_version_number + 1}
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={reviewNote}
                          onChange={(e) => setReviewNote(e.target.value)}
                          placeholder="Optional review note before locking v1..."
                          className="flex-1 rounded-md border border-slate-300 px-2.5 py-1.5"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReviewDecision("approved")}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 font-medium text-emerald-800 hover:bg-emerald-100"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Approve &amp; Lock
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReviewDecision("rejected")}
                          className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-red-50 px-3 py-1.5 font-medium text-red-800 hover:bg-red-100"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                          Reject &amp; Lock
                        </button>
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </section>
          </div>
        </div>
      )}
    </section>
  );
}
