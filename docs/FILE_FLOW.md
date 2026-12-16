# CreatorFlow — File Flow Guide

How a request travels through the code, file by file. Read top to bottom the first time;
later, jump to the flow you are working on (section 4).

---

## 1. The big picture

```
 Browser (React, :5173)
   │  fetch + Bearer token + X-Workspace-ID
   ▼
 FastAPI API (backend, :8000)  ──writes──►  Postgres (+pgvector)   ◄── Alembic migrations
   │  enqueue job                              ▲
   ▼                                           │
 Redis (ARQ queue + event streams)             │
   │                                           │
   ▼                                           │
 ARQ Worker ── runs LangGraph agents ──────────┘
   │   ├─ LLM: Gemini (ai/llm/provider.py)
   │   ├─ Images: nano-banana (ai/images/provider.py)
   │   ├─ Files: SeaweedFS S3 (core/storage.py)
   │   └─ Instagram Graph API (modules/integrations/instagram.py)
   │
   └─ publishes progress events to Redis ──► API SSE endpoint ──► browser live timeline
```

Containers are defined in `infra/docker-compose.yml`: `postgres`, `redis`, `storage`
(SeaweedFS), `mailpit` (dev email), `backend`, `worker`, `frontend`, `web`, `ngrok`.

**Key rule:** the API never does slow AI work itself. It saves a row, enqueues a job and
returns. The worker does the AI work; the browser watches progress over SSE.

---

## 2. Backend layout (`backend/app/`)

### Entry points
| File | Role |
|---|---|
| `main.py` | `create_app()` — builds FastAPI, adds middleware (request id, CORS), error handlers, mounts every module router under `/api/v1`. |
| `workers/worker.py` | ARQ worker. Job functions: `ingest_document_job`, `run_workflow_job`, `illustrate_job`, `ping_job`; cron `publish_due_job` every minute; `startup()` resumes stuck runs. |
| `models.py` | Imports every model so SQLAlchemy/Alembic see all tables. |
| `alembic/versions/0001…0012` | DB schema history (one file per migration). |

### `core/` — shared plumbing (used by everything)
| File | Role |
|---|---|
| `config.py` | `get_settings()` — reads `.env` (DB url, Redis url, API keys, flags). |
| `db.py` | Async SQLAlchemy engine; `get_session()` (per request), `get_sessionmaker()` (worker). |
| `models.py` | Base model / mixins (ids, timestamps). |
| `security.py` | Password hashing, JWT create/`decode_access_token`. |
| `errors.py` | `AppError` + handlers → JSON `{"error": {code, message, details, trace_id}}`. |
| `middleware.py` | `RequestIdMiddleware` (X-Request-ID / trace id). |
| `events.py` | Event bus on Redis Streams: worker `publish(...)`, API reads. `event(run_id,node,status,msg)`. |
| `sse.py` | `event_stream()` — turns the Redis stream into a Server-Sent Events response. |
| `storage.py` | S3 client for SeaweedFS (uploads, images). |
| `signing.py` | Signed media URLs (`/api/v1/media/...`). |
| `audit.py`, `logging.py`, `pagination.py`, `ratelimit.py`, `email.py` | Audit trail, JSON logs, paging, rate limits, email sending. |

### `api/`
| File | Role |
|---|---|
| `deps.py` | **Every protected route goes through here.** `get_current_user` (JWT) → `get_workspace_ctx` (X-Workspace-ID header → `WorkspaceCtx{user, workspace, role}`) → `require_role(...)`. |
| `health.py` | `/health`, `/health/ready`. |

