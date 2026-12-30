"""Shared SQLAlchemy enums for Module 03 entities."""

from __future__ import annotations

import enum

from app.models.foundation import DataClassification, JobStatus, WorkspaceRole


class UserRole(str, enum.Enum):
    ADMIN = "admin"
    RESEARCHER = "researcher"
    REVIEWER = "reviewer"
    VIEWER = "viewer"


class ProjectVisibility(str, enum.Enum):
    PRIVATE = "private"
    SHARED = "shared"
    PUBLIC = "public"


class EvidenceType(str, enum.Enum):
    OBSERVED = "observed"
    SIMULATED = "simulated"
    PREDICTED = "predicted"
    AI_INTERPRETED = "ai_interpreted"


__all__ = [
    "DataClassification",
    "EvidenceType",
    "JobStatus",
    "ProjectVisibility",
    "UserRole",
    "WorkspaceRole",
]
