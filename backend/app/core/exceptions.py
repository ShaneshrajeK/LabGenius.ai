"""Framework-agnostic domain exception definitions for LABGENIUS."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any


class AppError(Exception):
    """Domain-level error mapped deterministically to an API error envelope."""

    def __init__(
        self,
        *,
        code: str,
        message: str,
        status_code: int = int(HTTPStatus.BAD_REQUEST),
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = int(status_code)
        self.details = details or {}
