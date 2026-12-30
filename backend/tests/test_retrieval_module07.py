"""Module 07 FastAPI integration tests: BGE-small caching, retrieval filters, project isolation, and IR evaluation."""

from __future__ import annotations

import hashlib
import math
import re
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import jwt
import pytest
from app.api.v1.retrieval import get_embedding_service_dep
from app.core.config import Settings
from app.core.retrieval_utils import BGE_SMALL_DIMENSIONS, BGE_SMALL_QUERY_INSTRUCTION
from app.models.enums import EvidenceType
from app.models.literature import (
    DocumentChunk,
    EvidenceReference,
    ExtractedFinding,
    Paper,
    ProjectPaper,
)
from app.models.research import User
from app.services.retrieval.embeddings import CachedEmbeddingService, EmbeddingLRUCache
from fastapi import FastAPI
from httpx import AsyncClient

_WORD_RE = re.compile(r"[a-z0-9\-+.°%]+", re.IGNORECASE)


def _mint_jwt(settings: Settings, *, sub: UUID, email: str) -> str:
    now = datetime.now(tz=UTC)
    payload = {
        "sub": str(sub),
        "email": email,
        "role": "authenticated",
        "aud": settings.supabase_jwt_audience,
        "iss": settings.resolved_issuer,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=1)).timestamp()),
    }
    return jwt.encode(
        payload,
        settings.supabase_jwt_secret.get_secret_value(),  # type: ignore[union-attr]
        algorithm="HS256",
    )


class DeterministicSemanticTestProvider:
    """384-dim replaceable test embedding provider using signed feature hashing over normalized tokens."""

    provider_name = "test_bge_small_double"
    model_id = "BAAI/bge-small-en-v1.5"
    dimensions = BGE_SMALL_DIMENSIONS
    max_seq_tokens = 512
    license_name = "MIT"

    def __init__(self) -> None:
        self.encode_calls = 0

    def _hash_encode(self, text: str) -> list[float]:
        vec = [0.0] * self.dimensions
        tokens = _WORD_RE.findall(text.lower())
        # Bigrams + unigrams so chemical conditions match cleanly in cosine space
        features = list(tokens) + [f"{tokens[i]}_{tokens[i + 1]}" for i in range(len(tokens) - 1)]
        for feat in features:
            digest = hashlib.sha256(feat.encode("utf-8")).digest()
            idx = int.from_bytes(digest[:4], "little") % self.dimensions
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[idx] += sign
        norm = math.sqrt(sum(v * v for v in vec)) or 1.0
        return [v / norm for v in vec]

    def embed_passages(self, texts: Sequence[str]) -> list[list[float]]:
        self.encode_calls += len(texts)
        return [self._hash_encode(t) for t in texts]

    def embed_queries(self, queries: Sequence[str]) -> list[list[float]]:
        self.encode_calls += len(queries)
        stripped = [
            q.removeprefix(BGE_SMALL_QUERY_INSTRUCTION) for q in queries
        ]
        return [self._hash_encode(q) for q in stripped]


