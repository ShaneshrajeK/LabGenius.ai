# Module 08 — Chemical Intelligence & Hypothesis Generation

LABGENIUS implements two connected yet strictly separated subsystems: **Part A (Chemical Intelligence with RDKit)** and **Part B (Evidence-Grounded Hypothesis Generation with Gemini)**.

## Part A: Chemical Intelligence (`RDKit`)

- **Backend Service**: `backend/app/services/chemistry/rdkit_service.py` (`RDKitChemistryService`)
- **Pure Helpers**: `backend/app/core/chemistry_utils.py`
- **API Endpoints**:
  - `POST /api/v1/chemistry/analyze` — parses SMILES, returns canonical SMILES, InChI, InChIKey, molecular formula, molecular weight, exact mass, Crippen `LogP`, `TPSA`, H-bond donors (`HBD`), H-bond acceptors (`HBA`), rotatable bonds, heavy atom count, and formal charge.
  - `POST /api/v1/chemistry/normalize` — normalizes chemical identity (InChIKey / canonical SMILES) and deduplicates or stores records in `chemicals`.
  - `GET /api/v1/chemistry` — lists normalized compounds.
  - `POST /api/v1/projects/{project_id}/reactions` & `GET /api/v1/projects/{project_id}/reactions` — splits reaction SMILES (`reactants>agents>products`), canonicalizes each constituent, links normalized chemical records, and tracks reactant/agent/product associations in `reaction_components`.

### Explicit Descriptor & RDKit Limitations

Every descriptor response embeds `claims_policy` and `limitations`:
- `validates_reaction_feasibility = false`
- `validates_synthesis_safety = false`
- `validates_reaction_mechanism = false`
- RDKit operates on 2D molecular topology and valence rules only. It never validates thermodynamic feasibility, reaction kinetics, catalyst poisoning, reagent incompatibility, thermal runaway hazards, or elementary reaction mechanisms.
- If the `rdkit` Python package is absent in a container environment, `RDKitChemistryService` fails explicitly with `503 RDKIT_UNAVAILABLE` rather than fabricating physicochemical descriptors.

## Part B: Hypothesis Generation (`Gemini` + Provenance & Versioning)

- **Provider Abstraction**: `backend/app/services/hypothesis/generator.py` (`HypothesisGenerationProvider`, `GeminiHypothesisGenerator`) reusing `Settings.gemini_api_key` and `Settings.gemini_model`.
- **Prompt Injection Defense**: All project literature excerpts, findings, reactions, and observations are sanitized and delimited inside `<UNTRUSTED_SCIENTIFIC_CONTEXT>` blocks with explicit instructions treating their contents as passive scientific data only.
- **Inputs Assembled**:
  - Project research objective, research question, and variable/constraint schema
  - Approved literature findings (`verification_status = "approved"`)
  - Structured project reactions and reaction components
  - Recorded experimental observations (`experiment_results`)
  - Normalized chemical descriptors
- **Epistemic Separation & Guardrails (`backend/app/core/hypothesis_utils.py`)**:
  - **Direct Evidence**: Verified project `finding_id`, `reaction_id`, or `experiment_result_id` citations stored in `evidence_references` and split into `supporting_evidence` vs `contradictory_evidence`.
  - **AI-Generated Interpretation**: Tagged `evidence_class = "ai_interpreted"`, `promotable_to_finding = false`, `verified_as_finding = false` so speculative claims can never masquerade as observed findings.
  - **Assumptions & Unverified Claims**: Stored in distinct structured fields (`assumptions`, `unverified_claims`).
  - **Causal Guardrails**: `enforce_causal_guardrails()` checks limitations and appends an explicit correlation-vs-causation caveat whenever missing.
- **Immutable Versioning & Approval (`backend/app/services/hypothesis/manager.py`)**:
  - `POST /api/v1/projects/{project_id}/hypotheses/{id}/versions/{version_id}/review` approves or rejects a version, records `reviewed_by`, `reviewed_at`, and `review_note`, and sets `is_immutable = True`.
  - `PATCH` or repeated review attempts against an approved/rejected version return `409 HYPOTHESIS_VERSION_IMMUTABLE`.
  - `POST /api/v1/projects/{project_id}/hypotheses/{id}/revisions` appends `vN+1` while preserving all historical versions intact.
