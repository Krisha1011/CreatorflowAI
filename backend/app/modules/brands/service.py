"""Brand business rules. Every query filters by the caller's workspace_id (ADR 0002)."""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.errors import AppError
from app.core.pagination import Page, encode_cursor, paginate
from app.modules.brands.models import Brand, BrandGuidelines
from app.modules.brands.schemas import (
    BrandCreate,
    BrandRead,
    BrandUpdate,
    GuidelinesIn,
    GuidelinesRead,
)

NOT_FOUND = AppError(404, "not_found", "Brand not found")


def _jsonable(data: dict[str, Any]) -> dict[str, Any]:
    return {k: (str(v) if v is not None and k == "website" else v) for k, v in data.items()}


async def get_brand(session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID) -> Brand:
    brand = await session.scalar(
        select(Brand).where(
            Brand.id == brand_id,
            Brand.workspace_id == workspace_id,
            Brand.deleted_at.is_(None),
        )
    )
    if not brand:
        raise NOT_FOUND
    return brand


async def list_brands(
    session: AsyncSession, workspace_id: uuid.UUID, limit: int, cursor: str | None
) -> Page[BrandRead]:
    stmt = select(Brand).where(Brand.workspace_id == workspace_id, Brand.deleted_at.is_(None))
    rows = list(
        (await session.scalars(paginate(stmt, Brand.created_at, Brand.id, limit, cursor))).all()
    )
    has_more = len(rows) > limit
    rows = rows[:limit]
    return Page[BrandRead](
        items=[BrandRead.model_validate(b) for b in rows],
        next_cursor=encode_cursor(rows[-1].created_at, rows[-1].id) if has_more and rows else None,
    )


DEFAULT_GUIDELINES = GuidelinesIn(
    notes="Use clear language. Be helpful and specific. Avoid exaggerated promises.",
    claims_to_avoid=["guaranteed results"],
)


async def create_brand_with_defaults(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    actor_id: uuid.UUID,
    name: str,
    data: BrandCreate | None = None,
) -> Brand:
    fields = _jsonable(data.model_dump()) if data else {"name": name}
    brand = Brand(workspace_id=workspace_id, **fields)
    session.add(brand)
    await session.flush()
    session.add(
        BrandGuidelines(
            workspace_id=workspace_id,
            brand_id=brand.id,
            version=1,
            created_by=actor_id,
            **DEFAULT_GUIDELINES.model_dump(),
        )
    )
    audit(
        session,
        actor_id=actor_id,
        workspace_id=workspace_id,
        action="create",
        entity="brand",
        entity_id=brand.id,
        diff={"name": brand.name},
    )
    return brand


async def create_brand(
    session: AsyncSession, workspace_id: uuid.UUID, actor_id: uuid.UUID, data: BrandCreate
) -> Brand:
    brand = await create_brand_with_defaults(
        session, workspace_id=workspace_id, actor_id=actor_id, name=data.name, data=data
    )
    await session.commit()
    await session.refresh(brand)
    return brand


async def update_brand(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    actor_id: uuid.UUID,
    brand_id: uuid.UUID,
    data: BrandUpdate,
) -> Brand:
    brand = await get_brand(session, workspace_id, brand_id)
    changes = _jsonable(data.model_dump(exclude_unset=True))
    diff = {
        k: {"from": getattr(brand, k), "to": v}
        for k, v in changes.items()
        if getattr(brand, k) != v
    }
    for k, v in changes.items():
        setattr(brand, k, v)
    if diff:
        audit(
            session,
            actor_id=actor_id,
            workspace_id=workspace_id,
            action="update",
            entity="brand",
            entity_id=brand.id,
            diff=diff,
        )
    await session.commit()
    await session.refresh(brand)
    return brand


async def delete_brand(
    session: AsyncSession, workspace_id: uuid.UUID, actor_id: uuid.UUID, brand_id: uuid.UUID
) -> None:
    brand = await get_brand(session, workspace_id, brand_id)
    brand.deleted_at = datetime.now(UTC)
    audit(
        session,
        actor_id=actor_id,
        workspace_id=workspace_id,
        action="delete",
        entity="brand",
        entity_id=brand.id,
    )
    await session.commit()


async def latest_guidelines(
    session: AsyncSession, workspace_id: uuid.UUID, brand_id: uuid.UUID
) -> GuidelinesRead:
    await get_brand(session, workspace_id, brand_id)
    g = await session.scalar(
        select(BrandGuidelines)
        .where(BrandGuidelines.brand_id == brand_id, BrandGuidelines.workspace_id == workspace_id)
        .order_by(BrandGuidelines.version.desc())
        .limit(1)
    )
    if not g:
        raise AppError(404, "not_found", "Guidelines not found")
    return GuidelinesRead.model_validate(g)


async def save_guidelines(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    actor_id: uuid.UUID,
    brand_id: uuid.UUID,
    data: GuidelinesIn,
) -> GuidelinesRead:
    """Never edits in place: inserts version N+1."""
    await get_brand(session, workspace_id, brand_id)
    current = await session.scalar(
        select(func.max(BrandGuidelines.version)).where(BrandGuidelines.brand_id == brand_id)
    )
    g = BrandGuidelines(
        workspace_id=workspace_id,
        brand_id=brand_id,
        version=(current or 0) + 1,
        created_by=actor_id,
        **data.model_dump(),
    )
    session.add(g)
    audit(
        session,
        actor_id=actor_id,
        workspace_id=workspace_id,
        action="update",
        entity="brand_guidelines",
        entity_id=brand_id,
        diff={"version": g.version},
    )
    await session.commit()
    await session.refresh(g)
    return GuidelinesRead.model_validate(g)
