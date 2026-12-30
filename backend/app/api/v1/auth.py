"""Supabase Auth endpoints under /api/v1/auth."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit_event
from app.core.logging import request_id_ctx
from app.core.rate_limit import enforce_auth_rate_limit, extract_client_ip
from app.core.security import (
    AuthenticatedUser,
    bind_rls_actor,
    get_current_active_user,
    get_current_user,
    upsert_user_identity,
)
from app.db.session import get_db_session
from app.models.research import User
from app.schemas.auth import (
    AuthSessionResponse,
    LoginRequest,
    LogoutResponse,
    RefreshRequest,
    RegisterRequest,
    SessionValidationResponse,
    UserProfileResponse,
)
from app.schemas.common import ApiEnvelope, ResponseMeta
from app.services.supabase_auth import SupabaseAuthClientProtocol, get_supabase_auth_client

router = APIRouter(prefix="/auth", tags=["auth"])


def _req_id(request: Request) -> str:
    return getattr(request.state, "request_id", request_id_ctx.get())


def _to_profile(user: User) -> UserProfileResponse:
    return UserProfileResponse(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        is_active=user.is_active,
        last_login_at=user.last_login_at,
        created_at=user.created_at,
    )


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    response_model=ApiEnvelope[AuthSessionResponse],
    dependencies=[Depends(enforce_auth_rate_limit)],
)
async def register_user(
    payload: RegisterRequest,
    request: Request,
    db: AsyncSession = Depends(get_db_session),
    auth_client: SupabaseAuthClientProtocol = Depends(get_supabase_auth_client),
) -> ApiEnvelope[AuthSessionResponse]:
    """Register a user via Supabase Auth and map identity into local users table."""
    session = await auth_client.sign_up(
        email=payload.email,
        password=payload.password,
        full_name=payload.full_name,
    )
    await bind_rls_actor(db, session.user_id)
    user = await upsert_user_identity(
        db,
        user_id=session.user_id,
        email=session.email,
        full_name=payload.full_name or session.full_name,
        touch_login=not session.email_confirmation_required,
    )
    await db.commit()

    record_audit_event(
        action="auth.register",
        outcome="success",
        actor_user_id=user.id,
        resource_type="user",
        resource_id=user.id,
        client_ip=extract_client_ip(request),
    )

    return ApiEnvelope(
        data=AuthSessionResponse(
            access_token=session.access_token,
            refresh_token=session.refresh_token,
            token_type=session.token_type,
            expires_in=session.expires_in,
            email_confirmation_required=session.email_confirmation_required,
            user=_to_profile(user),
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/login",
    response_model=ApiEnvelope[AuthSessionResponse],
    dependencies=[Depends(enforce_auth_rate_limit)],
)
async def login_user(
    payload: LoginRequest,
    request: Request,
    db: AsyncSession = Depends(get_db_session),
    auth_client: SupabaseAuthClientProtocol = Depends(get_supabase_auth_client),
) -> ApiEnvelope[AuthSessionResponse]:
    """Authenticate credentials against Supabase Auth and sync local user login timestamp."""
    session = await auth_client.sign_in_with_password(
        email=payload.email,
        password=payload.password,
    )
    await bind_rls_actor(db, session.user_id)
    user = await upsert_user_identity(
        db,
        user_id=session.user_id,
        email=session.email,
        full_name=session.full_name,
        touch_login=True,
    )
    await db.commit()

    record_audit_event(
        action="auth.login",
        outcome="success",
        actor_user_id=user.id,
        resource_type="user",
        resource_id=user.id,
        client_ip=extract_client_ip(request),
    )

    return ApiEnvelope(
        data=AuthSessionResponse(
            access_token=session.access_token,
            refresh_token=session.refresh_token,
            token_type=session.token_type,
            expires_in=session.expires_in,
            email_confirmation_required=session.email_confirmation_required,
            user=_to_profile(user),
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/refresh",
    response_model=ApiEnvelope[AuthSessionResponse],
    dependencies=[Depends(enforce_auth_rate_limit)],
)
async def refresh_auth_session(
    payload: RefreshRequest,
    request: Request,
    db: AsyncSession = Depends(get_db_session),
    auth_client: SupabaseAuthClientProtocol = Depends(get_supabase_auth_client),
) -> ApiEnvelope[AuthSessionResponse]:
    """Exchange a valid Supabase refresh token for a fresh access token."""
    session = await auth_client.refresh_session(refresh_token=payload.refresh_token)
    await bind_rls_actor(db, session.user_id)
    user = await upsert_user_identity(
        db,
        user_id=session.user_id,
        email=session.email or None,
        full_name=session.full_name,
        touch_login=True,
    )
    await db.commit()

    record_audit_event(
        action="auth.refresh",
        outcome="success",
        actor_user_id=user.id,
        resource_type="user",
        resource_id=user.id,
        client_ip=extract_client_ip(request),
    )

    return ApiEnvelope(
        data=AuthSessionResponse(
            access_token=session.access_token,
            refresh_token=session.refresh_token,
            token_type=session.token_type,
            expires_in=session.expires_in,
            email_confirmation_required=session.email_confirmation_required,
            user=_to_profile(user),
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/logout",
    response_model=ApiEnvelope[LogoutResponse],
)
async def logout_user(
    request: Request,
    auth_user: AuthenticatedUser = Depends(get_current_user),
    auth_client: SupabaseAuthClientProtocol = Depends(get_supabase_auth_client),
) -> ApiEnvelope[LogoutResponse]:
    """Invalidate the caller's Supabase session using their bearer token."""
    await auth_client.sign_out(access_token=auth_user.raw_token)
    record_audit_event(
        action="auth.logout",
        outcome="success",
        actor_user_id=auth_user.user_id,
        resource_type="user",
        resource_id=auth_user.user_id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=LogoutResponse(logged_out=True),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get(
    "/session",
    response_model=ApiEnvelope[SessionValidationResponse],
)
async def validate_session(
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[SessionValidationResponse]:
    """Validate bearer access token, confirm active user status, and return mapped identity."""
    await db.commit()
    return ApiEnvelope(
        data=SessionValidationResponse(
            valid=True,
            user=_to_profile(current_user),
            auth_provider="supabase",
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )
