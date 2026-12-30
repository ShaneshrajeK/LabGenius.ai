export interface Module07EndpointDoc {
  method: "GET" | "POST";
  path: string;
  authz: string;
  detail: string;
}

export interface Module07FileDoc {
  path: string;
  layer: string;
  role: string;
}

export const VERIFIED_BGE_SMALL_SPECS = [
  { label: "Model Identifier", value: "BAAI/bge-small-en-v1.5" },
  { label: "Vector Dimensions", value: "384 float32 (L2-normalized)" },
  { label: "Max Context Window", value: "512 tokens" },
  { label: "License", value: "MIT" },
  { label: "Runtime", value: "sentence-transformers + pgvector HNSW (vector_cosine_ops)" },
  {
    label: "Query Instruction",
    value: "Represent this sentence for searching relevant passages: ",
  },
] as const;

export const MODULE_07_ENDPOINTS: Module07EndpointDoc[] = [
  {
    method: "GET",
    path: "/api/v1/retrieval/model-info",
    authz: "Authenticated User",
    detail:
      "Reports active replaceable embedding provider metadata (BAAI/bge-small-en-v1.5, 384-dim, 512 tokens, MIT) and live LRU+TTL cache hit/miss telemetry.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/retrieval/index",
    authz: "Owner / Researcher",
    detail:
      "Re-segments oversized chunks inside BGE-small's 512-token limit, skips unchanged SHA-256 cached vectors, and stores 384-dim embeddings in pgvector.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/retrieval/search",
    authz: "Project Read",
    detail:
      "Executes project-isolated pgvector cosine similarity search with paper/section/page filters, similarity threshold, source-aware ranking, deduplication, and extracted findings hydration.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/retrieval/evaluate",
    authz: "Project Read",
    detail:
      "Runs reproducible retrieval benchmark evaluation returning Precision@k, Recall@k, HitRate@k, MRR, and nDCG@k across cutoffs.",
  },
];

export const MODULE_07_FILES: Module07FileDoc[] = [
  {
    path: "backend/alembic/versions/0006_module_07_semantic_retrieval.py",
    layer: "Database",
    role: "Adds content_sha256 cache key and metadata/provenance composite indexes on document_chunks and evidence_references.",
  },
  {
    path: "backend/app/core/retrieval_utils.py",
    layer: "Pure Core",
    role: "Verified BGE-small constants, <=512-token scientific chunking, cosine math, source-aware ranking, deduplication, and IR metrics.",
  },
  {
    path: "backend/app/services/retrieval/embeddings.py",
    layer: "Embedding Service",
    role: "Replaceable EmbeddingProviderProtocol, thread-safe LRU+TTL cache, and lazy BAAI/bge-small-en-v1.5 sentence-transformers loader.",
  },
  {
    path: "backend/app/services/retrieval/engine.py",
    layer: "Retrieval Engine",
    role: "Project-isolated pgvector cosine retrieval, metadata filtering, findings/reference hydration, and benchmark evaluation runner.",
  },
  {
    path: "backend/app/api/v1/retrieval.py",
    layer: "API Routes",
    role: "Versioned REST endpoints for model inspection, embedding indexing, semantic search, and IR evaluation.",
  },
  {
    path: "backend/tests/fixtures/retrieval_eval_dataset.json",
    layer: "Evaluation",
    role: "Controlled 12-passage / 6-query scientific reaction corpus with graded relevance labels.",
  },
  {
    path: "frontend/src/components/retrieval/EvidenceExplorer.tsx",
    layer: "Next.js UI",
    role: "Interactive Evidence Explorer with pgvector indexing, metadata filters, provenance inspector, and IR benchmark scorecard.",
  },
];
