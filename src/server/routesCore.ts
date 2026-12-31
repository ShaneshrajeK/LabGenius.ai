// src/server/routesCore.ts
// Health, Auth, Projects, Literature (OpenAlex/Crossref), PDF Extraction (pdfjs-dist + Gemini), and Semantic Retrieval.
import crypto from "node:crypto";
import express from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  documentChunks,
  documentJobs,
  extractedFindings,
  papers,
  projectPapers,
  researchProjects,
  researchQuestions,
  type ExperimentSchemaConfig,
} from "../db/schema.ts";
import { appendProjectHistory, getOwnedProject } from "../db/users.ts";
import { requireAuth, type AuthRequest } from "../middleware/auth.ts";
import { cosineSimilarity, embedTexts, extractFindingsFromChunks } from "./gemini.ts";
import { normalizeDoi, searchScientificLiterature } from "./literature.ts";
import { sanitizeHttpUrl, sanitizeLogError } from "./security.ts";

export const coreRouter = express.Router();

// Non-secret health endpoints (no eager startup DB probe)
coreRouter.get("/health/live", (_req, res) => {
  res.json({ data: { status: "live", service: "labgenius-platform" } });
});

coreRouter.get("/health", (_req, res) => {
  res.json({
    data: {
      status: "ok",
      service: "labgenius-platform",
      runtime: "node-express-react",
      version: "1.0.0",
      gemini_configured: Boolean(process.env["GEMINI_API_KEY"]),
    },
  });
});

// Auth identity endpoint
coreRouter.get("/auth/me", requireAuth, (req: AuthRequest, res) => {
  res.json({ data: { user: req.dbUser } });
});

// ---- Research Projects (Module 04) ----
coreRouter.get("/projects", requireAuth, async (req: AuthRequest, res) => {
  try {
    const statusFilter = String(req.query.status ?? "all");
    const rows = await db
      .select()
      .from(researchProjects)
      .where(eq(researchProjects.ownerId, req.dbUser!.id))
      .orderBy(desc(researchProjects.updatedAt));

    const filtered =
      statusFilter === "active" || statusFilter === "archived"
        ? rows.filter((p) => p.status === statusFilter)
        : rows;

    const projectIds = filtered.map((p) => p.id);
    const questions =
      projectIds.length > 0
        ? await db
            .select()
            .from(researchQuestions)
            .where(inArray(researchQuestions.projectId, projectIds))
        : [];

    const data = filtered.map((p) => ({
      ...p,
      questions: questions.filter((q) => q.projectId === p.id),
    }));
    res.json({ data });
  } catch (error) {
    console.error("Failed to list projects:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to load projects." } });
  }
});

coreRouter.post("/projects", requireAuth, async (req: AuthRequest, res) => {
  try {
    const title = String(req.body?.title ?? "").trim();
    if (title.length < 2 || title.length > 160) {
      res.status(400).json({
        error: { code: "INVALID_INPUT", message: "Project title must be 2–160 characters." },
      });
      return;
    }
    const description = String(req.body?.description ?? "").trim();
    const researchObjective = String(req.body?.research_objective ?? "").trim();
    const domain = String(req.body?.domain ?? "general").trim();

    const defaultSchema: ExperimentSchemaConfig = req.body?.experiment_schema ?? {
      independent_variables: [],
      dependent_variables: [],
      constraints: [],
    };

    const [created] = await db
      .insert(researchProjects)
      .values({
        ownerId: req.dbUser!.id,
        title,
        description,
        researchObjective,
        domain,
        status: "active",
        experimentSchema: defaultSchema,
        researchHistory: [
          {
            timestamp: new Date().toISOString(),
            actor_email: req.dbUser!.email,
            action: "project.created",
            summary: `Created project "${title}"`,
          },
        ],
      })
      .returning();

    res.status(201).json({ data: { ...created, questions: [] } });
  } catch (error) {
    console.error("Failed to create project:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to create project." } });
  }
});

