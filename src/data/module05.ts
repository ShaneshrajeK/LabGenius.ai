export interface PreviewAuthor {
  name: string;
  orcid: string | null;
  affiliation: string | null;
}

export interface PreviewDiscoveredPaper {
  dedup_key: string;
  title: string;
  authors: PreviewAuthor[];
  abstract: string | null;
  venue: string | null;
  doi: string | null;
  doi_url: string | null;
  publication_date: string | null;
  publication_year: number | null;
  source_provider: string;
  sources: string[];
  external_ids: Record<string, string>;
  is_open_access: boolean;
  oa_status: string | null;
  oa_url: string | null;
  source_url: string | null;
  license_note: string | null;
  license_url: string | null;
  pdf_reusable_confirmed: boolean;
  duplicate_sources_count: number;
  is_duplicate_merged: boolean;
}

export interface PreviewSavedPaper extends PreviewDiscoveredPaper {
  relevance_note: string | null;
  added_at: string;
}

export interface PreviewProviderStatus {
  status: "ok" | "rate_limited" | "error";
  returned_count: number;
  total_available: number;
  message: string | null;
}

const DOI_PREFIX_RE = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i;
const DOI_CORE_RE = /^10\.\d{4,9}\/[-._;()/:a-z0-9[\]+<>]+$/i;

export function normalizeDoi(raw?: string | null): string | null {
  if (!raw) return null;
  let decoded = raw.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Keep trimmed string if malformed percent encoding
  }
  const stripped = decoded.replace(DOI_PREFIX_RE, "").trim().replace(/[.,;]+$/, "");
  if (!stripped || !DOI_CORE_RE.test(stripped)) return null;
  return stripped.toLowerCase();
}

export function isReusableLicense(licenseUrl: string | null, licenseNote: string | null): boolean {
  const combined = [licenseUrl, licenseNote].filter(Boolean).join(" ").toLowerCase();
  if (!combined) return false;
  return (
    combined.includes("creativecommons.org/licenses/by") ||
    combined.includes("creativecommons.org/publicdomain/zero") ||
    combined.includes("cc-by") ||
    combined.includes("cc by") ||
    combined.includes("cc0")
  );
}

export function reconstructOpenAlexAbstract(
  invertedIndex: Record<string, number[]> | null | undefined
): string | null {
  if (!invertedIndex || typeof invertedIndex !== "object") return null;
  const pairs: Array<[number, string]> = [];
  for (const [token, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === "number" && pos >= 0) {
        pairs.push([pos, token]);
      }
    }
  }
  if (pairs.length === 0) return null;
  pairs.sort((a, b) => a[0] - b[0]);
  return pairs
    .map((p) => p[1])
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanCrossrefAbstract(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return (
    raw
      .replace(/<\/?(?:jats:)?(?:italic|bold|sup|sub|sc|monospace|i|b|em|strong|span)[^>]*>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/\s+/g, " ")
      .trim() || null
  );
}

export function deduplicatePreviewRecords(
  records: PreviewDiscoveredPaper[]
): { items: PreviewDiscoveredPaper[]; mergedCount: number } {
  const map = new Map<string, PreviewDiscoveredPaper>();
  let mergedCount = 0;

  for (const item of records) {
    const existing = map.get(item.dedup_key);
    if (!existing) {
      map.set(item.dedup_key, { ...item });
      continue;
    }
    mergedCount += 1;
    const sources = Array.from(new Set([...existing.sources, ...item.sources]));
    existing.sources = sources;
    existing.source_provider = sources.join("+");
    existing.duplicate_sources_count += 1;
    existing.is_duplicate_merged = true;
    existing.external_ids = { ...item.external_ids, ...existing.external_ids };
    if (!existing.abstract && item.abstract) existing.abstract = item.abstract;
    if (!existing.venue && item.venue) existing.venue = item.venue;
    if (!existing.publication_date && item.publication_date) {
      existing.publication_date = item.publication_date;
    }
    if (item.authors.length > existing.authors.length) existing.authors = item.authors;
    if (item.is_open_access) existing.is_open_access = true;
    if (!existing.oa_status && item.oa_status) existing.oa_status = item.oa_status;
    if (!existing.oa_url && item.oa_url) existing.oa_url = item.oa_url;
    if (!existing.license_note && item.license_note) existing.license_note = item.license_note;
    if (!existing.license_url && item.license_url) existing.license_url = item.license_url;
    existing.pdf_reusable_confirmed = isReusableLicense(
      existing.license_url,
      existing.license_note
    );
  }

  return { items: Array.from(map.values()), mergedCount };
}

