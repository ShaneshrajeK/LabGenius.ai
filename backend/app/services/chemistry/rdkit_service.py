"""RDKit chemical identity normalization, descriptor calculation, and reaction components."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Any
from uuid import UUID

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.chemistry_utils import (
    DESCRIPTOR_CLAIMS_POLICY,
    DESCRIPTOR_LIMITATIONS,
    build_reactant_product_associations,
    normalize_chemical_name,
    split_reaction_smiles,
)
from app.core.errors import AppError
from app.models.chemistry import Chemical, Reaction, ReactionComponent
from app.models.enums import EvidenceType
from app.models.research import ResearchProject
from app.schemas.chemistry import ReactionComponentInput, ReactionCreateRequest


@dataclass(frozen=True, slots=True)
class RDKitMoleculeMetrics:
    input_smiles: str
    canonical_smiles: str
    inchi: str | None
    inchikey: str | None
    molecular_formula: str
    molecular_weight: float
    exact_mass: float
    logp: float
    tpsa: float
    hbd: int
    hba: int
    rotatable_bonds: int
    heavy_atom_count: int
    formal_charge: int
    rdkit_version: str


def _require_rdkit() -> tuple[Any, Any, Any, Any, Any, str]:
    try:
        import rdkit
        from rdkit import Chem
        from rdkit.Chem import Crippen, Descriptors, Lipinski, rdMolDescriptors
    except ImportError as exc:
        raise AppError(
            code="RDKIT_UNAVAILABLE",
            message=(
                "RDKit is not installed in the current Python runtime. Install backend dependencies "
                "with RDKit to compute chemical canonicalization and descriptors."
            ),
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        ) from exc
    return Chem, Crippen, Descriptors, Lipinski, rdMolDescriptors, str(rdkit.__version__)


class RDKitChemistryService:
    """Server-side RDKit cheminformatics parser and descriptor calculator."""

    def analyze_smiles(self, smiles: str) -> RDKitMoleculeMetrics:
        clean_smiles = smiles.strip()
        if not clean_smiles:
            raise AppError(
                code="INVALID_SMILES",
                message="SMILES string must not be empty.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

        Chem, Crippen, Descriptors, Lipinski, rdMolDescriptors, rdkit_version = _require_rdkit()
        mol = Chem.MolFromSmiles(clean_smiles)
        if mol is None:
            raise AppError(
                code="INVALID_SMILES",
                message=f"RDKit could not parse or sanitize SMILES '{clean_smiles[:80]}'.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

        canonical_smiles = str(Chem.MolToSmiles(mol, canonical=True, isomericSmiles=True))
        inchi: str | None = None
        inchikey: str | None = None
        try:
            inchi_val = Chem.MolToInchi(mol)
            if inchi_val:
                inchi = str(inchi_val)
                inchikey_val = Chem.InchiToInchiKey(inchi)
                if inchikey_val:
                    inchikey = str(inchikey_val)
        except Exception:
            inchi = None
            inchikey = None

        return RDKitMoleculeMetrics(
            input_smiles=clean_smiles,
            canonical_smiles=canonical_smiles,
            inchi=inchi,
            inchikey=inchikey,
            molecular_formula=str(rdMolDescriptors.CalcMolFormula(mol)),
            molecular_weight=round(float(Descriptors.MolWt(mol)), 4),
            exact_mass=round(float(Descriptors.ExactMolWt(mol)), 6),
            logp=round(float(Crippen.MolLogP(mol)), 4),
            tpsa=round(float(rdMolDescriptors.CalcTPSA(mol)), 4),
            hbd=int(Lipinski.NumHDonors(mol)),
            hba=int(Lipinski.NumHAcceptors(mol)),
            rotatable_bonds=int(Lipinski.NumRotatableBonds(mol)),
            heavy_atom_count=int(mol.GetNumHeavyAtoms()),
            formal_charge=int(Chem.GetFormalCharge(mol)),
            rdkit_version=rdkit_version,
        )

    def build_descriptor_metadata(self, metrics: RDKitMoleculeMetrics) -> dict[str, Any]:
        return {
            "engine": "rdkit",
            "rdkit_version": metrics.rdkit_version,
            "claims_policy": dict(DESCRIPTOR_CLAIMS_POLICY),
            "limitations": list(DESCRIPTOR_LIMITATIONS),
        }

    async def normalize_and_upsert_chemical(
        self,
        db: AsyncSession,
        *,
        name: str,
        smiles: str,
        hazard_flags: dict[str, Any] | None = None,
    ) -> tuple[Chemical, bool]:
        metrics = self.analyze_smiles(smiles)
        clean_name = normalize_chemical_name(name)

        existing: Chemical | None = None
        if metrics.inchikey:
            res = await db.execute(select(Chemical).where(Chemical.inchikey == metrics.inchikey))
            existing = res.scalar_one_or_none()
        if existing is None:
            res = await db.execute(
                select(Chemical).where(Chemical.canonical_smiles == metrics.canonical_smiles)
            )
            existing = res.scalar_one_or_none()

        meta = self.build_descriptor_metadata(metrics)
        if existing is not None:
            existing.inchi = metrics.inchi or existing.inchi
            existing.molecular_formula = metrics.molecular_formula
            existing.molecular_weight = Decimal(str(metrics.molecular_weight))
            existing.exact_mass = Decimal(str(metrics.exact_mass))
            existing.logp = Decimal(str(metrics.logp))
            existing.tpsa = Decimal(str(metrics.tpsa))
            existing.hbd = metrics.hbd
            existing.hba = metrics.hba
            existing.rotatable_bonds = metrics.rotatable_bonds
            existing.heavy_atom_count = metrics.heavy_atom_count
            existing.formal_charge = metrics.formal_charge
            existing.descriptor_meta = meta
            if hazard_flags:
                existing.hazard_flags = {**(existing.hazard_flags or {}), **hazard_flags}
            await db.flush()
            return existing, True

        chemical = Chemical(
            name=clean_name,
            smiles=metrics.input_smiles,
            canonical_smiles=metrics.canonical_smiles,
            inchikey=metrics.inchikey,
            inchi=metrics.inchi,
            molecular_formula=metrics.molecular_formula,
            molecular_weight=Decimal(str(metrics.molecular_weight)),
            exact_mass=Decimal(str(metrics.exact_mass)),
            logp=Decimal(str(metrics.logp)),
            tpsa=Decimal(str(metrics.tpsa)),
            hbd=metrics.hbd,
            hba=metrics.hba,
            rotatable_bonds=metrics.rotatable_bonds,
            heavy_atom_count=metrics.heavy_atom_count,
            formal_charge=metrics.formal_charge,
            hazard_flags=dict(hazard_flags or {}),
            descriptor_meta=meta,
        )
        db.add(chemical)
        await db.flush()
        return chemical, False

    async def create_reaction_with_components(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        payload: ReactionCreateRequest,
    ) -> tuple[Reaction, list[tuple[ReactionComponent, Chemical | None]]]:
        component_inputs: list[ReactionComponentInput] = list(payload.components)

        if payload.reaction_smiles and not component_inputs:
            try:
                parsed = split_reaction_smiles(payload.reaction_smiles)
            except ValueError as exc:
                raise AppError(
                    code="INVALID_REACTION_SMILES",
                    message=str(exc),
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                ) from exc
            for smi in parsed.reactants:
                component_inputs.append(
                    ReactionComponentInput(smiles=smi, role="reactant", component_side="reactant")
                )
            for smi in parsed.agents:
                component_inputs.append(
                    ReactionComponentInput(smiles=smi, role="reagent", component_side="agent")
                )
            for smi in parsed.products:
                component_inputs.append(
                    ReactionComponentInput(smiles=smi, role="product", component_side="product")
                )

        if not component_inputs:
            raise AppError(
                code="INVALID_REACTION_INPUT",
                message="Provide either a valid reaction_smiles or explicit reaction components.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

        has_reactant = any(c.component_side == "reactant" for c in component_inputs)
        has_product = any(c.component_side == "product" for c in component_inputs)
        if not (has_reactant and has_product):
            raise AppError(
                code="INVALID_REACTION_COMPONENTS",
                message="A reaction must include at least one reactant and one product component.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

        resolved_pairs: list[tuple[ReactionComponentInput, Chemical]] = []
        reactant_summaries: list[dict[str, object]] = []
        agent_summaries: list[dict[str, object]] = []
        product_summaries: list[dict[str, object]] = []

        for comp in component_inputs:
            chem_name = comp.name or comp.smiles
            chemical, _reused = await self.normalize_and_upsert_chemical(
                db, name=chem_name, smiles=comp.smiles
            )
            resolved_pairs.append((comp, chemical))
            summary_row: dict[str, object] = {
                "chemical_id": str(chemical.id),
                "name": chemical.name,
                "canonical_smiles": chemical.canonical_smiles,
                "inchikey": chemical.inchikey,
                "heavy_atom_count": chemical.heavy_atom_count or 0,
            }
            if comp.component_side == "reactant":
                reactant_summaries.append(summary_row)
            elif comp.component_side == "product":
                product_summaries.append(summary_row)
            else:
                agent_summaries.append(summary_row)

        canonical_reaction_smiles = (
            f"{'.'.join(str(r['canonical_smiles']) for r in reactant_summaries)}>"
            f"{'.'.join(str(a['canonical_smiles']) for a in agent_summaries)}>"
            f"{'.'.join(str(p['canonical_smiles']) for p in product_summaries)}"
        )
        raw_reaction_smiles = payload.reaction_smiles or canonical_reaction_smiles

        associations = build_reactant_product_associations(
            reactants=reactant_summaries,
            agents=agent_summaries,
            products=product_summaries,
        )

        reaction = Reaction(
            project_id=project.id,
            reaction_smiles=raw_reaction_smiles,
            canonical_smiles=canonical_reaction_smiles,
            reaction_family=payload.reaction_family,
            temperature_c=(
                Decimal(str(payload.temperature_c))
                if payload.temperature_c is not None
                else None
            ),
            temperature_specified=payload.temperature_c is not None,
            duration_s=(
                Decimal(str(payload.duration_s)) if payload.duration_s is not None else None
            ),
            duration_specified=payload.duration_s is not None,
            yield_pct=(
                Decimal(str(payload.yield_pct)) if payload.yield_pct is not None else None
            ),
            yield_status=(
                "reported"
                if payload.yield_pct is not None and payload.yield_status == "not_reported"
                else payload.yield_status
            ),
            evidence_type=EvidenceType.OBSERVED,
            provenance_meta={
                "source": "rdkit_canonicalized",
                "associations": associations,
                "limitations": list(DESCRIPTOR_LIMITATIONS),
            },
        )
        db.add(reaction)
        await db.flush()

        created_components: list[tuple[ReactionComponent, Chemical | None]] = []
        for idx, (comp, chemical) in enumerate(resolved_pairs):
            rc = ReactionComponent(
                reaction_id=reaction.id,
                chemical_id=chemical.id,
                role=comp.role,
                component_side=comp.component_side,
                component_index=idx,
                smiles=comp.smiles,
                amount_value=(
                    Decimal(str(comp.amount_value)) if comp.amount_value is not None else None
                ),
                amount_unit=comp.amount_unit,
                is_specified=comp.is_specified,
                role_notes=comp.role_notes,
            )
            db.add(rc)
            created_components.append((rc, chemical))

        await db.flush()
        return reaction, created_components
