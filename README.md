# CreatorFlow AI

An AI content command center for creators and brands. A multi-agent LangGraph workflow turns a brief into on-brand drafts, using the brand's own documents (RAG). A human approves every draft before it can be scheduled.

> Status: **Phase 1 — UI shell on mock data.** Every screen runs against an in-browser mock API (MSW, `frontend/src/mocks`) until the backend endpoints land in Phase 2+. Demo login: "Try the demo workspace" on /login. Set `VITE_USE_MOCKS=false` to hit the real API.

## Stack
React + Vite + TypeScript + Tailwind · FastAPI + SQLAlchemy 2 (async) + Alembic · PostgreSQL 16 + pgvector · Redis + ARQ worker · MinIO · LangGraph + Claude (behind an `LLMProvider` adapter).

## Layout
```
backend/    FastAPI modular monolith (app/core, app/modules/*, app/ai/*, app/workers)
frontend/   React app (src/app, components, features, lib)
infra/      docker-compose.yml
docs/adr/   architecture decision records
```

## Quickstart (Docker)
Requires Docker Desktop.
```
cp .env.example .env
docker compose -f infra/docker-compose.yml --env-file .env up --build
```
- Frontend: http://localhost:5173 (shows the live API status)
- API: http://localhost:8000/api/v1/health · readiness: `/api/v1/health/ready` · docs: http://localhost:8000/docs
- MinIO console: http://localhost:9001

## Local dev without Docker
```
cd backend  && uv sync && uv run uvicorn app.main:app --reload
cd frontend && npm install && npm run dev
```

## Checks
```
cd backend  && uv run ruff check . && uv run mypy app && uv run pytest
cd frontend && npm run lint && npm run typecheck && npm test
```

## Decisions
See [docs/adr](docs/adr): MVP scope, tenancy, simulated publishing, LLM provider + pgvector.
