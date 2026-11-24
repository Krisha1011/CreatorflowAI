"""Seed demo data matching the prototype. Idempotent: safe to run repeatedly.

    uv run python -m app.scripts.seed

Demo login (dev only): demo@creatorflow.ai / creatorflow-demo
"""

import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as _models  # noqa: F401
from app.core.db import get_sessionmaker
from app.core.security import hash_password
from app.modules.auth.models import User
from app.modules.brands.models import Brand, BrandGuidelines
from app.modules.workspaces.models import Role, Workspace, WorkspaceMember

DEMO_EMAIL = "demo@creatorflow.ai"
DEMO_PASSWORD = "creatorflow-demo"  # noqa: S105 - documented demo credential, dev only


async def _user(session: AsyncSession, email: str, name: str, password: str) -> User:
    user = await session.scalar(select(User).where(User.email == email))
    if not user:
        user = User(email=email, name=name, password_hash=hash_password(password))
        session.add(user)
        await session.flush()
    return user


async def _workspace(session: AsyncSession, slug: str, name: str) -> Workspace:
    ws = await session.scalar(select(Workspace).where(Workspace.slug == slug))
    if not ws:
        ws = Workspace(name=name, slug=slug, timezone="Asia/Kolkata", settings_json={})
        session.add(ws)
        await session.flush()
    return ws


async def _member(session: AsyncSession, ws: Workspace, user: User, role: Role) -> None:
    exists = await session.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == ws.id, WorkspaceMember.user_id == user.id
        )
    )
    if not exists:
        session.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role=role))


async def _brand(
    session: AsyncSession, ws: Workspace, name: str, guidelines: dict[str, object], **fields: object
) -> Brand:
    brand = await session.scalar(
        select(Brand).where(Brand.workspace_id == ws.id, Brand.name == name)
    )
    if not brand:
        brand = Brand(workspace_id=ws.id, name=name, **fields)
        session.add(brand)
        await session.flush()
        session.add(BrandGuidelines(workspace_id=ws.id, brand_id=brand.id, version=1, **guidelines))
    return brand


async def seed() -> None:
    async with get_sessionmaker()() as session:
        demo = await _user(session, DEMO_EMAIL, "Krisha Patel", DEMO_PASSWORD)
        ana = await _user(session, "ana@violetatelier.studio", "Ana Reviewer", DEMO_PASSWORD)
        raj = await _user(session, "raj@violetatelier.studio", "Raj Editor", DEMO_PASSWORD)

        violet = await _workspace(session, "violet-atelier", "Violet Atelier")
        north = await _workspace(session, "northwind", "Northwind Agency")
        await _member(session, violet, demo, Role.owner)
        await _member(session, violet, ana, Role.reviewer)
        await _member(session, violet, raj, Role.editor)
        await _member(session, north, demo, Role.editor)

        await _brand(
            session,
            violet,
            "Violet Atelier",
            {
                "voice": {
                    "tone": "Friendly, confident and creative",
                    "traits": ["helpful", "optimistic", "specific"],
                },
                "audience": {
                    "segments": ["Small business owners"],
                    "pain_points": ["Inconsistent visuals", "No time to plan content"],
                },
                "words_to_use": ["thoughtful design", "creative process", "practical ideas"],
                "words_to_avoid": ["guaranteed results", "best in the world"],
                "claims_to_avoid": ["misleading claims", "100% success"],
                "platforms": ["instagram", "linkedin"],
                "cta_style": 'Soft, invitational ("Save this", "Tell us")',
                "emoji_policy": "light",
                "hashtag_policy": "3-5 relevant hashtags, no banned or generic spam tags",
                "notes": (
                    "Use clear language. Be helpful, optimistic and specific. Prefer practical "
                    "examples. Avoid exaggerated promises. Keep captions conversational and "
                    "include a relevant call to action."
                ),
            },
            description=(
                "A modern creative studio sharing design inspiration, branding advice, and "
                "behind-the-scenes stories."
            ),
            industry="Creative studio",
            website="https://violetatelier.studio",
            primary_platform="instagram",
        )
        await _brand(
            session,
            north,
            "Lumen Skincare",
            {
                "voice": {"tone": "Calm, warm and honest", "traits": ["gentle", "transparent"]},
                "audience": {
                    "segments": ["Conscious shoppers 25-40"],
                    "pain_points": ["Sensitive skin"],
                },
                "words_to_use": ["small-batch", "plant-based"],
                "words_to_avoid": ["miracle", "cure"],
                "claims_to_avoid": ["clinically proven (unless cited)", "cures acne"],
                "platforms": ["instagram"],
                "cta_style": "Gentle",
                "emoji_policy": "none",
                "hashtag_policy": "Max 5",
                "notes": "Never make medical claims.",
            },
            description="Handmade, small-batch skincare with plant-based ingredients.",
            industry="Beauty",
            primary_platform="instagram",
        )
        await session.commit()
    print(f"Seeded. Demo login: {DEMO_EMAIL} / {DEMO_PASSWORD}")


if __name__ == "__main__":
    asyncio.run(seed())
