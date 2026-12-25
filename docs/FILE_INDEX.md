# CreatorFlow — Every File, What It Does

A one-line (or short) description for every source file in the project.
For how the files connect into flows, see [FILE_FLOW.md](FILE_FLOW.md).

Skipped: generated or cache folders (`node_modules/`, `.mypy_cache/`, `.ruff_cache/`,
`.pytest_cache/`, `.coverage`, `__pycache__/`) and empty `__init__.py` files, which only
mark a folder as a Python package.

---

## 0. Outside `creatorflow/` (`E:\creatorworkflow AI\`)

| File | What it does |
|---|---|
| `CreatorFlow AI (28 days)— Phased Build Plan.pdf` | The build plan (phases, scope). It is the spec the code follows. |
| `CreatorFlow AI — Phased Build Plan.pdf` | Earlier version of the build plan. |
| `CreatorFlow AI Backend Guide.pdf` | Backend design guide. |
| `creatorflow_ai_product.html` | Product prototype / mock-up page. |
| `creatorflow_workflow_map.html` | Visual map of the workflow. |
| `creatorflow_market_comparison.html` | Comparison with competing products. |
| `onboarding_agent_prompt.md` | Design notes and prompt for the onboarding agent. |

---

## 1. Project root (`creatorflow/`)

| File | What it does |
|---|---|
| `README.md` | How to set up and run the project. |
| `.env` | Your real local settings and secrets (DB, Redis, Gemini key, Meta keys, VAPID keys). Never commit it. |
| `.env.example` | Template of every setting `.env` needs, without secrets. |
| `.editorconfig` | Editor formatting rules (indent, line endings). |
| `.gitattributes` | Git line-ending and file-type rules. |
| `.gitignore` | Files git should ignore. |
| `.pre-commit-config.yaml` | Checks (ruff, formatting…) that run before each commit. |
| `.github/workflows/ci.yml` | GitHub Actions CI: lint, type-check and test the backend and frontend on every push. |

### `infra/`
| File | What it does |
|---|---|
| `docker-compose.yml` | Starts the whole stack. `postgres` (with pgvector), `redis`, `storage` (SeaweedFS S3), `mailpit` (catches dev emails), `backend` (API), `worker` (ARQ), `frontend` (Vite dev), `web` (production nginx build), `ngrok` (public HTTPS tunnel). |
| `seaweedfs/s3.json` | SeaweedFS S3 credentials/buckets config. |

### `docs/`
| File | What it does |
|---|---|
| `adr/0001-mvp-scope.md` | Decision record: what the MVP includes and excludes. |
| `adr/0002-tenancy.md` | Decision record: every query is scoped by workspace; another workspace's data is a 404. |
| `adr/0003-publishing.md` | Decision record: simulated / hand-off publishing first, real APIs later. |
| `adr/0004-llm-provider.md` | Decision record: LLM, embeddings and images behind one swappable interface (Gemini + fakes for tests). |
| `adr/0005-onboarding-agent.md` | Decision record: design of the onboarding agent. |
| `demo/crafty-k/*` | Sample brand "Crafty K": guidelines, FAQ, product catalog, supplier note. Used for demos and the retrieval eval. |
| `eval/retrieval.json`, `eval/retrieval.md` | Results of the RAG retrieval evaluation. |
| `FILE_FLOW.md` | How requests flow through the files. |
| `FILE_INDEX.md` | This file. |

---

## 2. Backend (`creatorflow/backend/`)

### Build and config
| File | What it does |
|---|---|
| `Dockerfile` | Builds the Python image used by both the `backend` and `worker` containers. |
| `.dockerignore` | Files left out of the Docker build. |
| `pyproject.toml` | Python dependencies plus ruff, mypy and pytest settings. |
| `alembic.ini` | Alembic (database migration tool) settings. |

