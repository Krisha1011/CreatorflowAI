"""Keyset pagination: ?limit&cursor, newest first. Cursor = base64(created_at|id)."""

import base64
import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel
from sqlalchemy import Select, and_, or_
from sqlalchemy.orm import InstrumentedAttribute

from app.core.errors import AppError

MAX_LIMIT = 100


class Page[T](BaseModel):
    items: list[T]
    next_cursor: str | None


def encode_cursor(created_at: datetime, id_: uuid.UUID) -> str:
    return base64.urlsafe_b64encode(f"{created_at.isoformat()}|{id_}".encode()).decode()


def decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
        ts, id_ = raw.split("|", 1)
        return datetime.fromisoformat(ts), uuid.UUID(id_)
    except Exception:
        raise AppError(422, "invalid_cursor", "Invalid pagination cursor") from None


def paginate[S: Select[Any]](
    stmt: S,
    created_col: InstrumentedAttribute[datetime],
    id_col: InstrumentedAttribute[uuid.UUID],
    limit: int,
    cursor: str | None,
) -> S:
    """Apply ordering, the cursor filter and limit+1 (to detect a next page)."""
    if cursor:
        ts, id_ = decode_cursor(cursor)
        stmt = stmt.where(or_(created_col < ts, and_(created_col == ts, id_col < id_)))
    return stmt.order_by(created_col.desc(), id_col.desc()).limit(min(limit, MAX_LIMIT) + 1)
