"""Integration tests for Module 08 chemical intelligence and hypothesis generation/versioning."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from app.api.v1.hypotheses import get_hypothesis_provider_dep
from app.models.chemistry import Experiment, ExperimentResult
from app.models.enums import EvidenceType
from app.models.literature import ExtractedFinding, Paper, ProjectPaper
from app.models.research import ResearchProject, ResearchQuestion, User
from app.schemas.hypothesis import (
    GeminiCitationItem,
    GeminiHypothesisDraftOutput,
    HypothesisVariableSpec,
)
from httpx import AsyncClient
from tests.conftest import FakeAsyncSession


class _FakeGeminiHypothesisProvider:
    provider_name = "gemini"
    model_name = "gemini-helium"

    def __init__(self, *, finding_id: str, exp_result_id: str) -> None:
        self._finding_id = finding_id
        self._exp_result_id = exp_result_id

    async def generate_hypothesis(
        self, *, context_payload: dict[str, Any]
    ) -> GeminiHypothesisDraftOutput:
        assert context_payload["approved_literature_findings"]
        assert context_payload["experimental_observations"]
        return GeminiHypothesisDraftOutput(
            title="DBU suppresses ester hydrolysis relative to NaOtBu",
            statement=(
                "Substituting DBU for NaOtBu in BrettPhos-catalyzed amination is associated "
                "with reduced ester cleavage while maintaining coupling conversion."
            ),
            scientific_rationale=(
                "Literature observations report 89% C-N coupling with DBU, whereas NaOtBu led to saponification."
            ),
            falsification_criteria=(
                "Yield drops below 70% or >10% ester saponification occurs under controlled LC-MS assay."
            ),
            independent_variables=[
                HypothesisVariableSpec(
                    name="Base Identity",
                    role="independent",
                    range_or_values="DBU vs NaOtBu",
                )
            ],
            dependent_variables=[
                HypothesisVariableSpec(
                    name="Isolated Coupling Yield",
                    role="dependent",
                    unit="%",
                )
            ],
            supporting_evidence_refs=[
                GeminiCitationItem(
                    ref_id=self._finding_id,
                    target_type="finding",
                    rationale="Direct approved literature finding showing DBU preserves ester group.",
                )
            ],
            contradictory_evidence_refs=[
                GeminiCitationItem(
                    ref_id=self._exp_result_id,
                    target_type="experiment_result",
                    rationale="Preliminary lab observation showed slower rate at 65 C.",
                )
            ],
            ai_interpretations=["Lower nucleophilicity of DBU mitigates acyl substitution."],
            assumptions=["Substrate ester remains stable in anhydrous 1,4-dioxane at 85 C."],
            unverified_claims=["Longer reaction times compensate for slower oxidative addition."],
            proposed_validation_method="Paired crossover experiment comparing DBU vs NaOtBu by quantitative HPLC.",
            limitations="Requires controlled randomization to isolate base strength from solubility effects.",
        )


def _seed_user_project_and_evidence(fake_session: FakeAsyncSession, email: str) -> dict[str, Any]:
    user = User(id=uuid4(), email=email, full_name="Chemist")
    fake_session.add(user)
    project = ResearchProject(
        id=uuid4(),
        owner_id=user.id,
        title="Buchwald Amination Scope",
        slug=f"proj-{uuid4().hex[:8]}",
        domain="catalysis",
        research_objective="Minimize ester hydrolysis during C-N coupling",
        experiment_schema={
            "independent_variables": [{"key": "base", "label": "Base", "type": "categorical"}],
            "dependent_variables": [{"key": "yield_pct", "label": "Yield", "type": "numerical", "unit": "%"}],
            "constraints": [{"name": "max_temp", "rule": "T <= 100 C"}],
        },
    )
    fake_session.add(project)
    question = ResearchQuestion(
        id=uuid4(),
        project_id=project.id,
        created_by=user.id,
        question_text="Does DBU preserve methyl esters during BrettPhos amination?",
    )
    fake_session.add(question)

    paper = Paper(
        id=uuid4(),
        uploaded_by=user.id,
        title="BrettPhos Precatalysts",
        doi="10.1039/d2sc00412a",
        sha256="a" * 64,
    )
    fake_session.add(paper)
    fake_session.add(ProjectPaper(id=uuid4(), project_id=project.id, paper_id=paper.id, added_by=user.id))

    finding = ExtractedFinding(
        id=uuid4(),
        project_id=project.id,
        paper_id=paper.id,
        category="reaction_yield",
        page_num=4,
        section_title="Results and Discussion",
        evidence_text="DBU gave 89% isolated yield without ester saponification.",
        finding_text="DBU maintains 89% yield across ester substrates.",
        extracted_value="89",
        unit="%",
        evidence_type=EvidenceType.OBSERVED,
        verification_status="approved",
    )
    fake_session.add(finding)

    exp = Experiment(
        id=uuid4(),
        project_id=project.id,
        created_by=user.id,
        title="Low-temp DBU screening",
    )
    fake_session.add(exp)
    exp_result = ExperimentResult(
        id=uuid4(),
        experiment_id=exp.id,
        recorded_by=user.id,
        observed_yield_pct=34,
        assay_type="HPLC",
        notes="Incomplete conversion at 65 C",
    )
    fake_session.add(exp_result)

    return {
        "user": user,
        "project": project,
        "question": question,
        "finding": finding,
        "exp_result": exp_result,
    }


@pytest.mark.asyncio
async def test_hypothesis_generation_versioning_immutability_and_isolation(
    client: AsyncClient,
    app_instance: Any,
    fake_session: FakeAsyncSession,
) -> None:
    owner_ctx = _seed_user_project_and_evidence(fake_session, "owner@labgenius.org")
    other_user = User(id=uuid4(), email="intruder@labgenius.org", full_name="Other")
    fake_session.add(other_user)

    app_instance.dependency_overrides[get_hypothesis_provider_dep] = lambda: _FakeGeminiHypothesisProvider(
        finding_id=str(owner_ctx["finding"].id),
        exp_result_id=str(owner_ctx["exp_result"].id),
    )

    owner_headers = {"Authorization": f"Bearer fake-access-{owner_ctx['user'].id}"}
    other_headers = {"Authorization": f"Bearer fake-access-{other_user.id}"}
    pid = str(owner_ctx["project"].id)

    # 1. Generate v1 hypothesis grounded in approved finding + contradictory exp result
    gen_resp = await client.post(
        f"/api/v1/projects/{pid}/hypotheses/generate",
        headers=owner_headers,
        json={"question_id": str(owner_ctx["question"].id)},
    )
    assert gen_resp.status_code == 201
    hyp = gen_resp.json()["data"]
    assert hyp["current_version_number"] == 1
    assert hyp["status"] == "draft"
    v1 = hyp["versions"][0]
    assert v1["approval_status"] == "pending_review"
    assert v1["is_immutable"] is False
    assert len(v1["supporting_evidence"]) == 1
    assert len(v1["contradictory_evidence"]) == 1
    assert len(v1["evidence_references"]) == 2
    assert v1["ai_interpretations"][0]["promotable_to_finding"] is False
    assert "causation" in v1["limitations"].lower()

    # 2. Cross-user isolation check
    forbidden_resp = await client.get(
        f"/api/v1/projects/{pid}/hypotheses/{hyp['id']}",
        headers=other_headers,
    )
    assert forbidden_resp.status_code in (403, 404)

    # 3. Approve v1 -> locks v1 immutable and records reviewed_at timestamp
    approve_resp = await client.post(
        f"/api/v1/projects/{pid}/hypotheses/{hyp['id']}/versions/{v1['id']}/review",
        headers=owner_headers,
        json={"decision": "approved", "review_note": "Verified against experimental scope."},
    )
    assert approve_resp.status_code == 200
    approved_hyp = approve_resp.json()["data"]
    assert approved_hyp["status"] == "approved"
    assert approved_hyp["approved_version_id"] == v1["id"]
    assert approved_hyp["versions"][0]["is_immutable"] is True
    assert approved_hyp["versions"][0]["reviewed_at"] is not None

    # 4. Attempting to mutate or re-review approved v1 returns 409 CONFLICT
    patch_locked = await client.patch(
        f"/api/v1/projects/{pid}/hypotheses/{hyp['id']}/versions/{v1['id']}",
        headers=owner_headers,
        json={
            "statement": "Attempt to overwrite approved historical hypothesis.",
            "falsification_criteria": "Yield drops below 50%.",
            "rationale": "Updated rationale",
            "independent_variables": [{"name": "Base", "role": "independent"}],
            "dependent_variables": [{"name": "Yield", "role": "dependent"}],
            "supporting_citations": [{"ref_id": str(owner_ctx["finding"].id), "target_type": "finding"}],
            "proposed_validation_method": "Control trial",
            "limitations": "Needs validation",
        },
    )
    assert patch_locked.status_code == 409
    assert patch_locked.json()["error"]["code"] == "HYPOTHESIS_VERSION_IMMUTABLE"

    # 5. Creating a revision appends v2 while keeping approved v1 intact
    rev_resp = await client.post(
        f"/api/v1/projects/{pid}/hypotheses/{hyp['id']}/revisions",
        headers=owner_headers,
        json={
            "statement": "DBU at 85 C maintains yield while avoiding methyl ester hydrolysis.",
            "falsification_criteria": "Hydrolysis > 5% by LC-MS.",
            "rationale": "Follow-up temperature adjustment after 65 C incomplete conversion.",
            "independent_variables": [{"name": "Temperature", "role": "independent", "unit": "C"}],
            "dependent_variables": [{"name": "Yield", "role": "dependent", "unit": "%"}],
            "supporting_citations": [{"ref_id": str(owner_ctx["finding"].id), "target_type": "finding"}],
            "contradictory_citations": [{"ref_id": str(owner_ctx["exp_result"].id), "target_type": "experiment_result"}],
            "proposed_validation_method": "Run 85 C vs 65 C comparison.",
            "limitations": "Correlation does not prove causation.",
        },
    )
    assert rev_resp.status_code == 201
    revised = rev_resp.json()["data"]
    assert revised["current_version_number"] == 2
    assert len(revised["versions"]) == 2
    assert revised["versions"][0]["is_immutable"] is True
    assert revised["versions"][1]["version_number"] == 2
    assert revised["versions"][1]["approval_status"] == "pending_review"


@pytest.mark.asyncio
async def test_rdkit_chemical_endpoints_when_rdkit_installed(
    client: AsyncClient,
    fake_session: FakeAsyncSession,
) -> None:
    try:
        import rdkit  # noqa: F401
    except ImportError:
        pytest.skip("RDKit wheel not installed in container environment.")

    ctx = _seed_user_project_and_evidence(fake_session, "rdkit@labgenius.org")
    headers = {"Authorization": f"Bearer fake-access-{ctx['user'].id}"}
    pid = str(ctx["project"].id)

    bad = await client.post("/api/v1/chemistry/analyze", headers=headers, json={"smiles": "not-a-smiles"})
    assert bad.status_code == 422

    ok = await client.post("/api/v1/chemistry/analyze", headers=headers, json={"smiles": "COc1ccc(Br)cc1"})
    assert ok.status_code == 200
    desc = ok.json()["data"]
    assert desc["canonical_smiles"] == "COc1ccc(Br)cc1"
    assert desc["molecular_weight"] > 180
    assert desc["claims_policy"]["validates_reaction_feasibility"] is False

    rxn = await client.post(
        f"/api/v1/projects/{pid}/reactions",
        headers=headers,
        json={
            "reaction_smiles": "COc1ccc(Br)cc1.OB(O)c1ccccc1>O>COc1ccc(-c2ccccc2)cc1",
            "reaction_family": "Suzuki-Miyaura",
        },
    )
    assert rxn.status_code == 201
    assert len(rxn.json()["data"]["components"]) == 4
