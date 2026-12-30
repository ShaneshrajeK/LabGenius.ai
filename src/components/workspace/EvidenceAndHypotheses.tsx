// src/components/workspace/EvidenceAndHypotheses.tsx
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Beaker,
  Check,
  Database,
  Eye,
  FlaskConical,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { authFetch } from "../../lib/firebase.ts";
import {
  extractErrorMessage,
  formatDateTime,
  type ChemicalItem,
  type FindingItem,
  type HypothesisItem,
  type ReactionItem,
  type ResearchQuestionItem,
  type SavedPaperItem,
} from "../../lib/workspaceTypes.ts";
import {
  ConfirmationDialog,
  DataTable,
  DetailDrawer,
  EmptyState,
  FeedbackBanners,
  FilterBar,
  IconButton,
  Modal,
  PageHeader,
  PrimaryButton,
  SearchInput,
  SecondaryButton,
  SectionHeader,
  StatusIndicator,
  TertiaryButton,
  toneForStatus,
  type DataColumn,
} from "../ui/DesignSystem.tsx";

interface SearchHit {
  chunk_id: string;
  paper_id: string;
  paper_title: string;
  doi: string | null;
  page_num: number;
  section_title: string;
  content: string;
  semantic_score: number;
  lexical_score: number;
  retrieval_score: number;
  has_embedding: boolean;
}

