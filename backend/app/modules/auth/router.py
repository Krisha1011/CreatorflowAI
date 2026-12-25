from fastapi import APIRouter, BackgroundTasks, Depends, Response

from app.api.deps import CurrentUser, SessionDep
from app.core.ratelimit import auth_rate_limit, refresh_rate_limit
from app.modules.auth import deletion, service
from app.modules.auth.schemas import (
    AccountDeleteIn,
    LoginIn,
    LoginOut,
    LogoutIn,
    MeOut,
    PasswordChangeIn,
    PasswordResetConfirmIn,
    PasswordResetRequestIn,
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


@router.post("/me/password", status_code=204, dependencies=limited)
async def change_password(
    data: PasswordChangeIn, session: SessionDep, user: CurrentUser
) -> Response:
    """Change your password; the current one is required. 400 wrong_password otherwise."""
    await service.change_password(session, user, data.current_password, data.new_password)
    return Response(status_code=204)


@router.post("/me/delete", status_code=204, dependencies=limited)
async def delete_account(data: AccountDeleteIn, session: SessionDep, user: CurrentUser) -> Response:
    """Delete your account and every workspace only you own, with all their data and files.
    Needs your password: 400 wrong_password otherwise. This can't be undone."""
    await deletion.delete_account(session, user, data.password)
    return Response(status_code=204)


@router.post("/auth/password-reset/request", status_code=204, dependencies=limited)
async def request_password_reset(
    data: PasswordResetRequestIn, session: SessionDep, background: BackgroundTasks
) -> Response:
    """Email a reset link (valid 1 hour) if the account exists. Always 204, so the
    answer never reveals whether an email has an account."""
    email = await service.password_reset_email(session, str(data.email))
    if email:
        background.add_task(service.send_email, email)
    return Response(status_code=204)


@router.post("/auth/password-reset/confirm", status_code=204, dependencies=limited)
async def confirm_password_reset(data: PasswordResetConfirmIn, session: SessionDep) -> Response:
    """Set a new password from a reset link; signs the account out everywhere.
    400 invalid_reset_token when the link is expired, used or not valid."""
    await service.confirm_password_reset(session, data.token, data.password)
    return Response(status_code=204)
