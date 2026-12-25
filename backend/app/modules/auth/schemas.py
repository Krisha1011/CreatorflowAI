import uuid
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
    model_validator,
)

from app.modules.workspaces.schemas import WorkspaceSummary


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    email: EmailStr
    avatar_url: str | None


def password_problems(password: str) -> list[str]:
    """What a new password still needs. Empty when it is strong enough.

    The same rules are checked as you type on the sign-up form.
    """
    needs = []
    if len(password) < 8:
        needs.append("at least 8 characters")
    if not any(c.isupper() for c in password):
        needs.append("a capital letter")
    if not any(c.islower() for c in password):
        needs.append("a small letter")
    if not any(c.isdigit() for c in password):
        needs.append("a number")
    if not any(not c.isalnum() and not c.isspace() for c in password):
        needs.append("a special character such as ! @ # $")
    return needs


class SignupIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    # Required for a normal signup (creates your own workspace). With an invite
    # token you join the inviting workspace instead and no workspace is created.
    workspace_name: str | None = Field(default=None, min_length=1, max_length=120)
    invite_token: str | None = Field(default=None, min_length=10, max_length=200)

    @field_validator("password")
    @classmethod
    def _strong_password(cls, v: str) -> str:
        if needs := password_problems(v):
            raise ValueError("Password needs " + ", ".join(needs))
        return v

    @model_validator(mode="after")
    def _workspace_or_invite(self) -> "SignupIn":
        if not self.invite_token and not (self.workspace_name or "").strip():
            raise ValueError("workspace_name is required unless you are accepting an invitation")
        return self


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class RefreshIn(BaseModel):
    refresh_token: str = Field(min_length=1, max_length=200)


class LogoutIn(BaseModel):
    refresh_token: str | None = Field(default=None, max_length=200)


class TokenPair(BaseModel):
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)

    access_token: str
    refresh_token: str
    token_type: Literal["bearer"] = "bearer"  # noqa: S105 - not a secret


class LoginOut(TokenPair):
    user: UserRead


class MeOut(BaseModel):
    user: UserRead
    workspaces: list[WorkspaceSummary]


class ProfileUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=120)


def _check_strength(v: str) -> str:
    if needs := password_problems(v):
        raise ValueError("Password needs " + ", ".join(needs))
    return v


# A new password: the same rules as sign-up.
NewPassword = Annotated[str, Field(min_length=8, max_length=128), AfterValidator(_check_strength)]


class PasswordResetRequestIn(BaseModel):
    email: EmailStr


class PasswordResetConfirmIn(BaseModel):
    token: str = Field(min_length=10, max_length=2000)
    password: NewPassword


class AccountDeleteIn(BaseModel):
    password: str = Field(min_length=1, max_length=128)


class PasswordChangeIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: NewPassword
