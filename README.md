# CreatorFlow AI

An AI Instagram assistant for small brands and creators. It learns the brand, writes posts and images in the brand's voice, edits reels, studies competitors for post ideas, plans a calendar and publishes to Instagram. The AI runs on Google Gemini, and a person approves every post before it can be scheduled.

What it does:
- **Brand onboarding:** an AI interview (plus the brand's website, Instagram and photos) builds the brand profile. Uploaded documents become a searchable knowledge base (RAG), so posts only state facts the brand gave.
- **Posts and campaigns:** a LangGraph workflow turns a brief into drafts with captions, hashtags and AI images, checked against the brand's rules. Drafts go through review, approval and the calendar.
- **Reel editor:** cut, trim and reorder the owner's own clips, then add text, subtitles, music, voiceover, transitions and colour looks. The AI suggests the edit, and ffmpeg renders the final 1080×1920 video.
- **AI reel maker:** turns a topic and product photos into a short reel with a script, voice and pictures. It is switched on with `AI_REEL_ENABLED`.
- **Competitors:** finds similar Instagram accounts, analyses their best posts and suggests original post ideas for the brand.
- **Instagram publishing:** posts and reels go out through Meta's official API to a connected Instagram business account. Without one, the team is reminded to post from a phone.
- **Your data:** delete a post from its row or calendar card, or the whole account in Settings. `/privacy`, `/terms` and `/data-deletion` are public pages.

> Status: every screen uses the real backend and your own data; there are no demo accounts (sign up to start). Overview and AI Analytics show real counts and AI costs from your workspace; reach and likes are not read from Instagram yet. The MSW mock API is only used by the frontend tests, or on request with `VITE_USE_MOCKS=true`.

## Stack
React + Vite + TypeScript + Tailwind · FastAPI + SQLAlchemy 2 (async) + Alembic · PostgreSQL 16 + pgvector · Redis + ARQ worker · S3-compatible storage (SeaweedFS locally) · LangGraph + Gemini (behind an `LLMProvider` adapter).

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
See [docs/adr](docs/adr): MVP scope, tenancy, publishing, LLM provider + pgvector, onboarding agent, competitor discovery, competitor insights.