coreRouter.patch("/projects/:projectId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const updates: Partial<typeof researchProjects.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (typeof req.body?.title === "string" && req.body.title.trim().length >= 2) {
      updates.title = req.body.title.trim();
    }
    if (typeof req.body?.description === "string") {
      updates.description = req.body.description.trim();
    }
    if (typeof req.body?.research_objective === "string") {
      updates.researchObjective = req.body.research_objective.trim();
    }
    if (req.body?.status === "active" || req.body?.status === "archived") {
      updates.status = req.body.status;
    }
    if (req.body?.experiment_schema && typeof req.body.experiment_schema === "object") {
      updates.experimentSchema = req.body.experiment_schema as ExperimentSchemaConfig;
    }
    const [updated] = await db
      .update(researchProjects)
      .set(updates)
      .where(eq(researchProjects.id, project.id))
      .returning();

    await appendProjectHistory(
      project.id,
      req.dbUser!.id,
      req.dbUser!.email,
      "project.updated",
      `Updated project configuration (${Object.keys(req.body ?? {}).join(", ")})`
    );

    const questions = await db
      .select()
      .from(researchQuestions)
      .where(eq(researchQuestions.projectId, project.id));

    res.json({ data: { ...updated, questions } });
  } catch (error) {
    console.error("Failed to update project:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to update project." } });
  }
});

coreRouter.post("/projects/:projectId/questions", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const questionText = String(req.body?.question_text ?? "").trim();
    if (questionText.length < 5) {
      res.status(400).json({
        error: { code: "INVALID_INPUT", message: "Question must be at least 5 characters." },
      });
      return;
    }
    const priority = ["low", "medium", "high"].includes(String(req.body?.priority))
      ? String(req.body.priority)
      : "medium";
    const [created] = await db
      .insert(researchQuestions)
      .values({ projectId: project.id, questionText, priority })
      .returning();

    await appendProjectHistory(
      project.id,
      req.dbUser!.id,
      req.dbUser!.email,
      "question.added",
      `Added question: "${questionText.slice(0, 60)}"`
    );
    res.status(201).json({ data: created });
  } catch (error) {
    console.error("Failed to add research question:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to add question." } });
  }
});

coreRouter.delete(
  "/projects/:projectId/questions/:questionId",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
      if (!project) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
        return;
      }
      const deleted = await db
        .delete(researchQuestions)
        .where(
          and(
            eq(researchQuestions.id, String(req.params.questionId)),
            eq(researchQuestions.projectId, project.id)
          )
        )
        .returning({ id: researchQuestions.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Question not found." } });
        return;
      }
      res.json({ data: { deleted: true } });
    } catch (error) {
      console.error("Failed to delete question:", sanitizeLogError(error));
      res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to delete question." } });
    }
  }
);

// ---- Literature Discovery (Module 05: OpenAlex & Crossref) ----
coreRouter.post("/literature/search", requireAuth, async (req: AuthRequest, res) => {
  try {
    const query = String(req.body?.query ?? "").trim();
    if (query.length < 2) {
      res.status(400).json({
        error: { code: "INVALID_INPUT", message: "Search query must be at least 2 characters." },
      });
      return;
    }
    const providerRaw = String(req.body?.provider ?? "both");
    const provider =
      providerRaw === "openalex" || providerRaw === "crossref" ? providerRaw : "both";
    const limit = Math.min(25, Math.max(1, Number(req.body?.limit) || 10));
    const result = await searchScientificLiterature(query, provider, limit);
    res.json({ data: result });
  } catch (error) {
    console.error("Literature search error:", sanitizeLogError(error));
    res.status(502).json({
      error: { code: "PROVIDER_ERROR", message: "Literature search failed. Please retry shortly." },
    });
  }
});

coreRouter.get("/projects/:projectId/papers", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const links = await db
      .select({
        linkId: projectPapers.id,
        paperId: papers.id,
        doi: papers.doi,
        title: papers.title,
        authors: papers.authors,
        abstract: papers.abstract,
        journal: papers.journal,
        publicationDate: papers.publicationDate,
        publicationYear: papers.publicationYear,
        sourceProvider: papers.sourceProvider,
        sourceUrl: papers.sourceUrl,
        isOpenAccess: papers.isOpenAccess,
        license: papers.license,
        pdfUrl: papers.pdfUrl,
        filename: projectPapers.filename,
        fileSizeBytes: projectPapers.fileSizeBytes,
        notes: projectPapers.notes,
        createdAt: projectPapers.createdAt,
      })
      .from(projectPapers)
      .innerJoin(papers, eq(projectPapers.paperId, papers.id))
      .where(eq(projectPapers.projectId, project.id))
      .orderBy(desc(projectPapers.createdAt));

    res.json({ data: links });
  } catch (error) {
    console.error("Failed to load project papers:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to load project papers." } });
  }
});