export async function queryLiveLiteratureProviders(params: {
  keywords: string;
  title: string;
  doi: string;
  author: string;
  yearFrom?: number;
  yearTo?: number;
  openAccessOnly: boolean;
  useOpenAlex: boolean;
  useCrossref: boolean;
  page: number;
  perPage: number;
}): Promise<{
  items: PreviewDiscoveredPaper[];
  mergedCount: number;
  totalEstimated: number;
  providers: Record<string, PreviewProviderStatus>;
}> {
  const normalizedDoi = normalizeDoi(params.doi);
  const providers: Record<string, PreviewProviderStatus> = {};
  const collected: PreviewDiscoveredPaper[] = [];
  const totals: number[] = [];

  const tasks: Promise<void>[] = [];

  if (params.useOpenAlex) {
    tasks.push(
      (async () => {
        try {
          const qs = new URLSearchParams({
            page: String(params.page),
            "per-page": String(params.perPage),
          });
          if (params.keywords) qs.set("search", params.keywords);
          const filters: string[] = [];
          if (normalizedDoi) filters.push(`doi:https://doi.org/${normalizedDoi}`);
          if (params.title) filters.push(`title.search:${params.title}`);
          if (params.author) filters.push(`raw_author_name.search:${params.author}`);
          if (params.yearFrom && params.yearTo) {
            filters.push(`publication_year:${params.yearFrom}-${params.yearTo}`);
          } else if (params.yearFrom) {
            filters.push(`publication_year:>=${params.yearFrom}`);
          } else if (params.yearTo) {
            filters.push(`publication_year:<=${params.yearTo}`);
          }
          if (params.openAccessOnly) filters.push("is_oa:true");
          if (filters.length > 0) qs.set("filter", filters.join(","));

          const res = await fetch(`https://api.openalex.org/works?${qs.toString()}`);
          if (res.status === 429) {
            providers.openalex = {
              status: "rate_limited",
              returned_count: 0,
              total_available: 0,
              message: "HTTP 429 from OpenAlex",
            };
            return;
          }
          if (!res.ok) {
            providers.openalex = {
              status: "error",
              returned_count: 0,
              total_available: 0,
              message: `HTTP ${res.status}`,
            };
            return;
          }
          const json = (await res.json()) as {
            meta?: { count?: number };
            results?: Array<Record<string, unknown>>;
          };
          const rows = Array.isArray(json.results) ? json.results : [];
          let countAdded = 0;
          for (const w of rows) {
            const rawTitle = String(w.title || w.display_name || "").trim();
            if (!rawTitle) continue;
            const workDoi = normalizeDoi((w.doi as string | undefined) ?? null);
            const pubYear = typeof w.publication_year === "number" ? w.publication_year : null;
            const pubDate =
              typeof w.publication_date === "string"
                ? w.publication_date
                : pubYear
                  ? String(pubYear)
                  : null;
            const primaryLoc = (w.primary_location as Record<string, unknown> | undefined) ?? {};
            const sourceObj = (primaryLoc.source as Record<string, unknown> | undefined) ?? {};
            const oaObj = (w.open_access as Record<string, unknown> | undefined) ?? {};
            const licNote = typeof primaryLoc.license === "string" ? primaryLoc.license : null;
            const licUrl = typeof primaryLoc.license_id === "string" ? primaryLoc.license_id : null;
            const authorships = Array.isArray(w.authorships) ? w.authorships : [];
            const authors: PreviewAuthor[] = [];
            for (const a of authorships) {
              if (!a || typeof a !== "object") continue;
              const aRec = a as Record<string, unknown>;
              const auth = (aRec.author as Record<string, unknown> | undefined) ?? {};
              const name = String(auth.display_name || aRec.raw_author_name || "").trim();
              if (!name) continue;
              authors.push({
                name,
                orcid: typeof auth.orcid === "string" ? auth.orcid : null,
                affiliation: null,
              });
            }
            const dedupKey = workDoi
              ? `doi:${workDoi}`
              : `title:${rawTitle.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}:y:${pubYear ?? ""}`;
            collected.push({
              dedup_key: dedupKey,
              title: rawTitle,
              authors,
              abstract: reconstructOpenAlexAbstract(
                w.abstract_inverted_index as Record<string, number[]> | undefined
              ),
              venue:
                typeof sourceObj.display_name === "string" ? sourceObj.display_name : null,
              doi: workDoi,
              doi_url: workDoi ? `https://doi.org/${workDoi}` : null,
              publication_date: pubDate,
              publication_year: pubYear,
              source_provider: "openalex",
              sources: ["openalex"],
              external_ids: w.id ? { openalex_id: String(w.id) } : {},
              is_open_access: Boolean(oaObj.is_oa),
              oa_status: typeof oaObj.oa_status === "string" ? oaObj.oa_status : null,
              oa_url: typeof oaObj.oa_url === "string" ? oaObj.oa_url : null,
              source_url:
                typeof primaryLoc.landing_page_url === "string"
                  ? primaryLoc.landing_page_url
                  : workDoi
                    ? `https://doi.org/${workDoi}`
                    : null,
              license_note: licNote,
              license_url: licUrl,
              pdf_reusable_confirmed: isReusableLicense(licUrl, licNote),
              duplicate_sources_count: 1,
              is_duplicate_merged: false,
            });
            countAdded += 1;
          }
          const totalAvail = Number(json.meta?.count ?? countAdded);
          totals.push(totalAvail);
          providers.openalex = {
            status: "ok",
            returned_count: countAdded,
            total_available: totalAvail,
            message: null,
          };
        } catch (err) {
          providers.openalex = {
            status: "error",
            returned_count: 0,
            total_available: 0,
            message: err instanceof Error ? err.message : "Network error",
          };
        }
      })()
    );
  }

  if (params.useCrossref) {
    tasks.push(
      (async () => {
        try {
          let url = "";
          if (normalizedDoi) {
            url = `https://api.crossref.org/works/${encodeURIComponent(normalizedDoi)}`;
          } else {
            const qs = new URLSearchParams({
              rows: String(params.perPage),
              offset: String((params.page - 1) * params.perPage),
            });
            if (params.keywords) qs.set("query", params.keywords);
            if (params.title) qs.set("query.title", params.title);
            if (params.author) qs.set("query.author", params.author);
            const filters: string[] = [];
            if (params.yearFrom) filters.push(`from-pub-date:${params.yearFrom}-01-01`);
            if (params.yearTo) filters.push(`until-pub-date:${params.yearTo}-12-31`);
            if (filters.length > 0) qs.set("filter", filters.join(","));
            url = `https://api.crossref.org/works?${qs.toString()}`;
          }

          const res = await fetch(url);
          if (res.status === 429) {
            providers.crossref = {
              status: "rate_limited",
              returned_count: 0,
              total_available: 0,
              message: "HTTP 429 from Crossref",
            };
            return;
          }
          if (!res.ok) {
            providers.crossref = {
              status: "error",
              returned_count: 0,
              total_available: 0,
              message: `HTTP ${res.status}`,
            };
            return;
          }

          const json = (await res.json()) as {
            message?: {
              "total-results"?: number;
              items?: Array<Record<string, unknown>>;
              DOI?: string;
              title?: string[];
            };
          };
          const msg = json.message ?? {};
          const rawItems = Array.isArray(msg.items)
            ? msg.items
            : msg.DOI || msg.title
              ? [msg as Record<string, unknown>]
              : [];

          let countAdded = 0;
          for (const item of rawItems) {
            const titles = Array.isArray(item.title) ? item.title : [];
            const rawTitle = String(titles[0] || "").trim();
            if (!rawTitle) continue;
            const crDoi = normalizeDoi((item.DOI as string | undefined) ?? null);
            const published = (item.published as { "date-parts"?: number[][] } | undefined)?.[
              "date-parts"
            ]?.[0];
            const pubYear = published && typeof published[0] === "number" ? published[0] : null;
            const pubDate =
              published && pubYear
                ? published.length >= 3
                  ? `${pubYear}-${String(published[1]).padStart(2, "0")}-${String(published[2]).padStart(2, "0")}`
                  : published.length >= 2
                    ? `${pubYear}-${String(published[1]).padStart(2, "0")}`
                    : String(pubYear)
                : null;
            const licenses = Array.isArray(item.license) ? item.license : [];
            const firstLic = licenses[0] as Record<string, unknown> | undefined;
            const licUrl = typeof firstLic?.URL === "string" ? firstLic.URL : null;
            const reusable = isReusableLicense(licUrl, licUrl);
            if (params.openAccessOnly && !reusable) continue;

            const crAuthors = Array.isArray(item.author) ? item.author : [];
            const authors: PreviewAuthor[] = [];
            for (const a of crAuthors) {
              if (!a || typeof a !== "object") continue;
              const aRec = a as Record<string, unknown>;
              const name = [aRec.given, aRec.family].filter(Boolean).join(" ").trim();
              if (!name) continue;
              authors.push({
                name,
                orcid: typeof aRec.ORCID === "string" ? aRec.ORCID : null,
                affiliation: null,
              });
            }
            const container = Array.isArray(item["container-title"])
              ? item["container-title"]
              : [];
            const dedupKey = crDoi
              ? `doi:${crDoi}`
              : `title:${rawTitle.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}:y:${pubYear ?? ""}`;
            collected.push({
              dedup_key: dedupKey,
              title: rawTitle,
              authors,
              abstract: cleanCrossrefAbstract(item.abstract as string | undefined),
              venue: typeof container[0] === "string" ? container[0] : null,
              doi: crDoi,
              doi_url: crDoi ? `https://doi.org/${crDoi}` : null,
              publication_date: pubDate,
              publication_year: pubYear,
              source_provider: "crossref",
              sources: ["crossref"],
              external_ids: crDoi ? { crossref_doi: crDoi } : {},
              is_open_access: reusable,
              oa_status: reusable ? "open_licensed" : null,
              oa_url: null,
              source_url:
                typeof item.URL === "string"
                  ? item.URL
                  : crDoi
                    ? `https://doi.org/${crDoi}`
                    : null,
              license_note: licUrl,
              license_url: licUrl,
              pdf_reusable_confirmed: reusable,
              duplicate_sources_count: 1,
              is_duplicate_merged: false,
            });
            countAdded += 1;
          }
          const totalAvail = Number(msg["total-results"] ?? countAdded);
          totals.push(totalAvail);
          providers.crossref = {
            status: "ok",
            returned_count: countAdded,
            total_available: totalAvail,
            message: null,
          };
        } catch (err) {
          providers.crossref = {
            status: "error",
            returned_count: 0,
            total_available: 0,
            message: err instanceof Error ? err.message : "Network error",
          };
        }
      })()
    );
  }

  await Promise.all(tasks);
  const { items, mergedCount } = deduplicatePreviewRecords(collected);
  return {
    items,
    mergedCount,
    totalEstimated: totals.length > 0 ? Math.max(...totals) : items.length,
    providers,
  };
}

