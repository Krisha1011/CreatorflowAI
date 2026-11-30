import uuid
from datetime import datetime

from fastapi import APIRouter, Response
from pydantic import BaseModel

from app.api.deps import Ctx, SessionDep
from app.modules.notifications import service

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
