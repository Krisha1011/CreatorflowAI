# CreatorFlow AI

An AI content command center for creators and brands. A multi-agent LangGraph workflow turns a brief into on-brand drafts, using the brand's own documents (RAG). A human approves every draft before it can be scheduled.

> Status: **Phase 6 done — campaigns, review, calendar, simulated publishing.** Every screen uses the real backend and your own data; there are no demo accounts (sign up to start). Overview and AI Analytics show real counts from your workspace; reach and engagement wait for real social accounts (publishing is simulated). The MSW mock API is only used by the frontend tests, or on request with `VITE_USE_MOCKS=true`.

## Stack
React + Vite + TypeScript + Tailwind · FastAPI + SQLAlchemy 2 (async) + Alembic · PostgreSQL 16 + pgvector · Redis + ARQ worker · S3-compatible storage (SeaweedFS locally) · LangGraph + Claude (behind an `LLMProvider` adapter).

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
- S3 storage (SeaweedFS): http://localhost:9000

### Notes for Windows
- The frontend container polls for file changes, so edits under `frontend/src` show up live.
- File-change events don't reach the backend containers through Windows bind mounts, so after
  editing backend code run `docker compose -f infra/docker-compose.yml --env-file .env restart backend worker`.
- Docker Postgres is published on host port **55432** (5432/5433 are often taken by a local Postgres).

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

## Brand knowledge (RAG)
Upload PDF/DOCX/TXT/MD in Brand Studio → Knowledge. The worker extracts text, scans for prompt-injection phrases, chunks by heading (FAQ `Q:` lines count as headings), embeds with Gemini (`GEMINI_API_KEY` in `.env`) and indexes in pgvector. Search is always filtered by workspace and brand inside the SQL query.

Retrieval eval (20 questions over `docs/demo`): `cd backend && uv run python -m app.ai.evals.retrieval_eval` → `docs/eval/retrieval.md`.

## Decisions
See [docs/adr](docs/adr): MVP scope, tenancy, simulated publishing, LLM provider + pgvector.
