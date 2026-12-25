"""Publisher interface. SimulatedPublisher is the default (ADR 0003): no real posts.

Real Instagram posting goes through `modules/integrations/instagram.py`, which keeps its
OAuth tokens server-side, encrypted; nothing here ever reaches the frontend or the LLM.
"""

import hashlib
from dataclasses import dataclass
from typing import Protocol

from app.modules.content.models import ContentAsset


@dataclass(frozen=True)
class PublishResult:
    external_id: str
    url: str


class PublishError(RuntimeError):
    """The platform refused the post; the message is shown to the user."""


class Publisher(Protocol):
    name: str

    async def publish(self, item: ContentAsset, *, idempotency_key: str) -> PublishResult: ...


class SimulatedPublisher:
    """Pretends to post: a stable fake id per idempotency key, so a retry gets the same id."""

    name = "simulated"

    async def publish(self, item: ContentAsset, *, idempotency_key: str) -> PublishResult:
        ext = "sim_" + hashlib.sha256(idempotency_key.encode()).hexdigest()[:16]
        return PublishResult(
            external_id=ext, url=f"https://simulated.creatorflow.local/{item.platform}/{ext}"
        )


class HandoffPublisher:
    """Posts nothing itself: at a post's time the team is reminded to share it from a
    phone (Post to Instagram), then marks it posted (content.service.mark_posted)."""

    name = "handoff"
    handoff = True

    async def publish(self, item: ContentAsset, *, idempotency_key: str) -> PublishResult:
        raise PublishError("In hand-off mode posts are shared from a phone")


_publisher: Publisher | None = None


def get_publisher() -> Publisher:
    global _publisher
    if _publisher is None:
        from app.core.config import get_settings

        handoff = get_settings().publish_mode == "handoff"
        _publisher = HandoffPublisher() if handoff else SimulatedPublisher()
    return _publisher


def set_publisher(p: Publisher | None) -> None:
    """Test seam."""
    global _publisher
    _publisher = p
