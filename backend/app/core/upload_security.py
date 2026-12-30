"""File upload validation, magic-byte inspection, SHA-256 hashing, and path confinement."""

from __future__ import annotations

import hashlib
import os
import re
from dataclasses import dataclass
from http import HTTPStatus
from pathlib import Path
from uuid import UUID

from app.core.exceptions import AppError

ALLOWED_UPLOAD_MIME_TYPES: frozenset[str] = frozenset({"application/pdf"})
_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_PDF_MAGIC = b"%PDF-"


@dataclass(frozen=True, slots=True)
class ValidatedUpload:
    """Normalized, verified upload metadata ready for private storage persistence."""

    sanitized_filename: str
    mime_type: str
    file_size_bytes: int
    sha256: str
    storage_relative_path: str


def sanitize_filename(raw_filename: str) -> str:
    """Strip directory components and reject traversal, null bytes, or unsafe characters."""
    if not raw_filename or "\x00" in raw_filename:
        raise AppError(
            code="INVALID_FILENAME",
            message="Upload filename is empty or contains invalid characters.",
            status_code=HTTPStatus.BAD_REQUEST,
        )
    if ".." in raw_filename or "/" in raw_filename or "\\" in raw_filename:
        raise AppError(
            code="INVALID_FILENAME",
            message="Upload filename must not contain path separators or traversal sequences.",
            status_code=HTTPStatus.BAD_REQUEST,
        )
    cleaned = _SAFE_FILENAME_RE.sub("_", raw_filename).strip("._")
    if not cleaned or not cleaned.lower().endswith(".pdf"):
        raise AppError(
            code="UNSUPPORTED_FILE_TYPE",
            message="Only valid .pdf document uploads are permitted.",
            status_code=HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
        )
    return cleaned[:160]


def confine_storage_path(*, base_dir: Path, project_id: UUID, sha256: str, filename: str) -> Path:
    """Resolve storage path and verify strict confinement within base_dir."""
    resolved_base = base_dir.resolve()
    candidate = (resolved_base / str(project_id) / f"{sha256}_{filename}").resolve()
    base_prefix = str(resolved_base) + os.sep
    if not str(candidate).startswith(base_prefix):
        raise AppError(
            code="STORAGE_PATH_VIOLATION",
            message="Resolved upload path escapes permitted storage directory.",
            status_code=HTTPStatus.BAD_REQUEST,
        )
    return candidate


def validate_pdf_upload(
    *,
    filename: str,
    content_type: str | None,
    payload: bytes,
    project_id: UUID,
    max_size_bytes: int = 50 * 1024 * 1024,
    base_storage_dir: Path = Path("/var/lib/labgenius/uploads"),
) -> ValidatedUpload:
    """Validate upload size, filename safety, MIME allowlist, PDF magic header, and SHA-256."""
    sanitized_name = sanitize_filename(filename)

    normalized_mime = (content_type or "").split(";", 1)[0].strip().lower()
    if normalized_mime not in ALLOWED_UPLOAD_MIME_TYPES:
        raise AppError(
            code="UNSUPPORTED_MEDIA_TYPE",
            message="Only application/pdf uploads are permitted.",
            status_code=HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
        )

    size = len(payload)
    if size == 0:
        raise AppError(
            code="EMPTY_UPLOAD",
            message="Uploaded file must not be empty.",
            status_code=HTTPStatus.BAD_REQUEST,
        )
    if size > max_size_bytes:
        raise AppError(
            code="PAYLOAD_TOO_LARGE",
            message=f"Upload exceeds maximum allowed size of {max_size_bytes} bytes.",
            status_code=HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
        )

    if not payload.startswith(_PDF_MAGIC):
        raise AppError(
            code="INVALID_FILE_SIGNATURE",
            message="File header does not match a valid PDF document.",
            status_code=HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
        )

    digest = hashlib.sha256(payload).hexdigest()
    confined = confine_storage_path(
        base_dir=base_storage_dir,
        project_id=project_id,
        sha256=digest,
        filename=sanitized_name,
    )
    rel_path = confined.relative_to(base_storage_dir.resolve()).as_posix()
    return ValidatedUpload(
        sanitized_filename=sanitized_name,
        mime_type=normalized_mime,
        file_size_bytes=size,
        sha256=digest,
        storage_relative_path=rel_path,
    )
