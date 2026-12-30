"""Project-isolated hypothesis generation, epistemic separation, and immutable version lifecycle."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.hypothesis_utils import (
    TraceableEvidenceCandidate,
    assert_version_mutable,
    enforce_causal_guardrails,
    resolve_review_transition,
    separate_epistemic_layers,
)
from app.models.chemistry import Chemical, Experiment, ExperimentResult, Reaction
from app.models.enums import EvidenceType
from app.models.literature import EvidenceReference, ExtractedFinding, Paper
from app.models.research import Hypothesis, HypothesisVersion, ResearchProject, ResearchQuestion, User
from app.schemas.hypothesis import (
    EvidenceCitationInput,
    HypothesisCreateManualRequest,
    HypothesisGenerateRequest,
    HypothesisReviewRequest,
    HypothesisRevisionRequest,
    HypothesisVariableSpec,
)
from app.services.hypothesis.generator import (
    HypothesisGenerationProvider,
    HypothesisProviderError,
    get_hypothesis_provider,
)


class HypothesisLifecycleService:
    """Orchestrates evidence-grounded hypothesis creation, Gemini drafting, versioning, and approval."""

    def __init__(
        self,
        *,
        settings: Settings | None = None,
        provider: HypothesisGenerationProvider | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        self._provider = provider or get_hypothesis_provider(self._settings)

    async def _collect_project_context(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        question_id: UUID | None = None,
        finding_ids: list[UUID] | None = None,
        reaction_ids: list[UUID] | None = None,
        experiment_result_ids: list[UUID] | None = None,
        chemical_ids: list[UUID] | None = None,
        additional_context: str | None = None,
    ) -> tuple[dict[str, TraceableEvidenceCandidate], dict[str, Any], ResearchQuestion | None]:
        question: ResearchQuestion | None = None
        if question_id is not None:
            q_res = await db.execute(
                select(ResearchQuestion).where(
                    ResearchQuestion.id == question_id,
                    ResearchQuestion.project_id == project.id,
                )
            )
            question = q_res.scalar_one_or_none()
            if question is None:
                raise AppError(
                    code="RESEARCH_QUESTION_NOT_FOUND",
                    message="Referenced research question does not belong to this project.",
                    status_code=status.HTTP_404_NOT_FOUND,
                )

        # 1. Approved / direct literature findings scoped strictly to project_id
        findings_res = await db.execute(
            select(ExtractedFinding).where(ExtractedFinding.project_id == project.id)
        )
        all_project_findings = list(findings_res.scalars().all())
        requested_fids = set(finding_ids or [])
        approved_findings = [
            f
            for f in all_project_findings
            if f.verification_status == "approved"
            and (not requested_fids or f.id in requested_fids)
        ]

        papers_map: dict[UUID, Paper] = {}
        paper_ids = list({f.paper_id for f in approved_findings})
        if paper_ids:
            p_res = await db.execute(select(Paper).where(Paper.id.in_(paper_ids)))
            for p in p_res.scalars().all():
                papers_map[p.id] = p

        # 2. Project reactions
        rxn_res = await db.execute(select(Reaction).where(Reaction.project_id == project.id))
        all_reactions = list(rxn_res.scalars().all())
        requested_rids = set(reaction_ids or [])
        selected_reactions = [
            r for r in all_reactions if not requested_rids or r.id in requested_rids
        ]

        # 3. Project experimental observations (ExperimentResult via project Experiments)
        exp_res = await db.execute(select(Experiment).where(Experiment.project_id == project.id))
        project_experiments = {e.id: e for e in exp_res.scalars().all()}
        exp_results: list[ExperimentResult] = []
        if project_experiments:
            for exp_id in project_experiments:
                er_res = await db.execute(
                    select(ExperimentResult).where(ExperimentResult.experiment_id == exp_id)
                )
                exp_results.extend(er_res.scalars().all())
        requested_erids = set(experiment_result_ids or [])
        selected_results = [
            er for er in exp_results if not requested_erids or er.id in requested_erids
        ]

        # 4. Chemical descriptors
        chem_res = await db.execute(select(Chemical))
        all_chemicals = list(chem_res.scalars().all())
        requested_cids = set(chemical_ids or [])
        selected_chemicals = [
            c for c in all_chemicals if not requested_cids or c.id in requested_cids
        ][:20]

        candidates: dict[str, TraceableEvidenceCandidate] = {}
        findings_ctx: list[dict[str, Any]] = []
        for f in approved_findings:
            paper = papers_map.get(f.paper_id)
            source_label = (
                f"{paper.title} (DOI: {paper.doi}, p.{f.page_num or '?'})"
                if paper and paper.doi
                else f"{paper.title if paper else 'Paper'} (p.{f.page_num or '?'})"
            )
            ref_str = str(f.id)
            candidates[ref_str] = TraceableEvidenceCandidate(
                ref_id=ref_str,
                target_type="finding",
                evidence_type=f.evidence_type.value,
                summary=f.finding_text,
                source_label=source_label,
                verification_status=f.verification_status,
            )
            findings_ctx.append(
                {
                    "ref_id": ref_str,
                    "target_type": "finding",
                    "category": f.category,
                    "finding_text": f.finding_text,
                    "extracted_value": f.extracted_value,
                    "unit": f.unit,
                    "evidence_text": f.evidence_text,
                    "source_label": source_label,
                    "verification_status": f.verification_status,
                }
            )

        reactions_ctx: list[dict[str, Any]] = []
        for r in selected_reactions:
            ref_str = str(r.id)
            summary = f"{r.reaction_family or 'Reaction'}: {r.canonical_smiles or r.reaction_smiles}"
            if r.yield_pct is not None:
                summary += f" (yield {float(r.yield_pct)}%)"
            candidates[ref_str] = TraceableEvidenceCandidate(
                ref_id=ref_str,
                target_type="reaction",
                evidence_type=r.evidence_type.value,
                summary=summary,
                source_label=f"ORD/Reaction {r.ord_reaction_id or ref_str[:8]}",
                verification_status="approved",
            )
            reactions_ctx.append(
                {
                    "ref_id": ref_str,
                    "target_type": "reaction",
                    "reaction_smiles": r.canonical_smiles or r.reaction_smiles,
                    "reaction_family": r.reaction_family,
                    "temperature_c": float(r.temperature_c) if r.temperature_c is not None else None,
                    "yield_pct": float(r.yield_pct) if r.yield_pct is not None else None,
                    "yield_status": r.yield_status,
                }
            )

        observations_ctx: list[dict[str, Any]] = []
        for er in selected_results:
            ref_str = str(er.id)
            exp = project_experiments.get(er.experiment_id)
            summary = (
                f"Experiment '{exp.title if exp else 'Lab Run'}': "
                f"observed yield={float(er.observed_yield_pct) if er.observed_yield_pct is not None else 'not reported'}%"
            )
            if er.notes:
                summary += f" — {er.notes}"
            candidates[ref_str] = TraceableEvidenceCandidate(
                ref_id=ref_str,
                target_type="experiment_result",
                evidence_type=er.evidence_type.value,
                summary=summary,
                source_label=f"ExperimentResult {ref_str[:8]}",
                verification_status="approved",
            )
            observations_ctx.append(
                {
                    "ref_id": ref_str,
                    "target_type": "experiment_result",
                    "experiment_title": exp.title if exp else None,
                    "observed_yield_pct": (
                        float(er.observed_yield_pct) if er.observed_yield_pct is not None else None
                    ),
                    "assay_type": er.assay_type,
                    "measurements": er.measurements,
                    "notes": er.notes,
                }
            )

        chemicals_ctx = [
            {
                "chemical_id": str(c.id),
                "name": c.name,
                "canonical_smiles": c.canonical_smiles,
                "inchikey": c.inchikey,
                "molecular_weight": float(c.molecular_weight) if c.molecular_weight is not None else None,
                "logp": float(c.logp) if c.logp is not None else None,
                "tpsa": float(c.tpsa) if c.tpsa is not None else None,
                "hbd": c.hbd,
                "hba": c.hba,
                "rotatable_bonds": c.rotatable_bonds,
            }
            for c in selected_chemicals
        ]

        context_payload: dict[str, Any] = {
            "project_title": project.title,
            "domain": project.domain,
            "research_objective": project.research_objective,
            "research_question": (
                {
                    "id": str(question.id),
                    "question_text": question.question_text,
                    "objective": question.objective,
                    "target_metric": question.target_metric,
                }
                if question
                else None
            ),
            "approved_literature_findings": findings_ctx,
            "reaction_observations": reactions_ctx,
            "experimental_observations": observations_ctx,
            "chemical_information": chemicals_ctx,
            "research_constraints": project.experiment_schema.get("constraints", []),
            "experiment_variables": {
                "independent_variables": project.experiment_schema.get("independent_variables", []),
                "dependent_variables": project.experiment_schema.get("dependent_variables", []),
            },
            "additional_researcher_context": additional_context,
        }
        return candidates, context_payload, question

    async def _persist_evidence_references(
        self,
        db: AsyncSession,
        *,
        project_id: UUID,
        hypothesis_id: UUID,
        version_id: UUID,
        traceable_links: list[dict[str, str]],
    ) -> list[EvidenceReference]:
        created_refs: list[EvidenceReference] = []
        for link in traceable_links:
            target_id = UUID(link["ref_id"])
            target_type = link["target_type"]
            ref = EvidenceReference(
                project_id=project_id,
                hypothesis_id=hypothesis_id,
                hypothesis_version_id=version_id,
                finding_id=target_id if target_type == "finding" else None,
                reaction_id=target_id if target_type == "reaction" else None,
                experiment_result_id=target_id if target_type == "experiment_result" else None,
                target_type=target_type,
                support_stance=link["support_stance"],
                rationale=link.get("rationale"),
            )
            db.add(ref)
            created_refs.append(ref)
        await db.flush()
        return created_refs

    async def generate_with_gemini(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        actor: User,
        payload: HypothesisGenerateRequest,
    ) -> tuple[Hypothesis, HypothesisVersion, list[EvidenceReference]]:
        candidates, context_payload, question = await self._collect_project_context(
            db,
            project=project,
            question_id=payload.question_id,
            finding_ids=payload.finding_ids,
            reaction_ids=payload.reaction_ids,
            experiment_result_ids=payload.experiment_result_ids,
            chemical_ids=payload.chemical_ids,
            additional_context=payload.additional_context,
        )
        if not candidates:
            raise AppError(
                code="NO_TRACEABLE_EVIDENCE",
                message=(
                    "At least one approved literature finding, project reaction, or experimental "
                    "observation is required before generating a grounded hypothesis."
                ),
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

        try:
            draft = await self._provider.generate_hypothesis(context_payload=context_payload)
        except HypothesisProviderError as exc:
            status_code = (
                status.HTTP_503_SERVICE_UNAVAILABLE
                if exc.code in ("GEMINI_NOT_CONFIGURED", "GEMINI_SDK_UNAVAILABLE")
                else status.HTTP_502_BAD_GATEWAY
            )
            raise AppError(code=exc.code, message=exc.message, status_code=status_code) from exc

        split = separate_epistemic_layers(
            available_evidence=candidates,
            requested_supporting=[c.model_dump() for c in draft.supporting_evidence_refs],
            requested_contradictory=[c.model_dump() for c in draft.contradictory_evidence_refs],
            ai_interpretations=list(draft.ai_interpretations),
            assumptions=list(draft.assumptions),
            unverified_claims=list(draft.unverified_claims),
        )
        if not split.traceable_links:
            raise AppError(
                code="HYPOTHESIS_UNGROUNDED",
                message=(
                    "Generated hypothesis lacked valid traceable evidence references from the "
                    "project's approved findings or experimental records."
                ),
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

        guarded_limits, causal_flags = enforce_causal_guardrails(
            statement=draft.statement,
            rationale=draft.scientific_rationale,
            limitations=draft.limitations,
        )
        title = payload.title_hint.strip() if payload.title_hint and payload.title_hint.strip() else draft.title

        hyp = Hypothesis(
            project_id=project.id,
            question_id=question.id if question else None,
            created_by=actor.id,
            title=title[:240],
            status="draft",
            current_version_number=1,
            evidence_type=EvidenceType.AI_INTERPRETED,
        )
        db.add(hyp)
        await db.flush()

        ver = HypothesisVersion(
            hypothesis_id=hyp.id,
            version_number=1,
            statement=draft.statement,
            falsification_criteria=draft.falsification_criteria,
            rationale=draft.scientific_rationale,
            independent_variables=[v.model_dump() for v in draft.independent_variables],
            dependent_variables=[v.model_dump() for v in draft.dependent_variables],
            supporting_evidence=split.supporting_evidence,
            contradictory_evidence=split.contradictory_evidence,
            direct_evidence_items=split.direct_evidence_items,
            ai_interpretations=split.ai_interpretations,
            assumptions=split.assumptions,
            unverified_claims=split.unverified_claims,
            proposed_validation_method=draft.proposed_validation_method,
            limitations=guarded_limits,
            generation_context={
                "provider": self._provider.provider_name,
                "model": self._provider.model_name,
                "causal_guardrail_flags": causal_flags,
                "question_id": str(question.id) if question else None,
                "chemical_count": len(context_payload.get("chemical_information", [])),
                "constraints_count": len(context_payload.get("research_constraints", [])),
            },
            approval_status="pending_review",
            is_immutable=False,
            evidence_type=EvidenceType.AI_INTERPRETED,
            created_by=actor.id,
        )
        db.add(ver)
        await db.flush()

        refs = await self._persist_evidence_references(
            db,
            project_id=project.id,
            hypothesis_id=hyp.id,
            version_id=ver.id,
            traceable_links=split.traceable_links,
        )
        return hyp, ver, refs

    def _serialize_citations(
        self, citations: list[EvidenceCitationInput]
    ) -> list[dict[str, Any]]:
        return [
            {
                "ref_id": str(c.ref_id),
                "target_type": c.target_type,
                "rationale": c.rationale,
            }
            for c in citations
        ]

    async def create_manual_hypothesis(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        actor: User,
        payload: HypothesisCreateManualRequest,
    ) -> tuple[Hypothesis, HypothesisVersion, list[EvidenceReference]]:
        candidates, _ctx, question = await self._collect_project_context(
            db, project=project, question_id=payload.question_id
        )
        split = separate_epistemic_layers(
            available_evidence=candidates,
            requested_supporting=self._serialize_citations(payload.supporting_citations),
            requested_contradictory=self._serialize_citations(payload.contradictory_citations),
            ai_interpretations=list(payload.ai_interpretations),
            assumptions=list(payload.assumptions),
            unverified_claims=list(payload.unverified_claims),
        )
        if not split.traceable_links:
            raise AppError(
                code="EVIDENCE_REFERENCE_REQUIRED",
                message=(
                    "Every hypothesis must reference at least one approved finding, reaction, or "
                    "experimental result belonging to the project."
                ),
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

        guarded_limits, causal_flags = enforce_causal_guardrails(
            statement=payload.statement,
            rationale=payload.rationale,
            limitations=payload.limitations,
        )

        hyp = Hypothesis(
            project_id=project.id,
            question_id=question.id if question else None,
            created_by=actor.id,
            title=payload.title,
            status="draft",
            current_version_number=1,
            evidence_type=(
                EvidenceType.AI_INTERPRETED
                if split.ai_interpretations
                else EvidenceType.OBSERVED
            ),
        )
        db.add(hyp)
        await db.flush()

        ver = HypothesisVersion(
            hypothesis_id=hyp.id,
            version_number=1,
            statement=payload.statement,
            falsification_criteria=payload.falsification_criteria,
            rationale=payload.rationale,
            independent_variables=[v.model_dump() for v in payload.independent_variables],
            dependent_variables=[v.model_dump() for v in payload.dependent_variables],
            supporting_evidence=split.supporting_evidence,
            contradictory_evidence=split.contradictory_evidence,
            direct_evidence_items=split.direct_evidence_items,
            ai_interpretations=split.ai_interpretations,
            assumptions=split.assumptions,
            unverified_claims=split.unverified_claims,
            proposed_validation_method=payload.proposed_validation_method,
            limitations=guarded_limits,
            generation_context={
                "provider": "researcher_authored",
                "causal_guardrail_flags": causal_flags,
            },
            approval_status="pending_review",
            is_immutable=False,
            evidence_type=hyp.evidence_type,
            created_by=actor.id,
        )
        db.add(ver)
        await db.flush()

        refs = await self._persist_evidence_references(
            db,
            project_id=project.id,
            hypothesis_id=hyp.id,
            version_id=ver.id,
            traceable_links=split.traceable_links,
        )
        return hyp, ver, refs

    async def create_revision(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        hypothesis: Hypothesis,
        actor: User,
        payload: HypothesisRevisionRequest,
    ) -> tuple[HypothesisVersion, list[EvidenceReference]]:
        candidates, _ctx, _q = await self._collect_project_context(db, project=project)
        split = separate_epistemic_layers(
            available_evidence=candidates,
            requested_supporting=self._serialize_citations(payload.supporting_citations),
            requested_contradictory=self._serialize_citations(payload.contradictory_citations),
            ai_interpretations=list(payload.ai_interpretations),
            assumptions=list(payload.assumptions),
            unverified_claims=list(payload.unverified_claims),
        )
        if not split.traceable_links:
            raise AppError(
                code="EVIDENCE_REFERENCE_REQUIRED",
                message="Revised hypothesis version must include at least one traceable evidence reference.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

        existing_versions = await self.list_versions_for_hypothesis(db, hypothesis_id=hypothesis.id)
        next_version_num = max((v.version_number for v in existing_versions), default=0) + 1

        guarded_limits, causal_flags = enforce_causal_guardrails(
            statement=payload.statement,
            rationale=payload.rationale,
            limitations=payload.limitations,
        )

        ver = HypothesisVersion(
            hypothesis_id=hypothesis.id,
            version_number=next_version_num,
            statement=payload.statement,
            falsification_criteria=payload.falsification_criteria,
            rationale=payload.rationale,
            independent_variables=[v.model_dump() for v in payload.independent_variables],
            dependent_variables=[v.model_dump() for v in payload.dependent_variables],
            supporting_evidence=split.supporting_evidence,
            contradictory_evidence=split.contradictory_evidence,
            direct_evidence_items=split.direct_evidence_items,
            ai_interpretations=split.ai_interpretations,
            assumptions=split.assumptions,
            unverified_claims=split.unverified_claims,
            proposed_validation_method=payload.proposed_validation_method,
            limitations=guarded_limits,
            generation_context={
                "provider": "revision",
                "causal_guardrail_flags": causal_flags,
            },
            approval_status="pending_review",
            is_immutable=False,
            evidence_type=(
                EvidenceType.AI_INTERPRETED
                if split.ai_interpretations
                else EvidenceType.OBSERVED
            ),
            created_by=actor.id,
        )
        db.add(ver)
        hypothesis.current_version_number = next_version_num
        if hypothesis.status != "approved":
            hypothesis.status = "draft"
        await db.flush()

        refs = await self._persist_evidence_references(
            db,
            project_id=project.id,
            hypothesis_id=hypothesis.id,
            version_id=ver.id,
            traceable_links=split.traceable_links,
        )
        return ver, refs

    async def update_draft_version(
        self,
        db: AsyncSession,
        *,
        project: ResearchProject,
        hypothesis: Hypothesis,
        version: HypothesisVersion,
        payload: HypothesisRevisionRequest,
    ) -> tuple[HypothesisVersion, list[EvidenceReference]]:
        try:
            assert_version_mutable(
                approval_status=version.approval_status,
                is_immutable=version.is_immutable,
            )
        except ValueError as exc:
            raise AppError(
                code="HYPOTHESIS_VERSION_IMMUTABLE",
                message=str(exc),
                status_code=status.HTTP_409_CONFLICT,
            ) from exc

        candidates, _ctx, _q = await self._collect_project_context(db, project=project)
        split = separate_epistemic_layers(
            available_evidence=candidates,
            requested_supporting=self._serialize_citations(payload.supporting_citations),
            requested_contradictory=self._serialize_citations(payload.contradictory_citations),
            ai_interpretations=list(payload.ai_interpretations),
            assumptions=list(payload.assumptions),
            unverified_claims=list(payload.unverified_claims),
        )
        if not split.traceable_links:
            raise AppError(
                code="EVIDENCE_REFERENCE_REQUIRED",
                message="Updated hypothesis version must retain at least one traceable evidence reference.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

        guarded_limits, causal_flags = enforce_causal_guardrails(
            statement=payload.statement,
            rationale=payload.rationale,
            limitations=payload.limitations,
        )

        version.statement = payload.statement
        version.falsification_criteria = payload.falsification_criteria
        version.rationale = payload.rationale
        version.independent_variables = [v.model_dump() for v in payload.independent_variables]
        version.dependent_variables = [v.model_dump() for v in payload.dependent_variables]
        version.supporting_evidence = split.supporting_evidence
        version.contradictory_evidence = split.contradictory_evidence
        version.direct_evidence_items = split.direct_evidence_items
        version.ai_interpretations = split.ai_interpretations
        version.assumptions = split.assumptions
        version.unverified_claims = split.unverified_claims
        version.proposed_validation_method = payload.proposed_validation_method
        version.limitations = guarded_limits
        version.generation_context = {
            **(version.generation_context or {}),
            "causal_guardrail_flags": causal_flags,
        }
        await db.flush()

        # Replace references strictly for this mutable draft version
        refs_res = await db.execute(
            select(EvidenceReference).where(EvidenceReference.hypothesis_version_id == version.id)
        )
        for existing_ref in list(refs_res.scalars().all()):
            await db.delete(existing_ref)
        refs = await self._persist_evidence_references(
            db,
            project_id=project.id,
            hypothesis_id=hypothesis.id,
            version_id=version.id,
            traceable_links=split.traceable_links,
        )
        return version, refs

    async def review_version(
        self,
        db: AsyncSession,
        *,
        hypothesis: Hypothesis,
        version: HypothesisVersion,
        actor: User,
        payload: HypothesisReviewRequest,
    ) -> HypothesisVersion:
        try:
            next_v_status, lock_imm, next_h_status = resolve_review_transition(
                current_status=version.approval_status,
                is_immutable=version.is_immutable,
                decision=payload.decision,
            )
        except ValueError as exc:
            raise AppError(
                code="HYPOTHESIS_VERSION_IMMUTABLE",
                message=str(exc),
                status_code=status.HTTP_409_CONFLICT,
            ) from exc

        reviewed_at = datetime.now(tz=UTC)
        version.approval_status = next_v_status
        version.is_immutable = lock_imm
        version.reviewed_by = actor.id
        version.reviewed_at = reviewed_at
        version.review_note = payload.review_note.strip() if payload.review_note else None

        if next_v_status == "approved":
            hypothesis.status = next_h_status
            hypothesis.approved_version_id = version.id
        elif hypothesis.approved_version_id is None:
            hypothesis.status = next_h_status

        await db.flush()
        return version

    async def list_versions_for_hypothesis(
        self,
        db: AsyncSession,
        *,
        hypothesis_id: UUID,
    ) -> list[HypothesisVersion]:
        res = await db.execute(
            select(HypothesisVersion).where(HypothesisVersion.hypothesis_id == hypothesis_id)
        )
        versions = list(res.scalars().all())
        versions.sort(key=lambda v: v.version_number)
        return versions
