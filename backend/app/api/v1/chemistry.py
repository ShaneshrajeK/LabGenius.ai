"""Authenticated Module 08 endpoints for RDKit chemical intelligence and reaction representation."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit_event
from app.core.logging import request_id_ctx
from app.core.rate_limit import enforce_api_rate_limit, extract_client_ip
from app.core.security import (
    authorize_project_owner,
    authorize_project_read,
    get_current_active_user,
)
from app.db.session import get_db_session
from app.models.chemistry import Chemical, Reaction, ReactionComponent
from app.models.research import User
from app.schemas.chemistry import (
    ChemicalAnalyzeRequest,
    ChemicalDescriptorsResponse,
    ChemicalNormalizeRequest,
    ChemicalResponse,
    ReactionComponentResponse,
    ReactionCreateRequest,
    ReactionResponse,
)
from app.schemas.common import ApiEnvelope, ResponseMeta
from app.services.chemistry.rdkit_service import RDKitChemistryService

router = APIRouter(
    tags=["chemistry"],
    dependencies=[Depends(enforce_api_rate_limit)],
)


def _req_id(request: Request) -> str:
    return getattr(request.state, "request_id", request_id_ctx.get())


def _to_chemical_response(chem: Chemical, *, reused_existing: bool = False) -> ChemicalResponse:
    return ChemicalResponse(
        id=chem.id,
        name=chem.name,
        smiles=chem.smiles,
        canonical_smiles=chem.canonical_smiles,
        inchikey=chem.inchikey,
        inchi=chem.inchi,
        molecular_formula=chem.molecular_formula,
        molecular_weight=float(chem.molecular_weight) if chem.molecular_weight is not None else None,
        exact_mass=float(chem.exact_mass) if chem.exact_mass is not None else None,
        logp=float(chem.logp) if chem.logp is not None else None,
        tpsa=float(chem.tpsa) if chem.tpsa is not None else None,
        hbd=chem.hbd,
        hba=chem.hba,
        rotatable_bonds=chem.rotatable_bonds,
        heavy_atom_count=chem.heavy_atom_count,
        formal_charge=chem.formal_charge,
        hazard_flags=dict(chem.hazard_flags or {}),
        descriptor_meta=dict(chem.descriptor_meta or {}),
        reused_existing=reused_existing,
        created_at=chem.created_at,
    )


def _to_reaction_response(
    reaction: Reaction,
    comp_pairs: list[tuple[ReactionComponent, Chemical | None]],
) -> ReactionResponse:
    return ReactionResponse(
        id=reaction.id,
        project_id=reaction.project_id,
        reaction_smiles=reaction.reaction_smiles,
        canonical_smiles=reaction.canonical_smiles,
        reaction_family=reaction.reaction_family,
        temperature_c=float(reaction.temperature_c) if reaction.temperature_c is not None else None,
        temperature_specified=reaction.temperature_specified,
        duration_s=float(reaction.duration_s) if reaction.duration_s is not None else None,
        duration_specified=reaction.duration_specified,
        yield_pct=float(reaction.yield_pct) if reaction.yield_pct is not None else None,
        yield_status=reaction.yield_status,
        evidence_type=reaction.evidence_type.value,
        provenance_meta=dict(reaction.provenance_meta or {}),
        components=[
            ReactionComponentResponse(
                id=rc.id,
                reaction_id=rc.reaction_id,
                chemical_id=rc.chemical_id,
                chemical_name=chem.name if chem else None,
                role=rc.role,
                component_side=rc.component_side,
                component_index=rc.component_index,
                smiles=rc.smiles,
                canonical_smiles=chem.canonical_smiles if chem else None,
                inchikey=chem.inchikey if chem else None,
                molecular_weight=(
                    float(chem.molecular_weight)
                    if chem and chem.molecular_weight is not None
                    else None
                ),
                logp=float(chem.logp) if chem and chem.logp is not None else None,
                tpsa=float(chem.tpsa) if chem and chem.tpsa is not None else None,
                amount_value=float(rc.amount_value) if rc.amount_value is not None else None,
                amount_unit=rc.amount_unit,
                is_specified=rc.is_specified,
                role_notes=rc.role_notes,
                created_at=rc.created_at,
            )
            for rc, chem in comp_pairs
        ],
        created_at=reaction.created_at,
    )


@router.post(
    "/chemistry/analyze",
    response_model=ApiEnvelope[ChemicalDescriptorsResponse],
)
async def analyze_chemical_smiles(
    payload: ChemicalAnalyzeRequest,
    request: Request,
    _current_user: User = Depends(get_current_active_user),
) -> ApiEnvelope[ChemicalDescriptorsResponse]:
    """Parse SMILES and compute canonical identity + physicochemical descriptors with RDKit."""
    service = RDKitChemistryService()
    metrics = service.analyze_smiles(payload.smiles)
    meta = service.build_descriptor_metadata(metrics)
    return ApiEnvelope(
        data=ChemicalDescriptorsResponse(
            input_smiles=metrics.input_smiles,
            canonical_smiles=metrics.canonical_smiles,
            inchi=metrics.inchi,
            inchikey=metrics.inchikey,
            molecular_formula=metrics.molecular_formula,
            molecular_weight=metrics.molecular_weight,
            exact_mass=metrics.exact_mass,
            logp=metrics.logp,
            tpsa=metrics.tpsa,
            hbd=metrics.hbd,
            hba=metrics.hba,
            rotatable_bonds=metrics.rotatable_bonds,
            heavy_atom_count=metrics.heavy_atom_count,
            formal_charge=metrics.formal_charge,
            rdkit_version=metrics.rdkit_version,
            claims_policy=dict(meta["claims_policy"]),
            limitations=list(meta["limitations"]),
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/chemistry/normalize",
    response_model=ApiEnvelope[ChemicalResponse],
    status_code=status.HTTP_201_CREATED,
)
async def normalize_and_store_chemical(
    payload: ChemicalNormalizeRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ChemicalResponse]:
    """Normalize SMILES via RDKit and deduplicate/upsert into the chemicals catalog."""
    service = RDKitChemistryService()
    chemical, reused = await service.normalize_and_upsert_chemical(
        db,
        name=payload.name,
        smiles=payload.smiles,
        hazard_flags=payload.hazard_flags,
    )
    await db.commit()
    record_audit_event(
        action="chemistry.normalize",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="chemical",
        resource_id=chemical.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_chemical_response(chemical, reused_existing=reused),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get(
    "/chemistry",
    response_model=ApiEnvelope[list[ChemicalResponse]],
)
async def list_chemicals(
    request: Request,
    _current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[ChemicalResponse]]:
    """List normalized chemicals stored in the catalog."""
    res = await db.execute(select(Chemical))
    rows = list(res.scalars().all())
    rows.sort(key=lambda c: c.created_at, reverse=True)
    return ApiEnvelope(
        data=[_to_chemical_response(c) for c in rows],
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/reactions",
    response_model=ApiEnvelope[ReactionResponse],
    status_code=status.HTTP_201_CREATED,
)
async def create_project_reaction(
    project_id: UUID,
    payload: ReactionCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ReactionResponse]:
    """Parse, canonicalize, and store a reaction with reactant/agent/product components."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    service = RDKitChemistryService()
    reaction, comp_pairs = await service.create_reaction_with_components(
        db, project=project, payload=payload
    )
    await db.commit()
    record_audit_event(
        action="reaction.create",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="reaction",
        resource_id=reaction.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_reaction_response(reaction, comp_pairs),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get(
    "/projects/{project_id}/reactions",
    response_model=ApiEnvelope[list[ReactionResponse]],
)
async def list_project_reactions(
    project_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[ReactionResponse]]:
    """List reactions and component associations belonging to an authorized project."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    rxn_res = await db.execute(select(Reaction).where(Reaction.project_id == project.id))
    reactions = list(rxn_res.scalars().all())
    reactions.sort(key=lambda r: r.created_at, reverse=True)

    chem_res = await db.execute(select(Chemical))
    chem_map = {c.id: c for c in chem_res.scalars().all()}

    items: list[ReactionResponse] = []
    for reaction in reactions:
        rc_res = await db.execute(
            select(ReactionComponent).where(ReactionComponent.reaction_id == reaction.id)
        )
        comps = sorted(list(rc_res.scalars().all()), key=lambda rc: rc.component_index)
        comp_pairs = [
            (rc, chem_map.get(rc.chemical_id) if rc.chemical_id else None) for rc in comps
        ]
        items.append(_to_reaction_response(reaction, comp_pairs))

    return ApiEnvelope(data=items, meta=ResponseMeta(request_id=_req_id(request)))
