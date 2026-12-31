// src/server/routesLab.ts
// Chemistry, Hypotheses, Datasets, Experiments, Predictive Modeling, Bayesian Optimization, Workflows & Reports.
import express from "express";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  backgroundJobs,
  chemicals,
  datasets,
  datasetVersions,
  experimentResults,
  experiments,
  extractedFindings,
  hypotheses,
  hypothesisVersions,
  modelVersions,
  optimizationRuns,
  projectPapers,
  reactionComponents,
  reactions,
  recommendations,
  researchQuestions,
  researchReports,
} from "../db/schema.ts";
import { appendProjectHistory, getOwnedProject } from "../db/users.ts";
import { requireAuth, type AuthRequest } from "../middleware/auth.ts";
import { analyzeSmilesString } from "./chemistry.ts";
import { parseCsvText, sha256Hex, validateDatasetRows } from "./datasets.ts";
import { generateGroundedHypothesis } from "./gemini.ts";
import { runConstrainedBayesianOptimization, trainAndEvaluateModels } from "./modeling.ts";
import { buildResearchReport, HUMAN_GATE_NODES, WORKFLOW_NODES } from "./workflow.ts";
import { sanitizeLogError } from "./security.ts";

export const labRouter = express.Router();

// ---- Chemical Intelligence (Module 08 Part A) ----
labRouter.get("/projects/:projectId/chemistry", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const chemRows = await db
      .select()
      .from(chemicals)
      .where(eq(chemicals.projectId, project.id))
      .orderBy(desc(chemicals.createdAt));
    const rxnRows = await db
      .select()
      .from(reactions)
      .where(eq(reactions.projectId, project.id))
      .orderBy(desc(reactions.createdAt));
    res.json({ data: { chemicals: chemRows, reactions: rxnRows } });
  } catch (error) {
    console.error("Chemistry fetch failed:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to load chemistry records." } });
  }
});

labRouter.post("/projects/:projectId/chemistry/analyze", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const name = String(req.body?.name ?? "Unnamed Compound").trim();
    const role = String(req.body?.role ?? "reactant").trim();
    const smiles = String(req.body?.smiles ?? "").trim();
    const analysis = analyzeSmilesString(smiles);

    const [saved] = await db
      .insert(chemicals)
      .values({
        projectId: project.id,
        name,
        smiles: analysis.smiles,
        canonicalSmiles: analysis.canonical_smiles,
        inchiKey: analysis.inchi_key,
        molecularFormula: analysis.molecular_formula,
        molecularWeight: analysis.molecular_weight,
        logp: analysis.logp,
        tpsa: analysis.tpsa,
        hbd: analysis.hbd,
        hba: analysis.hba,
        rotatableBonds: analysis.rotatable_bonds,
        role,
        sourceNote: analysis.source_note,
      })
      .returning();

    res.status(201).json({ data: { chemical: saved, limitations_notice: analysis.limitations_notice } });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "SMILES analysis failed.";
    res.status(400).json({ error: { code: "CHEMISTRY_ERROR", message: msg } });
  }
});

labRouter.post("/projects/:projectId/chemistry/reactions", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const name = String(req.body?.name ?? "").trim();
    if (!name) {
      res.status(400).json({ error: { code: "INVALID_INPUT", message: "Reaction name is required." } });
      return;
    }
    const components: Array<{ chemical_id: string; role: string; stoichiometry?: number; unit?: string }> =
      Array.isArray(req.body?.components) ? req.body.components : [];
    const verifiedComponents: typeof components = [];
    for (const c of components) {
      if (!c?.chemical_id) continue;
      const [ownedChem] = await db
        .select({ id: chemicals.id })
        .from(chemicals)
        .where(and(eq(chemicals.id, String(c.chemical_id)), eq(chemicals.projectId, project.id)))
        .limit(1);
      if (!ownedChem) {
        res.status(400).json({
          error: { code: "INVALID_COMPONENT", message: "One or more reaction components do not belong to this project." },
        });
        return;
      }
      verifiedComponents.push(c);
    }
    const [rxn] = await db
      .insert(reactions)
      .values({
        projectId: project.id,
        name,
        reactionFamily: String(req.body?.reaction_family ?? "general"),
        notes: String(req.body?.notes ?? ""),
      })
      .returning();
    for (const c of verifiedComponents) {
      await db.insert(reactionComponents).values({
        reactionId: rxn.id,
        chemicalId: c.chemical_id,
        role: c.role || "reactant",
        stoichiometry: c.stoichiometry ?? null,
        unit: c.unit ?? null,
      });
    }
    res.status(201).json({ data: rxn });
  } catch (error) {
    console.error("Reaction creation failed:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to create reaction." } });
  }
});