coreRouter.post("/projects/:projectId/papers", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const title = String(req.body?.title ?? "").trim();
    if (!title) {
      res.status(400).json({ error: { code: "INVALID_INPUT", message: "Paper title is required." } });
      return;
    }
    const doi = normalizeDoi(req.body?.doi);

    let paperRow = null;
    if (doi) {
      const existing = await db.select().from(papers).where(eq(papers.doi, doi)).limit(1);
      paperRow = existing[0] ?? null;
    }
    if (!paperRow) {
      const existingProjectPaper = await db
        .select({ paper: papers })
        .from(projectPapers)
        .innerJoin(papers, eq(projectPapers.paperId, papers.id))
        .where(and(eq(projectPapers.projectId, project.id), eq(papers.title, title)))
        .limit(1);
      paperRow = existingProjectPaper[0]?.paper ?? null;
    }
    if (!paperRow) {
      const [inserted] = await db
        .insert(papers)
        .values({
          doi,
          title,
          authors: Array.isArray(req.body?.authors) ? req.body.authors.map(String) : [],
          abstract: req.body?.abstract ? String(req.body.abstract) : null,
          journal: req.body?.journal ? String(req.body.journal) : null,
          publicationDate: req.body?.publication_date ? String(req.body.publication_date) : null,
          publicationYear: req.body?.publication_year ? Number(req.body.publication_year) : null,
          sourceProvider: String(req.body?.source_provider ?? "manual"),
          sourceUrl: sanitizeHttpUrl(req.body?.source_url),
          isOpenAccess: Boolean(req.body?.is_open_access),
          license: req.body?.license ? String(req.body.license) : null,
          pdfUrl: sanitizeHttpUrl(req.body?.pdf_url),
        })
        .returning();
      paperRow = inserted;
    }

    // Prevent duplicate project_papers link and duplicate Abstract chunks
    const existingLinks = await db
      .select()
      .from(projectPapers)
      .where(and(eq(projectPapers.projectId, project.id), eq(projectPapers.paperId, paperRow.id)))
      .limit(1);

    if (existingLinks.length > 0) {
      res.status(200).json({ data: { link: existingLinks[0], paper: paperRow, duplicate: true } });
      return;
    }

    const [link] = await db
      .insert(projectPapers)
      .values({
        projectId: project.id,
        paperId: paperRow.id,
        notes: req.body?.notes ? String(req.body.notes) : null,
        addedByUserId: req.dbUser!.id,
      })
      .returning();

    // Seed abstract as searchable document chunk only if none exists for this paper in this project
    if (paperRow.abstract && paperRow.abstract.length > 20) {
      const existingChunks = await db
        .select({ id: documentChunks.id })
        .from(documentChunks)
        .where(
          and(
            eq(documentChunks.projectId, project.id),
            eq(documentChunks.paperId, paperRow.id),
            eq(documentChunks.sectionTitle, "Abstract")
          )
        )
        .limit(1);
      if (existingChunks.length === 0) {
        await db.insert(documentChunks).values({
          projectId: project.id,
          paperId: paperRow.id,
          pageNum: 1,
          chunkIndex: 0,
          sectionTitle: "Abstract",
          content: paperRow.abstract,
          tokenCount: Math.ceil(paperRow.abstract.split(/\s+/).length * 1.3),
        });
      }
    }

    await appendProjectHistory(
      project.id,
      req.dbUser!.id,
      req.dbUser!.email,
      "paper.linked",
      `Saved paper "${title.slice(0, 60)}"`
    );

    res.status(201).json({ data: { link, paper: paperRow, duplicate: false } });
  } catch (error) {
    console.error("Failed to save paper:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to save paper to project." } });
  }
});

// ---- PDF Upload, Extraction & Findings (Module 06) ----
function chunkTextIntoSections(pages: Array<{ pageNum: number; text: string }>) {
  const chunks: Array<{ page_num: number; chunk_index: number; section_title: string; content: string; token_count: number }> = [];
  let idx = 0;
  for (const p of pages) {
    const clean = p.text.replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const sectionMatch = /\b(Abstract|Introduction|Experimental|Methods|Results|Discussion|Conclusion|Limitations|References)\b/i.exec(clean);
    const section = sectionMatch ? sectionMatch[1] : `Page ${p.pageNum}`;
    const maxLen = 1400;
    for (let pos = 0; pos < clean.length && chunks.length < 40; pos += maxLen - 140) {
      const slice = clean.slice(pos, pos + maxLen).trim();
      if (slice.length < 30) continue;
      chunks.push({
        page_num: p.pageNum,
        chunk_index: idx++,
        section_title: section,
        content: slice,
        token_count: Math.ceil(slice.split(/\s+/).length * 1.3),
      });
    }
  }
  return chunks;
}