@pytest.mark.asyncio
async def test_retrieval_indexing_caching_filtering_provenance_and_isolation(
    client: AsyncClient,
    app_instance: FastAPI,
    test_settings: Settings,
    fake_session: object,
) -> None:
    provider = DeterministicSemanticTestProvider()
    cached_service = CachedEmbeddingService(
        provider=provider,
        cache=EmbeddingLRUCache(max_entries=256, ttl_seconds=600),
    )
    app_instance.dependency_overrides[get_embedding_service_dep] = lambda: cached_service

    owner_id = uuid4()
    other_id = uuid4()
    fake_session.users[owner_id] = User(id=owner_id, email="alice@lab.org", is_active=True)  # type: ignore[attr-defined]
    fake_session.users[other_id] = User(id=other_id, email="bob@lab.org", is_active=True)  # type: ignore[attr-defined]

    alice_headers = {"Authorization": f"Bearer {_mint_jwt(test_settings, sub=owner_id, email='alice@lab.org')}"}
    bob_headers = {"Authorization": f"Bearer {_mint_jwt(test_settings, sub=other_id, email='bob@lab.org')}"}

    # 1. Verify BGE-small model specification metadata
    model_info_res = await client.get("/api/v1/retrieval/model-info", headers=alice_headers)
    assert model_info_res.status_code == 200
    info = model_info_res.json()["data"]
    assert info["model_id"] == "BAAI/bge-small-en-v1.5"
    assert info["dimensions"] == 384
    assert info["max_seq_tokens"] == 512
    assert info["license"] == "MIT"

    # 2. Alice creates private project with two papers (one duplicated excerpt) + findings + evidence reference
    proj_a_res = await client.post(
        "/api/v1/projects",
        headers=alice_headers,
        json={"title": "Micellar Coupling Evidence", "slug": "micellar-evidence", "visibility": "private"},
    )
    assert proj_a_res.status_code == 201
    proj_a_id = UUID(proj_a_res.json()["data"]["id"])

    # Bob creates his own private project
    proj_b_res = await client.post(
        "/api/v1/projects",
        headers=bob_headers,
        json={"title": "Bob Secret Project", "slug": "bob-secret-proj", "visibility": "private"},
    )
    assert proj_b_res.status_code == 201
    proj_b_id = UUID(proj_b_res.json()["data"]["id"])

    paper1_id = uuid4()
    paper2_id = uuid4()
    bob_paper_id = uuid4()

    fake_session.add(  # type: ignore[attr-defined]
        Paper(
            id=paper1_id,
            uploaded_by=owner_id,
            title="Aqueous TPGS-750-M Suzuki Protocol",
            doi="10.1021/jacs.0c12345",
            publication_year=2023,
            source_provider="researcher_upload",
            sha256="1" * 64,
        )
    )
    fake_session.add(  # type: ignore[attr-defined]
        Paper(
            id=paper2_id,
            uploaded_by=owner_id,
            title="Electrochemical CO2 Reduction over Copper",
            doi="10.1021/acscatal.1c04512",
            publication_year=2021,
            source_provider="openalex",
            sha256="2" * 64,
        )
    )
    fake_session.add(  # type: ignore[attr-defined]
        Paper(
            id=bob_paper_id,
            uploaded_by=other_id,
            title="Bob Proprietary Catalyst Screen",
            doi="10.1000/bob-private",
            publication_year=2024,
            source_provider="researcher_upload",
            sha256="3" * 64,
        )
    )

    fake_session.add(ProjectPaper(project_id=proj_a_id, paper_id=paper1_id, added_by=owner_id))  # type: ignore[attr-defined]
    fake_session.add(ProjectPaper(project_id=proj_a_id, paper_id=paper2_id, added_by=owner_id))  # type: ignore[attr-defined]
    fake_session.add(ProjectPaper(project_id=proj_b_id, paper_id=bob_paper_id, added_by=other_id))  # type: ignore[attr-defined]

    chunk_suzuki_id = uuid4()
    chunk_dup_id = uuid4()
    chunk_co2_id = uuid4()
    chunk_bob_id = uuid4()

    shared_text = "4-Bromoanisole and phenylboronic acid reacted with Pd(OAc)2 (0.5 mol%) and SPhos in aqueous TPGS-750-M at 45 °C giving 94% yield."
    fake_session.add(  # type: ignore[attr-defined]
        DocumentChunk(
            id=chunk_suzuki_id,
            paper_id=paper1_id,
            page_num=2,
            chunk_index=0,
            section_title="Experimental Section",
            content=shared_text,
            token_count=32,
        )
    )
    # Exact duplicate excerpt attached on page 3 of paper2 to test deduplication
    fake_session.add(  # type: ignore[attr-defined]
        DocumentChunk(
            id=chunk_dup_id,
            paper_id=paper2_id,
            page_num=1,
            chunk_index=0,
            section_title="Experimental Section",
            content=shared_text,
            token_count=32,
        )
    )
    fake_session.add(  # type: ignore[attr-defined]
        DocumentChunk(
            id=chunk_co2_id,
            paper_id=paper2_id,
            page_num=4,
            chunk_index=1,
            section_title="Results and Discussion",
            content="Oxide-derived Cu electrodes in 0.1 M KHCO3 achieved 64% Faradaic efficiency toward ethylene at -1.05 V vs RHE.",
            token_count=26,
        )
    )
    fake_session.add(  # type: ignore[attr-defined]
        DocumentChunk(
            id=chunk_bob_id,
            paper_id=bob_paper_id,
            page_num=1,
            chunk_index=0,
            section_title="Experimental Section",
            content="Proprietary secret Suzuki ligand XPhos TPGS-750-M 99% yield confidential.",
            token_count=16,
        )
    )

    finding_id = uuid4()
    fake_session.add(  # type: ignore[attr-defined]
        ExtractedFinding(
            id=finding_id,
            project_id=proj_a_id,
            paper_id=paper1_id,
            chunk_id=chunk_suzuki_id,
            category="reaction_yield",
            page_num=2,
            section_title="Experimental Section",
            evidence_text="aqueous TPGS-750-M at 45 °C giving 94% yield",
            extracted_value="94",
            unit="%",
            finding_text="Micellar Suzuki coupling delivered 94% yield at 45 °C.",
            evidence_type=EvidenceType.AI_INTERPRETED,
            confidence=0.95,
            verification_status="approved",
        )
    )
    fake_session.add(  # type: ignore[attr-defined]
        EvidenceReference(
            project_id=proj_a_id,
            finding_id=finding_id,
            target_type="extracted_finding",
            support_stance="supports",
            rationale="Primary literature yield observation in aqueous TPGS-750-M.",
        )
    )

    # 3. Index Alice's project chunks -> identical duplicate chunk is encoded once & cached
    idx1 = await client.post(
        f"/api/v1/projects/{proj_a_id}/retrieval/index",
        headers=alice_headers,
        json={},
    )
    assert idx1.status_code == 200
    idx1_data = idx1.json()["data"]
    assert idx1_data["chunks_evaluated"] == 3
    assert idx1_data["chunks_embedded"] == 3
    assert provider.encode_calls == 2  # shared_text encoded once + co2rr encoded once!

    # Second index run skips all 3 cached chunks without invoking encoder
    idx2 = await client.post(
        f"/api/v1/projects/{proj_a_id}/retrieval/index",
        headers=alice_headers,
        json={},
    )
    assert idx2.status_code == 200
    assert idx2.json()["data"]["chunks_embedded"] == 0
    assert idx2.json()["data"]["chunks_skipped_cached"] == 3
    assert provider.encode_calls == 2

    # 4. Semantic search returns top-k grounded results, deduplicates shared_text, and hydrates findings + refs
    search1 = await client.post(
        f"/api/v1/projects/{proj_a_id}/retrieval/search",
        headers=alice_headers,
        json={
            "query": "Pd(OAc)2 SPhos aqueous TPGS-750-M 45 °C yield",
            "top_k": 5,
            "min_similarity": 0.15,
            "deduplicate": True,
        },
    )
    assert search1.status_code == 200
    s_data = search1.json()["data"]
    assert s_data["duplicates_removed"] == 1
    assert len(s_data["results"]) >= 1
    top_hit = s_data["results"][0]
    assert top_hit["doi"] == "10.1021/jacs.0c12345"
    assert top_hit["page_num"] == 2
    assert top_hit["section_title"] == "Experimental Section"
    assert top_hit["duplicate_sources_count"] == 2
    assert len(top_hit["extracted_findings"]) == 1
    assert top_hit["extracted_findings"][0]["extracted_value"] == "94"
    assert len(top_hit["evidence_references"]) == 1
    assert top_hit["evidence_references"][0]["support_stance"] == "supports"
    assert all(r["source_paper"]["paper_id"] != str(bob_paper_id) for r in s_data["results"])

    # Repeat identical query -> query_cache_hit is True
    search_cached = await client.post(
        f"/api/v1/projects/{proj_a_id}/retrieval/search",
        headers=alice_headers,
        json={
            "query": "Pd(OAc)2 SPhos aqueous TPGS-750-M 45 °C yield",
            "top_k": 5,
            "min_similarity": 0.15,
        },
    )
    assert search_cached.status_code == 200
    assert search_cached.json()["data"]["query_cache_hit"] is True

    # 5. Paper-level retrieval + metadata filter
    paper_filtered = await client.post(
        f"/api/v1/projects/{proj_a_id}/retrieval/search",
        headers=alice_headers,
        json={
            "query": "copper ethylene Faradaic efficiency",
            "paper_id": str(paper2_id),
            "section_titles": ["Results and Discussion"],
            "page_min": 3,
            "page_max": 5,
            "min_similarity": 0.1,
        },
    )
    assert paper_filtered.status_code == 200
    pf_results = paper_filtered.json()["data"]["results"]
    assert len(pf_results) == 1
    assert pf_results[0]["source_paper"]["paper_id"] == str(paper2_id)
    assert pf_results[0]["page_num"] == 4

    # 6. Project isolation: Bob cannot index or search Alice's private project,
    #    and Alice's Bob-paper query returns 404 PROJECT_PAPER_NOT_FOUND
    assert (
        await client.post(
            f"/api/v1/projects/{proj_a_id}/retrieval/search",
            headers=bob_headers,
            json={"query": "TPGS-750-M"},
        )
    ).status_code == 403
    assert (
        await client.post(
            f"/api/v1/projects/{proj_a_id}/retrieval/index",
            headers=bob_headers,
            json={},
        )
    ).status_code == 403

    # Index Bob's project and verify Alice's search never touches Bob's chunks
    await client.post(f"/api/v1/projects/{proj_b_id}/retrieval/index", headers=bob_headers, json={})
    alice_after_bob = await client.post(
        f"/api/v1/projects/{proj_a_id}/retrieval/search",
        headers=alice_headers,
        json={"query": "Proprietary secret Suzuki ligand XPhos", "min_similarity": 0.05},
    )
    assert alice_after_bob.status_code == 200
    assert all(
        "Proprietary secret" not in item["relevant_text"]
        for item in alice_after_bob.json()["data"]["results"]
    )