export function EvidenceView({
  projectId,
  embedded = false,
}: {
  projectId: string;
  embedded?: boolean;
}) {
  const [query, setQuery] = useState("temperature catalyst yield limitations");
  const [section, setSection] = useState("All Sections");
  const [minSim, setMinSim] = useState(0.1);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [findings, setFindings] = useState<FindingItem[]>([]);
  const [papers, setPapers] = useState<SavedPaperItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "approved" | "rejected">("all");
  const [tableSearch, setTableSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [inspected, setInspected] = useState<FindingItem | null>(null);
  const [confirmReject, setConfirmReject] = useState<FindingItem | null>(null);

  async function refreshEvidence() {
    setLoading(true);
    try {
      const [fRes, pRes] = await Promise.all([
        authFetch(`/api/v1/projects/${projectId}/findings`),
        authFetch(`/api/v1/projects/${projectId}/papers`),
      ]);
      const fJson = (await fRes.json()) as { data?: FindingItem[] };
      const pJson = (await pRes.json()) as { data?: SavedPaperItem[] };
      if (!fRes.ok) throw new Error(extractErrorMessage(fJson, "Unable to load findings."));
      if (!pRes.ok) throw new Error(extractErrorMessage(pJson, "Unable to load project papers."));
      setFindings(fJson.data ?? []);
      setPapers(pJson.data ?? []);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to load evidence.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setHits([]);
    setMsg(null);
    setErr(null);
    setInspected(null);
    void refreshEvidence();
  }, [projectId]);

  const paperMap = useMemo(() => new Map(papers.map((p) => [p.paperId, p.title])), [papers]);

  async function handleIndex() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/retrieval/index`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Indexing failed."));
      setMsg(
        `Indexed ${json.data.indexed_now} new chunk(s) (${json.data.total_chunks} total stored in PostgreSQL).`
      );
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Indexing failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/retrieval/search`, {
        method: "POST",
        body: JSON.stringify({ query, section, min_similarity: minSim, top_k: 8 }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Search failed."));
      setHits(json.data.results ?? []);
      setMsg(`Returned ${(json.data.results ?? []).length} ranked passage(s).`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Semantic search failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerify(findingId: string, status: "approved" | "rejected") {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/findings/${findingId}/verify`, {
        method: "PATCH",
        body: JSON.stringify({ verification_status: status }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Verification update failed."));
      await refreshEvidence();
      if (inspected?.id === findingId) {
        setInspected({ ...inspected, verificationStatus: status });
      }
      setConfirmReject(null);
      setMsg(`Finding marked ${status}.`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Verification update failed.");
    } finally {
      setBusy(false);
    }
  }

  const filteredFindings = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return findings.filter((f) => {
      if (statusFilter !== "all" && f.verificationStatus !== statusFilter) return false;
      if (!q) return true;
      const sourceTitle = (paperMap.get(f.paperId) ?? "").toLowerCase();
      return (
        f.findingText.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q) ||
        f.sectionTitle.toLowerCase().includes(q) ||
        sourceTitle.includes(q)
      );
    });
  }, [findings, statusFilter, tableSearch, paperMap]);

  const evidenceColumns: DataColumn<FindingItem>[] = [
    {
      key: "finding",
      header: "Scientific Finding",
      sortValue: (f) => f.findingText,
      render: (f) => (
        <div className="space-y-0.5 max-w-md">
          <div className="font-medium leading-[1.45] text-[var(--lg-text-primary)]">{f.findingText}</div>
          <div className="lg-meta">
            {f.category} · {f.sectionTitle} {f.isAiInterpretation ? "· AI interpretation" : ""}
          </div>
        </div>
      ),
    },
    {
      key: "value",
      header: "Extracted Value",
      align: "right",
      render: (f) => (
        <span className="lg-num text-[var(--lg-accent-secondary)] font-semibold">{f.extractedValue ?? "—"}</span>
      ),
    },
    {
      key: "unit",
      header: "Unit",
      render: (f) => <span className="text-[var(--lg-text-muted)]">{f.unit ?? "—"}</span>,
    },
    {
      key: "source",
      header: "Source Paper",
      sortValue: (f) => paperMap.get(f.paperId) ?? f.paperId,
      render: (f) => (
        <span className="text-[var(--lg-text-secondary)] line-clamp-2 max-w-[180px]">
          {paperMap.get(f.paperId) ?? "Uploaded Document"}
        </span>
      ),
    },
    {
      key: "page",
      header: "Page",
      align: "right",
      sortValue: (f) => f.pageNum,
      render: (f) => <span className="lg-num">p.{f.pageNum}</span>,
    },
    {
      key: "status",
      header: "Verification",
      sortValue: (f) => f.verificationStatus,
      render: (f) => (
        <div className="space-y-0.5">
          <StatusIndicator label={f.verificationStatus} tone={toneForStatus(f.verificationStatus)} />
          <div className="lg-meta">
            {f.quoteVerified ? "Quote verified" : "Manual quote check"}
          </div>
        </div>
      ),
    },
    {
      key: "actions",
      header: "Review Action",
      align: "right",
      render: (f) => (
        <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <IconButton label="Inspect quote & provenance" onClick={() => setInspected(f)}>
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Approve finding"
            tone="success"
            disabled={busy || f.verificationStatus === "approved"}
            onClick={() => void handleVerify(f.id, "approved")}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Reject finding"
            tone="danger"
            disabled={busy || f.verificationStatus === "rejected"}
            onClick={() => setConfirmReject(f)}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {!embedded ? (
        <PageHeader
          title="Evidence Explorer"
          description="Verify extracted literature findings with exact page provenance and search document passages by semantic similarity."
          primaryAction={
            <PrimaryButton
              loading={busy}
              icon={<Database className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleIndex()}
            >
              Index Project Chunks
            </PrimaryButton>
          }
        />
      ) : (
        <SectionHeader
          title="Evidence Verification & Semantic Retrieval"
          description="Approve extracted findings for hypothesis grounding or index document passages."
          actions={
            <PrimaryButton
              loading={busy}
              icon={<Database className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleIndex()}
            >
              Index Project Chunks
            </PrimaryButton>
          }
        />
      )}

      <FeedbackBanners
        msg={msg}
        err={err}
        onClearMsg={() => setMsg(null)}
        onClearErr={() => setErr(null)}
      />

      {/* Extracted Evidence Table (Section 7) */}
      <section className="space-y-3">
        <SectionHeader
          title={`Extracted Evidence Findings (${filteredFindings.length})`}
          description="Approve findings to include them as grounded citations during hypothesis generation."
        />
        <FilterBar>
          <div className="flex flex-wrap items-center gap-1">
            {(["all", "pending", "approved", "rejected"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-[var(--lg-radius-sm)] px-3 py-1.5 text-xs font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)] ${
                  statusFilter === st
                    ? "bg-[var(--lg-surface-sidebar)] text-[var(--lg-text-inverse)]"
                    : "text-[var(--lg-text-muted)] hover:bg-[var(--lg-hover-surface)] hover:text-[var(--lg-text-primary)]"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          <SearchInput
            value={tableSearch}
            onChange={setTableSearch}
            placeholder="Filter findings, papers, categories..."
            ariaLabel="Filter evidence findings"
            className="w-full sm:w-64"
          />
        </FilterBar>

        <DataTable
          rows={filteredFindings}
          columns={evidenceColumns}
          rowKey={(f) => f.id}
          loading={loading}
          pageSize={8}
          emptyTitle="No extracted findings available"
          emptyDescription="Upload a digital PDF in Literature Explorer to extract verbatim grounded findings."
          onRowClick={(f) => setInspected(f)}
        />
      </section>

      {/* Semantic Retrieval Search */}
      <section className="lg-card p-5 space-y-4">
        <SectionHeader
          level="card"
          title="Semantic Passage Search"
          description="Search indexed chunks using Gemini embeddings and section-level filtering."
        />
        <form onSubmit={handleSearch} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-6 space-y-1">
            <label className="lg-label">Semantic Query</label>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. optimal catalyst loading and thermal limitations"
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="md:col-span-3 space-y-1">
            <label className="lg-label">Document Section</label>
            <select
              value={section}
              onChange={(e) => setSection(e.target.value)}
              className="lg-select w-full px-2.5 py-2"
            >
              {["All Sections", "Abstract", "Experimental", "Methods", "Results", "Discussion", "Limitations"].map(
                (s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                )
              )}
            </select>
          </div>
          <div className="md:col-span-1 space-y-1">
            <label className="lg-label">Min Score</label>
            <input
              type="number"
              step="0.05"
              min="0"
              max="1"
              value={minSim}
              onChange={(e) => setMinSim(Number(e.target.value))}
              className="lg-input w-full px-2.5 py-2 lg-num"
            />
          </div>
          <div className="md:col-span-2 flex justify-end">
            <SecondaryButton
              type="submit"
              loading={busy}
              icon={<Search className="h-3.5 w-3.5" aria-hidden="true" />}
              className="w-full"
            >
              Search Passages
            </SecondaryButton>
          </div>
        </form>

        <div className="border-t border-[var(--lg-border-subtle)] pt-4 space-y-2">
          {hits.length === 0 ? (
            <p className="lg-secondary">
              Click &ldquo;Index Project Chunks&rdquo; above, then run a semantic query to retrieve grounded passages.
            </p>
          ) : (
            <div className="divide-y divide-[var(--lg-border-subtle)] rounded-[var(--lg-radius-sm)] border border-[var(--lg-border-subtle)]">
              {hits.map((h) => (
                <div key={h.chunk_id} className="p-4 space-y-2">
                  <div className="flex flex-wrap justify-between gap-2 items-baseline">
                    <span className="text-[13.5px] font-semibold text-[var(--lg-text-primary)]">
                      {h.paper_title} · p.{h.page_num} · {h.section_title}
                    </span>
                    <span className="lg-code-id text-[11px] text-[var(--lg-accent-secondary)] font-semibold">
                      score={h.retrieval_score} (sem={h.semantic_score}, lex={h.lexical_score})
                    </span>
                  </div>
                  <p className="lg-prose">{h.content}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Evidence Detail Drawer */}
      <DetailDrawer
        open={Boolean(inspected)}
        onClose={() => setInspected(null)}
        title={inspected?.findingText ?? "Finding Details"}
        subtitle={
          inspected
            ? `${paperMap.get(inspected.paperId) ?? "Document"} · p.${inspected.pageNum} · ${inspected.sectionTitle}`
            : undefined
        }
        footer={
          inspected && (
            <>
              <TertiaryButton onClick={() => setInspected(null)}>Close</TertiaryButton>
              <SecondaryButton
                onClick={() => setConfirmReject(inspected)}
                disabled={busy || inspected.verificationStatus === "rejected"}
              >
                Reject
              </SecondaryButton>
              <PrimaryButton
                onClick={() => void handleVerify(inspected.id, "approved")}
                loading={busy}
                disabled={inspected.verificationStatus === "approved"}
              >
                Approve Evidence
              </PrimaryButton>
            </>
          )
        }
      >
        {inspected && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--lg-border-subtle)] pb-3">
              <StatusIndicator
                label={inspected.verificationStatus}
                tone={toneForStatus(inspected.verificationStatus)}
              />
              <span className="lg-meta lg-num">
                Category: {inspected.category} · Confidence:{" "}
                {inspected.confidence !== null ? `${Math.round(inspected.confidence * 100)}%` : "—"}
              </span>
            </div>

            <div className="space-y-1">
              <div className="lg-label">Extracted Measurement</div>
              <div className="lg-num text-base font-semibold text-[var(--lg-text-primary)]">
                {inspected.extractedValue ?? "Qualitative observation"}{" "}
                {inspected.unit ? <span className="font-normal text-[var(--lg-text-muted)]">{inspected.unit}</span> : null}
              </div>
              {inspected.uncertaintyNote && (
                <p className="lg-secondary">Uncertainty note: {inspected.uncertaintyNote}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="lg-label">
                Verbatim Source Quote ({inspected.quoteVerified ? "Verified against PDF text" : "Requires manual check"})
              </div>
              <blockquote className="lg-panel-subtle p-3.5 italic lg-prose">
                &ldquo;{inspected.evidenceText}&rdquo;
              </blockquote>
            </div>

            <div className="lg-meta">
              Evidence classification: <span className="lg-code-id">{inspected.evidenceType}</span>
            </div>
          </div>
        )}
      </DetailDrawer>

      <ConfirmationDialog
        open={Boolean(confirmReject)}
        onClose={() => setConfirmReject(null)}
        onConfirm={() => {
          if (confirmReject) void handleVerify(confirmReject.id, "rejected");
        }}
        title="Reject Extracted Finding?"
        message="Rejected findings remain in the provenance log for auditability but are excluded when generating new hypotheses."
        confirmLabel="Reject Finding"
        destructive
        loading={busy}
      />
    </div>
  );
}

export function ChemistryView({
  projectId,
  embedded = false,
}: {
  projectId: string;
  embedded?: boolean;
}) {
  const [chemicals, setChemicals] = useState<ChemicalItem[]>([]);
  const [reactions, setReactions] = useState<ReactionItem[]>([]);
  const [chemName, setChemName] = useState("Aspirin");
  const [smiles, setSmiles] = useState("CC(=O)Oc1ccccc1C(=O)O");
  const [role, setRole] = useState("reactant");
  const [rxnOpen, setRxnOpen] = useState(false);
  const [rxnName, setRxnName] = useState("");
  const [rxnFamily, setRxnFamily] = useState("cross-coupling");
  const [rxnNotes, setRxnNotes] = useState("");
  const [selectedChemIds, setSelectedChemIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function refreshChem() {
    setLoading(true);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/chemistry`);
      const json = (await res.json()) as {
        data?: { chemicals: ChemicalItem[]; reactions: ReactionItem[] };
      };
      if (!res.ok) throw new Error(extractErrorMessage(json, "Unable to load chemistry records."));
      setChemicals(json.data?.chemicals ?? []);
      setReactions(json.data?.reactions ?? []);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to load chemical intelligence.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setMsg(null);
    setErr(null);
    void refreshChem();
  }, [projectId]);

  async function handleAnalyze(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/chemistry/analyze`, {
        method: "POST",
        body: JSON.stringify({ name: chemName, smiles, role }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "SMILES analysis failed."));
      await refreshChem();
      setMsg(json.data.limitations_notice);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "SMILES analysis failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateReaction(e: FormEvent) {
    e.preventDefault();
    if (!rxnName.trim()) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const components = selectedChemIds.map((id) => {
        const c = chemicals.find((ch) => ch.id === id);
        return { chemical_id: id, role: c?.role ?? "reactant" };
      });
      const res = await authFetch(`/api/v1/projects/${projectId}/chemistry/reactions`, {
        method: "POST",
        body: JSON.stringify({
          name: rxnName,
          reaction_family: rxnFamily,
          notes: rxnNotes,
          components,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Reaction creation failed."));
      setRxnName("");
      setRxnNotes("");
      setSelectedChemIds([]);
      setRxnOpen(false);
      await refreshChem();
      setMsg("Reaction system saved to project.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Reaction creation failed.");
    } finally {
      setBusy(false);
    }
  }

  const chemCols: DataColumn<ChemicalItem>[] = [
    {
      key: "name",
      header: "Compound",
      sortValue: (c) => c.name,
      render: (c) => (
        <div className="min-w-[180px] max-w-[260px]">
          <div className="font-semibold text-[var(--lg-text-primary)] break-words">{c.name}</div>
          <div className="lg-code-id text-[11px] text-[var(--lg-text-muted)] break-all" title={c.smiles}>{c.smiles}</div>
        </div>
      ),
    },
    {
      key: "role",
      header: "Role",
      sortValue: (c) => c.role,
      render: (c) => <span className="capitalize text-[var(--lg-text-secondary)]">{c.role}</span>,
    },
    {
      key: "formula",
      header: "Formula",
      render: (c) => <span className="lg-code-id text-[var(--lg-text-primary)]">{c.molecularFormula}</span>,
    },
    {
      key: "mw",
      header: "MW (g/mol)",
      align: "right",
      sortValue: (c) => c.molecularWeight,
      render: (c) => c.molecularWeight.toFixed(2),
    },
    {
      key: "logp",
      header: "LogP (est.)",
      align: "right",
      sortValue: (c) => c.logp,
      render: (c) => c.logp.toFixed(2),
    },
    {
      key: "tpsa",
      header: "TPSA (Å²)",
      align: "right",
      sortValue: (c) => c.tpsa,
      render: (c) => c.tpsa.toFixed(1),
    },
    {
      key: "hb",
      header: "HBD / HBA",
      align: "right",
      render: (c) => `${c.hbd} / ${c.hba}`,
    },
    {
      key: "rot",
      header: "Rot. Bonds",
      align: "right",
      render: (c) => c.rotatableBonds,
    },
  ];

  const rxnCols: DataColumn<ReactionItem>[] = [
    {
      key: "name",
      header: "Reaction Name",
      sortValue: (r) => r.name,
      render: (r) => <span className="font-semibold text-[var(--lg-text-primary)]">{r.name}</span>,
    },
    {
      key: "family",
      header: "Family",
      render: (r) => <span className="text-[var(--lg-text-secondary)]">{r.reactionFamily}</span>,
    },
    {
      key: "notes",
      header: "Notes",
      render: (r) => <span className="text-[var(--lg-text-secondary)]">{r.notes || "—"}</span>,
    },
    {
      key: "created",
      header: "Recorded Date",
      align: "right",
      render: (r) => <span className="lg-meta lg-num">{formatDateTime(r.createdAt)}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      {!embedded ? (
        <PageHeader
          title="Chemical Intelligence"
          description="Compute structural descriptors from SMILES strings and assemble multi-component chemical reactions."
          secondaryActions={
            <SecondaryButton
              icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
              disabled={chemicals.length === 0}
              onClick={() => setRxnOpen(true)}
            >
              Compose Reaction
            </SecondaryButton>
          }
        />
      ) : (
        <SectionHeader
          title="Chemical Intelligence & Reactions"
          actions={
            <SecondaryButton
              icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
              disabled={chemicals.length === 0}
              onClick={() => setRxnOpen(true)}
            >
              Compose Reaction
            </SecondaryButton>
          }
        />
      )}

      <FeedbackBanners
        msg={msg}
        err={err}
        onClearMsg={() => setMsg(null)}
        onClearErr={() => setErr(null)}
      />

      {/* SMILES Descriptor Form */}
      <form
        onSubmit={handleAnalyze}
        className="lg-card p-5 space-y-4"
      >
        <SectionHeader
          level="card"
          title="SMILES Descriptor Estimator"
          description="Descriptors (MW, LogP, TPSA, HBD/HBA) are estimated from SMILES notation and do not validate reaction feasibility or safety."
        />
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-3 space-y-1">
            <label className="lg-label">
              Compound Name <span className="text-[var(--lg-error-text)]">*</span>
            </label>
            <input
              required
              value={chemName}
              onChange={(e) => setChemName(e.target.value)}
              placeholder="e.g. Aspirin"
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="sm:col-span-2 space-y-1">
            <label className="lg-label">Reaction Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="lg-select w-full px-2.5 py-2"
            >
              <option value="reactant">Reactant</option>
              <option value="product">Product</option>
              <option value="catalyst">Catalyst</option>
              <option value="solvent">Solvent</option>
            </select>
          </div>
          <div className="sm:col-span-5 space-y-1">
            <label className="lg-label">
              SMILES String <span className="text-[var(--lg-error-text)]">*</span>
            </label>
            <input
              required
              value={smiles}
              onChange={(e) => setSmiles(e.target.value)}
              placeholder="CC(=O)Oc1ccccc1C(=O)O"
              className="lg-input w-full px-3 py-2 font-mono"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <PrimaryButton
              type="submit"
              loading={busy}
              icon={<Beaker className="h-4 w-4" aria-hidden="true" />}
              className="w-full"
            >
              Analyze SMILES
            </PrimaryButton>
          </div>
        </div>
      </form>

      <section className="space-y-3">
        <SectionHeader title={`Analyzed Compounds (${chemicals.length})`} />
        <DataTable
          rows={chemicals}
          columns={chemCols}
          rowKey={(c) => c.id}
          loading={loading}
          pageSize={8}
          emptyTitle="No compounds analyzed yet"
          emptyDescription="Enter a compound name and SMILES string above to compute molecular descriptors."
        />
      </section>

      <section className="space-y-3">
        <SectionHeader
          title={`Saved Reaction Systems (${reactions.length})`}
          actions={
            <SecondaryButton
              icon={<FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />}
              disabled={chemicals.length === 0}
              onClick={() => setRxnOpen(true)}
            >
              New Reaction
            </SecondaryButton>
          }
        />
        <DataTable
          rows={reactions}
          columns={rxnCols}
          rowKey={(r) => r.id}
          loading={loading}
          pageSize={6}
          emptyTitle="No reaction systems composed yet"
          emptyDescription="Analyze at least one compound, then compose a reaction system."
        />
      </section>

      <Modal
        open={rxnOpen}
        onClose={() => setRxnOpen(false)}
        title="Compose Chemical Reaction"
        description="Link analyzed compounds from this project into a named reaction system."
      >
        <form onSubmit={handleCreateReaction} className="space-y-3.5">
          <div className="space-y-1">
            <label className="lg-label">
              Reaction Name <span className="text-[var(--lg-error-text)]">*</span>
            </label>
            <input
              required
              value={rxnName}
              onChange={(e) => setRxnName(e.target.value)}
              placeholder="e.g. Pd-Catalyzed Cross-Coupling Run"
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">Reaction Family</label>
            <input
              value={rxnFamily}
              onChange={(e) => setRxnFamily(e.target.value)}
              className="lg-input w-full px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="lg-label">Select Project Components</label>
            <div className="max-h-36 overflow-y-auto rounded-[var(--lg-radius-sm)] border border-[var(--lg-border-subtle)] divide-y divide-[var(--lg-border-subtle)]">
              {chemicals.map((c) => {
                const checked = selectedChemIds.includes(c.id);
                return (
                  <label key={c.id} className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-[var(--lg-row-hover)] text-[13px]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedChemIds((prev) =>
                          e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)
                        )
                      }
                      className="lg-checkbox"
                    />
                    <span className="font-medium text-[var(--lg-text-primary)]">{c.name}</span>
                    <span className="lg-code-id text-[11px] text-[var(--lg-text-muted)]">
                      [{c.role}] {c.molecularFormula}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="space-y-1">
            <label className="lg-label">Notes (Optional)</label>
            <textarea
              rows={2}
              value={rxnNotes}
              onChange={(e) => setRxnNotes(e.target.value)}
              className="lg-textarea w-full px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <TertiaryButton onClick={() => setRxnOpen(false)}>Cancel</TertiaryButton>
            <PrimaryButton type="submit" loading={busy}>
              Save Reaction
            </PrimaryButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function HypothesisView({
  projectId,
  questions,
  embedded = false,
}: {
  projectId: string;
  questions: ResearchQuestionItem[];
  embedded?: boolean;
}) {
  const [hypotheses, setHypotheses] = useState<HypothesisItem[]>([]);
  const [selectedQuestion, setSelectedQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [inspected, setInspected] = useState<HypothesisItem | null>(null);
  const [pendingDecision, setPendingDecision] = useState<{
    hId: string;
    vId: string;
    title: string;
    decision: "approved" | "rejected";
  } | null>(null);

  async function refreshHypotheses() {
    setLoading(true);
    try {
      const res = await authFetch(`/api/v1/projects/${projectId}/hypotheses`);
      const json = (await res.json()) as { data?: HypothesisItem[] };
      if (!res.ok) throw new Error(extractErrorMessage(json, "Unable to load hypotheses."));
      setHypotheses(json.data ?? []);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Failed to load hypotheses.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setSelectedQuestion("");
    setMsg(null);
    setErr(null);
    setInspected(null);
    void refreshHypotheses();
  }, [projectId]);

  async function handleGenerateHypothesis() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const qObj = questions.find((q) => q.id === selectedQuestion);
      const res = await authFetch(`/api/v1/projects/${projectId}/hypotheses/generate`, {
        method: "POST",
        body: JSON.stringify({
          question_id: qObj?.id ?? null,
          question_text: qObj?.questionText ?? "",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Generation failed."));
      await refreshHypotheses();
      setMsg("Grounded hypothesis generated and saved as an editable draft.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Hypothesis generation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function executeReview() {
    if (!pendingDecision) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await authFetch(
        `/api/v1/projects/${projectId}/hypotheses/${pendingDecision.hId}/versions/${pendingDecision.vId}/review`,
        {
          method: "POST",
          body: JSON.stringify({ decision: pendingDecision.decision }),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(extractErrorMessage(json, "Hypothesis review failed."));
      await refreshHypotheses();
      setMsg(`Hypothesis version permanently locked as ${pendingDecision.decision}.`);
      setPendingDecision(null);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Hypothesis review failed.");
    } finally {
      setBusy(false);
    }
  }

  const hypCols: DataColumn<HypothesisItem>[] = [
    {
      key: "title",
      header: "Hypothesis Title & Statement",
      sortValue: (h) => h.title,
      render: (h) => {
        const v = h.versions[0];
        return (
          <div className="space-y-1 max-w-lg">
            <div className="font-semibold leading-[1.4] text-[var(--lg-text-primary)]">{h.title}</div>
            {v && <div className="lg-secondary line-clamp-2">{v.statement}</div>}
          </div>
        );
      },
    },
    {
      key: "version",
      header: "Version",
      align: "right",
      render: (h) => {
        const v = h.versions[0];
        return <span className="lg-code-id">v{v?.versionNumber ?? h.currentVersion}</span>;
      },
    },
    {
      key: "confidence",
      header: "Confidence",
      align: "right",
      sortValue: (h) => h.versions[0]?.confidenceScore ?? 0,
      render: (h) => {
        const c = h.versions[0]?.confidenceScore;
        return c !== null && c !== undefined ? `${Math.round(c * 100)}%` : "—";
      },
    },
    {
      key: "status",
      header: "Approval Status",
      sortValue: (h) => h.status,
      render: (h) => {
        const v = h.versions[0];
        return (
          <div className="space-y-0.5">
            <StatusIndicator label={h.status} tone={toneForStatus(h.status)} />
            {v?.isImmutable && <div className="lg-meta">Immutable record</div>}
          </div>
        );
      },
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      render: (h) => {
        const v = h.versions[0];
        return (
          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <IconButton label="Inspect hypothesis details" onClick={() => setInspected(h)}>
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            {v && !v.isImmutable && (
              <>
                <IconButton
                  label="Approve hypothesis version"
                  tone="success"
                  disabled={busy}
                  onClick={() =>
                    setPendingDecision({
                      hId: h.id,
                      vId: v.id,
                      title: h.title,
                      decision: "approved",
                    })
                  }
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
                <IconButton
                  label="Reject hypothesis version"
                  tone="danger"
                  disabled={busy}
                  onClick={() =>
                    setPendingDecision({
                      hId: h.id,
                      vId: v.id,
                      title: h.title,
                      decision: "rejected",
                    })
                  }
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              </>
            )}
          </div>
        );
      },
    },
  ];

  const activeVer = inspected?.versions[0];

  return (
    <div className="space-y-6">
      {!embedded ? (
        <PageHeader
          title="Hypothesis Lab"
          description="Generate falsifiable scientific hypotheses grounded in approved literature findings, chemical descriptors, and project constraints."
          primaryAction={
            <PrimaryButton
              loading={busy}
              icon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleGenerateHypothesis()}
            >
              Generate Hypothesis
            </PrimaryButton>
          }
        />
      ) : (
        <SectionHeader
          title="Hypothesis Lab"
          description="Generate and permanently review falsifiable hypotheses for this project."
          actions={
            <PrimaryButton
              loading={busy}
              icon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleGenerateHypothesis()}
            >
              Generate Hypothesis
            </PrimaryButton>
          }
        />
      )}

      <FeedbackBanners
        msg={msg}
        err={err}
        onClearMsg={() => setMsg(null)}
        onClearErr={() => setErr(null)}
      />

      {/* Hypothesis Generation Scope Bar */}
      <div className="lg-card p-4 space-y-2">
        <label className="lg-label">
          Target Research Question or Project Objective
        </label>
        <div className="flex flex-wrap gap-2 items-center">
          <select
            aria-label="Target research question"
            value={selectedQuestion}
            onChange={(e) => setSelectedQuestion(e.target.value)}
            className="lg-select flex-1 min-w-[240px] px-3 py-2"
          >
            <option value="">Use primary project research objective</option>
            {questions.map((q) => (
              <option key={q.id} value={q.id}>
                {q.questionText}
              </option>
            ))}
          </select>
          <span className="lg-helper">
            Uses approved evidence findings and project compounds.
          </span>
        </div>
      </div>

      <DataTable
        rows={hypotheses}
        columns={hypCols}
        rowKey={(h) => h.id}
        loading={loading}
        pageSize={8}
        emptyTitle="No hypotheses generated yet"
        emptyDescription="Click 'Generate Hypothesis' above to formulate a testable hypothesis grounded in your approved findings."
        emptyAction={
          <PrimaryButton loading={busy} onClick={() => void handleGenerateHypothesis()}>
            Generate First Hypothesis
          </PrimaryButton>
        }
        onRowClick={(h) => setInspected(h)}
      />

      <DetailDrawer
        open={Boolean(inspected && activeVer)}
        onClose={() => setInspected(null)}
        title={inspected?.title ?? "Hypothesis Details"}
        subtitle={activeVer ? `Version ${activeVer.versionNumber} · ${activeVer.approvalStatus}` : undefined}
        footer={
          inspected && activeVer && (
            <>
              <TertiaryButton onClick={() => setInspected(null)}>Close</TertiaryButton>
              {!activeVer.isImmutable && (
                <>
                  <SecondaryButton
                    onClick={() =>
                      setPendingDecision({
                        hId: inspected.id,
                        vId: activeVer.id,
                        title: inspected.title,
                        decision: "rejected",
                      })
                    }
                  >
                    Reject
                  </SecondaryButton>
                  <PrimaryButton
                    onClick={() =>
                      setPendingDecision({
                        hId: inspected.id,
                        vId: activeVer.id,
                        title: inspected.title,
                        decision: "approved",
                      })
                    }
                  >
                    Approve &amp; Lock
                  </PrimaryButton>
                </>
              )}
            </>
          )
        }
      >
        {inspected && activeVer && (
          <div className="space-y-4">
            <div className="space-y-1">
              <div className="lg-label">Falsifiable Statement</div>
              <p className="lg-prose">{activeVer.statement}</p>
            </div>
            <div className="space-y-1">
              <div className="lg-label">Scientific Rationale</div>
              <p className="lg-prose text-[var(--lg-text-muted)]">{activeVer.scientificRationale}</p>
            </div>
            {activeVer.testPlan && (
              <div className="space-y-1">
                <div className="lg-label">Experimental Test Plan</div>
                <p className="lg-prose">{activeVer.testPlan}</p>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="lg-panel-subtle p-3 space-y-1">
                <div className="lg-label">Independent Variables</div>
                <div className="lg-code-id text-[11px] text-[var(--lg-text-muted)]">
                  {activeVer.independentVariables.join(", ") || "—"}
                </div>
              </div>
              <div className="lg-panel-subtle p-3 space-y-1">
                <div className="lg-label">Dependent Variables</div>
                <div className="lg-code-id text-[11px] text-[var(--lg-text-muted)]">
                  {activeVer.dependentVariables.join(", ") || "—"}
                </div>
              </div>
            </div>
            {activeVer.assumptions.length > 0 && (
              <div className="space-y-1">
                <div className="lg-label">Assumptions</div>
                <ul className="list-disc pl-5 lg-prose space-y-1">
                  {activeVer.assumptions.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </div>
            )}
            {activeVer.limitations.length > 0 && (
              <div className="space-y-1">
                <div className="lg-label">Limitations</div>
                <ul className="list-disc pl-5 lg-prose space-y-1">
                  {activeVer.limitations.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </DetailDrawer>

      <ConfirmationDialog
        open={Boolean(pendingDecision)}
        onClose={() => setPendingDecision(null)}
        onConfirm={() => void executeReview()}
        title={
          pendingDecision?.decision === "approved"
            ? "Approve & Lock Hypothesis Version?"
            : "Reject & Lock Hypothesis Version?"
        }
        message={`Reviewing "${pendingDecision?.title ?? ""}" permanently marks this version immutable (${pendingDecision?.decision}). Reviewed versions cannot be altered afterward.`}
        confirmLabel={pendingDecision?.decision === "approved" ? "Approve & Lock" : "Reject & Lock"}
        destructive={pendingDecision?.decision === "rejected"}
        loading={busy}
      />
    </div>
  );
}
