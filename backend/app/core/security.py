"""Password hashing (Argon2) and token helpers (JWT access, opaque refresh)."""

import hashlib
import hmac
import secrets
import uuid
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.core.config import get_settings

_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


# A real hash of a random string, so login does the same work whether or not the
# email exists (no user-enumeration timing signal).
DUMMY_HASH = hash_password(secrets.token_urlsafe(16))


def create_access_token(user_id: uuid.UUID) -> str:
    s = get_settings()
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "type": "access",
        "iat": now,
        "exp": now + timedelta(minutes=s.access_token_ttl_min),
        "jti": uuid.uuid4().hex,
    }
    return jwt.encode(payload, s.jwt_secret, algorithm=s.jwt_algorithm)


def decode_access_token(token: str) -> uuid.UUID | None:
    """Return the user id for a valid, unexpired access token, else None."""
    s = get_settings()
    try:
        payload = jwt.decode(token, s.jwt_secret, algorithms=[s.jwt_algorithm])
    except jwt.PyJWTError:
        return None
    if payload.get("type") != "access":
        return None
    try:
        return uuid.UUID(str(payload["sub"]))
    except (KeyError, ValueError):
        return None


def new_refresh_token() -> str:
    """Opaque, high-entropy refresh token. Only its hash is stored."""
    return secrets.token_urlsafe(48)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ---------- password reset links ----------
# Stateless: a signed JWT naming the user, with a fingerprint of the current password
# hash. Setting a new password changes the hash, so a used link stops working.
PASSWORD_RESET_TTL_MIN = 60
_RESET_TYPE = "pwreset"


def password_fingerprint(password_hash: str) -> str:
    """A keyed digest of the stored hash (the hash itself never goes into the link)."""
    key = get_settings().jwt_secret.encode()
    return hmac.new(key, password_hash.encode(), hashlib.sha256).hexdigest()[:32]


def create_password_reset_token(user_id: uuid.UUID, password_hash: str) -> str:
    s = get_settings()
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "type": _RESET_TYPE,
        "purpose": _RESET_TYPE,
        "fp": password_fingerprint(password_hash),
        "iat": now,
        "exp": now + timedelta(minutes=PASSWORD_RESET_TTL_MIN),
    }
    return jwt.encode(payload, s.jwt_secret, algorithm=s.jwt_algorithm)


def read_password_reset_token(token: str) -> tuple[uuid.UUID, str] | None:
    """(user id, password fingerprint) for a valid, unexpired reset token, else None."""
    s = get_settings()
    try:
        payload = jwt.decode(token, s.jwt_secret, algorithms=[s.jwt_algorithm])
    except jwt.PyJWTError:
        return None
    if payload.get("type") != _RESET_TYPE or payload.get("purpose") != _RESET_TYPE:
        return None
    try:
        return uuid.UUID(str(payload["sub"])), str(payload["fp"])
    except (KeyError, ValueError):
        return None