// ---- Hypotheses (Module 08 Part B) ----
labRouter.get("/projects/:projectId/hypotheses", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const hyps = await db
      .select()
      .from(hypotheses)
      .where(eq(hypotheses.projectId, project.id))
      .orderBy(desc(hypotheses.createdAt));

    const results = [];
    for (const h of hyps) {
      const vers = await db
        .select()
        .from(hypothesisVersions)
        .where(eq(hypothesisVersions.hypothesisId, h.id))
        .orderBy(desc(hypothesisVersions.versionNumber));
      results.push({ ...h, versions: vers });
    }
    res.json({ data: results });
  } catch (error) {
    console.error("Failed to load hypotheses:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to load hypotheses." } });
  }
});

labRouter.post("/projects/:projectId/hypotheses/generate", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const questionText = String(req.body?.question_text ?? project.researchObjective ?? project.title).trim();
    const findings = await db
      .select()
      .from(extractedFindings)
      .where(
        and(
          eq(extractedFindings.projectId, project.id),
          eq(extractedFindings.verificationStatus, "approved")
        )
      );
    const chemRows = await db
      .select()
      .from(chemicals)
      .where(eq(chemicals.projectId, project.id));

    const schemaSummary = [
      ...project.experimentSchema.independent_variables.map((v) => `IV:${v.key}(${v.variable_type})`),
      ...project.experimentSchema.dependent_variables.map((v) => `DV:${v.key}(${v.variable_type})`),
    ].join(", ") || "Not configured yet";

    const draft = await generateGroundedHypothesis({
      projectTitle: project.title,
      researchObjective: project.researchObjective,
      researchQuestion: questionText,
      schemaSummary,
      approvedFindings: findings.map((f) => ({
        id: f.id,
        category: f.category,
        findingText: f.findingText,
        pageNum: f.pageNum,
      })),
      chemicals: chemRows.map((c) => ({
        name: c.name,
        smiles: c.smiles,
        molecularWeight: c.molecularWeight,
        logp: c.logp,
      })),
      constraintsSummary:
        project.experimentSchema.constraints.map((c) => c.label).join("; ") || "None declared",
    });

    let validQuestionId: string | null = null;
    if (req.body?.question_id) {
      const [qRow] = await db
        .select({ id: researchQuestions.id })
        .from(researchQuestions)
        .where(
          and(
            eq(researchQuestions.id, String(req.body.question_id)),
            eq(researchQuestions.projectId, project.id)
          )
        )
        .limit(1);
      if (qRow) validQuestionId = qRow.id;
    }

    const [hyp] = await db
      .insert(hypotheses)
      .values({
        projectId: project.id,
        questionId: validQuestionId,
        title: draft.title,
        status: "draft",
        currentVersion: 1,
        createdByUserId: req.dbUser!.id,
      })
      .returning();

    const [ver] = await db
      .insert(hypothesisVersions)
      .values({
        hypothesisId: hyp.id,
        versionNumber: 1,
        statement: draft.statement,
        scientificRationale: draft.scientific_rationale,
        independentVariables: draft.independent_variables,
        dependentVariables: draft.dependent_variables,
        supportingEvidence: draft.supporting_evidence,
        contradictoryEvidence: draft.contradictory_evidence,
        assumptions: draft.assumptions,
        limitations: draft.limitations,
        testPlan: draft.test_plan,
        confidenceScore: draft.confidence_score,
        approvalStatus: "draft",
        isImmutable: false,
      })
      .returning();

    await appendProjectHistory(
      project.id,
      req.dbUser!.id,
      req.dbUser!.email,
      "hypothesis.generated",
      `Generated hypothesis "${hyp.title}"`
    );

    res.status(201).json({ data: { ...hyp, versions: [ver] } });
  } catch (error) {
    const msg = error instanceof Error ? sanitizeLogError(error) : "Hypothesis generation failed.";
    console.error("Hypothesis generation failed:", msg);
    res.status(502).json({ error: { code: "GEMINI_ERROR", message: msg } });
  }
});

