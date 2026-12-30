"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, FlaskConical, Plus, RefreshCw } from "lucide-react";
import {
  ApiClientError,
  analyzeChemicalSmiles,
  createProjectReaction,
  listChemicals,
  listProjectReactions,
  normalizeChemical,
  type ChemicalCatalogRecord,
  type ChemicalDescriptorsData,
  type ComponentSide,
  type ProjectReactionRecord,
  type ReactionComponentInput,
  type ReactionRole,
} from "@/lib/api-client";

interface ChemicalIntelligenceViewerProps {
  apiBaseUrl: string;
  accessToken: string;
  projectId: string;
  isReadOnly: boolean;
}

const DEFAULT_LIMITATIONS = [
  "RDKit descriptors reflect 2D molecular topology only and ignore solvent effects, conformational strain, crystal packing, and reaction kinetics.",
  "Passing SMILES parsing or descriptor computation NEVER validates reaction feasibility, chemical reactivity, thermodynamic favorability, or synthesis safety.",
  "Reaction SMILES parsing checks valence and structural tokenization only; it does not verify balanced stoichiometry, transition states, or mechanism validity.",
];

export function ChemicalIntelligenceViewer({
  apiBaseUrl,
  accessToken,
  projectId,
  isReadOnly,
}: ChemicalIntelligenceViewerProps) {
  const [smilesInput, setSmilesInput] = useState("COc1ccc(Br)cc1");
  const [chemName, setChemName] = useState("4-Bromoanisole");
  const [analyzed, setAnalyzed] = useState<ChemicalDescriptorsData | null>(null);

  const [catalog, setCatalog] = useState<ChemicalCatalogRecord[]>([]);
  const [reactions, setReactions] = useState<ProjectReactionRecord[]>([]);

  const [reactionSmiles, setReactionSmiles] = useState(
    "COc1ccc(Br)cc1.OB(O)c1ccccc1>O>COc1ccc(-c2ccccc2)cc1"
  );
  const [reactionFamily, setReactionFamily] = useState("Suzuki-Miyaura");
  const [temperatureC, setTemperatureC] = useState("45");
  const [yieldPct, setYieldPct] = useState("94");
  const [extraComponents, setExtraComponents] = useState<ReactionComponentInput[]>([]);
  const [compName, setCompName] = useState("");
  const [compSmiles, setCompSmiles] = useState("");
  const [compRole, setCompRole] = useState<ReactionRole>("catalyst");
  const [compSide, setCompSide] = useState<ComponentSide>("agent");

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function loadCatalogAndReactions() {
    try {
      const [chemRes, rxnRes] = await Promise.all([
        listChemicals({ baseUrl: apiBaseUrl, accessToken }),
        listProjectReactions(projectId, { baseUrl: apiBaseUrl, accessToken }),
      ]);
      setCatalog(chemRes.data);
      setReactions(rxnRes.data);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : "Could not load chemical catalog and reactions."
      );
    }
  }

  useEffect(() => {
    void loadCatalogAndReactions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiBaseUrl, accessToken, projectId]);

  async function handleAnalyze(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await analyzeChemicalSmiles(
        { smiles: smilesInput.trim(), name: chemName.trim() || null },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setAnalyzed(res.data);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "SMILES analysis failed."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleNormalizeAndStore() {
    if (!chemName.trim() || !smilesInput.trim()) {
      setErrorMsg("Provide both a chemical name and SMILES to store in the catalog.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await normalizeChemical(
        { name: chemName.trim(), smiles: smilesInput.trim() },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setNotice(
        res.data.reused_existing
          ? `Matched existing normalized InChIKey (${res.data.inchikey ?? "n/a"}) for '${res.data.name}'.`
          : `Normalized and stored '${res.data.name}' (${res.data.inchikey ?? res.data.canonical_smiles}).`
      );
      await loadCatalogAndReactions();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : "Chemical normalization failed."
      );
    } finally {
      setBusy(false);
    }
  }

  function handleAddExtraComponent() {
    if (!compSmiles.trim()) return;
    setExtraComponents((prev) => [
      ...prev,
      {
        smiles: compSmiles.trim(),
        name: compName.trim() || null,
        role: compRole,
        component_side: compSide,
      },
    ]);
    setCompName("");
    setCompSmiles("");
  }

  async function handleCreateReaction(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const tempNum = temperatureC.trim() ? Number(temperatureC) : null;
      const yieldNum = yieldPct.trim() ? Number(yieldPct) : null;
      const res = await createProjectReaction(
        projectId,
        {
          reaction_smiles: reactionSmiles.trim() || null,
          reaction_family: reactionFamily.trim() || null,
          temperature_c: tempNum !== null && Number.isFinite(tempNum) ? tempNum : null,
          yield_pct: yieldNum !== null && Number.isFinite(yieldNum) ? yieldNum : null,
          yield_status: yieldNum !== null && Number.isFinite(yieldNum) ? "reported" : "not_reported",
          components: extraComponents,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setExtraComponents([]);
      setNotice(
        `Stored reaction '${res.data.reaction_family ?? "Reaction"}' with ${res.data.components.length} linked component(s).`
      );
      await loadCatalogAndReactions();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Failed to save reaction."
      );
    } finally {
      setBusy(false);
    }
  }

  const limitationsList = analyzed?.limitations?.length ? analyzed.limitations : DEFAULT_LIMITATIONS;

  return (
    <div className="space-y-6 text-xs">
      <section className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 space-y-2">
        <div className="flex items-center gap-2 font-semibold text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>RDKit Scope &amp; Scientific Limitations</span>
        </div>
        <ul className="list-disc pl-5 space-y-1 text-amber-900/90 leading-relaxed">
          {limitationsList.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">
              SMILES Parser &amp; Molecular Descriptor Calculator
            </h4>
            <p className="text-slate-500">
              Canonicalizes SMILES, computes InChI/InChIKey identity, and reports RDKit 2D physicochemical descriptors.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadCatalogAndReactions()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh Catalog
          </button>
        </div>

        <form onSubmit={handleAnalyze} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <label className="sm:col-span-4 space-y-1">
            <span className="font-medium text-slate-700">Chemical Name</span>
            <input
              type="text"
              value={chemName}
              onChange={(e) => setChemName(e.target.value)}
              placeholder="e.g. 4-Bromoanisole"
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
            />
          </label>
          <label className="sm:col-span-5 space-y-1">
            <span className="font-medium text-slate-700">Input SMILES</span>
            <input
              type="text"
              required
              value={smilesInput}
              onChange={(e) => setSmilesInput(e.target.value)}
              placeholder="COc1ccc(Br)cc1"
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
            />
          </label>
          <div className="sm:col-span-3 flex items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md bg-[#2563EB] px-3 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              Analyze
            </button>
            {!isReadOnly && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleNormalizeAndStore()}
                className="rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Normalize &amp; Save
              </button>
            )}
          </div>
        </form>

        {notice && <p className="text-emerald-700">{notice}</p>}
        {errorMsg && <p className="font-mono text-red-700">{errorMsg}</p>}

        {analyzed && (
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <span className="font-mono font-semibold text-slate-900">
                Canonical: {analyzed.canonical_smiles}
              </span>
              <span className="font-mono text-slate-500">
                RDKit {analyzed.rdkit_version} · Feasibility checked:{" "}
                {String(Boolean(analyzed.claims_policy.validates_reaction_feasibility))}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums text-slate-700">
              <div>Formula: {analyzed.molecular_formula ?? "n/a"}</div>
              <div>MW: {analyzed.molecular_weight?.toFixed(2) ?? "n/a"} g/mol</div>
              <div>Exact Mass: {analyzed.exact_mass?.toFixed(4) ?? "n/a"}</div>
              <div>LogP (Crippen): {analyzed.logp?.toFixed(2) ?? "n/a"}</div>
              <div>TPSA: {analyzed.tpsa?.toFixed(2) ?? "n/a"} A2</div>
              <div>HBD / HBA: {analyzed.hbd ?? "-"} / {analyzed.hba ?? "-"}</div>
              <div>Rot. Bonds: {analyzed.rotatable_bonds ?? "-"}</div>
              <div>Heavy Atoms / Charge: {analyzed.heavy_atom_count ?? "-"} / {analyzed.formal_charge ?? 0}</div>
            </div>
            {analyzed.inchikey && (
              <div className="font-mono text-slate-600 break-all">
                InChIKey: {analyzed.inchikey}
              </div>
            )}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-6 rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="font-semibold text-slate-900">Normalized Chemical Catalog</span>
            <span className="font-mono text-slate-500 tabular-nums">{catalog.length} compound(s)</span>
          </div>
          {catalog.length === 0 ? (
            <div className="p-4 text-slate-500">
              No normalized chemicals cataloged yet. Normalize a compound above or register a reaction.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                    <th className="px-3 py-2">Compound &amp; Identity</th>
                    <th className="px-3 py-2">Formula / MW</th>
                    <th className="px-3 py-2">LogP / TPSA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {catalog.map((chem) => (
                    <tr key={chem.id} className="align-top">
                      <td className="px-3 py-2 space-y-0.5">
                        <div className="font-semibold text-slate-900">{chem.name}</div>
                        <div className="font-mono text-slate-600 break-all">
                          {chem.canonical_smiles}
                        </div>
                        {chem.inchikey && (
                          <div className="font-mono text-slate-400">{chem.inchikey}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        <div>{chem.molecular_formula ?? "n/a"}</div>
                        <div>{chem.molecular_weight?.toFixed(2) ?? "n/a"}</div>
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        <div>LogP {chem.logp?.toFixed(2) ?? "n/a"}</div>
                        <div>TPSA {chem.tpsa?.toFixed(1) ?? "n/a"}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="lg:col-span-6 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="border-b border-slate-100 pb-2">
            <h4 className="text-sm font-semibold text-slate-900">
              Reaction Component Representation
            </h4>
            <p className="text-slate-500">
              Parses reaction SMILES (`reactants&gt;agents&gt;products`) and binds reactant, agent, and product components.
            </p>
          </div>

          {!isReadOnly && (
            <form onSubmit={handleCreateReaction} className="space-y-3 border-b border-slate-100 pb-4">
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Reaction SMILES</span>
                <input
                  type="text"
                  value={reactionSmiles}
                  onChange={(e) => setReactionSmiles(e.target.value)}
                  placeholder="reactant1.reactant2>solvent.catalyst>product"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-slate-900"
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Reaction Family</span>
                  <input
                    type="text"
                    value={reactionFamily}
                    onChange={(e) => setReactionFamily(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Temp (C)</span>
                  <input
                    type="number"
                    step="any"
                    value={temperatureC}
                    onChange={(e) => setTemperatureC(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Yield (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    value={yieldPct}
                    onChange={(e) => setYieldPct(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                </label>
              </div>

              <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="font-medium text-slate-700">
                  Additional Explicit Component (optional)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <input
                    type="text"
                    value={compName}
                    onChange={(e) => setCompName(e.target.value)}
                    placeholder="Name"
                    className="rounded border border-slate-300 bg-white px-2 py-1"
                  />
                  <input
                    type="text"
                    value={compSmiles}
                    onChange={(e) => setCompSmiles(e.target.value)}
                    placeholder="SMILES"
                    className="rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                  />
                  <select
                    value={compRole}
                    onChange={(e) => setCompRole(e.target.value as ReactionRole)}
                    className="rounded border border-slate-300 bg-white px-2 py-1"
                  >
                    <option value="reactant">reactant</option>
                    <option value="reagent">reagent</option>
                    <option value="catalyst">catalyst</option>
                    <option value="ligand">ligand</option>
                    <option value="solvent">solvent</option>
                    <option value="base">base</option>
                    <option value="product">product</option>
                  </select>
                  <div className="flex gap-1">
                    <select
                      value={compSide}
                      onChange={(e) => setCompSide(e.target.value as ComponentSide)}
                      className="flex-1 rounded border border-slate-300 bg-white px-2 py-1"
                    >
                      <option value="reactant">reactant</option>
                      <option value="agent">agent</option>
                      <option value="product">product</option>
                    </select>
                    <button
                      type="button"
                      onClick={handleAddExtraComponent}
                      className="inline-flex items-center rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {extraComponents.length > 0 && (
                  <div className="font-mono text-slate-600">
                    Queued components: {extraComponents.map((c) => `${c.role}:${c.smiles}`).join(", ")}
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-[#2563EB] px-4 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  Save Project Reaction
                </button>
              </div>
            </form>
          )}

          <div className="space-y-3">
            <div className="font-semibold text-slate-900">
              Recorded Project Reactions ({reactions.length})
            </div>
            {reactions.length === 0 ? (
              <p className="text-slate-500">No structured reactions recorded for this project yet.</p>
            ) : (
              reactions.map((rxn) => (
                <div
                  key={rxn.id}
                  className="rounded border border-slate-200 bg-slate-50/60 p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {rxn.reaction_family ?? "Reaction"}
                    </span>
                    <span className="font-mono text-slate-600 tabular-nums">
                      Temp:{" "}
                      {rxn.temperature_c !== null ? `${rxn.temperature_c} C` : "Not reported"} ·
                      Yield: {rxn.yield_pct !== null ? `${rxn.yield_pct}%` : rxn.yield_status}
                    </span>
                  </div>
                  <div className="font-mono text-slate-700 break-all">
                    {rxn.canonical_smiles ?? rxn.reaction_smiles}
                  </div>
                  <div className="space-y-1 border-t border-slate-200 pt-2">
                    {rxn.components.map((c) => (
                      <div
                        key={c.id}
                        className="flex flex-wrap items-center justify-between gap-2 font-mono text-slate-600 tabular-nums"
                      >
                        <span>
                          [{c.component_side} / {c.role}] {c.chemical_name ?? c.smiles}
                        </span>
                        <span>
                          {c.molecular_weight ? `MW ${c.molecular_weight.toFixed(1)}` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
