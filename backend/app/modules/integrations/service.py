import base64
import hashlib
import hmac
import json
import time
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import audit
from app.core.config import get_settings
from app.modules.content.models import ContentAsset
from app.modules.integrations import crypto, instagram
from app.modules.integrations.models import SocialAccount
from app.modules.publishing.publisher import PublishError, PublishResult

STATE_TTL_S = 15 * 60


# ---------------- login state (signed, so the callback needs no login header) ----------
def _sig(payload: bytes) -> str:
    key = get_settings().jwt_secret.encode()
    return hmac.new(key, b"ig-state|" + payload, hashlib.sha256).hexdigest()[:32]


# The app pages the callback may return to (a fixed list, never a free path).
RETURN_PAGES = ("settings", "onboarding")


def make_state(
    workspace_id: uuid.UUID, user_id: uuid.UUID, back_to: str, page: str = "settings"
) -> str:
    payload = json.dumps(
        {
            "w": str(workspace_id),
            "u": str(user_id),
            "b": back_to,
            "p": page if page in RETURN_PAGES else "settings",
            "e": int(time.time()) + STATE_TTL_S,
        },
        separators=(",", ":"),
    ).encode()
    return base64.urlsafe_b64encode(payload).decode().rstrip("=") + "." + _sig(payload)


def read_state(state: str) -> tuple[uuid.UUID, uuid.UUID, str, str] | None:
    """(workspace, user, origin, page) from a signed state, or None if forged or old."""
    try:
        body, sig = state.rsplit(".", 1)
        payload = base64.urlsafe_b64decode(body + "=" * (-len(body) % 4))
        if not hmac.compare_digest(_sig(payload), sig):
            return None
        d = json.loads(payload)
        if d["e"] < time.time():
            return None
        page = d.get("p") if d.get("p") in RETURN_PAGES else "settings"
        return uuid.UUID(d["w"]), uuid.UUID(d["u"]), str(d["b"]), page
    except (ValueError, KeyError, TypeError):
        return None


def allowed_origins() -> list[str]:
    """Where the callback may send people back to (the app's own addresses)."""
    s = get_settings()
    out = [s.app_base_url.rstrip("/")]
    if instagram.public_base():
        out.append(instagram.public_base())
    return out


# ---------------- accounts ----------------
async def get_account(
    session: AsyncSession, workspace_id: uuid.UUID, platform: str = "instagram"
) -> SocialAccount | None:
    account: SocialAccount | None = await session.scalar(
        select(SocialAccount).where(
            SocialAccount.workspace_id == workspace_id, SocialAccount.platform == platform
        )
    )
    return account


async def list_accounts(session: AsyncSession, workspace_id: uuid.UUID) -> list[SocialAccount]:
    return list(
        await session.scalars(
            select(SocialAccount)
            .where(SocialAccount.workspace_id == workspace_id)
            .order_by(SocialAccount.platform)
        )
    )


async def connect_instagram(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, code: str
) -> SocialAccount:
    token, expires_in = await instagram.exchange_code(code)
    acc = await instagram.first_account(token)
    row = await get_account(session, workspace_id) or SocialAccount(
        workspace_id=workspace_id, platform="instagram"
    )
    row.external_id = acc.id
    row.username = acc.username or acc.id
    row.name = acc.name
    row.picture_url = acc.picture_url
    row.media_count = acc.media_count
    row.token_enc = crypto.encrypt(token)
    row.token_expires_at = datetime.now(UTC) + timedelta(seconds=expires_in) if expires_in else None
    row.connected_by = user_id
    session.add(row)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="connect",
        entity="social_account",
        entity_id=None,
        diff={"platform": "instagram", "username": row.username},
    )
    await session.commit()
    await session.refresh(row)
    return row


async def disconnect(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, platform: str
) -> None:
    await session.execute(
        delete(SocialAccount).where(
            SocialAccount.workspace_id == workspace_id, SocialAccount.platform == platform
        )
    )
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="disconnect",
        entity="social_account",
        entity_id=None,
        diff={"platform": platform},
    )
    await session.commit()


# ---------------- posting ----------------
async def auto_publisher(session: AsyncSession, item: ContentAsset) -> SocialAccount | None:
    """The connected account that posts this item by itself, if there is one."""
    if item.platform != "instagram" or not instagram.configured():
        return None
    return await get_account(session, item.workspace_id, "instagram")


async def publish_with(account: SocialAccount, item: ContentAsset) -> PublishResult:
    token = crypto.decrypt(account.token_enc)
    if not token:
        raise PublishError("Instagram needs reconnecting. Reconnect it in Settings.")
    return await instagram.publish(account.external_id, token, item)
