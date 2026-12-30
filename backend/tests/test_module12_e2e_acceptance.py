"""Module 12 End-to-End 13-Step Acceptance Suite for LABGENIUS.

Exercises the complete scientific lifecycle against FastAPI /api/v1 routes using:
- Explicit synthetic software-test fixtures (never presented as real experimental data).
- MockTransport adapters for OpenAlex / Crossref HTTP calls.
- In-memory Storage, PyMuPDF/Gemini, and BGE-small test doubles cleanly injected via
  FastAPI dependency overrides.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import jwt
import pytest
from app.api.v1.datasets import get_dataset_storage_dep
from app.api.v1.documents import (
    get_extraction_provider_dep,
    get_pdf_parser_dep,
    get_storage_service_dep,
)
from app.api.v1.hypotheses import get_hypothesis_provider_dep
from app.api.v1.literature import _literature_service_dep
from app.api.v1.retrieval import get_embedding_service_dep
from app.core.config import Settings
from app.core.literature_cache import LiteratureTTLCache
from app.core.pdf_utils import ParsedPage
from app.schemas.hypothesis import (
    GeminiCitationItem,
    GeminiHypothesisDraftOutput,
    HypothesisVariableSpec,
)
from app.services.literature.aggregator import LiteratureDiscoveryService
from app.services.literature.crossref import CrossrefAdapter
from app.services.literature.openalex import OpenAlexAdapter
from app.services.retrieval.embeddings import CachedEmbeddingService, EmbeddingLRUCache
from fastapi import FastAPI
from httpx import AsyncClient
from tests.conftest import FakeAsyncSession
from tests.fixtures.literature_fixtures import (
    CROSSREF_SEARCH_FIXTURE,
    OPENALEX_SEARCH_FIXTURE,
)
from tests.test_documents_module06 import (
    FixtureGeminiExtractor,
    FixturePDFParser,
    InMemoryStorageDouble,
)
from tests.test_experimental_data_module09 import _FakeDatasetStorage
from tests.test_retrieval_module07 import DeterministicSemanticTestProvider


def _mint_hs256_jwt(settings: Settings, *, user_id: UUID, email: str) -> str:
    now = datetime.now(tz=UTC)
    payload = {
        "sub": str(user_id),
        "email": email,
        "role": "authenticated",
        "aud": settings.supabase_jwt_audience,
        "iss": settings.resolved_issuer,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=1)).timestamp()),
    }
    secret = settings.supabase_jwt_secret.get_secret_value()  # type: ignore[union-attr]
    return jwt.encode(payload, secret, algorithm="HS256")


class _AcceptanceHypothesisProvider:
    provider_name = "gemini"
    model_name = "gemini-helium"

    def __init__(self, *, finding_id: str) -> None:
        self._finding_id = finding_id

    async def generate_hypothesis(
        self, *, context_payload: dict[str, Any]
    ) -> GeminiHypothesisDraftOutput:
        assert context_payload["approved_literature_findings"]
        return GeminiHypothesisDraftOutput(
            title="Synthetic Test Fixture: Mild aqueous base improves coupling yield",
            statement=(
                "Synthetic software-test hypothesis: K3PO4 in aqueous acetonitrile supports "
                "high conversion at 75-95 °C."
            ),
            scientific_rationale="Derived solely from verified synthetic fixture findings.",
            falsification_criteria="Falsified if observed yield drops below 65% under baseline.",
            independent_variables=[
                HypothesisVariableSpec(
                    name="Temperature",
                    role="independent",
                    range_or_values="60-110 °C",
                )
            ],
            dependent_variables=[
                HypothesisVariableSpec(
                    name="Isolated Yield",
                    role="dependent",
                    unit="%",
                )
            ],
            supporting_evidence_refs=[
                GeminiCitationItem(
                    ref_id=self._finding_id,
                    target_type="finding",
                    rationale="Verified synthetic extraction quote from Experimental Section.",
                )
            ],
            contradictory_evidence_refs=[],
            assumptions=["Synthetic test fixture assumption; not real wet-lab data."],
            unverified_claims=[],
            proposed_validation_method="Controlled replicate validation protocol.",
            limitations="Synthetic end-to-end verification fixture.",
        )


@pytest.mark.asyncio
async def test_module12_complete_13_step_end_to_end_acceptance_workflow(
    client: AsyncClient,
    app_instance: FastAPI,
    test_settings: Settings,
    fake_session: FakeAsyncSession,
) -> None:
    """Walk all 13 Module 12 acceptance steps against live FastAPI routers."""
    # Override external providers with deterministic CI doubles
    oa_transport = httpx.MockTransport(
        lambda _req: httpx.Response(200, json=OPENALEX_SEARCH_FIXTURE)
    )
    cr_transport = httpx.MockTransport(
        lambda _req: httpx.Response(200, json=CROSSREF_SEARCH_FIXTURE)
    )
    lit_service = LiteratureDiscoveryService(
        adapters={
            "openalex": OpenAlexAdapter(
                contact_email="ci@labgenius.org",
                max_retries=0,
                transport=oa_transport,
            ),
            "crossref": CrossrefAdapter(
                contact_email="ci@labgenius.org",
                max_retries=0,
                transport=cr_transport,
            ),
        },
        cache=LiteratureTTLCache(ttl_seconds=300, max_entries=64),
    )
    pdf_storage = InMemoryStorageDouble()
    pdf_parser = FixturePDFParser(
        pages=[
            ParsedPage(
                page_num=1,
                text=(
                    "Abstract\nSynthetic test PDF abstract.\n\n"
                    "Experimental Section\n"
                    "4-Bromoanisole (1.0 mmol) and phenylboronic acid (1.2 mmol) were heated at 80 °C."
                ),
            )
        ]
    )
    gemini_extractor = FixtureGeminiExtractor()
    embed_service = CachedEmbeddingService(
        provider=DeterministicSemanticTestProvider(),
        cache=EmbeddingLRUCache(max_entries=256, ttl_seconds=600),
    )
    ds_storage = _FakeDatasetStorage()

    app_instance.dependency_overrides[_literature_service_dep] = lambda: lit_service
    app_instance.dependency_overrides[get_storage_service_dep] = lambda: pdf_storage
    app_instance.dependency_overrides[get_pdf_parser_dep] = lambda: pdf_parser
    app_instance.dependency_overrides[get_extraction_provider_dep] = lambda: gemini_extractor
    app_instance.dependency_overrides[get_embedding_service_dep] = lambda: embed_service
    app_instance.dependency_overrides[get_dataset_storage_dep] = lambda: ds_storage

    # ── Step 1: Register and log in ──────────────────────────────────────────
    email = "e2e-researcher@labgenius.org"
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Password1234", "full_name": "E2E Researcher"},
    )
    assert reg.status_code == 201
    user_id = UUID(reg.json()["data"]["user"]["id"])

    login = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "Password1234"},
    )
    assert login.status_code == 200
    assert login.json()["data"]["access_token"] is not None

    auth_headers = {
        "Authorization": f"Bearer {_mint_hs256_jwt(test_settings, user_id=user_id, email=email)}"
    }

    # ── Step 2: Create a research project and configure variable schema ──────
    proj_res = await client.post(
        "/api/v1/projects",
        headers=auth_headers,
        json={
            "title": "Synthetic Suzuki Optimization E2E",
            "slug": f"e2e-suzuki-{uuid4().hex[:6]}",
            "domain": "catalysis",
            "research_objective": "Maximize synthetic fixture yield above 88% under bounded conditions",
        },
    )
    assert proj_res.status_code == 201
    project_id = proj_res.json()["data"]["id"]

    schema_res = await client.put(
        f"/api/v1/projects/{project_id}/schema",
        headers=auth_headers,
        json={
            "research_objective": "Maximize synthetic fixture yield above 88%",
            "experiment_schema": {
                "independent_variables": [
                    {
                        "key": "temperature_c",
                        "label": "Temperature",
                        "role": "independent",
                        "variable_type": "numerical",
                        "unit": "°C",
                        "required": True,
                        "min_value": 50,
                        "max_value": 115,
                    },
                    {
                        "key": "catalyst_mol_pct",
                        "label": "Catalyst Loading",
                        "role": "independent",
                        "variable_type": "numerical",
                        "unit": "mol%",
                        "required": True,
                        "min_value": 0.5,
                        "max_value": 5.0,
                    },
                    {
                        "key": "base",
                        "label": "Base",
                        "role": "independent",
                        "variable_type": "categorical",
                        "required": True,
                        "allowed_values": ["K3PO4", "DBU"],
                    },
                ],
                "dependent_variables": [
                    {
                        "key": "yield_pct",
                        "label": "Isolated Yield",
                        "role": "dependent",
                        "variable_type": "numerical",
                        "unit": "%",
                        "required": True,
                        "min_value": 0,
                        "max_value": 100,
                    }
                ],
                "constraints": [
                    {
                        "id": "max_temp_budget",
                        "name": "Bounded Mild Thermal Window",
                        "constraint_type": "expression",
                        "expression": "temperature_c <= 115",
                        "variable_keys": ["temperature_c"],
                    }
                ],
            },
        },
    )
    assert schema_res.status_code == 200

    q_res = await client.post(
        f"/api/v1/projects/{project_id}/questions",
        headers=auth_headers,
        json={
            "question_text": "Does K3PO4 at 85-95 °C improve yield in the synthetic benchmark fixture?",
            "target_metric": "yield_pct",
            "priority": 1,
        },
    )
    assert q_res.status_code == 201
    question_id = q_res.json()["data"]["id"]

    # ── Step 3: Search scientific literature and save a paper ────────────────
    lit_res = await client.get(
        "/api/v1/literature/search",
        headers=auth_headers,
        params={"topic": "Suzuki-Miyaura cross-coupling", "page": 1, "per_page": 5},
    )
    assert lit_res.status_code == 200
    items = lit_res.json()["data"]["items"]
    assert len(items) >= 1

    saved_paper = await client.post(
        f"/api/v1/projects/{project_id}/papers",
        headers=auth_headers,
        json=items[0],
    )
    assert saved_paper.status_code in (200, 201)

    # ── Step 4: Upload a PDF paper and inspect extracted findings ────────────
    fake_pdf = b"%PDF-1.4\n% Synthetic software-test PDF fixture\n"
    up_pdf = await client.post(
        f"/api/v1/projects/{project_id}/documents/upload",
        headers=auth_headers,
        data={"title": "Synthetic Coupling Paper", "doi": "10.1021/e2e.test.001"},
        files={"file": ("synthetic_fixture.pdf", fake_pdf, "application/pdf")},
    )
    assert up_pdf.status_code == 201
    doc_payload = up_pdf.json()["data"]
    assert doc_payload["findings_created"] >= 1

    findings_res = await client.get(
        f"/api/v1/projects/{project_id}/findings",
        headers=auth_headers,
    )
    assert findings_res.status_code == 200
    findings = findings_res.json()["data"]
    assert len(findings) >= 1
    first_finding_id = findings[0]["id"]

    # ── Step 5: Verify findings and query semantic evidence (pgvector) ───────
    ver_res = await client.patch(
        f"/api/v1/projects/{project_id}/findings/{first_finding_id}/verify",
        headers=auth_headers,
        json={"verification_status": "approved", "verification_note": "Verified in E2E step 5"},
    )
    assert ver_res.status_code == 200
    assert ver_res.json()["data"]["verification_status"] == "approved"

    idx_res = await client.post(
        f"/api/v1/projects/{project_id}/retrieval/index",
        headers=auth_headers,
        json={},
    )
    assert idx_res.status_code == 200
    assert idx_res.json()["data"]["chunks_embedded"] >= 1

    search_res = await client.post(
        f"/api/v1/projects/{project_id}/retrieval/search",
        headers=auth_headers,
        json={"query": "4-Bromoanisole phenylboronic acid 80 °C", "top_k": 5, "min_similarity": 0.1},
    )
    assert search_res.status_code == 200
    assert len(search_res.json()["data"]["results"]) >= 1

    # ── Step 6: Chemical SMILES intelligence + generate & approve hypothesis ─
    chem_res = await client.post(
        "/api/v1/chemistry/analyze",
        headers=auth_headers,
        json={"smiles": "COc1ccc(Br)cc1"},
    )
    assert chem_res.status_code == 200
    assert chem_res.json()["data"]["claims_policy"]["validates_reaction_feasibility"] is False

    app_instance.dependency_overrides[get_hypothesis_provider_dep] = (
        lambda: _AcceptanceHypothesisProvider(finding_id=first_finding_id)
    )
    hyp_gen = await client.post(
        f"/api/v1/projects/{project_id}/hypotheses/generate",
        headers=auth_headers,
        json={"question_id": question_id, "finding_ids": [first_finding_id]},
    )
    assert hyp_gen.status_code == 201
    hyp_id = hyp_gen.json()["data"]["id"]
    hyp_ver_id = hyp_gen.json()["data"]["versions"][0]["id"]

    hyp_rev = await client.post(
        f"/api/v1/projects/{project_id}/hypotheses/{hyp_id}/versions/{hyp_ver_id}/review",
        headers=auth_headers,
        json={"decision": "approved", "review_note": "Approved in E2E step 6"},
    )
    assert hyp_rev.status_code == 200
    assert hyp_rev.json()["data"]["versions"][0]["is_immutable"] is True

    # ── Step 7: Upload synthetic experimental CSV dataset & verify schema ────
    # Explicitly labeled synthetic software-test CSV (never real lab observations)
    synthetic_csv = (
        "temperature_c,catalyst_mol_pct,base,reaction_group,yield_pct\n"
        "55,1.0,K3PO4,grp-1,51.2\n"
        "65,1.5,K3PO4,grp-1,63.5\n"
        "75,2.0,K3PO4,grp-2,76.4\n"
        "85,2.5,K3PO4,grp-2,84.9\n"
        "95,3.0,K3PO4,grp-3,90.1\n"
        "105,3.5,K3PO4,grp-3,88.2\n"
        "60,1.2,DBU,grp-4,54.0\n"
        "70,1.8,DBU,grp-4,68.2\n"
        "80,2.2,DBU,grp-5,79.5\n"
        "90,2.8,DBU,grp-5,87.4\n"
        "100,3.2,DBU,grp-6,89.6\n"
        "110,4.0,DBU,grp-6,84.1\n"
    ).encode("utf-8")

    ds_up = await client.post(
        f"/api/v1/projects/{project_id}/datasets/upload",
        headers=auth_headers,
        data={
            "name": "synthetic_software_test_fixture",
            "provenance_category": "user_entered",
            "reaction_family": "Suzuki-Miyaura",
        },
        files={"file": ("synthetic_fixture.csv", synthetic_csv, "text/csv")},
    )
    assert ds_up.status_code == 201
    dataset_version_id = ds_up.json()["data"]["versions"][0]["id"]

    # ── Step 8: Train baseline Dummy, Random Forest, and GP surrogate models ─
    train_res = await client.post(
        f"/api/v1/projects/{project_id}/models/train",
        headers=auth_headers,
        json={
            "dataset_version_id": dataset_version_id,
            "target_variable": "yield_pct",
            "algorithms": ["dummy", "random_forest", "gaussian_process"],
            "group_column": "reaction_group",
            "random_seed": 42,
        },
    )
    assert train_res.status_code == 201
    train_data = train_res.json()
    assert len(train_data["models"]) == 3
    assert train_data["leakage_checks"]["target_excluded"] is True
    assert train_data["leakage_checks"]["preprocessing_fit_on_train_only"] is True
    best_model_id = train_data["best_model_id"]

    # ── Step 9 & 10: Run constrained BO + verify Random Search benchmark ─────
    opt_run_1 = await client.post(
        f"/api/v1/projects/{project_id}/optimization/runs",
        headers=auth_headers,
        json={
            "dataset_version_id": dataset_version_id,
            "model_version_id": best_model_id,
            "target_variable": "yield_pct",
            "acquisition_fn": "ei",
            "objective_mode": "maximize",
            "xi": 0.01,
            "budget_iters": 3,
            "seed": 42,
            "run_benchmark": True,
        },
    )
    assert opt_run_1.status_code == 201
    run1_data = opt_run_1.json()
    assert len(run1_data["recommendations"]) == 3
    assert run1_data["recommendations"][0]["constraint_validation_status"] == "passed"
    assert run1_data["benchmark_results"]["strictly_sequential_no_future_leakage"] is True
    assert "bayesian_optimization" in run1_data["benchmark_results"]
    assert "random_search" in run1_data["benchmark_results"]
    rec_1_id = run1_data["recommendations"][0]["id"]

    # ── Step 11: Enter new observation & record wet-lab outcome ──────────────
    exp_res = await client.post(
        f"/api/v1/projects/{project_id}/experiments",
        headers=auth_headers,
        json={
            "title": "Synthetic E2E Follow-up Run",
            "provenance_category": "user_entered",
            "notes": "Synthetic verification observation for Step 11.",
        },
    )
    assert exp_res.status_code == 201
    exp_id = exp_res.json()["data"]["id"]

    res_entry = await client.post(
        f"/api/v1/projects/{project_id}/experiments/{exp_id}/results",
        headers=auth_headers,
        json={
            "provenance_category": "user_entered",
            "assay_type": "HPLC",
            "observed_yield_pct": 91.4,
            "measurements": {"temperature_c": 94, "catalyst_mol_pct": 3.1, "base": "K3PO4", "yield_pct": 91.4},
            "source_reference": "E2E-SYNTH-FIXTURE-01",
        },
    )
    assert res_entry.status_code == 201
    exp_result_id = res_entry.json()["data"]["id"]

    rec_rev = await client.patch(
        f"/api/v1/projects/{project_id}/optimization/recommendations/{rec_1_id}/review",
        headers=auth_headers,
        json={
            "approval_status": "observed",
            "observed_experiment_result_id": exp_result_id,
            "actual_observed_value": 91.4,
        },
    )
    assert rec_rev.status_code == 200
    assert rec_rev.json()["actual_observed_value"] == 91.4
    assert rec_rev.json()["evidence_type"] == "predicted"

    # ── Step 12: Repeat optimization cycle 2 ─────────────────────────────────
    opt_run_2 = await client.post(
        f"/api/v1/projects/{project_id}/optimization/runs",
        headers=auth_headers,
        json={
            "dataset_version_id": dataset_version_id,
            "model_version_id": best_model_id,
            "target_variable": "yield_pct",
            "acquisition_fn": "ucb",
            "objective_mode": "maximize",
            "xi": 0.02,
            "budget_iters": 2,
            "seed": 99,
            "run_benchmark": False,
        },
    )
    assert opt_run_2.status_code == 201
    assert len(opt_run_2.json()["recommendations"]) == 2

    # ── Step 13: Generate and export epistemic research report ───────────────
    rep_res = await client.post(
        f"/api/v1/projects/{project_id}/reports/generate",
        headers=auth_headers,
        json={"title": "Module 12 Acceptance E2E Audit Report"},
    )
    assert rep_res.status_code == 201
    report = rep_res.json()
    report_id = report["id"]
    assert len(report["report_sha256"]) == 64
    assert dataset_version_id in report["dataset_version_ids"]
    assert best_model_id in report["model_version_ids"]
    assert run1_data["id"] in report["optimization_run_ids"]

    summary = report["evidence_summary"]
    assert "observed_results" in summary
    assert "researcher_interpretations" in summary
    assert "ai_generated_interpretations" in summary
    assert "model_predictions" in summary

    md_export = await client.get(
        f"/api/v1/projects/{project_id}/reports/{report_id}/export",
        headers=auth_headers,
        params={"format": "markdown"},
    )
    assert md_export.status_code == 200
    assert "Module 12 Acceptance E2E Audit Report" in md_export.text

    json_export = await client.get(
        f"/api/v1/projects/{project_id}/reports/{report_id}/export",
        headers=auth_headers,
        params={"format": "json"},
    )
    assert json_export.status_code == 200
    assert json_export.json()["report_sha256"] == report["report_sha256"]
