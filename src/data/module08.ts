export interface Module08EndpointDoc {
  method: "GET" | "POST" | "PATCH";
  path: string;
  authz: string;
  detail: string;
}

export interface Module08FileDoc {
  path: string;
  layer: string;
  role: string;
}

export const RDKIT_CLAIMS_POLICY_ITEMS = [
  {
    label: "2D Topology & Canonical Identity",
    value: "Supported (Canonical SMILES, InChI, InChIKey, Formula, MW, Crippen LogP, TPSA, HBD/HBA, Rotatable Bonds)",
  },
  {
    label: "Reaction Feasibility Validation",
    value: "NOT validated by RDKit (requires kinetic, thermodynamic, and empirical experimental testing)",
  },
  {
    label: "Synthesis Safety & Reactivity",
    value: "NOT validated by RDKit (exotherms, incompatibilities, and hazards require dedicated safety assessment)",
  },
  {
    label: "Reaction Mechanism Validity",
    value: "NOT validated by RDKit (reaction SMILES parsing validates syntax/valence only, not elementary steps)",
  },
] as const;

export const MODULE_08_ENDPOINTS: Module08EndpointDoc[] = [
  {
    method: "POST",
    path: "/api/v1/chemistry/analyze",
    authz: "Authenticated User",
    detail:
      "Parses SMILES via RDKit, generates canonical SMILES/InChI/InChIKey, computes 2D physicochemical descriptors, and attaches explicit non-feasibility/safety/mechanism disclaimers.",
  },
  {
    method: "POST",
    path: "/api/v1/chemistry/normalize",
    authz: "Authenticated User",
    detail:
      "Normalizes chemical identity by InChIKey / canonical SMILES and deduplicates or upserts into the chemicals catalog.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/reactions",
    authz: "Owner / Researcher",
    detail:
      "Splits reaction SMILES into reactants, agents, and products, canonicalizes components via RDKit, and persists structured reaction_components.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/hypotheses/generate",
    authz: "Owner / Researcher",
    detail:
      "Synthesizes an evidence-grounded hypothesis via Gemini with traceable evidence_references, separated epistemic layers, and causal-claim guardrails.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/hypotheses/{hypothesis_id}/revisions",
    authz: "Owner / Researcher",
    detail:
      "Appends version vN+1 while leaving prior approved/rejected historical versions completely intact.",
  },
  {
    method: "PATCH",
    path: "/api/v1/projects/{project_id}/hypotheses/{hypothesis_id}/versions/{version_id}",
    authz: "Owner / Researcher",
    detail:
      "Updates a pending draft version; strictly returns 409 HYPOTHESIS_VERSION_IMMUTABLE if already approved or rejected.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/hypotheses/{hypothesis_id}/versions/{version_id}/review",
    authz: "Owner / Researcher",
    detail:
      "Records researcher approval or rejection timestamp and permanently locks the version as an immutable historical record.",
  },
];

export const MODULE_08_FILES: Module08FileDoc[] = [
  {
    path: "backend/alembic/versions/0007_module_08_chemistry_hypotheses.py",
    layer: "Database",
    role: "Extends chemicals, reaction_components, hypotheses, hypothesis_versions, and evidence_references with descriptors, epistemic separation, and immutability locks.",
  },
  {
    path: "backend/app/services/chemistry/rdkit_service.py",
    layer: "Part A Service",
    role: "RDKit SMILES/InChIKey normalization, physicochemical descriptor calculation, and reaction component binding.",
  },
  {
    path: "backend/app/core/chemistry_utils.py",
    layer: "Pure Core",
    role: "Explicit RDKit descriptor limitations policy, reaction SMILES parser, and reactant/product association builder.",
  },
  {
    path: "backend/app/core/hypothesis_utils.py",
    layer: "Pure Core",
    role: "Epistemic layer separation, correlation-vs-causation guardrails, and immutable version transition checks.",
  },
  {
    path: "backend/app/services/hypothesis/generator.py",
    layer: "Part B Provider",
    role: "Replaceable Gemini hypothesis provider wrapping untrusted scientific text and enforcing structured JSON output.",
  },
  {
    path: "backend/app/services/hypothesis/manager.py",
    layer: "Lifecycle Service",
    role: "Project context assembly, citation validation, revision creation, and approval/rejection locking.",
  },
  {
    path: "backend/app/api/v1/chemistry.py",
    layer: "API Routes",
    role: "Authenticated endpoints for SMILES analysis, catalog normalization, and project reaction representation.",
  },
  {
    path: "backend/app/api/v1/hypotheses.py",
    layer: "API Routes",
    role: "Authenticated endpoints for Gemini/manual hypothesis creation, version history, revisions, and review.",
  },
  {
    path: "frontend/src/components/chemistry/ChemicalIntelligenceViewer.tsx",
    layer: "Next.js UI",
    role: "Interactive SMILES analyzer, normalized catalog, RDKit limitation notices, and reaction component builder.",
  },
  {
    path: "frontend/src/components/hypotheses/HypothesisLab.tsx",
    layer: "Next.js UI",
    role: "Hypothesis Lab with Gemini generation, contradictory evidence panel, epistemic separation, and immutable review controls.",
  },
];