coreRouter.post(
  "/projects/:projectId/documents/upload",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
      if (!project) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
        return;
      }
      const filename = String(req.body?.filename ?? "document.pdf").replace(/[^A-Za-z0-9._-]/g, "_");
      const title = String(req.body?.title ?? filename.replace(/\.pdf$/i, "")).trim();
      const doi = normalizeDoi(req.body?.doi);
      const base64Data = String(req.body?.file_base64 ?? "");
      if (!base64Data) {
        res.status(400).json({ error: { code: "INVALID_INPUT", message: "PDF file content is required." } });
        return;
      }
      const buf = Buffer.from(base64Data, "base64");
      if (buf.length > 15 * 1024 * 1024) {
        res.status(413).json({
          error: { code: "FILE_TOO_LARGE", message: "PDF exceeds 15 MB upload cap in this workspace." },
        });
        return;
      }
      if (buf.subarray(0, 5).toString("ascii") !== "%PDF-") {
        res.status(400).json({
          error: { code: "INVALID_PDF", message: "Uploaded file is not a valid PDF document." },
        });
        return;
      }

      const sha256 = crypto.createHash("sha256").update(buf).digest("hex");

      // Deduplicate identical PDF uploads within the same project
      const existingUpload = await db
        .select()
        .from(projectPapers)
        .where(and(eq(projectPapers.projectId, project.id), eq(projectPapers.sha256, sha256)))
        .limit(1);

      if (existingUpload.length > 0) {
        const [existingPaper] = await db
          .select()
          .from(papers)
          .where(eq(papers.id, existingUpload[0].paperId))
          .limit(1);
        const [existingJob] = await db
          .select()
          .from(documentJobs)
          .where(
            and(
              eq(documentJobs.projectId, project.id),
              eq(documentJobs.sha256, sha256)
            )
          )
          .orderBy(desc(documentJobs.createdAt))
          .limit(1);
        if (existingPaper && existingJob) {
          const existingFindings = await db
            .select({ id: extractedFindings.id })
            .from(extractedFindings)
            .where(
              and(
                eq(extractedFindings.projectId, project.id),
                eq(extractedFindings.paperId, existingPaper.id)
              )
            );
          res.status(200).json({
            data: {
              job: existingJob,
              paper: existingPaper,
              findings_count: existingFindings.length,
              duplicate: true,
            },
          });
          return;
        }
      }

      // Parse pages using pdfjs-dist legacy Node build
      const pdfjsLib = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf), useSystemFonts: true });
      const pdfDoc = await loadingTask.promise;
      const pages: Array<{ pageNum: number; text: string }> = [];
      for (let p = 1; p <= Math.min(pdfDoc.numPages, 40); p++) {
        const page = await pdfDoc.getPage(p);
        const content = await page.getTextContent();
        const text = content.items
          .map((item: unknown) => (item && typeof item === "object" && "str" in item ? String((item as { str: string }).str) : ""))
          .join(" ");
        pages.push({ pageNum: p, text });
      }
      const chunks = chunkTextIntoSections(pages);
      if (chunks.length === 0) {
        res.status(422).json({
          error: {
            code: "OCR_UNSUPPORTED",
            message: "No selectable digital text layer found in PDF. Scanned image-only PDFs require OCR before upload.",
          },
        });
        return;
      }

      // Ensure paper record exists
      const [paperRow] = await db
        .insert(papers)
        .values({
          doi: doi ?? null,
          title,
          sourceProvider: "pdf_upload",
          isOpenAccess: false,
        })
        .onConflictDoUpdate({
          target: papers.doi,
          set: { title },
        })
        .returning();

      await db.insert(projectPapers).values({
        projectId: project.id,
        paperId: paperRow.id,
        filename,
        fileSizeBytes: buf.length,
        sha256,
        addedByUserId: req.dbUser!.id,
      });

      const [job] = await db
        .insert(documentJobs)
        .values({
          projectId: project.id,
          paperId: paperRow.id,
          filename,
          sha256,
          fileSizeBytes: buf.length,
          status: "running",
          progressPct: 45,
          checkpoint: { pages_parsed: pages.length, chunks_created: chunks.length },
        })
        .returning();

      // Store chunks durably
      await db.insert(documentChunks).values(
        chunks.map((c) => ({
          projectId: project.id,
          paperId: paperRow.id,
          pageNum: c.page_num,
          chunkIndex: c.chunk_index,
          sectionTitle: c.section_title,
          content: c.content,
          tokenCount: c.token_count,
        }))
      );

      // Extract grounded findings with Gemini
      let createdFindingsCount = 0;
      let geminiError: string | null = null;
      try {
        const extracted = await extractFindingsFromChunks(chunks);
        if (extracted.length > 0) {
          await db.insert(extractedFindings).values(
            extracted.map((f) => ({
              projectId: project.id,
              paperId: paperRow.id,
              jobId: job.id,
              category: f.category,
              pageNum: f.page_num,
              sectionTitle: f.section_title,
              evidenceText: f.evidence_text,
              extractedValue: f.extracted_value,
              unit: f.unit,
              uncertaintyNote: f.uncertainty_note,
              findingText: f.finding_text,
              evidenceType: f.evidence_type,
              isAiInterpretation: f.is_ai_interpretation,
              confidence: f.confidence,
              quoteVerified: f.quote_verified,
            }))
          );
          createdFindingsCount = extracted.length;
        }
      } catch (err) {
        geminiError = err instanceof Error ? sanitizeLogError(err) : "Gemini extraction unavailable.";
        console.error("Gemini PDF extraction failed:", sanitizeLogError(err));
      }

      const [finalJob] = await db
        .update(documentJobs)
        .set({
          status: geminiError ? "failed" : "succeeded",
          progressPct: geminiError ? 50 : 100,
          checkpoint: {
            pages_parsed: pages.length,
            chunks_created: chunks.length,
            findings_count: createdFindingsCount,
          },
          errorDetail: geminiError
            ? { code: "EXTRACTION_ERROR", message: geminiError, retryable: true }
            : null,
          updatedAt: new Date(),
        })
        .where(eq(documentJobs.id, job.id))
        .returning();

      await appendProjectHistory(
        project.id,
        req.dbUser!.id,
        req.dbUser!.email,
        "document.processed",
        `Uploaded "${filename}" (${pages.length} pages, ${createdFindingsCount} findings)`
      );

      res.status(201).json({ data: { job: finalJob, paper: paperRow, findings_count: createdFindingsCount } });
    } catch (error) {
      console.error("PDF processing failed:", sanitizeLogError(error));
      res.status(500).json({
        error: { code: "PDF_PROCESS_ERROR", message: "Unable to process uploaded PDF document." },
      });
    }
  }
);