export const MODULE_05_ENDPOINTS = [
  {
    method: "POST / GET",
    path: "/api/v1/literature/search",
    authz: "Authenticated caller",
    detail:
      "Multi-facet search (topic, compound, reaction_family, catalyst, solvent, title, doi, author) across OpenAlex & Crossref with TTL cache, DOI normalization, deduplication, pagination, and partial-failure statuses.",
  },
  {
    method: "GET",
    path: "/api/v1/projects/{project_id}/papers",
    authz: "authorize_project_read",
    detail:
      "Lists project-scoped papers joined from papers + project_papers preserving DOIs, authors, abstracts, licensing, and OA flags.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/papers",
    authz: "authorize_project_owner",
    detail:
      "Normalizes DOI, deduplicates against caller's papers library, creates/reuses Paper, links via project_papers, and records paper.added in research_history.",
  },
  {
    method: "DELETE",
    path: "/api/v1/projects/{project_id}/papers/{paper_id}",
    authz: "authorize_project_owner",
    detail: "Removes the project_papers link while preserving project research_history.",
  },
] as const;

export const MODULE_05_FILES = [
  {
    path: "backend/alembic/versions/0004_module_05_literature.py",
    layer: "Migration",
    role: "Extends approved papers table with abstract, venue, publication_date, source_provider, external_ids, is_open_access, oa_status, oa_url, license_url, and per-owner DOI unique index.",
  },
  {
    path: "backend/app/core/literature_utils.py",
    layer: "Normalization & Dedup",
    role: "Canonical DOI normalizer, OpenAlex inverted-index reconstructor, Crossref JATS cleaner, permissive license detector, and cross-provider deduplicator.",
  },
  {
    path: "backend/app/core/literature_cache.py",
    layer: "Caching",
    role: "Bounded TTL + LRU query cache reducing provider rate-limit load without Redis.",
  },
  {
    path: "backend/app/services/literature/*",
    layer: "Provider Adapters",
    role: "Isolated OpenAlexAdapter, CrossrefAdapter, and LiteratureDiscoveryService with 429 Retry-After, timeout, and partial-failure handling.",
  },
  {
    path: "backend/app/api/v1/literature.py",
    layer: "API Router",
    role: "Authenticated /api/v1/literature/search and /api/v1/projects/{id}/papers CRUD endpoints.",
  },
  {
    path: "frontend/src/components/literature/LiteratureExplorer.tsx",
    layer: "Next.js UI",
    role: "Multi-facet literature explorer, DOI links, OA/license badges, duplicate indicators, and project paper collection.",
  },
] as const;
