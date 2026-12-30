"""Authenticated Module 07 endpoints for BGE-small indexing, semantic retrieval, and evaluation."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit_event
from app.core.config import Settings, get_settings
from app.core.logging import request_id_ctx
from app.core.rate_limit import enforce_api_rate_limit, extract_client_ip
from app.core.security import (
    authorize_project_owner,
    authorize_project_read,
    get_current_active_user,
)
from app.db.session import get_db_session
from app.models.research import User
from app.schemas.common import ApiEnvelope, ResponseMeta
from app.schemas.retrieval import (
    EmbeddingCacheStatsResponse,
    EmbeddingModelInfoResponse,
    IndexEmbeddingsRequest,
    IndexEmbeddingsResponse,
    PerQueryEvaluationSummary,
    RetrievalEvaluationRequest,
    RetrievalEvaluationResponse,
    SemanticRetrievalRequest,
    SemanticRetrievalResponse,
)
from app.services.retrieval.embeddings import CachedEmbeddingService, get_embedding_service
from app.services.retrieval.engine import SemanticRetrievalService

router = APIRouter(
    tags=["retrieval"],
    dependencies=[Depends(enforce_api_rate_limit)],
)


def _req_id(request: Request) -> str:
    return getattr(request.state, "request_id", request_id_ctx.get())


def get_embedding_service_dep(
    settings: Settings = Depends(get_settings),
) -> CachedEmbeddingService:
    return get_embedding_service(settings)


@router.get(
    "/retrieval/model-info",
    response_model=ApiEnvelope[EmbeddingModelInfoResponse],
)
async def get_retrieval_model_info(
    request: Request,
    _current_user: User = Depends(get_current_active_user),
    embedding_service: CachedEmbeddingService = Depends(get_embedding_service_dep),
) -> ApiEnvelope[EmbeddingModelInfoResponse]:
    """Return verified BAAI/bge-small-en-v1.5 specification, pgvector index info, and cache stats."""
    meta = embedding_service.model_metadata()
    return ApiEnvelope(
        data=EmbeddingModelInfoResponse(
            provider_name=meta["provider_name"],
            model_id=meta["model_id"],
            dimensions=meta["dimensions"],
            max_seq_tokens=meta["max_seq_tokens"],
            license=meta["license"],
            normalization=meta["normalization"],
            query_instruction=meta["query_instruction"],
            pgvector_operator=meta["pgvector_operator"],
            pgvector_index=meta["pgvector_index"],
            runtime_dependencies=list(meta["runtime_dependencies"]),
            cache_stats=EmbeddingCacheStatsResponse(**meta["cache_stats"]),
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/retrieval/index",
    response_model=ApiEnvelope[IndexEmbeddingsResponse],
)
async def index_project_embeddings(
    project_id: UUID,
    request: Request,
    payload: IndexEmbeddingsRequest | None = None,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
    embedding_service: CachedEmbeddingService = Depends(get_embedding_service_dep),
) -> ApiEnvelope[IndexEmbeddingsResponse]:
    """Generate and cache 384-dim BGE-small pgvector embeddings for a project or single paper."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    req_body = payload or IndexEmbeddingsRequest()
    service = SemanticRetrievalService(settings=settings, embedding_service=embedding_service)
    summary = await service.index_project_chunks(
        db,
        project=project,
        actor=current_user,
        paper_id=req_body.paper_id,
        resegment_oversized=req_body.resegment_oversized,
        force_reindex=req_body.force_reindex,
    )
    record_audit_event(
        action="retrieval.index",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="research_project",
        resource_id=project.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=IndexEmbeddingsResponse(**summary),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/retrieval/search",
    response_model=ApiEnvelope[SemanticRetrievalResponse],
)
async def search_project_evidence(
    project_id: UUID,
    payload: SemanticRetrievalRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
    embedding_service: CachedEmbeddingService = Depends(get_embedding_service_dep),
) -> ApiEnvelope[SemanticRetrievalResponse]:
    """Retrieve project-isolated semantic evidence with DOI, page, section, findings, and references."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    service = SemanticRetrievalService(settings=settings, embedding_service=embedding_service)
    result = await service.retrieve_evidence(
        db,
        project=project,
        query=payload.query,
        paper_id=payload.paper_id,
        section_titles=payload.section_titles,
        page_min=payload.page_min,
        page_max=payload.page_max,
        publication_year_min=payload.publication_year_min,
        publication_year_max=payload.publication_year_max,
        finding_categories=payload.finding_categories,
        verification_statuses=payload.verification_statuses,
        top_k=payload.top_k,
        min_similarity=payload.min_similarity,
        deduplicate=payload.deduplicate,
        include_unverified_findings=payload.include_unverified_findings,
    )
    return ApiEnvelope(
        data=SemanticRetrievalResponse(**result),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/retrieval/evaluate",
    response_model=ApiEnvelope[RetrievalEvaluationResponse],
)
async def evaluate_project_retrieval_benchmark(
    project_id: UUID,
    request: Request,
    payload: RetrievalEvaluationRequest | None = None,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
    embedding_service: CachedEmbeddingService = Depends(get_embedding_service_dep),
) -> ApiEnvelope[RetrievalEvaluationResponse]:
    """Evaluate active embedding + ranking pipeline against the reproducible scientific dataset."""
    await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    req_body = payload or RetrievalEvaluationRequest()
    service = SemanticRetrievalService(settings=settings, embedding_service=embedding_service)
    report = service.run_benchmark_evaluation(k_values=req_body.k_values)
    await db.commit()

    return ApiEnvelope(
        data=RetrievalEvaluationResponse(
            dataset_name=report.dataset_name,
            embedding_model=embedding_service.model_id,
            corpus_size=report.corpus_size,
            query_count=report.query_count,
            k_values=list(report.k_values),
            mean_precision_at_k=report.mean_precision_at_k,
            mean_recall_at_k=report.mean_recall_at_k,
            hit_rate_at_k=report.hit_rate_at_k,
            mean_reciprocal_rank=report.mean_reciprocal_rank,
            mean_ndcg_at_k=report.mean_ndcg_at_k,
            per_query=[
                PerQueryEvaluationSummary(
                    query_id=pq.query_id,
                    query=pq.query,
                    retrieved_doc_ids=list(pq.retrieved_doc_ids),
                    expected_doc_ids=list(pq.expected_doc_ids),
                    precision_at_k=pq.precision_at_k,
                    recall_at_k=pq.recall_at_k,
                    reciprocal_rank=pq.reciprocal_rank,
                    ndcg_at_k=pq.ndcg_at_k,
                )
                for pq in (report.per_query if req_body.include_per_query else ())
            ],
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )
