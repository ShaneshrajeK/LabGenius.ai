"""Module 06 FastAPI integration tests using controlled PDF, Storage, and Gemini fixtures."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import jwt
import pytest
from app.api.v1.documents import (
    get_extraction_provider_dep,
    get_pdf_parser_dep,
    get_storage_service_dep,
)
from app.core.config import Settings
from app.core.pdf_utils import ParsedPage, SectionChunkDraft
from app.models.research import User
from app.schemas.documents import GeminiExtractedFindingItem, GeminiExtractionBatchOutput
from app.services.documents.extractor import ExtractionProviderError
from app.services.documents.pdf_parser import PDFParseError
from app.services.documents.storage import StoredObjectInfo
from fastapi import FastAPI
from httpx import AsyncClient


def _make_jwt(settings: Settings, *, sub: UUID, email: str) -> str:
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
        settings.supabase_jwt_secret.get_secret_value(),
        algorithm="HS256",
    )


class InMemoryStorageDouble:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    async def upload_pdf(
        self,
        *,
        owner_id: UUID,
        project_id: UUID,
        sha256: str,
        filename: str,
        payload: bytes,
        access_token: str,
    ) -> StoredObjectInfo:
        path = f"labgenius-papers/{owner_id}/{project_id}/{sha256}_{filename}"
        self.objects[path] = payload
        return StoredObjectInfo(bucket="labgenius-papers", object_path=path, size_bytes=len(payload))

    async def download_pdf(self, *, object_path: str, access_token: str) -> bytes:
        return self.objects[object_path]


class FixturePDFParser:
    parser_engine = "pymupdf"

    def __init__(self, pages: list[ParsedPage], *, total_pages: int | None = None, fail: PDFParseError | None = None) -> None:
        self._pages = pages
        self._total = total_pages if total_pages is not None else len(pages)
        self._fail = fail

    def extract_pages(self, payload: bytes, *, max_pages: int = 80) -> tuple[list[ParsedPage], int]:
        if self._fail is not None:
            raise self._fail
        return self._pages[:max_pages], self._total


class FixtureGeminiExtractor:
    provider_name = "gemini"
    model_name = "gemini-helium"

    def __init__(self, *, fail_once: bool = False, always_fail: bool = False) -> None:
        self.calls = 0
        self._fail_once = fail_once
        self._always_fail = always_fail

    async def extract_from_chunks(
        self, *, chunks: list[SectionChunkDraft], paper_title: str
    ) -> GeminiExtractionBatchOutput:
        self.calls += 1
        if self._always_fail or (self._fail_once and self.calls == 1):
            raise ExtractionProviderError(
                code="GEMINI_RATE_LIMITED",
                message="Upstream Gemini rate limit exceeded.",
                retryable=True,
            )
        return GeminiExtractionBatchOutput(
            findings=[
                GeminiExtractedFindingItem(
                    category="reactants",
                    finding_text="4-Bromoanisole and phenylboronic acid used as cross-coupling partners.",
                    page_num=1,
                    section_title="Experimental Section",
                    evidence_text="4-Bromoanisole (1.0 mmol) and phenylboronic acid (1.2 mmol) were heated at 80 °C.",
                    extracted_value="4-Bromoanisole; phenylboronic acid",
                    unit=None,
                    confidence=0.94,
                    is_ai_interpretation=False,
                ),
                GeminiExtractedFindingItem(
                    category="pressure",
                    finding_text="Reaction pressure was not specified in the procedure.",
                    page_num=1,
                    section_title="Experimental Section",
                    evidence_text="4-Bromoanisole (1.0 mmol) and phenylboronic acid (1.2 mmol) were heated at 80 °C.",
                    extracted_value="not reported",
                    unit="atm",
                    confidence=0.80,
                    is_ai_interpretation=False,
                ),
                GeminiExtractedFindingItem(
                    category="ai_interpretation",
                    finding_text="Aqueous acetonitrile likely stabilizes the active Pd species.",
                    page_num=1,
                    section_title="Results and Discussion",
                    evidence_text="Isolated yield reached 91% in aqueous acetonitrile.",
                    extracted_value=None,
                    unit=None,
                    confidence=0.71,
                    is_ai_interpretation=True,
                ),
            ]
        )


async def _create_project(client: AsyncClient, headers: dict[str, str], slug: str) -> str:
    res = await client.post(
        "/api/v1/projects",
        headers=headers,
        json={"title": f"PDF Study {slug}", "slug": slug, "domain": "chemistry"},
    )
    assert res.status_code == 201
    return str(res.json()["data"]["id"])


@pytest.mark.asyncio
async def test_upload_rejects_invalid_mime_and_non_pdf_signature(
    client: AsyncClient,
    app_instance: FastAPI,
    test_settings: Settings,
    fake_session: object,
) -> None:
    uid = uuid4()
    fake_session.users[uid] = User(id=uid, email="owner@labgenius.org", is_active=True)  # type: ignore[attr-defined]
    headers = {"Authorization": f"Bearer {_make_jwt(test_settings, sub=uid, email='owner@labgenius.org')}"}
    project_id = await _create_project(client, headers, "invalid-pdf-check")

    bad_mime = await client.post(
        f"/api/v1/projects/{project_id}/documents/upload",
        headers=headers,
        files={"file": ("notes.txt", b"hello world", "text/plain")},
    )
    assert bad_mime.status_code == 415

    bad_magic = await client.post(
        f"/api/v1/projects/{project_id}/documents/upload",
        headers=headers,
        files={"file": ("fake.pdf", b"NOT_A_PDF_HEADER", "application/pdf")},
    )
    assert bad_magic.status_code == 415
    assert bad_magic.json()["error"]["code"] == "INVALID_FILE_SIGNATURE"


@pytest.mark.asyncio
async def test_pdf_upload_extraction_provenance_idempotency_and_verification(
    client: AsyncClient,
    app_instance: FastAPI,
    test_settings: Settings,
    fake_session: object,
) -> None:
    uid = uuid4()
    other_uid = uuid4()
    fake_session.users[uid] = User(id=uid, email="lead@labgenius.org", is_active=True)  # type: ignore[attr-defined]
    fake_session.users[other_uid] = User(id=other_uid, email="other@labgenius.org", is_active=True)  # type: ignore[attr-defined]
    headers = {"Authorization": f"Bearer {_make_jwt(test_settings, sub=uid, email='lead@labgenius.org')}"}
    other_headers = {"Authorization": f"Bearer {_make_jwt(test_settings, sub=other_uid, email='other@labgenius.org')}"}

    project_id = await _create_project(client, headers, "suzuki-pdf-study")

    storage = InMemoryStorageDouble()
    parser = FixturePDFParser(
        [
            ParsedPage(
                page_num=1,
                text=(
                    "Experimental Section\n"
                    "4-Bromoanisole (1.0 mmol) and phenylboronic acid (1.2 mmol) were heated at 80 °C.\n"
                    "Results and Discussion\n"
                    "Isolated yield reached 91% in aqueous acetonitrile."
                ),
                char_count=190,
            )
        ]
    )
    extractor = FixtureGeminiExtractor()

    app_instance.dependency_overrides[get_storage_service_dep] = lambda: storage
    app_instance.dependency_overrides[get_pdf_parser_dep] = lambda: parser
    app_instance.dependency_overrides[get_extraction_provider_dep] = lambda: extractor

    pdf_bytes = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF"
    upload_res = await client.post(
        f"/api/v1/projects/{project_id}/documents/upload",
        headers=headers,
        files={"file": ("suzuki_paper.pdf", pdf_bytes, "application/pdf")},
        data={"title": "Suzuki Coupling Protocol", "doi": "https://doi.org/10.1021/jacs.0c12345"},
    )
    assert upload_res.status_code == 201
    body = upload_res.json()["data"]
    assert body["job"]["status"] == "succeeded"
    assert body["job"]["progress_pct"] == 100
    assert body["findings_created"] == 3
    paper_id = body["paper"]["paper_id"]
    assert body["paper"]["doi"] == "10.1021/jacs.0c12345"

    # Duplicate upload reuses Paper and DocumentJob idempotently without re-calling Gemini
    dup_res = await client.post(
        f"/api/v1/projects/{project_id}/documents/upload",
        headers=headers,
        files={"file": ("suzuki_paper.pdf", pdf_bytes, "application/pdf")},
    )
    assert dup_res.status_code == 201
    assert dup_res.json()["data"]["job"]["duplicate_reused"] is True
    assert extractor.calls == 1

    # Chunks & findings preserve provenance and distinguish AI interpretation from observed
    chunks_res = await client.get(f"/api/v1/projects/{project_id}/papers/{paper_id}/chunks", headers=headers)
    assert chunks_res.status_code == 200
    assert len(chunks_res.json()["data"]) >= 1

    findings_res = await client.get(f"/api/v1/projects/{project_id}/findings", headers=headers)
    assert findings_res.status_code == 200
    findings = findings_res.json()["data"]
    assert len(findings) == 3

    pressure = next(f for f in findings if f["category"] == "pressure")
    assert pressure["extracted_value"] is None
    assert pressure["unit"] is None

    interp = next(f for f in findings if f["category"] == "ai_interpretation")
    assert interp["is_ai_interpretation"] is True
    assert interp["evidence_type"] == "ai_interpreted"

    reactant = next(f for f in findings if f["category"] == "reactants")
    assert reactant["page_num"] == 1
    assert reactant["section_title"] == "Experimental Section"

    # Non-owner cannot verify findings
    forbidden = await client.patch(
        f"/api/v1/projects/{project_id}/findings/{reactant['id']}/verify",
        headers=other_headers,
        json={"verification_status": "approved"},
    )
    assert forbidden.status_code == 403

    # Project owner approves finding
    approved = await client.patch(
        f"/api/v1/projects/{project_id}/findings/{reactant['id']}/verify",
        headers=headers,
        json={"verification_status": "approved", "verification_note": "Confirmed against Fig. 1"},
    )
    assert approved.status_code == 200
    assert approved.json()["data"]["verification_status"] == "approved"
    assert approved.json()["data"]["verified_by"] == str(uid)


@pytest.mark.asyncio
async def test_scanned_pdf_fails_honestly_and_transient_gemini_error_recovers_on_retry(
    client: AsyncClient,
    app_instance: FastAPI,
    test_settings: Settings,
    fake_session: object,
) -> None:
    uid = uuid4()
    fake_session.users[uid] = User(id=uid, email="resumer@labgenius.org", is_active=True)  # type: ignore[attr-defined]
    headers = {"Authorization": f"Bearer {_make_jwt(test_settings, sub=uid, email='resumer@labgenius.org')}"}
    project_id = await _create_project(client, headers, "recovery-study")

    storage = InMemoryStorageDouble()
    scanned_parser = FixturePDFParser([ParsedPage(page_num=1, text="", char_count=0, image_count=1)])
    app_instance.dependency_overrides[get_storage_service_dep] = lambda: storage
    app_instance.dependency_overrides[get_pdf_parser_dep] = lambda: scanned_parser
    app_instance.dependency_overrides[get_extraction_provider_dep] = lambda: FixtureGeminiExtractor()

    scanned_res = await client.post(
        f"/api/v1/projects/{project_id}/documents/upload",
        headers=headers,
        files={"file": ("scanned.pdf", b"%PDF-1.4\nscanned", "application/pdf")},
    )
    assert scanned_res.status_code == 201
    scanned_job = scanned_res.json()["data"]["job"]
    assert scanned_job["status"] == "failed"
    assert scanned_job["error_detail"]["code"] == "SCANNED_PDF_OCR_NOT_IMPLEMENTED"
    assert scanned_job["checkpoint"]["ocr_supported"] is False

    # Now test transient 429 recovery from checkpoint without losing parsed chunks
    searchable_parser = FixturePDFParser(
        [
            ParsedPage(
                page_num=1,
                text="Experimental Section\n4-Bromoanisole (1.0 mmol) and phenylboronic acid (1.2 mmol) were heated at 80 °C.",
                char_count=100,
            )
        ]
    )
    flaky_extractor = FixtureGeminiExtractor(fail_once=True)
    app_instance.dependency_overrides[get_pdf_parser_dep] = lambda: searchable_parser
    app_instance.dependency_overrides[get_extraction_provider_dep] = lambda: flaky_extractor

    retry_upload = await client.post(
        f"/api/v1/projects/{project_id}/documents/upload",
        headers=headers,
        files={"file": ("searchable.pdf", b"%PDF-1.4\nsearchable", "application/pdf")},
    )
    assert retry_upload.status_code == 201
    job_data = retry_upload.json()["data"]["job"]
    assert job_data["status"] == "retry_wait"
    assert job_data["checkpoint"]["chunks_created"] >= 1

    resumed = await client.post(
        f"/api/v1/projects/{project_id}/documents/jobs/{job_data['id']}/retry",
        headers=headers,
    )
    assert resumed.status_code == 200
    assert resumed.json()["data"]["status"] == "succeeded"
    assert resumed.json()["data"]["attempt"] == 2
    assert resumed.json()["data"]["checkpoint"]["findings_count"] == 3