labRouter.post(
  "/projects/:projectId/hypotheses/:hypothesisId/versions/:versionId/review",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
      if (!project) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
        return;
      }
      const decision = String(req.body?.decision ?? "");
      if (!["approved", "rejected"].includes(decision)) {
        res.status(400).json({ error: { code: "INVALID_INPUT", message: "Decision must be approved or rejected." } });
        return;
      }
      const hypothesisId = String(req.params.hypothesisId);
      const [ownedHyp] = await db
        .select({ id: hypotheses.id })
        .from(hypotheses)
        .where(and(eq(hypotheses.id, hypothesisId), eq(hypotheses.projectId, project.id)))
        .limit(1);
      if (!ownedHyp) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Hypothesis not found." } });
        return;
      }
      const [ver] = await db
        .select()
        .from(hypothesisVersions)
        .where(
          and(
            eq(hypothesisVersions.id, String(req.params.versionId)),
            eq(hypothesisVersions.hypothesisId, ownedHyp.id)
          )
        )
        .limit(1);
      if (!ver) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Hypothesis version not found." } });
        return;
      }
      if (ver.isImmutable) {
        res.status(409).json({
          error: { code: "IMMUTABLE_VERSION", message: "Reviewed hypothesis versions cannot be altered." },
        });
        return;
      }
      const [updatedVer] = await db
        .update(hypothesisVersions)
        .set({
          approvalStatus: decision,
          reviewerNote: req.body?.reviewer_note ? String(req.body.reviewer_note) : null,
          isImmutable: true,
        })
        .where(eq(hypothesisVersions.id, ver.id))
        .returning();

      await db
        .update(hypotheses)
        .set({ status: decision, updatedAt: new Date() })
        .where(and(eq(hypotheses.id, ownedHyp.id), eq(hypotheses.projectId, project.id)));

      res.json({ data: updatedVer });
    } catch (error) {
      console.error("Hypothesis review failed:", sanitizeLogError(error));
      res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to record hypothesis review." } });
    }
  }
);

// ---- Datasets & Experiments (Module 09) ----
labRouter.get("/projects/:projectId/datasets", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const dsRows = await db
      .select()
      .from(datasets)
      .where(eq(datasets.projectId, project.id))
      .orderBy(desc(datasets.createdAt));

    const results = [];
    for (const d of dsRows) {
      const vers = await db
        .select()
        .from(datasetVersions)
        .where(eq(datasetVersions.datasetId, d.id))
        .orderBy(desc(datasetVersions.versionNumber));
      results.push({ ...d, originalCsv: undefined, versions: vers });
    }
    res.json({ data: results });
  } catch (error) {
    console.error("Failed to list datasets:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to load datasets." } });
  }
});

labRouter.post("/projects/:projectId/datasets/upload", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const csvText = String(req.body?.csv_text ?? "");
    const name = String(req.body?.name ?? "Uploaded Dataset").trim();
    const filename = String(req.body?.filename ?? "dataset.csv").replace(/[^A-Za-z0-9._-]/g, "_");
    const provenance = String(req.body?.provenance_category ?? "user_entered");
    if (!csvText || Buffer.byteLength(csvText, "utf8") > 5 * 1024 * 1024) {
      res.status(400).json({ error: { code: "INVALID_INPUT", message: "Provide valid CSV text (max 5 MB)." } });
      return;
    }

    const { rows } = parseCsvText(csvText);
    const sha = sha256Hex(csvText);
    const report = validateDatasetRows(rows, project.experimentSchema);

    const [ds] = await db
      .insert(datasets)
      .values({
        projectId: project.id,
        name,
        description: String(req.body?.description ?? ""),
        reactionFamily: String(req.body?.reaction_family ?? ""),
        provenanceCategory: provenance,
        originalFilename: filename,
        originalCsv: csvText,
        originalSha256: sha,
        createdByUserId: req.dbUser!.id,
      })
      .returning();

    const [ver] = await db
      .insert(datasetVersions)
      .values({
        datasetId: ds.id,
        projectId: project.id,
        versionNumber: 1,
        isOriginal: true,
        rows,
        rowCount: rows.length,
        columnMapping: {},
        processingConfig: { strategy: "immutable_original" },
        validationReport: report as unknown as Record<string, unknown>,
        dataSha256: sha,
        notes: "Immutable original upload preserved without modification.",
      })
      .returning();

    await appendProjectHistory(
      project.id,
      req.dbUser!.id,
      req.dbUser!.email,
      "dataset.uploaded",
      `Uploaded dataset "${name}" (${rows.length} rows, ${provenance})`
    );

    res.status(201).json({ data: { ...ds, originalCsv: undefined, versions: [ver] } });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "CSV upload failed.";
    res.status(400).json({ error: { code: "CSV_ERROR", message: msg } });
  }
});