coreRouter.get("/projects/:projectId/documents/jobs", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const jobs = await db
      .select()
      .from(documentJobs)
      .where(eq(documentJobs.projectId, project.id))
      .orderBy(desc(documentJobs.createdAt));
    res.json({ data: jobs });
  } catch (error) {
    console.error("Failed to list document jobs:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to load document jobs." } });
  }
});

coreRouter.get("/projects/:projectId/findings", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const rows = await db
      .select()
      .from(extractedFindings)
      .where(eq(extractedFindings.projectId, project.id))
      .orderBy(desc(extractedFindings.createdAt));
    res.json({ data: rows });
  } catch (error) {
    console.error("Failed to list findings:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to load findings." } });
  }
});

coreRouter.patch(
  "/projects/:projectId/findings/:findingId/verify",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
      if (!project) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
        return;
      }
      const nextStatus = String(req.body?.verification_status ?? "");
      if (!["approved", "rejected", "pending"].includes(nextStatus)) {
        res.status(400).json({ error: { code: "INVALID_INPUT", message: "Invalid verification status." } });
        return;
      }
      const [updated] = await db
        .update(extractedFindings)
        .set({
          verificationStatus: nextStatus,
          verificationNote: req.body?.verification_note ? String(req.body.verification_note) : null,
        })
        .where(
          and(
            eq(extractedFindings.id, String(req.params.findingId)),
            eq(extractedFindings.projectId, project.id)
          )
        )
        .returning();
      if (!updated) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Finding not found." } });
        return;
      }
      res.json({ data: updated });
    } catch (error) {
      console.error("Failed to verify finding:", sanitizeLogError(error));
      res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to verify finding." } });
    }
  }
);

