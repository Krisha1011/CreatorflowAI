"""Encrypt social tokens at rest. The key is derived from JWT_SECRET (HKDF), so there is
no extra secret to manage; rotating JWT_SECRET means reconnecting the accounts."""

import base64
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core.config import get_settings


@lru_cache
def _fernet(secret: str) -> Fernet:
    key = HKDF(
        algorithm=hashes.SHA256(), length=32, salt=None, info=b"creatorflow-social-tokens"
    ).derive(secret.encode())
    return Fernet(base64.urlsafe_b64encode(key))


def encrypt(token: str) -> str:
    return _fernet(get_settings().jwt_secret).encrypt(token.encode()).decode()


def decrypt(token_enc: str) -> str | None:
    """None when it can't be read (e.g. JWT_SECRET changed): the account must reconnect."""
    try:
        return _fernet(get_settings().jwt_secret).decrypt(token_enc.encode()).decode()
    except InvalidToken:
        return None
