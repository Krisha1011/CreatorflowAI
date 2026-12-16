import logging
import uuid
from datetime import datetime
from typing import Annotated, Literal
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.api.deps import Ctx, SessionDep, WorkspaceCtx, require_role
from app.core.errors import AppError
from app.modules.content.router import _detail
from app.modules.content.schemas import ContentDetail
from app.modules.integrations import instagram, service
from app.modules.integrations.models import SocialAccount
from app.modules.publishing.service import publish_now
from app.modules.workspaces.models import OWNER_ONLY, WorkspaceMember

log = logging.getLogger(__name__)
router = APIRouter(prefix="/integrations", tags=["integrations"])

Owner = Annotated[
    WorkspaceCtx,
    Depends(require_role(OWNER_ONLY, "Only owners connect and post to social accounts")),
]


class AccountRead(BaseModel):
    platform: str
    username: str
    name: str | None
    picture_url: str | None
    connected_at: datetime
    token_expires_at: datetime | None
    # True when the saved login stopped working: show "Reconnect" (problem says why).
    needs_reconnect: bool = False
    problem: str | None = None


class InstagramStatus(BaseModel):
    # False = this server has no Meta app keys (or no public https address).
    available: bool
    account: AccountRead | None


class Integrations(BaseModel):
    instagram: InstagramStatus


class ConnectIn(BaseModel):
    # Where to come back to: the app's own address (localhost or the ngrok domain).
    back_to: str = Field(default="", max_length=200)
    # Which page to land on afterwards: Settings, or the onboarding wizard.
    return_to: Literal["settings", "onboarding"] = "settings"


class ConnectOut(BaseModel):
    url: str


def _read(a: SocialAccount) -> AccountRead:
    return AccountRead(
        platform=a.platform,
        username=a.username,
        name=a.name,
        picture_url=a.picture_url,
        connected_at=a.created_at,
        token_expires_at=a.token_expires_at,
        needs_reconnect=a.problem is not None,
        problem=a.problem,
    )


@router.get("", response_model=Integrations)
async def status(session: SessionDep, ctx: Ctx) -> Integrations:
    acc = await service.get_account(session, ctx.workspace_id, "instagram")
    if acc and instagram.configured():
        acc = await service.check_if_stale(session, acc)
    return Integrations(
        instagram=InstagramStatus(
            available=instagram.configured(), account=_read(acc) if acc else None
        )
    )


@router.post("/instagram/connect", response_model=ConnectOut)
async def connect(ctx: Owner, data: ConnectIn | None = None) -> ConnectOut:
    """The Meta login link. The person comes back through /instagram/callback."""
    if not instagram.configured():
        raise AppError(409, "not_configured", "Instagram isn't set up on this server")
    # Meta sends the person back to the public address: if it's down, the login could
    # never finish, so say so now instead of after the Meta screens.
    if not await instagram.public_address_works():
        raise AppError(
            503,
            "tunnel_down",
            "CreatorFlow's public address isn't answering, so Instagram couldn't send you "
            "back. Make sure the tunnel (ngrok) is running, then try again.",
        )
    origins = service.allowed_origins()
    back = (data.back_to if data else "").rstrip("/")
    back_to = back if back in origins else origins[0]
    page = data.return_to if data else "settings"
    state = service.make_state(ctx.workspace_id, ctx.user.id, back_to, page)
    return ConnectOut(url=instagram.login_url(state))


@router.get("/instagram/callback", include_in_schema=False)
async def callback(
    session: SessionDep,
    state: Annotated[str, Query(max_length=1000)] = "",
    code: Annotated[str, Query(max_length=2000)] = "",
    error: Annotated[str, Query(max_length=200)] = "",
) -> RedirectResponse:
    """Meta sends the browser here after login. No login header: the signed `state`
    says which workspace and person started it (and only they can finish it)."""
    read = service.read_state(state)
    if not read:
        return _back(
            f"{service.allowed_origins()[0]}/settings", "error", "The link expired. Try again."
        )
    ws_id, user_id, origin, page = read
    back_to = f"{origin}/{page}"
    if error or not code:
        return _back(back_to, "cancelled", None)
    role = await session.scalar(
        select(WorkspaceMember.role).where(
            WorkspaceMember.workspace_id == ws_id, WorkspaceMember.user_id == user_id
        )
    )
    if role not in OWNER_ONLY:
        return _back(back_to, "error", "Only owners can connect Instagram.")
    try:
        await service.connect_instagram(session, ws_id, user_id, code)
    except instagram.GraphError as exc:
        return _back(back_to, "error", str(exc))
    except Exception:
        # Never leave the person on an error page halfway through connecting.
        log.exception("instagram connect failed")
        await session.rollback()
        return _back(back_to, "error", "Something went wrong saving the connection. Try again.")
    return _back(back_to, "connected", None)


def _back(page_url: str, result: str, reason: str | None) -> RedirectResponse:
    q = {"instagram": result, **({"reason": reason[:200]} if reason else {})}
    return RedirectResponse(f"{page_url}?{urlencode(q)}", status_code=303)


@router.delete("/instagram", status_code=204)
async def disconnect(session: SessionDep, ctx: Owner) -> Response:
    await service.disconnect(session, ctx.workspace_id, ctx.user.id, "instagram")
    return Response(status_code=204)


@router.post("/instagram/posts/{content_id}", response_model=ContentDetail)
async def post_now(content_id: uuid.UUID, session: SessionDep, ctx: Owner) -> ContentDetail:
    """Post it to the connected Instagram account now."""
    item = await publish_now(session, ctx.workspace_id, ctx.user, content_id)
    return await _detail(session, item)
