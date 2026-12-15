import uuid
from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import SessionDep, WorkspaceCtx, require_role
from app.modules.onboarding import proposals, service
from app.modules.onboarding.models import BrandProposal
from app.modules.onboarding.schemas import (
    AnswersIn,
    ConfirmIn,
    FeedbackIn,
    OnboardingAnswers,
    OnboardingRead,
    ProposalList,
    ProposalRead,
)
from app.modules.workspaces.models import OWNER_ONLY

Owner = Annotated[
    WorkspaceCtx, Depends(require_role(OWNER_ONLY, "Only the owner sets up the brand"))
]

router = APIRouter(prefix="/onboarding", tags=["onboarding"])


@router.get("", response_model=OnboardingRead)
async def get_onboarding(session: SessionDep, ctx: Owner) -> OnboardingRead:
    """Where onboarding is and what it waits on: questions, the draft or sample posts."""
    return await service.read(session, ctx.workspace_id)


@router.post("/start", response_model=OnboardingRead, status_code=202)
async def start(data: OnboardingAnswers, session: SessionDep, ctx: Owner) -> OnboardingRead:
    """Start the onboarding agent. Follow it on /workflows/runs/{run_id}/events."""
    await service.start(session, ctx.workspace_id, ctx.user.id, data)
    return await service.read(session, ctx.workspace_id)


@router.post("/answers", response_model=OnboardingRead, status_code=202)
async def answers(data: AnswersIn, session: SessionDep, ctx: Owner) -> OnboardingRead:
    """Reply to the follow-up questions (and mark which photos are products)."""
    await service.answer(session, ctx.workspace_id, data)
    return await service.read(session, ctx.workspace_id)


@router.post("/confirm", response_model=OnboardingRead, status_code=202)
async def confirm(data: ConfirmIn, session: SessionDep, ctx: Owner) -> OnboardingRead:
    """Save the (edited) draft to the brand. Nothing is saved before this."""
    await service.confirm(session, ctx.workspace_id, data)
    return await service.read(session, ctx.workspace_id)


@router.post("/samples/feedback", response_model=OnboardingRead, status_code=202)
async def sample_feedback(data: FeedbackIn, session: SessionDep, ctx: Owner) -> OnboardingRead:
    """ "Sounds like me", or "Not quite" with what's off (the posts are rewritten once)."""
    await service.feedback(session, ctx.workspace_id, data)
    return await service.read(session, ctx.workspace_id)


@router.post("/skip", response_model=OnboardingRead)
async def skip(session: SessionDep, ctx: Owner) -> OnboardingRead:
    """Set the brand up by hand instead."""
    await service.skip(session, ctx.workspace_id, ctx.user.id)
    return await service.read(session, ctx.workspace_id)


# ---------------- brand change proposals ----------------
proposals_router = APIRouter(prefix="/brands/{brand_id}/proposals", tags=["brands"])


def _read(p: BrandProposal) -> ProposalRead:
    return ProposalRead(
        id=p.id,
        source=p.source,
        source_ref=p.source_ref,
        field=p.field,
        field_label=proposals.FIELD_LABEL.get(p.field, p.field),
        current_value=p.current_value,
        proposed_value=p.proposed_value,
        evidence=p.evidence,
        status=p.status,
        created_at=p.created_at,
    )


@proposals_router.get("", response_model=ProposalList)
async def list_proposals(brand_id: uuid.UUID, session: SessionDep, ctx: Owner) -> ProposalList:
    """Changes the agent suggests from new documents, photos or edits (pending only)."""
    rows = await proposals.list_pending(session, ctx.workspace_id, brand_id)
    return ProposalList(items=[_read(p) for p in rows])


@proposals_router.post("/{proposal_id}/accept", response_model=ProposalRead)
async def accept(
    brand_id: uuid.UUID, proposal_id: uuid.UUID, session: SessionDep, ctx: Owner
) -> ProposalRead:
    return _read(
        await proposals.accept(session, ctx.workspace_id, ctx.user.id, brand_id, proposal_id)
    )


@proposals_router.post("/{proposal_id}/dismiss", response_model=ProposalRead)
async def dismiss(
    brand_id: uuid.UUID, proposal_id: uuid.UUID, session: SessionDep, ctx: Owner
) -> ProposalRead:
    return _read(
        await proposals.dismiss(session, ctx.workspace_id, ctx.user.id, brand_id, proposal_id)
    )
