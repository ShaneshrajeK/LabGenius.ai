"""ORM models registry exporting foundation and Module 03 domain entities."""

from __future__ import annotations

from app.models.chemistry import (
    Chemical,
    Dataset,
    DatasetVersion,
    Experiment,
    ExperimentResult,
    ModelVersion,
    OptimizationRun,
    Reaction,
    ReactionComponent,
    Recommendation,
)
from app.models.enums import (
    DataClassification,
    EvidenceType,
    JobStatus,
    ProjectVisibility,
    UserRole,
    WorkspaceRole,
)
from app.models.foundation import AIRun, Job, Workspace, WorkspaceMember
from app.models.literature import (
    DocumentChunk,
    DocumentJob,
    EvidenceReference,
    ExtractedFinding,
    Paper,
    ProjectPaper,
)
from app.models.research import (
    BackgroundJob,
    Hypothesis,
    HypothesisVersion,
    ResearchProject,
    ResearchQuestion,
    ResearchReport,
    User,
)

__all__ = [
    "AIRun",
    "BackgroundJob",
    "Chemical",
    "DataClassification",
    "Dataset",
    "DatasetVersion",
    "DocumentChunk",
    "DocumentJob",
    "EvidenceReference",
    "EvidenceType",
    "Experiment",
    "ExperimentResult",
    "ExtractedFinding",
    "Hypothesis",
    "HypothesisVersion",
    "Job",
    "JobStatus",
    "ModelVersion",
    "OptimizationRun",
    "Paper",
    "ProjectPaper",
    "ProjectVisibility",
    "Reaction",
    "ReactionComponent",
    "Recommendation",
    "ResearchProject",
    "ResearchQuestion",
    "ResearchReport",
    "User",
    "UserRole",
    "Workspace",
    "WorkspaceMember",
    "WorkspaceRole",
]
