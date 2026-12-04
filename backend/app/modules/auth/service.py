from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import (
    DUMMY_HASH,
    create_access_token,
    hash_password,
    hash_token,
    new_refresh_token,
    verify_password,
)
from app.modules.auth.models import RefreshToken, User
from app.modules.auth.schemas import LoginOut, SignupIn, UserRead
from app.modules.brands import service as brand_service
from app.modules.workspaces import invitations
from app.modules.workspaces import service as ws_service


async def _issue(session: AsyncSession, user: User) -> LoginOut:
    token = new_refresh_token()
    session.add(
        RefreshToken(
            user_id=user.id,
            token_hash=hash_token(token),
            expires_at=datetime.now(UTC) + timedelta(days=get_settings().refresh_token_ttl_days),
        )
    )
    return LoginOut(
        access_token=create_access_token(user.id),
        refresh_token=token,
        user=UserRead.model_validate(user),
    )


async def signup(session: AsyncSession, data: SignupIn) -> LoginOut:
    """Create a user, then either join the inviting workspace (invite_token) or create
    their own workspace (owner) with a first brand and default guidelines."""
    email = data.email.lower()
    exists = await session.scalar(select(User.id).where(func.lower(User.email) == email))
    if exists:
        raise AppError(
            409, "email_taken", "An account with this email already exists", {"field": "email"}
        )
    user = User(email=email, name=data.name.strip(), password_hash=hash_password(data.password))
    session.add(user)
    try:
        await session.flush()
    except IntegrityError:  # concurrent signup with the same email
        await session.rollback()
        raise AppError(409, "email_taken", "An account with this email already exists") from None
    if data.invite_token:
        # Validates expiry and that the invite was sent to this email; raises otherwise
        # (the whole signup rolls back, so no orphan account is left behind).
        ws = await invitations.join(session, user, data.invite_token)
    else:
        name = (data.workspace_name or "").strip()
        ws = await ws_service.create_workspace(session, owner=user, name=name)
        brand = await brand_service.create_brand_with_defaults(
            session, workspace_id=ws.id, actor_id=user.id, name=name
        )
        from app.modules.onboarding.service import begin

        await begin(session, ws.id, user.id, brand.id)
    audit(
        session,
        actor_id=user.id,
        workspace_id=ws.id,
        action="signup",
        entity="user",
        entity_id=user.id,
    )
    out = await _issue(session, user)
    await session.commit()
    return out


async def login(session: AsyncSession, email: str, password: str) -> LoginOut:
    user = await session.scalar(select(User).where(func.lower(User.email) == email.lower()))
    # Always run a hash verification so response time doesn't reveal whether the email exists.
    valid = verify_password(password, user.password_hash if user else DUMMY_HASH)
    if not user or not valid or not user.is_active:
        raise AppError(401, "invalid_credentials", "Email or password is incorrect")
    user.last_login_at = datetime.now(UTC)
    out = await _issue(session, user)
    await session.commit()
    return out


async def refresh(session: AsyncSession, token: str) -> LoginOut:
    """Rotate: the presented refresh token is revoked and a new pair issued."""
    rt = await session.scalar(
        select(RefreshToken).where(RefreshToken.token_hash == hash_token(token)).with_for_update()
    )
    now = datetime.now(UTC)
    if not rt or rt.expires_at <= now:
        raise AppError(401, "invalid_refresh", "Session expired")
    if rt.revoked_at is not None:
        # Reuse of a rotated token: likely theft. Revoke every session of this user.
        await session.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == rt.user_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await session.commit()
        raise AppError(401, "invalid_refresh", "Session expired")
    user = await session.get(User, rt.user_id)
    if not user or not user.is_active:
        raise AppError(401, "invalid_refresh", "Session expired")
    rt.revoked_at = now
    out = await _issue(session, user)
    await session.commit()
    return out


async def logout(session: AsyncSession, token: str | None) -> None:
    if not token:
        return
    await session.execute(
        update(RefreshToken)
        .where(RefreshToken.token_hash == hash_token(token), RefreshToken.revoked_at.is_(None))
        .values(revoked_at=datetime.now(UTC))
    )
    await session.commit()


async def update_profile(session: AsyncSession, user: User, name: str) -> User:
    user.name = name.strip()
    await session.commit()
    await session.refresh(user)
    return user
