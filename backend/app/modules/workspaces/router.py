from fastapi import APIRouter

from app.api.deps import Ctx, CurrentUser, SessionDep
from app.modules.workspaces import service
from app.modules.workspaces.schemas import MemberList, WorkspaceSummary

router = APIRouter(tags=["workspaces"])


@router.get("/workspaces", response_model=list[WorkspaceSummary])
async def my_workspaces(session: SessionDep, user: CurrentUser) -> list[WorkspaceSummary]:
    return await service.list_for_user(session, user.id)


@router.get("/workspace/members", response_model=MemberList)
async def members(session: SessionDep, ctx: Ctx) -> MemberList:
    return MemberList(items=await service.list_members(session, ctx.workspace_id))
