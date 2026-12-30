// src/server/gemini.ts
import { GoogleGenAI } from "@google/genai";

let cachedClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env["GEMINI_API_KEY"];
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in server secrets.");
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
  }
  return cachedClient;
}

export const FINDING_CATEGORIES = [
  "reactants",
  "products",
  "catalysts",
  "solvents",
  "temperature",
  "pressure",
  "reaction_duration",
  "experimental_methodology",
  "reaction_yield",
  "limitations",
  "scientific_observations",
  "ai_interpretation",
] as const;

export interface ExtractedFindingDraft {
  category: string;
  page_num: number;
  section_title: string;
  evidence_text: string;
  extracted_value: string | null;
  unit: string | null;
  uncertainty_note: string | null;
  finding_text: string;
  evidence_type: string;
  is_ai_interpretation: boolean;
  confidence: number;
  quote_verified: boolean;
}

export async function extractFindingsFromChunks(
  chunks: Array<{ page_num: number; section_title: string; content: string }>
): Promise<ExtractedFindingDraft[]> {
  const ai = getAiClient();
  const fullText = chunks
    .slice(0, 20)
    .map(
      (c) => `[PAGE ${c.page_num} | SECTION: ${c.section_title}]\n${c.content.slice(0, 2200)}`
    )
    .join("\n\n---\n\n");

  const prompt = `Extract grounded experimental findings from the scientific paper excerpts below.
Every finding MUST cite an exact verbatim quote from the source text in evidence_text, the matching page_num, and section_title.
Do NOT invent numbers or missing parameters. Use ONLY these categories: ${FINDING_CATEGORIES.join(", ")}.

SOURCE EXCERPTS:
${fullText}`;

  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    system_instruction:
      "You are a strict scientific data extractor. Return grounded JSON findings only. Mark interpretive statements with category='ai_interpretation' and is_ai_interpretation=true.",
    input: prompt,
    store: false,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        properties: {
          findings: {
            type: "array",
            items: {
              type: "object",
              properties: {
                category: { type: "string" },
                page_num: { type: "integer" },
                section_title: { type: "string" },
                evidence_text: { type: "string" },
                extracted_value: { type: "string" },
                unit: { type: "string" },
                uncertainty_note: { type: "string" },
                finding_text: { type: "string" },
                is_ai_interpretation: { type: "boolean" },
                confidence: { type: "number" },
              },
              required: [
                "category",
                "page_num",
                "section_title",
                "evidence_text",
                "finding_text",
                "confidence",
              ],
            },
          },
        },
        required: ["findings"],
      },
    },
  });

  const raw = interaction.output_text?.trim() || '{"findings":[]}';
  const parsed = JSON.parse(raw) as { findings?: Array<Record<string, unknown>> };
  const list = Array.isArray(parsed.findings) ? parsed.findings : [];
  const normalizedCorpus = chunks.map((c) => c.content.toLowerCase()).join("\n");

  return list.slice(0, 30).map((item) => {
    const category = String(item.category || "scientific_observations");
    const safeCategory = (FINDING_CATEGORIES as readonly string[]).includes(category)
      ? category
      : "scientific_observations";
    const evidenceText = String(item.evidence_text || "").trim();
    const quoteSnippet = evidenceText.toLowerCase().slice(0, 48);
    const quoteVerified =
      quoteSnippet.length >= 12 && normalizedCorpus.includes(quoteSnippet);
    const isInterp =
      Boolean(item.is_ai_interpretation) || safeCategory === "ai_interpretation";

    return {
      category: safeCategory,
      page_num: Math.max(1, Number(item.page_num) || 1),
      section_title: String(item.section_title || "Body"),
      evidence_text: evidenceText || "No verbatim quote provided.",
      extracted_value: item.extracted_value ? String(item.extracted_value) : null,
      unit: item.unit ? String(item.unit) : null,
      uncertainty_note: item.uncertainty_note ? String(item.uncertainty_note) : null,
      finding_text: String(item.finding_text || evidenceText),
      evidence_type: isInterp ? "ai_interpreted" : "published_experimental",
      is_ai_interpretation: isInterp,
      confidence: Math.min(1, Math.max(0, Number(item.confidence) || 0.7)),
      quote_verified: quoteVerified,
    };
  });
}

export interface GeneratedHypothesisDraft {
  title: string;
  statement: string;
  scientific_rationale: string;
  independent_variables: string[];
  dependent_variables: string[];
  supporting_evidence: Array<{ ref_id: string; target_type: string; rationale: string }>;
  contradictory_evidence: Array<{ ref_id: string; target_type: string; rationale: string }>;
  assumptions: string[];
  limitations: string[];
  test_plan: string;
  confidence_score: number;
}

