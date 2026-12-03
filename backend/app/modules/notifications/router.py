import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Header, Response
from pydantic import BaseModel, Field, field_validator

from app.api.deps import Ctx, SessionDep
from app.core.config import get_settings
from app.modules.notifications import push, service, webpush

router = APIRouter(prefix="/notifications", tags=["notifications"])


class NotificationRead(BaseModel):
    id: uuid.UUID
    kind: str
    message: str
    link: str | None
    read: bool
    created_at: datetime


class NotificationList(BaseModel):
    items: list[NotificationRead]
    unread: int


@router.get("", response_model=NotificationList)
async def my_notifications(session: SessionDep, ctx: Ctx) -> NotificationList:
    items, unread = await service.list_for(session, ctx.workspace_id, ctx.user.id)
    return NotificationList(
        items=[
            NotificationRead(
                id=n.id,
                kind=n.kind,
                message=n.message,
                link=n.link,
                read=n.read_at is not None,
                created_at=n.created_at,
            )
            for n in items
        ],
        unread=unread,
    )


@router.post("/read", status_code=204)
async def mark_read(session: SessionDep, ctx: Ctx) -> Response:
    await service.mark_all_read(session, ctx.workspace_id, ctx.user.id)
    return Response(status_code=204)


# ---------------- phone notifications (Web Push) ----------------
class PushStatus(BaseModel):
    # None = this server has no VAPID keys, so phone notifications can't be turned on.
    public_key: str | None
    devices: int


class PushKeys(BaseModel):
    p256dh: str = Field(max_length=120)
    auth: str = Field(max_length=40)

    @field_validator("p256dh")
    @classmethod
    def _point(cls, v: str) -> str:
        try:
            raw = webpush.unb64u(v)
        except ValueError:
            raise ValueError("not base64url") from None
        if len(raw) != 65 or raw[0] != 4:
            raise ValueError("not a P-256 public key")
        return v

    @field_validator("auth")
    @classmethod
    def _secret(cls, v: str) -> str:
        try:
            raw = webpush.unb64u(v)
        except ValueError:
            raise ValueError("not base64url") from None
        if len(raw) != 16:
            raise ValueError("must be 16 bytes")
        return v


class PushSubscriptionIn(BaseModel):
    endpoint: str = Field(max_length=1000)
    keys: PushKeys

    @field_validator("endpoint")
    @classmethod
    def _known_service(cls, v: str) -> str:
        if not webpush.allowed_endpoint(v):
            raise ValueError("not a browser push service address")
        return v


class PushEndpointIn(BaseModel):
    endpoint: str = Field(max_length=1000)


class PushTestResult(BaseModel):
    sent: int


@router.get("/push", response_model=PushStatus)
async def push_status(session: SessionDep, ctx: Ctx) -> PushStatus:
    key = get_settings().vapid_public_key if webpush.configured() else None
    return PushStatus(public_key=key, devices=await push.device_count(session, ctx.user.id))


@router.post("/push/subscribe", status_code=204)
async def push_subscribe(
    session: SessionDep,
    ctx: Ctx,
    data: PushSubscriptionIn,
    user_agent: Annotated[str | None, Header()] = None,
) -> Response:
    await push.subscribe(
        session,
        ctx.user.id,
        endpoint=data.endpoint,
        p256dh=data.keys.p256dh,
        auth=data.keys.auth,
        user_agent=user_agent,
    )
    return Response(status_code=204)


@router.post("/push/unsubscribe", status_code=204)
async def push_unsubscribe(session: SessionDep, ctx: Ctx, data: PushEndpointIn) -> Response:
    await push.unsubscribe(session, ctx.user.id, data.endpoint)
    return Response(status_code=204)


@router.post("/push/test", response_model=PushTestResult)
async def push_test(session: SessionDep, ctx: Ctx) -> PushTestResult:
    """Send "Phone notifications are on" to every device of the caller."""
    return PushTestResult(sent=await push.send_test(session, ctx.user.id))
