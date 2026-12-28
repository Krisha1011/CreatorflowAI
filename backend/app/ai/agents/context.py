"""Per-run context shared by the nodes of one graph execution.

Nodes only receive the (serialisable, secret-free) workflow state. Everything else
they need at runtime - which run they belong to, the LLM budget, the event bus -
lives here in a ContextVar the runner sets before invoking the graph. asyncio tasks
copy context, so parallel drafting inside a node sees the same object.
"""

import uuid
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any

from app.ai.llm.provider import LLMError, LLMResult, get_llm
from app.core.config import get_settings
from app.core.db import get_sessionmaker
from app.core.events import event, get_bus
from app.modules.content.models import LLMCall

MAX_LLM_CALLS = 25  # per run, across every node (revisions and retries included)
MAX_TOKENS_PER_RUN = 200_000


class RunFailed(RuntimeError):
    """A user-facing reason the run stopped (shown on the step and in the Studio)."""


@dataclass
class RunContext:
    run_id: uuid.UUID
    workspace_id: uuid.UUID
    llm_calls: int = 0
    tokens: int = 0
    cost_usd: float = 0.0
    # per-step counters, reset by the step recorder
    step_tokens_in: int = 0
    step_tokens_out: int = 0
    extra: dict[str, Any] = field(default_factory=dict)

    async def emit(self, node: str, status: str, message: str, **extra: Any) -> None:
        run = str(self.run_id)
        await get_bus().publish(run, event(run, node, status, message, **extra))


_current: ContextVar[RunContext | None] = ContextVar("workflow_run", default=None)


def current() -> RunContext:
    ctx = _current.get()
    if ctx is None:
        raise RuntimeError("No workflow run is active")
    return ctx


def activate(ctx: RunContext) -> Any:
    return _current.set(ctx)


def deactivate(token: Any) -> None:
    _current.reset(token)


async def call_llm(
    *,
    node: str,
    purpose: str,
    prompt_version: str,
    system: str,
    user: str,
    schema: dict[str, Any] | None,
    temperature: float = 0.7,
    max_tokens: int = 2048,
    images: list[tuple[bytes, str]] | None = None,
    image_labels: list[str] | None = None,
    web_search: bool = False,
) -> LLMResult:
    """The only way nodes reach the model: budget check, call, llm_calls row, counters.
    `images` are shown to the text model as data (e.g. a brand's recent post photos), each
    after its name in `image_labels` when the answer has to say which one it means.
    `web_search` lets the model search Google first (competitor discovery)."""
    ctx = current()
    if ctx.llm_calls >= MAX_LLM_CALLS:
        raise RunFailed(f"This run hit its limit of {MAX_LLM_CALLS} model calls.")
    if ctx.tokens >= MAX_TOKENS_PER_RUN:
        raise RunFailed("This run used its token budget.")
    ctx.llm_calls += 1
    llm = get_llm()
    s = get_settings()
    try:
        # Only pass images when there are some, so text-only adapters keep working.
        extra: dict[str, Any] = {"images": images} if images else {}
        if images and image_labels:
            extra["image_labels"] = image_labels
        if web_search:
            extra["web_search"] = True
        res = await llm.generate_json(
            system=system,
            user=user,
            schema=schema,
            temperature=temperature,
            max_tokens=max_tokens,
            **extra,
        )
    except LLMError as exc:
        async with get_sessionmaker()() as session:
            session.add(
                LLMCall(
                    workspace_id=ctx.workspace_id,
                    run_id=ctx.run_id,
                    node=node,
                    purpose=purpose,
                    model=getattr(llm, "model_name", "unknown"),
                    prompt_version=prompt_version,
                    status="error",
                    error=str(exc)[:500],
                )
            )
            await session.commit()
        raise
    cost = round(
        res.tokens_in * s.llm_price_in_per_m / 1e6 + res.tokens_out * s.llm_price_out_per_m / 1e6,
        6,
    )
    ctx.tokens += res.tokens_in + res.tokens_out
    ctx.cost_usd += cost
    ctx.step_tokens_in += res.tokens_in
    ctx.step_tokens_out += res.tokens_out
    async with get_sessionmaker()() as session:
        session.add(
            LLMCall(
                workspace_id=ctx.workspace_id,
                run_id=ctx.run_id,
                node=node,
                purpose=purpose,
                model=res.model,
                prompt_version=prompt_version,
                tokens_in=res.tokens_in,
                tokens_out=res.tokens_out,
                cost_usd=cost,
                latency_ms=res.latency_ms,
            )
        )
        await session.commit()
    return res
