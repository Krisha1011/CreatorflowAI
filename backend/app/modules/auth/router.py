from fastapi import APIRouter, Depends, Response

from app.api.deps import CurrentUser, SessionDep
from app.core.ratelimit import auth_rate_limit, refresh_rate_limit
from app.modules.auth import service
from app.modules.auth.schemas import (
    LoginIn,
    LoginOut,
    LogoutIn,
    MeOut,
    ProfileUpdate,
    RefreshIn,
    SignupIn,
    UserRead,
)
from app.modules.workspaces import service as ws_service

router = APIRouter(tags=["auth"])
limited = [Depends(auth_rate_limit)]


@router.post("/auth/signup", response_model=LoginOut, status_code=201, dependencies=limited)
async def signup(data: SignupIn, session: SessionDep) -> LoginOut:
    return await service.signup(session, data)


@router.post("/auth/login", response_model=LoginOut, dependencies=limited)
async def login(data: LoginIn, session: SessionDep) -> LoginOut:
    return await service.login(session, data.email, data.password)


@router.post("/auth/refresh", response_model=LoginOut, dependencies=[Depends(refresh_rate_limit)])
async def refresh(data: RefreshIn, session: SessionDep) -> LoginOut:
    return await service.refresh(session, data.refresh_token)


@router.post("/auth/logout", status_code=204)
async def logout(data: LogoutIn, session: SessionDep) -> Response:
    await service.logout(session, data.refresh_token)
    return Response(status_code=204)


@router.get("/me", response_model=MeOut)
async def me(session: SessionDep, user: CurrentUser) -> MeOut:
    return MeOut(
        user=UserRead.model_validate(user),
        workspaces=await ws_service.list_for_user(session, user.id),
    )


@router.patch("/me", response_model=UserRead)
async def update_me(data: ProfileUpdate, session: SessionDep, user: CurrentUser) -> UserRead:
    return UserRead.model_validate(await service.update_profile(session, user, data.name))
