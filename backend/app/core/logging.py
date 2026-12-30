"""Structured JSON logging with request correlation and credential redaction."""

from __future__ import annotations

import contextvars
import json
import logging
import re
import sys
from datetime import UTC, datetime
from typing import Any

request_id_ctx: contextvars.ContextVar[str] = contextvars.ContextVar("request_id", default="-")

_CREDENTIAL_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(Bearer\s+)[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE), r"\1[REDACTED]"),
    (
        re.compile(r"(postgresql(?:\+\w+)?://[^:\s]+:)[^@\s]+(@)", re.IGNORECASE),
        r"\1[REDACTED]\2",
    ),
    (
        re.compile(r"((?:api[_-]?key|secret|password|token)\s*[=:]\s*)[^\s,;]+", re.IGNORECASE),
        r"\1[REDACTED]",
    ),
)


def redact_sensitive_text(message: str) -> str:
    """Strip bearer tokens, database passwords, and inline secret patterns from log strings."""
    cleaned = message
    for pattern, replacement in _CREDENTIAL_PATTERNS:
        cleaned = pattern.sub(replacement, cleaned)
    return cleaned


class StructuredJsonFormatter(logging.Formatter):
    """Formats log records as single-line JSON with correlation metadata."""

    def __init__(self, *, service_name: str, environment: str) -> None:
        super().__init__()
        self._service_name = service_name
        self._environment = environment

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(tz=UTC).isoformat(),
            "level": record.levelname,
            "service": self._service_name,
            "environment": self._environment,
            "logger": record.name,
            "request_id": getattr(record, "request_id", request_id_ctx.get()),
            "message": redact_sensitive_text(record.getMessage()),
        }
        for extra_key in ("method", "path", "status_code", "duration_ms"):
            val = getattr(record, extra_key, None)
            if val is not None:
                payload[extra_key] = val

        if record.exc_info and record.exc_info[0] is not None:
            payload["exception_type"] = record.exc_info[0].__name__

        return json.dumps(payload, separators=(",", ":"), ensure_ascii=True)


class StructuredTextFormatter(logging.Formatter):
    """Human-readable log formatter for local development with secret redaction."""

    def format(self, record: logging.LogRecord) -> str:
        req_id = getattr(record, "request_id", request_id_ctx.get())
        msg = redact_sensitive_text(record.getMessage())
        return f"{record.levelname:<7} [{req_id}] {record.name}: {msg}"


def configure_logging(
    *,
    level: str = "INFO",
    log_format: str = "json",
    service_name: str = "labgenius-backend",
    environment: str = "development",
) -> None:
    """Configure root logger deterministically without duplicating handlers."""
    root = logging.getLogger()
    root.setLevel(getattr(logging, level.upper(), logging.INFO))

    handler = logging.StreamHandler(stream=sys.stdout)
    if log_format == "json":
        handler.setFormatter(
            StructuredJsonFormatter(service_name=service_name, environment=environment)
        )
    else:
        handler.setFormatter(StructuredTextFormatter())

    root.handlers = [handler]
    for noisy_logger in ("uvicorn.access", "sqlalchemy.engine"):
        logging.getLogger(noisy_logger).setLevel(logging.WARNING)