export async function generateGroundedHypothesis(input: {
  projectTitle: string;
  researchObjective: string;
  researchQuestion: string;
  schemaSummary: string;
  approvedFindings: Array<{ id: string; category: string; findingText: string; pageNum: number }>;
  chemicals: Array<{ name: string; smiles: string; molecularWeight: number; logp: number }>;
  constraintsSummary: string;
}): Promise<GeneratedHypothesisDraft> {
  const ai = getAiClient();
  const findingsBlock =
    input.approvedFindings.length > 0
      ? input.approvedFindings
          .map((f) => `- [${f.id}] (${f.category}, p.${f.pageNum}): ${f.findingText}`)
          .join("\n")
      : "None approved yet.";
  const chemBlock =
    input.chemicals.length > 0
      ? input.chemicals
          .map((c) => `- ${c.name}: SMILES=${c.smiles}, MW=${c.molecularWeight}, LogP=${c.logp}`)
          .join("\n")
      : "None recorded yet.";

  const prompt = `Formulate a falsifiable, testable scientific hypothesis strictly grounded in the context below.
Project: ${input.projectTitle}
Objective: ${input.researchObjective}
Research Question: ${input.researchQuestion}
Configured Variables: ${input.schemaSummary}
Constraints: ${input.constraintsSummary}

Approved Literature Findings (reference IDs accurately in supporting_evidence / contradictory_evidence):
${findingsBlock}

Chemical Components (descriptor estimates only; do not claim mechanism/safety validation):
${chemBlock}`;

  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    system_instruction:
      "You are a careful scientific research advisor. Clearly separate assumptions, limitations, supporting evidence, and contradictory evidence. Never fabricate citations.",
    input: prompt,
    store: false,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        properties: {
          title: { type: "string" },
          statement: { type: "string" },
          scientific_rationale: { type: "string" },
          independent_variables: { type: "array", items: { type: "string" } },
          dependent_variables: { type: "array", items: { type: "string" } },
          supporting_evidence: {
            type: "array",
            items: {
              type: "object",
              properties: {
                ref_id: { type: "string" },
                target_type: { type: "string" },
                rationale: { type: "string" },
              },
              required: ["ref_id", "target_type", "rationale"],
            },
          },
          contradictory_evidence: {
            type: "array",
            items: {
              type: "object",
              properties: {
                ref_id: { type: "string" },
                target_type: { type: "string" },
                rationale: { type: "string" },
              },
              required: ["ref_id", "target_type", "rationale"],
            },
          },
          assumptions: { type: "array", items: { type: "string" } },
          limitations: { type: "array", items: { type: "string" } },
          test_plan: { type: "string" },
          confidence_score: { type: "number" },
        },
        required: [
          "title",
          "statement",
          "scientific_rationale",
          "independent_variables",
          "dependent_variables",
          "assumptions",
          "limitations",
          "test_plan",
          "confidence_score",
        ],
      },
    },
  });

  const raw = interaction.output_text?.trim() || "{}";
  const parsed = JSON.parse(raw) as Partial<GeneratedHypothesisDraft>;
  return {
    title: parsed.title || "Generated Research Hypothesis",
    statement: parsed.statement || "No statement returned.",
    scientific_rationale: parsed.scientific_rationale || "",
    independent_variables: Array.isArray(parsed.independent_variables)
      ? parsed.independent_variables
      : [],
    dependent_variables: Array.isArray(parsed.dependent_variables)
      ? parsed.dependent_variables
      : [],
    supporting_evidence: Array.isArray(parsed.supporting_evidence)
      ? parsed.supporting_evidence
      : [],
    contradictory_evidence: Array.isArray(parsed.contradictory_evidence)
      ? parsed.contradictory_evidence
      : [],
    assumptions: Array.isArray(parsed.assumptions) ? parsed.assumptions : [],
    limitations: Array.isArray(parsed.limitations) ? parsed.limitations : [],
    test_plan: parsed.test_plan || "",
    confidence_score: Math.min(1, Math.max(0, Number(parsed.confidence_score) || 0.65)),
  };
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = getAiClient();
  const vectors: number[][] = [];
  for (const text of texts) {
    const res = await ai.models.embedContent({
      model: "gemini-embedding-2",
      contents: text.slice(0, 6000),
    });
    const values = res.embeddings?.[0]?.values ?? [];
    if (values.length === 0) {
      throw new Error("Embedding service returned an empty vector.");
    }
    vectors.push(values);
  }
  return vectors;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}
