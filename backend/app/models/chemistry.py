"""Chemistry, dataset versioning, experiments, ML models, and optimization ORM models."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    DateTime,
    Enum,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.enums import EvidenceType


class Chemical(Base):
    """Canonicalized chemical substance catalog with InChIKey and hazard metadata."""

    __tablename__ = "chemicals"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    smiles: Mapped[str] = mapped_column(Text, nullable=False)
    canonical_smiles: Mapped[str] = mapped_column(Text, nullable=False, index=True)
    inchikey: Mapped[str | None] = mapped_column(String(27), nullable=True, unique=True, index=True)
    inchi: Mapped[str | None] = mapped_column(Text, nullable=True)
    molecular_formula: Mapped[str | None] = mapped_column(String(80), nullable=True)
    molecular_weight: Mapped[Decimal | None] = mapped_column(Numeric(10, 4), nullable=True)
    exact_mass: Mapped[Decimal | None] = mapped_column(Numeric(12, 6), nullable=True)
    logp: Mapped[Decimal | None] = mapped_column(Numeric(8, 4), nullable=True)
    tpsa: Mapped[Decimal | None] = mapped_column(Numeric(8, 4), nullable=True)
    hbd: Mapped[int | None] = mapped_column(Integer, nullable=True)
    hba: Mapped[int | None] = mapped_column(Integer, nullable=True)
    rotatable_bonds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    heavy_atom_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    formal_charge: Mapped[int | None] = mapped_column(Integer, nullable=True)
    hazard_flags: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    descriptor_meta: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Dataset(Base):
    """Logical scientific dataset container scoped to a research project."""

    __tablename__ = "datasets"
    __table_args__ = (UniqueConstraint("project_id", "name", name="uq_datasets_project_name"),)

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    project_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("research_projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_by: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    source_name: Mapped[str] = mapped_column(
        String(80), nullable=False, default="ord", server_default=text("'ord'")
    )
    ord_dataset_id: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    reaction_family: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    license: Mapped[str] = mapped_column(
        String(80), nullable=False, default="CC-BY-SA-4.0", server_default=text("'CC-BY-SA-4.0'")
    )
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    original_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    original_storage_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    original_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    provenance_category: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="user_entered",
        server_default=text("'user_entered'"),
        index=True,
    )
    default_column_mapping: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    is_archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    versions: Mapped[list[DatasetVersion]] = relationship(
        back_populates="dataset", cascade="all, delete-orphan"
    )


class DatasetVersion(Base):
    """Immutable snapshot of an ingested or reproducibly processed dataset version."""

    __tablename__ = "dataset_versions"
    __table_args__ = (
        UniqueConstraint("dataset_id", "version_tag", name="uq_dataset_versions_tag"),
    )

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    dataset_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("datasets.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    version_tag: Mapped[str] = mapped_column(String(64), nullable=False)
    version_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    version_kind: Mapped[str] = mapped_column(
        String(24), nullable=False, default="original", server_default=text("'original'")
    )
    parent_version_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("dataset_versions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    is_immutable: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    schema_checksum: Mapped[str | None] = mapped_column(String(64), nullable=True)
    storage_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    column_mapping: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    validation_report: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    processing_config: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    processing_config_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    transformation_history: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    provenance_summary: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    rows_data: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    split_manifest: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    created_by: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    dataset: Mapped[Dataset] = relationship(back_populates="versions")


class Reaction(Base):
    """Normalized chemical reaction observation preserving proto3 presence flags."""

    __tablename__ = "reactions"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    project_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("research_projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    dataset_version_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("dataset_versions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    ord_reaction_id: Mapped[str | None] = mapped_column(String(160), nullable=True, index=True)
    reaction_smiles: Mapped[str] = mapped_column(Text, nullable=False)
    canonical_smiles: Mapped[str | None] = mapped_column(Text, nullable=True, index=True)
    reaction_family: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    temperature_c: Mapped[Decimal | None] = mapped_column(Numeric(8, 3), nullable=True)
    temperature_specified: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    duration_s: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    duration_specified: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    yield_pct: Mapped[Decimal | None] = mapped_column(Numeric(6, 3), nullable=True)
    yield_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="not_reported", server_default=text("'not_reported'")
    )
    evidence_type: Mapped[EvidenceType] = mapped_column(
        Enum(
            EvidenceType,
            name="evidence_type_enum",
            create_type=False,
            values_callable=lambda e: [i.value for i in e],
        ),
        nullable=False,
        default=EvidenceType.OBSERVED,
        server_default=text("'observed'"),
    )
    provenance_meta: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    components: Mapped[list[ReactionComponent]] = relationship(
        back_populates="reaction", cascade="all, delete-orphan"
    )


class ReactionComponent(Base):
    """Reactant, catalyst, ligand, solvent, or product participating in a reaction."""

    __tablename__ = "reaction_components"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    reaction_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("reactions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    chemical_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("chemicals.id", ondelete="SET NULL"), nullable=True, index=True
    )
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    component_side: Mapped[str] = mapped_column(
        String(24), nullable=False, default="reactant", server_default=text("'reactant'")
    )
    component_index: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    smiles: Mapped[str | None] = mapped_column(Text, nullable=True)
    amount_value: Mapped[Decimal | None] = mapped_column(Numeric(14, 6), nullable=True)
    amount_unit: Mapped[str | None] = mapped_column(String(32), nullable=True)
    is_specified: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    role_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    reaction: Mapped[Reaction] = relationship(back_populates="components")


class Experiment(Base):
    """Planned or approved wet-lab experiment protocol with strict provenance separation."""

    __tablename__ = "experiments"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    project_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("research_projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    hypothesis_version_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("hypothesis_versions.id", ondelete="SET NULL"),
        nullable=True,
    )
    dataset_version_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("dataset_versions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_by: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    protocol_spec: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="planned", server_default=text("'planned'")
    )
    provenance_category: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="user_entered",
        server_default=text("'user_entered'"),
        index=True,
    )
    evidence_type: Mapped[EvidenceType] = mapped_column(
        Enum(
            EvidenceType,
            name="evidence_type_enum",
            create_type=False,
            values_callable=lambda e: [i.value for i in e],
        ),
        nullable=False,
        default=EvidenceType.OBSERVED,
        server_default=text("'observed'"),
    )
    schema_snapshot: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    approved_by: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    results: Mapped[list[ExperimentResult]] = relationship(
        back_populates="experiment", cascade="all, delete-orphan"
    )


class ExperimentResult(Base):
    """Structured experimental observation or provenance-tagged record linked to an experiment."""

    __tablename__ = "experiment_results"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    experiment_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("experiments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    reaction_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("reactions.id", ondelete="SET NULL"), nullable=True
    )
    dataset_version_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("dataset_versions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    recorded_by: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    observed_yield_pct: Mapped[Decimal | None] = mapped_column(Numeric(6, 3), nullable=True)
    assay_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    measurements: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    normalized_measurements: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    unit_normalizations: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    validation_issues: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    missing_fields: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    is_outlier: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    outlier_reasons: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    evidence_type: Mapped[EvidenceType] = mapped_column(
        Enum(
            EvidenceType,
            name="evidence_type_enum",
            create_type=False,
            values_callable=lambda e: [i.value for i in e],
        ),
        nullable=False,
        default=EvidenceType.OBSERVED,
        server_default=text("'observed'"),
    )
    provenance_category: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="user_entered",
        server_default=text("'user_entered'"),
        index=True,
    )
    source_reference: Mapped[str | None] = mapped_column(Text, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    experiment: Mapped[Experiment] = relationship(back_populates="results")


class ModelVersion(Base):
    """Reproducible surrogate model version with environment manifest, leakage audits, and artifact hash."""

    __tablename__ = "model_versions"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    project_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("research_projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    dataset_version_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("dataset_versions.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    created_by: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    algorithm: Mapped[str] = mapped_column(String(80), nullable=False)
    random_seed: Mapped[int] = mapped_column(Integer, nullable=False, default=42, server_default="42")
    target_variable: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    provenance_category: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="user_entered",
        server_default=text("'user_entered'"),
    )
    split_strategy: Mapped[str | None] = mapped_column(String(48), nullable=True)
    split_manifest: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    leakage_checks: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    hyperparams: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    feature_schema: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    metrics: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    diagnostics: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    artifact_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    artifact_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    env_manifest: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    evidence_type: Mapped[EvidenceType] = mapped_column(
        Enum(
            EvidenceType,
            name="evidence_type_enum",
            create_type=False,
            values_callable=lambda e: [i.value for i in e],
        ),
        nullable=False,
        default=EvidenceType.PREDICTED,
        server_default=text("'predicted'"),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class OptimizationRun(Base):
    """Bayesian optimization campaign over a project dataset and surrogate model."""

    __tablename__ = "optimization_runs"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    project_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("research_projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    dataset_version_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("dataset_versions.id", ondelete="RESTRICT"), nullable=False
    )
    model_version_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("model_versions.id", ondelete="RESTRICT"), nullable=False
    )
    created_by: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    acquisition_fn: Mapped[str] = mapped_column(String(24), nullable=False)
    target_variable: Mapped[str | None] = mapped_column(String(80), nullable=True)
    objective_mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default="maximize", server_default=text("'maximize'")
    )
    xi: Mapped[Decimal] = mapped_column(
        Numeric(8, 4), nullable=False, default=Decimal("0.0100"), server_default="0.0100"
    )
    provenance_category: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="user_entered",
        server_default=text("'user_entered'"),
    )
    design_space: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    budget_iters: Mapped[int] = mapped_column(Integer, nullable=False)
    seed: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="queued", server_default=text("'queued'")
    )
    benchmark_results: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    recommendations: Mapped[list[Recommendation]] = relationship(
        back_populates="optimization_run", cascade="all, delete-orphan"
    )


class Recommendation(Base):
    """Candidate experimental conditions proposed by an optimization run."""

    __tablename__ = "recommendations"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    optimization_run_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("optimization_runs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    dataset_version_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("dataset_versions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    iteration: Mapped[int] = mapped_column(Integer, nullable=False)
    candidate_params: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    predicted_mean: Mapped[Decimal | None] = mapped_column(Numeric(8, 4), nullable=True)
    predicted_std: Mapped[Decimal | None] = mapped_column(Numeric(8, 4), nullable=True)
    acquisition_score: Mapped[Decimal | None] = mapped_column(Numeric(12, 6), nullable=True)
    predicted_ci95: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    explanation: Mapped[str | None] = mapped_column(Text, nullable=True)
    constraint_validation_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="passed", server_default=text("'passed'")
    )
    constraint_checks: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    hazard_flags: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    evidence_type: Mapped[EvidenceType] = mapped_column(
        Enum(
            EvidenceType,
            name="evidence_type_enum",
            create_type=False,
            values_callable=lambda e: [i.value for i in e],
        ),
        nullable=False,
        default=EvidenceType.PREDICTED,
        server_default=text("'predicted'"),
    )
    source_strategy: Mapped[str] = mapped_column(
        String(32), nullable=False, default="bayesian_ei", server_default=text("'bayesian_ei'")
    )
    approval_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="pending", server_default=text("'pending'")
    )
    reviewed_by: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    observed_experiment_result_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("experiment_results.id", ondelete="SET NULL"),
        nullable=True,
    )
    actual_observed_value: Mapped[Decimal | None] = mapped_column(Numeric(10, 4), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    optimization_run: Mapped[OptimizationRun] = relationship(back_populates="recommendations")
