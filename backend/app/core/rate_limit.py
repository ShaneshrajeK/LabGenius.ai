"""FastAPI dependencies for sliding-window rate limiting (zero Redis dependency)."""

from __future__ import annotations

from fastapi import Depends, Request, status

from app.core.audit import record_audit_event
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.rate_limiter import SlidingWindowRateLimiter


def extract_client_ip(request: Request) -> str:
    """Resolve client IP safely from direct socket or proxy headers."""
    forwarded = request.headers.get("X-Forwarded-For", "").strip()
    if forwarded:
        candidate = forwarded.split(",")[0].strip()
        if candidate:
            return candidate
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


_limiter = SlidingWindowRateLimiter(window_seconds=60.0)


def get_rate_limiter() -> SlidingWindowRateLimiter:
    return _limiter


async def enforce_auth_rate_limit(
    request: Request,
    settings: Settings = Depends(get_settings),
    limiter: SlidingWindowRateLimiter = Depends(get_rate_limiter),
) -> None:
    """FastAPI dependency protecting login/registration endpoints against brute-force bursts."""
    client_ip = extract_client_ip(request)
    key = f"auth:{client_ip}:{request.url.path}"
    allowed, retry_after = limiter.check(key, limit=settings.rate_limit_auth_per_min)
    if not allowed:
        record_audit_event(
            action="rate_limit.auth",
            outcome="blocked",
            resource_type="endpoint",
            resource_id=request.url.path,
            client_ip=client_ip,
            reason=f"Exceeded {settings.rate_limit_auth_per_min} requests/min",
        )
        raise AppError(
            code="RATE_LIMITED",
            message="Too many authentication requests. Please retry shortly.",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            details={"retry_after_seconds": retry_after},
        )


async def enforce_api_rate_limit(
    request: Request,
    settings: Settings = Depends(get_settings),
    limiter: SlidingWindowRateLimiter = Depends(get_rate_limiter),
) -> None:
    """FastAPI dependency enforcing per-IP request throttling on protected API routes."""
    client_ip = extract_client_ip(request)
    key = f"api:{client_ip}:{request.url.path}"
    allowed, retry_after = limiter.check(key, limit=settings.rate_limit_api_per_min)
    if not allowed:
        record_audit_event(
            action="rate_limit.api",
            outcome="blocked",
            resource_type="endpoint",
            resource_id=request.url.path,
            client_ip=client_ip,
            reason=f"Exceeded {settings.rate_limit_api_per_min} requests/min",
        )
        raise AppError(
            code="RATE_LIMITED",
            message="API rate limit exceeded. Please retry shortly.",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            details={"retry_after_seconds": retry_after},
        )