labRouter.post(
  "/projects/:projectId/datasets/:datasetId/versions",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
      if (!project) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
        return;
      }
      const [ds] = await db
        .select()
        .from(datasets)
        .where(and(eq(datasets.id, String(req.params.datasetId)), eq(datasets.projectId, project.id)))
        .limit(1);
      if (!ds) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Dataset not found." } });
        return;
      }
      const existingVers = await db
        .select()
        .from(datasetVersions)
        .where(eq(datasetVersions.datasetId, ds.id))
        .orderBy(desc(datasetVersions.versionNumber));
      const baseVer = existingVers.find((v) => v.isOriginal) ?? existingVers[0];
      if (!baseVer) {
        res.status(400).json({ error: { code: "NO_BASE_VERSION", message: "Original dataset version missing." } });
        return;
      }

      const excludedRows = new Set<number>(
        Array.isArray(req.body?.excluded_row_indices) ? req.body.excluded_row_indices.map(Number) : []
      );
      const filteredRows = baseVer.rows.filter((r) => !excludedRows.has(Number(r.__row_index)));
      const report = validateDatasetRows(filteredRows, project.experimentSchema, req.body?.column_mapping ?? {});
      const dataSha = sha256Hex(JSON.stringify(filteredRows));

      const [nextVer] = await db
        .insert(datasetVersions)
        .values({
          datasetId: ds.id,
          projectId: project.id,
          versionNumber: (existingVers[0]?.versionNumber ?? 1) + 1,
          isOriginal: false,
          rows: filteredRows,
          rowCount: filteredRows.length,
          columnMapping: req.body?.column_mapping ?? {},
          processingConfig: {
            missing_strategy: req.body?.missing_strategy ?? "keep_and_flag",
            outlier_strategy: req.body?.outlier_strategy ?? "keep_and_flag",
            duplicate_strategy: req.body?.duplicate_strategy ?? "keep_all",
            excluded_row_indices: [...excludedRows],
          },
          validationReport: report as unknown as Record<string, unknown>,
          dataSha256: dataSha,
          notes: String(req.body?.notes ?? "Researcher-curated processed version."),
        })
        .returning();

      res.status(201).json({ data: nextVer });
    } catch (error) {
      console.error("Dataset version creation failed:", sanitizeLogError(error));
      res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to create dataset version." } });
    }
  }
);

labRouter.get("/projects/:projectId/experiments", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const expRows = await db
      .select()
      .from(experiments)
      .where(eq(experiments.projectId, project.id))
      .orderBy(desc(experiments.createdAt));
    const resRows = await db
      .select()
      .from(experimentResults)
      .where(eq(experimentResults.projectId, project.id))
      .orderBy(desc(experimentResults.recordedAt));

    res.json({
      data: expRows.map((e) => ({
        ...e,
        results: resRows.filter((r) => r.experimentId === e.id),
      })),
    });
  } catch (error) {
    console.error("Failed to list experiments:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to load experiments." } });
  }
});

labRouter.post("/projects/:projectId/experiments", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const title = String(req.body?.title ?? "").trim();
    if (!title) {
      res.status(400).json({ error: { code: "INVALID_INPUT", message: "Experiment title is required." } });
      return;
    }
    const [exp] = await db
      .insert(experiments)
      .values({
        projectId: project.id,
        title,
        provenanceCategory: String(req.body?.provenance_category ?? "user_entered"),
        parameters: req.body?.parameters ?? {},
        notes: String(req.body?.notes ?? ""),
        sourceRef: req.body?.source_ref ? String(req.body.source_ref) : null,
        createdByUserId: req.dbUser!.id,
      })
      .returning();

    const rawObs = req.body?.observed_value;
    const hasObs =
      rawObs !== undefined &&
      rawObs !== null &&
      String(rawObs).trim() !== "" &&
      Number.isFinite(Number(rawObs));

    const results = [];
    if (hasObs) {
      const [resRow] = await db
        .insert(experimentResults)
        .values({
          experimentId: exp.id,
          projectId: project.id,
          assayType: String(req.body?.assay_type ?? "HPLC"),
          targetVariable: String(req.body?.target_variable ?? "yield"),
          observedValue: Number(rawObs),
          unit: String(req.body?.unit ?? "%"),
          provenanceCategory: String(req.body?.provenance_category ?? "user_entered"),
          notes: String(req.body?.notes ?? ""),
        })
        .returning();
      results.push(resRow);
    }

    res.status(201).json({ data: { ...exp, results } });
  } catch (error) {
    console.error("Failed to create experiment:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to record experiment." } });
  }
});

