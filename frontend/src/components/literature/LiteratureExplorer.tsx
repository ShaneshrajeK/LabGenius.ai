"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BookmarkPlus, ExternalLink, Search, Trash2 } from "lucide-react";
import {
  ApiClientError,
  listProjectPapers,
  removePaperFromProject,
  savePaperToProject,
  searchLiterature,
  type DiscoveredPaperItem,
  type LiteratureProviderName,
  type LiteratureSearchResponseData,
  type ProjectPaperRecord,
} from "@/lib/api-client";

interface LiteratureExplorerProps {
  apiBaseUrl: string;
  accessToken: string;
  projectId: string;
  isReadOnly?: boolean;
}

export function LiteratureExplorer({
  apiBaseUrl,
  accessToken,
  projectId,
  isReadOnly = false,
}: LiteratureExplorerProps) {
  const [topic, setTopic] = useState("");
  const [compound, setCompound] = useState("");
  const [reactionFamily, setReactionFamily] = useState("");
  const [catalyst, setCatalyst] = useState("");
  const [solvent, setSolvent] = useState("");
  const [titleQuery, setTitleQuery] = useState("");
  const [doiQuery, setDoiQuery] = useState("");
  const [authorQuery, setAuthorQuery] = useState("");
  const [yearFrom, setYearFrom] = useState("");
  const [yearTo, setYearTo] = useState("");
  const [openAccessOnly, setOpenAccessOnly] = useState(false);
  const [useOpenAlex, setUseOpenAlex] = useState(true);
  const [useCrossref, setUseCrossref] = useState(true);
  const [perPage, setPerPage] = useState(10);

  const [results, setResults] = useState<LiteratureSearchResponseData | null>(null);
  const [collection, setCollection] = useState<ProjectPaperRecord[]>([]);
  const [relevanceNotes, setRelevanceNotes] = useState<Record<string, string>>({});
  const [expandedAbstracts, setExpandedAbstracts] = useState<Record<string, boolean>>({});

  const [busySearch, setBusySearch] = useState(false);
  const [busyCollection, setBusyCollection] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadCollection() {
      try {
        const res = await listProjectPapers(projectId, {
          baseUrl: apiBaseUrl,
          accessToken,
        });
        if (active) setCollection(res.data);
      } catch {
        // Handled cleanly if session expires
      }
    }
    loadCollection();
    return () => {
      active = false;
    };
  }, [projectId, apiBaseUrl, accessToken]);

  async function runSearch(targetPage: number) {
    const providers: LiteratureProviderName[] = [];
    if (useOpenAlex) providers.push("openalex");
    if (useCrossref) providers.push("crossref");

    if (providers.length === 0) {
      setErrorMsg("Select at least one literature provider (OpenAlex or Crossref).");
      return;
    }

    setBusySearch(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const resp = await searchLiterature(
        {
          topic: topic.trim() || undefined,
          compound: compound.trim() || undefined,
          reaction_family: reactionFamily.trim() || undefined,
          catalyst: catalyst.trim() || undefined,
          solvent: solvent.trim() || undefined,
          title: titleQuery.trim() || undefined,
          doi: doiQuery.trim() || undefined,
          author: authorQuery.trim() || undefined,
          year_from: yearFrom.trim() ? Number(yearFrom) : undefined,
          year_to: yearTo.trim() ? Number(yearTo) : undefined,
          open_access_only: openAccessOnly,
          providers,
          page: targetPage,
          per_page: perPage,
          project_id: projectId,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setResults(resp.data);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : "Literature search failed."
      );
    } finally {
      setBusySearch(false);
    }
  }

  async function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    await runSearch(1);
  }

  async function handleSavePaper(item: DiscoveredPaperItem) {
    if (isReadOnly) return;
    setBusyCollection(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const saved = await savePaperToProject(
        projectId,
        {
          title: item.title,
          authors: item.authors,
          abstract: item.abstract,
          venue: item.venue,
          doi: item.doi,
          publication_date: item.publication_date,
          publication_year: item.publication_year,
          source_provider: item.source_provider,
          external_ids: item.external_ids,
          is_open_access: item.is_open_access,
          oa_status: item.oa_status,
          oa_url: item.oa_url,
          source_url: item.source_url,
          license_note: item.license_note,
          license_url: item.license_url,
          relevance_note: relevanceNotes[item.dedup_key]?.trim() || null,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );

      const col = await listProjectPapers(projectId, { baseUrl: apiBaseUrl, accessToken });
      setCollection(col.data);
      setResults((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((entry) =>
                entry.dedup_key === item.dedup_key
                  ? { ...entry, saved_paper_id: saved.data.paper_id, already_in_project: true }
                  : entry
              ),
            }
          : prev
      );
      setNotice(
        saved.data.already_in_project
          ? "Paper already linked in project collection; metadata preserved."
          : `Added '${saved.data.title}' to project paper collection.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Could not save paper."
      );
    } finally {
      setBusyCollection(false);
    }
  }

  async function handleRemovePaper(paperId: string) {
    if (isReadOnly) return;
    setBusyCollection(true);
    setErrorMsg(null);
    try {
      await removePaperFromProject(projectId, paperId, { baseUrl: apiBaseUrl, accessToken });
      const col = await listProjectPapers(projectId, { baseUrl: apiBaseUrl, accessToken });
      setCollection(col.data);
      setResults((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((entry) =>
                entry.saved_paper_id === paperId
                  ? { ...entry, already_in_project: false }
                  : entry
              ),
            }
          : prev
      );
      setNotice("Removed paper from project collection.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Could not remove paper."
      );
    } finally {
      setBusyCollection(false);
    }
  }

  const savedDois = new Set(collection.map((p) => p.doi).filter(Boolean));

  return (
    <div className="space-y-8">
      <form
        onSubmit={handleSearchSubmit}
        className="rounded-lg border border-slate-200 bg-white p-5 space-y-4 text-xs"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h4 className="text-sm font-semibold text-slate-900">
            Scientific Literature Search (OpenAlex + Crossref)
          </h4>
          <span className="text-slate-500">
            Multi-facet query with DOI normalization, deduplication, and licensing attribution
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Research Topic</span>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. asymmetric hydrogenation"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Chemical Compound</span>
            <input
              type="text"
              value={compound}
              onChange={(e) => setCompound(e.target.value)}
              placeholder="e.g. aryl bromide"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Reaction Family</span>
            <input
              type="text"
              value={reactionFamily}
              onChange={(e) => setReactionFamily(e.target.value)}
              placeholder="e.g. Suzuki-Miyaura coupling"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Catalyst</span>
            <input
              type="text"
              value={catalyst}
              onChange={(e) => setCatalyst(e.target.value)}
              placeholder="e.g. Pd(OAc)2"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Solvent</span>
            <input
              type="text"
              value={solvent}
              onChange={(e) => setSolvent(e.target.value)}
              placeholder="e.g. THF"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Publication Title</span>
            <input
              type="text"
              value={titleQuery}
              onChange={(e) => setTitleQuery(e.target.value)}
              placeholder="Exact or partial title"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">DOI</span>
            <input
              type="text"
              value={doiQuery}
              onChange={(e) => setDoiQuery(e.target.value)}
              placeholder="10.1021/... or https://doi.org/..."
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-700">Author</span>
            <input
              type="text"
              value={authorQuery}
              onChange={(e) => setAuthorQuery(e.target.value)}
              placeholder="Author name"
              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-slate-900"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-1.5 text-slate-700">
              <input
                type="checkbox"
                checked={useOpenAlex}
                onChange={(e) => setUseOpenAlex(e.target.checked)}
              />
              <span>OpenAlex</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-700">
              <input
                type="checkbox"
                checked={useCrossref}
                onChange={(e) => setUseCrossref(e.target.checked)}
              />
              <span>Crossref</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-700">
              <input
                type="checkbox"
                checked={openAccessOnly}
                onChange={(e) => setOpenAccessOnly(e.target.checked)}
              />
              <span>Open-access only</span>
            </label>
            <div className="inline-flex items-center gap-2">
              <input
                type="number"
                min={1800}
                max={2100}
                value={yearFrom}
                onChange={(e) => setYearFrom(e.target.value)}
                placeholder="From year"
                className="w-24 rounded border border-slate-300 px-2 py-1 font-mono"
              />
              <span className="text-slate-400">–</span>
              <input
                type="number"
                min={1800}
                max={2100}
                value={yearTo}
                onChange={(e) => setYearTo(e.target.value)}
                placeholder="To year"
                className="w-24 rounded border border-slate-300 px-2 py-1 font-mono"
              />
            </div>
            <select
              value={perPage}
              onChange={(e) => setPerPage(Number(e.target.value))}
              className="rounded border border-slate-300 px-2 py-1 font-mono"
            >
              <option value={10}>10 / page</option>
              <option value={20}>20 / page</option>
              <option value={50}>50 / page</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={busySearch}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            {busySearch ? "Searching..." : "Search Literature"}
          </button>
        </div>
      </form>

      {notice && <p className="text-xs text-emerald-700">{notice}</p>}
      {errorMsg && <p className="font-mono text-xs text-red-700">{errorMsg}</p>}

      {results && (
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="font-mono text-slate-700 tabular-nums">
              Page {results.page} · Showing {results.items.length} unique works (
              {results.duplicates_merged} cross-provider duplicates merged) ·{" "}
              {results.cache_hit ? "cache hit" : "live provider fetch"}
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono text-slate-600">
              {Object.entries(results.providers).map(([name, info]) => (
                <span key={name}>
                  {name}: {info.status} ({info.returned_count})
                  {info.retry_after_s ? ` · retry ${info.retry_after_s}s` : ""}
                </span>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
            {results.items.length === 0 ? (
              <div className="p-5 text-xs text-slate-500">
                No matching publications found for the active query filters.
              </div>
            ) : (
              results.items.map((item) => {
                const isInCollection =
                  item.already_in_project || Boolean(item.doi && savedDois.has(item.doi));
                const expanded = Boolean(expandedAbstracts[item.dedup_key]);
                return (
                  <article key={item.dedup_key} className="p-5 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 flex-1 min-w-0">
                        <h5 className="text-sm font-semibold text-slate-900">{item.title}</h5>
                        <div className="text-slate-600">
                          {item.authors.length > 0
                            ? item.authors
                                .slice(0, 6)
                                .map((a) => a.name)
                                .join(", ") +
                              (item.authors.length > 6 ? ` (+${item.authors.length - 6} more)` : "")
                            : "Authors unavailable"}
                        </div>
                        <div className="font-mono text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span>{item.publication_date ?? "Date unavailable"}</span>
                          {item.venue && <span>· {item.venue}</span>}
                          <span>· Source: {item.source_provider}</span>
                          {item.is_duplicate_merged && (
                            <span className="text-[#2563EB] font-semibold">
                              · Deduplicated across {item.sources.join(" + ")}
                            </span>
                          )}
                          {isInCollection && (
                            <span className="text-emerald-700 font-semibold">
                              · In project collection
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {item.doi && item.doi_url && (
                          <a
                            href={item.doi_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 font-mono text-slate-700 hover:bg-slate-50"
                          >
                            DOI: {item.doi}
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600">
                      <span>
                        Open Access:{" "}
                        <strong className="font-medium text-slate-900">
                          {item.is_open_access
                            ? `Yes (${item.oa_status ?? "oa"})`
                            : "No / Unconfirmed"}
                        </strong>
                      </span>
                      <span>
                        · License:{" "}
                        <span className="font-mono">
                          {item.license_note ?? "Not declared"}
                        </span>
                      </span>
                      <span>
                        · Reusable PDF:{" "}
                        <strong className="font-medium text-slate-900">
                          {item.pdf_reusable_confirmed
                            ? "Permissive license verified"
                            : "Not confirmed (do not assume PDF reuse)"}
                        </strong>
                      </span>
                    </div>

                    {item.abstract && (
                      <div className="space-y-1">
                        <p className="text-slate-600 leading-relaxed">
                          {expanded || item.abstract.length <= 280
                            ? item.abstract
                            : `${item.abstract.slice(0, 280)}...`}
                        </p>
                        {item.abstract.length > 280 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAbstracts((prev) => ({
                                ...prev,
                                [item.dedup_key]: !expanded,
                              }))
                            }
                            className="text-[#2563EB] hover:underline font-medium"
                          >
                            {expanded ? "Hide full abstract" : "Show full abstract"}
                          </button>
                        )}
                      </div>
                    )}

                    {!isReadOnly && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={relevanceNotes[item.dedup_key] ?? ""}
                          onChange={(e) =>
                            setRelevanceNotes((prev) => ({
                              ...prev,
                              [item.dedup_key]: e.target.value,
                            }))
                          }
                          placeholder="Relevance note (optional)"
                          className="flex-1 min-w-[200px] rounded border border-slate-300 px-2.5 py-1 text-slate-900"
                        />
                        <button
                          type="button"
                          disabled={busyCollection}
                          onClick={() => handleSavePaper(item)}
                          className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1 font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                        >
                          <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                          {isInCollection ? "Update Note" : "Save to Project"}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between text-xs">
            <button
              type="button"
              disabled={busySearch || results.page <= 1}
              onClick={() => runSearch(results.page - 1)}
              className="rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Previous Page
            </button>
            <span className="font-mono text-slate-500 tabular-nums">
              Page {results.page} · Estimated pool: {results.total_estimated}
            </span>
            <button
              type="button"
              disabled={busySearch || !results.has_next_page}
              onClick={() => runSearch(results.page + 1)}
              className="rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Next Page
            </button>
          </div>
        </div>
      )}

      <div className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h4 className="text-sm font-semibold text-slate-900">Project Paper Collection</h4>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {collection.length} saved
          </span>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
          {collection.length === 0 ? (
            <div className="p-4 text-xs text-slate-500">
              No papers saved to this project yet. Search OpenAlex or Crossref above to attach
              attributed literature records.
            </div>
          ) : (
            collection.map((paper) => (
              <div
                key={paper.link_id}
                className="p-4 flex flex-wrap items-start justify-between gap-3 text-xs"
              >
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="font-semibold text-slate-900">{paper.title}</div>
                  <div className="font-mono text-slate-500">
                    {paper.doi ? (
                      <a
                        href={paper.doi_url ?? `https://doi.org/${paper.doi}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#2563EB] hover:underline"
                      >
                        {paper.doi}
                      </a>
                    ) : (
                      "No DOI"
                    )}{" "}
                    · {paper.publication_date ?? "Date N/A"} · Source: {paper.source_provider} · OA:{" "}
                    {paper.is_open_access ? "Yes" : "No"}
                    {paper.license_note ? ` · ${paper.license_note}` : ""}
                  </div>
                  {paper.relevance_note && (
                    <p className="text-slate-600">Note: {paper.relevance_note}</p>
                  )}
                </div>
                {!isReadOnly && (
                  <button
                    type="button"
                    disabled={busyCollection}
                    onClick={() => handleRemovePaper(paper.paper_id)}
                    className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
