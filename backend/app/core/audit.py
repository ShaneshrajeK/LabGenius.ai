"""Structured security audit logging without secret or token exposure."""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

from app.core.logging import redact_sensitive_text, request_id_ctx

audit_logger = logging.getLogger("labgenius.audit")


def record_audit_event(
    *,
    action: str,
    outcome: str,
    actor_user_id: UUID | str | None = None,
    resource_type: str | None = None,
    resource_id: UUID | str | None = None,
    client_ip: str | None = None,
    reason: str | None = None,
) -> dict[str, Any]:
    """Emit a structured security audit event with sensitive values scrubbed."""
    event: dict[str, Any] = {
        "event_category": "security_audit",
        "action": action,
        "outcome": outcome,
        "actor_user_id": str(actor_user_id) if actor_user_id is not None else "anonymous",
        "resource_type": resource_type or "-",
        "resource_id": str(resource_id) if resource_id is not None else "-",
        "client_ip": client_ip or "-",
        "request_id": request_id_ctx.get(),
    }
    if reason:
        event["reason"] = redact_sensitive_text(reason)

    log_fn = audit_logger.warning if outcome in ("denied", "blocked", "error") else audit_logger.info
    log_fn(
        "audit action=%s outcome=%s actor=%s resource=%s:%s",
        event["action"],
        event["outcome"],
        event["actor_user_id"],
        event["resource_type"],
        event["resource_id"],
        extra={"request_id": event["request_id"]},
    )
    return event
