"""Health-check endpoints under /api/v1/health."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.errors import error_envelope
from app.core.logging import request_id_ctx
from app.db.session import check_pgvector_available, get_db_session
from app.schemas.common import (
    ApiEnvelope,
    HealthStatusResponse,
    LivenessResponse,
    ReadinessResponse,
    ResponseMeta,
)

router = APIRouter(prefix="/health", tags=["health"])


def _req_id(request: Request) -> str:
    return getattr(request.state, "request_id", request_id_ctx.get())


@router.get("", response_model=ApiEnvelope[HealthStatusResponse])
async def health_check(
    request: Request,
    settings: Settings = Depends(get_settings),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[HealthStatusResponse] | JSONResponse:
    """Aggregate health endpoint verifying API, PostgreSQL, and pgvector availability."""
    req_id = _req_id(request)
    try:
        await db.execute(text("SELECT 1"))
        vector_ok = await check_pgvector_available(db)
    except Exception:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=error_envelope(
                code="DB_UNAVAILABLE",
                message="Database readiness check failed.",
                request_id=req_id,
            ),
        )

    return ApiEnvelope(
        data=HealthStatusResponse(
            status="ok" if vector_ok else "degraded",
            service=settings.service_name,
            environment=settings.app_env,
            version=settings.app_version,
            db="ok",
            pgvector="ok" if vector_ok else "unavailable",
        ),
        meta=ResponseMeta(request_id=req_id),
    )


@router.get("/live", response_model=ApiEnvelope[LivenessResponse])
async def liveness_probe(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> ApiEnvelope[LivenessResponse]:
    """Process liveness probe (does not query external dependencies)."""
    return ApiEnvelope(
        data=LivenessResponse(
            status="alive",
            service=settings.service_name,
            version=settings.app_version,
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get("/ready", response_model=ApiEnvelope[ReadinessResponse])
async def readiness_probe(
    request: Request,
    settings: Settings = Depends(get_settings),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ReadinessResponse] | JSONResponse:
    """Readiness probe verifying PostgreSQL and pgvector connectivity before serving traffic."""
    req_id = _req_id(request)
    try:
        await db.execute(text("SELECT 1"))
        vector_ok = await check_pgvector_available(db)
    except Exception:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=error_envelope(
                code="DB_UNAVAILABLE",
                message="Database readiness check failed.",
                request_id=req_id,
            ),
        )

    if not vector_ok:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=error_envelope(
                code="PGVECTOR_UNAVAILABLE",
                message="Required pgvector extension is not enabled.",
                request_id=req_id,
            ),
        )

    return ApiEnvelope(
        data=ReadinessResponse(
            status="ready",
            db="ok",
            pgvector="ok",
            version=settings.app_version,
        ),
        meta=ResponseMeta(request_id=req_id),
    )
