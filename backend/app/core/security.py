"""Supabase Auth JWT verification, user identity mapping, RLS binding, and project RBAC."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

import jwt
from fastapi import Depends, Header, Request, status
from jwt import PyJWKClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit_event
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.rate_limit import extract_client_ip
from app.db.session import get_db_session
from app.models.enums import ProjectVisibility, WorkspaceRole
from app.models.foundation import WorkspaceMember
from app.models.research import ResearchProject, User

ALLOWED_ASYMMETRIC_ALGS = ("RS256", "ES256")
ALLOWED_SYMMETRIC_ALGS = ("HS256",)


@dataclass(frozen=True, slots=True)
class AuthenticatedUser:
    """Verified caller identity extracted from a validated Supabase JWT."""

    user_id: UUID
    email: str | None
    role_claim: str | None
    raw_token: str = ""


class JWTVerifier:
    """Validates Supabase JWTs with strict algorithm allowlists."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._jwks_client = PyJWKClient(settings.resolved_jwks_url)

    def verify(self, token: str) -> AuthenticatedUser:
        try:
            header = jwt.get_unverified_header(token)
        except jwt.PyJWTError as exc:
            raise AppError(
                code="INVALID_TOKEN",
                message="Malformed authentication token.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            ) from exc

        alg = header.get("alg")
        try:
            if alg in ALLOWED_ASYMMETRIC_ALGS:
                signing_key = self._jwks_client.get_signing_key_from_jwt(token).key
                payload = jwt.decode(
                    token,
                    signing_key,
                    algorithms=list(ALLOWED_ASYMMETRIC_ALGS),
                    audience=self._settings.supabase_jwt_audience,
                    issuer=self._settings.resolved_issuer,
                )
            elif alg in ALLOWED_SYMMETRIC_ALGS and self._settings.supabase_jwt_secret is not None:
                secret = self._settings.supabase_jwt_secret.get_secret_value()
                if not secret:
                    raise AppError(
                        code="AUTH_NOT_CONFIGURED",
                        message="HS256 verification secret is not configured.",
                        status_code=status.HTTP_401_UNAUTHORIZED,
                    )
                payload = jwt.decode(
                    token,
                    secret,
                    algorithms=list(ALLOWED_SYMMETRIC_ALGS),
                    audience=self._settings.supabase_jwt_audience,
                    issuer=self._settings.resolved_issuer,
                )
            else:
                raise AppError(
                    code="UNSUPPORTED_TOKEN_ALG",
                    message="Token signing algorithm is not permitted.",
                    status_code=status.HTTP_401_UNAUTHORIZED,
                )
        except AppError:
            raise
        except jwt.ExpiredSignatureError as exc:
            raise AppError(
                code="TOKEN_EXPIRED",
                message="Authentication token has expired.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            ) from exc
        except jwt.PyJWTError as exc:
            raise AppError(
                code="INVALID_TOKEN",
                message="Authentication token verification failed.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            ) from exc

        sub = payload.get("sub")
        if not isinstance(sub, str):
            raise AppError(
                code="INVALID_TOKEN",
                message="Authentication token is missing subject identifier.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )
        try:
            user_uuid = UUID(sub)
        except ValueError as exc:
            raise AppError(
                code="INVALID_TOKEN",
                message="Authentication token subject must be a valid UUID.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            ) from exc

        email = payload.get("email") if isinstance(payload.get("email"), str) else None
        role_claim = payload.get("role") if isinstance(payload.get("role"), str) else None
        return AuthenticatedUser(
            user_id=user_uuid,
            email=email,
            role_claim=role_claim,
            raw_token=token,
        )


def _extract_bearer_token(authorization: str | None) -> str:
    if not authorization:
        raise AppError(
            code="AUTHENTICATION_REQUIRED",
            message="Missing Authorization Bearer header.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise AppError(
            code="INVALID_AUTH_HEADER",
            message="Authorization header must follow 'Bearer <token>'.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    return parts[1].strip()


async def get_current_user(
    request: Request,
    authorization: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    """FastAPI dependency returning the verified JWT caller."""
    client_ip = extract_client_ip(request)
    try:
        token = _extract_bearer_token(authorization)
        verifier = JWTVerifier(settings)
        return verifier.verify(token)
    except AppError as exc:
        record_audit_event(
            action="auth.token_verify",
            outcome="denied",
            resource_type="endpoint",
            resource_id=request.url.path,
            client_ip=client_ip,
            reason=exc.code,
        )
        raise


async def bind_rls_actor(db: AsyncSession, user_id: UUID) -> None:
    """Bind transaction-local JWT subject for PostgreSQL Row-Level Security policies."""
    await db.execute(
        text("SELECT set_config('request.jwt.claim.sub', :uid, true)"),
        {"uid": str(user_id)},
    )


async def upsert_user_identity(
    db: AsyncSession,
    *,
    user_id: UUID,
    email: str | None,
    full_name: str | None = None,
    touch_login: bool = False,
) -> User:
    """Map Supabase Auth subject UUID to local users table with least-privilege checks."""
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    now = datetime.now(tz=UTC)

    if user is None:
        resolved_email = (email or f"{user_id}@users.labgenius.local").lower()
        user = User(
            id=user_id,
            email=resolved_email,
            full_name=full_name,
            is_active=True,
            last_login_at=now if touch_login else None,
        )
        db.add(user)
        await db.flush()
        return user

    if email and user.email != email.lower():
        user.email = email.lower()
    if full_name and user.full_name != full_name:
        user.full_name = full_name
    if touch_login:
        user.last_login_at = now
    await db.flush()
    return user


async def get_current_active_user(
    request: Request,
    auth_user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db_session),
) -> User:
    """Map verified JWT subject to active local User row and bind PostgreSQL RLS actor."""
    await bind_rls_actor(db, auth_user.user_id)
    user = await upsert_user_identity(
        db,
        user_id=auth_user.user_id,
        email=auth_user.email,
    )
    if not user.is_active:
        record_audit_event(
            action="auth.user_inactive",
            outcome="denied",
            actor_user_id=user.id,
            resource_type="user",
            resource_id=user.id,
            client_ip=extract_client_ip(request),
            reason="USER_INACTIVE",
        )
        raise AppError(
            code="USER_INACTIVE",
            message="User account is deactivated.",
            status_code=status.HTTP_403_FORBIDDEN,
        )
    return user


async def authorize_project_read(
    db: AsyncSession,
    *,
    project_id: UUID,
    actor: User,
    client_ip: str = "-",
) -> ResearchProject:
    """Enforce server-side project read access control (owner, public, or workspace member)."""
    res = await db.execute(select(ResearchProject).where(ResearchProject.id == project_id))
    project = res.scalar_one_or_none()
    if project is None:
        raise AppError(
            code="PROJECT_NOT_FOUND",
            message="Research project was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    if project.owner_id == actor.id or project.visibility == ProjectVisibility.PUBLIC:
        return project

    if project.workspace_id is not None:
        member_res = await db.execute(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == project.workspace_id,
                WorkspaceMember.user_id == actor.id,
            )
        )
        if member_res.scalar_one_or_none() is not None:
            return project

    record_audit_event(
        action="authz.project_read",
        outcome="denied",
        actor_user_id=actor.id,
        resource_type="research_project",
        resource_id=project.id,
        client_ip=client_ip,
        reason="PROJECT_ACCESS_DENIED",
    )
    raise AppError(
        code="PROJECT_ACCESS_DENIED",
        message="You do not have access to this research project.",
        status_code=status.HTTP_403_FORBIDDEN,
    )


async def authorize_project_owner(
    db: AsyncSession,
    *,
    project_id: UUID,
    actor: User,
    client_ip: str = "-",
    allow_workspace_researcher: bool = False,
) -> ResearchProject:
    """Enforce server-side project ownership (or optional researcher write privilege)."""
    res = await db.execute(select(ResearchProject).where(ResearchProject.id == project_id))
    project = res.scalar_one_or_none()
    if project is None:
        raise AppError(
            code="PROJECT_NOT_FOUND",
            message="Research project was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    if project.owner_id == actor.id:
        return project

    if allow_workspace_researcher and project.workspace_id is not None:
        member_res = await db.execute(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == project.workspace_id,
                WorkspaceMember.user_id == actor.id,
            )
        )
        member = member_res.scalar_one_or_none()
        if member is not None and member.role in (WorkspaceRole.OWNER, WorkspaceRole.RESEARCHER):
            return project

    record_audit_event(
        action="authz.project_owner",
        outcome="denied",
        actor_user_id=actor.id,
        resource_type="research_project",
        resource_id=project.id,
        client_ip=client_ip,
        reason="PROJECT_OWNERSHIP_REQUIRED",
    )
    raise AppError(
        code="PROJECT_OWNERSHIP_REQUIRED",
        message="Only the project owner can perform this action.",
        status_code=status.HTTP_403_FORBIDDEN,
    )
