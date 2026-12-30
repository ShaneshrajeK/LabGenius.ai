"""Versioned API router (/api/v1) registering health, auth, project, and literature routes."""

from __future__ import annotations

from fastapi import APIRouter

from app.api.v1 import (
    auth,
    chemistry,
    datasets,
    documents,
    health,
    hypotheses,
    literature,
    modeling,
    projects,
    retrieval,
    workflows,
)

api_v1_router = APIRouter(prefix="/api/v1")
api_v1_router.include_router(health.router)
api_v1_router.include_router(auth.router)
api_v1_router.include_router(projects.router)
api_v1_router.include_router(literature.router)
api_v1_router.include_router(documents.router)
api_v1_router.include_router(retrieval.router)
api_v1_router.include_router(chemistry.router)
api_v1_router.include_router(hypotheses.router)
api_v1_router.include_router(datasets.router)
api_v1_router.include_router(modeling.router)
api_v1_router.include_router(workflows.router)