// ---- Semantic Retrieval & Evidence Engine (Module 07) ----
coreRouter.post("/projects/:projectId/retrieval/index", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const chunks = await db
      .select()
      .from(documentChunks)
      .where(eq(documentChunks.projectId, project.id));

    const unindexed = chunks.filter((c) => !c.embedding || c.embedding.length === 0).slice(0, 25);
    if (unindexed.length === 0) {
      res.json({ data: { indexed_now: 0, total_chunks: chunks.length, model_id: "gemini-embedding-2" } });
      return;
    }

    const vectors = await embedTexts(unindexed.map((c) => c.content));
    for (let i = 0; i < unindexed.length; i++) {
      await db
        .update(documentChunks)
        .set({ embedding: vectors[i], embeddingModel: "gemini-embedding-2" })
        .where(eq(documentChunks.id, unindexed[i].id));
    }

    res.json({
      data: {
        indexed_now: unindexed.length,
        total_chunks: chunks.length,
        model_id: "gemini-embedding-2",
        dimensions: vectors[0]?.length ?? 0,
      },
    });
  } catch (error) {
    const msg = error instanceof Error ? sanitizeLogError(error) : "Embedding service failed.";
    console.error("Semantic indexing failed:", msg);
    res.status(502).json({ error: { code: "EMBEDDING_ERROR", message: msg } });
  }
});

coreRouter.post("/projects/:projectId/retrieval/search", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const query = String(req.body?.query ?? "").trim();
    if (!query) {
      res.status(400).json({ error: { code: "INVALID_INPUT", message: "Search query is required." } });
      return;
    }
    const topK = Math.min(25, Math.max(1, Number(req.body?.top_k) || 8));
    const minSim = Number(req.body?.min_similarity ?? 0.2);
    const sectionFilter = String(req.body?.section ?? "All Sections");

    const chunks = await db
      .select()
      .from(documentChunks)
      .where(eq(documentChunks.projectId, project.id));

    if (chunks.length === 0) {
      res.json({ data: { query, results: [], total_chunks: 0 } });
      return;
    }

    const [queryVec] = await embedTexts([query]);
    const findingsRows = await db
      .select()
      .from(extractedFindings)
      .where(eq(extractedFindings.projectId, project.id));
    const paperRows = await db
      .select({ id: papers.id, title: papers.title, doi: papers.doi, sourceProvider: papers.sourceProvider })
      .from(projectPapers)
      .innerJoin(papers, eq(projectPapers.paperId, papers.id))
      .where(eq(projectPapers.projectId, project.id));
    const paperMap = new Map(paperRows.map((p) => [p.id, p]));

    const queryTokens = new Set(query.toLowerCase().split(/\W+/).filter((t) => t.length > 2));
    const scored = chunks
      .filter((c) => sectionFilter === "All Sections" || c.sectionTitle.toLowerCase().includes(sectionFilter.toLowerCase()))
      .map((c) => {
        const sem = c.embedding && c.embedding.length === queryVec.length
          ? cosineSimilarity(queryVec, c.embedding)
          : 0;
        const cTokens = new Set(c.content.toLowerCase().split(/\W+/));
        let overlap = 0;
        queryTokens.forEach((qt) => {
          if (cTokens.has(qt)) overlap++;
        });
        const lex = queryTokens.size > 0 ? overlap / queryTokens.size : 0;
        const score = Number((sem > 0 ? 0.78 * sem + 0.22 * lex : lex).toFixed(4));
        const pMeta = paperMap.get(c.paperId);
        return {
          chunk_id: c.id,
          paper_id: c.paperId,
          paper_title: pMeta?.title ?? "Untitled paper",
          doi: pMeta?.doi ?? null,
          page_num: c.pageNum,
          section_title: c.sectionTitle,
          content: c.content,
          semantic_score: Number(sem.toFixed(4)),
          lexical_score: Number(lex.toFixed(4)),
          retrieval_score: score,
          has_embedding: Boolean(c.embedding && c.embedding.length > 0),
          linked_findings: findingsRows.filter(
            (f) => f.paperId === c.paperId && f.pageNum === c.pageNum
          ),
        };
      })
      .filter((r) => r.retrieval_score >= minSim)
      .sort((a, b) => b.retrieval_score - a.retrieval_score)
      .slice(0, topK);

    res.json({ data: { query, model_id: "gemini-embedding-2", total_chunks: chunks.length, results: scored } });
  } catch (error) {
    const msg = error instanceof Error ? sanitizeLogError(error) : "Semantic search failed.";
    console.error("Semantic search failed:", msg);
    res.status(502).json({ error: { code: "SEARCH_ERROR", message: msg } });
  }
});
