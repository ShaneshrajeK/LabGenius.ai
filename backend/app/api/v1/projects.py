"""Authenticated Module 04 research project management endpoints with RBAC and schema validation."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit_event
from app.core.errors import AppError
from app.core.logging import request_id_ctx
from app.core.rate_limit import enforce_api_rate_limit, extract_client_ip
from app.core.schema_validation import (
    append_research_history,
    default_experiment_schema,
    normalize_optional_text,
)
from app.core.security import (
    authorize_project_owner,
    authorize_project_read,
    get_current_active_user,
)
from app.db.session import get_db_session
from app.models.enums import ProjectVisibility
from app.models.foundation import WorkspaceMember
from app.models.research import ResearchProject, ResearchQuestion, User
from app.schemas.common import ApiEnvelope, ResponseMeta
from app.schemas.projects import (
    ExperimentSchemaConfig,
    ProjectCreateRequest,
    ProjectHistoryEntry,
    ProjectResponse,
    ProjectSchemaUpdateRequest,
    ProjectUpdateRequest,
    ResearchQuestionCreateRequest,
    ResearchQuestionResponse,
    ResearchQuestionUpdateRequest,
)

router = APIRouter(
    prefix="/projects",
    tags=["projects"],
    dependencies=[Depends(enforce_api_rate_limit)],
)


def _req_id(request: Request) -> str:
    return getattr(request.state, "request_id", request_id_ctx.get())


def _to_question_response(question: ResearchQuestion) -> ResearchQuestionResponse:
    return ResearchQuestionResponse(
        id=question.id,
        project_id=question.project_id,
        created_by=question.created_by,
        question_text=question.question_text,
        objective=question.objective,
        rationale=question.rationale,
        target_metric=question.target_metric,
        status=question.status,  # type: ignore[arg-type]
        priority=question.priority,
        created_at=question.created_at,
        updated_at=question.updated_at,
    )


def _to_project_response(
    project: ResearchProject,
    questions: list[ResearchQuestion] | None = None,
) -> ProjectResponse:
    raw_schema = project.experiment_schema or default_experiment_schema()
    schema_model = ExperimentSchemaConfig.model_validate(raw_schema)
    raw_history = project.research_history or []
    history_models = [ProjectHistoryEntry.model_validate(item) for item in raw_history]
    return ProjectResponse(
        id=project.id,
        owner_id=project.owner_id,
        workspace_id=project.workspace_id,
        title=project.title,
        slug=project.slug,
        description=project.description,
        research_objective=project.research_objective,
        domain=project.domain,
        visibility=project.visibility,
        data_classification=project.data_classification,
        status=project.status,  # type: ignore[arg-type]
        experiment_schema=schema_model,
        research_history=history_models,
        questions=[_to_question_response(q) for q in (questions or [])],
        archived_at=project.archived_at,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


def _declared_variable_keys(project: ResearchProject) -> set[str]:
    schema = project.experiment_schema or {}
    ind = schema.get("independent_variables", []) or []
    dep = schema.get("dependent_variables", []) or []
    return {
        str(v["key"])
        for v in [*ind, *dep]
        if isinstance(v, dict) and isinstance(v.get("key"), str)
    }


async def _load_project_questions(
    db: AsyncSession, project_id: UUID
) -> list[ResearchQuestion]:
    res = await db.execute(
        select(ResearchQuestion)
        .where(ResearchQuestion.project_id == project_id)
        .order_by(ResearchQuestion.priority.asc(), ResearchQuestion.created_at.asc())
    )
    return list(res.scalars().all())


async def _load_questions_for_projects(
    db: AsyncSession, project_ids: list[UUID]
) -> dict[UUID, list[ResearchQuestion]]:
    if not project_ids:
        return {}
    res = await db.execute(
        select(ResearchQuestion)
        .where(ResearchQuestion.project_id.in_(project_ids))
        .order_by(ResearchQuestion.priority.asc(), ResearchQuestion.created_at.asc())
    )
    grouped: dict[UUID, list[ResearchQuestion]] = {pid: [] for pid in project_ids}
    for question in res.scalars().all():
        grouped.setdefault(question.project_id, []).append(question)
    return grouped


@router.get("", response_model=ApiEnvelope[list[ProjectResponse]])
async def list_accessible_projects(
    request: Request,
    project_status: Literal["active", "archived", "all"] = Query(default="active", alias="status"),
    owned_only: bool = Query(default=False),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[ProjectResponse]]:
    """List projects owned by caller, marked public, or shared via workspace membership."""
    member_workspaces = select(WorkspaceMember.workspace_id).where(
        WorkspaceMember.user_id == current_user.id
    )
    stmt = select(ResearchProject)
    if owned_only:
        stmt = stmt.where(ResearchProject.owner_id == current_user.id)
    else:
        stmt = stmt.where(
            or_(
                ResearchProject.owner_id == current_user.id,
                ResearchProject.visibility == ProjectVisibility.PUBLIC,
                ResearchProject.workspace_id.in_(member_workspaces),
            )
        )

    if project_status != "all":
        stmt = stmt.where(ResearchProject.status == project_status)

    stmt = stmt.order_by(ResearchProject.updated_at.desc(), ResearchProject.created_at.desc())
    result = await db.execute(stmt)
    projects = list(result.scalars().all())
    questions_by_project = await _load_questions_for_projects(db, [p.id for p in projects])
    await db.commit()
    return ApiEnvelope(
        data=[_to_project_response(p, questions_by_project.get(p.id, [])) for p in projects],
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=ApiEnvelope[ProjectResponse],
)
async def create_project(
    payload: ProjectCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ProjectResponse]:
    """Create a research project owned by the authenticated caller."""
    existing = await db.execute(
        select(ResearchProject).where(ResearchProject.slug == payload.slug)
    )
    if existing.scalar_one_or_none() is not None:
        raise AppError(
            code="PROJECT_SLUG_CONFLICT",
            message="A research project with this slug already exists.",
            status_code=status.HTTP_409_CONFLICT,
        )

    if payload.workspace_id is not None:
        member_res = await db.execute(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == payload.workspace_id,
                WorkspaceMember.user_id == current_user.id,
            )
        )
        if member_res.scalar_one_or_none() is None:
            raise AppError(
                code="WORKSPACE_ACCESS_DENIED",
                message="You are not a member of the target workspace.",
                status_code=status.HTTP_403_FORBIDDEN,
            )

    schema_dict = payload.experiment_schema.model_dump()
    objective = normalize_optional_text(payload.research_objective, max_length=4000)
    description = normalize_optional_text(payload.description, max_length=2000)

    initial_history = append_research_history(
        [],
        actor_id=current_user.id,
        event_type="project.created",
        summary=f"Initialized research project '{payload.title}' in domain '{payload.domain}'.",
        changed_fields=["title", "slug", "domain", "experiment_schema"],
        details={
            "independent_variable_count": len(schema_dict["independent_variables"]),
            "dependent_variable_count": len(schema_dict["dependent_variables"]),
            "constraint_count": len(schema_dict["constraints"]),
        },
    )

    project = ResearchProject(
        owner_id=current_user.id,
        workspace_id=payload.workspace_id,
        title=payload.title,
        slug=payload.slug,
        description=description,
        research_objective=objective,
        domain=payload.domain,
        visibility=payload.visibility,
        data_classification=payload.data_classification,
        status="active",
        experiment_schema=schema_dict,
        research_history=initial_history,
        archived_at=None,
    )
    db.add(project)
    await db.flush()
    await db.commit()
    await db.refresh(project)

    record_audit_event(
        action="project.create",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="research_project",
        resource_id=project.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_project_response(project, []),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get("/{project_id}", response_model=ApiEnvelope[ProjectResponse])
async def get_project(
    project_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ProjectResponse]:
    """Retrieve a research project and its questions after enforcing read authorization."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    questions = await _load_project_questions(db, project.id)
    await db.commit()
    return ApiEnvelope(
        data=_to_project_response(project, questions),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.patch("/{project_id}", response_model=ApiEnvelope[ProjectResponse])
async def update_project(
    project_id: UUID,
    payload: ProjectUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ProjectResponse]:
    """Update project metadata, research objective, schema, or lifecycle status as project owner."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )

    changed_fields: list[str] = []
    fields_set = payload.model_fields_set

    if "title" in fields_set and payload.title is not None and payload.title != project.title:
        project.title = payload.title
        changed_fields.append("title")
    if "description" in fields_set:
        cleaned_desc = normalize_optional_text(payload.description, max_length=2000)
        if cleaned_desc != project.description:
            project.description = cleaned_desc
            changed_fields.append("description")
    if "research_objective" in fields_set:
        cleaned_obj = normalize_optional_text(payload.research_objective, max_length=4000)
        if cleaned_obj != project.research_objective:
            project.research_objective = cleaned_obj
            changed_fields.append("research_objective")
    if "domain" in fields_set and payload.domain is not None and payload.domain != project.domain:
        project.domain = payload.domain
        changed_fields.append("domain")
    if "visibility" in fields_set and payload.visibility is not None and payload.visibility != project.visibility:
        project.visibility = payload.visibility
        changed_fields.append("visibility")
    if (
        "data_classification" in fields_set
        and payload.data_classification is not None
        and payload.data_classification != project.data_classification
    ):
        project.data_classification = payload.data_classification
        changed_fields.append("data_classification")
    if "experiment_schema" in fields_set and payload.experiment_schema is not None:
        new_schema = payload.experiment_schema.model_dump()
        if new_schema != project.experiment_schema:
            project.experiment_schema = new_schema
            changed_fields.append("experiment_schema")
    if "status" in fields_set and payload.status is not None and payload.status != project.status:
        project.status = payload.status
        project.archived_at = datetime.now(tz=UTC) if payload.status == "archived" else None
        changed_fields.append("status")

    if changed_fields:
        project.research_history = append_research_history(
            project.research_history,
            actor_id=current_user.id,
            event_type="project.updated",
            summary=f"Updated project fields: {', '.join(changed_fields)}.",
            changed_fields=changed_fields,
        )

    await db.flush()
    questions = await _load_project_questions(db, project.id)
    await db.commit()
    await db.refresh(project)

    record_audit_event(
        action="project.update",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="research_project",
        resource_id=project.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_project_response(project, questions),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.put("/{project_id}/schema", response_model=ApiEnvelope[ProjectResponse])
async def update_project_schema(
    project_id: UUID,
    payload: ProjectSchemaUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ProjectResponse]:
    """Replace project experiment schema (independent/dependent variables, constraints) and objective."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )

    changed_fields: list[str] = ["experiment_schema"]
    new_schema = payload.experiment_schema.model_dump()
    project.experiment_schema = new_schema

    if "research_objective" in payload.model_fields_set:
        cleaned_obj = normalize_optional_text(payload.research_objective, max_length=4000)
        if cleaned_obj != project.research_objective:
            project.research_objective = cleaned_obj
            changed_fields.append("research_objective")

    project.research_history = append_research_history(
        project.research_history,
        actor_id=current_user.id,
        event_type="schema.updated",
        summary=(
            f"Configured {len(new_schema['independent_variables'])} independent variables, "
            f"{len(new_schema['dependent_variables'])} dependent variables, and "
            f"{len(new_schema['constraints'])} constraints."
        ),
        changed_fields=changed_fields,
        details={
            "independent_variable_keys": [v["key"] for v in new_schema["independent_variables"]],
            "dependent_variable_keys": [v["key"] for v in new_schema["dependent_variables"]],
            "constraint_ids": [c["id"] for c in new_schema["constraints"]],
        },
    )

    await db.flush()
    questions = await _load_project_questions(db, project.id)
    await db.commit()
    await db.refresh(project)

    record_audit_event(
        action="project.schema_update",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="research_project",
        resource_id=project.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_project_response(project, questions),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post("/{project_id}/archive", response_model=ApiEnvelope[ProjectResponse])
async def archive_project(
    project_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ProjectResponse]:
    """Archive a research project owned by the caller while preserving full research history."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    if project.status != "archived":
        project.status = "archived"
        project.archived_at = datetime.now(tz=UTC)
        project.research_history = append_research_history(
            project.research_history,
            actor_id=current_user.id,
            event_type="project.archived",
            summary=f"Archived research project '{project.title}'.",
            changed_fields=["status", "archived_at"],
        )

    await db.flush()
    questions = await _load_project_questions(db, project.id)
    await db.commit()
    await db.refresh(project)

    record_audit_event(
        action="project.archive",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="research_project",
        resource_id=project.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_project_response(project, questions),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post("/{project_id}/restore", response_model=ApiEnvelope[ProjectResponse])
async def restore_project(
    project_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ProjectResponse]:
    """Restore an archived research project back to active status."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    if project.status != "active":
        project.status = "active"
        project.archived_at = None
        project.research_history = append_research_history(
            project.research_history,
            actor_id=current_user.id,
            event_type="project.restored",
            summary=f"Restored research project '{project.title}' to active status.",
            changed_fields=["status", "archived_at"],
        )

    await db.flush()
    questions = await _load_project_questions(db, project.id)
    await db.commit()
    await db.refresh(project)

    record_audit_event(
        action="project.restore",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="research_project",
        resource_id=project.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_project_response(project, questions),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get("/{project_id}/history", response_model=ApiEnvelope[list[ProjectHistoryEntry]])
async def get_project_history(
    project_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[ProjectHistoryEntry]]:
    """Retrieve chronological project research history (newest first)."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    entries = [
        ProjectHistoryEntry.model_validate(item)
        for item in reversed(project.research_history or [])
    ]
    await db.commit()
    return ApiEnvelope(
        data=entries,
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get("/{project_id}/questions", response_model=ApiEnvelope[list[ResearchQuestionResponse]])
async def list_project_questions(
    project_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[ResearchQuestionResponse]]:
    """List research questions for an accessible project."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    questions = await _load_project_questions(db, project.id)
    await db.commit()
    return ApiEnvelope(
        data=[_to_question_response(q) for q in questions],
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/{project_id}/questions",
    status_code=status.HTTP_201_CREATED,
    response_model=ApiEnvelope[ResearchQuestionResponse],
)
async def create_project_question(
    project_id: UUID,
    payload: ResearchQuestionCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ResearchQuestionResponse]:
    """Create a research question inside an owner-controlled project."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )

    declared_keys = _declared_variable_keys(project)
    if payload.target_metric and declared_keys and payload.target_metric not in declared_keys:
        raise AppError(
            code="UNDECLARED_TARGET_METRIC",
            message=(
                f"target_metric '{payload.target_metric}' is not declared in this project's "
                "experiment schema."
            ),
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        )

    question = ResearchQuestion(
        project_id=project.id,
        created_by=current_user.id,
        question_text=payload.question_text,
        objective=normalize_optional_text(payload.objective, max_length=2000),
        rationale=normalize_optional_text(payload.rationale, max_length=2000),
        target_metric=payload.target_metric,
        status=payload.status,
        priority=payload.priority,
    )
    db.add(question)
    project.research_history = append_research_history(
        project.research_history,
        actor_id=current_user.id,
        event_type="question.created",
        summary=f"Added research question (P{payload.priority}): {payload.question_text[:90]}",
        changed_fields=["questions"],
    )
    await db.flush()
    await db.commit()
    await db.refresh(question)

    record_audit_event(
        action="project.question_create",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="research_question",
        resource_id=question.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_question_response(question),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.patch(
    "/{project_id}/questions/{question_id}",
    response_model=ApiEnvelope[ResearchQuestionResponse],
)
async def update_project_question(
    project_id: UUID,
    question_id: UUID,
    payload: ResearchQuestionUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ResearchQuestionResponse]:
    """Update a research question inside an owner-controlled project."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    res = await db.execute(
        select(ResearchQuestion).where(
            ResearchQuestion.id == question_id,
            ResearchQuestion.project_id == project.id,
        )
    )
    question = res.scalar_one_or_none()
    if question is None:
        raise AppError(
            code="QUESTION_NOT_FOUND",
            message="Research question was not found for this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    fields_set = payload.model_fields_set
    if "target_metric" in fields_set and payload.target_metric:
        declared_keys = _declared_variable_keys(project)
        if declared_keys and payload.target_metric not in declared_keys:
            raise AppError(
                code="UNDECLARED_TARGET_METRIC",
                message=(
                    f"target_metric '{payload.target_metric}' is not declared in this project's "
                    "experiment schema."
                ),
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

    changed: list[str] = []
    if "question_text" in fields_set and payload.question_text is not None:
        question.question_text = payload.question_text
        changed.append("question_text")
    if "objective" in fields_set:
        question.objective = normalize_optional_text(payload.objective, max_length=2000)
        changed.append("objective")
    if "rationale" in fields_set:
        question.rationale = normalize_optional_text(payload.rationale, max_length=2000)
        changed.append("rationale")
    if "target_metric" in fields_set:
        question.target_metric = payload.target_metric
        changed.append("target_metric")
    if "status" in fields_set and payload.status is not None:
        question.status = payload.status
        changed.append("status")
    if "priority" in fields_set and payload.priority is not None:
        question.priority = payload.priority
        changed.append("priority")

    if changed:
        project.research_history = append_research_history(
            project.research_history,
            actor_id=current_user.id,
            event_type="question.updated",
            summary=f"Updated research question fields: {', '.join(changed)}.",
            changed_fields=["questions"],
            details={"question_id": str(question.id)},
        )

    await db.flush()
    await db.commit()
    await db.refresh(question)

    record_audit_event(
        action="project.question_update",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="research_question",
        resource_id=question.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_question_response(question),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.delete(
    "/{project_id}/questions/{question_id}",
    response_model=ApiEnvelope[dict[str, str]],
)
async def delete_project_question(
    project_id: UUID,
    question_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[dict[str, str]]:
    """Delete a research question inside an owner-controlled project."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    res = await db.execute(
        select(ResearchQuestion).where(
            ResearchQuestion.id == question_id,
            ResearchQuestion.project_id == project.id,
        )
    )
    question = res.scalar_one_or_none()
    if question is None:
        raise AppError(
            code="QUESTION_NOT_FOUND",
            message="Research question was not found for this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    summary_text = question.question_text[:90]
    await db.delete(question)
    project.research_history = append_research_history(
        project.research_history,
        actor_id=current_user.id,
        event_type="question.deleted",
        summary=f"Removed research question: {summary_text}",
        changed_fields=["questions"],
        details={"deleted_question_id": str(question_id)},
    )
    await db.commit()

    record_audit_event(
        action="project.question_delete",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="research_question",
        resource_id=question_id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data={"deleted_question_id": str(question_id)},
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.delete(
    "/{project_id}",
    status_code=status.HTTP_200_OK,
    response_model=ApiEnvelope[dict[str, str]],
)
async def delete_project(
    project_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[dict[str, str]]:
    """Delete a research project strictly if caller is the project owner."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    await db.delete(project)
    await db.commit()

    record_audit_event(
        action="project.delete",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="research_project",
        resource_id=project_id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data={"deleted_project_id": str(project_id)},
        meta=ResponseMeta(request_id=_req_id(request)),
    )
