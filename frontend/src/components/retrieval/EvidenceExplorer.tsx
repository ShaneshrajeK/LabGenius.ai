"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BarChart3, Database, ExternalLink, Search } from "lucide-react";
import {
  ApiClientError,
  evaluateRetrievalBenchmark,
  getEmbeddingModelInfo,
  indexProjectEmbeddings,
  listProjectPapers,
  searchProjectEvidence,
  type EmbeddingModelInfoData,
  type IndexEmbeddingsResponseData,
  type ProjectPaperRecord,
  type RetrievalEvaluationResponseData,
  type RetrievedEvidenceItemData,
  type SemanticRetrievalResponseData,
} from "@/lib/api-client";

interface EvidenceExplorerProps {
  apiBaseUrl: string;
  accessToken: string;
  projectId: string;
  isReadOnly: boolean;
}

const SECTION_FILTER_OPTIONS = [
  "All Sections",
  "Abstract",
  "Experimental Section",
  "Results and Discussion",
  "Characterization",
  "Limitations",
  "Conclusions",
] as const;

export function EvidenceExplorer({
  apiBaseUrl,
  accessToken,
  projectId,
  isReadOnly,
}: EvidenceExplorerProps) {
  const [modelInfo, setModelInfo] = useState<EmbeddingModelInfoData | null>(null);
  const [papers, setPapers] = useState<ProjectPaperRecord[]>([]);
  const [indexSummary, setIndexSummary] = useState<IndexEmbeddingsResponseData | null>(null);

  const [query, setQuery] = useState("");
  const [paperId, setPaperId] = useState<string>("all");
  const [sectionFilter, setSectionFilter] = useState<string>("All Sections");
  const [pageMin, setPageMin] = useState<string>("");
  const [pageMax, setPageMax] = useState<string>("");
  const [minSimilarity, setMinSimilarity] = useState<number>(0.2);
  const [topK, setTopK] = useState<number>(8);
  const [deduplicate, setDeduplicate] = useState<boolean>(true);
  const [approvedOnly, setApprovedOnly] = useState<boolean>(false);

  const [searchResult, setSearchResult] = useState<SemanticRetrievalResponseData | null>(null);
  const [selectedChunkId, setSelectedChunkId] = useState<string | null>(null);
  const [evalReport, setEvalReport] = useState<RetrievalEvaluationResponseData | null>(null);

  const [indexing, setIndexing] = useState(false);
  const [searching, setSearching] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadInitial() {
      try {
        const [infoRes, papersRes] = await Promise.all([
          getEmbeddingModelInfo({ baseUrl: apiBaseUrl, accessToken }),
          listProjectPapers(projectId, { baseUrl: apiBaseUrl, accessToken }),
        ]);
        if (!active) return;
        setModelInfo(infoRes.data);
        setPapers(papersRes.data);
      } catch (err) {
        if (!active) return;
        setErrorMsg(
          err instanceof ApiClientError
            ? `${err.code}: ${err.message}`
            : "Could not load retrieval metadata."
        );
      }
    }
    void loadInitial();
    return () => {
      active = false;
    };
  }, [apiBaseUrl, accessToken, projectId]);

  async function handleIndexChunks(forceReindex: boolean) {
    setIndexing(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await indexProjectEmbeddings(
        projectId,
        {
          paper_id: paperId !== "all" ? paperId : null,
          resegment_oversized: true,
          force_reindex: forceReindex,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setIndexSummary(res.data);
      setNotice(
        `Evaluated ${res.data.chunks_evaluated} chunk(s): embedded ${res.data.chunks_embedded}, skipped/cached ${res.data.chunks_skipped_cached}.`
      );
      const infoRes = await getEmbeddingModelInfo({ baseUrl: apiBaseUrl, accessToken });
      setModelInfo(infoRes.data);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Chunk indexing failed."
      );
    } finally {
      setIndexing(false);
    }
  }

  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (query.trim().length < 2) {
      setErrorMsg("Enter at least 2 characters to run semantic evidence retrieval.");
      return;
    }
    setSearching(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const pMin = pageMin.trim() ? Number(pageMin) : null;
      const pMax = pageMax.trim() ? Number(pageMax) : null;
      const res = await searchProjectEvidence(
        projectId,
        {
          query: query.trim(),
          paper_id: paperId !== "all" ? paperId : null,
          section_titles: sectionFilter !== "All Sections" ? [sectionFilter] : [],
          page_min: pMin && Number.isFinite(pMin) ? pMin : null,
          page_max: pMax && Number.isFinite(pMax) ? pMax : null,
          min_similarity: minSimilarity,
          top_k: topK,
          deduplicate,
          include_unverified_findings: !approvedOnly,
        },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setSearchResult(res.data);
      setSelectedChunkId(res.data.results[0]?.chunk_id ?? null);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Semantic retrieval failed."
      );
    } finally {
      setSearching(false);
    }
  }

  async function handleRunBenchmark() {
    setEvaluating(true);
    setErrorMsg(null);
    try {
      const res = await evaluateRetrievalBenchmark(
        projectId,
        { k_values: [1, 3, 5], include_per_query: true },
        { baseUrl: apiBaseUrl, accessToken }
      );
      setEvalReport(res.data);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : "Benchmark run failed."
      );
    } finally {
      setEvaluating(false);
    }
  }

  const results = searchResult?.results ?? [];
  const activeItem: RetrievedEvidenceItemData | null =
    results.find((item) => item.chunk_id === selectedChunkId) ?? results[0] ?? null;

  return (
    <div className="space-y-6 text-xs">
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h4 className="text-sm font-semibold text-slate-900">
              Semantic Evidence Explorer
            </h4>
            <p className="text-slate-600">
              Project-isolated pgvector cosine search using{" "}
              <span className="font-mono text-slate-900">
                {modelInfo?.model_id ?? "BAAI/bge-small-en-v1.5"}
              </span>
              {" · "}
              <span className="font-mono tabular-nums">
                {modelInfo?.dimensions ?? 384}-dim · {modelInfo?.max_seq_tokens ?? 512} tokens ·{" "}
                {modelInfo?.license ?? "MIT"}
              </span>
              {modelInfo && (
                <>
                  {" · "}
                  <span className="font-mono tabular-nums">
                    Cache {modelInfo.cache_stats.hits} hits / {modelInfo.cache_stats.entries} entries
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isReadOnly && (
              <button
                type="button"
                disabled={indexing}
                onClick={() => void handleIndexChunks(false)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Database className="h-3.5 w-3.5" aria-hidden="true" />
                {indexing ? "Indexing Chunks..." : "Index Chunks (pgvector)"}
              </button>
            )}
            <button
              type="button"
              disabled={evaluating}
              onClick={() => void handleRunBenchmark()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              {evaluating ? "Evaluating..." : "Run IR Benchmark"}
            </button>
          </div>
        </div>

        <form onSubmit={handleSearch} className="space-y-3 border-t border-slate-100 pt-4">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search experimental conditions, catalysts, limitations, or yields..."
              className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900"
            />
            <button
              type="submit"
              disabled={searching}
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              {searching ? "Searching..." : "Retrieve Evidence"}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Paper Scope</span>
              <select
                value={paperId}
                onChange={(e) => setPaperId(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              >
                <option value="all">All Project Papers ({papers.length})</option>
                {papers.map((p) => (
                  <option key={p.paper_id} value={p.paper_id}>
                    {p.title.slice(0, 60)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700">Section</span>
              <select
                value={sectionFilter}
                onChange={(e) => setSectionFilter(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              >
                {SECTION_FILTER_OPTIONS.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Page Min</span>
                <input
                  type="number"
                  min={1}
                  value={pageMin}
                  onChange={(e) => setPageMin(e.target.value)}
                  placeholder="1"
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Page Max</span>
                <input
                  type="number"
                  min={1}
                  value={pageMax}
                  onChange={(e) => setPageMax(e.target.value)}
                  placeholder="Any"
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 font-mono tabular-nums"
                />
              </label>
            </div>

            <label className="space-y-1">
              <span className="font-medium text-slate-700 tabular-nums">
                Min Similarity ({minSimilarity.toFixed(2)})
              </span>
              <input
                type="range"
                min={0}
                max={0.9}
                step={0.05}
                value={minSimilarity}
                onChange={(e) => setMinSimilarity(Number(e.target.value))}
                className="w-full accent-[#2563EB]"
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700">Top-K Results</span>
              <select
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums"
              >
                {[3, 5, 8, 12, 20].map((n) => (
                  <option key={n} value={n}>
                    Top {n}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1 text-slate-700">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={deduplicate}
                onChange={(e) => setDeduplicate(e.target.checked)}
              />
              <span>Deduplicate overlapping or duplicate chunks</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={approvedOnly}
                onChange={(e) => setApprovedOnly(e.target.checked)}
              />
              <span>Only attach researcher-approved findings</span>
            </label>
          </div>
        </form>
      </section>

      {notice && <p className="text-xs text-emerald-700">{notice}</p>}
      {errorMsg && <p className="font-mono text-xs text-red-700">{errorMsg}</p>}
      {indexSummary && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 font-mono text-slate-700 tabular-nums">
          Indexed {indexSummary.papers_scanned} paper(s) · {indexSummary.chunks_embedded} new embeddings ·{" "}
          {indexSummary.chunks_skipped_cached} cached · {indexSummary.cache_hits} cache hit(s)
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-7 rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="font-semibold text-slate-900">Ranked Evidence Excerpts</span>
            {searchResult && (
              <span className="font-mono text-slate-500 tabular-nums">
                {results.length} returned · {searchResult.duplicates_removed} deduplicated ·{" "}
                {searchResult.query_cache_hit ? "query cache hit" : "fresh query"}
              </span>
            )}
          </div>

          {!searchResult ? (
            <div className="p-4 text-slate-500">
              Index project chunks and submit a scientific query above to retrieve cosine-ranked
              passages with full paper provenance, extracted findings, and evidence references.
            </div>
          ) : results.length === 0 ? (
            <div className="p-4 text-slate-500">
              No passages met similarity threshold {searchResult.min_similarity.toFixed(2)} for the
              selected filters. Lower the similarity threshold or index project documents first.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {results.map((item, idx) => {
                const selected = activeItem?.chunk_id === item.chunk_id;
                return (
                  <button
                    key={item.chunk_id}
                    type="button"
                    onClick={() => setSelectedChunkId(item.chunk_id)}
                    className={`w-full text-left p-4 space-y-2 transition-colors ${
                      selected ? "bg-blue-50/60" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {idx + 1}. {item.source_paper.title}
                      </span>
                      <span className="font-mono font-semibold text-[#2563EB] tabular-nums shrink-0">
                        Score {item.retrieval_score.toFixed(3)} · Cos {item.semantic_score.toFixed(3)}
                      </span>
                    </div>

                    <div className="font-mono text-slate-500 tabular-nums">
                      p.{item.page_num} · {item.section_title}
                      {item.doi ? ` · DOI: ${item.doi}` : ""}
                      {item.duplicate_sources_count > 1
                        ? ` · ${item.duplicate_sources_count} duplicate sources merged`
                        : ""}
                    </div>

                    <p className="text-slate-700 leading-relaxed line-clamp-3">
                      {item.relevant_text}
                    </p>

                    <div className="font-mono text-slate-500 tabular-nums">
                      {item.extracted_findings.length} linked finding(s) ·{" "}
                      {item.evidence_references.length} evidence reference(s)
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <h4 className="text-sm font-semibold text-slate-900">Provenance &amp; Grounded Context</h4>
            {activeItem && (
              <span className="font-mono text-slate-500 tabular-nums">
                p.{activeItem.page_num} · {activeItem.section_title}
              </span>
            )}
          </div>

          {!activeItem ? (
            <p className="text-slate-500">
              Select a retrieved passage to inspect DOI attribution, score breakdown, extracted
              findings, and hypothesis evidence links.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1">
                <div className="font-semibold text-slate-900">{activeItem.source_paper.title}</div>
                <div className="flex flex-wrap items-center gap-3 font-mono text-slate-500 tabular-nums">
                  <span>Provider: {activeItem.source_paper.source_provider}</span>
                  {activeItem.source_paper.publication_year && (
                    <span>Year: {activeItem.source_paper.publication_year}</span>
                  )}
                  {activeItem.source_paper.doi_url && (
                    <a
                      href={activeItem.source_paper.doi_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#2563EB] hover:underline"
                    >
                      {activeItem.doi}
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>

              <blockquote className="rounded border border-slate-200 bg-slate-50 p-3 text-slate-800 leading-relaxed whitespace-pre-wrap">
                {activeItem.relevant_text}
              </blockquote>

              <div className="grid grid-cols-2 gap-2 font-mono text-slate-600 tabular-nums border-t border-slate-100 pt-2">
                <div>Semantic Cosine: {activeItem.score_breakdown.semantic_score.toFixed(3)}</div>
                <div>Lexical Overlap: {activeItem.score_breakdown.lexical_score.toFixed(3)}</div>
                <div>Source Bonus: +{activeItem.score_breakdown.source_bonus.toFixed(3)}</div>
                <div>Section Adj: {activeItem.score_breakdown.section_adjustment.toFixed(3)}</div>
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-3">
                <div className="font-semibold text-slate-900">
                  Associated Extracted Findings ({activeItem.extracted_findings.length})
                </div>
                {activeItem.extracted_findings.length === 0 ? (
                  <p className="text-slate-500">No extracted findings linked to this page.</p>
                ) : (
                  <div className="space-y-2">
                    {activeItem.extracted_findings.map((f) => (
                      <div
                        key={f.id}
                        className="rounded border border-slate-200 bg-slate-50/70 p-2.5 space-y-1"
                      >
                        <div className="flex items-center justify-between font-mono text-slate-500 tabular-nums">
                          <span>
                            {f.category} · {f.verification_status}
                          </span>
                          <span>
                            {f.is_ai_interpretation ? "AI Interpretation" : "Source Claim"}
                          </span>
                        </div>
                        <div className="text-slate-900">{f.finding_text}</div>
                        <div className="font-mono text-slate-700 tabular-nums">
                          Value:{" "}
                          {f.extracted_value !== null
                            ? `${f.extracted_value}${f.unit ? ` ${f.unit}` : ""}`
                            : "Not reported"}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-3">
                <div className="font-semibold text-slate-900">
                  Evidence References ({activeItem.evidence_references.length})
                </div>
                {activeItem.evidence_references.length === 0 ? (
                  <p className="text-slate-500">No hypothesis evidence links recorded yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {activeItem.evidence_references.map((ref) => (
                      <div
                        key={ref.id}
                        className="rounded border border-slate-200 bg-white p-2 font-mono text-slate-700"
                      >
                        {ref.support_stance} · {ref.target_type}
                        {ref.rationale ? ` — ${ref.rationale}` : ""}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {evalReport && (
        <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-slate-900">
              Reproducible Retrieval Benchmark ({evalReport.dataset_name})
            </h4>
            <span className="font-mono text-slate-500 tabular-nums">
              {evalReport.corpus_size} docs · {evalReport.query_count} queries · MRR{" "}
              {evalReport.mean_reciprocal_rank.toFixed(4)}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="px-3 py-2">Cutoff k</th>
                  <th className="px-3 py-2">Precision@k</th>
                  <th className="px-3 py-2">Recall@k</th>
                  <th className="px-3 py-2">HitRate@k</th>
                  <th className="px-3 py-2">nDCG@k</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {evalReport.k_values.map((k) => (
                  <tr key={k}>
                    <td className="px-3 py-2 font-semibold text-slate-900">k={k}</td>
                    <td className="px-3 py-2">{(evalReport.mean_precision_at_k[String(k)] ?? 0).toFixed(4)}</td>
                    <td className="px-3 py-2">{(evalReport.mean_recall_at_k[String(k)] ?? 0).toFixed(4)}</td>
                    <td className="px-3 py-2">{(evalReport.hit_rate_at_k[String(k)] ?? 0).toFixed(4)}</td>
                    <td className="px-3 py-2">{(evalReport.mean_ndcg_at_k[String(k)] ?? 0).toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