### `alembic/` — database migrations
| File | What it does |
|---|---|
| `env.py` | Connects Alembic to the database and to `app.models` (async); skips LangGraph's own checkpoint tables. |
| `script.py.mako` | Template for new migration files. |
| `README` | Alembic default readme. |
| `versions/0001_init.py` | Turns on the `pgvector` extension. |
| `versions/0002_core_tables.py` | Users, refresh tokens, workspaces, members, brands, guidelines, jobs, audit log. |
| `versions/0003_knowledge_documents_and_chunks.py` | Uploaded brand documents and their vector chunks. |
| `versions/0004_content_assets_versions_llm_calls.py` | Posts (content assets), their versions, and LLM call logs (tokens, cost). |
| `versions/0005_invitations_drop_viewer.py` | Workspace invitations; removes the "viewer" role (viewers become reviewers). |
| `versions/0006_workflow_runs_and_steps.py` | Agent runs and their steps. |
| `versions/0007_campaigns_status_history_notifications_.py` | Campaigns, post status history, notifications, publishing fields. |
| `versions/0008_campaign_review.py` | A campaign is sent for review and decided as one package. |
| `versions/0009_brand_assets_and_post_images.py` | Logo and product photos, brand visual identity, post images. |
| `versions/0010_push_subscriptions.py` | Phone push subscriptions; `notifications.pushed_at`. |
| `versions/0011_social_accounts.py` | Connected Instagram accounts. |
| `versions/0012_onboarding.py` | Onboarding sessions and brand change proposals. |

### `app/` — top level
| File | What it does |
|---|---|
| `main.py` | Builds the FastAPI app: middleware, error handlers, and every router under `/api/v1`. |
| `models.py` | Imports every model so SQLAlchemy and Alembic know all tables. |
| `workers/worker.py` | ARQ background worker. Jobs: `ingest_document_job`, `run_workflow_job`, `illustrate_job`, `ping_job`; a cron `publish_due_job` every minute; `startup()` resumes interrupted runs. |
| `scripts/export_openapi.py` | Writes the API spec to `frontend/openapi.json`, from which the frontend types are generated. |
| `scripts/vapid_keys.py` | Prints a new Web Push key pair for `.env`. |

### `app/api/`
| File | What it does |
|---|---|
| `deps.py` | Request dependencies. `get_current_user` (JWT check), `get_workspace_ctx` (X-Workspace-ID → user + workspace + role) and `require_role`. |
| `health.py` | `/health` (alive) and `/health/ready` (database and Redis reachable). |

### `app/core/` — shared plumbing
| File | What it does |
|---|---|
| `config.py` | `Settings`: every environment variable, read once (`get_settings`). |
| `db.py` | SQLAlchemy `Base`, async engine, `get_session` (API) and `get_sessionmaker` (worker). |
| `models.py` | Column mixins used by every table: UUID id, timestamps, soft delete, `workspace_id`. |
| `security.py` | Argon2 password hashing, JWT access tokens, opaque refresh tokens. |
| `errors.py` | `AppError` and handlers that make every error `{"error": {code, message, details, trace_id}}`. |
| `middleware.py` | `RequestIdMiddleware`: request id per request, timing log, `X-Request-ID` header. |
| `logging.py` | JSON log format; hides secrets (login codes, tokens) in logged URLs. |
| `audit.py` | `audit()`: records who did what to which entity. |
| `pagination.py` | Cursor pagination (`?limit&cursor`, newest first). |
| `ratelimit.py` | Rate limiting for auth routes (Redis in production, memory in tests). |
| `signing.py` | Short-lived signed image links, so `<img>` works without the login token. |
| `storage.py` | Private file storage over S3 (SeaweedFS locally); a memory store for tests. |
| `email.py` | Sends email over SMTP (or Mailpit in dev); memory mailer in tests. |
| `events.py` | Progress event bus. The worker writes events to a Redis Stream per run; memory bus in tests. |
| `sse.py` | Turns that stream into Server-Sent Events: replays past events, then follows new ones. |

### `app/modules/` — features (router → schemas → service → models)

**auth**
| File | What it does |
|---|---|
| `models.py` | `User`, `RefreshToken` tables. |
| `schemas.py` | Signup/login/refresh/profile request and response shapes. |
| `service.py` | `signup` (creates user, workspace and brand, or joins via invite), `login`, `refresh` (rotates tokens, detects reuse), `logout`, `update_profile`. |
| `router.py` | `/auth/signup`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `GET/PATCH /me`. |

**workspaces**
| File | What it does |
|---|---|
| `models.py` | `Role` enum (owner/editor/reviewer), `Workspace`, `WorkspaceMember`, `WorkspaceInvitation`. |
| `schemas.py` | Member, invitation and workspace shapes. |
| `service.py` | Create a workspace, list a user's workspaces, list members. |
| `invitations.py` | Invite by email (only a token hash is stored), resend, revoke, preview, accept, change role, remove member (never the last owner). |
| `router.py` | `/workspaces`, `/workspace/members`, `/workspace/invitations`, `/invitations/{token}`. |

