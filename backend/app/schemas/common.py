"""Common API response envelope and health-check Pydantic schemas."""

from __future__ import annotations

from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, Field

T = TypeVar("T")


class ResponseMeta(BaseModel):
    request_id: str
    evidence_types: list[str] = Field(default_factory=list)


class ApiEnvelope(BaseModel, Generic[T]):
    data: T
    meta: ResponseMeta


class HealthStatusResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    environment: str
    version: str
    db: Literal["ok", "unavailable"]
    pgvector: Literal["ok", "unavailable"] = "ok"


class LivenessResponse(BaseModel):
    status: Literal["alive"]
    service: str
    version: str


class ReadinessResponse(BaseModel):
    status: Literal["ready"]
    db: Literal["ok"]
    pgvector: Literal["ok", "unavailable"] = "ok"
    version: str