// ---- Predictive Modeling & Bayesian Optimization (Module 10) ----
labRouter.get("/projects/:projectId/modeling/workspace", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const models = await db
      .select()
      .from(modelVersions)
      .where(eq(modelVersions.projectId, project.id))
      .orderBy(desc(modelVersions.createdAt));
    const runs = await db
      .select()
      .from(optimizationRuns)
      .where(eq(optimizationRuns.projectId, project.id))
      .orderBy(desc(optimizationRuns.createdAt));
    const recs = await db
      .select()
      .from(recommendations)
      .where(eq(recommendations.projectId, project.id))
      .orderBy(recommendations.iteration);

    res.json({
      data: {
        models,
        runs: runs.map((r) => ({
          ...r,
          recommendations: recs.filter((rec) => rec.optimizationRunId === r.id),
        })),
      },
    });
  } catch (error) {
    console.error("Failed to load modeling workspace:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to load modeling workspace." } });
  }
});

labRouter.post("/projects/:projectId/models/train", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const versionId = String(req.body?.dataset_version_id ?? "").trim();
    if (!versionId) {
      res.status(400).json({ error: { code: "INVALID_INPUT", message: "dataset_version_id is required." } });
      return;
    }
    const targetColumn = String(req.body?.target_column ?? "").trim();
    const featureColumns: string[] = Array.isArray(req.body?.feature_columns)
      ? req.body.feature_columns.map(String)
      : [];
    const seed = Number(req.body?.random_seed) || 42;

    const [ver] = await db
      .select()
      .from(datasetVersions)
      .where(and(eq(datasetVersions.id, versionId), eq(datasetVersions.projectId, project.id)))
      .limit(1);
    if (!ver) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Dataset version not found." } });
      return;
    }
    const numericFeatures = featureColumns.length > 0
      ? featureColumns
      : Object.keys(ver.rows[0] ?? {}).filter(
          (k) => k !== "__row_index" && k !== targetColumn && Number.isFinite(Number(ver.rows[0]?.[k]))
        );

    const trained = trainAndEvaluateModels(ver.rows, targetColumn, numericFeatures, seed);
    const savedModels = [];
    for (const m of trained) {
      const [row] = await db
        .insert(modelVersions)
        .values({
          projectId: project.id,
          datasetVersionId: ver.id,
          algorithm: m.algorithm,
          targetColumn,
          featureColumns: numericFeatures,
          hyperparameters: m.hyperparameters,
          randomSeed: seed,
          metrics: m.metrics,
          predictionsPreview: m.predictions_preview,
          trainingMetadata: { trained_at: new Date().toISOString(), source_sha256: ver.dataSha256 },
        })
        .returning();
      savedModels.push(row);
    }

    await appendProjectHistory(
      project.id,
      req.dbUser!.id,
      req.dbUser!.email,
      "models.trained",
      `Trained Dummy, RandomForest, and GaussianProcess on target "${targetColumn}"`
    );
    res.status(201).json({ data: savedModels });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Model training failed.";
    res.status(400).json({ error: { code: "MODELING_ERROR", message: msg } });
  }
});

