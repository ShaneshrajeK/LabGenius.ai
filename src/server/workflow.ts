// src/server/workflow.ts
// 15-node LABGENIUS controlled research workflow definition & 11-section epistemic-separated report builder.
import crypto from "node:crypto";

export const WORKFLOW_NODES = [
  "research_input_validation",
  "literature_discovery",
  "document_processing",
  "scientific_information_extraction",
  "evidence_validation",
  "context_construction",
  "hypothesis_generation",
  "human_approval",
  "experimental_dataset_loading",
  "data_validation",
  "model_training",
  "experiment_optimization",
  "recommendation_review",
  "result_ingestion",
  "report_generation",
] as const;

export const HUMAN_GATE_NODES = new Set([
  "evidence_validation",
  "human_approval",
  "recommendation_review",
]);

export interface ReportSection {
  number: number;
  title: string;
  epistemic_class: string;
  content: string;
}

export function buildResearchReport(input: {
  title: string;
  projectTitle: string;
  objective: string;
  questions: string[];
  papersCount: number;
  approvedFindings: Array<{ category: string; findingText: string; pageNum: number }>;
  hypotheses: Array<{ title: string; status: string }>;
  datasets: Array<{ name: string; provenanceCategory: string; rowCount: number }>;
  models: Array<{ algorithm: string; mae: number; rmse: number; r2: number }>;
  recommendations: Array<{
    iteration: number;
    predictedMean: number;
    predictedStd: number;
    actualObservedValue: number | null;
    reviewStatus: string;
  }>;
}): {
  sections: ReportSection[];
  report_markdown: string;
  content_sha256: string;
} {
  const sections: ReportSection[] = [
    {
      number: 1,
      title: "Executive Summary",
      epistemic_class: "metadata",
      content: `Project: ${input.projectTitle}\nObjective: ${input.objective || "Not specified"}\nPapers Linked: ${input.papersCount} | Approved Findings: ${input.approvedFindings.length} | Hypotheses: ${input.hypotheses.length} | Datasets: ${input.datasets.length}`,
    },
    {
      number: 2,
      title: "Research Questions & Scope",
      epistemic_class: "user_defined",
      content:
        input.questions.length > 0
          ? input.questions.map((q, i) => `${i + 1}. ${q}`).join("\n")
          : "No research questions recorded yet.",
    },
    {
      number: 3,
      title: "Literature Corpus Overview",
      epistemic_class: "published_metadata",
      content: `${input.papersCount} deduplicated publication(s) linked via OpenAlex/Crossref or researcher PDF upload.`,
    },
    {
      number: 4,
      title: "Verified Literature Findings",
      epistemic_class: "published_experimental",
      content:
        input.approvedFindings.length > 0
          ? input.approvedFindings
              .slice(0, 15)
              .map((f) => `- [${f.category}, p.${f.pageNum}] ${f.findingText}`)
              .join("\n")
          : "No approved literature findings recorded yet.",
    },
    {
      number: 5,
      title: "Chemical Descriptor Context",
      epistemic_class: "estimated_descriptor",
      content:
        "Descriptors generated inside the Node.js runtime via lightweight SMILES parsing. They do not validate reaction feasibility, mechanisms, or chemical safety.",
    },
    {
      number: 6,
      title: "Grounded Hypotheses & Approval Ledger",
      epistemic_class: "ai_interpreted",
      content:
        input.hypotheses.length > 0
          ? input.hypotheses.map((h) => `- ${h.title} — Status: ${h.status}`).join("\n")
          : "No hypotheses created yet.",
    },
    {
      number: 7,
      title: "Experimental Datasets & Provenance Separation",
      epistemic_class: "user_entered",
      content:
        input.datasets.length > 0
          ? input.datasets
              .map((d) => `- ${d.name} (${d.provenanceCategory}, ${d.rowCount} rows)`)
              .join("\n")
          : "No experimental datasets uploaded yet.",
    },
    {
      number: 8,
      title: "Predictive Surrogate Model Evaluation",
      epistemic_class: "model_predicted",
      content:
        input.models.length > 0
          ? input.models
              .map(
                (m) =>
                  `- ${m.algorithm}: MAE=${m.mae}, RMSE=${m.rmse}, R²=${m.r2}`
              )
              .join("\n")
          : "No models trained yet.",
    },
    {
      number: 9,
      title: "Bayesian Optimization Recommendations",
      epistemic_class: "model_predicted",
      content:
        input.recommendations.length > 0
          ? input.recommendations
              .map(
                (r) =>
                  `- Iter #${r.iteration}: Predicted=${r.predictedMean} ± ${r.predictedStd} | Status=${r.reviewStatus}`
              )
              .join("\n")
          : "No optimization recommendations generated yet.",
    },
    {
      number: 10,
      title: "Observed Wet-Lab Verification Outcomes",
      epistemic_class: "user_entered",
      content:
        input.recommendations.some((r) => r.actualObservedValue !== null)
          ? input.recommendations
              .filter((r) => r.actualObservedValue !== null)
              .map(
                (r) =>
                  `- Iter #${r.iteration}: Observed=${r.actualObservedValue} vs Predicted=${r.predictedMean}`
              )
              .join("\n")
          : "No wet-lab verification values recorded yet.",
    },
    {
      number: 11,
      title: "Limitations, Epistemic Separation & Integrity",
      epistemic_class: "audit_note",
      content:
        "Published observations, user-entered experiments, AI interpretations, descriptor estimates, and model predictions remain strictly separated. All model recommendations require human verification prior to lab execution.",
    },
  ];

  const markdown = [
    `# ${input.title}`,
    "",
    ...sections.map(
      (s) => `## ${s.number}. ${s.title}\n*Epistemic class: \`${s.epistemic_class}\`*\n\n${s.content}\n`
    ),
  ].join("\n");

  const sha = crypto.createHash("sha256").update(markdown, "utf8").digest("hex");
  return { sections, report_markdown: markdown, content_sha256: sha };
}
