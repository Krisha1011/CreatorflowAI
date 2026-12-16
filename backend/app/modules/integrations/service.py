import base64
import hashlib
import hmac
import json
import logging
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
from app.modules.notifications.service import member_ids, notify
from app.modules.publishing.publisher import PublishError, PublishResult
from app.modules.workspaces.models import OWNER_ONLY

log = logging.getLogger(__name__)

# Meta's business setup (portfolio, pages, accounts) can take a while: allow an hour.
STATE_TTL_S = 60 * 60
# A status read re-checks the login with Meta when the last check is older than this.
RECHECK_AFTER = timedelta(hours=6)
# Owners are warned this many days before a login that expires runs out.
WARN_DAYS = (7, 1)
UNREADABLE = (
    "This server can't read the saved Instagram login (its secret key changed). "
    "Reconnect Instagram."
)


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
    row.problem = None
    row.checked_at = datetime.now(UTC)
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


# ---------------- health: is the saved login still working? ----------------
async def flag(session: AsyncSession, acc: SocialAccount, reason: str) -> None:
    """Mark the account as needing a reconnect (and save); owners hear about it once."""
    await mark(session, acc, reason)
    await session.commit()


async def mark(session: AsyncSession, acc: SocialAccount, reason: str) -> None:
    """flag() without saving, for callers in the middle of their own transaction."""
    first = acc.problem is None
    acc.problem = reason[:500]
    acc.checked_at = datetime.now(UTC)
    if first:
        log.warning("instagram login stopped working", extra={"account": str(acc.id)})
        notify(
            session,
            workspace_id=acc.workspace_id,
            user_ids=await member_ids(session, acc.workspace_id, OWNER_ONLY),
            kind="instagram_reconnect",
            message=f"Instagram @{acc.username} needs reconnecting: {reason}",
            link="/settings",
        )


async def check(session: AsyncSession, acc: SocialAccount) -> SocialAccount:
    """Ask Meta about the saved login and record the answer. When Meta can't be asked
    right now, nothing changes (a passing outage never marks an account broken)."""
    token = crypto.decrypt(acc.token_enc)
    if not token:
        await flag(session, acc, UNREADABLE)
        return acc
    result = await instagram.check_token(token)
    if result.valid is None:
        return acc
    if not result.valid:
        await flag(session, acc, result.reason or "Meta no longer accepts this login.")
        return acc
    now = datetime.now(UTC)
    acc.problem = None
    acc.checked_at = now
    if result.expires_at:
        acc.token_expires_at = datetime.fromtimestamp(result.expires_at, UTC)
        days = (acc.token_expires_at - now).days
        if days in WARN_DAYS:
            notify(
                session,
                workspace_id=acc.workspace_id,
                user_ids=await member_ids(session, acc.workspace_id, OWNER_ONLY),
                kind="instagram_expiring",
                message=(
                    f"Instagram @{acc.username} stops working in {days} "
                    f"day{'' if days == 1 else 's'}. Reconnect it in Settings to keep posting."
                ),
                link="/settings",
            )
    await session.commit()
    return acc


async def check_if_stale(session: AsyncSession, acc: SocialAccount) -> SocialAccount:
    """Status reads: re-check now and then, and at once when the token can't be read."""
    if acc.problem:
        return acc
    if crypto.decrypt(acc.token_enc) is None:
        await flag(session, acc, UNREADABLE)
        return acc
    if acc.checked_at and datetime.now(UTC) - acc.checked_at < RECHECK_AFTER:
        return acc
    return await check(session, acc)


async def check_all(session: AsyncSession) -> int:
    """Nightly and at worker start: check every connected account. Returns how many
    need reconnecting."""
    broken = 0
    for acc in list(await session.scalars(select(SocialAccount))):
        try:
            await check(session, acc)
        except Exception:  # one account's trouble never stops the others
            log.exception("instagram check failed", extra={"account": str(acc.id)})
            await session.rollback()
            continue
        broken += acc.problem is not None
    return broken


async def flag_if_refused(session: AsyncSession, workspace_id: uuid.UUID, exc: Exception) -> None:
    """After a Graph call failed: if Meta refused the login itself (code 190), mark it."""
    if not (isinstance(exc, instagram.GraphError) and exc.code == 190):
        return
    acc = await get_account(session, workspace_id)
    if acc:
        await flag(session, acc, str(exc))


async def usable_token(session: AsyncSession, acc: SocialAccount) -> str | None:
    """The decrypted token, or None (and the account flagged) when it can't be read."""
    token = crypto.decrypt(acc.token_enc)
    if token is None:
        await flag(session, acc, UNREADABLE)
    return token


# ---------------- posting ----------------
async def auto_publisher(session: AsyncSession, item: ContentAsset) -> SocialAccount | None:
    """The connected account that posts this item by itself, if there is one."""
    if item.platform != "instagram" or not instagram.configured():
        return None
    return await get_account(session, item.workspace_id, "instagram")


async def publish_with(
    account: SocialAccount, item: ContentAsset, session: AsyncSession | None = None
) -> PublishResult:
    """Post with the connected account. With `session`, a login Meta refuses (or one this
    server can't read) marks the account for reconnecting, saved with the caller's work."""
    token = crypto.decrypt(account.token_enc)
    if not token:
        if session is not None:
            await mark(session, account, UNREADABLE)
        raise PublishError("Instagram needs reconnecting. Reconnect it in Settings.")
    try:
        return await instagram.publish(account.external_id, token, item)
    except PublishError as exc:
        cause = exc.__cause__
        if session is not None and isinstance(cause, instagram.GraphError) and cause.code == 190:
            await mark(session, account, str(cause))
        raise