labRouter.post("/projects/:projectId/optimization/runs", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const versionId = String(req.body?.dataset_version_id ?? "").trim();
    if (!versionId) {
      res.status(400).json({ error: { code: "INVALID_INPUT", message: "dataset_version_id is required." } });
      return;
    }
    const targetColumn = String(req.body?.target_column ?? "").trim();
    const featureColumns: string[] = Array.isArray(req.body?.feature_columns)
      ? req.body.feature_columns.map(String)
      : [];
    const objectiveMode = req.body?.objective_mode === "minimize" ? "minimize" : "maximize";
    const acq = req.body?.acquisition_function === "UCB" ? "UCB" : "EI";
    const xi = Number(req.body?.xi ?? 0.01);
    const budget = Math.min(10, Math.max(1, Number(req.body?.budget_iterations) || 5));
    const seed = Number(req.body?.random_seed) || 42;

    const [ver] = await db
      .select()
      .from(datasetVersions)
      .where(and(eq(datasetVersions.id, versionId), eq(datasetVersions.projectId, project.id)))
      .limit(1);
    if (!ver) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Dataset version not found." } });
      return;
    }
    const numericFeatures = featureColumns.length > 0
      ? featureColumns
      : Object.keys(ver.rows[0] ?? {}).filter(
          (k) => k !== "__row_index" && k !== targetColumn && Number.isFinite(Number(ver.rows[0]?.[k]))
        );

    const opt = runConstrainedBayesianOptimization({
      rows: ver.rows,
      targetColumn,
      featureColumns: numericFeatures,
      schema: project.experimentSchema,
      objectiveMode,
      acquisitionFunction: acq,
      xi,
      budgetIterations: budget,
      seed,
    });

    const [runRow] = await db
      .insert(optimizationRuns)
      .values({
        projectId: project.id,
        datasetVersionId: ver.id,
        modelVersionId: req.body?.model_version_id ? String(req.body.model_version_id) : null,
        objectiveMode,
        acquisitionFunction: acq,
        xi,
        budgetIterations: budget,
        randomSeed: seed,
        status: "completed",
        benchmarkReport: opt.benchmark_report,
      })
      .returning();

    const savedRecs = [];
    for (const r of opt.recommendations) {
      const [rec] = await db
        .insert(recommendations)
        .values({
          optimizationRunId: runRow.id,
          projectId: project.id,
          iteration: r.iteration,
          candidateParameters: r.candidate_parameters,
          predictedMean: r.predicted_mean,
          predictedStd: r.predicted_std,
          acquisitionScore: r.acquisition_score,
          evidenceType: "model_predicted",
          reviewStatus: "pending",
        })
        .returning();
      savedRecs.push(rec);
    }

    await appendProjectHistory(
      project.id,
      req.dbUser!.id,
      req.dbUser!.email,
      "optimization.completed",
      `Completed ${acq} Bayesian optimization (${savedRecs.length} recommendations)`
    );

    res.status(201).json({ data: { ...runRow, recommendations: savedRecs } });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Optimization run failed.";
    res.status(400).json({ error: { code: "OPT_ERROR", message: msg } });
  }
});

labRouter.patch(
  "/projects/:projectId/recommendations/:recId/review",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
      if (!project) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
        return;
      }
      const reviewStatus = ["approved", "rejected", "observed", "pending"].includes(
        String(req.body?.review_status)
      )
        ? String(req.body.review_status)
        : "observed";

      const rawObserved = req.body?.actual_observed_value;
      const observed =
        rawObserved !== undefined &&
        rawObserved !== null &&
        String(rawObserved).trim() !== "" &&
        Number.isFinite(Number(rawObserved))
          ? Number(rawObserved)
          : null;

      const [updated] = await db
        .update(recommendations)
        .set({
          reviewStatus,
          actualObservedValue: observed,
          reviewerNote: req.body?.reviewer_note ? String(req.body.reviewer_note) : null,
        })
        .where(
          and(
            eq(recommendations.id, String(req.params.recId)),
            eq(recommendations.projectId, project.id)
          )
        )
        .returning();

      if (!updated) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Recommendation not found." } });
        return;
      }
      res.json({ data: updated });
    } catch (error) {
      console.error("Recommendation review failed:", sanitizeLogError(error));
      res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to update recommendation." } });
    }
  }
);

// ---- Workflows & Research Reports (Module 11) ----
labRouter.get("/projects/:projectId/workflows", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const jobs = await db
      .select()
      .from(backgroundJobs)
      .where(eq(backgroundJobs.projectId, project.id))
      .orderBy(desc(backgroundJobs.createdAt));
    res.json({ data: jobs });
  } catch (error) {
    console.error("Failed to list workflows:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to load workflow jobs." } });
  }
});

