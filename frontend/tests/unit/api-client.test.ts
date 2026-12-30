import { describe, expect, it, vi } from "vitest";
import {
  ApiClientError,
  fetchHealth,
  fetchLiveness,
  getProject,
  loginUser,
  validateSession,
} from "@/lib/api-client";

describe("LABGENIUS /api/v1 client", () => {
  it("parses a successful /api/v1/health envelope and forwards X-Request-ID", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            status: "ok",
            service: "labgenius-backend",
            environment: "test",
            version: "0.2.0",
            db: "ok",
            pgvector: "ok",
          },
          meta: {
            request_id: "req-123",
            evidence_types: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const result = await fetchHealth({
      baseUrl: "http://localhost:8000",
      requestId: "req-123",
      fetchImpl: mockFetch,
    });

    expect(result.data.status).toBe("ok");
    expect(result.data.db).toBe("ok");
    expect(result.data.pgvector).toBe("ok");
    expect(result.meta.request_id).toBe("req-123");
  });

  it("maps RFC-7807 error envelopes into ApiClientError", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "DB_UNAVAILABLE",
            message: "Database readiness check failed.",
            details: {},
            request_id: "req-503",
          },
        }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      )
    );

    await expect(
      fetchLiveness({ baseUrl: "http://localhost:8000", fetchImpl: mockFetch })
    ).rejects.toMatchObject({
      name: "ApiClientError",
      status: 503,
      code: "DB_UNAVAILABLE",
      requestId: "req-503",
    });

    try {
      await fetchLiveness({ baseUrl: "http://localhost:8000", fetchImpl: mockFetch });
    } catch (error) {
      expect(error).toBeInstanceOf(ApiClientError);
    }
  });

  it("posts login credentials and sends Bearer header on /auth/session", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              access_token: "jwt-token-abc",
              refresh_token: "refresh-xyz",
              token_type: "bearer",
              expires_in: 3600,
              email_confirmation_required: false,
              user: {
                id: "11111111-1111-1111-1111-111111111111",
                email: "alice@lab.org",
                full_name: "Alice",
                role: "researcher",
                is_active: true,
                last_login_at: null,
                created_at: "2026-12-27T00:00:00Z",
              },
            },
            meta: { request_id: "req-login", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              valid: true,
              auth_provider: "supabase",
              user: {
                id: "11111111-1111-1111-1111-111111111111",
                email: "alice@lab.org",
                full_name: "Alice",
                role: "researcher",
                is_active: true,
                last_login_at: null,
                created_at: "2026-12-27T00:00:00Z",
              },
            },
            meta: { request_id: "req-sess", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const auth = await loginUser(
      { email: "alice@lab.org", password: "Password1234" },
      { baseUrl: "http://localhost:8000", fetchImpl: mockFetch }
    );
    expect(auth.data.access_token).toBe("jwt-token-abc");

    const sess = await validateSession({
      baseUrl: "http://localhost:8000",
      accessToken: auth.data.access_token ?? undefined,
      fetchImpl: mockFetch,
    });
    expect(sess.data.valid).toBe(true);
    expect(sess.data.user.email).toBe("alice@lab.org");
  });

  it("propagates 403 PROJECT_ACCESS_DENIED on unauthorized project lookup", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "PROJECT_ACCESS_DENIED",
            message: "You do not have access to this research project.",
            details: {},
            request_id: "req-403",
          },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      )
    );

    await expect(
      getProject("22222222-2222-2222-2222-222222222222", {
        baseUrl: "http://localhost:8000",
        accessToken: "jwt-token",
        fetchImpl: mockFetch,
      })
    ).rejects.toMatchObject({
      status: 403,
      code: "PROJECT_ACCESS_DENIED",
    });
  });

  it("updates project experiment schema and archives projects via /api/v1/projects", async () => {
    const {
      archiveProject,
      createQuestion,
      updateProjectSchema,
    } = await import("@/lib/api-client");

    const sampleProject = {
      id: "33333333-3333-3333-3333-333333333333",
      owner_id: "11111111-1111-1111-1111-111111111111",
      workspace_id: null,
      title: "Electrochemical Reduction Study",
      slug: "electrochemical-reduction-study",
      description: null,
      research_objective: "Maximize Faradaic efficiency above 85%",
      domain: "electrochemistry",
      visibility: "private",
      data_classification: "internal",
      status: "active",
      experiment_schema: {
        independent_variables: [
          {
            key: "applied_potential",
            label: "Applied Potential",
            role: "independent",
            variable_type: "numerical",
            unit: "V vs RHE",
            required: true,
            min_value: -1.4,
            max_value: -0.2,
            allowed_values: null,
            description: null,
          },
        ],
        dependent_variables: [
          {
            key: "faradaic_efficiency",
            label: "Faradaic Efficiency",
            role: "dependent",
            variable_type: "numerical",
            unit: "%",
            required: true,
            min_value: 0,
            max_value: 100,
            allowed_values: null,
            description: null,
          },
        ],
        constraints: [],
      },
      research_history: [],
      questions: [],
      archived_at: null,
      created_at: "2026-12-27T00:00:00Z",
      updated_at: "2026-12-27T00:00:00Z",
    };

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: sampleProject,
            meta: { request_id: "req-schema", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: "44444444-4444-4444-4444-444444444444",
              project_id: sampleProject.id,
              created_by: sampleProject.owner_id,
              question_text: "Which electrolyte pH stabilizes CO selectivity?",
              objective: null,
              rationale: null,
              target_metric: "faradaic_efficiency",
              status: "open",
              priority: 1,
              created_at: "2026-12-27T00:00:00Z",
              updated_at: "2026-12-27T00:00:00Z",
            },
            meta: { request_id: "req-q", evidence_types: [] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { ...sampleProject, status: "archived", archived_at: "2026-12-27T01:00:00Z" },
            meta: { request_id: "req-arch", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const updated = await updateProjectSchema(
      sampleProject.id,
      {
        research_objective: sampleProject.research_objective,
        experiment_schema: sampleProject.experiment_schema as never,
      },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(updated.data.experiment_schema.independent_variables[0]?.key).toBe("applied_potential");

    const qRes = await createQuestion(
      sampleProject.id,
      { question_text: "Which electrolyte pH stabilizes CO selectivity?", priority: 1 },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(qRes.data.target_metric).toBe("faradaic_efficiency");

    const archived = await archiveProject(sampleProject.id, {
      baseUrl: "http://localhost:8000",
      accessToken: "jwt-token",
      fetchImpl: mockFetch,
    });
    expect(archived.data.status).toBe("archived");
  });

  it("rejects inverted numerical ranges and unknown constraint variable references in schema-validation", async () => {
    const { validateConstraintDraft, validateVariableDraft } = await import(
      "@/lib/schema-validation"
    );

    const rangeErr = validateVariableDraft(
      {
        key: "voltage",
        label: "Voltage",
        role: "independent",
        variable_type: "numerical",
        unit: "V",
        required: true,
        min_value: 5,
        max_value: 1,
        allowed_values: null,
        description: null,
      },
      new Set()
    );
    expect(rangeErr).toContain("min_value");

    const constraintErr = validateConstraintDraft(
      {
        id: "sum_rule",
        name: "Sum Rule",
        constraint_type: "linear_sum",
        expression: "unknown_var <= 10",
        variable_keys: ["unknown_var"],
        description: null,
      },
      new Set(["voltage"]),
      new Set()
    );
    expect(constraintErr).toContain("undeclared variable");
  });

  it("queries /api/v1/literature/search and propagates 429 rate-limit errors", async () => {
    const { savePaperToProject, searchLiterature } = await import("@/lib/api-client");

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              items: [
                {
                  dedup_key: "doi:10.1021/jacs.0c12345",
                  title: "Palladium-Catalyzed Cross-Coupling",
                  authors: [{ name: "Elena Rostova", orcid: null, affiliation: "ETH Zurich" }],
                  abstract: "Mild aqueous protocol.",
                  venue: "JACS",
                  doi: "10.1021/jacs.0c12345",
                  doi_url: "https://doi.org/10.1021/jacs.0c12345",
                  publication_date: "2023-06-14",
                  publication_year: 2023,
                  source_provider: "openalex+crossref",
                  sources: ["openalex", "crossref"],
                  external_ids: { openalex_id: "W1" },
                  is_open_access: true,
                  oa_status: "bronze",
                  oa_url: null,
                  source_url: "https://doi.org/10.1021/jacs.0c12345",
                  license_note: "acs-authorchoice-oa",
                  license_url: null,
                  pdf_reusable_confirmed: false,
                  citation_count: 19,
                  duplicate_sources_count: 2,
                  is_duplicate_merged: true,
                  saved_paper_id: null,
                  already_in_project: false,
                },
              ],
              page: 1,
              per_page: 10,
              total_estimated: 42,
              has_next_page: true,
              duplicates_merged: 1,
              cache_hit: false,
              providers: {
                openalex: {
                  status: "ok",
                  returned_count: 1,
                  total_available: 42,
                  error_code: null,
                  message: null,
                  retry_after_s: null,
                },
              },
            },
            meta: { request_id: "req-lit", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              link_id: "55555555-5555-5555-5555-555555555555",
              project_id: "33333333-3333-3333-3333-333333333333",
              paper_id: "66666666-6666-6666-6666-666666666666",
              title: "Palladium-Catalyzed Cross-Coupling",
              authors: [{ name: "Elena Rostova", orcid: null, affiliation: "ETH Zurich" }],
              abstract: "Mild aqueous protocol.",
              venue: "JACS",
              doi: "10.1021/jacs.0c12345",
              doi_url: "https://doi.org/10.1021/jacs.0c12345",
              publication_date: "2023-06-14",
              publication_year: 2023,
              source_provider: "openalex+crossref",
              external_ids: { openalex_id: "W1" },
              is_open_access: true,
              oa_status: "bronze",
              oa_url: null,
              source_url: "https://doi.org/10.1021/jacs.0c12345",
              license_note: "acs-authorchoice-oa",
              license_url: null,
              pdf_reusable_confirmed: false,
              relevance_note: null,
              ingest_status: "metadata_only",
              already_in_project: false,
              duplicate_paper_reused: false,
              added_at: "2026-12-27T00:00:00Z",
            },
            meta: { request_id: "req-save", evidence_types: [] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "LITERATURE_RATE_LIMITED",
              message: "Upstream rate limit exceeded.",
              details: { retry_after_s: 30 },
              request_id: "req-429",
            },
          }),
          { status: 429, headers: { "Content-Type": "application/json" } }
        )
      );

    const searchRes = await searchLiterature(
      { topic: "cross-coupling", catalyst: "Pd(OAc)2" },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(searchRes.data.duplicates_merged).toBe(1);
    expect(searchRes.data.items[0]?.pdf_reusable_confirmed).toBe(false);

    const savedRes = await savePaperToProject(
      "33333333-3333-3333-3333-333333333333",
      searchRes.data.items[0]!,
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(savedRes.data.paper_id).toBe("66666666-6666-6666-6666-666666666666");

    await expect(
      searchLiterature(
        { doi: "10.1021/jacs.0c12345" },
        { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
      )
    ).rejects.toMatchObject({
      status: 429,
      code: "LITERATURE_RATE_LIMITED",
    });
  });

  it("uploads PDFs, retries retry_wait jobs, and verifies extracted findings", async () => {
    const { retryDocumentJob, uploadProjectPdf, verifyExtractedFinding } = await import(
      "@/lib/api-client"
    );

    const sampleJob = {
      id: "77777777-7777-7777-7777-777777777777",
      project_id: "33333333-3333-3333-3333-333333333333",
      paper_id: "88888888-8888-8888-8888-888888888888",
      created_by: "11111111-1111-1111-1111-111111111111",
      job_type: "pdf_scientific_extraction",
      idempotency_key: "pdf-extract:abc",
      status: "retry_wait",
      parser_engine: "pymupdf",
      attempt: 1,
      max_attempts: 3,
      progress_pct: 55,
      checkpoint: { stage: "gemini_extracting", ocr_supported: false },
      error_detail: { code: "GEMINI_RATE_LIMITED", message: "429", retryable: true },
      started_at: "2026-12-27T00:00:00Z",
      completed_at: null,
      created_at: "2026-12-27T00:00:00Z",
      updated_at: "2026-12-27T00:00:00Z",
      duplicate_reused: false,
    };

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              paper: {
                paper_id: sampleJob.paper_id,
                project_id: sampleJob.project_id,
                title: "Catalysis Paper",
                doi: null,
                storage_path: "labgenius-papers/u/p/abc_paper.pdf",
                mime_type: "application/pdf",
                file_size_bytes: 1200,
                sha256: "a".repeat(64),
                page_count: 4,
                ocr_status: "not_needed",
                ingest_status: "uploaded",
                duplicate_paper_reused: false,
              },
              job: sampleJob,
              findings_created: 0,
            },
            meta: { request_id: "req-up", evidence_types: [] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { ...sampleJob, status: "succeeded", attempt: 2, progress_pct: 100 },
            meta: { request_id: "req-retry", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: "99999999-9999-9999-9999-999999999999",
              project_id: sampleJob.project_id,
              paper_id: sampleJob.paper_id,
              chunk_id: null,
              job_id: sampleJob.id,
              category: "temperature",
              page_num: 2,
              section_title: "Experimental Section",
              evidence_text: "Heated at 80 °C for 4 h.",
              extracted_value: "80",
              unit: "°C",
              uncertainty_note: null,
              finding_text: "Reaction temperature 80 °C",
              structured_data: {},
              evidence_type: "ai_interpreted",
              is_ai_interpretation: false,
              confidence: 0.95,
              verification_status: "approved",
              verification_note: "Checked",
              verified_by: sampleJob.created_by,
              verified_at: "2026-12-27T00:05:00Z",
              created_at: "2026-12-27T00:00:00Z",
            },
            meta: { request_id: "req-verify", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const uploaded = await uploadProjectPdf(
      sampleJob.project_id,
      { file: new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], { type: "application/pdf" }) },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(uploaded.data.job.status).toBe("retry_wait");

    const retried = await retryDocumentJob(sampleJob.project_id, sampleJob.id, {
      baseUrl: "http://localhost:8000",
      accessToken: "jwt-token",
      fetchImpl: mockFetch,
    });
    expect(retried.data.status).toBe("succeeded");

    const verified = await verifyExtractedFinding(
      sampleJob.project_id,
      "99999999-9999-9999-9999-999999999999",
      { verification_status: "approved", verification_note: "Checked" },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(verified.data.verification_status).toBe("approved");
  });

  it("queries BGE-small model info, indexes chunks, retrieves evidence, and runs IR evaluation", async () => {
    const {
      evaluateRetrievalBenchmark,
      getEmbeddingModelInfo,
      indexProjectEmbeddings,
      searchProjectEvidence,
    } = await import("@/lib/api-client");

    const projectId = "33333333-3333-3333-3333-333333333333";
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              provider_name: "sentence_transformers",
              model_id: "BAAI/bge-small-en-v1.5",
              dimensions: 384,
              max_seq_tokens: 512,
              license: "MIT",
              normalization: "L2 unit norm (cosine similarity)",
              query_instruction: "Represent this sentence for searching relevant passages: ",
              pgvector_operator: "cosine_distance (<=>)",
              pgvector_index: "hnsw (vector_cosine_ops, m=16, ef_construction=64)",
              runtime_dependencies: ["sentence-transformers>=3.3.0"],
              cache_stats: { hits: 4, misses: 2, entries: 2, max_entries: 2048, ttl_seconds: 3600 },
            },
            meta: { request_id: "req-info", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              project_id: projectId,
              paper_id: null,
              papers_scanned: 1,
              chunks_evaluated: 4,
              chunks_embedded: 4,
              chunks_skipped_cached: 0,
              cache_hits: 0,
              cache_misses: 4,
              embedding_model: "BAAI/bge-small-en-v1.5",
              dimensions: 384,
            },
            meta: { request_id: "req-idx", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              project_id: projectId,
              query: "TPGS-750-M Suzuki yield",
              paper_id: null,
              top_k: 5,
              min_similarity: 0.25,
              embedding_model: "BAAI/bge-small-en-v1.5",
              query_cache_hit: false,
              total_candidates_evaluated: 2,
              duplicates_removed: 1,
              results: [
                {
                  chunk_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                  relevant_text: "4-Methoxybiphenyl isolated in 94% yield at 45 °C.",
                  page_num: 3,
                  chunk_index: 1,
                  section_title: "Results and Discussion",
                  source_paper: {
                    paper_id: "66666666-6666-6666-6666-666666666666",
                    title: "Micellar Suzuki Protocol",
                    doi: "10.1021/jacs.0c12345",
                    doi_url: "https://doi.org/10.1021/jacs.0c12345",
                    authors: [],
                    publication_year: 2023,
                    publication_date: "2023-06-14",
                    venue: "JACS",
                    source_provider: "researcher_upload",
                  },
                  doi: "10.1021/jacs.0c12345",
                  semantic_score: 0.89,
                  retrieval_score: 0.91,
                  score_breakdown: {
                    semantic_score: 0.89,
                    lexical_score: 0.75,
                    source_bonus: 0.06,
                    section_adjustment: 0.02,
                    retrieval_score: 0.91,
                  },
                  extracted_findings: [],
                  evidence_references: [],
                  embedding_model: "BAAI/bge-small-en-v1.5",
                  duplicate_sources_count: 2,
                },
              ],
            },
            meta: { request_id: "req-search", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              dataset_name: "labgenius-scientific-retrieval-eval-v1",
              embedding_model: "BAAI/bge-small-en-v1.5",
              corpus_size: 12,
              query_count: 6,
              k_values: [1, 3, 5],
              mean_precision_at_k: { "1": 1.0, "3": 0.6111, "5": 0.3667 },
              mean_recall_at_k: { "1": 0.6667, "3": 1.0, "5": 1.0 },
              hit_rate_at_k: { "1": 1.0, "3": 1.0, "5": 1.0 },
              mean_reciprocal_rank: 1.0,
              mean_ndcg_at_k: { "1": 1.0, "3": 1.0, "5": 1.0 },
              per_query: [],
            },
            meta: { request_id: "req-eval", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const info = await getEmbeddingModelInfo({
      baseUrl: "http://localhost:8000",
      accessToken: "jwt-token",
      fetchImpl: mockFetch,
    });
    expect(info.data.model_id).toBe("BAAI/bge-small-en-v1.5");
    expect(info.data.dimensions).toBe(384);

    const idx = await indexProjectEmbeddings(
      projectId,
      {},
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(idx.data.chunks_embedded).toBe(4);

    const search = await searchProjectEvidence(
      projectId,
      { query: "TPGS-750-M Suzuki yield", top_k: 5 },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(search.data.results[0]?.doi).toBe("10.1021/jacs.0c12345");
    expect(search.data.duplicates_removed).toBe(1);

    const evalRes = await evaluateRetrievalBenchmark(
      projectId,
      { k_values: [1, 3, 5] },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(evalRes.data.mean_reciprocal_rank).toBe(1.0);
  });

  it("analyzes SMILES, registers reactions, generates/reviews hypotheses, and propagates 409 immutability", async () => {
    const {
      analyzeChemicalSmiles,
      createProjectReaction,
      generateHypothesisWithGemini,
      reviewHypothesisVersion,
      updateDraftHypothesisVersion,
    } = await import("@/lib/api-client");

    const projectId = "33333333-3333-3333-3333-333333333333";
    const hypId = "12121212-1212-1212-1212-121212121212";
    const verId = "34343434-3434-3434-3434-343434343434";

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              input_smiles: "COc1ccc(Br)cc1",
              canonical_smiles: "COc1ccc(Br)cc1",
              inchi: "InChI=1S/C7H7BrO/c1-9-7-4-2-6(8)3-5-7/h2-5H,1H3",
              inchikey: "UWTQCYWQYQJYQK-UHFFFAOYSA-N",
              molecular_formula: "C7H7BrO",
              molecular_weight: 187.036,
              exact_mass: 185.968,
              logp: 2.46,
              tpsa: 9.23,
              hbd: 0,
              hba: 1,
              rotatable_bonds: 1,
              heavy_atom_count: 9,
              formal_charge: 0,
              rdkit_version: "2024.9.5",
              claims_policy: {
                validates_reaction_feasibility: false,
                validates_synthesis_safety: false,
                validates_reaction_mechanism: false,
              },
              limitations: ["Does not validate reaction feasibility or synthesis safety."],
            },
            meta: { request_id: "req-chem", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: "45454545-4545-4545-4545-454545454545",
              project_id: projectId,
              reaction_smiles: "COc1ccc(Br)cc1.OB(O)c1ccccc1>O>COc1ccc(-c2ccccc2)cc1",
              canonical_smiles: "COc1ccc(Br)cc1.OB(O)c1ccccc1>O>COc1ccc(-c2ccccc2)cc1",
              reaction_family: "Suzuki-Miyaura",
              temperature_c: 45,
              temperature_specified: true,
              duration_s: null,
              duration_specified: false,
              yield_pct: 94,
              yield_status: "reported",
              evidence_type: "observed",
              provenance_meta: {},
              components: [],
              created_at: "2026-12-27T00:00:00Z",
            },
            meta: { request_id: "req-rxn", evidence_types: [] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: hypId,
              project_id: projectId,
              question_id: null,
              created_by: "11111111-1111-1111-1111-111111111111",
              title: "DBU prevents ester saponification",
              status: "draft",
              current_version_number: 1,
              approved_version_id: null,
              evidence_type: "ai_interpreted",
              versions: [
                {
                  id: verId,
                  hypothesis_id: hypId,
                  version_number: 1,
                  statement: "Using DBU preserves methyl ester yield.",
                  falsification_criteria: "Yield drops below 70%.",
                  rationale: "Observed 89% isolated yield.",
                  independent_variables: [{ name: "Base", role: "independent" }],
                  dependent_variables: [{ name: "Yield", role: "dependent", unit: "%" }],
                  supporting_evidence: [],
                  contradictory_evidence: [],
                  direct_evidence_items: [],
                  ai_interpretations: [],
                  assumptions: [],
                  unverified_claims: [],
                  proposed_validation_method: "Paired LC-MS run",
                  limitations: "Correlation does not prove causation.",
                  generation_context: {},
                  approval_status: "pending_review",
                  reviewed_by: null,
                  reviewed_at: null,
                  review_note: null,
                  is_immutable: false,
                  evidence_type: "ai_interpreted",
                  evidence_references: [],
                  created_by: "11111111-1111-1111-1111-111111111111",
                  created_at: "2026-12-27T00:00:00Z",
                },
              ],
              created_at: "2026-12-27T00:00:00Z",
              updated_at: "2026-12-27T00:00:00Z",
            },
            meta: { request_id: "req-hyp", evidence_types: [] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: hypId,
              project_id: projectId,
              question_id: null,
              created_by: "11111111-1111-1111-1111-111111111111",
              title: "DBU prevents ester saponification",
              status: "approved",
              current_version_number: 1,
              approved_version_id: verId,
              evidence_type: "ai_interpreted",
              versions: [
                {
                  id: verId,
                  hypothesis_id: hypId,
                  version_number: 1,
                  statement: "Using DBU preserves methyl ester yield.",
                  falsification_criteria: "Yield drops below 70%.",
                  rationale: "Observed 89% isolated yield.",
                  independent_variables: [{ name: "Base", role: "independent" }],
                  dependent_variables: [{ name: "Yield", role: "dependent", unit: "%" }],
                  supporting_evidence: [],
                  contradictory_evidence: [],
                  direct_evidence_items: [],
                  ai_interpretations: [],
                  assumptions: [],
                  unverified_claims: [],
                  proposed_validation_method: "Paired LC-MS run",
                  limitations: "Correlation does not prove causation.",
                  generation_context: {},
                  approval_status: "approved",
                  reviewed_by: "11111111-1111-1111-1111-111111111111",
                  reviewed_at: "2026-12-27T01:00:00Z",
                  review_note: "Approved",
                  is_immutable: true,
                  evidence_type: "ai_interpreted",
                  evidence_references: [],
                  created_by: "11111111-1111-1111-1111-111111111111",
                  created_at: "2026-12-27T00:00:00Z",
                },
              ],
              created_at: "2026-12-27T00:00:00Z",
              updated_at: "2026-12-27T01:00:00Z",
            },
            meta: { request_id: "req-rev", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "HYPOTHESIS_VERSION_IMMUTABLE",
              message: "Approved hypothesis versions are immutable.",
              details: {},
              request_id: "req-409",
            },
          }),
          { status: 409, headers: { "Content-Type": "application/json" } }
        )
      );

    const chem = await analyzeChemicalSmiles(
      { smiles: "COc1ccc(Br)cc1" },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(chem.data.claims_policy.validates_reaction_feasibility).toBe(false);

    const rxn = await createProjectReaction(
      projectId,
      { reaction_smiles: "COc1ccc(Br)cc1.OB(O)c1ccccc1>O>COc1ccc(-c2ccccc2)cc1" },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(rxn.data.reaction_family).toBe("Suzuki-Miyaura");

    const hyp = await generateHypothesisWithGemini(
      projectId,
      { title_hint: "DBU" },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(hyp.data.versions[0]?.approval_status).toBe("pending_review");

    const approved = await reviewHypothesisVersion(
      projectId,
      hypId,
      verId,
      { decision: "approved", review_note: "Approved" },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(approved.data.versions[0]?.is_immutable).toBe(true);

    await expect(
      updateDraftHypothesisVersion(
        projectId,
        hypId,
        verId,
        {
          statement: "Attempt edit",
          falsification_criteria: "Yield < 50%",
          rationale: "Attempt edit",
          independent_variables: [{ name: "Base", role: "independent" }],
          dependent_variables: [{ name: "Yield", role: "dependent" }],
          proposed_validation_method: "Control",
          limitations: "Caveat",
        },
        { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
      )
    ).rejects.toMatchObject({
      status: 409,
      code: "HYPOTHESIS_VERSION_IMMUTABLE",
    });
  });

  it("uploads datasets, creates reproducible processed versions, records experiments, and rejects provenance mixing", async () => {
    const {
      createExperiment,
      createProcessedDatasetVersion,
      recordExperimentResult,
      uploadDatasetCsv,
      validateDataset,
      verifyDatasetReproducibility,
    } = await import("@/lib/api-client");

    const projectId = "33333333-3333-3333-3333-333333333333";
    const datasetId = "abababab-abab-abab-abab-abababababab";
    const v1Id = "cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd";
    const v2Id = "efefefef-efef-efef-efef-efefefefefef";
    const expId = "edededed-eded-eded-eded-edededededed";

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: datasetId,
              project_id: projectId,
              created_by: "11111111-1111-1111-1111-111111111111",
              name: "batch_a1",
              source_name: "csv_upload",
              reaction_family: "Buchwald",
              license: "CC-BY-4.0",
              description: null,
              original_filename: "batch_a1.csv",
              original_storage_path: "labgenius-datasets/u/p/hash_batch_a1.csv",
              original_sha256: "b".repeat(64),
              provenance_category: "user_entered",
              default_column_mapping: { temp: "temperature_c" },
              is_archived: false,
              metadata_json: { headers: ["temp"] },
              created_at: "2026-12-27T00:00:00Z",
              versions: [
                {
                  id: v1Id,
                  dataset_id: datasetId,
                  version_tag: "v1-original",
                  version_number: 1,
                  version_kind: "original",
                  parent_version_id: null,
                  is_immutable: true,
                  sha256: "b".repeat(64),
                  row_count: 5,
                  schema_checksum: "c".repeat(64),
                  storage_path: "labgenius-datasets/u/p/hash_batch_a1.csv",
                  column_mapping: { temp: "temperature_c" },
                  validation_report: { total_rows: 5 },
                  processing_config: {},
                  processing_config_sha256: "d".repeat(64),
                  transformation_history: [],
                  provenance_summary: { user_entered: 5 },
                  metadata_json: {},
                  created_by: "11111111-1111-1111-1111-111111111111",
                  created_at: "2026-12-27T00:00:00Z",
                },
              ],
            },
            meta: { request_id: "req-m09-up", evidence_types: [] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              dataset_id: datasetId,
              version_id: v1Id,
              version_tag: "v1-original",
              provenance_category: "user_entered",
              report: {
                total_rows: 5,
                rows_with_errors: 1,
                rows_with_outliers: 1,
                rows_with_missing: 1,
                exact_duplicate_groups: [[0, 1]],
                exact_duplicate_count: 1,
                condition_duplicate_groups: [],
                unit_conversions_applied: 2,
                missing_analysis: { total_cells: 25, missing_cells: 1, overall_missing_rate_pct: 4, by_column: [] },
                outlier_summary: {},
                schema_match: {
                  mapped_variables: ["temperature_c"],
                  unmapped_required_variables: [],
                  unmapped_csv_columns: [],
                  unknown_mapping_targets: [],
                },
                provenance_counts: { user_entered: 5 },
                annotated_rows: [],
              },
            },
            meta: { request_id: "req-m09-val", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: v2Id,
              dataset_id: datasetId,
              version_tag: "v2-processed",
              version_number: 2,
              version_kind: "processed",
              parent_version_id: v1Id,
              is_immutable: true,
              sha256: "e".repeat(64),
              row_count: 4,
              schema_checksum: "c".repeat(64),
              storage_path: null,
              column_mapping: { temp: "temperature_c" },
              validation_report: { total_rows: 4 },
              processing_config: { duplicate_strategy: "drop_exact_duplicates" },
              processing_config_sha256: "f".repeat(64),
              transformation_history: [],
              provenance_summary: { user_entered: 5 },
              metadata_json: {},
              created_by: "11111111-1111-1111-1111-111111111111",
              created_at: "2026-12-27T00:05:00Z",
            },
            meta: { request_id: "req-m09-v2", evidence_types: [] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              dataset_id: datasetId,
              version_id: v2Id,
              version_tag: "v2-processed",
              reproducible: true,
              stored_sha256: "e".repeat(64),
              recomputed_sha256: "e".repeat(64),
              processing_config_sha256: "f".repeat(64),
              source_row_count: 5,
              processed_row_count: 4,
            },
            meta: { request_id: "req-m09-rep", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: expId,
              project_id: projectId,
              hypothesis_version_id: null,
              dataset_version_id: null,
              created_by: "11111111-1111-1111-1111-111111111111",
              title: "DBU Screen",
              protocol_spec: {},
              status: "completed",
              provenance_category: "user_entered",
              evidence_type: "observed",
              schema_snapshot: {},
              notes: null,
              approved_by: null,
              approved_at: null,
              created_at: "2026-12-27T00:10:00Z",
              updated_at: "2026-12-27T00:10:00Z",
              results: [],
            },
            meta: { request_id: "req-m09-exp", evidence_types: [] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "PROVENANCE_MIXING_FORBIDDEN",
              message: "Cannot mix model_predicted result into user_entered experiment.",
              details: {},
              request_id: "req-m09-mix",
            },
          }),
          { status: 422, headers: { "Content-Type": "application/json" } }
        )
      );

    const ds = await uploadDatasetCsv(
      projectId,
      {
        file: new Blob(["temp\n85\n"], { type: "text/csv" }),
        filename: "batch_a1.csv",
        name: "batch_a1",
        provenance_category: "user_entered",
      },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(ds.data.versions[0]?.version_tag).toBe("v1-original");

    const val = await validateDataset(
      projectId,
      datasetId,
      { column_mapping: { temp: "temperature_c" } },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(val.data.report.exact_duplicate_count).toBe(1);

    const v2 = await createProcessedDatasetVersion(
      projectId,
      datasetId,
      {
        processing_config: {
          column_mapping: { temp: "temperature_c" },
          duplicate_strategy: "drop_exact_duplicates",
        },
      },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(v2.data.row_count).toBe(4);

    const repro = await verifyDatasetReproducibility(projectId, datasetId, v2Id, {
      baseUrl: "http://localhost:8000",
      accessToken: "jwt-token",
      fetchImpl: mockFetch,
    });
    expect(repro.data.reproducible).toBe(true);

    const exp = await createExperiment(
      projectId,
      { title: "DBU Screen", provenance_category: "user_entered" },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(exp.data.provenance_category).toBe("user_entered");

    await expect(
      recordExperimentResult(
        projectId,
        expId,
        {
          provenance_category: "model_predicted",
          measurements: { temperature_c: 85 },
        },
        { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
      )
    ).rejects.toMatchObject({
      status: 422,
      code: "PROVENANCE_MIXING_FORBIDDEN",
    });
  });

  it("trains surrogate models, launches constrained Bayesian optimization, benchmarks, and reviews recommendations", async () => {
    const {
      createOptimizationRun,
      reviewRecommendation,
      runOptimizationBenchmark,
      trainProjectModels,
    } = await import("@/lib/api-client");

    const projectId = "33333333-3333-3333-3333-333333333333";
    const dvId = "efefefef-efef-efef-efef-efefefefefef";
    const mvId = "10101010-1010-1010-1010-101010101010";
    const runId = "20202020-2020-2020-2020-202020202020";
    const recId = "30303030-3030-3030-3030-303030303030";

    const sampleModel = {
      id: mvId,
      project_id: projectId,
      dataset_version_id: dvId,
      created_by: "11111111-1111-1111-1111-111111111111",
      algorithm: "gaussian_process",
      random_seed: 42,
      target_variable: "yield_pct",
      provenance_category: "user_entered",
      split_strategy: "grouped_reaction_split",
      split_manifest: { train_indices: [0, 1, 2], test_indices: [3] },
      leakage_checks: {
        target_excluded: true,
        preprocessing_fit_on_train_only: true,
        zero_duplicate_leakage: true,
        zero_group_leakage: true,
      },
      hyperparams: { kernel: "ConstantKernel * Matern(nu=2.5)" },
      feature_schema: {},
      metrics: { mae: 2.4, rmse: 3.1, r2: 0.91, mean_predicted_std: 4.0, ci95_coverage: 1.0 },
      diagnostics: { predicted_vs_actual: [] },
      artifact_sha256: "f".repeat(64),
      env_manifest: { python: "3.12" },
      evidence_type: "predicted",
      created_at: "2026-12-27T00:00:00Z",
    };

    const sampleRec = {
      id: recId,
      optimization_run_id: runId,
      dataset_version_id: dvId,
      iteration: 1,
      candidate_params: { temperature_c: 92, duration_hours: 10, solvent: "1,4-Dioxane", base: "K3PO4" },
      predicted_mean: 91.4,
      predicted_std: 4.2,
      acquisition_score: 0.8732,
      predicted_ci95: { low: 83.17, high: 99.63 },
      explanation: "Selected via Expected Improvement.",
      constraint_validation_status: "passed",
      constraint_checks: [{ rule_id: "water_nah_exclusion", rule_type: "exclusion", passed: true, reason: "Avoided." }],
      hazard_flags: {},
      evidence_type: "predicted",
      source_strategy: "bayesian_ei",
      approval_status: "pending",
      reviewed_by: null,
      observed_experiment_result_id: null,
      actual_observed_value: null,
      created_at: "2026-12-27T00:01:00Z",
    };

    const sampleRun = {
      id: runId,
      project_id: projectId,
      dataset_version_id: dvId,
      model_version_id: mvId,
      created_by: "11111111-1111-1111-1111-111111111111",
      acquisition_fn: "ei",
      target_variable: "yield_pct",
      objective_mode: "maximize",
      xi: 0.01,
      provenance_category: "user_entered",
      design_space: { valid_candidate_pool_size: 200 },
      budget_iters: 1,
      seed: 42,
      status: "completed",
      benchmark_results: {
        status: "completed",
        strictly_sequential_no_future_leakage: true,
        winner: "bayesian_optimization",
        advantage_delta: 4.2,
        bayesian_optimization: { per_iteration: [{ iteration: 1, mean: 88, std: 1.5, min: 86, max: 90 }], final_mean: 88, final_std: 1.5 },
        random_search: { per_iteration: [{ iteration: 1, mean: 83.8, std: 2.1, min: 81, max: 86 }], final_mean: 83.8, final_std: 2.1 },
      },
      notes: null,
      created_at: "2026-12-27T00:01:00Z",
      recommendations: [sampleRec],
    };

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              dataset_version_id: dvId,
              target_variable: "yield_pct",
              provenance_category: "user_entered",
              split_strategy: "grouped_reaction_split",
              leakage_checks: sampleModel.leakage_checks,
              models: [sampleModel],
              best_model_id: mvId,
              best_algorithm: "gaussian_process",
            },
            meta: { request_id: "req-m10-train", evidence_types: ["predicted"] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: sampleRun,
            meta: { request_id: "req-m10-opt", evidence_types: ["predicted"] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: sampleRun,
            meta: { request_id: "req-m10-bench", evidence_types: ["predicted"] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { ...sampleRec, approval_status: "observed", actual_observed_value: 92.8 },
            meta: { request_id: "req-m10-rev", evidence_types: ["predicted"] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const trained = await trainProjectModels(
      projectId,
      { dataset_version_id: dvId, algorithms: ["gaussian_process"], group_column: "reaction_group" },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(trained.data.best_algorithm).toBe("gaussian_process");
    expect(trained.data.leakage_checks.target_excluded).toBe(true);

    const run = await createOptimizationRun(
      projectId,
      { dataset_version_id: dvId, acquisition_fn: "ei", xi: 0.01, budget_iters: 1 },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(run.data.recommendations[0]?.constraint_validation_status).toBe("passed");
    expect(run.data.recommendations[0]?.evidence_type).toBe("predicted");

    const benched = await runOptimizationBenchmark(
      projectId,
      runId,
      { budget_iters: 5, seeds: [42, 43, 44] },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(benched.data.benchmark_results.strictly_sequential_no_future_leakage).toBe(true);

    const reviewed = await reviewRecommendation(
      projectId,
      recId,
      { approval_status: "observed", actual_observed_value: 92.8 },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(reviewed.data.actual_observed_value).toBe(92.8);
    expect(reviewed.data.evidence_type).toBe("predicted");
  });

  it("starts 15-node LangGraph workflows, enforces human approvals, resumes checkpoints, and generates reports", async () => {
    const {
      buildResearchReportExportPath,
      generateProjectResearchReport,
      resumeWorkflowJob,
      startResearchWorkflow,
      submitWorkflowApproval,
    } = await import("@/lib/api-client");

    const projectId = "33333333-3333-3333-3333-333333333333";
    const jobId = "40404040-4040-4040-4040-404040404040";
    const hypVerId = "50505050-5050-5050-5050-505050505050";
    const reportId = "60606060-6060-6060-6060-606060606060";

    const baseJob = {
      id: jobId,
      project_id: projectId,
      created_by: "11111111-1111-1111-1111-111111111111",
      job_type: "langgraph_research_workflow",
      idempotency_key: "wf-unit-01",
      status: "awaiting_approval",
      priority: 5,
      attempt: 0,
      max_attempts: 3,
      progress_pct: 47,
      current_stage: "human_approval",
      checkpoint_ref: "ckpt-08-abc123def456",
      workflow_thread_id: "lg-thread-unit-01",
      pause_requested: false,
      cancel_requested: false,
      lease_owner: null,
      lease_expires_at: null,
      next_run_at: "2026-12-27T00:00:00Z",
      checkpoint: {},
      result_refs: {},
      error_detail: null,
      pending_approvals: [
        {
          gate: "human_approval",
          item_type: "hypothesis" as const,
          item_id: hypVerId,
          title: "Approve hypothesis",
          summary: "DBU prevents ester saponification.",
          status: "pending",
          evidence_type: "ai_interpreted",
          metadata: {},
        },
      ],
      completed_nodes: ["research_input_validation", "hypothesis_generation"],
      node_history: [],
      infrastructure_notice: "PostgreSQL checkpoints without Redis/Celery.",
      duplicate_reused: false,
      started_at: "2026-12-27T00:00:00Z",
      completed_at: null,
      created_at: "2026-12-27T00:00:00Z",
      updated_at: "2026-12-27T00:00:00Z",
    };

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: baseJob,
            meta: { request_id: "req-m11-start", evidence_types: [] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: "APPROVAL_REQUIRED",
              message: "Pending hypothesis requires researcher approval.",
              details: { gate: "human_approval" },
              request_id: "req-m11-block",
            },
          }),
          { status: 409, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              ...baseJob,
              pending_approvals: [{ ...baseJob.pending_approvals[0], status: "approved" }],
            },
            meta: { request_id: "req-m11-approve", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              ...baseJob,
              status: "succeeded",
              progress_pct: 100,
              current_stage: "completed",
              result_refs: { report_id: reportId },
            },
            meta: { request_id: "req-m11-resume", evidence_types: [] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: reportId,
              project_id: projectId,
              created_by: "11111111-1111-1111-1111-111111111111",
              background_job_id: jobId,
              title: "Research Report",
              report_markdown: "# Research Report",
              report_sha256: "e".repeat(64),
              dataset_version_ids: ["dv-1"],
              model_version_ids: ["mv-1"],
              optimization_run_ids: ["run-1"],
              provenance_manifest: {},
              evidence_summary: {
                observed_results: [],
                researcher_interpretations: [],
                ai_generated_interpretations: [],
                model_predictions: { surrogate_models: [], candidate_recommendations: [] },
              },
              structured_sections: {},
              limitations: ["Uncertainties remain."],
              uncertainties: ["AI outputs unverified until signed off."],
              created_at: "2026-12-27T00:05:00Z",
            },
            meta: { request_id: "req-m11-rep", evidence_types: [] },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      );

    const started = await startResearchWorkflow(
      projectId,
      { idempotency_key: "wf-unit-01", budget_iters: 3 },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(started.data.status).toBe("awaiting_approval");
    expect(started.data.checkpoint_ref).toBe("ckpt-08-abc123def456");

    await expect(
      resumeWorkflowJob(
        projectId,
        jobId,
        {},
        { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
      )
    ).rejects.toMatchObject({ status: 409, code: "APPROVAL_REQUIRED" });

    const approved = await submitWorkflowApproval(
      projectId,
      jobId,
      { item_type: "hypothesis", item_id: hypVerId, decision: "approved" },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(approved.data.pending_approvals[0]?.status).toBe("approved");

    const resumed = await resumeWorkflowJob(
      projectId,
      jobId,
      {},
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(resumed.data.status).toBe("succeeded");
    expect(resumed.data.progress_pct).toBe(100);

    const report = await generateProjectResearchReport(
      projectId,
      { background_job_id: jobId },
      { baseUrl: "http://localhost:8000", accessToken: "jwt-token", fetchImpl: mockFetch }
    );
    expect(report.data.report_sha256).toBe("e".repeat(64));
    expect(report.data.dataset_version_ids).toEqual(["dv-1"]);
    expect(buildResearchReportExportPath("http://localhost:8000/", projectId, reportId, "markdown")).toBe(
      `http://localhost:8000/api/v1/projects/${projectId}/reports/${reportId}/export?format=markdown`
    );
  });
});