**brands**
| File | What it does |
|---|---|
| `models.py` | `Brand`, `BrandAsset` (logo and product photos), `BrandGuidelines` (versioned voice/rules). |
| `schemas.py` | Brand, visual identity, voice, audience, guidelines, autofill shapes. |
| `service.py` | CRUD for brands (always workspace-scoped), `create_brand_with_defaults`, `latest_guidelines`, `save_guidelines` (new version). |
| `autofill.py` | Reads a website, Instagram or a sentence, and has the AI draft a brand profile and pick logo/palette. Blocks private addresses. Saves nothing. |
| `router.py` | `/brands`, `/brands/{id}`, `/guidelines`, `/autofill`, `/autofill/logo`. |

**knowledge** (brand documents for RAG)
| File | What it does |
|---|---|
| `models.py` | `KnowledgeDocument` (file, status) and `KnowledgeChunk` (text plus vector). |
| `schemas.py` | Document list, search and ask shapes. |
| `service.py` | `upload` (store file, queue ingestion), `run_ingestion` (extract → injection scan → chunk → embed → save), `search`, `ask`, `delete_document`. |
| `router.py` | `/brands/{id}/knowledge` (list/upload), `/search`, `/ask`, `DELETE /knowledge/{doc_id}`. |

**media**
| File | What it does |
|---|---|
| `schemas.py` | Brand asset and post image shapes. |
| `service.py` | Upload (cleaned, resized), rename and delete the logo and product photos. |
| `router.py` | `/brands/{id}/assets`, `/brand-assets/{id}`; serves image files through signed `/media/...` links. |

**content** (posts)
| File | What it does |
|---|---|
| `models.py` | `ContentAsset` (post), `ContentVersion` (each edit), `ContentStatusHistory`, `LLMCall` (cost log). |
| `schemas.py` | Draft payload, slides, validation report, sources, generate/patch/revise/review shapes. |
| `service.py` | Post status machine: draft → in_review → approved → scheduled → published, plus changes requested. Also `edit` (new version), `request_revision` (AI rewrite), `request_images`, `restore_image`, `mark_posted`. |
| `generation.py` | Builds the system prompt and brief from brand + guidelines + retrieved passages; `write_draft` calls the LLM for a structured draft; prompts for feedback and fixing validation errors. |
| `calendar.py` | `/calendar`: list by date range, add a planned item, drag to reschedule (times stored in UTC). |
| `router.py` | `/content/generate`, `/content`, `/content/{id}`, `/revise`, `/images/regenerate`, `/images/{id}/restore`, `/posted`, `/{action}` (submit/approve/schedule…). |