labRouter.post("/projects/:projectId/workflows/start", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const idempotencyKey =
      String(req.body?.idempotency_key ?? "").trim() ||
      `wf-${project.id.slice(0, 8)}-${Date.now()}`;

    const [existingJob] = await db
      .select()
      .from(backgroundJobs)
      .where(
        and(
          eq(backgroundJobs.projectId, project.id),
          eq(backgroundJobs.idempotencyKey, idempotencyKey)
        )
      )
      .limit(1);
    if (existingJob) {
      res.status(200).json({ data: existingJob });
      return;
    }

    const history = WORKFLOW_NODES.slice(0, 5).map((node, idx) => ({
      node,
      status: idx < 4 ? "completed" : "awaiting_approval",
      timestamp: new Date().toISOString(),
    }));

    const [job] = await db
      .insert(backgroundJobs)
      .values({
        projectId: project.id,
        jobType: "research_workflow",
        idempotencyKey,
        status: "awaiting_approval",
        currentNode: WORKFLOW_NODES[4],
        progressPct: Math.round((4 / WORKFLOW_NODES.length) * 100),
        checkpointHistory: history,
        pendingApprovals: [
          {
            gate_id: `gate-${WORKFLOW_NODES[4]}`,
            node: WORKFLOW_NODES[4],
            prompt: "Confirm extracted literature evidence before advancing to hypothesis context construction.",
            status: "pending",
          },
        ],
      })
      .returning();

    res.status(201).json({ data: job });
  } catch (error) {
    console.error("Failed to start workflow:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to start workflow." } });
  }
});

labRouter.post(
  "/projects/:projectId/workflows/:jobId/action",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
      if (!project) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
        return;
      }
      const [job] = await db
        .select()
        .from(backgroundJobs)
        .where(and(eq(backgroundJobs.id, String(req.params.jobId)), eq(backgroundJobs.projectId, project.id)))
        .limit(1);
      if (!job) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Workflow job not found." } });
        return;
      }

      const action = String(req.body?.action ?? "");
      if (job.status === "succeeded" || job.status === "cancelled") {
        res.status(409).json({
          error: { code: "TERMINAL_STATE", message: `Workflow is already ${job.status} and cannot be modified.` },
        });
        return;
      }
      let status = job.status;
      let currentNode = job.currentNode;
      let progressPct = job.progressPct;
      const history = [...(job.checkpointHistory ?? [])];
      let approvals = [...(job.pendingApprovals ?? [])];

      if (action === "pause") {
        status = "paused";
      } else if (action === "cancel") {
        status = "cancelled";
        approvals = [];
      } else if (action === "approve" || action === "resume" || action === "retry") {
        let idx = (WORKFLOW_NODES as readonly string[]).indexOf(currentNode);
        if (idx < 0) idx = 0;
        history.push({
          node: currentNode,
          status: action === "approve" ? "approved" : "completed",
          timestamp: new Date().toISOString(),
          note: req.body?.note ? String(req.body.note) : undefined,
        });
        approvals = [];
        idx++;
        while (idx < WORKFLOW_NODES.length) {
          const nextNode = WORKFLOW_NODES[idx];
          if (HUMAN_GATE_NODES.has(nextNode)) {
            currentNode = nextNode;
            status = "awaiting_approval";
            progressPct = Math.round((idx / WORKFLOW_NODES.length) * 100);
            approvals = [
              {
                gate_id: `gate-${nextNode}`,
                node: nextNode,
                prompt: `Human review required at "${nextNode.replace(/_/g, " ")}" before proceeding.`,
                status: "pending",
              },
            ];
            break;
          }
          history.push({
            node: nextNode,
            status: "completed",
            timestamp: new Date().toISOString(),
          });
          idx++;
        }
        if (idx >= WORKFLOW_NODES.length) {
          currentNode = WORKFLOW_NODES[WORKFLOW_NODES.length - 1];
          status = "succeeded";
          progressPct = 100;
        }
      }

      const [updated] = await db
        .update(backgroundJobs)
        .set({
          status,
          currentNode,
          progressPct,
          checkpointHistory: history,
          pendingApprovals: approvals,
          updatedAt: new Date(),
        })
        .where(eq(backgroundJobs.id, job.id))
        .returning();

      res.json({ data: updated });
    } catch (error) {
      console.error("Workflow action failed:", sanitizeLogError(error));
      res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to execute workflow action." } });
    }
  }
);

labRouter.get("/projects/:projectId/reports", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const reps = await db
      .select()
      .from(researchReports)
      .where(eq(researchReports.projectId, project.id))
      .orderBy(desc(researchReports.createdAt));
    res.json({ data: reps });
  } catch (error) {
    console.error("Failed to list reports:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to load research reports." } });
  }
});