### `modules/<name>/` — one folder per feature, same pattern everywhere
```
router.py   → HTTP endpoints (thin: validate, call service, return schema)
schemas.py  → Pydantic request/response models
service.py  → business logic + DB queries
models.py   → SQLAlchemy tables
```
| Module | Endpoints (prefix `/api/v1`) | What it owns |
|---|---|---|
| `auth` | `/auth/signup`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/me` | Users, tokens. Signup also creates a workspace + brand. |
| `workspaces` | `/workspaces`, `/workspace/members`, `/workspace/invitations`, `/invitations/{token}` | Tenancy, roles, invites (`invitations.py`). |
| `brands` | `/brands`, `/brands/{id}/guidelines`, `/brands/{id}/autofill` | Brand profile, guideline versions, website autofill (`autofill.py`). |
| `knowledge` | `/brands/{id}/knowledge` (+`/search`, `/ask`) | Uploaded brand docs → RAG chunks. |
| `media` | `/brands/{id}/assets`, `/brand-assets/{id}`, `/media/...` | Logos/product photos, serving signed images. |
| `onboarding` | `/onboarding/start`, `/answers`, `/confirm`, `/samples/feedback`, `/skip`; `/brands/{id}/proposals` | Onboarding agent session; brand-change proposals (`proposals.py`, `profile.py`). |
| `workflows` | `/workflows/runs` (+`/{id}`, `/events`, `/schedule`, `/approve`, `/request-changes`) | **Agent runs** — create, stream, approve, resume. |
| `content` | `/content/generate`, `/content`, `/content/{id}` (+`/revise`, `/images/regenerate`, `/posted`, `/{action}`) | Posts (ContentAsset + versions), status transitions, AI revise. `generation.py` = prompt building. `calendar.py` = `/calendar`. |
| `campaigns` | `/campaigns` (+`/generate`, `/submit`, `/approve`, `/request-changes`) | Multi-post campaigns, reviewed as a group. |
| `jobs` | `/jobs/ping`, `/jobs/{id}`, `/jobs/{id}/events` | Generic job status (e.g. document ingestion). |
| `publishing` | (no router; called by the worker cron) | `publish_due()`, `remind_today()`, `publisher.py` (hand-off vs real). |
| `integrations` | `/integrations`, `/integrations/instagram/connect`, `/callback`, `/instagram/posts/{id}` | Instagram OAuth, encrypted tokens (`crypto.py`), posting (`instagram.py`). |
| `notifications` | `/notifications`, `/notifications/push/...` | In-app notices + Web Push (`push.py`, `webpush.py`). |
| `insights` | `/dashboard/summary`, `/analytics`, `/usage` | Counts, AI cost, image limit. |

### `ai/` — the AI layer (called by worker / services, never directly by routers)
| Folder | Files | Role |
|---|---|---|
| `llm/` | `provider.py`, `prompts/*.md` | `get_llm()` — Gemini client with retries; prompt templates. |
| `rag/` | `extract.py` → `pipeline.py` → `embeddings.py` → `retrieval.py` → `answer.py` | Extract text → split chunks → embed → vector search → grounded answer. |
| `agents/` | `graph.py`, `nodes.py`, `state.py`, `runner.py`, `tools.py`, `context.py` | Content agent graph (LangGraph). |
| | `onboarding.py`, `onboarding_tools.py` | Onboarding agent graph nodes. |
| | `brand_update.py` | One-node "brand check" graph (proposals from a new document). |
| `images/` | `creative.py`, `provider.py`, `compose.py` | Make/regenerate post images, logo overlay, slide text. |
| `guardrails/` | `content_checks.py`, `injection.py` | Validate drafts; neutralise prompt injection. |
| `evals/` | `retrieval_eval.py` | Retrieval quality eval. |

---

## 3. Frontend layout (`frontend/src/`)

| File / folder | Role |
|---|---|
| `main.tsx` | Start: optional MSW mocks → `createRouter()` → render `<Providers><RouterProvider/>`. |
| `app/providers.tsx` | React Query client + `AuthProvider` + toasts. |
| `app/auth.tsx` | Login state, tokens, refresh, active workspace; wires `configureApiSession()`. |
| `app/router.tsx` | All routes → page components; `RoleGate` hides pages by role. |
| `app/layout/` | `AppLayout` (shell), `Sidebar`, `TopBar`, `RoleGate`. |
| `lib/api.ts` | `apiFetch` / `api.get/post/...` — adds `Authorization` + `X-Workspace-ID`, retries once on 401 via refresh, `streamEvents()` for SSE. |
| `lib/queries.ts` | **All React Query hooks** (`useBrands`, `useGenerate`, `useRun`, `useCampaigns`, `useOnboarding`, …). Pages call these, never `fetch` directly. |
| `lib/useJobEvents.ts` | Subscribes to `/workflows/runs/{id}/events` for the live agent timeline. |
| `lib/types.ts`, `lib/api-schema.d.ts` | Types (schema generated from backend `openapi.json`). |
| `lib/permissions.ts` | What each role may do (mirrors backend `require_role`). |
| `features/<page>/` | One folder per screen (see table). |
| `components/ui/` | Shared UI kit (Button, Card, Dialog, Tag…). |
| `mocks/` | MSW fake API for demo/tests (`VITE_USE_MOCKS`). |
| `public/sw.js` | Service worker for phone push notifications. |

| Route | Page file | Main backend calls |
|---|---|---|
| `/login`, `/signup`, `/invite/:token` | `features/auth/*` | `/auth/*`, `/invitations/*` |
| `/` | `features/overview/OverviewPage.tsx` | `/dashboard/summary` |
| `/onboarding` | `features/onboarding/OnboardingPage.tsx` (+ `StartSteps`, `FollowUpStep`, `DraftStep`, `SamplesStep`) | `/onboarding/*` + run events |
| `/brands/:id` | `features/brand/BrandStudioPage.tsx` (+ `KnowledgePanel`, `VisualIdentityPanel`, `ProposalsPanel`…) | `/brands`, `/knowledge`, `/assets`, `/proposals` |
| `/studio` | `features/studio/StudioPage.tsx` (`BriefForm`, `AgentTimeline`) | `/content/generate` + run events |
| `/content` | `features/library/ContentLibraryPage.tsx` + `features/content/ContentDrawer.tsx` | `/content`, `/content/{id}/*` |
| `/campaigns`, `/campaigns/:id` | `features/campaigns/*` (`CampaignWizard`, `AgentRunCard`) | `/campaigns`, `/workflows/runs` |
| `/approvals…` | `features/approvals/*` | `/campaigns/{id}/approve`, `/workflows/runs/{id}/approve` |
| `/calendar` | `features/calendar/CalendarPage.tsx` | `/calendar` |
| `/analytics`, `/agents`, `/agents/runs/:id` | `features/analytics`, `features/agents` | `/analytics`, `/workflows/runs` |
| `/settings` | `features/settings/*` | members, invites, integrations, push |

---

## 4. End-to-end flows

### 4.1 Every authenticated request
```
Page component
 → hook in lib/queries.ts (useXxx)
 → lib/api.ts apiFetch()  [adds Bearer + X-Workspace-ID; on 401 → auth refresh → retry]
 → backend main.py router (prefix /api/v1)
 → modules/<x>/router.py endpoint
     ↳ api/deps.py: get_current_user → get_workspace_ctx → require_role
 → modules/<x>/service.py  (queries always filtered by ctx.workspace_id)
 → core/db.py session → Postgres
 ← schemas.py response  (errors via core/errors.py AppError)
```

### 4.2 Sign up / log in
```
SignupPage.tsx → POST /auth/signup
 → auth/router.py → auth/service.signup()
     → creates User, Workspace (workspaces/service.create_workspace), first Brand
       (brands/service.create_brand_with_defaults), issues tokens (_issue → core/security)
 ← tokens → app/auth.tsx stores them → redirect /onboarding
```

### 4.3 Onboarding agent (pauses for the user)
```
OnboardingPage → POST /onboarding/start
 → onboarding/service.start() → creates WorkflowRun(intent="onboarding") → enqueue run_workflow_job
 → worker.run_workflow_job → ai/agents/runner.run_workflow()
     → graph.get_graph("onboarding") → build_onboarding_graph (ai/agents/onboarding.py):
        collect_answers → [read_instagram] → [read_website] → [look_at_photos]
        → assess_gaps → draft_profile → check_draft → human_confirm (INTERRUPT)
        → sample_posts → sample_feedback (INTERRUPT) → [adjust_profile → sample_posts] → END
     → on interrupt: runner._onboarding_paused → onboarding/service.paused()
 UI shows the question/draft; user replies:
   POST /onboarding/answers | /confirm | /samples/feedback
   → service._resume() → enqueue run_workflow_job(resume=decision)
   → runner resumes from the LangGraph checkpoint (Postgres) with Command(resume=...)
 Tools used by nodes: ai/agents/onboarding_tools.py (instagram_feed, read_website,
   save_brand_profile, save_guidelines_version)
```

### 4.4 Upload a brand document (RAG ingestion)
```
KnowledgePanel.tsx → useUploadKnowledge → POST /brands/{id}/knowledge (multipart)
 → knowledge/router → knowledge/service.upload()  → file to SeaweedFS (core/storage)
   → KnowledgeDocument row → jobs/service.enqueue("ingest_document_job")
 → worker.ingest_document_job → knowledge/service.run_ingestion():
     rag/extract (text) → rag/pipeline.split_documents (chunks)
     → rag/embeddings.aembed_documents → KnowledgeChunk rows (pgvector)
 → then worker._propose_from_document → onboarding/proposals.start_update
     → WorkflowRun(intent="brand_update") → brand_update graph → proposals shown in ProposalsPanel
 Search/ask: POST /knowledge/search|ask → rag/retrieval.retrieve → rag/answer.answer_question
```

### 4.5 Create a single post (Studio) — the core flow
```
StudioPage / BriefForm.tsx → useGenerate → POST /content/generate
 → content/router → content/service.request_generation()
 → workflows/service.create_run()  → WorkflowRun(status="queued") → enqueue run_workflow_job
 ← returns run id → AgentTimeline uses useJobEvents → GET /workflows/runs/{id}/events (SSE)

worker.run_workflow_job → runner.run_workflow()
 → graph.build_graph (content graph), each node wrapped by graph.recorded() (logs step + emits event):
   supervisor                → nodes.plan_slots: what posts to make
   brand_intelligence        → tools.get_brand_profile + tools.retrieve_knowledge (RAG)
   content_strategy          → (campaigns only) angles per slot      [route_after_brand]
   content_creation          → nodes._write_one → content/generation.write_draft → LLM
   validation                → guardrails/content_checks; failing → back to content_creation
   save_drafts               → tools.save_draft → ContentAsset + ContentVersion rows
   creative_asset            → images/creative.illustrate → images/provider + compose
   human_approval            → (campaigns) INTERRUPT, waits for reviewer   [route_after_images]
   calendar                  → tools.propose_slots → scheduled times
 → each step: core/events bus.publish → Redis Stream → core/sse → browser timeline
 → end: run.status = completed ("Draft saved"), event carries content_id
```

### 4.6 Campaign (multi-post, reviewed together)
```
CampaignWizard.tsx → POST /campaigns (create) → POST /campaigns/{id}/generate
 → campaigns/service.start_outline / workflows.create_run(CampaignRunIn)
 → same content graph, but content_strategy runs and run pauses at human_approval
   (runner sets status="awaiting_approval", sends "Drafts ready")
 → owner checks drafts → POST /campaigns/{id}/submit (campaigns/service.submit → notify reviewers)
 → reviewer (ApprovalsPage / CampaignReviewPage)
     POST /campaigns/{id}/approve | /request-changes  → campaigns/service.decide
     → workflows/service.resume → enqueue run_workflow_job(resume={action,...})
 → approve: calendar node schedules posts ; request-changes: ends / revision run
```

### 4.7 Edit / revise / image regenerate a post
```
ContentDrawer.tsx
  edit text     → PATCH /content/{id}              → content/service.edit (new ContentVersion)
  Revise w/ AI  → POST /content/{id}/revise        → service.request_revision
                   → workflows.create_revision_run (intent="revise") → nodes._revision_intake …
  Regenerate img→ POST /content/{id}/images/regenerate → service.request_images
                   → enqueue illustrate_job → images/creative.illustrate
  restore img   → POST /content/{id}/images/{img}/restore
  status change → POST /content/{id}/{action} (submit/approve/schedule…) → service.transition
```

### 4.8 Scheduling and publishing (cron, every minute)
```
CalendarPage → PATCH /calendar/{id} (move) / POST /calendar (add)   [content/calendar.py]
worker cron publish_due_job (every minute):
  publishing/service.publish_due()
     → finds ContentAsset status="scheduled" and scheduled_at <= now
     → if Instagram connected: integrations/service.publish_with → integrations/instagram.py
       else: publishing/publisher.py (hand-off mode → "time to post" reminder)
  publishing/service.remind_today()  → morning "posting today" notice
  notifications/push.push_pending()  → Web Push to phones (public/sw.js shows it)
Manual: POST /integrations/instagram/posts/{id} (post now), POST /content/{id}/posted (posted by hand)
```

### 4.9 Instagram connect
```
ConnectedAccountsCard.tsx → POST /integrations/instagram/connect
 → integrations/service.make_state (signed state) → returns facebook.com OAuth URL
 → Meta redirects → GET /integrations/instagram/callback
 → read_state → connect_instagram → token encrypted (crypto.py) → SocialAccount row
```

### 4.10 Worker restart safety
```
worker.startup() → finds runs still queued/running
 → re-enqueues run_workflow_job (same job id, so no duplicates)
 → runner sees snapshot.next → continues from last LangGraph checkpoint (Postgres)
 → if a reviewer had already decided → replays that decision as resume
```

---

## 5. Where to start reading (suggested order)

1. `backend/app/main.py` → `api/deps.py` (how every request is scoped)
2. One simple module end-to-end: `modules/brands/router.py` → `service.py` → `models.py`
3. `modules/workflows/service.py::create_run` → `workers/worker.py` → `ai/agents/runner.py`
4. `ai/agents/graph.py::build_graph` then each function in `ai/agents/nodes.py`, in graph order
5. `ai/agents/tools.py` (how agents touch the DB) and `content/generation.py` (prompts)
6. Frontend: `main.tsx` → `app/router.tsx` → `lib/api.ts` → `lib/queries.ts` → `features/studio/StudioPage.tsx` → `lib/useJobEvents.ts`

Tests mirror the modules (`backend/tests/test_<module>.py`, `frontend/src/features/*/*.test.tsx`)
and are a good way to see each function's expected inputs and outputs.