**workflows** (agent runs)
| File | What it does |
|---|---|
| `models.py` | `WorkflowRun` (one agent run: intent, status, cost, approval) and `WorkflowStep` (one node's record). |
| `schemas.py` | Single-post and campaign run input, run detail, strategy, slot proposal, review shapes. |
| `service.py` | `create_run` (save and queue), `create_revision_run`, `list_runs`, `detail`, `cost_split`, `accept_schedule`, `decide`/`resume` (approve or request changes, then wake the paused graph). |
| `router.py` | `/workflows/runs` (create/list), `/{id}`, `/{id}/events` (SSE), `/schedule`, `/approve`, `/request-changes`. |

**campaigns**
| File | What it does |
|---|---|
| `models.py` | `Campaign` table. |
| `schemas.py` | Campaign create/update/outline/decision shapes. |
| `service.py` | CRUD, progress counts, `start_outline` (agent run), `create_for_run`, `submit` (send all posts for review together), `decide` (approve or send back as one package). |
| `router.py` | `/campaigns`, `/{id}`, `/generate`, `/submit`, `/approve`, `/request-changes`. |

**onboarding**
| File | What it does |
|---|---|
| `models.py` | `OnboardingSession` (one per workspace) and `BrandProposal`. |
| `schemas.py` | Answers, draft profile, photo, question, sample post, proposal shapes. |
| `service.py` | Drives the onboarding agent run: `start`, `answer`, `confirm`, `feedback`, `skip`; `paused`/`finished`/`failed` callbacks from the runner. |
| `profile.py` | `save_profile`: saves a confirmed draft (brand, guidelines version, logo, product photos). |
| `proposals.py` | Brand change proposals: store, list, `accept` (merge into the latest profile), `dismiss`, `start_update` (queue a brand check). |
| `router.py` | `/onboarding`, `/start`, `/answers`, `/confirm`, `/samples/feedback`, `/skip`, and `/brands/{id}/proposals`. |

**publishing** (no router; used by the worker)
| File | What it does |
|---|---|
| `publisher.py` | `Publisher` interface; `SimulatedPublisher` (fake posting) and `HandoffPublisher` (sends a "time to post" reminder instead). |
| `service.py` | `publish_due` (every minute: lock due posts, publish via Instagram or the publisher, never twice), `publish_now`, `remind_due`, `remind_today` (morning "posting today" message). |

**integrations** (Instagram)
| File | What it does |
|---|---|
| `models.py` | `SocialAccount` (connected account plus encrypted token). |
| `crypto.py` | Encrypts and decrypts social tokens (key derived from `JWT_SECRET`). |
| `instagram.py` | Meta Graph API client: login URL, code → long-lived token, account lookup, caption/image prep, publish a post. |
| `service.py` | Signed OAuth `state`, `connect_instagram`, `disconnect`, `auto_publisher` (which account posts this item), `publish_with`. |
| `router.py` | `/integrations`, `/instagram/connect`, `/instagram/callback`, `DELETE /instagram`, `/instagram/posts/{id}` (post now). |

**notifications**
| File | What it does |
|---|---|
| `models.py` | `Notification` (bell item) and `PushSubscription` (a phone or browser). |
| `service.py` | `notify`, `notify_reviewers`, `list_for`, `mark_all_read`. |
| `push.py` | Subscribe/unsubscribe a device, send a test, `push_pending` (send new bell items to phones). |
| `webpush.py` | Web Push protocol itself: VAPID keys, message encryption, sending to Google/Apple/Mozilla push services. |
| `router.py` | `/notifications`, `/read`, `/push`, `/push/subscribe`, `/push/unsubscribe`, `/push/test`. |

**insights**
| File | What it does |
|---|---|
| `schemas.py` | Dashboard, analytics, AI usage and image-limit shapes. |
| `service.py` | Real numbers from the workspace's own data: posts created/published, approval times, channels, AI tokens and cost, monthly image limit. |
| `router.py` | `/dashboard/summary`, `/analytics`, `/usage`, `/usage/image-limit`. |

**jobs**
| File | What it does |
|---|---|
| `models.py` | `Job` (generic background job status and progress). |
| `service.py` | `enqueue` (create a Job row and push it to ARQ/Redis), `get_job`. |
| `router.py` | `/jobs/ping` (round-trip test), `/jobs/{id}`, `/jobs/{id}/events` (SSE). |

**Empty placeholders:** `modules/analytics/`, `modules/assets/`, `modules/calendar/`
(only `__init__.py`; the real code lives in `insights`, `media` and `content/calendar.py`).

### `app/ai/` — AI layer

**llm/**
| File | What it does |
|---|---|
| `provider.py` | `get_llm()`. `GeminiLLM` calls Gemini with a system instruction and JSON-schema output, retrying on rate limits. `FakeLLM` is used in tests. |
| `prompts/content_create_v1.md` | Prompt template for writing a post. |
| `prompts/content_strategy_v1.md` | Prompt template for campaign strategy. |
| `prompts/knowledge_answer_v1.md` | Prompt template for answering from brand documents. |

**rag/**
| File | What it does |
|---|---|
| `extract.py` | Detects the file type from its bytes (PDF/DOCX/TXT/MD); rejects disguised files. |
| `pipeline.py` | Loads text (PyMuPDF, python-docx), splits it into ~300-word chunks with overlap, and keeps headings as metadata. |
| `embeddings.py` | `get_embedder()`: Gemini embeddings (768 dims, normalised) or a deterministic `HashEmbedder` for tests. |
| `retrieval.py` | `retrieve()`: vector search filtered by workspace and brand inside the SQL itself. |
| `answer.py` | `answer_question()`: retrieves passages, then a grounded answer with citations. Documents go in the user turn only, never the system prompt. |

**agents/** (LangGraph)
| File | What it does |
|---|---|
| `state.py` | Typed graph state (`WorkflowState`, `OnboardingState`, `BrandUpdateState`, `Slot`, `Draft`). JSON only, no secrets. |
| `graph.py` | Wires the three graphs (content, onboarding, brand_update). `recorded()` logs each step and emits events; also sets up the Postgres checkpointer. |
| `nodes.py` | Content agents: `supervisor`, `brand_intelligence`, `content_strategy`, `content_creation`, `validation`, `save_drafts`, `creative_asset`, `human_approval`, `calendar`, plus the `route_after_*` functions. |
| `runner.py` | `run_workflow()`: start, resume or continue a run. Handles pauses (awaiting approval or input), completion, failure, and the final events. |
| `context.py` | `RunContext` for one run (run id, workspace, LLM budget, cost totals); `call_llm()` logs every LLM call. |
| `tools.py` | Allowlisted tools per node: `get_brand_profile`, `retrieve_knowledge`, `save_draft`, `save_revision`, `set_review_status`, `propose_slots`, `generate_post_images`. |
| `onboarding.py` | Onboarding agent nodes: `collect_answers` → read Instagram/website/photos → `assess_gaps` → `draft_profile` → `check_draft` → `human_confirm` → `sample_posts` → `sample_feedback` → `adjust_profile`. |
| `onboarding_tools.py` | Tools for onboarding and brand_update: read the Instagram feed, read the website, fetch and shrink images, save the profile/guidelines, collect brand material, store proposals. |
| `brand_update.py` | One-node agent: compares new material with the profile and *proposes* changes (never applies them). |

**images/**
| File | What it does |
|---|---|
| `provider.py` | `get_image_model()`: `GeminiImageModel` (Nano Banana, with a product reference photo) or `FakeImageModel`. |
| `creative.py` | `illustrate()`: builds the scene or edit prompt for each post image, picks the product photo, applies the monthly image limit, saves the results, and logs the cost. |
| `compose.py` | Pillow work: clean uploads (strip GPS), exact platform sizes, real logo overlay, readable slide text in brand fonts/colours. |

**guardrails/**
| File | What it does |
|---|---|
| `content_checks.py` | `validate_draft()`: deterministic checks. Banned words/claims (exact and fuzzy), risky claims, platform length and hashtag limits, missing fields. Errors block review; warnings don't. |
| `injection.py` | `find_injection()`: flags uploaded text that looks like prompt injection. |

**evals/**
| File | What it does |
|---|---|
| `retrieval_eval.py` | 20 questions over the Crafty K demo docs; measures hit@k of retrieval. |

**Empty placeholder:** `ai/graph/__init__.py`.

### `tests/` — backend tests (pytest, real Postgres, faked AI/network)
| File | What it tests |
|---|---|
| `conftest.py` | Test setup: migrated test database, fakes (LLM, queue, storage, mail), HTTP client, test users `alice`/`bob`. |
| `test_health.py` | Health endpoints, request-id echo, error shape for unknown routes. |
| `test_auth.py` | Signup, login, Argon2 hashing, refresh rotation and reuse detection, logout. |
| `test_brands.py` | Workspace isolation (404s), brand CRUD, pagination, soft delete, guidelines. |
| `test_brand_autofill.py` | Website/sentence autofill; private addresses blocked; owners only. |
| `test_invitations.py` | Invites, email failures, invite signup, role changes, member removal. |
| `test_knowledge.py` | Upload → ingest → search; PDF pages; brand isolation; rejected files. |
| `test_knowledge_ask.py` | Grounded answers with citations; flagged docs excluded; LLM outage. |
| `test_rag_units.py` | File detection, loaders and splitter, without a database. |
| `test_llm_provider.py` | Gemini request shape, retries, error handling. |
| `test_content.py` | Generating a post, saved sources, prompt safety, revision on banned claims, SSE stream. |
| `test_content_checks.py` | Each draft validator. |
| `test_revisions.py` | Request changes → Revise with AI → resend. |
| `test_workflows.py` | Campaign runs, approval pause, resume to schedule, request changes. |
| `test_campaign_review.py` | Whole-campaign review rules. |
| `test_images.py` | Logo/product uploads, signed links, automatic post images, regenerate, limits. |
| `test_publishing.py` | Status machine, calendar, publisher, retries, notifications. |
| `test_instagram.py` | Instagram connect, auto-post at schedule, post now (Graph API faked). |
| `test_push.py` | Web Push end to end; morning reminder. |
| `test_onboarding.py` | Onboarding agent paths (answers only, Instagram, injection, samples). |
| `test_proposals.py` | Brand change proposals never apply themselves; accept/dismiss rules. |
| `test_insights.py` | Overview, analytics and usage numbers. |
| `test_jobs.py` | Job round-trip, scoping, queue outage. |
| `test_logging.py` | Secrets never reach the logs. |

---

## 3. Frontend (`creatorflow/frontend/`)

### Build and config
| File | What it does |
|---|---|
| `package.json` / `package-lock.json` | npm dependencies (React, React Router, React Query, Tailwind, MSW, Recharts…) and scripts. |
| `vite.config.ts` | Vite dev server/build config; `@/` path alias; Vitest settings. |
| `tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json` | TypeScript settings for app code and build tooling. |
| `index.html` | HTML shell; loads `src/main.tsx`. |
| `.env.development` | Dev settings (`VITE_API_BASE_URL`, `VITE_USE_MOCKS`). |
| `openapi.json` | Backend API spec (from `export_openapi.py`), used to generate `src/lib/api-schema.d.ts`. |
| `Dockerfile` | Dev container running the Vite dev server. |
| `Dockerfile.web` | Production build served by nginx. |
| `nginx.web.conf` | nginx config for the production build (SPA fallback, caching). |
| `.oxlintrc.json`, `.prettierrc.json`, `.prettierignore` | Lint and format rules. |
| `.dockerignore`, `.gitignore` | Ignore lists. |

### `public/`
| File | What it does |
|---|---|
| `favicon.svg`, `icons.svg` | App icon and icon sprite. |
| `manifest.webmanifest` | PWA manifest (installable app, name, icons). |
| `sw.js` | Service worker that shows push notifications on the phone or computer. |
| `mockServiceWorker.js` | MSW library file that intercepts fetches when mocks are on. |

### `src/` — entry and app shell
| File | What it does |
|---|---|
| `main.tsx` | Starts the app: optional mocks → theme → router → render inside `Providers`. |
| `index.css` | Tailwind and design tokens (colours, light/dark themes). |
| `app/providers.tsx` | React Query client (retry rules) + `AuthProvider` + toasts. |
| `app/auth.tsx` | `AuthProvider`/`useAuth`: login, signup, logout, token refresh, current user and workspace; connects `lib/api.ts`. |
| `app/workspace.ts` | Small store for the active workspace and brand. |
| `app/router.tsx` | All page routes and their role gates. |
| `app/layout/AppLayout.tsx` | Signed-in shell (sidebar + top bar + page); sends anonymous users to `/login`. `PublicOnly` keeps signed-in users away from login/signup. |
| `app/layout/Sidebar.tsx` | Left navigation, filtered by role. |
| `app/layout/TopBar.tsx` | Breadcrumb, notifications bell, account menu, theme switch. |
| `app/layout/RoleGate.tsx` | Hides a page from roles that can't see it. |
| `app/App.test.tsx`, `app/roles.test.tsx` | Tests: app boots; each role sees the right pages. |

### `src/lib/` — shared logic
| File | What it does |
|---|---|
| `api.ts` | `apiFetch`/`api.*`: adds token and workspace headers, refreshes on 401, parses errors into `ApiError`, rewrites media URLs, `streamEvents` for SSE. |
| `queries.ts` | Every React Query hook (read and mutate data) for brands, knowledge, content, calendar, campaigns, runs, notifications, team, integrations, onboarding, proposals. |
| `useJobEvents.ts` | Hook that streams an agent run's live events. |
| `types.ts` | Shared TypeScript types (User, Brand, Content, Run…). |
| `api-schema.d.ts` | Types generated from the backend OpenAPI spec. |
| `permissions.ts` | What each role can do and see (`can`, `canSee`), role labels. |
| `flow.ts` | Post stages (Draft → Review → Approved → Scheduled → Posted); "solo" owners approve their own drafts. |
| `format.ts` | Date, number, percentage, platform/format/status label formatting. |
| `theme.ts` | Light/dark/system theme. |
| `push.ts` | Browser push support check, subscribe/unsubscribe this device. |
| `postText.ts` | Builds the final post text; copies to clipboard. |
| `cn.ts` | Joins CSS class names. |
| `api.test.ts` | Tests for the API helper. |

### `src/components/ui/` — reusable UI kit
| File | What it does |
|---|---|
| `index.ts` | Re-exports all UI components. |
| `Button.tsx` | Button and link-styled-as-button. |
| `Card.tsx` | Card, card title, eyebrow label. |
| `Dialog.tsx` | `Modal`, `Drawer` (side panel), `ConfirmDialog`. |
| `Field.tsx` | Input/Select/Textarea with label and error wiring; form grid. |
| `Tag.tsx` | Tag chip and `StatusBadge`. |
| `Flow.tsx` | Post progress strip, page tabs, "more" menu. |
| `StatCard.tsx` | KPI number card with change indicator. |
| `ProgressBar.tsx` | Progress bar. |
| `Skeleton.tsx` | Loading placeholders. |
| `IconTile.tsx` | Coloured square holding an icon. |
| `PlatformIcon.tsx`, `FormatIcon.tsx` | Icons for the platform (Instagram) and formats (caption, carousel…). |
| `Arrow.tsx` | Arrow and spark icons for links. |
| `Brand.tsx` | CreatorFlow logo and background. |
| `misc.tsx` | `PageHeader`, `EmptyState`, `ErrorState`, `RowItem`, `Note`, `AIHighlight`. |
| `ui.test.tsx` | UI kit tests. |

### `src/features/` — one folder per screen

**auth**
| File | What it does |
|---|---|
| `LoginPage.tsx` | Login form. |
| `SignupPage.tsx` | Signup form (creates a workspace). |
| `InvitePage.tsx` | Opens an invite link: sign up, log in, or accept and join. |
| `AuthCard.tsx` | Shared two-column layout for auth pages. |
| `signup.test.tsx`, `invite.test.tsx` | Tests. |

**overview** (Home `/`)
| File | What it does |
|---|---|
| `OverviewPage.tsx` | Home: what needs you, how the week went, what's coming up. |
| `NeedsAttention.tsx` | The few tasks for this person now, each with one button. |
| `InsightsSnapshot.tsx` | Small weekly KPI cards. |
| `SetupCard.tsx` | "Finish setting up" card until onboarding is done. |
| `overview.test.tsx` | Tests. |

**onboarding** (`/onboarding`)
| File | What it does |
|---|---|
| `OnboardingPage.tsx` | Wizard driver: shows the right step for the agent's current state; follows run events. |
| `StartSteps.tsx` | Step 1: connect Instagram (or skip); step 2: answer questions. |
| `FollowUpStep.tsx` | Agent's follow-up questions; pick which photos are products and name them. |
| `DraftStep.tsx` | "We found your brand": editable drafted profile to confirm. |
| `SamplesStep.tsx` | Three sample posts; give feedback or finish. |
| `onboarding.test.tsx` | Tests. |

**brand** (`/brands/:id`)
| File | What it does |
|---|---|
| `BrandStudioPage.tsx` | Brand page: profile, visual identity, knowledge, proposals. |
| `BrandProfileForm.tsx` | Edit voice, audience, words to avoid, etc. |
| `AutofillCard.tsx` | Fill the brand from a website/Instagram/sentence; review rows before saving. |
| `VisualIdentityPanel.tsx` | Logo, colours, fonts, logo position. |
| `ProductUploader.tsx` | Upload and name product photos (limits, duplicate warnings). |
| `KnowledgePanel.tsx` | Upload/list/delete brand documents; search them. |
| `ProposalsPanel.tsx` | Agent-suggested brand changes to accept or dismiss. |
| `Pickers.tsx` | `TagInput` (word chips) and `ChoiceChips`. |
| `helpers.ts` | Form schema, list splitting, file and image checks. |
| `brand.test.tsx` | Tests. |

**studio** (`/studio`, create one post)
| File | What it does |
|---|---|
| `StudioPage.tsx` | Brief form + live agent timeline + finished post preview. |
| `BriefForm.tsx` | The brief: platform, format, topic, product, tone. |
| `AgentTimeline.tsx` | One row per agent step, updated live from SSE events. |
| `CreateTabs.tsx` | Tabs: one post (Studio) vs whole campaign. |
| `BriefForm.test.tsx`, `studio.test.tsx` | Tests. |

**campaigns** (`/campaigns`)
| File | What it does |
|---|---|
| `CampaignsPage.tsx` | Campaign list and quick-start brief builder. |
| `CampaignWizard.tsx` | Create a campaign and start the agents (strategy + drafts). |
| `CampaignDetailPage.tsx` | One campaign: its posts, progress, run, review state. |
| `CampaignReview.tsx` | Send the whole campaign for review; review state tag. |
| `AgentRunCard.tsx` | The campaign's agent run: status, link, or start button. |
| `shared.tsx` | Status tag, channel label, progress calculation. |
| `campaigns.test.tsx` | Tests. |

**content** (post details, used by library/approvals)
| File | What it does |
|---|---|
| `DeletePostButton.tsx` | The bin on post rows and calendar cards, and its "Delete this post?" question. |
| `ContentDrawer.tsx` | Side panel for one post: edit fields, validation, sources, versions, actions (submit/approve/schedule…). |
| `PostPreview.tsx` | How the post looks on its platform (image, carousel, or what's happening). |
| `PostImages.tsx` | Image thumbnails, download all images. |
| `RegenerateImage.tsx` | Dialog to remake an image with notes. |
| `ReviseWithAI.tsx` | Button/dialog to have the AI rewrite from the reviewer's comment. |
| `SchedulePanel.tsx` | Pick a time and schedule an approved post. |
| `PostOnPhone.tsx` | Hand-off posting: share the images and caption from your phone, then confirm it was posted. |
| `PostToInstagram.tsx` | Post directly through the connected Instagram account. |
| `images.test.tsx`, `postOnPhone.test.tsx` | Tests. |

**library** (`/content`)
| File | What it does |
|---|---|
| `ContentLibraryPage.tsx` | All posts with tabs (all, to review, changes requested) by role. |
| `library.test.tsx`, `changes.test.tsx` | Tests. |

**changes**
| File | What it does |
|---|---|
| `ChangesRequestedPage.tsx` | `ChangesList`: drafts sent back for changes (shown inside Content). |

**approvals** (`/approvals`)
| File | What it does |
|---|---|
| `ApprovalsPage.tsx` | Reviewer's queue (`ReviewQueue`, also used inside Content for owners). |
| `CampaignReviewPage.tsx` | Review a whole campaign: approve all or send back. |
| `ValidationSummary.tsx` | Shows validation errors/warnings for the reviewer. |
| `approvals.test.tsx` | Tests. |

**calendar** (`/calendar`)
| File | What it does |
|---|---|
| `CalendarPage.tsx` | Week calendar of scheduled/planned posts; drag to reschedule. |
| `AddContentModal.tsx` | Add a planned item to a slot. |
| `MoveModal.tsx` | Keyboard-friendly reschedule. |
| `tz.ts` | Time-zone math (workspace zone ↔ UTC, week bounds, labels). |
| `channels.ts` | Colours per channel. |
| `calendar.test.tsx` | Tests. |

**analytics** (`/analytics`)
| File | What it does |
|---|---|
| `AnalyticsPage.tsx` | Charts: activity by day, format, platform, status, AI usage. |
| `analytics.test.tsx` | Tests. |

**agents** (`/agents`, `/agents/runs/:id`)
| File | What it does |
|---|---|
| `AgentsPage.tsx` | List of agent runs with status and cost (cost for owners only). |
| `RunDetailPage.tsx` | One run: steps, drafts, strategy, schedule, approval. |
| `RunPanels.tsx` | Panels used by the run page: `ApprovalPanel`, `StrategyCard`, `DraftsCard`, `ScheduleCard`. |
| `AiCostCard.tsx` | Text vs image AI cost breakdown with model names. |
| `RunStatusTag.tsx` | Status chip for a run. |
| `runStatus.ts` | Labels for intents and nodes; duration/cost formatting. |
| `agents.test.tsx` | Tests. |

**settings** (`/settings`)
| File | What it does |
|---|---|
| `SettingsPage.tsx` | Profile, team, connected accounts, notifications, usage/image limit, delete account. |
| `DeleteAccountCard.tsx` | Deletes the account and the workspaces only it owns, after the password. |
| `features/legal/LegalPages.tsx` | The public pages `/privacy`, `/terms` and `/data-deletion`. |
| `TeamCard.tsx` | Invite members, resend/revoke, change roles, remove. |
| `ConnectedAccountsCard.tsx` | Connect/disconnect Instagram; handles the return from Meta login. |
| `PhoneNotificationsCard.tsx` | Turn push notifications on/off for this device; send a test. |
| `settings.test.tsx`, `phoneNotifications.test.tsx` | Tests. |

### `src/mocks/` — fake backend (MSW), for demos and tests
| File | What it does |
|---|---|
| `browser.ts` | MSW worker for the browser (`VITE_USE_MOCKS`). |
| `server.ts` | MSW server for tests (Node). |
| `db.ts` | In-memory demo database with sample data (demo user, brand, posts, runs). |
| `utils.ts` | Mock helpers: delays, ids, auth check, error responses. |
| `handlers/index.ts` | Combines all handlers. |
| `handlers/auth.ts` | Fake login/signup/refresh/me. |
| `handlers/brands.ts` | Fake brands, guidelines, knowledge, assets, autofill. |
| `handlers/content.ts` | Fake posts, status machine, generation with SSE. |
| `handlers/planning.ts` | Fake calendar and campaigns. |
| `handlers/insights.ts` | Fake dashboard, analytics, agent runs. |
| `handlers/onboarding.ts` | Fake onboarding wizard and proposals. |
| `handlers/settings.ts` | Fake notifications, members, accounts, usage. |
| `handlers/team.ts` | Fake invitations and role changes. |

### `src/test/`
| File | What it does |
|---|---|
| `setup.ts` | Vitest setup: starts the MSW server, freezes "now", sets timeouts. |
| `utils.tsx` | `renderRoute` (render the full app at a URL) and `signInAsDemo`. |
