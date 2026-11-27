"""Import every model so Base.metadata is complete (Alembic autogenerate, tests)."""

from app.core.audit import AuditLog
from app.modules.auth.models import RefreshToken, User
from app.modules.brands.models import Brand, BrandGuidelines
from app.modules.content.models import ContentAsset, ContentVersion, LLMCall
from app.modules.jobs.models import Job
from app.modules.knowledge.models import KnowledgeChunk, KnowledgeDocument
from app.modules.workspaces.models import Role, Workspace, WorkspaceMember

__all__ = [
    "AuditLog",
    "Brand",
    "BrandGuidelines",
    "ContentAsset",
    "ContentVersion",
    "Job",
    "KnowledgeChunk",
    "KnowledgeDocument",
    "LLMCall",
    "RefreshToken",
    "Role",
    "User",
    "Workspace",
    "WorkspaceMember",
]
