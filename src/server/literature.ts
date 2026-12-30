// src/server/literature.ts
// Real OpenAlex & Crossref scientific literature discovery adapters with DOI normalization & TTL caching.

export interface NormalizedPaper {
  doi: string | null;
  title: string;
  authors: string[];
  abstract: string | null;
  journal: string | null;
  publication_date: string | null;
  publication_year: number | null;
  source_provider: "openalex" | "crossref";
  source_url: string | null;
  is_open_access: boolean;
  license: string | null;
  pdf_url: string | null;
}

export function normalizeDoi(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .toLowerCase();
  return cleaned.length > 0 && cleaned.includes("/") ? cleaned : null;
}

function reconstructAbstract(index?: Record<string, number[]> | null): string | null {
  if (!index || typeof index !== "object") return null;
  const words: string[] = [];
  for (const [token, positions] of Object.entries(index)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isInteger(pos) && pos >= 0 && pos < 2000) {
        words[pos] = token;
      }
    }
  }
  const text = words.filter(Boolean).join(" ").trim();
  return text.length > 0 ? text : null;
}

const searchCache = new Map<string, { expiresAt: number; data: NormalizedPaper[] }>();
const CACHE_TTL_MS = 5 * 60 * 1000;

async function fetchOpenAlex(query: string, limit: number): Promise<NormalizedPaper[]> {
  const url = new URL("https://api.openalex.org/works");
  url.searchParams.set("search", query);
  url.searchParams.set("per-page", String(Math.min(Math.max(limit, 1), 25)));
  url.searchParams.set(
    "select",
    "id,doi,title,publication_date,publication_year,authorships,abstract_inverted_index,primary_location,open_access,best_oa_location"
  );

  const res = await fetch(url.toString(), {
    headers: { "User-Agent": "LABGENIUS-Research-Platform/1.0" },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`OpenAlex responded with HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    results?: Array<{
      id?: string;
      doi?: string | null;
      title?: string | null;
      publication_date?: string | null;
      publication_year?: number | null;
      authorships?: Array<{ author?: { display_name?: string } }>;
      abstract_inverted_index?: Record<string, number[]> | null;
      primary_location?: {
        landing_page_url?: string | null;
        pdf_url?: string | null;
        license?: string | null;
        source?: { display_name?: string | null } | null;
      } | null;
      best_oa_location?: { pdf_url?: string | null; license?: string | null } | null;
      open_access?: { is_oa?: boolean; oa_url?: string | null } | null;
    }>;
  };

  return (json.results ?? [])
    .filter((w) => w.title)
    .map((w) => ({
      doi: normalizeDoi(w.doi),
      title: String(w.title).trim(),
      authors: (w.authorships ?? [])
        .map((a) => a.author?.display_name ?? "")
        .filter(Boolean)
        .slice(0, 12),
      abstract: reconstructAbstract(w.abstract_inverted_index),
      journal: w.primary_location?.source?.display_name ?? null,
      publication_date: w.publication_date ?? null,
      publication_year: w.publication_year ?? null,
      source_provider: "openalex" as const,
      source_url: w.primary_location?.landing_page_url ?? w.id ?? null,
      is_open_access: Boolean(w.open_access?.is_oa),
      license: w.best_oa_location?.license ?? w.primary_location?.license ?? null,
      pdf_url: w.best_oa_location?.pdf_url ?? w.primary_location?.pdf_url ?? null,
    }));
}

async function fetchCrossref(query: string, limit: number): Promise<NormalizedPaper[]> {
  const url = new URL("https://api.crossref.org/works");
  url.searchParams.set("query", query);
  url.searchParams.set("rows", String(Math.min(Math.max(limit, 1), 25)));

  const res = await fetch(url.toString(), {
    headers: { "User-Agent": "LABGENIUS-Research-Platform/1.0" },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`Crossref responded with HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    message?: {
      items?: Array<{
        DOI?: string;
        title?: string[];
        author?: Array<{ given?: string; family?: string }>;
        abstract?: string;
        "container-title"?: string[];
        published?: { "date-parts"?: number[][] };
        URL?: string;
        license?: Array<{ URL?: string }>;
      }>;
    };
  };

  return (json.message?.items ?? [])
    .filter((item) => item.title && item.title[0])
    .map((item) => {
      const dp = item.published?.["date-parts"]?.[0] ?? [];
      const year = dp[0] ?? null;
      const pubDate =
        dp.length >= 3
          ? `${dp[0]}-${String(dp[1]).padStart(2, "0")}-${String(dp[2]).padStart(2, "0")}`
          : dp.length === 1
            ? `${dp[0]}`
            : null;
      const cleanAbstract = item.abstract
        ? item.abstract.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
        : null;
      return {
        doi: normalizeDoi(item.DOI),
        title: String(item.title?.[0] ?? "").trim(),
        authors: (item.author ?? [])
          .map((a) => [a.given, a.family].filter(Boolean).join(" ").trim())
          .filter(Boolean)
          .slice(0, 12),
        abstract: cleanAbstract,
        journal: item["container-title"]?.[0] ?? null,
        publication_date: pubDate,
        publication_year: year,
        source_provider: "crossref" as const,
        source_url: item.URL ?? null,
        is_open_access: false,
        license: item.license?.[0]?.URL ?? null,
        pdf_url: null,
      };
    });
}

export async function searchScientificLiterature(
  query: string,
  provider: "both" | "openalex" | "crossref" = "both",
  limit = 10
): Promise<{
  results: NormalizedPaper[];
  providers_queried: string[];
  provider_errors: Record<string, string>;
  cache_hit: boolean;
}> {
  const key = `${provider}:${limit}:${query.trim().toLowerCase()}`;
  const cached = searchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      results: cached.data,
      providers_queried: provider === "both" ? ["openalex", "crossref"] : [provider],
      provider_errors: {},
      cache_hit: true,
    };
  }

  const errors: Record<string, string> = {};
  const tasks: Array<Promise<NormalizedPaper[]>> = [];
  const queried: string[] = [];

  if (provider === "both" || provider === "openalex") {
    queried.push("openalex");
    tasks.push(
      fetchOpenAlex(query, limit).catch((err: unknown) => {
        errors["openalex"] = err instanceof Error ? err.message : "OpenAlex query failed";
        return [];
      })
    );
  }
  if (provider === "both" || provider === "crossref") {
    queried.push("crossref");
    tasks.push(
      fetchCrossref(query, limit).catch((err: unknown) => {
        errors["crossref"] = err instanceof Error ? err.message : "Crossref query failed";
        return [];
      })
    );
  }

  const batches = await Promise.all(tasks);
  const seenDoi = new Set<string>();
  const seenTitle = new Set<string>();
  const deduped: NormalizedPaper[] = [];

  for (const paper of batches.flat()) {
    const titleKey = paper.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (paper.doi && seenDoi.has(paper.doi)) continue;
    if (!paper.doi && seenTitle.has(titleKey)) continue;
    if (paper.doi) seenDoi.add(paper.doi);
    seenTitle.add(titleKey);
    deduped.push(paper);
  }

  if (deduped.length > 0) {
    if (searchCache.size > 200) searchCache.clear();
    searchCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data: deduped });
  }

  return {
    results: deduped,
    providers_queried: queried,
    provider_errors: errors,
    cache_hit: false,
  };
}
