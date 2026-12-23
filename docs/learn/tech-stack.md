# Every tool CreatorFlow uses, and why

This guide covers every program, library and outside service the project uses. For each one it says:

- **What it is in general**, for any project.
- **What it does in CreatorFlow**, with the file to look at.
- **Why this one was picked** when there were other choices.

Read it from top to bottom once. After that, use it to look things up.

---

## Contents

1. [The big picture: what runs on your computer](#1-the-big-picture-what-runs-on-your-computer)
2. [Docker and Docker Compose](#2-docker-and-docker-compose)
3. [The backend: Python, FastAPI, Uvicorn, Pydantic, uv](#3-the-backend-python-fastapi-uvicorn-pydantic-uv)
4. [The database: PostgreSQL, pgvector, SQLAlchemy, Alembic](#4-the-database-postgresql-pgvector-sqlalchemy-alembic)
5. [Redis: three jobs in one](#5-redis-three-jobs-in-one)
6. [The background worker: ARQ](#6-the-background-worker-arq)
7. [Live progress: Server-Sent Events (SSE)](#7-live-progress-server-sent-events-sse)
8. [File storage: S3, SeaweedFS, signed links](#8-file-storage-s3-seaweedfs-signed-links)
9. [Login and security](#9-login-and-security)
10. [Email: SMTP, Gmail and Mailpit](#10-email-smtp-gmail-and-mailpit)
11. [Phone notifications: Web Push](#11-phone-notifications-web-push)
12. [ngrok: the HTTPS tunnel](#12-ngrok-the-https-tunnel)
13. [nginx: the web server in tunnel mode](#13-nginx-the-web-server-in-tunnel-mode)
14. [Instagram: Meta's Graph API](#14-instagram-metas-graph-api)
15. [AI: Gemini, LangGraph, LangChain](#15-ai-gemini-langgraph-langchain)
16. [Documents and search (RAG)](#16-documents-and-search-rag)
17. [Pictures: Gemini images and Pillow](#17-pictures-gemini-images-and-pillow)
18. [Video: ffmpeg, Pexels, AI voices](#18-video-ffmpeg-pexels-ai-voices)
19. [The frontend: React and friends](#19-the-frontend-react-and-friends)
20. [Tests and code quality tools](#20-tests-and-code-quality-tools)
21. [The .env file: every setting](#21-the-env-file-every-setting)
22. [Ports cheat sheet](#22-ports-cheat-sheet)
23. [Words to know](#23-words-to-know)

---

## 1. The big picture: what runs on your computer

When you start the app, Docker starts **7 small programs (containers)**, plus **2 more** if the tunnel is on:

```
                         ┌──────────── your computer ────────────────────────────┐
  Browser on laptop ───► │ frontend  (Vite dev server, :5173)                    │
                         │     │ /api calls                                      │
                         │     ▼                                                 │
                         │ backend  (FastAPI, :8000) ──► postgres (database)     │
                         │     │                    ──► redis    (queue + events)│
                         │     │                    ──► storage  (files, S3)     │
                         │     │                    ──► mailpit  (test emails)   │
                         │ worker   (ARQ: AI, videos, posting, reminders)        │
                         │     └── uses the same postgres / redis / storage      │
                         │                                                       │
  Phone / Instagram ──► ngrok cloud ──► ngrok ──► web (nginx, built app) ──► backend
                         └───────────────────────────────────────────────────────┘
                                         │
                outside services:  Gemini (AI) · Meta/Instagram · Pexels (stock video)
                                   Gmail SMTP (email) · Google/Apple push services
```

**Three kinds of parts:**

| Part | Where | What it does |
|---|---|---|
| **frontend** | `frontend/` | The website you click on (React). It only shows things and calls the API. |
| **backend** | `backend/app/` | The API (FastAPI). It checks who you are, reads and writes the database, and puts slow work in the queue. |
| **worker** | `backend/app/workers/worker.py` | Does the slow work: AI runs, video rendering, posting at the right time, reminders. |

The backend and the worker are **the same Python code** started two ways ([docker-compose.yml](../../infra/docker-compose.yml)):
- backend: `uvicorn app.main:app` (answers web requests)
- worker: `arq app.workers.worker.WorkerSettings` (takes jobs from Redis)

**Why split them?** An AI campaign can take 2–5 minutes and a video render can take longer. A web request that waits that long times out, and the page freezes. So the API answers at once ("started, job id = …"), the worker does the work, and the page follows the progress live (section 7).

---

## 2. Docker and Docker Compose

### In general
- **Docker** runs a program inside a **container**: a sealed box that has its own copy of Linux, Python or Node, and the libraries it needs. It runs the same on every computer, so "it works on my PC" problems go away.
- An **image** is the recipe (built from a `Dockerfile`). A **container** is one running copy of an image.
- **Docker Compose** starts many containers together from one file (`docker-compose.yml`). It connects them on a private network, where they find each other by name (for example `postgres` or `redis`).

### In CreatorFlow
File: [infra/docker-compose.yml](../../infra/docker-compose.yml).

| Service | Image | Port on your PC | What it is |
|---|---|---|---|
| `postgres` | `pgvector/pgvector:pg16` | 55432 | The database |
| `redis` | `redis:7-alpine` | 6379 | Queue, live events, rate limits |
| `storage` | `chrislusf/seaweedfs:4.50` | 9000 | File storage (S3 API) |
| `mailpit` | `axllent/mailpit:v1.27` | 8025 (inbox page), 1025 (SMTP) | Catches test emails |
| `backend` | built from `backend/Dockerfile` | 8000 | The API |
| `worker` | same image as backend | – | Background jobs |
| `frontend` | built from `frontend/Dockerfile` | 5173 | Dev website |
| `web` *(tunnel only)* | built from `frontend/Dockerfile.web` | 8088 | Built website + nginx |
| `ngrok` *(tunnel only)* | `ngrok/ngrok:3-alpine` | – | HTTPS tunnel to the internet |

Some useful details from the file:

- **`restart: unless-stopped`** on every service: after a PC or Docker restart, everything comes back by itself, so the ngrok tunnel never points at nothing.
- **`healthcheck`**: Docker checks each service regularly (`pg_isready`, `redis-cli ping`, `/api/v1/health`). **`depends_on: condition: service_healthy`** means the backend starts only once the database, Redis and storage really work, not merely once they have started.
- **`volumes`**: data that must survive a restart lives in named volumes (`creatorflow_app_pgdata` for the database, `storagedata` for files). The name is fixed because another copy of the project on the same PC used `creatorflow_pgdata`.
- **Bind mounts** (`../backend/app:/app/app`): your code folder is shared into the container, so a code change shows up without rebuilding (the backend runs with `--reload`).
- **`profiles: [tunnel]`**: `web` and `ngrok` only start when you ask for the tunnel profile (or set `COMPOSE_PROFILES=tunnel` in `.env`).
- **Port 55432 for Postgres**, not 5432: ports 5432 and 5433 are often taken by a Postgres installed on Windows.
- **`x-backend-env: &backend-env`** is a YAML *anchor*: the settings are written once and used by both backend and worker (`environment: *backend-env`).

### The Dockerfiles
- [backend/Dockerfile](../../backend/Dockerfile): Python 3.12 slim, then **uv** (installs Python packages quickly), **ffmpeg** (video) and **fonts-dejavu-core** (the font for text on reels). It runs as a normal user `app`, not root (safer).
- [frontend/Dockerfile](../../frontend/Dockerfile): Node 22, `npm ci`, then the Vite dev server.
- [frontend/Dockerfile.web](../../frontend/Dockerfile.web): builds the site once (`vite build`), then copies the finished files into **nginx** (section 13). This is the "two-stage" build: Node is only used to build, and the final image is just nginx and the files.

---

## 3. The backend: Python, FastAPI, Uvicorn, Pydantic, uv

| Tool | In general | In CreatorFlow |
|---|---|---|
| **Python 3.12** | The programming language | All backend, AI and worker code |
| **FastAPI** | A web framework: you write a function, add `@router.get("/path")`, and it becomes an API endpoint. It also writes API docs automatically. | Every `router.py` in `backend/app/modules/*/`. Started in [main.py](../../backend/app/main.py). |
| **Uvicorn** | The server program that actually listens on a port and passes requests to FastAPI | `uvicorn app.main:app --port 8000` |
| **async / await** | Lets one Python process wait for many slow things (database, Gemini, Instagram) at once instead of one by one | Almost every function is `async def` |
| **Pydantic** | Checks data shapes: "this must be an email", "this must be a number from 1 to 10". Wrong data gets a clear 422 error. | Every `schemas.py` (what the API accepts and returns). It also checks the AI's JSON answers. |
| **pydantic-settings** | Reads settings from environment variables / `.env` into a typed object | [core/config.py](../../backend/app/core/config.py) → `get_settings()` |
| **httpx** | Makes HTTP calls to other servers (async) | Calls to Gemini, Instagram, Pexels, push services |
| **uv** | A very fast replacement for `pip` and `venv` | `uv sync --frozen` in the Dockerfile; `uv.lock` pins the exact versions |

**How the code is organised ("modular monolith")**: one app, split into modules under `backend/app/modules/`. These are `auth`, `workspaces`, `brands`, `onboarding`, `knowledge`, `content`, `campaigns`, `calendar`, `publishing`, `integrations`, `notifications`, `reels`, `media`, `assets`, `competitors`, `insights`, `analytics`, `jobs` and `workflows`. Each module usually has:
- `router.py`: the URLs
- `schemas.py`: input and output shapes
- `service.py`: the real logic
- `models.py`: database tables

`backend/app/core/` holds the shared pieces: database, security, storage, email, events, logging, rate limit.

**Why a monolith, not microservices?** One person builds it, it runs on one laptop, and one codebase is far simpler to run and debug. Modules keep it tidy.

---

## 4. The database: PostgreSQL, pgvector, SQLAlchemy, Alembic

| Tool | In general | In CreatorFlow |
|---|---|---|
| **PostgreSQL 16** | A reliable SQL database | Stores users, workspaces, brands, posts, campaigns, notifications, AI run logs, and more |
| **pgvector** | A Postgres add-on that stores **vectors** (lists of numbers) and finds the closest ones fast | Stores the embeddings of your document chunks, for document search (section 16). Also used for competitor similarity. |
| **SQLAlchemy 2 (async)** | Lets you work with tables as Python classes instead of writing SQL by hand | Every `models.py`; sessions from [core/db.py](../../backend/app/core/db.py) |
| **asyncpg** | The fast async driver SQLAlchemy uses to talk to Postgres | In `DATABASE_URL=postgresql+asyncpg://…` |
| **psycopg 3** | Another Postgres driver | Used by LangGraph's checkpointer (section 15) |
| **Alembic** | **Migrations**: numbered scripts that change the tables step by step (add a column, add a table) | `backend/alembic/versions/` (27 migrations). The backend runs `alembic upgrade head` every time it starts. |

**Why Postgres + pgvector, and not a separate vector database (Pinecone, Chroma…)?** Everything stays in one database: one backup, one connection, and the same `workspace_id` filter on every query. That filter makes sure one workspace can never see another workspace's documents. This choice is written down in `docs/adr/0004-llm-provider.md` and `docs/adr/0002-tenancy.md`.

**Tenancy (keeping workspaces apart)**: almost every table has a `workspace_id` column, and every query filters on it. `get_workspace_ctx` in `api/deps.py` decides which workspace the request is for.

---

## 5. Redis: three jobs in one

### In general
**Redis** is a database that keeps everything **in memory**, so it is extremely fast. People use it for caches, queues, counters and messages.

### In CreatorFlow it does three things

| Job | How | File |
|---|---|---|
| **1. Job queue** | The API puts a job ("run this campaign"); the worker takes it out | ARQ (section 6) |
| **2. Live progress events** | The worker writes progress to a **Redis Stream** (one per job); the API reads it and sends it to your browser | [core/events.py](../../backend/app/core/events.py) |
| **3. Rate limiting** | Counts login tries per IP per minute; too many → `429 Too Many Requests` | [core/ratelimit.py](../../backend/app/core/ratelimit.py) |

**Why a Redis *Stream* for events?** A stream keeps the events in order. A page that opens late (or reconnects) can read from the start (`0`) and still see every step. A plain pub/sub message would be lost if nobody was listening at that moment.

In tests, Redis is replaced by **memory versions** (`MemoryLimiter`, `MemoryEventBus`), so tests don't need Redis.

---

## 6. The background worker: ARQ

### In general
A **task queue** lets a web app say "do this later, somewhere else". Common ones are Celery, RQ and ARQ.

### In CreatorFlow
**ARQ** is a small async task queue built on Redis. File: [workers/worker.py](../../backend/app/workers/worker.py).

**Jobs started by a click** (`functions`):

| Job | When |
|---|---|
| `run_workflow_job` | Generate a post / campaign / onboarding / competitor run (LangGraph) |
| `ingest_document_job` | You upload a document → split, embed, then propose brand changes |
| `illustrate_job` | Make or remake images |
| `reel_prepare_job`, `reel_ai_job`, `reel_add_clips_job`, `reel_subtitles_job`, `reel_render_job` | Reel editor steps (render: 1 hour time limit, tried once) |
| `ai_reel_script_job`, `ai_reel_build_job` | AI reel script and build (build: 30 min limit) |

**Jobs on a clock** (`cron_jobs`), like an alarm clock:

| Job | When | What |
|---|---|---|
| `publish_due_job` | **every minute** (second 0), and at startup | Post things whose time has come, or send the "time to post" reminder; the morning "posting today" reminder; then **phone notifications** |
| `purge_competitor_posts_job` | 03:30 daily | Delete old saved competitor posts |
| `purge_reel_uploads_job` | 03:45 daily | Delete old reel uploads |
| `weekly_competitor_check_job` | 04:00 daily (it decides who is due) | Weekly competitor check |
| `instagram_check_job` | 05:00 daily, and at startup | Check Instagram logins; warn the owner before one expires |

`job_timeout = 1200` (20 minutes) is the default limit, because a campaign drafts several posts and makes their images.

`startup()` runs when the worker starts. It continues AI runs that were cut off when the worker stopped (from their last checkpoint, section 15).

**Why ARQ and not Celery?** ARQ is async (like the rest of the code), tiny, and uses the Redis that's already there. Celery is bigger and built for sync code.

---

## 7. Live progress: Server-Sent Events (SSE)

### In general
There are three ways for a page to learn that something changed on the server:

| Way | How | Good for |
|---|---|---|
| **Polling** | The page asks "done yet?" every few seconds | Simple, but wasteful and slow to react |
| **WebSocket** | A two-way open connection | Chat, games (both sides talk) |
| **Server-Sent Events (SSE)** | A one-way open connection: the server keeps sending `data: …` lines | Progress bars, logs (only the server talks) |

### In CreatorFlow
SSE is used for "Agent is writing your post… checking rules… making the image…".

1. The worker writes each step to Redis (`core/events.py`).
2. The API endpoint streams it to the browser ([core/sse.py](../../backend/app/core/sse.py), `event_stream`). It first **replays** what already happened, then **tails** new events. A stream stops after 180 s, and the page simply reconnects.
3. The browser reads it with `streamEvents` in [lib/api.ts](../../frontend/src/lib/api.ts) and the `useJobEvents` hook.

**A small detail:** the browser has a built-in `EventSource` for SSE, but it **can't send an `Authorization` header**. So the app reads the stream with `fetch()` plus a stream reader instead, which can send your login token.

**Another detail:** nginx normally collects the whole answer before sending it. For SSE, `proxy_buffering off` in [nginx.web.conf](../../frontend/nginx.web.conf) makes it pass each event straight through.

Some pages also use React Query's `refetchInterval` (simple polling) where live events aren't needed.

---

## 8. File storage: S3, SeaweedFS, signed links

### In general
- Files (images, videos, PDFs) don't belong in the database: they are big. They go to **object storage**.
- **S3** is Amazon's object storage, and its API (the way you talk to it) became the standard. Many products speak "the S3 API": AWS S3, Cloudflare R2, MinIO, SeaweedFS.
- **boto3** is the Python library for the S3 API.

### In CreatorFlow
- File: [core/storage.py](../../backend/app/core/storage.py). `S3Store` saves and loads files; `MemoryStore` is for tests.
- Locally the files go to **SeaweedFS** (the `storage` container). Its login keys are in [infra/seaweedfs/s3.json](../../infra/seaweedfs/s3.json) and must match `S3_ACCESS_KEY` / `S3_SECRET_KEY` in `.env`.
- boto3 is not async, so each call runs in a separate thread so it doesn't block everything else.

**Why SeaweedFS and not MinIO?** The compose file explains it: MinIO stopped publishing free community Docker images, and SeaweedFS is free (Apache-2.0). Because the app only speaks the S3 API, you could switch to AWS S3 or Cloudflare R2 for a real deployment by changing 4 settings.

### Signed links
The bucket is **private**. But an `<img src="…">` tag can't send your login token. So the backend makes a **signed link** ([core/signing.py](../../backend/app/core/signing.py)):

```
/api/v1/media/…/picture.png?exp=1767000000&sig=3f9a…
```

- `exp` is when the link stops working (6 hours).
- `sig` is an **HMAC-SHA256** of "path + exp" made with `JWT_SECRET`. Nobody can make or change a link without the secret.

Instagram also downloads post images through these links, which is why it needs the public ngrok address (section 12).

---

## 9. Login and security

| Piece | What it is | In CreatorFlow |
|---|---|---|
| **Argon2** | The recommended way to hash passwords. It's slow on purpose, so guessing passwords is very expensive. | `hash_password` / `verify_password` in [core/security.py](../../backend/app/core/security.py) (`argon2-cffi`) |
| **JWT access token** | A signed token: "user X, valid until Y". The server checks the signature; no database lookup is needed. | Lasts **15 minutes** (`ACCESS_TOKEN_TTL_MIN`). Signed with `JWT_SECRET` (`pyjwt`). Kept **only in memory** in the browser. |
| **Refresh token** | A long random string used to get a new access token | Lasts **7 days**. The browser keeps it in `localStorage` under `cf-refresh`. The database stores only its **hash**, so a leaked database can't log anyone in. |
| **Rate limiting** | Limits tries per minute | Login, signup and refresh, counted in Redis |
| **Roles** | owner / editor / reviewer | `require_role` in `api/deps.py`; the frontend hides buttons with `lib/permissions.ts` |
| **Fernet + HKDF** | Encryption for secrets you must read back later | Instagram tokens in the database are encrypted ([integrations/crypto.py](../../backend/app/modules/integrations/crypto.py)). The key is made from `JWT_SECRET`. |
| **Password reset token** | A signed link that also stops working once the password changes | `create_password_reset_token` (it includes a "fingerprint" of the current password hash) |
| **Log redaction** | Hide secrets in logs | [core/logging.py](../../backend/app/core/logging.py) removes `?code=`, `state`, `access_token` and similar values; nginx logs paths without the `?…` part |
| **Request ID** | A unique ID for every request, shown in logs | [core/middleware.py](../../backend/app/core/middleware.py), header `X-Request-ID` |
| **Audit log** | "Who did what, when" | [core/audit.py](../../backend/app/core/audit.py) |
| **CORS** | The browser only lets listed websites call the API | `CORS_ORIGINS` = `http://localhost:5173` |

⚠️ **`JWT_SECRET` is the master key.** It signs logins, signs file links, and is the source of the Instagram encryption key. If you change it, everyone is logged out, old links stop working, and **Instagram must be reconnected**.

**How login keeps working:** the access token expires every 15 minutes. When the API answers `401`, `api.ts` quietly calls `/auth/refresh` with the refresh token, gets a new pair, and repeats the request. If the server is busy, it retries a few times over about a minute (`RETRY_WAITS_MS` in `app/auth.tsx`).

---

## 10. Email: SMTP, Gmail and Mailpit

### In general
**SMTP** is the standard way programs send email: connect to a mail server (for example `smtp.gmail.com:587`), log in, hand over the message.

### In CreatorFlow
File: [core/email.py](../../backend/app/core/email.py). Emails are sent for **team invitations** and **password resets**.

| Situation | Where emails go |
|---|---|
| `SMTP_PASSWORD` is empty (default) | **Mailpit**: a fake mail server that catches every email. Read them at http://localhost:8025. Nothing leaves your PC. |
| `SMTP_PASSWORD` is set | **Real Gmail SMTP**. This needs a Gmail **App Password** (made at myaccount.google.com/apppasswords, which needs 2-Step Verification on), not your normal password. |
| Tests | `MemoryMailer` keeps them in a list |

If sending fails, nothing crashes: the function returns `False` and the page offers **"copy invite link"** instead.

**Why Mailpit?** So you can test invitations safely without spamming real people or needing a Gmail account.

---

## 11. Phone notifications: Web Push

This is how your phone buzzes with "Time to post" even when CreatorFlow is closed. **It is free** and needs no app store.

### In general: how Web Push works

Every browser maker runs a **push service**:

| Browser | Push service |
|---|---|
| Chrome, Edge on Android, Samsung | Google (`fcm.googleapis.com`) |
| Firefox | Mozilla (`push.services.mozilla.com`) |
| Safari, iPhone Home Screen apps | Apple (`web.push.apple.com`) |
| Edge on Windows | Microsoft (`notify.windows.com`) |

Your server **can't** reach a phone directly, because phones sleep, change networks and sit behind routers. But the phone always keeps a connection open to its push service. So:

1. The server sends the message to the push service.
2. The push service wakes the phone.
3. The **service worker** (a small script the browser keeps installed for the site) shows the notification.

Three standards make it safe:
- **VAPID keys** (RFC 8292): your server's own key pair. The public key goes to the browser; the private key signs each send. Only your server can push to your subscribers.
- **Message encryption** (RFC 8291, `aes128gcm`): each message is encrypted for that one browser. Google and Apple carry it but **can't read it**.
- **HTTPS**: browsers only allow service workers and push on `https://` sites (or `localhost`). **This is one reason the project needs ngrok** (section 12).

### In CreatorFlow, step by step

**A. Turning it on (once per device)**: Settings → Phone notifications

```
frontend/src/lib/push.ts  pushSupport()
   checks: HTTPS? iPhone added to Home Screen? browser supports push?
        ▼
subscribeThisDevice(publicKey)
   1. Notification.requestPermission()     → the phone asks "Allow notifications?"
   2. navigator.serviceWorker.register('/sw.js')
   3. pushManager.subscribe({ applicationServerKey: VAPID public key })
        → the browser returns a SUBSCRIPTION:
          { endpoint: "https://fcm.googleapis.com/…/abc", keys: { p256dh, auth } }
        ▼
POST /api/v1/notifications/push  → notifications/push.py subscribe()
   saves it in the push_subscriptions table (one row per device)
```

- **iPhone rule:** iPhones only allow push for sites **added to the Home Screen** (Share → Add to Home Screen). That's why the app has [manifest.webmanifest](../../frontend/public/manifest.webmanifest) (name, icons, `display: standalone`), which makes it a **PWA** (Progressive Web App) that installs like an app.
- The permission prompt must come straight from a tap. Phones ignore prompts that pop up by themselves.

**B. Sending (the worker, every minute)**

```
Something happens → notifications/service.py notify() adds a BELL item
   (the bell icon list in the app; the notifications table)
        ▼
worker publish_due_job (every minute) → push.py push_pending()
   1. find bell items not pushed yet, of these kinds only:
        post_due        "Time to post"        (urgent)
        posts_today     "Posting today"
        review_needed   "Needs your review"
        publish_failed  "Publishing failed"   (urgent)
      and only ones newer than 30 minutes (old ones are never pushed)
   2. mark them pushed FIRST (a crash never sends one twice)
   3. for each device of that person:
        webpush.py send()
          encrypt(message, p256dh, auth)     ← RFC 8291
          vapid_headers(endpoint)            ← a JWT signed with the VAPID private key (ES256)
          POST to the endpoint (Google/Apple/…)
   4. answer 404/410 = that phone unsubscribed → delete the subscription
        ▼
Phone: public/sw.js  'push' event → showNotification(title, body, icon)
Tap:   'notificationclick' → opens or focuses CreatorFlow at the right page
```

Security details in [webpush.py](../../backend/app/modules/notifications/webpush.py):
- `allowed_endpoint()`: the server only ever sends to the 4 real push services above, so a fake subscription can't make the server call some other address.
- Messages are cut to 3000 bytes (push services have a size limit).
- `TTL` is 6 hours: if the phone is off longer than that, the push service drops the message (the bell still has it).

**Setup:** make keys once with `python -m app.scripts.vapid_keys` ([scripts/vapid_keys.py](../../backend/app/scripts/vapid_keys.py)) and put `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in `.env`. `VAPID_SUBJECT` tells the push services who runs the server (your ngrok https address or a `mailto:`). Empty keys = the feature is off.

**Why Web Push and not Firebase / OneSignal / SMS?**
- It's **free** and has no account or SDK. The code talks to the push services directly with the `cryptography` library.
- SMS costs money per message. A native app needs the app stores.
- Firebase Cloud Messaging is actually what Chrome uses underneath, but standard Web Push works with **all** browsers through one piece of code.

---

## 12. ngrok: the HTTPS tunnel

### In general: what is a tunnel?

Your laptop is at home behind a **router**. The internet **can't reach** `localhost:5173`:
- `localhost` means "this computer only".
- Your home IP changes, and the router blocks incoming connections.
- There's no HTTPS certificate.

A **tunnel** fixes all three:

```
Phone / Instagram  ──https──►  your-name.ngrok-free.app   (ngrok's servers, on the internet)
                                       ▲
                                       │  a connection your PC opened OUTWARD
                                       │  (routers allow outgoing connections)
                               ngrok program on your PC  ──►  web:80 (your app)
```

The ngrok program on your PC connects **out** to ngrok's servers and keeps that connection open. When someone opens your ngrok address, ngrok sends the request back down that connection to your app. You get a public **https** address with a real certificate, with no router settings and no server to rent.

**People use ngrok for:** showing work to someone, testing webhooks (Stripe, GitHub, Meta call your server), testing on a real phone, and OAuth logins that need a public "return to" address.

### Why CreatorFlow needs it (4 reasons)

| # | Need | Why localhost can't do it |
|---|---|---|
| 1 | **Instagram login** | Meta sends you back to `PUBLIC_BASE_URL/api/v1/integrations/instagram/callback` after you log in. Meta requires an https address it has on record. |
| 2 | **Instagram posting** | Instagram **downloads the image itself** from a public URL (`image_url=…`), then posts it. Meta's servers can't download from your localhost. |
| 3 | **Phone notifications** | Service workers and push only work on **https** (section 11). |
| 4 | **Using the app on your phone** | Your phone can't open your laptop's `localhost`. |

This is why `PUBLIC_BASE_URL` and `VAPID_SUBJECT` default to `https://${NGROK_DOMAIN}` in docker-compose, and why the Instagram button doesn't work while the tunnel is down.

### How it's set up in CreatorFlow

```yaml
ngrok:
  profiles: [tunnel]
  image: ngrok/ngrok:3-alpine
  command: http web:80 --url=https://${NGROK_DOMAIN} --log=stdout
  environment:
    NGROK_AUTHTOKEN: ${NGROK_AUTHTOKEN}
```

- `http web:80` sends everything to the **`web`** container (nginx with the built app), not to the dev server.
- `--url=https://${NGROK_DOMAIN}`: your **fixed** free domain, so the address never changes. Meta keeps the same callback address, and phones keep the same subscription.
- `NGROK_AUTHTOKEN` comes from your free ngrok account.
- **Only the app goes through the tunnel.** Postgres, Redis, storage and Mailpit are never exposed to the internet.
- Start it: `docker compose -f infra/docker-compose.yml --env-file .env --profile tunnel up -d --build web ngrok`. Or set `COMPOSE_PROFILES=tunnel` in `.env` so it always starts.

### Why ngrok and not something else?

The code doesn't write down the reason. Comparing the options shows why ngrok fits:

| Option | Free fixed https address | Setup | Fits here? |
|---|---|---|---|
| **ngrok** | ✅ one free fixed domain | one token, official Docker image | ✅ simplest |
| Cloudflare Tunnel | ✅ but needs **your own domain** on Cloudflare | more setup (domain, DNS) | Good later, if you buy a domain |
| localtunnel / serveo | ❌ address can change, less reliable | easy | ❌ Meta needs a stable address |
| Tailscale Funnel | ✅ | needs Tailscale on the PC | Possible, less common |
| Router port forwarding | ❌ no https, home IP changes, opens your PC | router settings | ❌ unsafe and fragile |
| Rent a server (VPS) / deploy | ✅ | costs money, a real deployment | The final step for a real launch |

So ngrok gives a **free, fixed, https** address with almost no setup, and those are the three things Meta and phones require. For a real public launch you would deploy to a server instead, and the tunnel would no longer be needed.

---

## 13. nginx: the web server in tunnel mode

### In general
**nginx** is a fast web server. It can serve files, and it can act as a **reverse proxy**, which means it passes some requests on to another program.

### In CreatorFlow
In tunnel mode, the phone talks to the **`web`** container: nginx with the **built** site ([nginx.web.conf](../../frontend/nginx.web.conf)).

| Path | What nginx does |
|---|---|
| `/api/…` | Passes it to the backend (`http://backend:8000`), so the site and the API share **one address** (no CORS problems on the phone) |
| `/assets/…` | Built JS/CSS files, cached for a year (their names contain a hash, so a new build gets new names) |
| `/manifest.webmanifest` | The PWA manifest with the right content type |
| anything else | `index.html`, because it's a single-page app and React Router picks the page |

Useful details:
- `resolver 127.0.0.11 valid=10s`: Docker's DNS is looked up again every 10 s. Otherwise, when the backend container is recreated (new IP), nginx would keep the old IP and give 502 errors.
- `proxy_buffering off` + `proxy_read_timeout 1h` keep live SSE progress working (section 7).
- `client_max_body_size 12m`: uploads are up to 10 MB.
- `gzip on` makes files smaller to download.
- The custom log format `no_query` never logs `?code=…` (Instagram login codes).

**Why not the Vite dev server through the tunnel?** The dev server is slow on a phone (hundreds of small files, hot reload). The built site is a few compressed files, so it's much faster.

---

## 14. Instagram: Meta's Graph API

### In general
Meta (Facebook / Instagram) offers the **Graph API** at `graph.facebook.com`. Apps log users in with **OAuth** (the "Log in with Facebook" pop-up) and receive an **access token** that lets them act for that account.

### In CreatorFlow
Files: [integrations/instagram.py](../../backend/app/modules/integrations/instagram.py) and `integrations/service.py`. It uses Meta's **"Instagram API with Unified login"**.

- **Login:** `facebook.com/dialog/oauth` with your app's login configuration (`META_LOGIN_CONFIG_ID`). You pick your business portfolio and Instagram account. A signed `state` value (valid 1 hour) protects against fake callbacks.
- **Tokens:** the first token lasts about an hour. It's swapped for a **long-lived token (about 60 days)**, encrypted (Fernet) and saved. The 05:00 daily job checks it and warns the owner before it runs out.
- **Posting** (two steps, because Instagram downloads the media itself):
  1. `POST /{ig_id}/media` with `image_url` (a signed public link through ngrok) and the caption (max 2200 characters) → you get a **container id**.
  2. Wait until the container is `FINISHED` (checked every 2 s, up to about 1 minute), then `POST /{ig_id}/media_publish`.
  - A carousel makes up to 10 item containers, then one carousel container.
- **Brand reading for onboarding:** profile, bio and recent posts (`profile_for_brand`).
- **Competitors:** `business_discovery` reads **another** public business account's posts through your own token.
- **Busy errors** from Meta are retried (`_transient`).

**Publishing modes** (`PUBLISH_MODE` in `core/config.py`):
- A workspace **with Instagram connected** posts automatically at the post's time.
- Without it, **handoff** mode: at the post's time you get a "Time to post" reminder (bell + phone) and post it yourself from your phone.
- **simulated**: marks it published without posting (tests and demos).

Settings: `META_APP_ID`, `META_APP_SECRET`, `META_LOGIN_CONFIG_ID` from your Meta developer app. If they're empty, there's no Connect Instagram button.

---

## 15. AI: Gemini, LangGraph, LangChain

### Gemini (Google's AI)
All AI goes through Google's **Gemini API** (`GEMINI_API_KEY`). The models are set in docker-compose:

| Kind | Setting | Used for |
|---|---|---|
| Text | `GEMINI_MODEL` (`gemini-3.8-flash`) | Captions, brand profile, strategy, competitor insights |
| Vision | same model, with photos or video attached | Looking at your Instagram photos; watching reel clips |
| Images | `GEMINI_IMAGE_MODEL` (Nano Banana family) | Post pictures |
| Voice | `GEMINI_TTS_MODEL` | AI reel narration |
| Embeddings | `gemini-embedding-001`, 768 numbers | Document search, competitor similarity |
| Google Search grounding | `web_search=True` | Finding competitors and news |

- [ai/llm/provider.py](../../backend/app/ai/llm/provider.py): `GeminiLLM` calls `generateContent` with a separate **system instruction** and a **JSON schema**, so the answer always comes back in the exact shape the code expects (**structured output**).
- **One interface, swappable providers**: the rest of the code only knows `LLM`. Tests use `FakeLLM` (canned answers, no internet, no cost). Another provider could be added without touching the features (`docs/adr/0004-llm-provider.md`).
- Busy errors are retried up to 4 times. Each run is capped at 25 text calls and 200,000 tokens, so a bug can't run up a big bill.

**Why Gemini?** One key covers text, vision (photos *and* video), images, voice, embeddings and Google Search, and it's cheap. (Anthropic's key still exists as a setting.)

### LangGraph: the agent workflows
**In general:** LangGraph builds AI programs as a **graph**: boxes (**nodes**) joined by arrows (**edges**), with a shared **state** passed between them. It can **pause** and **resume**.

**In CreatorFlow:** each feature is a graph:
- **Content:** `supervisor → brand_intelligence → (content_strategy) → content_creation → validation ⟲ → save_drafts → creative_asset → human_approval ⏸ → calendar`
- **Onboarding:** 8 nodes, with a pause for your questions and your confirmation
- **Competitors, insights, brand update** each have their own graph

Files: `ai/agents/graph.py`, `nodes.py`, `onboarding.py`, `competitors.py`, `insights.py`, `runner.py`.

- **Checkpointer (`langgraph-checkpoint-postgres`)**: after every node, the state is saved in Postgres. So a run can:
  - **pause** with `interrupt()` (waiting for approval or your answers) and continue days later,
  - **survive a crash**: the worker restarts and continues from the last checkpoint (`runner.py`).
- Every step is recorded (`recorded()`), so the **Agent activity** page shows what each node did, how long it took, and the tokens and cost.

### LangChain
Only small parts are used: the text splitter and the `Document`/`Retriever` shapes for document search (section 16). The project uses its own pgvector table instead of LangChain's store, so the workspace filter is always applied.

### Guardrails (safety checks), `ai/guardrails/`
- `injection.py`: spots text in documents or websites that tries to give the AI orders ("ignore your instructions…").
- `content_checks.py`: brand rules (banned words, length, hashtags…).
- `originality.py`: makes sure ideas aren't copied word for word from competitors.

---

## 16. Documents and search (RAG)

**RAG** = Retrieval-Augmented Generation: before the AI writes, find the most useful pieces of **your** documents and give them to it, so the result matches your real brand facts.

File: [ai/rag/pipeline.py](../../backend/app/ai/rag/pipeline.py).

```
Upload (max 10 MB): PDF / DOCX / TXT / MD
   extract.py   checks the real file type from its first bytes ("magic bytes"), not the name
   PyMuPDF      reads PDFs (one piece per page)      python-docx reads Word files
   split        RecursiveCharacterTextSplitter: 300 WORDS per chunk, 50 words overlap
   embed        Gemini embedding → 768 numbers per chunk
   save         pgvector table, tagged with workspace + brand
Later, when writing a post:
   your topic → embedding → the 6 closest chunks (same workspace + brand only)
   → given to the AI as "brand knowledge"
```

- **Why overlap?** So a sentence cut at a chunk's edge still appears whole in one of the two chunks.
- **Offline:** without a key, a "hashing embedder" makes fake but consistent vectors, so tests and offline work don't break.

---

## 17. Pictures: Gemini images and Pillow

- [ai/images/provider.py](../../backend/app/ai/images/provider.py): `GeminiImageModel` makes the picture. It can take a **reference photo** (your real product) and put it into a new scene.
- [ai/images/compose.py](../../backend/app/ai/images/compose.py) uses **Pillow** (the Python image library) for things AI does badly:
  - exact sizes (4:5 = 1080×1350, and so on),
  - your **real logo** (AI garbles logos),
  - readable slide text in your brand font and colours (AI garbles words).
- `creative.py`: plans the picture and carousels (up to 10 slides).

---

## 18. Video: ffmpeg, Pexels, AI voices

| Tool | In general | In CreatorFlow |
|---|---|---|
| **ffmpeg** | The standard free program to cut, join, convert and add text to video and audio | The Reel editor: previews, thumbnails, final render ([video/render.py](../../backend/app/video/render.py)) |
| **ffprobe** | Comes with ffmpeg; reads a video's length, size, frame rate, rotation, HDR | [video/probe.py](../../backend/app/video/probe.py) |
| **Pexels API** | Free stock photos and videos | AI reel scenes ([ai/stock.py](../../backend/app/ai/stock.py), `PEXELS_API_KEY`) |
| **Gemini TTS** | Text-to-speech | AI reel voice ([ai/tts.py](../../backend/app/ai/tts.py)); it returns raw sound, which ffmpeg turns into M4A |

**How a render works (2 steps, to save memory on a small laptop):**
1. Each piece is cut, sped up, turned upright, converted from HDR, and framed to **1080×1920 at 30 fps**.
2. The pieces are joined, coloured, given the hook text and subtitles plus cleaned-up audio, and saved as **H.264 + AAC** with `faststart` (so it starts playing before it has fully downloaded).

The **edit list** ([video/edit.py](../../backend/app/video/edit.py)) is one JSON object with all your edits. The browser plays it live using CSS filters, and the worker turns the **same** JSON into the ffmpeg command, so the preview and the final video match.

A **Redis lock** makes sure only one render runs at a time (memory again).

---

## 19. The frontend: React and friends

| Tool | In general | In CreatorFlow |
|---|---|---|
| **React 19** | Builds the page from components | Everything in `frontend/src/` |
| **TypeScript** | JavaScript with types, so mistakes are found before running | All `.ts` / `.tsx` files |
| **Vite** | Dev server with instant reload, plus the production build | `npm run dev` / `vite build`. On Windows + Docker it checks for file changes once a second (`VITE_USE_POLLING`), because file-change events don't cross into Docker there. |
| **React Router 7** | Which page shows for which URL | [app/router.tsx](../../frontend/src/app/router.tsx) |
| **TanStack React Query** | Loads server data, caches it, refreshes it, shows loading and error states | [lib/queries.ts](../../frontend/src/lib/queries.ts): every `useXxx()` hook |
| **zustand** | A tiny global store | The current workspace (`cf-workspace`) in `app/workspace.ts` |
| **Tailwind CSS 4** | Styling with small classes (`p-4 text-sm`) instead of CSS files | Everywhere; `cn.ts` + `tailwind-merge` + `clsx` combine classes |
| **Radix UI** | Accessible building blocks (dialogs, dropdowns, tabs) without styling | Pop-ups, menus, tabs |
| **lucide-react** | Icons | All icons |
| **sonner** | Small pop-up messages ("toasts") | "Saved", "Failed" messages |
| **react-hook-form + zod** | Forms, with checks on what you type | Signup, brand forms… (`lib/formErrors.ts` shows server errors on the right field) |
| **recharts** | Charts | Analytics page |
| **Fontsource** | Fonts bundled with the app (no Google Fonts call) | Inter, Bricolage Grotesque |
| **openapi-typescript** | Makes TypeScript types from the backend's API description | `npm run gen:api` → `openapi.json` → [lib/api-schema.d.ts](../../frontend/src/lib/api-schema.d.ts), so the frontend's types always match the backend |
| **MSW (Mock Service Worker)** | A fake API that runs in the browser | `VITE_USE_MOCKS=true` runs the site without a backend (`src/mocks/`). It's also used in tests. (It's also why push is off in mock mode: a page can only have one service worker.) |

Pages live in `src/features/` (`agents`, `analytics`, `approvals`, `auth`, `brand`, `calendar`, `campaigns`, `changes`, `competitors`, `content`, `library`, `onboarding`, `overview`, `reels`, `settings`, `studio`).

---

## 20. Tests and code quality tools

| Backend | What it does |
|---|---|
| **pytest** + **pytest-asyncio** | Runs tests (35 files in `backend/tests/`), including async ones |
| **pytest-cov** | Shows which lines the tests ran (coverage) |
| **asgi-lifespan** | Starts the FastAPI app inside tests |
| **fpdf2** | Makes small PDFs in tests (to test uploads) |
| **ruff** | Very fast linter + formatter (style, bugs, security rules `S`) |
| **mypy (strict)** | Checks Python types |
| **pre-commit** | Runs checks before each commit |

| Frontend | What it does |
|---|---|
| **Vitest** | Runs tests (like Jest, built for Vite) |
| **Testing Library** + **jsdom** | Renders components in a fake browser and clicks them like a user |
| **oxlint** | Very fast linter |
| **Prettier** | Formats code |
| **tsc** | TypeScript type check (`npm run typecheck`) |

The **fake** versions (`FakeLLM`, `FakeImageModel`, `FakeTTS`, `MemoryStore`, `MemoryMailer`, `MemoryEventBus`, `MemoryLimiter`) exist so tests run with **no internet, no keys and no cost**.

---

## 21. The .env file: every setting

The file `.env` (in the project root) holds your real settings and secrets. **It is never committed.** `.env.example` shows the names without real values.

| Group | Settings | Notes |
|---|---|---|
| App | `APP_ENV`, `LOG_LEVEL`, `CORS_ORIGINS` | |
| Login | `JWT_SECRET`, `ACCESS_TOKEN_TTL_MIN` (15), `REFRESH_TOKEN_TTL_DAYS` (7) | ⚠️ never change `JWT_SECRET` once set |
| Database | `POSTGRES_USER/PASSWORD/DB`, `DATABASE_URL` | |
| Redis | `REDIS_URL` | |
| Storage | `S3_ENDPOINT_URL`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` | must match `infra/seaweedfs/s3.json` |
| AI | `LLM_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_IMAGE_MODEL`, `EMBEDDING_PROVIDER` | |
| AI reels | `AI_REEL_ENABLED` (off by default), `AI_REEL_MONTHLY_LIMIT`, `GEMINI_TTS_MODEL`, `PEXELS_API_KEY` | |
| Email | `EMAIL_PROVIDER`, `SMTP_HOST/PORT/USERNAME/PASSWORD`, `EMAIL_FROM`, `APP_BASE_URL` | empty password → Mailpit |
| Frontend | `VITE_API_BASE_URL`, `VITE_USE_MOCKS` | |
| Tunnel | `NGROK_AUTHTOKEN`, `NGROK_DOMAIN`, `COMPOSE_PROFILES=tunnel` | |
| Posting | `PUBLISH_MODE`, `MORNING_REMINDER_HOUR` | |
| Instagram | `META_APP_ID`, `META_APP_SECRET`, `META_LOGIN_CONFIG_ID`, `PUBLIC_BASE_URL` | |
| Phone push | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | keep the private key secret |

---

## 22. Ports cheat sheet

| Address | What |
|---|---|
| http://localhost:5173 | The app (dev) |
| http://localhost:8000/docs | The API's automatic docs (FastAPI) |
| http://localhost:8088 | The built app (tunnel mode, same as the phone sees) |
| https://`NGROK_DOMAIN` | The app from the internet / phone |
| http://localhost:8025 | Mailpit inbox (test emails) |
| localhost:55432 | Postgres (for a database tool like DBeaver) |
| localhost:6379 | Redis |
| localhost:9000 | SeaweedFS S3 |

---

## 23. Words to know

| Word | Meaning |
|---|---|
| **API** | The list of URLs the frontend calls to get or change data |
| **Endpoint** | One of those URLs, e.g. `POST /api/v1/content` |
| **Container / image** | A running sealed program / the recipe for it (Docker) |
| **Volume** | A Docker folder that survives restarts (database data) |
| **Migration** | A script that changes the database tables (Alembic) |
| **Queue / job / worker** | A to-do list / one to-do item / the program that does them |
| **Cron** | "Run this at a fixed time" (every minute, 03:30 daily…) |
| **SSE** | The server keeps sending updates over one open connection |
| **Object storage / bucket** | A place for files / one named folder in it |
| **Hash** | A one-way fingerprint of data; you can't turn it back |
| **HMAC / signature** | A fingerprint made with a secret key: proves "we made this, and nobody changed it" |
| **JWT** | A signed token that says who you are and until when |
| **OAuth** | "Log in with X" and give this app permission |
| **Tunnel** | A public address that forwards to your own computer |
| **Reverse proxy** | A server (nginx) that passes requests to another program |
| **HTTPS / certificate** | Encrypted web traffic / the proof the site is who it says |
| **Service worker** | A small script the browser keeps for a site, even when it's closed |
| **PWA** | A website that can be installed like an app (manifest + service worker) |
| **Web Push / VAPID** | Free notifications through the browser's push service / your server's push key pair |
| **LLM** | Large Language Model, the text AI (Gemini) |
| **Embedding / vector** | Text turned into numbers so "similar meaning" = "close numbers" |
| **RAG** | Find your relevant documents first, then let the AI write |
| **Agent / graph / node** | An AI program made of steps / the map of steps / one step |
| **Checkpoint** | A saved state of a run, so it can pause or survive a crash |
| **Structured output** | The AI must answer in an exact JSON shape |
| **Grounding** | The AI searches Google first and uses the pages it found |
| **Rate limit** | Max number of tries per minute |
| **Mock / fake** | A pretend version of a service, for tests |
