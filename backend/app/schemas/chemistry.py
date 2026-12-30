"""Pydantic v2 request and response schemas for RDKit chemical intelligence & reactions."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class ChemicalAnalyzeRequest(BaseModel):
    """Analyze and canonicalize a molecule from SMILES using RDKit without persisting."""

    smiles: str = Field(..., min_length=1, max_length=2000)
    name: str | None = Field(default=None, max_length=255)


class ChemicalNormalizeRequest(BaseModel):
    """Normalize, compute RDKit descriptors, and upsert a chemical identity in catalog."""

    name: str = Field(..., min_length=1, max_length=255)
    smiles: str = Field(..., min_length=1, max_length=2000)
    hazard_flags: dict[str, Any] = Field(default_factory=dict)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = " ".join(value.strip().split())
        if not cleaned:
            raise ValueError("Chemical name must not be blank.")
        return cleaned


class ChemicalDescriptorsResponse(BaseModel):
    input_smiles: str
    canonical_smiles: str
    inchi: str | None = None
    inchikey: str | None = None
    molecular_formula: str | None = None
    molecular_weight: float | None = None
    exact_mass: float | None = None
    logp: float | None = None
    tpsa: float | None = None
    hbd: int | None = None
    hba: int | None = None
    rotatable_bonds: int | None = None
    heavy_atom_count: int | None = None
    formal_charge: int | None = None
    rdkit_version: str
    claims_policy: dict[str, bool]
    limitations: list[str]


class ChemicalResponse(BaseModel):
    id: UUID
    name: str
    smiles: str
    canonical_smiles: str
    inchikey: str | None = None
    inchi: str | None = None
    molecular_formula: str | None = None
    molecular_weight: float | None = None
    exact_mass: float | None = None
    logp: float | None = None
    tpsa: float | None = None
    hbd: int | None = None
    hba: int | None = None
    rotatable_bonds: int | None = None
    heavy_atom_count: int | None = None
    formal_charge: int | None = None
    hazard_flags: dict[str, Any] = Field(default_factory=dict)
    descriptor_meta: dict[str, Any] = Field(default_factory=dict)
    reused_existing: bool = False
    created_at: datetime


class ReactionComponentInput(BaseModel):
    smiles: str = Field(..., min_length=1, max_length=2000)
    name: str | None = Field(default=None, max_length=255)
    role: Literal["reactant", "reagent", "catalyst", "ligand", "solvent", "base", "product"] = "reactant"
    component_side: Literal["reactant", "agent", "product"] = "reactant"
    amount_value: float | None = Field(default=None, ge=0.0)
    amount_unit: str | None = Field(default=None, max_length=32)
    is_specified: bool = True
    role_notes: str | None = Field(default=None, max_length=500)


class ReactionCreateRequest(BaseModel):
    reaction_smiles: str | None = Field(default=None, max_length=5000)
    reaction_family: str | None = Field(default=None, max_length=120)
    temperature_c: float | None = Field(default=None, ge=-273.15, le=2000.0)
    duration_s: float | None = Field(default=None, ge=0.0)
    yield_pct: float | None = Field(default=None, ge=0.0, le=100.0)
    yield_status: Literal["reported", "not_reported", "failed", "trace"] = "not_reported"
    components: list[ReactionComponentInput] = Field(default_factory=list)


class ReactionComponentResponse(BaseModel):
    id: UUID
    reaction_id: UUID
    chemical_id: UUID | None = None
    chemical_name: str | None = None
    role: str
    component_side: str
    component_index: int
    smiles: str | None = None
    canonical_smiles: str | None = None
    inchikey: str | None = None
    molecular_weight: float | None = None
    logp: float | None = None
    tpsa: float | None = None
    amount_value: float | None = None
    amount_unit: str | None = None
    is_specified: bool
    role_notes: str | None = None
    created_at: datetime


class ReactionResponse(BaseModel):
    id: UUID
    project_id: UUID
    reaction_smiles: str
    canonical_smiles: str | None = None
    reaction_family: str | None = None
    temperature_c: float | None = None
    temperature_specified: bool
    duration_s: float | None = None
    duration_specified: bool
    yield_pct: float | None = None
    yield_status: str
    evidence_type: str
    provenance_meta: dict[str, Any] = Field(default_factory=dict)
    components: list[ReactionComponentResponse] = Field(default_factory=list)
    created_at: datetime