@pytest.mark.asyncio
async def test_retrieval_benchmark_evaluation_endpoint(
    client: AsyncClient,
    app_instance: FastAPI,
    test_settings: Settings,
    fake_session: object,
) -> None:
    provider = DeterministicSemanticTestProvider()
    cached_service = CachedEmbeddingService(provider=provider, cache=EmbeddingLRUCache())
    app_instance.dependency_overrides[get_embedding_service_dep] = lambda: cached_service

    uid = uuid4()
    fake_session.users[uid] = User(id=uid, email="eval@lab.org", is_active=True)  # type: ignore[attr-defined]
    headers = {"Authorization": f"Bearer {_mint_jwt(test_settings, sub=uid, email='eval@lab.org')}"}

    proj_res = await client.post(
        "/api/v1/projects",
        headers=headers,
        json={"title": "Benchmark Evaluation Project", "slug": "benchmark-eval"},
    )
    project_id = proj_res.json()["data"]["id"]

    eval_res = await client.post(
        f"/api/v1/projects/{project_id}/retrieval/evaluate",
        headers=headers,
        json={"k_values": [1, 3, 5], "include_per_query": True},
    )
    assert eval_res.status_code == 200
    report = eval_res.json()["data"]
    assert report["dataset_name"] == "labgenius-scientific-retrieval-eval-v1"
    assert report["query_count"] == 6
    assert report["corpus_size"] == 12
    assert report["mean_recall_at_k"]["3"] >= 0.85
    assert report["mean_reciprocal_rank"] >= 0.85
    assert report["mean_ndcg_at_k"]["3"] >= 0.85
    assert len(report["per_query"]) == 6
