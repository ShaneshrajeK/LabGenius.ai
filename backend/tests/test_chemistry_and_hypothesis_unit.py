"""Pure-Python unittest coverage for Module 08 chemical utilities, epistemic guardrails, and versioning."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.chemistry_utils import (  # noqa: E402
    DESCRIPTOR_CLAIMS_POLICY,
    DESCRIPTOR_LIMITATIONS,
    build_reactant_product_associations,
    split_reaction_smiles,
)
from app.core.hypothesis_utils import (  # noqa: E402
    CAUSAL_GUARDRAIL_NOTE,
    TraceableEvidenceCandidate,
    assert_version_mutable,
    enforce_causal_guardrails,
    resolve_review_transition,
    separate_epistemic_layers,
)


class TestModule08ChemAndHypothesisUnit(unittest.TestCase):
    def test_descriptor_limitations_explicitly_disclaim_feasibility_safety_and_mechanism(self) -> None:
        self.assertFalse(DESCRIPTOR_CLAIMS_POLICY["validates_reaction_feasibility"])
        self.assertFalse(DESCRIPTOR_CLAIMS_POLICY["validates_synthesis_safety"])
        self.assertFalse(DESCRIPTOR_CLAIMS_POLICY["validates_reaction_mechanism"])
        self.assertTrue(DESCRIPTOR_CLAIMS_POLICY["requires_experimental_verification"])
        joined = " ".join(DESCRIPTOR_LIMITATIONS).lower()
        self.assertIn("reaction feasibility", joined)
        self.assertIn("synthesis safety", joined)
        self.assertIn("reaction mechanisms", joined)

    def test_split_reaction_smiles_and_component_association(self) -> None:
        parsed = split_reaction_smiles("COc1ccc(Br)cc1.OB(O)c1ccccc1>[Pd].O>COc1ccc(-c2ccccc2)cc1")
        self.assertEqual(parsed.reactants, ("COc1ccc(Br)cc1", "OB(O)c1ccccc1"))
        self.assertEqual(parsed.agents, ("[Pd]", "O"))
        self.assertEqual(parsed.products, ("COc1ccc(-c2ccccc2)cc1",))

        assoc = build_reactant_product_associations(
            reactants=[
                {"inchikey": "IK1", "heavy_atom_count": 10},
                {"inchikey": "IK2", "heavy_atom_count": 9},
            ],
            agents=[{"inchikey": "IK3", "heavy_atom_count": 2}],
            products=[{"inchikey": "IK4", "heavy_atom_count": 14}],
        )
        self.assertEqual(assoc["reactant_count"], 2)
        self.assertEqual(assoc["agent_count"], 1)
        self.assertEqual(assoc["product_count"], 1)
        self.assertEqual(assoc["heavy_atom_balance_delta"], -5)
        self.assertFalse(assoc["feasibility_validated"])

        for bad in ("", "CCO>>", ">>CCO", "CCO>O", "CCO . Br>>CCBr"):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    split_reaction_smiles(bad)

    def test_epistemic_separation_quarantines_ungrounded_claims_and_flags_ai(self) -> None:
        available = {
            "f-1": TraceableEvidenceCandidate(
                ref_id="f-1",
                target_type="finding",
                evidence_type="observed",
                summary="Suzuki coupling gave 94% yield in TPGS-750-M at 45 °C.",
                source_label="Paper A p.3",
                verification_status="approved",
            ),
            "f-2": TraceableEvidenceCandidate(
                ref_id="f-2",
                target_type="finding",
                evidence_type="observed",
                summary="Ortho-disubstituted aryl chlorides gave <20% yield below 60 °C.",
                source_label="Paper A p.5",
                verification_status="approved",
            ),
        }

        split = separate_epistemic_layers(
            available_evidence=available,
            requested_supporting=[
                {"ref_id": "f-1", "rationale": "Supports micellar solubilization at mild temp."},
                {"ref_id": "invented-id", "rationale": "Fabricated kinetic speedup claim."},
            ],
            requested_contradictory=[
                {"ref_id": "f-2", "rationale": "Contradicts general applicability to hindered chlorides."}
            ],
            ai_interpretations=["Micelle core polarity may accelerate transmetallation."],
            assumptions=["Catalyst remains homogeneous inside micelles."],
            unverified_claims=["Long-term Pd leaching is negligible."],
        )

        self.assertEqual(len(split.supporting_evidence), 1)
        self.assertEqual(len(split.contradictory_evidence), 1)
        self.assertEqual(len(split.direct_evidence_items), 2)
        self.assertEqual(len(split.traceable_links), 2)
        self.assertEqual(split.ai_interpretations[0]["evidence_type"], "ai_interpreted")
        self.assertFalse(split.ai_interpretations[0]["promotable_to_finding"])
        self.assertIn("Catalyst remains homogeneous inside micelles.", split.assumptions)
        self.assertTrue(
            any("Fabricated kinetic speedup claim" in u for u in split.unverified_claims)
        )

    def test_causal_guardrail_prevents_correlation_as_causation(self) -> None:
        limits, flags = enforce_causal_guardrails(
            statement="Higher LogP proves that micellar partition causes 95% yield.",
            rationale="This establishes causation across substrates.",
            limitations="Limited to neutral aryl bromides.",
        )
        self.assertEqual(len(flags), 1)
        self.assertIn(CAUSAL_GUARDRAIL_NOTE, limits)

    def test_version_immutability_and_review_transitions(self) -> None:
        status_v, imm, parent_s = resolve_review_transition(
            current_status="pending_review", is_immutable=False, decision="approved"
        )
        self.assertEqual((status_v, imm, parent_s), ("approved", True, "approved"))

        with self.assertRaises(ValueError):
            assert_version_mutable(approval_status="approved", is_immutable=True)

        with self.assertRaises(ValueError):
            resolve_review_transition(
                current_status="rejected", is_immutable=True, decision="approved"
            )

    def test_migration_0007_chains_cleanly_from_0006(self) -> None:
        mig_path = BACKEND_ROOT / "alembic" / "versions" / "0007_module_08_chemistry_hypotheses.py"
        self.assertTrue(mig_path.exists())
        text = mig_path.read_text(encoding="utf-8")
        self.assertIn('down_revision: str | None = "0006_module_07_semantic_retrieval"', text)
        for token in (
            "chemicals_auth_update",
            "inchi",
            "exact_mass",
            "logp",
            "tpsa",
            "rotatable_bonds",
            "component_side",
            "contradictory_evidence",
            "unverified_claims",
            "is_immutable",
            "hypothesis_version_id",
        ):
            self.assertIn(token, text)


if __name__ == "__main__":
    unittest.main()
