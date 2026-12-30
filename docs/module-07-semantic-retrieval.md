# Module 07 — Semantic Retrieval & Evidence Engine

## Verified Embedding Model Specification

LABGENIUS uses the approved **BGE-small** embedding model exclusively via `sentence-transformers` and PostgreSQL `pgvector` (no external vector databases such as Qdrant are introduced).

| Property | Verified Value |
| --- | --- |
| **Model Identifier** | `BAAI/bge-small-en-v1.5` |
| **Vector Dimensions** | `384` (`float32`, stored in `document_chunks.embedding` as `vector(384)`) |
| **Max Sequence Length** | `512` tokens |
| **License** | `MIT` |
| **Runtime** | `sentence-transformers>=3.3.0` (`torch` CPU/GPU backend) |
| **Normalization** | Unit L2 normalized (`normalize_embeddings=True`) |
| **Query Instruction** | `"Represent this sentence for searching relevant passages: "` (query-only; passages are encoded raw) |

---

## Architecture & Data Flow

### 1. Replaceable Embedding Provider & Caching (`backend/app/services/retrieval/embeddings.py`)
- `EmbeddingProviderProtocol` defines the replaceable interface (`embed_documents`, `embed_query`, `model_info`).
- `BGESmallEmbeddingProvider` lazily loads `SentenceTransformer("BAAI/bge-small-en-v1.5")` with unit L2 normalization and query-only instruction prepending.
- `CachedEmbeddingService` wraps any provider with a two-layer cache:
  1. **In-memory LRU + TTL cache** (`EmbeddingLRUCache`, keyed by `(model_id, mode, content_sha256)`) so repeated queries or re-indexed identical passages never trigger redundant forward passes.
  2. **Database persistence cache** (`document_chunks.content_sha256` + `embedding_model` + `embedding`), skipping chunks whose normalized content SHA-256 and active `embedding_model` are already stored unless `force_reindex=true`.

### 2. Scientific Chunking & pgvector Schema (`backend/app/core/retrieval_utils.py`, `alembic/versions/0006_module_07_semantic_retrieval.py`)
- `chunk_scientific_text_for_embedding` and `resegment_existing_chunks` keep every chunk safely within BGE-small's `512`-token context window (`retrieval_chunk_max_chars=1400`, `retrieval_chunk_overlap_chars=160`) while preserving exact `page_num` and `section_title`.
- `0006_module_07_semantic_retrieval.py` adds `content_sha256` (`VARCHAR(64)`) plus composite indexes on `(paper_id, section_title, page_num)`, `(embedding_model)`, and `evidence_references(finding_id)`, complementing the existing `ix_document_chunks_embedding_hnsw` (`vector_cosine_ops`) index from Module 03.

### 3. Project-Isolated Retrieval, Source-Aware Ranking & Provenance (`backend/app/services/retrieval/engine.py`)
- `SemanticRetrievalService` enforces **project isolation** via `authorize_project_read(session, project_id, user_id)` and strictly scopes every search to papers linked to the target project via `ProjectPaper.project_id == project.id`. Chunks from another user's private project are never returned.
- Supports paper-level filtering (`paper_id`), section filtering (`section_titles`), page range bounds (`page_min`, `page_max`), similarity threshold (`min_similarity`), top-k cutoffs, and exact/near-duplicate chunk deduplication (`content_sha256` exact match or same-paper/section adjacent-page Jaccard >= `0.86`).
- `compute_source_aware_rank` combines semantic cosine similarity (`0.82`), normalized lexical/DOI term overlap (`0.10`), provenance/verification bonus (DOI presence + researcher-approved findings), and core scientific section adjustments (deprioritizing bibliography `References`).
- Each result returns: `relevant_text`, `source_paper` (`title`, `doi`, `doi_url`, `source_provider`, `publication_year`), `page_num`, `section_title`, `semantic_score`, `retrieval_score`, `score_breakdown`, `extracted_findings`, and `evidence_references`.

### 4. Reproducible Evaluation (`backend/tests/fixtures/retrieval_eval_dataset.json`)
- Controlled 12-passage / 6-query benchmark corpus (`labgenius-scientific-retrieval-eval-v1`) spanning Suzuki-Miyaura, Buchwald-Hartwig, CO2 electroreduction, asymmetric hydrogenation, photoredox catalysis, and catalyst poisoning without fabricating experimental results.
- Evaluates `Precision@k`, `Recall@k`, `HitRate@k`, `MRR`, and `nDCG@k` via `POST /api/v1/projects/{project_id}/retrieval/evaluate`.

---

## API Surface
- `GET /api/v1/retrieval/model-info` — Verified model metadata and cache hit/miss telemetry.
- `POST /api/v1/projects/{project_id}/retrieval/index` — Re-segment and embed project chunks with SHA-256 skip caching.
- `POST /api/v1/projects/{project_id}/retrieval/search` — Project-isolated semantic retrieval with metadata filters, source-aware ranking, deduplication, and provenance hydration.
- `POST /api/v1/projects/{project_id}/retrieval/evaluate` — Reproducible retrieval evaluation benchmark report.

---

## Verification Scope Notes
- The Next.js component (`frontend/src/components/retrieval/EvidenceExplorer.tsx`) connects directly to the FastAPI backend APIs.
- Because the AI Studio preview container executes a Node runtime without PyTorch/`sentence-transformers`, the Node sandbox (`/server.ts`) uses a deterministic 384-dim signed feature-hash projection transparently labeled as a preview projection, while the Python backend executes real `BAAI/bge-small-en-v1.5` + `pgvector` HNSW search.
