from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import models as _models  # noqa: F401 - register every model
from app.api.health import router as health_router
from app.core.config import get_settings
from app.core.errors import register_error_handlers
from app.core.logging import configure_logging
from app.core.middleware import RequestIdMiddleware
from app.modules.auth.router import router as auth_router
from app.modules.brands.router import router as brands_router
from app.modules.campaigns.router import router as campaigns_router
from app.modules.competitors.router import router as competitors_router
from app.modules.content.calendar import router as calendar_router
from app.modules.content.router import router as content_router
from app.modules.insights.router import router as insights_router
from app.modules.integrations.router import router as integrations_router
from app.modules.jobs.router import router as jobs_router
from app.modules.knowledge.router import router as knowledge_router
from app.modules.media.router import router as media_router
from app.modules.notifications.router import router as notifications_router
from app.modules.onboarding.router import proposals_router
from app.modules.onboarding.router import router as onboarding_router
from app.modules.reels.ai_router import router as ai_reels_router
from app.modules.reels.router import router as reels_router
from app.modules.workflows.router import router as workflows_router
from app.modules.workspaces.router import router as workspaces_router

API_PREFIX = "/api/v1"


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)

    app = FastAPI(title=settings.app_name, version=settings.version)
    app.add_middleware(RequestIdMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID"],
    )
    register_error_handlers(app)
    for r in (
        health_router,
        auth_router,
        workspaces_router,
        brands_router,
        knowledge_router,
        content_router,
        jobs_router,
        workflows_router,
        campaigns_router,
        calendar_router,
        notifications_router,
        insights_router,
        media_router,
        integrations_router,
        onboarding_router,
        proposals_router,
        competitors_router,
        reels_router,
        ai_reels_router,
    ):
        app.include_router(r, prefix=API_PREFIX)
    return app


app = create_app()
