"""Import every model so Base.metadata is complete (Alembic autogenerate, tests)."""

from app.core.audit import AuditLog
from app.modules.auth.models import RefreshToken, User
from app.modules.brands.models import Brand, BrandGuidelines
from app.modules.campaigns.models import Campaign
from app.modules.competitors.models import (
    Competitor,
    CompetitorPost,
    CompetitorReport,
    ContentIdea,
)
from app.modules.content.models import (
    ContentAsset,
    ContentStatusHistory,
    ContentVersion,
    LLMCall,
)
from app.modules.integrations.models import SocialAccount
from app.modules.jobs.models import Job
from app.modules.knowledge.models import KnowledgeChunk, KnowledgeDocument
from app.modules.notifications.models import Notification, PushSubscription
from app.modules.onboarding.models import BrandProposal, OnboardingSession
from app.modules.reels.models import VideoProject
from app.modules.workflows.models import WorkflowRun, WorkflowStep
from app.modules.workspaces.models import Role, Workspace, WorkspaceInvitation, WorkspaceMember

__all__ = [
    "AuditLog",
    "Brand",
    "BrandGuidelines",
    "BrandProposal",
    "Campaign",
    "Competitor",
    "CompetitorPost",
    "CompetitorReport",
    "ContentAsset",
    "ContentIdea",
    "ContentStatusHistory",
    "ContentVersion",
    "Job",
    "KnowledgeChunk",
    "KnowledgeDocument",
    "LLMCall",
    "Notification",
    "OnboardingSession",
    "PushSubscription",
    "RefreshToken",
    "Role",
    "SocialAccount",
    "User",
    "VideoProject",
    "WorkflowRun",
    "WorkflowStep",
    "Workspace",
    "WorkspaceInvitation",
    "WorkspaceMember",
]