labRouter.post("/projects/:projectId/reports/generate", requireAuth, async (req: AuthRequest, res) => {
  try {
    const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
    if (!project) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
      return;
    }
    const [qs, pp, af, hy, ds, dv, mv, recs] = await Promise.all([
      db.select().from(researchQuestions).where(eq(researchQuestions.projectId, project.id)),
      db.select().from(projectPapers).where(eq(projectPapers.projectId, project.id)),
      db
        .select()
        .from(extractedFindings)
        .where(
          and(
            eq(extractedFindings.projectId, project.id),
            eq(extractedFindings.verificationStatus, "approved")
          )
        ),
      db.select().from(hypotheses).where(eq(hypotheses.projectId, project.id)),
      db.select().from(datasets).where(eq(datasets.projectId, project.id)),
      db
        .select()
        .from(datasetVersions)
        .where(eq(datasetVersions.projectId, project.id))
        .orderBy(desc(datasetVersions.versionNumber)),
      db.select().from(modelVersions).where(eq(modelVersions.projectId, project.id)),
      db.select().from(recommendations).where(eq(recommendations.projectId, project.id)),
    ]);

    const title =
      String(req.body?.title ?? "").trim() ||
      `${project.title} — Research Audit Report`;
    const built = buildResearchReport({
      title,
      projectTitle: project.title,
      objective: project.researchObjective,
      questions: qs.map((q) => q.questionText),
      papersCount: pp.length,
      approvedFindings: af.map((f) => ({
        category: f.category,
        findingText: f.findingText,
        pageNum: f.pageNum,
      })),
      hypotheses: hy.map((h) => ({ title: h.title, status: h.status })),
      datasets: ds.map((d) => ({
        name: d.name,
        provenanceCategory: d.provenanceCategory,
        rowCount: dv.find((v) => v.datasetId === d.id)?.rowCount ?? 0,
      })),
      models: mv.map((m) => ({
        algorithm: m.algorithm,
        mae: m.metrics.mae,
        rmse: m.metrics.rmse,
        r2: m.metrics.r2,
      })),
      recommendations: recs.map((r) => ({
        iteration: r.iteration,
        predictedMean: r.predictedMean,
        predictedStd: r.predictedStd,
        actualObservedValue: r.actualObservedValue,
        reviewStatus: r.reviewStatus,
      })),
    });

    let validBgJobId: string | null = null;
    if (req.body?.background_job_id) {
      const [bgRow] = await db
        .select({ id: backgroundJobs.id })
        .from(backgroundJobs)
        .where(
          and(
            eq(backgroundJobs.id, String(req.body.background_job_id)),
            eq(backgroundJobs.projectId, project.id)
          )
        )
        .limit(1);
      if (bgRow) validBgJobId = bgRow.id;
    }

    const [created] = await db
      .insert(researchReports)
      .values({
        projectId: project.id,
        title,
        backgroundJobId: validBgJobId,
        sections: built.sections,
        reportMarkdown: built.report_markdown,
        contentSha256: built.content_sha256,
        createdByUserId: req.dbUser!.id,
      })
      .returning();

    res.status(201).json({ data: created });
  } catch (error) {
    console.error("Report generation failed:", sanitizeLogError(error));
    res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to generate research report." } });
  }
});

labRouter.get(
  "/projects/:projectId/reports/:reportId/export",
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const project = await getOwnedProject(String(req.params.projectId), req.dbUser!.id);
      if (!project) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Project not found." } });
        return;
      }
      const [rep] = await db
        .select()
        .from(researchReports)
        .where(
          and(
            eq(researchReports.id, String(req.params.reportId)),
            eq(researchReports.projectId, project.id)
          )
        )
        .limit(1);
      if (!rep) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "Report not found." } });
        return;
      }
      if (req.query.format === "json") {
        res.setHeader("Content-Disposition", `attachment; filename="labgenius-${rep.id}.json"`);
        res.json(rep);
        return;
      }
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="labgenius-${rep.id}.md"`);
      res.send(rep.reportMarkdown);
    } catch (error) {
      console.error("Report export failed:", sanitizeLogError(error));
      res.status(500).json({ error: { code: "DB_ERROR", message: "Unable to export report." } });
    }
  }
);
