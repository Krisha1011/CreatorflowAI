# CreatorFlow: the main functions, explained

This is the reference for the **80 most important functions** in CreatorFlow. Each one has:

- **the real code**, copied straight from the file (the heading links to the exact line),
- **What it's for**: one or two sentences,
- **Input**: every parameter, its type, and what it means,
- **Output**: what it returns, plus any errors it raises or side effects (rows saved, jobs queued, events sent),
- **Step by step**: what the code does, with the real line numbers,
- **Used by**: who calls it, so you can follow the flow.

⭐ marks the 10 functions to learn first. If you understand those, you understand how every feature works.

## How to read it

1. Open the file the heading links to, next to this document.
2. Read **What it's for** and **Input/Output** first. That is the function's "contract": what goes in and what comes out.
3. Then read the code with **Step by step** beside it.
4. Follow **Used by** to see where it fits in the bigger picture.

A few words you will see often:

| Word | Meaning |
|---|---|
| `async def` / `await` | the function can wait (for the database, Instagram, Gemini) without blocking the whole server |
| `session` (`AsyncSession`) | the open connection to the database for this request or job |
| `workspace_id` | which workspace the data belongs to. Almost every query filters by it, so one customer never sees another's data |
| `AppError(code, ...)` | the app's standard error. The number is the HTTP status the browser gets (401 not logged in, 403 role not allowed, 404 not found, 409 conflict, 422 bad input) |
| `commit()` | save the changes to the database for real |
| enqueue / job | put work on the Redis queue so the **worker** does it in the background |
| node | one step of an AI agent (LangGraph). It gets the agent's state and returns `(changes, summary)` |
| hook (`useX`) | a React function the page uses to load or change data on the server |

These are the main functions, not every function in the code. The line-by-line chapters (`01-…`, `02-…`) cover each feature's smaller helpers too.

The code here was copied on 2026-12-22 and checked against the app again on 2026-12-27. If a file changes later, trust the file.

## Contents

| Section | Functions |
|---|---|
| [A. Request basics: every request goes through these](#a-request-basics-every-request-goes-through-these) | ⭐ `apiFetch`, `can`, `useJobEvents`, `get_session`, ⭐ `get_current_user`, ⭐ `get_workspace_ctx`, ⭐ `require_role`, `event_stream`, `get_store` |
| [B. Login and security](#b-login-and-security) | `signup`, `login`, `hash_password`, `create_access_token`, `decode_access_token`, `audit` |
| [C. Instagram](#c-instagram) | `make_state`, `read_state`, `connect_instagram`, `_fernet`, `encrypt`, `decrypt`, `check`, `publish`, `publish_reel`, `business_discovery` |
| [D. Brand and onboarding](#d-brand-and-onboarding) | `create_brand_with_defaults`, `update_brand`, `save_guidelines`, `suggest`, `safe_get`, `build_onboarding_graph` |
| [E. Brand documents (RAG)](#e-brand-documents-rag) | `upload`, `run_ingestion`, `split_documents`, `retrieve`, `answer_question` |
| [F. The AI engine and the content agent](#f-the-ai-engine-and-the-content-agent) | ⭐ `run_workflow`, ⭐ `recorded`, ⭐ `call_llm`, `check`, `find_injection`, ⭐ `validate_draft`, `copied`, `build_graph`, `supervisor`, `brand_intelligence`, `content_strategy`, `content_creation`, `validation`, `save_drafts`, `creative_asset`, `human_approval`, `calendar` |
| [G. Posts, campaigns and publishing](#g-posts-campaigns-and-publishing) | `request_generation`, `edit`, `request_revision`, ⭐ `transition`, `request_images`, `create_campaign`, `submit`, `decide`, ⭐ `publish_due`, `publish_now`, `remind_due`, `notify` |
| [H. Reels](#h-reels) | `start_editing`, `prepare`, `analyse`, `check_edit`, `render`, `_render`, `picture_plan`, `attach_to_content`, `write_script`, `build` |
| [I. Competitors](#i-competitors) | `start_discovery`, `find_candidates`, `verify_accounts`, `add` |
| [J. The worker (background jobs)](#j-the-worker-background-jobs) | `startup` |

---

## A. Request basics: every request goes through these

### ⭐ `apiFetch`  ·  [frontend/src/lib/api.ts:89](frontend/src/lib/api.ts:89)  (lines 89–98)

```ts
/** JSON request helper. Throws ApiError for non-2xx responses. */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await rawFetch(path, init)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null
    throw new ApiError(res.status, body)
  }
  if (res.status === 204) return undefined as T
  return withMediaUrls(await res.json()) as T
}
```

**What it's for:** This is the one helper the whole frontend uses to talk to the backend. It sends a request, turns an error reply into a JavaScript error, and gives back the JSON data.

**Input**

| Name | Type | What it is |
|---|---|---|
| `T` | type parameter | the shape of data you expect back (for example `Brand[]`); it is only for TypeScript, it is not checked at run time |
| `path` | `string` | the API path after `/api/v1`, for example `/brands` |
| `init` | `RequestInit` (optional) | normal `fetch` options: `method`, `body`, extra `headers`, `signal` |

**Output:** `Promise<T>` — the parsed JSON body. For a `204 No Content` reply it returns `undefined`. If the server answers with any status outside 200–299, it throws an `ApiError` that holds `status`, `code`, `message`, `details` and `traceId` from the backend's error body `{"error": {...}}` (the class is at lines 11–24). If the body cannot be read, `code` becomes `"http_error"`.

**Step by step**
1. (line 91) Calls `rawFetch` (lines 56–64). `rawFetch` adds the full address `http://.../api/v1` + `path`, and adds headers through `buildHeaders` (lines 44–54): `Content-Type: application/json`, `Authorization: Bearer <access token>` and `X-Workspace-ID: <current workspace>`. If the answer is `401` (not logged in) and the path is not under `/auth/`, it asks for a fresh token once and tries again.
2. (lines 92–95) If the reply is not OK, it tries to read the JSON error body (or uses `null` if that fails) and throws `new ApiError(status, body)`.
3. (line 96) If the status is `204`, there is no body, so it returns `undefined`.
4. (line 97) Otherwise it reads the JSON and passes it through `withMediaUrls` (lines 78–87). That walks every value and turns image paths like `/api/v1/media/...` into full backend addresses, so `<img>` tags load from the backend and not from the frontend server.

**Used by:** the `api.get / api.post / api.put / api.patch / api.delete` shortcuts in the same file (lines 100–112). Every React Query hook in `frontend/src/features/**` calls the backend through those shortcuts.

### `can`  ·  [frontend/src/lib/permissions.ts:46](frontend/src/lib/permissions.ts:46)  (lines 46–48)

```ts
export function can(role: Role | undefined | null, permission: Permission): boolean {
  return !!role && RULES[permission].includes(role)
}
```

**What it's for:** Answers "is a person with this role allowed to do this action?" so the screen can hide or disable buttons. It only shapes the UI; the backend checks the same rules again and answers `403` if someone tries anyway.

**Input**

| Name | Type | What it is |
|---|---|---|
| `role` | `Role \| undefined \| null` | the user's role in the current workspace: `'owner'`, `'editor'` or `'reviewer'`; may be empty while data is still loading |
| `permission` | `Permission` | the action name, for example `'brand.edit'`, `'content.review'`, `'team.manage'` (full list at lines 13–25) |

**Output:** `boolean` — `true` if allowed, `false` if not. It never throws.

**Step by step**
1. (line 47) `!!role` turns the role into true/false. If there is no role yet, the answer is `false`.
2. (line 47) Otherwise it looks up the permission in the `RULES` table (lines 27–44), which lists the roles allowed for each action, and checks if this role is in that list. For example `'brand.edit'` is `['owner']`, so only an owner gets `true`.

**Used by:** about 50 places in the UI, for example `features/settings/SettingsPage.tsx`, `features/approvals/ApprovalsPage.tsx`, `features/brand/BrandStudioPage.tsx`, `features/library/ContentLibraryPage.tsx`, `app/layout/navItems.ts` and `lib/flow.ts`.

### `useJobEvents`  ·  [frontend/src/lib/useJobEvents.ts:24](frontend/src/lib/useJobEvents.ts:24)  (lines 24–73)

```ts
/**
 * Subscribe to /workflows/runs/{id}/events (Server-Sent Events) for live agent progress.
 * Pass null to stay idle. The stream is aborted on unmount or when jobId changes; bump
 * `generation` to reconnect to the same run (e.g. after a paused run resumes).
 */
export function useJobEvents(jobId: string | null, generation = 0): JobStream {
  const [tracked, setTracked] = useState<Tracked | null>(null)

  useEffect(() => {
    if (!jobId) return
    const ctrl = new AbortController()
    const update = (fn: (t: Tracked) => Tracked) =>
      setTracked((prev) =>
        fn(
          prev?.jobId === jobId && prev.generation === generation
            ? prev
            : { jobId, generation, events: [], done: null, error: null, finished: false },
        ),
      )
    streamEvents(
      `/workflows/runs/${jobId}/events`,
      (e) =>
        update((t) => ({
          ...t,
          events: [...t.events, e],
          done: e.status === 'done' ? e : t.done,
        })),
      ctrl.signal,
    )
      .then(() => update((t) => ({ ...t, finished: true })))
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return
        update((t) => ({
          ...t,
          finished: true,
          error: err instanceof Error ? err : new Error('Stream failed'),
        }))
      })
    return () => ctrl.abort()
  }, [jobId, generation])

  if (!jobId) return IDLE
  if (tracked?.jobId !== jobId) return { ...IDLE, running: true }
  return {
    events: tracked.events,
    done: tracked.done,
    error: tracked.error,
    running: !tracked.finished,
  }
}
```

**What it's for:** A React hook (a reusable function that keeps state inside a component) that listens to the live progress of an AI agent run. It opens a Server-Sent Events stream (SSE = the server keeps one HTTP reply open and pushes small messages down it) and collects each message into a list the page can show.

**Input**

| Name | Type | What it is |
|---|---|---|
| `jobId` | `string \| null` | the id of the run to watch; `null` means "do not listen" |
| `generation` | `number` (default `0`) | a counter; when the page increases it, the hook reconnects to the same run (for example after a paused run continues) |

**Output:** `JobStream` (lines 5–11) — `{ events, done, error, running }`. `events` is every `JobEvent` received so far, `done` is the event whose status is `'done'` (or `null`), `error` is the stream error (or `null`), `running` is `true` while the stream is still open. It does not throw; errors go into `error`.

**Step by step**
1. (line 30) Keeps a state value `tracked` with the events for the run being watched.
2. (lines 32–33) Inside `useEffect` (code React runs after drawing, and again when `jobId` or `generation` change), it stops at once if there is no `jobId`.
3. (line 34) Makes an `AbortController`, a switch that can cancel the network request later.
4. (lines 35–42) Defines a small `update` helper. If the saved state belongs to another run or generation, it starts again from an empty list, so old events never mix with new ones.
5. (lines 43–52) Calls `streamEvents` (in `lib/api.ts`, line 179) on `/workflows/runs/{jobId}/events`. For every message it adds the event to `events`, and if the status is `'done'` it also stores it in `done`.
6. (line 53) When the stream ends normally, it marks `finished: true`.
7. (lines 54–61) When the stream fails, it marks `finished: true` and saves the error, unless the failure happened because the hook itself cancelled it.
8. (line 62) The cleanup function cancels the stream when the component closes or before it reconnects.
9. (lines 65–72) Builds the answer: idle when there is no `jobId`; "running, no events yet" while the first state has not arrived; otherwise the saved events, `done`, `error`, and `running = !finished`.

**Used by:** `features/studio/StudioPage.tsx` (line 266), `features/content/ReviseWithAI.tsx` (line 27) and `features/onboarding/OnboardingPage.tsx` (line 153, the only one that passes `generation`).

### `get_session`  ·  [backend/app/core/db.py:35](backend/app/core/db.py:35)  (lines 35–38)

```python
async def get_session() -> AsyncIterator[AsyncSession]:
    """FastAPI dependency: one session per request."""
    async with get_sessionmaker()() as session:
        yield session
```

**What it's for:** Gives each API request its own database session (a "session" is one conversation with the database: you read, add and change rows, then commit). FastAPI calls it automatically for any endpoint that asks for `SessionDep`.

**Input:** None

**Output:** `AsyncIterator[AsyncSession]` — it `yield`s one `AsyncSession`. After the request finishes, FastAPI comes back to the function and the `async with` block closes the session. Changes that were not committed are thrown away.

**Step by step**
1. (line 37) `get_sessionmaker()` (lines 30–32) returns a cached session factory tied to the database engine (lines 20–27). Calling it with `()` makes a new session.
2. (line 38) `yield session` hands it to the endpoint. FastAPI waits here until the request is done, then the `async with` closes the session.

**Used by:** `backend/app/api/deps.py` line 19, where `SessionDep = Annotated[AsyncSession, Depends(get_session)]`. Every router that has a `session: SessionDep` parameter uses it (for example `modules/auth/router.py`, `modules/brands/router.py`, `modules/content/router.py`, `modules/integrations/router.py`). Background jobs do not use it; they call `get_sessionmaker()()` directly.

### ⭐ `get_current_user`  ·  [backend/app/api/deps.py:24](backend/app/api/deps.py:24)  (lines 24–32)

```python
async def get_current_user(
    session: SessionDep,
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> User:
    user_id = decode_access_token(creds.credentials) if creds else None
    user = await session.get(User, user_id) if user_id else None
    if not user or not user.is_active:
        raise AppError(401, "unauthorized", "Not authenticated")
    return user
```

**What it's for:** Finds out who is calling the API. It reads the login token from the `Authorization: Bearer ...` header and loads that user from the database. If anything is wrong, the request stops with "not logged in".

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `SessionDep` (an `AsyncSession`) | the database connection for this request, from `get_session` |
| `creds` | `HTTPAuthorizationCredentials \| None` | the token from the `Authorization: Bearer <token>` header, read by `HTTPBearer(auto_error=False)` (line 21); `None` if the header is missing |

**Output:** `User` — the logged-in user's database row. Raises `AppError 401 "unauthorized"` ("Not authenticated") when the header is missing, the token is bad or expired, the user does not exist, or the user is not active.

**Step by step**
1. (line 28) If there is a token, `decode_access_token` checks its signature and expiry and returns the user id; otherwise `user_id` is `None`.
2. (line 29) If there is a user id, loads that `User` row from the database by its primary key.
3. (lines 30–31) If there is no user, or `user.is_active` is false, raises the 401 error.
4. (line 32) Returns the user.

**Used by:** `CurrentUser` (line 35). That is used by `get_workspace_ctx` (so by nearly every workspace endpoint), and directly by `modules/auth/router.py` (`me`, `update_me`, password change) and `modules/workspaces/router.py` (`my_workspaces`, `accept_invitation`).

### ⭐ `get_workspace_ctx`  ·  [backend/app/api/deps.py:51](backend/app/api/deps.py:51)  (lines 51–76)

```python
async def get_workspace_ctx(
    session: SessionDep,
    user: CurrentUser,
    x_workspace_id: Annotated[str | None, Header()] = None,
) -> WorkspaceCtx:
    """Resolve X-Workspace-ID (or the user's first workspace).

    A workspace the caller doesn't belong to is a 404, never a 403 (ADR 0002).
    """
    stmt = (
        select(Workspace, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user.id)
    )
    if x_workspace_id:
        try:
            ws_id = uuid.UUID(x_workspace_id)
        except ValueError:
            raise AppError(404, "not_found", "Workspace not found") from None
        stmt = stmt.where(Workspace.id == ws_id)
    else:
        stmt = stmt.order_by(WorkspaceMember.created_at).limit(1)
    row = (await session.execute(stmt)).first()
    if not row:
        raise AppError(404, "not_found", "Workspace not found")
    return WorkspaceCtx(user=user, workspace=row[0], role=row[1])
```

**What it's for:** Decides which workspace this request is about, and what role (owner, editor or reviewer) the caller has in it. It reads the `X-Workspace-ID` header that the frontend adds to every request, and checks the `workspace_members` table to see if the user belongs to that workspace.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `SessionDep` (an `AsyncSession`) | the database connection for this request |
| `user` | `CurrentUser` (a `User`) | the logged-in user, from `get_current_user` |
| `x_workspace_id` | `str \| None` | the value of the `X-Workspace-ID` header (FastAPI turns the parameter name into the header name); `None` if the header is missing |

**Output:** `WorkspaceCtx` (lines 38–48) — a small frozen object with `user`, `workspace` and `role`, plus a `workspace_id` shortcut. Raises `AppError 404 "not_found"` ("Workspace not found") when the header is not a valid UUID, or the user is not a member of that workspace, or the user has no workspace at all. It answers 404 and not 403 on purpose, so outsiders cannot even learn that a workspace exists (the docstring cites ADR 0002).

**Step by step**
1. (lines 60–64) Builds a query: take `Workspace` together with `WorkspaceMember.role`, join the two tables on workspace id, and keep only rows where the member is this user. The role comes from this membership row; that is how the server knows if the caller is owner, editor or reviewer.
2. (lines 65–69) If the header is present, turns it into a UUID. If it is not a valid UUID, raises 404.
3. (line 70) Adds "and the workspace id equals the header value" to the query.
4. (lines 71–72) If there is no header, sorts the user's memberships by when they joined and takes only the first one (their oldest workspace).
5. (line 73) Runs the query and takes the first row.
6. (lines 74–75) No row means the user is not a member, so raises 404.
7. (line 76) Returns `WorkspaceCtx` with the user, the workspace row and the role.

**Used by:** `Ctx` (line 79) and `require_role` (line 87). Almost every workspace endpoint has a `ctx: Ctx` parameter, for example in `modules/brands/router.py`, `modules/content/router.py`, `modules/integrations/router.py`, `modules/workflows/router.py` and `modules/jobs/router.py`.

### ⭐ `require_role`  ·  [backend/app/api/deps.py:82](backend/app/api/deps.py:82)  (lines 82–92)

```python
def require_role(
    allowed: frozenset[Role], message: str = "Your role can't do this"
) -> Callable[[WorkspaceCtx], Coroutine[Any, Any, WorkspaceCtx]]:
    """Dependency factory: 403 unless the caller's role is in `allowed`."""

    async def check(ctx: Ctx) -> WorkspaceCtx:
        if ctx.role not in allowed:
            raise AppError(403, "forbidden", message)
        return ctx

    return check
```

**What it's for:** Makes a "role guard" for endpoints. You tell it which roles are allowed, and it gives back a check function that FastAPI runs before the endpoint. A function that builds another function like this is called a "factory".

**Input**

| Name | Type | What it is |
|---|---|---|
| `allowed` | `frozenset[Role]` | the roles that may pass; usually one of the sets in `modules/workspaces/models.py`: `OWNER_ONLY`, `CAN_EDIT` (owner, editor), `CAN_REVIEW` (owner, reviewer), `CAN_EDIT_CONTENT` (all three) |
| `message` | `str` (default `"Your role can't do this"`) | the error text shown when the role is not allowed |

**Output:** a function `check(ctx) -> WorkspaceCtx` (an async function). When FastAPI runs `check`, it returns the same `WorkspaceCtx` if the role is allowed, or raises `AppError 403 "forbidden"` with `message` if not.

**Step by step**
1. (line 87) Defines the inner `check` function. Its `ctx: Ctx` parameter makes FastAPI first run `get_workspace_ctx`, so the user is logged in and is a member before the role is checked.
2. (lines 88–89) If `ctx.role` is not in `allowed`, raises the 403 error.
3. (line 90) Otherwise returns `ctx`, so the endpoint can still use the user, workspace and role.
4. (line 92) Returns `check` itself (it does not call it); FastAPI calls it on each request.

**Used by:** role aliases at the top of many routers, for example `modules/integrations/router.py` line 26 (`OWNER_ONLY`, "Only owners connect and post to social accounts"), `modules/content/router.py` lines 29–36 and 89, `modules/workflows/router.py` lines 27–30, `modules/workspaces/router.py` lines 27–31, `modules/brands/router.py`, `modules/campaigns/router.py`, `modules/reels/router.py`.

### `event_stream`  ·  [backend/app/core/sse.py:21](backend/app/core/sse.py:21)  (lines 21–49)

```python
def event_stream(key: str, fallback: Fallback) -> StreamingResponse:
    """Each message is `data: {run_id, node, status, message, ts, ...}`.

    The stream ends after a terminal event. When no events arrive (they expired, or
    the work finished long ago), `fallback` answers from the database row instead.
    """

    async def stream() -> AsyncIterator[str]:
        bus = get_bus()
        after, started = "0", time.monotonic()
        while time.monotonic() - started < STREAM_MAX_S:
            items = await bus.read(key, after, block_ms=10_000)
            for entry_id, evt in items:
                after = entry_id
                yield _sse(evt)
                if evt.get("node") == "end" and evt.get("status") in TERMINAL:
                    return
            if not items:
                final = await fallback()
                if final is not None:
                    yield _sse(final)
                    return
                yield ": keepalive\n\n"

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
```

**What it's for:** Builds the live progress stream (Server-Sent Events) for a background job or an AI agent run. It first replays every event already saved, then waits for new ones, and closes the stream when the work is finished.

**Input**

| Name | Type | What it is |
|---|---|---|
| `key` | `str` | the id of the job or run, as text; the events are stored under this key in the event bus (Redis streams; a memory version is used in tests) |
| `fallback` | `Fallback` = `Callable[[], Awaitable[dict \| None]]` (line 14) | an async function that looks at the database row and returns a final "end" event if the work is already finished, or `None` if it is still going |

**Output:** `StreamingResponse` — an HTTP reply that stays open with type `text/event-stream`. Each message is `data: {json}` plus a blank line (made by `_sse`, lines 17–18). Headers turn off caching and proxy buffering (`X-Accel-Buffering: no`) so messages arrive at once. It raises nothing itself.

**Step by step**
1. (lines 29–30) Gets the event bus (`get_bus`, in `core/events.py`) and starts reading from the very beginning (`after = "0"`), and notes the start time.
2. (line 31) Loops for at most `STREAM_MAX_S` = 180 seconds (line 12). After that the stream just ends and the browser can reconnect.
3. (line 32) Asks the bus for events after the last one seen, waiting up to 10 seconds for something new.
4. (lines 33–37) Sends each event to the browser and remembers its id. If an event is `node == "end"` with a status in `TERMINAL` (`done`, `failed`, `awaiting_approval`, from `core/events.py` line 20), it stops.
5. (lines 38–42) If nothing came in 10 seconds, it calls `fallback()`. If the database says the work is already finished (for example the events expired from Redis), it sends that final event and stops.
6. (line 43) Otherwise it sends `": keepalive"`, a comment line that keeps the connection alive but that the browser ignores.
7. (lines 45–49) Wraps the generator in a `StreamingResponse` and returns it.

**Used by:** `modules/workflows/router.py` `run_events` (line 108, the `/workflows/runs/{run_id}/events` endpoint) and `modules/jobs/router.py` `job_events` (line 64, `/jobs/{job_id}/events`). On the frontend, `useJobEvents` reads it.

### `get_store`  ·  [backend/app/core/storage.py:166](backend/app/core/storage.py:166)  (lines 166–167)

```python
def get_store() -> ObjectStore:
    return _override or _default_store()
```

**What it's for:** Gives back the file storage the app uses to save and read files (images, videos, brand documents). In normal running this is S3-style storage (SeaweedFS locally, any S3 service when deployed). Tests can swap in a fake one.

**Input:** None

**Output:** `ObjectStore` — an object with `put`, `get`, `delete`, `listing`, `put_file`, `download`, `size` and `get_range` methods (the `ObjectStore` protocol at lines 19–33). It raises nothing itself.

**Step by step**
1. (line 167) If a test has set a replacement with `set_store` (lines 155–158), it returns that `_override`.
2. (line 167) Otherwise it returns `_default_store()` (lines 161–163), which creates one `S3Store` the first time and then reuses it (`@lru_cache` remembers the result).

**Used by:** about 40 places, for example `modules/media/service.py`, `modules/media/router.py`, `modules/content/service.py`, `modules/knowledge/service.py`, `modules/reels/service.py`, `modules/reels/jobs.py`, `modules/reels/ai_service.py`, `ai/images/creative.py` and `modules/competitors/pictures.py`.

---

## B. Login and security

### `signup`  ·  [backend/app/modules/auth/service.py:49](backend/app/modules/auth/service.py:49)  (lines 49–88)

```python
async def signup(session: AsyncSession, data: SignupIn) -> LoginOut:
    """Create a user, then either join the inviting workspace (invite_token) or create
    their own workspace (owner) with a first brand and default guidelines."""
    email = data.email.lower()
    exists = await session.scalar(select(User.id).where(func.lower(User.email) == email))
    if exists:
        raise AppError(
            409, "email_taken", "An account with this email already exists", {"field": "email"}
        )
    user = User(email=email, name=data.name.strip(), password_hash=hash_password(data.password))
    session.add(user)
    try:
        await session.flush()
    except IntegrityError:  # concurrent signup with the same email
        await session.rollback()
        raise AppError(409, "email_taken", "An account with this email already exists") from None
    if data.invite_token:
        # Validates expiry and that the invite was sent to this email; raises otherwise
        # (the whole signup rolls back, so no orphan account is left behind).
        ws = await invitations.join(session, user, data.invite_token)
    else:
        name = (data.workspace_name or "").strip()
        ws = await ws_service.create_workspace(session, owner=user, name=name)
        brand = await brand_service.create_brand_with_defaults(
            session, workspace_id=ws.id, actor_id=user.id, name=name
        )
        from app.modules.onboarding.service import begin

        await begin(session, ws.id, user.id, brand.id)
    audit(
        session,
        actor_id=user.id,
        workspace_id=ws.id,
        action="signup",
        entity="user",
        entity_id=user.id,
    )
    out = await _issue(session, user)
    await session.commit()
    return out
```

**What it's for:** Creates a new account. A normal signup also creates the person's own workspace (they become its owner), a first brand with default rules, and an onboarding session. A signup with an invite link instead adds the person to the workspace that invited them. At the end the person is logged in.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `data` | `SignupIn` (`modules/auth/schemas.py` line 45) | the form: `name` (1–120 chars), `email`, `password` (8–128 chars and must pass the strength check), `workspace_name` (optional), `invite_token` (optional). A validator (schemas lines 60–64) demands a `workspace_name` unless there is an `invite_token`. |

**Output:** `LoginOut` — `access_token` (a short-lived JWT login token), `refresh_token` (a long-lived token used to get new access tokens), `token_type: "bearer"` and `user` (the new user's public data). Raises `AppError 409 "email_taken"` if the email is already used. With an invite token, `invitations.join` can raise `AppError 404 "invitation_not_found"`, `AppError 410 "invitation_accepted" / "invitation_revoked" / "invitation_expired"` or `403 "invitation_email_mismatch"`. Side effects (all saved in one commit): a `users` row, a `workspaces` row + `workspace_members` row with role owner (or a membership from the invite), a brand with default guidelines, an `onboarding_sessions` row, audit rows, and a `refresh_tokens` row.

**Step by step**
1. (lines 52–57) Makes the email lowercase and checks if any user already has it (ignoring case). If yes, raises 409 and points at the `email` field.
2. (line 58) Builds a new `User`. The password is never stored; only its hash is stored (`hash_password`, hash = a one-way scramble that cannot be turned back into the password).
3. (lines 59–64) Adds the user and calls `flush` (sends the insert to the database now, so the user gets an id, without committing yet). If two people sign up with the same email at the same moment, the database's unique rule fails here; it rolls back and raises the same 409.
4. (lines 65–68) If there is an `invite_token`, calls `invitations.join`. It checks the invite is still pending and was sent to this email, adds the membership with the invited role, and returns that workspace. If it raises, nothing is committed, so no half-made account is left.
5. (lines 69–71) Otherwise it takes the trimmed `workspace_name` and calls `ws_service.create_workspace`, which makes the workspace and an owner membership for this user. This is where the person's workspace id is created and saved.
6. (lines 72–74) Creates the first brand in that workspace with default guidelines, using the same name.
7. (lines 75–77) Calls onboarding `begin`, which adds an onboarding row with status `"answering"` so the Home page can offer to continue setup.
8. (lines 78–85) Adds an audit row: "this user did `signup`".
9. (line 86) `_issue` (lines 33–46) makes a new refresh token, stores only its SHA-256 hash in `refresh_tokens` (valid `refresh_token_ttl_days` = 7 days by default), and creates the access token.
10. (lines 87–88) Commits everything in one go and returns the tokens and user.

**Used by:** `modules/auth/router.py` `signup` (line 26), the `POST /auth/signup` endpoint (answers `201`, rate limited).

### `login`  ·  [backend/app/modules/auth/service.py:91](backend/app/modules/auth/service.py:91)  (lines 91–100)

```python
async def login(session: AsyncSession, email: str, password: str) -> LoginOut:
    user = await session.scalar(select(User).where(func.lower(User.email) == email.lower()))
    # Always run a hash verification so response time doesn't reveal whether the email exists.
    valid = verify_password(password, user.password_hash if user else DUMMY_HASH)
    if not user or not valid or not user.is_active:
        raise AppError(401, "invalid_credentials", "Email or password is incorrect")
    user.last_login_at = datetime.now(UTC)
    out = await _issue(session, user)
    await session.commit()
    return out
```

**What it's for:** Logs a person in with email and password, and gives back new tokens.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `email` | `str` | the email typed in the login form |
| `password` | `str` | the password typed in the login form |

**Output:** `LoginOut` — `access_token`, `refresh_token`, `token_type: "bearer"` and `user`. Raises `AppError 401 "invalid_credentials"` ("Email or password is incorrect") if the email is unknown, the password is wrong, or the account is not active. The message is the same in all three cases, so nobody can learn which emails have accounts. Side effects: updates `users.last_login_at` and saves a new `refresh_tokens` row.

**Step by step**
1. (line 92) Looks up the user by email, ignoring upper/lower case.
2. (lines 93–94) Always checks a password hash, even when no user was found. Then it checks against `DUMMY_HASH` (a real hash of random text, `core/security.py` line 31). This makes the answer take the same time either way, so the time does not reveal whether the email exists.
3. (lines 95–96) If there is no user, the password is wrong, or the user is inactive, raises 401.
4. (line 97) Saves the login time.
5. (lines 98–100) `_issue` (lines 33–46) creates the access token and a new refresh token (only its hash is stored). Then it commits and returns.

**Used by:** `modules/auth/router.py` `login` (line 31), the `POST /auth/login` endpoint (rate limited).

### `hash_password`  ·  [backend/app/core/security.py:18](backend/app/core/security.py:18)  (lines 18–19)

```python
def hash_password(password: str) -> str:
    return _hasher.hash(password)
```

**What it's for:** Turns a password into a hash (a one-way scramble) so the real password is never stored. It uses Argon2, a slow algorithm made for passwords, which makes guessing very expensive.

**Input**

| Name | Type | What it is |
|---|---|---|
| `password` | `str` | the plain password the person typed |

**Output:** `str` — the Argon2 hash text (it starts with `$argon2id$...` and includes a random salt, so the same password gives a different hash each time). This is what goes into `users.password_hash`. Raises nothing in normal use.

**Step by step**
1. (line 19) Calls `_hasher.hash(password)`, where `_hasher` is one shared `argon2.PasswordHasher()` with default settings (line 15). To check a password later, `verify_password` (lines 22–26) is used, never a second hash compare.

**Used by:** `modules/auth/service.py` `signup` (line 58), `confirm_password_reset` (line 218) and `change_password` (line 239); also `core/security.py` line 31 to make `DUMMY_HASH`.

### `create_access_token`  ·  [backend/app/core/security.py:34](backend/app/core/security.py:34)  (lines 34–44)

```python
def create_access_token(user_id: uuid.UUID) -> str:
    s = get_settings()
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "type": "access",
        "iat": now,
        "exp": now + timedelta(minutes=s.access_token_ttl_min),
        "jti": uuid.uuid4().hex,
    }
    return jwt.encode(payload, s.jwt_secret, algorithm=s.jwt_algorithm)
```

**What it's for:** Makes the short-lived login token (a JWT) that the frontend sends as `Authorization: Bearer <token>` on every request. A JWT (JSON Web Token) is a small piece of JSON plus a signature; the server can check the signature later to be sure nobody changed it.

**Input**

| Name | Type | What it is |
|---|---|---|
| `user_id` | `uuid.UUID` | the id of the user who is logging in |

**Output:** `str` — the signed token text. Raises nothing in normal use.

**Step by step**
1. (lines 35–36) Reads the settings and the current time in UTC.
2. (lines 37–43) Builds the token content: `sub` = the user id (the "subject"), `type` = `"access"`, `iat` = issued at, `exp` = expiry time, now + `access_token_ttl_min` (15 minutes by default, `core/config.py` line 25), and `jti` = a random unique id for this token.
3. (line 44) Signs it with the secret `jwt_secret` and the algorithm `jwt_algorithm` (`HS256` by default) and returns the text. Anyone with the token can read its content, but only the server (which knows the secret) can make a valid one.

**Used by:** `modules/auth/service.py` `_issue` (line 43), which runs after `signup`, `login` and `refresh`.

### `decode_access_token`  ·  [backend/app/core/security.py:47](backend/app/core/security.py:47)  (lines 47–59)

```python
def decode_access_token(token: str) -> uuid.UUID | None:
    """Return the user id for a valid, unexpired access token, else None."""
    s = get_settings()
    try:
        payload = jwt.decode(token, s.jwt_secret, algorithms=[s.jwt_algorithm])
    except jwt.PyJWTError:
        return None
    if payload.get("type") != "access":
        return None
    try:
        return uuid.UUID(str(payload["sub"]))
    except (KeyError, ValueError):
        return None
```

**What it's for:** Checks a login token from a request and, if it is good, tells you which user it belongs to. It is the opposite of `create_access_token`.

**Input**

| Name | Type | What it is |
|---|---|---|
| `token` | `str` | the token text from the `Authorization: Bearer ...` header |

**Output:** `uuid.UUID | None` — the user id if the token is valid, not expired and of type `"access"`; otherwise `None`. It never raises; the caller decides what to do with `None`.

**Step by step**
1. (lines 49–53) Reads the settings and asks the `jwt` library to decode the token with the secret. The library checks the signature and the `exp` time. If the token is forged, broken or expired, it raises `PyJWTError`, and the function returns `None`.
2. (lines 54–55) If the token's `type` is not `"access"`, returns `None`. This stops other signed tokens, like password reset tokens (type `"pwreset"`), from being used to log in.
3. (lines 56–59) Turns `sub` into a UUID and returns it. If `sub` is missing or not a valid UUID, returns `None`.

**Used by:** `backend/app/api/deps.py` `get_current_user` (line 28).

### `audit`  ·  [backend/app/core/audit.py:33](backend/app/core/audit.py:33)  (lines 33–54)

```python
def audit(
    session: AsyncSession,
    *,
    actor_id: uuid.UUID | None,
    workspace_id: uuid.UUID | None,
    action: str,
    entity: str,
    entity_id: uuid.UUID | None,
    diff: dict[str, Any] | None = None,
) -> None:
    """Add an audit row to the current transaction (committed with the change)."""
    session.add(
        AuditLog(
            actor_id=actor_id,
            workspace_id=workspace_id,
            action=action,
            entity=entity,
            entity_id=entity_id,
            diff=diff,
            trace_id=request_id_ctx.get(),
        )
    )
```

**What it's for:** Writes one line in the audit log: who did what, to which thing, in which workspace. The row is added to the same database transaction as the change, so it is saved only if the change is saved.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `actor_id` | `uuid.UUID \| None` | the user who did the action (`None` for system actions) |
| `workspace_id` | `uuid.UUID \| None` | the workspace it happened in |
| `action` | `str` | the verb, for example `"signup"`, `"create"`, `"connect"`, `"accept"` |
| `entity` | `str` | the kind of thing, for example `"user"`, `"workspace"`, `"social_account"` |
| `entity_id` | `uuid.UUID \| None` | the id of that thing, if any |
| `diff` | `dict[str, Any] \| None` (default `None`) | optional extra details, stored as JSON, for example `{"platform": "instagram", "username": "..."}` |

The `*` on line 35 means every input after `session` must be given by name (for example `action="signup"`).

**Output:** `None`. Side effect: one new `AuditLog` row (table `audit_logs`, model at lines 16–30) is added to the session. It is only written when the caller commits. It does not commit by itself.

**Step by step**
1. (lines 44–53) Creates an `AuditLog` object with all the inputs and adds it to the session.
2. (line 52) Also stores `trace_id`, the id of the current HTTP request, read from `request_id_ctx`. The request middleware (`core/middleware.py` line 19) sets it, so a log line can be matched to the request that caused it.

**Used by:** about 55 calls in the service files, for example `modules/auth/service.py` `signup` (line 78), `modules/workspaces/service.py` `create_workspace`, `modules/workspaces/invitations.py` `join`, `modules/integrations/service.py` `connect_instagram`, `modules/content/service.py`, `modules/brands/service.py` and `ai/agents/nodes.py`.

---

## C. Instagram

### `make_state`  ·  [backend/app/modules/integrations/service.py:46](backend/app/modules/integrations/service.py:46)  (lines 46–59)

```python
def make_state(
    workspace_id: uuid.UUID, user_id: uuid.UUID, back_to: str, page: str = "settings"
) -> str:
    payload = json.dumps(
        {
            "w": str(workspace_id),
            "u": str(user_id),
            "b": back_to,
            "p": page if page in RETURN_PAGES else "settings",
            "e": int(time.time()) + STATE_TTL_S,
        },
        separators=(",", ":"),
    ).encode()
    return base64.urlsafe_b64encode(payload).decode().rstrip("=") + "." + _sig(payload)
```

**What it's for:** Makes the signed `state` value that is sent to Meta's login page when an owner clicks "Connect Instagram". Meta sends the same value back to our callback. Because the callback comes from Meta's redirect and carries no login header, the `state` is how the server later knows which workspace and which person started the connection. The signature stops anyone from changing it.

**Input**

| Name | Type | What it is |
|---|---|---|
| `workspace_id` | `uuid.UUID` | the workspace that is connecting Instagram |
| `user_id` | `uuid.UUID` | the owner who clicked "Connect" |
| `back_to` | `str` | the app address to send the person back to (already checked against `allowed_origins()` by the router) |
| `page` | `str` (default `"settings"`) | which app page to return to; only `"settings"` or `"onboarding"` are accepted (`RETURN_PAGES`, line 43) |

**Output:** `str` — text like `<base64 data>.<signature>`. Raises nothing.

**Step by step**
1. (lines 49–58) Builds a small JSON object with short keys: `w` = workspace id, `u` = user id, `b` = back-to address, `p` = page (anything not in the allowed list becomes `"settings"`), `e` = expiry time = now + `STATE_TTL_S` (3600 seconds = 1 hour, line 25). `separators=(",", ":")` removes spaces so the text is short. It is turned into bytes.
2. (line 59) Encodes the bytes in URL-safe base64 (a way to write any bytes using only letters, digits, `-` and `_`) and removes the `=` padding at the end.
3. (line 59) Adds a dot and the signature from `_sig` (lines 37–39). `_sig` is an HMAC (a keyed fingerprint: only someone who knows the secret key can make it) using SHA-256 with `jwt_secret`, over `"ig-state|"` + the data, cut to 32 hex characters.

**Used by:** `modules/integrations/router.py` `connect` (line 106), the `POST /integrations/instagram/connect` endpoint, which then builds Meta's login link with `instagram.login_url(state)`.

### `read_state`  ·  [backend/app/modules/integrations/service.py:62](backend/app/modules/integrations/service.py:62)  (lines 62–75)

```python
def read_state(state: str) -> tuple[uuid.UUID, uuid.UUID, str, str] | None:
    """(workspace, user, origin, page) from a signed state, or None if forged or old."""
    try:
        body, sig = state.rsplit(".", 1)
        payload = base64.urlsafe_b64decode(body + "=" * (-len(body) % 4))
        if not hmac.compare_digest(_sig(payload), sig):
            return None
        d = json.loads(payload)
        if d["e"] < time.time():
            return None
        page = d.get("p") if d.get("p") in RETURN_PAGES else "settings"
        return uuid.UUID(d["w"]), uuid.UUID(d["u"]), str(d["b"]), page
    except (ValueError, KeyError, TypeError):
        return None
```

**What it's for:** The opposite of `make_state`. When Meta sends the browser back to our callback, this checks the `state` value is real and not too old, and reads the workspace, user, return address and page from it.

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `str` | the `state` query value Meta sent back to the callback |

**Output:** `tuple[uuid.UUID, uuid.UUID, str, str] | None` — `(workspace_id, user_id, back_to address, page)` if the state is valid; `None` if it was changed, forged, broken or older than 1 hour. It never raises; any parsing problem gives `None`.

**Step by step**
1. (line 65) Splits the text at the last dot into the data part and the signature part.
2. (line 66) Puts back the `=` padding that `make_state` removed and decodes the base64 into bytes.
3. (lines 67–68) Makes the signature again with `_sig` and compares it with the one received. `hmac.compare_digest` compares in constant time (it takes the same time whether the first or last character differs), so an attacker cannot guess the signature by timing. If they differ, returns `None`.
4. (lines 69–71) Reads the JSON. If the expiry time `e` has passed, returns `None`.
5. (line 72) Takes the page, falling back to `"settings"` if it is not in the allowed list.
6. (line 73) Returns the four values, turning the ids back into UUIDs.
7. (lines 74–75) Any `ValueError`, `KeyError` or `TypeError` on the way (bad base64, no dot, missing key, bad UUID) returns `None`.

**Used by:** `modules/integrations/router.py` `callback` (line 119), the `GET /integrations/instagram/callback` endpoint.

### `connect_instagram`  ·  [backend/app/modules/integrations/service.py:109](backend/app/modules/integrations/service.py:109)  (lines 109–139)

```python
async def connect_instagram(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, code: str
) -> SocialAccount:
    token, expires_in = await instagram.exchange_code(code)
    acc = await instagram.first_account(token)
    row = await get_account(session, workspace_id) or SocialAccount(
        workspace_id=workspace_id, platform="instagram"
    )
    row.external_id = acc.id
    row.username = acc.username or acc.id
    row.name = acc.name
    row.picture_url = acc.picture_url
    row.media_count = acc.media_count
    row.token_enc = crypto.encrypt(token)
    row.token_expires_at = datetime.now(UTC) + timedelta(seconds=expires_in) if expires_in else None
    row.connected_by = user_id
    row.problem = None
    row.checked_at = datetime.now(UTC)
    session.add(row)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="connect",
        entity="social_account",
        entity_id=None,
        diff={"platform": "instagram", "username": row.username},
    )
    await session.commit()
    await session.refresh(row)
    return row
```

**What it's for:** Finishes connecting Instagram. It swaps the one-time login `code` from Meta for an access token, finds the Instagram account the person shared, and saves (or updates) that account for the workspace with the token encrypted.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace, read from the signed state |
| `user_id` | `uuid.UUID` | the owner who connected, read from the signed state |
| `code` | `str` | the one-time code Meta put in the callback address; it can be used only once and only for a short time |

**Output:** `SocialAccount` — the saved row in `social_accounts`, fresh from the database. Raises `instagram.GraphError` if Meta refuses (for example "No Instagram account was shared...", or "Meta didn't return an access token..."). Side effects: inserts or updates one `social_accounts` row, adds an audit row (`action="connect"`), and commits.

**Step by step**
1. (line 112) `instagram.exchange_code(code)` calls Meta's `/oauth/access_token` with the app id and secret. Then `long_lived` swaps the short token (about 1 hour) for a long-lived one (about 60 days). If that swap fails, it keeps the short one. It returns the token and the seconds until it expires.
2. (line 113) `instagram.first_account(token)` asks Meta for `/me/assigned_instagram_accounts`, takes the first one, and reads its username, name, picture and post count.
3. (lines 114–116) Loads this workspace's existing Instagram row, or makes a new `SocialAccount` (one Instagram account per workspace).
4. (lines 117–121) Copies the account details onto the row. If there is no username, the Instagram id is used instead.
5. (line 122) Encrypts the token with `crypto.encrypt` before saving, so the database never holds the readable token.
6. (line 123) Works out when the token expires, or `None` if Meta gave no expiry.
7. (lines 124–126) Records who connected it, clears any old "needs reconnecting" problem, and sets the last-checked time to now.
8. (lines 127–136) Adds the row and an audit row with `{"platform": "instagram", "username": ...}`.
9. (lines 137–139) Commits, reloads the row from the database, and returns it.

**Used by:** `modules/integrations/router.py` `callback` (line 136). The callback first checks that the user is still an owner. It catches `GraphError` and other errors and sends the browser back with `?instagram=error`.

### `_fernet`  ·  [backend/app/modules/integrations/crypto.py:14](backend/app/modules/integrations/crypto.py:14)  (lines 14–19)

```python
@lru_cache
def _fernet(secret: str) -> Fernet:
    key = HKDF(
        algorithm=hashes.SHA256(), length=32, salt=None, info=b"creatorflow-social-tokens"
    ).derive(secret.encode())
    return Fernet(base64.urlsafe_b64encode(key))
```

**What it's for:** Builds the encryption tool used to lock and unlock saved Instagram tokens. It makes the encryption key from the app's `JWT_SECRET`, so there is no extra secret to manage.

**Input**

| Name | Type | What it is |
|---|---|---|
| `secret` | `str` | the app secret (`jwt_secret` from settings) |

**Output:** `Fernet` — an object with `encrypt` and `decrypt` methods. Fernet is a ready-made recipe from the `cryptography` library: AES encryption plus a check that the data was not changed. Raises nothing in normal use.

**Step by step**
1. (line 14) `@lru_cache` remembers the result for each secret, so the key is made only once.
2. (lines 16–18) Uses HKDF (a standard way to turn one secret into a new, separate key) with SHA-256 to make a 32-byte key. `info=b"creatorflow-social-tokens"` labels it, so this key is different from any other key made from the same secret.
3. (line 19) Fernet needs the key in URL-safe base64, so it encodes it and returns `Fernet(...)`.

**Used by:** `encrypt` (line 23) and `decrypt` (line 29) in the same file.

### `encrypt`  ·  [backend/app/modules/integrations/crypto.py:22](backend/app/modules/integrations/crypto.py:22)  (lines 22–23)

```python
def encrypt(token: str) -> str:
    return _fernet(get_settings().jwt_secret).encrypt(token.encode()).decode()
```

**What it's for:** Locks (encrypts) an Instagram access token before it is saved in the database. Unlike a hash, this can be undone later with `decrypt`, because the app needs the real token to post.

**Input**

| Name | Type | What it is |
|---|---|---|
| `token` | `str` | the readable Instagram access token from Meta |

**Output:** `str` — the encrypted token as text (a Fernet token, URL-safe base64). This is what goes into `social_accounts.token_enc`. Raises nothing in normal use.

**Step by step**
1. (line 23) Gets the Fernet tool for the current `jwt_secret` (`_fernet`, lines 14–19), encrypts the token's bytes, and turns the result back into text.

**Used by:** `modules/integrations/service.py` `connect_instagram` (line 122).

### `decrypt`  ·  [backend/app/modules/integrations/crypto.py:26](backend/app/modules/integrations/crypto.py:26)  (lines 26–31)

```python
def decrypt(token_enc: str) -> str | None:
    """None when it can't be read (e.g. JWT_SECRET changed): the account must reconnect."""
    try:
        return _fernet(get_settings().jwt_secret).decrypt(token_enc.encode()).decode()
    except InvalidToken:
        return None
```

**What it's for:** Unlocks (decrypts) a saved Instagram token so the app can call Meta with it.

**Input**

| Name | Type | What it is |
|---|---|---|
| `token_enc` | `str` | the encrypted token from `social_accounts.token_enc` |

**Output:** `str | None` — the readable token, or `None` if it cannot be unlocked. That happens when `JWT_SECRET` was changed after the token was saved, or the stored text is damaged. `None` means the account must be reconnected. It does not raise for that case.

**Step by step**
1. (line 29) Gets the Fernet tool for the current `jwt_secret`, decrypts, and returns the text.
2. (lines 30–31) If Fernet raises `InvalidToken` (wrong key or changed data), returns `None`.

**Used by:** `modules/integrations/service.py` `check` (line 189), `check_if_stale` (line 225), `usable_token` (line 259) and `publish_with` (line 278); `modules/onboarding/service.py` `_post_count` (line 76); `modules/competitors/service.py` `_connected` (line 235); `ai/agents/competitor_tools.py` `_token` (line 60); `ai/agents/insight_tools.py` `account_posts` (line 85).

### `check`  ·  [backend/app/modules/integrations/service.py:186](backend/app/modules/integrations/service.py:186)  (lines 186–218)

```python
async def check(session: AsyncSession, acc: SocialAccount) -> SocialAccount:
    """Ask Meta about the saved login and record the answer. When Meta can't be asked
    right now, nothing changes (a passing outage never marks an account broken)."""
    token = crypto.decrypt(acc.token_enc)
    if not token:
        await flag(session, acc, UNREADABLE)
        return acc
    result = await instagram.check_token(token)
    if result.valid is None:
        return acc
    if not result.valid:
        await flag(session, acc, result.reason or "Meta no longer accepts this login.")
        return acc
    now = datetime.now(UTC)
    acc.problem = None
    acc.checked_at = now
    if result.expires_at:
        acc.token_expires_at = datetime.fromtimestamp(result.expires_at, UTC)
        days = (acc.token_expires_at - now).days
        if days in WARN_DAYS:
            notify(
                session,
                workspace_id=acc.workspace_id,
                user_ids=await member_ids(session, acc.workspace_id, OWNER_ONLY),
                kind="instagram_expiring",
                message=(
                    f"Instagram @{acc.username} stops working in {days} "
                    f"day{'' if days == 1 else 's'}. Reconnect it in Settings to keep posting."
                ),
                link="/settings",
            )
    await session.commit()
    return acc
```

**What it's for:** Asks Meta whether a saved Instagram login still works, and records the answer on the account. If the login is broken, the account is marked "needs reconnecting" and owners get a notification. If it will expire soon (in 7 days or 1 day), owners are warned. If Meta cannot be reached right now, nothing changes.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection |
| `acc` | `SocialAccount` | the saved Instagram account row to check |

**Output:** `SocialAccount` — the same row, updated. Side effects: may set `acc.problem` and `acc.checked_at` and commit (through `flag`); may update `token_expires_at`; may add `notifications` rows for the owners (kind `"instagram_reconnect"` from `mark`, or `"instagram_expiring"` here). It does not raise for a bad token; a broken token is recorded, not thrown.

**Step by step**
1. (lines 189–192) Decrypts the saved token. If it cannot be read (for example `JWT_SECRET` changed), calls `flag` with the `UNREADABLE` message (lines 30–33) and returns.
2. (line 193) Calls `instagram.check_token(token)`. That asks Meta's `/debug_token` using the app's own id and secret and returns a `TokenCheck` with `valid` (`True`, `False`, or `None` = could not ask), `expires_at` and `reason`.
3. (lines 194–195) If `valid` is `None` (Meta busy or unreachable), returns without changing anything, so a short outage never marks an account broken.
4. (lines 196–198) If `valid` is `False`, calls `flag` with Meta's reason. `flag` (lines 163–166) calls `mark` (lines 169–183), which saves the problem text and, the first time only, notifies all owners. Then it commits.
5. (lines 199–201) The login is good: clears `problem` and sets `checked_at` to now.
6. (lines 202–204) If Meta gave an expiry time, saves it and counts the whole days left.
7. (lines 205–216) If the days left are exactly 7 or 1 (`WARN_DAYS`, line 29), adds a notification for every owner (`member_ids` with `OWNER_ONLY`): "Instagram @name stops working in N days...", linking to `/settings`.
8. (lines 217–218) Commits and returns the row.

**Used by:** `check_if_stale` (line 230, used when the Settings status endpoint `GET /integrations` or onboarding reads the account and the last check is older than 6 hours) and `check_all` (line 239). `check_all` runs from the worker's `instagram_check_job` every night at 05:00 and when the worker starts (`workers/worker.py` lines 171–180 and 258).

### `publish`  ·  [backend/app/modules/integrations/instagram.py:516](backend/app/modules/integrations/instagram.py:516)  (lines 516–555)

```python
async def publish(ig_id: str, token: str, item: ContentAsset) -> PublishResult:
    if item.format == "reel":
        return await publish_reel(ig_id, token, item)
    urls = image_urls(item)
    if not urls:
        raise PublishError("Instagram posts need an image. Make one first.")
    caption = caption_for(item)
    try:
        async with _client(token) as c:
            if len(urls) == 1:
                made = await _call(c, "POST", f"/{ig_id}/media", image_url=urls[0], caption=caption)
            else:
                kids = []
                for u in urls:
                    kid = await _call(
                        c, "POST", f"/{ig_id}/media", image_url=u, is_carousel_item="true"
                    )
                    kids.append(str(kid["id"]))
                for kid_id in kids:
                    await _wait_ready(c, kid_id)
                made = await _call(
                    c,
                    "POST",
                    f"/{ig_id}/media",
                    media_type="CAROUSEL",
                    children=",".join(kids),
                    caption=caption,
                )
            container = str(made["id"])
            await _wait_ready(c, container)
            media_id = str(
                (await _call(c, "POST", f"/{ig_id}/media_publish", creation_id=container))["id"]
            )
            try:
                link = (await _call(c, "GET", f"/{media_id}", fields="permalink")).get("permalink")
            except GraphError:
                link = None
    except GraphError as exc:
        raise PublishError(str(exc)) from exc
    return PublishResult(external_id=media_id, url=link or "https://www.instagram.com/")
```

**What it's for:** Posts one piece of content to Instagram through Meta's Graph API (Meta's web API for Instagram and Facebook). Reels go to `publish_reel`. Photo posts are one image or a carousel (2 to 10 images). Instagram posting always has two stages: first make a "container" (Meta downloads the media), then "publish" that container.

**Input**

| Name | Type | What it is |
|---|---|---|
| `ig_id` | `str` | the Instagram account's id at Meta (`social_accounts.external_id`) |
| `token` | `str` | the decrypted access token for that account |
| `item` | `ContentAsset` | the post to share: its `format`, `images` list and `current` text (hook, body, call to action, hashtags) |

**Output:** `PublishResult` — `external_id` (Instagram's id of the new post) and `url` (the post's link, or `https://www.instagram.com/` if the link could not be read). Raises `PublishError` with a message the user can read: "Instagram posts need an image. Make one first." when there are no images, or the text of any Meta error (`GraphError`) during posting.

**Step by step**
1. (lines 517–518) If the item is a reel, hands over to `publish_reel` and returns its result.
2. (lines 519–521) `image_urls` (lines 438–442) builds public, signed links (links with an expiry and a signature, so only Meta can download them) to the post's images, sorted by slot, at most 10. With no images, raises `PublishError`.
3. (line 522) `caption_for` (lines 431–435) joins hook, body, call to action and hashtags with blank lines, cut to 2200 characters.
4. (line 524) Opens an HTTP client to Meta with the token (`_client`, lines 76–83).
5. (lines 525–526) One image: makes one container with `POST /{ig_id}/media`, giving the image link and caption.
6. (lines 527–533) Several images: makes one child container per image with `is_carousel_item=true` and keeps their ids.
7. (lines 534–535) Waits until each child is ready. `_wait_ready` (lines 445–460) asks for `status_code` every 2 seconds, up to 30 times. It stops on `FINISHED`, and fails on `ERROR` / `EXPIRED` or if it takes too long.
8. (lines 536–543) Makes the parent container with `media_type=CAROUSEL`, the children ids joined by commas, and the caption.
9. (lines 544–545) Waits until the container (single or carousel) is ready.
10. (lines 546–548) Publishes it with `POST /{ig_id}/media_publish` and keeps the new post's id.
11. (lines 549–552) Tries to read the post's `permalink` (its public link). If that fails, the link is `None`; the post is already live, so this is not an error.
12. (lines 553–554) Any `GraphError` in the steps above becomes a `PublishError` with the same message.
13. (line 555) Returns the post id and link.

**Used by:** `modules/integrations/service.py` `publish_with` (line 284). `publish_with` is called by `modules/publishing/service.py` `publish_due` (line 97, scheduled posts) and `publish_now` (line 187, the "Post now" button, `POST /integrations/instagram/posts/{content_id}`).

### `publish_reel`  ·  [backend/app/modules/integrations/instagram.py:482](backend/app/modules/integrations/instagram.py:482)  (lines 482–513)

```python
async def publish_reel(ig_id: str, token: str, item: ContentAsset) -> PublishResult:
    """Reels: a REELS container from the public video link, wait until Instagram has
    processed it (status_code FINISHED), then media_publish."""
    if not item.reel:
        raise PublishError("This reel has no video yet. Make it in the Reel editor first.")
    url = reel_url(item)
    if not url:
        raise PublishError(NO_PUBLIC_ADDRESS)
    params: dict[str, Any] = {
        "media_type": "REELS",
        "video_url": url,
        "caption": caption_for(item),
        "share_to_feed": "true",
    }
    cover_time = item.reel.get("cover_time")
    if cover_time is not None:
        params["thumb_offset"] = str(int(float(cover_time) * 1000))
    try:
        async with _client(token) as c:
            made = await _call(c, "POST", f"/{ig_id}/media", **params)
            container = str(made["id"])
            await _wait_ready(c, container, video=True, tries=REEL_POLL_TRIES)
            media_id = str(
                (await _call(c, "POST", f"/{ig_id}/media_publish", creation_id=container))["id"]
            )
            try:
                link = (await _call(c, "GET", f"/{media_id}", fields="permalink")).get("permalink")
            except GraphError:
                link = None
    except GraphError as exc:
        raise PublishError(str(exc)) from exc
    return PublishResult(external_id=media_id, url=link or "https://www.instagram.com/")
```

**What it's for:** Posts a finished reel video to Instagram. Meta downloads the MP4 from our public address, processes it (this can take minutes), and then the reel is published.

**Input**

| Name | Type | What it is |
|---|---|---|
| `ig_id` | `str` | the Instagram account's id at Meta |
| `token` | `str` | the decrypted access token |
| `item` | `ContentAsset` | the reel post; `item.reel` (a property that reads `brief["reel"]`) holds the video's `project_id`, `version` and optional `cover_time` |

**Output:** `PublishResult` — `external_id` (the new reel's id) and `url` (its link, or `https://www.instagram.com/`). Raises `PublishError`: "This reel has no video yet. Make it in the Reel editor first." when there is no reel; `NO_PUBLIC_ADDRESS` (lines 465–468) when the server has no public `https://` address (`PUBLIC_BASE_URL`, for example the ngrok tunnel); or the message of any Meta error.

**Step by step**
1. (lines 485–486) If the item has no reel, raises `PublishError`.
2. (lines 487–489) `reel_url` (lines 471–479) builds a public signed link to `/api/v1/media/reels/{project_id}/output-{version}`. With no public address it returns `None`, and this raises `NO_PUBLIC_ADDRESS`.
3. (lines 490–495) Sets the request fields: `media_type=REELS`, the video link, the caption from `caption_for`, and `share_to_feed=true` (also show it in the main grid).
4. (lines 496–498) If a cover time (in seconds) was chosen, sends it as `thumb_offset` in milliseconds, so Instagram uses that frame as the cover.
5. (lines 499–502) Opens a client with the token and creates the container with `POST /{ig_id}/media`.
6. (line 503) Waits for Meta to process the video (`_wait_ready`, lines 445–460): checks every 5 seconds, up to `REEL_POLL_TRIES` = 72 times (about 6 minutes).
7. (lines 504–506) Publishes with `POST /{ig_id}/media_publish`.
8. (lines 507–510) Tries to read the reel's `permalink`; if that fails, the link stays empty.
9. (lines 511–512) Turns any `GraphError` into a `PublishError`.
10. (line 513) Returns the id and link.

**Used by:** `publish` in the same file (line 518), when `item.format == "reel"`.

### `business_discovery`  ·  [backend/app/modules/integrations/instagram.py:373](backend/app/modules/integrations/instagram.py:373)  (lines 373–427)

```python
async def business_discovery(
    ig_id: str, token: str, username: str, *, posts: int = DISCOVERY_POSTS
) -> dict[str, Any] | None:
    """Another Business or Creator account's public profile and its last `posts` posts, read
    with Meta's Business Discovery (the connected account's own token, read-only).

    None when the account doesn't exist, is personal, or can't be read. Raises GraphError
    only when the connected account itself can't call Meta (e.g. its login expired)."""
    name = clean_username(username)
    if not name:
        return None
    async with _client(token) as c:
        try:
            data = await _call(
                c,
                "GET",
                f"/{ig_id}",
                fields=f"business_discovery.username({name}){{{_discovery_fields(posts)}}}",
            )
        except GraphError as exc:
            if exc.code in _NO_PERMISSION:
                raise GraphError(NO_DISCOVERY_PERMISSION, exc.code) from exc
            if exc.code in (190, 4, 17, 32, 613):  # login expired, or rate limited
                raise
            return None  # not found, or a personal account
    bd = data.get("business_discovery") or {}
    if not bd.get("username"):
        return None
    media = (bd.get("media") or {}).get("data") or []
    return {
        "username": str(bd["username"]).lower(),
        "name": bd.get("name") or "",
        "biography": bd.get("biography") or "",
        "website": bd.get("website") or "",
        "followers": int(bd.get("followers_count") or 0),
        "media_count": int(bd.get("media_count") or 0),
        "picture_url": bd.get("profile_picture_url"),
        "posts": [
            {
                "caption": m.get("caption") or "",
                "timestamp": m.get("timestamp"),
                # Hidden like counts are left out by Meta: None, not 0.
                "likes": m.get("like_count"),
                "comments": int(m.get("comments_count") or 0),
                "media_type": m.get("media_type") or "IMAGE",
                "format": post_format(m.get("media_type"), m.get("media_product_type")),
                "id": str(m.get("id") or ""),
                "permalink": m.get("permalink") or "",
                # A picture on Instagram's CDN, looked at, not kept: a photo or a carousel's
                # first photo, or a video's cover. For videos media_url is the MP4 itself.
                "image_url": _picture(m),
            }
            for m in media[:posts]
        ],
    }
```

**What it's for:** Reads another Instagram Business or Creator account's public profile and its latest posts (for example a competitor). It uses Meta's "Business Discovery" feature through the workspace's own connected account. It only reads; it never posts.

**Input**

| Name | Type | What it is |
|---|---|---|
| `ig_id` | `str` | the connected (our own) Instagram account's id at Meta |
| `token` | `str` | the decrypted access token of our connected account |
| `username` | `str` | the account to look up; it may be written as `@Puma`, `instagram.com/puma/` or `puma` |
| `posts` | `int` (default `DISCOVERY_POSTS` = 12) | how many latest posts to read; the insights agent asks for `ANALYSIS_POSTS` = 25. The `*` on line 374 means it must be given by name. |

**Output:** `dict[str, Any] | None` — a dictionary with `username`, `name`, `biography`, `website`, `followers`, `media_count`, `picture_url` and `posts`. Each post has `caption`, `timestamp`, `likes` (`None` when the account hides likes), `comments`, `media_type`, `format` (`reel` / `carousel` / `video` / `photo`), `id`, `permalink` and `image_url`. Returns `None` when the username is not valid, or the account does not exist, is a personal account, or cannot be read. Raises `GraphError` with `NO_DISCOVERY_PERMISSION` (lines 366–370) when our app lacks the needed Meta permissions (Meta codes 3, 10, 200). It re-raises the original `GraphError` for code 190 (login expired) and codes 4, 17, 32, 613 (rate limits).

**Step by step**
1. (lines 381–383) `clean_username` (lines 354–359) removes `@`, the instagram.com address and extra parts, makes it lowercase, and checks it is 1–30 letters, digits, dots or underscores. If not valid, returns `None`.
2. (lines 384–391) Opens a client with our token and calls `GET /{ig_id}` with the field `business_discovery.username(name){...}`. `_discovery_fields` (lines 333–334) lists the profile fields plus `media.limit(posts){...post fields...}`.
3. (lines 392–394) If Meta refuses for a missing permission, raises a `GraphError` with a clear "how to fix it in Meta" message.
4. (lines 395–396) If our login expired or we are rate limited, raises the error again, so the caller can stop.
5. (line 397) Any other error is treated as "not found, or a personal account" and returns `None`. Note: this also includes "Couldn't reach Instagram" errors from `_call` (they have no code), so a network problem looks the same as "account not found".
6. (lines 398–400) Takes the `business_discovery` part of the answer. If it has no username, returns `None`.
7. (line 401) Takes the list of posts (empty list if none).
8. (lines 402–409) Builds the profile part, with safe defaults (`""` or `0`) for missing values and the username in lowercase.
9. (lines 410–426) Builds one small dictionary per post, at most `posts` of them. `post_format` (lines 344–348) names the format. `_picture` (lines 337–341) picks a picture: the cover for videos and reels, or the image itself for photos.
10. (lines 402 and 427) The `return {` ... `}` around steps 8 and 9 sends back the finished dictionary.

**Used by:** `ai/agents/competitor_tools.py` `competitor_context` (line 75, reads our own account) and `business_discovery` (line 115, which the competitor agent `ai/agents/competitors.py` calls at lines 225 and 270); `ai/agents/insight_tools.py` `account_posts` (line 89, with `posts=ANALYSIS_POSTS`); `modules/competitors/service.py` `_discover` (line 241, adding a competitor by hand).

---

## D. Brand and onboarding

### `create_brand_with_defaults`  ·  [backend/app/modules/brands/service.py:63](backend/app/modules/brands/service.py:63)  (lines 63–93)

```python
async def create_brand_with_defaults(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    actor_id: uuid.UUID,
    name: str,
    data: BrandCreate | None = None,
) -> Brand:
    fields = _jsonable(data.model_dump()) if data else {"name": name}
    brand = Brand(workspace_id=workspace_id, **fields)
    session.add(brand)
    await session.flush()
    session.add(
        BrandGuidelines(
            workspace_id=workspace_id,
            brand_id=brand.id,
            version=1,
            created_by=actor_id,
            **DEFAULT_GUIDELINES.model_dump(),
        )
    )
    audit(
        session,
        actor_id=actor_id,
        workspace_id=workspace_id,
        action="create",
        entity="brand",
        entity_id=brand.id,
        diff={"name": brand.name},
    )
    return brand
```

**What it's for:** Makes a new brand in a workspace and gives it a first set of brand rules ("guidelines" version 1), so the brand is never empty. It does not commit: the caller decides when to save everything together.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace (team account) the brand belongs to |
| `actor_id` | `uuid.UUID` | the user who is creating the brand (saved in the audit log) |
| `name` | `str` | the brand name; used only when `data` is not given |
| `data` | `BrandCreate \| None` | optional full brand form: name, description, industry, website, primary_platform |

**Output:** `Brand` — the new brand row (it has an id, but is not committed yet). Side effects: adds a `Brand` row, a `BrandGuidelines` row (version 1) and an `AuditLog` row to the session. No errors of its own.

**Step by step**
1. (line 71) If `data` was given, turns it into a plain dict (`_jsonable` turns the website URL object into text). If not, the only field is `name`.
2. (lines 72-74) Builds the `Brand` row and adds it to the session. `flush` sends it to the database now (without committing) so the brand gets its `id`.
3. (lines 75-83) Adds the first guidelines row: version 1, made by `actor_id`, filled from `DEFAULT_GUIDELINES` (defined at line 57: a short "use clear language" note and "guaranteed results" as a claim to avoid).
4. (lines 84-92) Writes an audit row ("create brand", with the brand name). Audit log = a history table of who changed what.
5. (line 93) Returns the brand.

**Used by:** `modules/auth/service.py` (signup: the first brand of a new workspace, name only) and `create_brand` in `modules/brands/service.py` (line 99, the "new brand" API with the full form, which then commits).

### `update_brand`  ·  [backend/app/modules/brands/service.py:107](backend/app/modules/brands/service.py:107)  (lines 107–135)

```python
async def update_brand(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    actor_id: uuid.UUID,
    brand_id: uuid.UUID,
    data: BrandUpdate,
) -> Brand:
    brand = await get_brand(session, workspace_id, brand_id)
    changes = _jsonable(data.model_dump(exclude_unset=True))
    diff = {
        k: {"from": getattr(brand, k), "to": v}
        for k, v in changes.items()
        if getattr(brand, k) != v
    }
    for k, v in changes.items():
        setattr(brand, k, v)
    if diff:
        audit(
            session,
            actor_id=actor_id,
            workspace_id=workspace_id,
            action="update",
            entity="brand",
            entity_id=brand.id,
            diff=diff,
        )
    await session.commit()
    await session.refresh(brand)
    return brand
```

**What it's for:** Changes some fields of a brand (name, description, industry, website, platform, visual style). Only the fields that were sent are changed, and the change is recorded in the audit log.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the caller's workspace; the brand must belong to it |
| `actor_id` | `uuid.UUID` | the user making the change (for the audit log) |
| `brand_id` | `uuid.UUID` | which brand to change |
| `data` | `BrandUpdate` | the new values; every field is optional |

**Output:** `Brand` — the updated brand, fresh from the database. Raises `AppError 404 "not_found"` ("Brand not found") if the brand is not in this workspace or was deleted. Side effects: commits the change and an audit row.

**Step by step**
1. (line 114) Loads the brand with `get_brand`, which checks the workspace and raises 404 if missing.
2. (line 115) `model_dump(exclude_unset=True)` keeps only the fields the caller actually sent, so missing fields are left alone.
3. (lines 116-120) Builds a `diff`: for each field whose value really changes, it stores `{"from": old, "to": new}`.
4. (lines 121-122) Copies every sent value onto the brand.
5. (lines 123-132) If something really changed, writes an audit row with the diff.
6. (lines 133-135) Commits, reloads the row from the database (`refresh`) and returns it.

**Used by:** `update_brand` route in `modules/brands/router.py` (PUT `/brands/{brand_id}`), `save_profile` in `modules/onboarding/profile.py`, and `accept` in `modules/onboarding/proposals.py`.

### `save_guidelines`  ·  [backend/app/modules/brands/service.py:169](backend/app/modules/brands/service.py:169)  (lines 169–200)

```python
async def save_guidelines(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    actor_id: uuid.UUID,
    brand_id: uuid.UUID,
    data: GuidelinesIn,
) -> GuidelinesRead:
    """Never edits in place: inserts version N+1."""
    await get_brand(session, workspace_id, brand_id)
    current = await session.scalar(
        select(func.max(BrandGuidelines.version)).where(BrandGuidelines.brand_id == brand_id)
    )
    g = BrandGuidelines(
        workspace_id=workspace_id,
        brand_id=brand_id,
        version=(current or 0) + 1,
        created_by=actor_id,
        **data.model_dump(),
    )
    session.add(g)
    audit(
        session,
        actor_id=actor_id,
        workspace_id=workspace_id,
        action="update",
        entity="brand_guidelines",
        entity_id=brand_id,
        diff={"version": g.version},
    )
    await session.commit()
    await session.refresh(g)
    return GuidelinesRead.model_validate(g)
```

**What it's for:** Saves new brand rules (voice, audience, words to use or avoid, emoji and hashtag style, notes). It never changes an old version: it always adds a new row with the next version number, so the history is kept.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the caller's workspace; the brand must belong to it |
| `actor_id` | `uuid.UUID` | the user saving the rules (stored as `created_by`) |
| `brand_id` | `uuid.UUID` | which brand the rules are for |
| `data` | `GuidelinesIn` | the full set of rules: voice, audience, words_to_use, words_to_avoid, claims_to_avoid, platforms, cta_style, emoji_policy, hashtag_policy, notes |

**Output:** `GuidelinesRead` — the saved rules plus `id`, `brand_id`, `version` and `created_at`. Raises `AppError 404 "not_found"` if the brand is not found. Side effects: commits a new `BrandGuidelines` row and an audit row.

**Step by step**
1. (line 177) Calls `get_brand` only to check the brand exists in this workspace (404 otherwise).
2. (lines 178-180) Asks the database for the highest version number this brand has so far.
3. (lines 181-188) Builds a new guidelines row with version = highest + 1 (or 1 if there were none) and all fields from `data`, and adds it.
4. (lines 189-197) Writes an audit row ("update brand_guidelines", with the new version number).
5. (lines 198-200) Commits, reloads the row and turns it into a `GuidelinesRead` object for the response.

**Used by:** `save_guidelines` route in `modules/brands/router.py` (PUT `/brands/{brand_id}/guidelines`), `save_profile` in `modules/onboarding/profile.py`, `accept` in `modules/onboarding/proposals.py`, and the wrapper `save_guidelines_version` in `ai/agents/onboarding_tools.py` (that wrapper is not called anywhere I could find).

### `suggest`  ·  [backend/app/modules/brands/autofill.py:479](backend/app/modules/brands/autofill.py:479)  (lines 479–512)

```python
async def suggest(
    workspace_id: uuid.UUID, *, website: str | None, use_instagram: bool, about: str | None
) -> dict[str, Any]:
    found = Found()
    if website:
        await read_website(website.strip(), found)
    if use_instagram:
        await read_instagram(workspace_id, found)
    if about and about.strip():
        found.sources.append("description")
        found.text += "What the owner says: " + about.strip()[:2000] + "\n"
    if not found.text.strip():
        raise BadSource("Add a website, connect Instagram or describe the brand first")
    logo_preview = None
    if found.logo_url:
        try:
            data, _, _ = await safe_get(found.logo_url, max_bytes=IMAGE_MAX)
            logo_preview = thumb_data_url(data)
            for c in palette(data):
                if c not in found.colors:
                    found.colors.append(c)
        except AppError:
            found.logo_url = None
        if not logo_preview:
            found.logo_url = None
    profile = await draft(workspace_id, found)
    return {
        **profile,
        "website": found.website,
        "colors": found.colors[:4],
        "logo_url": found.logo_url,
        "logo_preview": logo_preview,
        "sources": found.sources,
    }
```

**What it's for:** The "fill in my brand for me" button. It reads the brand's website, its connected Instagram and/or a sentence the owner typed, then asks the AI to draft a brand profile. Nothing is saved: the owner sees the suggestion and confirms it first.

**Input**

| Name | Type | What it is |
|---|---|---|
| `workspace_id` | `uuid.UUID` | the workspace; used to find its Instagram connection and to log the AI cost |
| `website` | `str \| None` | a website link the owner typed, or nothing |
| `use_instagram` | `bool` | `True` = also read the connected Instagram account |
| `about` | `str \| None` | a short description the owner typed, or nothing |

**Output:** `dict[str, Any]` — the AI draft (`name`, `description`, `industry`, `audience`, `voice`, `emoji_policy`, `words_to_use`, `words_to_avoid`, `hashtag_policy`, `cta_style`) plus `website`, `colors` (up to 4 hex colours), `logo_url`, `logo_preview` (a small PNG as a `data:` text link) and `sources` (which of "website", "instagram", "description" were used). Errors: `BadSource` = `AppError 422 "bad_source"` when nothing was given or a source can't be read; `AppError 503 "llm_unavailable"` from `draft` when the AI fails. Side effect: one `LLMCall` row (AI cost record) is saved by `draft`.

**Step by step**
1. (line 482) Makes an empty `Found` box. `Found` (line 221) collects everything read: text, name hint, website, logo link, colours, Instagram names.
2. (lines 483-486) If a website was given, `read_website` reads the page (and its "About" page). If `use_instagram` is on, `read_instagram` reads the bio and recent captions of the connected account.
3. (lines 487-489) If the owner typed a description, adds it (up to 2000 characters) to the text.
4. (lines 490-491) If there is still no text at all, stops with "Add a website, connect Instagram or describe the brand first".
5. (lines 492-499) If a logo link was found, downloads it safely with `safe_get`, makes a small preview with `thumb_data_url`, and adds the logo's main colours from `palette` to the colour list.
6. (lines 500-503) If the logo can't be downloaded or isn't a real image, the logo is dropped (no error).
7. (line 504) `draft` sends the collected text to the AI with a fixed answer format and cleans up the answer.
8. (lines 505-512) Returns the draft plus the website, the first 4 colours, the logo and the list of sources.

**Used by:** `autofill_brand` route in `modules/brands/router.py` (POST `/brands/{brand_id}/autofill`).

### `safe_get`  ·  [backend/app/modules/brands/autofill.py:91](backend/app/modules/brands/autofill.py:91)  (lines 91–118)

```python
async def safe_get(url: str, *, max_bytes: int) -> tuple[bytes, str, str]:
    """GET a public URL: (body, content type, final url). Long pages are cut short."""
    for _ in range(MAX_REDIRECTS + 1):
        u = await _check(url)
        try:
            async with (
                httpx.AsyncClient(
                    timeout=TIMEOUT_S,
                    follow_redirects=False,
                    transport=_transport,
                    headers={"User-Agent": UA, "Accept-Language": "en"},
                ) as c,
                c.stream("GET", u) as res,
            ):
                if res.is_redirect and "location" in res.headers:
                    url = urljoin(str(u), res.headers["location"])
                    continue
                if res.status_code >= 400:
                    raise BadSource(f"The website answered {res.status_code}")
                buf = bytearray()
                async for chunk in res.aiter_bytes():
                    buf.extend(chunk)
                    if len(buf) >= max_bytes:
                        break
                return bytes(buf[:max_bytes]), res.headers.get("content-type", ""), str(u)
        except httpx.HTTPError as exc:
            raise BadSource("Couldn't open that website. Check the link and try again.") from exc
    raise BadSource("That link redirects too many times")
```

**What it's for:** Downloads a web page or image from a link that a user typed, in a safe way. The server only talks to public websites (never its own private network), follows at most 3 redirects, waits at most 10 seconds and stops reading after a size limit. This protects against "SSRF" (a trick where someone makes the server open private internal addresses).

**Input**

| Name | Type | What it is |
|---|---|---|
| `url` | `str` | the link to download |
| `max_bytes` | `int` | the most bytes to read; the rest is cut off (callers pass `PAGE_MAX` = 1.5 MB or `IMAGE_MAX` = 5 MB) |

**Output:** `tuple[bytes, str, str]` — (the downloaded bytes, the `content-type` header such as `text/html`, the final URL after redirects). Raises `BadSource` (`AppError 422 "bad_source"`) when: the link is not a public http/https address (from `_check`), the site answers with an error code 400 or higher, the connection fails, or there are too many redirects.

**Step by step**
1. (line 93) Loops at most `MAX_REDIRECTS + 1` = 4 times: once for the first link and once per redirect.
2. (line 94) `_check` (line 73) checks the link every time: http or https only, normal ports only, and every IP address the name points to must be public. Otherwise it raises `BadSource`.
3. (lines 96-104) Opens an HTTP client with a 10-second timeout, its own "CreatorFlowBot" User-Agent, and automatic redirects turned off, so each new address can be checked by hand. `stream` means the body is read piece by piece, not all at once.
4. (lines 105-107) If the answer is a redirect, it works out the new address and goes round the loop again (so the new address is checked too).
5. (lines 108-109) If the site answered with an error (400 or more), raises "The website answered 404" (for example).
6. (lines 110-115) Reads the body in chunks and stops once `max_bytes` is reached. Returns the bytes (cut to the limit), the content type and the final URL.
7. (lines 116-117) Any network error (timeout, bad certificate, refused connection) becomes "Couldn't open that website...".
8. (line 118) If the loop ends without a real page, raises "That link redirects too many times".

**Used by:** in `modules/brands/autofill.py`: `read_website` (page and About page) and `suggest` (logo); `logo_from_url` in `modules/brands/router.py`; `fetch_image` in `ai/agents/onboarding_tools.py`; `modules/competitors/pictures.py`; `modules/onboarding/profile.py`; and `modules/reels/ai_jobs.py` (two places).

### `build_onboarding_graph`  ·  [backend/app/ai/agents/graph.py:214](backend/app/ai/agents/graph.py:214)  (lines 214–248)

```python
def build_onboarding_graph(
    checkpointer: BaseCheckpointSaver[Any],
) -> CompiledStateGraph[Any, Any, Any, Any]:
    """The onboarding agent (see ai/agents/onboarding.py for the flow)."""
    o = onboarding
    g: StateGraph[Any, Any, Any, Any] = StateGraph(OnboardingState)
    for name, fn in (
        ("collect_answers", o.collect_answers),
        ("read_instagram", o.read_instagram),
        ("read_website", o.read_website),
        ("look_at_photos", o.look_at_photos),
        ("assess_gaps", o.assess_gaps),
        ("draft_profile", o.draft_profile),
        ("check_draft", o.check_draft),
        ("human_confirm", o.human_confirm),
    ):
        g.add_node(name, recorded(name, fn))  # type: ignore[call-overload]
    g.add_edge(START, "collect_answers")
    g.add_conditional_edges(
        "collect_answers", o.route_after_answers, ["read_instagram", "read_website", "assess_gaps"]
    )
    g.add_conditional_edges(
        "read_instagram",
        o.route_after_instagram,
        ["read_website", "look_at_photos", "assess_gaps"],
    )
    g.add_conditional_edges(
        "read_website", o.route_after_website, ["look_at_photos", "assess_gaps"]
    )
    g.add_edge("look_at_photos", "assess_gaps")
    g.add_edge("assess_gaps", "draft_profile")
    g.add_edge("draft_profile", "check_draft")
    g.add_edge("check_draft", "human_confirm")
    g.add_edge("human_confirm", END)
    return g.compile(checkpointer=checkpointer)
```

**What it's for:** Builds the onboarding AI agent as a LangGraph "graph". A graph = a flow chart of steps (called "nodes") joined by arrows ("edges"). This one reads the owner's answers, Instagram, website and photos, asks about anything missing, drafts the brand profile, checks it, and waits for the owner to confirm.

**Input**

| Name | Type | What it is |
|---|---|---|
| `checkpointer` | `BaseCheckpointSaver[Any]` | where LangGraph saves progress after each step (Postgres, or in memory in tests), so a paused or stopped run can continue later |

**Output:** `CompiledStateGraph` — the ready-to-run agent. No errors or side effects; it only wires the steps together.

**Step by step**
1. (lines 218-219) Makes an empty graph whose shared memory ("state") has the shape `OnboardingState` from `ai/agents/state.py`.
2. (lines 220-230) Adds 8 steps from `ai/agents/onboarding.py`: `collect_answers`, `read_instagram`, `read_website`, `look_at_photos`, `assess_gaps`, `draft_profile`, `check_draft`, `human_confirm`. Each is wrapped by `recorded()` (line 112), which saves a `workflow_steps` row, sends "started/completed" live events, applies a 180-second time limit and counts AI tokens.
3. (line 231) The run always starts at `collect_answers`.
4. (lines 232-234) After `collect_answers`, `route_after_answers` picks the next step: `read_instagram` if Instagram is connected, else `read_website` if there is a website link, else `assess_gaps`.
5. (lines 235-239) After `read_instagram`, `route_after_instagram` picks `read_website` if a website is known, else `look_at_photos` if posts have images, else `assess_gaps`.
6. (lines 240-242) After `read_website`, `route_after_website` picks `look_at_photos` if there are photos, else `assess_gaps`.
7. (lines 243-247) The rest is a straight line: `look_at_photos` -> `assess_gaps` -> `draft_profile` -> `check_draft` -> `human_confirm` -> END. Two steps can pause the run with LangGraph's `interrupt()`: `assess_gaps` (waits for the owner's answers to questions) and `human_confirm` (waits for the owner to check the profile).
8. (line 248) Compiles the graph with the checkpointer and returns it.

**Used by:** listed in the `BUILDERS` table in `ai/agents/graph.py` under `"onboarding"`; `get_graph("onboarding")` builds it once and caches it, and `get_graph` is called by the run code in `ai/agents/runner.py`.

---

## E. Brand documents (RAG)

### `upload`  ·  [backend/app/modules/knowledge/service.py:59](backend/app/modules/knowledge/service.py:59)  (lines 59–131)

```python
async def upload(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    brand_id: uuid.UUID,
    filename: str,
    data: bytes,
    doc_type: str,
) -> KnowledgeDocument:
    await get_brand(session, workspace_id, brand_id)
    if len(data) > get_settings().knowledge_max_bytes:
        raise AppError(413, "file_too_large", "Files must be 10 MB or smaller")
    if not data:
        raise AppError(422, "empty_file", "The file is empty")
    try:
        kind = detect_kind(filename, data)
    except UnsupportedFile as exc:
        raise AppError(415, "unsupported_type", str(exc)) from None

    sha = hashlib.sha256(data).hexdigest()
    dupe = await session.scalar(
        select(KnowledgeDocument.id).where(
            KnowledgeDocument.brand_id == brand_id,
            KnowledgeDocument.sha256 == sha,
            KnowledgeDocument.deleted_at.is_(None),
        )
    )
    if dupe:
        raise AppError(409, "duplicate", "This file is already in the brand's knowledge base")

    doc_id = uuid.uuid4()
    key = f"workspaces/{workspace_id}/brands/{brand_id}/knowledge/{doc_id}/{_safe_name(filename)}"
    await get_store().put(key, data, ALLOWED[kind])
    doc = KnowledgeDocument(
        id=doc_id,
        workspace_id=workspace_id,
        brand_id=brand_id,
        filename=filename[:255],
        mime_type=ALLOWED[kind],
        size_bytes=len(data),
        sha256=sha,
        storage_key=key,
        doc_type=doc_type,
        status="uploaded",
        created_by=user_id,
    )
    session.add(doc)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="upload",
        entity="knowledge_document",
        entity_id=doc_id,
        diff={"filename": filename, "doc_type": doc_type},
    )
    await session.commit()
    try:
        await jobs.enqueue(
            session,
            workspace_id=workspace_id,
            user_id=user_id,
            job_type="ingest_document",
            function="ingest_document_job",
            document_id=str(doc_id),
        )
    except AppError:
        doc.status, doc.error = "failed", "Couldn't queue processing. Delete and upload again."
        await session.commit()
        raise
    await session.refresh(doc)
    return doc
```

**What it's for:** Receives a brand document (PDF, Word, text or Markdown), checks it, stores the file and creates a database row for it. Then it puts a background job in the queue to read the file and make it searchable. The heavy work happens later in the worker, so the upload answers quickly.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the caller's workspace |
| `user_id` | `uuid.UUID` | the user uploading the file |
| `brand_id` | `uuid.UUID` | the brand the document belongs to |
| `filename` | `str` | the original file name, e.g. `brand-guide.pdf` |
| `data` | `bytes` | the file content |
| `doc_type` | `str` | what kind of document it is (the route's default is `"guideline"`) |

**Output:** `KnowledgeDocument` — the new document row with `status="uploaded"`. Errors: `AppError 404 "not_found"` (brand missing), `413 "file_too_large"` (over 10 MB), `422 "empty_file"`, `415 "unsupported_type"` (not PDF/DOCX/TXT/MD, or the bytes don't match the extension), `409 "duplicate"` (the same file is already uploaded for this brand), `503 "queue_unavailable"` (the job queue is down). Side effects: the file is saved in storage; a document row, an audit row and a `jobs` row are committed; an `ingest_document_job` is queued.

**Step by step**
1. (line 69) Checks the brand exists in this workspace.
2. (lines 70-73) Rejects files over the size limit (`knowledge_max_bytes` = 10 MB) and empty files.
3. (lines 74-77) `detect_kind` looks at the first bytes of the file to decide if it is really a PDF, DOCX, TXT or MD, and the extension must agree. Otherwise 415.
4. (lines 79-88) Makes a SHA-256 hash (a short fingerprint of the bytes) and looks for a not-deleted document of this brand with the same fingerprint. If found, 409 "duplicate".
5. (lines 90-92) Picks a new id, builds a storage path like `workspaces/<ws>/brands/<brand>/knowledge/<doc>/<clean file name>` and saves the bytes in file storage (`get_store`).
6. (lines 93-106) Creates the `KnowledgeDocument` row with name, type, size, fingerprint, storage path and `status="uploaded"`.
7. (lines 107-116) Adds an audit row ("upload") and commits.
8. (lines 117-125) `jobs.enqueue` makes a `jobs` row and hands `ingest_document_job` to the ARQ worker. ARQ = the background job runner that uses Redis as its queue.
9. (lines 126-129) If queuing fails, marks the document "failed" with a "Delete and upload again" message, commits, and re-raises the error.
10. (lines 130-131) Reloads and returns the document.

**Used by:** `upload_knowledge` route in `modules/knowledge/router.py` (POST `/brands/{brand_id}/knowledge`).

### `run_ingestion`  ·  [backend/app/modules/knowledge/service.py:168](backend/app/modules/knowledge/service.py:168)  (lines 168–224)

```python
async def run_ingestion(session: AsyncSession, doc_id: uuid.UUID) -> KnowledgeDocument:
    """The worker's pipeline. Idempotent: re-running replaces the document's chunks."""
    doc = await session.get(KnowledgeDocument, doc_id)
    if not doc or doc.deleted_at is not None:
        raise NOT_FOUND
    try:
        await _set_status(session, doc, "extracting")
        data = await get_store().get(doc.storage_key)
        kind = detect_kind(doc.filename, data)
        pages = BrandFileLoader(kind, data, {"filename": doc.filename}).load()
        full_text = "\n\n".join(p.page_content for p in pages).strip()
        if not full_text:
            raise UnsupportedFile(
                "No text found. Scanned PDFs (images of text) aren't supported yet."
            )
        doc.extracted_text = full_text
        doc.flagged_injection = find_injection(full_text) is not None

        await _set_status(session, doc, "chunking")
        chunks = split_documents(pages)

        await _set_status(session, doc, "embedding")
        embeddings = GeminiLangChainEmbeddings()
        vectors = await embeddings.aembed_documents([c.page_content for c in chunks])

        await session.execute(delete(KnowledgeChunk).where(KnowledgeChunk.document_id == doc.id))
        for i, (c, v) in enumerate(zip(chunks, vectors, strict=True)):
            section = c.metadata.get("section")
            session.add(
                KnowledgeChunk(
                    workspace_id=doc.workspace_id,
                    brand_id=doc.brand_id,
                    document_id=doc.id,
                    chunk_index=i,
                    text=c.page_content,
                    section=str(section)[:300] if section else None,
                    page=c.metadata.get("page"),
                    doc_type=doc.doc_type,
                    token_count=approx_tokens(c.page_content),
                    embedding=v,
                    embedding_model=embeddings.model_name,
                )
            )
        doc.chunk_count = len(chunks)
        doc.error = None
        doc.status = "ready"
        await session.commit()
    except (UnsupportedFile, EmbeddingError) as exc:
        await session.rollback()
        doc.status, doc.error = "failed", str(exc)[:500]
        await session.commit()
    except Exception:
        log.exception("ingestion failed for %s", doc_id)
        await session.rollback()
        doc.status, doc.error = "failed", "Processing failed unexpectedly. Try uploading again."
        await session.commit()
    return doc
```

**What it's for:** The background work for one uploaded document: read its text, cut it into small pieces ("chunks"), turn each piece into an embedding, and save the pieces so the AI can search them later. Embedding = a list of numbers that captures the meaning of a text; texts with similar meaning get similar numbers. It is safe to run twice: it replaces the old chunks.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | a database connection opened by the worker |
| `doc_id` | `uuid.UUID` | the id of the `KnowledgeDocument` to process |

**Output:** `KnowledgeDocument` — the same document, now with `status="ready"` and `chunk_count` set, or `status="failed"` with an `error` message. Raises `AppError 404 "not_found"` only if the document is missing or deleted; every other problem is caught and saved as "failed". Side effects: commits each status change (`extracting`, `chunking`, `embedding`, then `ready` or `failed`), deletes old chunks and saves new `KnowledgeChunk` rows.

**Step by step**
1. (lines 170-172) Loads the document; stops with 404 if it doesn't exist or was deleted.
2. (lines 174-177) Sets status "extracting", reads the file back from storage, checks its kind again, and `BrandFileLoader` turns it into pages of text (one per PDF page; one for DOCX/TXT/MD).
3. (lines 178-182) Joins all the text. If there is none (for example a scanned PDF that is only pictures), it fails with "No text found...".
4. (lines 183-184) Saves the full text, and `find_injection` marks the document as `flagged_injection` if the text contains phrases that look like instructions to an AI ("prompt injection"). Flagged documents are left out of AI answers later.
5. (lines 186-187) Sets status "chunking" and `split_documents` cuts the pages into chunks of about 300 words.
6. (lines 189-191) Sets status "embedding" and sends all chunk texts to Gemini to get one embedding (768 numbers) per chunk.
7. (line 193) Deletes this document's old chunks (so a re-run doesn't make copies).
8. (lines 194-210) Saves one `KnowledgeChunk` row per chunk: its text, position, section heading, page, doc type, rough token count, embedding and the embedding model name.
9. (lines 211-214) Sets `chunk_count`, clears the error, sets status "ready" and commits.
10. (lines 215-218) If the file can't be read or embedding fails, undoes the half-done work (`rollback`) and saves "failed" with that error message.
11. (lines 219-223) Any other error is logged and saved as "failed" with a general message.
12. (line 224) Returns the document.

**Used by:** `ingest_document_job` in `workers/worker.py`.

### `split_documents`  ·  [backend/app/ai/rag/pipeline.py:130](backend/app/ai/rag/pipeline.py:130)  (lines 130–141)

```python
def split_documents(docs: list[Document]) -> list[Document]:
    """Recursive split; each chunk keeps page + gets a `section` label for citations."""
    splitter = make_splitter()
    chunks: list[Document] = []
    for doc in docs:
        if not doc.page_content.strip():
            continue
        for c in splitter.split_documents([doc]):
            start = int(c.metadata.get("start_index", 0))
            c.metadata["section"] = _nearest_heading(doc.page_content, start)
            chunks.append(c)
    return chunks
```

**What it's for:** Cuts pages of text into smaller overlapping pieces ("chunks") of about 300 words, and labels each chunk with the nearest heading above it, so answers can say where they came from.

**Input**

| Name | Type | What it is |
|---|---|---|
| `docs` | `list[Document]` | LangChain `Document`s (text + metadata such as `page` and `filename`), usually one per page |

**Output:** `list[Document]` — the chunks. Each keeps its page's metadata and also gets `start_index` (where it starts in the page) and `section` (the heading, or `None`). No errors or side effects.

**Step by step**
1. (line 132) `make_splitter` (line 108) builds LangChain's `RecursiveCharacterTextSplitter`: chunks of 300 words with 50 words of overlap, measured in words. "Recursive" means it first tries to cut at paragraph breaks, then lines, then spaces.
2. (lines 134-136) Goes through each page and skips empty ones.
3. (line 137) Splits the page into chunks.
4. (lines 138-140) For each chunk, `_nearest_heading` (line 117) finds the last Markdown heading (`# ...`) above the chunk's start, saves it as `section`, and adds the chunk to the list.
5. (line 141) Returns all chunks.

**Used by:** `run_ingestion` in `modules/knowledge/service.py`, and the test tool `ai/evals/retrieval_eval.py`.

### `retrieve`  ·  [backend/app/ai/rag/retrieval.py:29](backend/app/ai/rag/retrieval.py:29)  (lines 29–75)

```python
async def retrieve(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    query: str,
    k: int = 6,
    doc_types: list[str] | None = None,
    exclude_flagged: bool = False,
) -> list[Retrieved]:
    [vector] = await get_embedder().embed([query], task="query")
    # HNSW + a WHERE filter can return fewer than k rows; pgvector >= 0.8 iterative
    # scans keep searching until enough rows pass the filter.
    await session.execute(text("SET LOCAL hnsw.iterative_scan = relaxed_order"))
    await session.execute(text("SET LOCAL hnsw.ef_search = 100"))
    distance = KnowledgeChunk.embedding.cosine_distance(vector)
    stmt = (
        select(KnowledgeChunk, KnowledgeDocument.filename, distance.label("distance"))
        .join(KnowledgeDocument, KnowledgeDocument.id == KnowledgeChunk.document_id)
        .where(
            KnowledgeChunk.workspace_id == workspace_id,
            KnowledgeChunk.brand_id == brand_id,
            KnowledgeChunk.embedding.is_not(None),
            KnowledgeDocument.deleted_at.is_(None),
            KnowledgeDocument.status == "ready",
        )
        .order_by(distance)
        .limit(k)
    )
    if doc_types:
        stmt = stmt.where(KnowledgeChunk.doc_type.in_(doc_types))
    if exclude_flagged:
        stmt = stmt.where(KnowledgeDocument.flagged_injection.is_(False))
    rows = (await session.execute(stmt)).all()
    return [
        Retrieved(
            chunk_id=c.id,
            document_id=c.document_id,
            filename=filename,
            doc_type=c.doc_type,
            section=c.section,
            page=c.page,
            score=round(1 - float(dist), 4),
            text=c.text,
        )
        for c, filename, dist in rows
    ]
```

**What it's for:** Finds the pieces of a brand's documents whose meaning is closest to a question. This is the "R" (retrieval) in RAG = Retrieval-Augmented Generation: first find the right text, then give it to the AI. It only ever searches one brand in one workspace, and the filter is inside the SQL itself.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection |
| `workspace_id` | `uuid.UUID` | only chunks from this workspace |
| `brand_id` | `uuid.UUID` | only chunks from this brand |
| `query` | `str` | the question or search text |
| `k` | `int` | how many chunks to return (default 6) |
| `doc_types` | `list[str] \| None` | optional: only these document types |
| `exclude_flagged` | `bool` | `True` = skip documents flagged for prompt injection (default `False`) |

**Output:** `list[Retrieved]` — up to `k` chunks, closest first. Each has `chunk_id`, `document_id`, `filename`, `doc_type`, `section`, `page`, `score` (1 = same meaning, lower = less similar) and `text`. Can raise `EmbeddingError` if Gemini can't make the embedding. No data is changed.

**Step by step**
1. (line 39) Turns the question into an embedding (a list of numbers that captures meaning), using the "query" mode of Gemini embeddings.
2. (lines 42-43) Sets two pgvector options for this transaction only (`SET LOCAL`). pgvector = the Postgres add-on that stores and compares embeddings; HNSW = its fast search index. These options make it keep searching until it finds enough rows that pass the filters.
3. (line 44) Defines "cosine distance" between each chunk's embedding and the question's embedding (0 = same direction, so same meaning).
4. (lines 45-57) Builds the query: chunk + file name + distance, joined to its document, only this workspace and brand, only chunks with an embedding, only documents that are not deleted and are "ready", sorted by distance, at most `k` rows.
5. (lines 58-61) Adds the optional filters: document types, and leaving out flagged documents.
6. (lines 62-75) Runs the query and turns each row into a `Retrieved` object; `score` = 1 - distance, rounded to 4 decimals.

**Used by:** `answer_question` in `ai/rag/answer.py`; `BrandRetriever` in `ai/rag/pipeline.py` (used by `search` in `modules/knowledge/service.py`); `retrieve_knowledge` in `ai/agents/tools.py`; `analyse` in `ai/reels.py`; `write_script` in `modules/reels/ai_jobs.py`.

### `answer_question`  ·  [backend/app/ai/rag/answer.py:73](backend/app/ai/rag/answer.py:73)  (lines 73–109)

```python
async def answer_question(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    brand_name: str,
    question: str,
    k: int = 5,
) -> Answer:
    passages = await retrieve(
        session,
        workspace_id=workspace_id,
        brand_id=brand_id,
        query=question,
        k=k,
        exclude_flagged=True,
    )
    if not passages:
        return Answer(NO_DOCUMENTS, False, None, PROMPT_VERSION)

    llm = get_llm()
    result = await llm.generate_json(
        system=_PROMPT.safe_substitute(brand=brand_name),
        user=build_user_prompt(question, passages),
        schema=ANSWER_SCHEMA,
    )
    found = bool(result.data.get("found"))
    text = str(result.data.get("answer") or "").strip() or NOT_FOUND
    # Keep only citations that point at a passage we actually sent.
    cited = {
        int(n)
        for n in result.data.get("sources") or []
        if isinstance(n, int) and 1 <= n <= len(passages)
    }
    if not found:
        text, cited = NOT_FOUND, set()
    return Answer(text, found, result.model, PROMPT_VERSION, passages, cited)
```

**What it's for:** Answers a question using only the brand's own documents. It finds the closest passages, sends them with the question to the AI, and returns the answer with the passages it cited. If the documents don't contain the answer, it says so instead of guessing.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection |
| `workspace_id` | `uuid.UUID` | the caller's workspace |
| `brand_id` | `uuid.UUID` | which brand's documents to search |
| `brand_name` | `str` | the brand name, put into the AI instructions |
| `question` | `str` | the user's question |
| `k` | `int` | how many passages to send to the AI (default 5) |

**Output:** `Answer` — `answer` (text), `found` (`True` if the documents had the answer), `model` (which AI model answered, or `None`), `prompt_version` (`"knowledge_answer/v1"`), `passages` (the chunks sent) and `cited` (numbers of the passages the answer used, starting at 1). Can raise `EmbeddingError` (from `retrieve`) or `LLMError` (from the AI); the caller turns these into `AppError 503`. No data is changed.

**Step by step**
1. (lines 82-89) Calls `retrieve` for the `k` closest passages, leaving out documents flagged for prompt injection.
2. (lines 90-91) If nothing was found, returns the fixed message "This brand has no ready documents yet..." with `found=False`.
3. (lines 93-98) Asks the AI for a JSON answer. The system instructions come from the file `ai/llm/prompts/knowledge_answer_v1.md` with the brand name filled in. The user message (`build_user_prompt`) holds the numbered passages inside a `<retrieved_context>` block, with `<` and `>` made harmless, then the question. `ANSWER_SCHEMA` forces the reply to have `found`, `answer` and `sources`.
4. (lines 99-100) Reads `found` and the answer text; an empty answer becomes "I couldn't find that in this brand's documents."
5. (lines 102-106) Keeps only cited numbers that are whole numbers between 1 and the number of passages sent, so the AI can't cite a passage that doesn't exist.
6. (lines 107-108) If the AI said "not found", the text becomes the "couldn't find" message and the citations are cleared.
7. (line 109) Returns the `Answer`.

**Used by:** `ask` in `modules/knowledge/service.py` (called by the knowledge router's ask route in `modules/knowledge/router.py`).

---

## F. The AI engine and the content agent

### ⭐ `run_workflow`  ·  [backend/app/ai/agents/runner.py:141](backend/app/ai/agents/runner.py:141)  (lines 141–256)

```python
async def run_workflow(run_id: uuid.UUID, resume: dict[str, Any] | None = None) -> str:
    """Run (or resume) the graph until it finishes, fails or pauses. Returns the status."""
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, run_id)
        if run is None or run.status in ("completed", "failed"):
            return run.status if run else "missing"
        if run.status in ("awaiting_approval", "awaiting_input") and resume is None:
            return run.status  # a stray retry; only a decision or an answer resumes it
        ctx = RunContext(
            run_id=run.id,
            workspace_id=run.workspace_id,
            llm_calls=run.llm_calls,
            tokens=run.total_tokens,
            cost_usd=float(run.cost_usd or 0),
        )
        start = initial_state(run)
        intent = run.intent
        run.status = "running"
        run.started_at = run.started_at or datetime.now(UTC)
        await s.commit()

    token = activate(ctx)
    bus, key = get_bus(), str(run_id)
    cfg: RunnableConfig = {
        "configurable": {"thread_id": key},
        "recursion_limit": RECURSION_LIMIT,
    }
    message: str
    try:
        kind = graph_kind(intent)
        graph = await get_graph(kind)
        snapshot = await graph.aget_state(cfg)
        if resume is not None:
            inp: Any = Command(resume=resume)
        elif kind == "onboarding" and snapshot.next and _waiting(snapshot):
            # Paused for the owner (e.g. the worker restarted): only their answer continues.
            return await _onboarding_paused(run_id, _waiting(snapshot))
        elif "human_approval" in snapshot.next:
            # Paused for approval: only a reviewer's decision may continue it.
            await _update(run_id, status="awaiting_approval", approval_status="pending")
            return "awaiting_approval"
        elif snapshot.next:
            inp = None  # crashed mid-run: continue from the last checkpoint
            log.info("resuming run from checkpoint", extra={"run_id": key})
        else:
            inp = start
        await graph.ainvoke(inp, cfg)
        snapshot = await graph.aget_state(cfg)
        if snapshot.next and kind == "onboarding":
            return await _onboarding_paused(run_id, _waiting(snapshot))
        if snapshot.next:  # paused at an interrupt
            await _update(run_id, status="awaiting_approval", approval_status="pending")
            async with get_sessionmaker()() as s:
                await _drafts_ready(s, run_id)
                await s.commit()
            await bus.publish(
                key,
                event(
                    key,
                    "end",
                    "awaiting_approval",
                    "Drafts ready: check them, then send the campaign for review",
                ),
            )
            return "awaiting_approval"
        values = snapshot.values
        drafts = values.get("drafts") or []
        await _update(
            run_id,
            status="completed",
            finished_at=datetime.now(UTC),
            approval_status=values.get("approval_status", "none"),
        )
        if kind != "content":
            if kind == "onboarding":
                from app.modules.onboarding import service as onboarding

                await onboarding.finished(run_id)
            await forget(run_id)  # the feed or the posts it read (or the document) aren't kept
            done_msg = DONE.get(kind, "Finished")
            await bus.publish(key, event(key, "end", "done", done_msg))
            return "completed"
        extra: dict[str, Any] = {}
        if drafts and drafts[0].get("content_id"):
            extra["content_id"] = drafts[0]["content_id"]
        done = {
            "single_post": "Draft saved",
            "revise": "Revision saved: check it and send it for review",
        }.get(intent, "Campaign run finished")
        await bus.publish(key, event(key, "end", "done", done, **extra))
        return "completed"
    except NodeCancelledError as exc:
        # The worker is shutting down mid-node. Leave the run "running": its checkpoint
        # is intact and the worker's startup hook resumes it from the last finished node.
        log.warning("run interrupted by shutdown; will resume", extra={"run_id": key})
        raise asyncio.CancelledError() from exc
    except (RunFailed, LLMError, EmbeddingError) as exc:
        message = str(exc)
    except AppError as exc:  # e.g. the brand was deleted while the run was queued
        message = exc.message
    except Exception:
        log.exception("workflow run %s failed", run_id)
        message = "The agents stopped unexpectedly. Try again."
    finally:
        deactivate(token)
    await _update(run_id, status="failed", error=message[:500], finished_at=datetime.now(UTC))
    if graph_kind(intent) != "content":
        # A failed run isn't resumed (only paused content runs are), so its checkpoint (the
        # feed or competitor captions it read) isn't kept either.
        await forget(run_id)
    if intent == "onboarding":
        from app.modules.onboarding import service as onboarding

        await onboarding.failed(run_id, message)
    await bus.publish(key, event(key, "end", "failed", message))
    return "failed"
```

**What it's for:** This is the main "engine start" for every AI run. It runs one graph (a chain of AI steps) from start to finish, or continues a paused one, and records the final status on the `WorkflowRun` row.

**Input**

| Name | Type | What it is |
|---|---|---|
| `run_id` | `uuid.UUID` | the id of the `WorkflowRun` row to run |
| `resume` | `dict[str, Any] \| None` | `None` for a normal start. Otherwise the person's answer that un-pauses the run, e.g. `{"action": "approve", "comment": ..., "user_id": ...}` from a reviewer, or the owner's answers in onboarding |

**Output:** `str` — the run's status: `"completed"`, `"failed"`, `"awaiting_approval"`, `"awaiting_input"` (onboarding waits for the owner), or `"missing"` if the row does not exist. Side effects: updates the `WorkflowRun` row (status, times, error, approval status), sends live events on the event bus (the stream the browser listens to), sends "drafts ready" notifications, and deletes saved checkpoints for non-content runs. It never raises for a normal failure: it saves `status="failed"` with a short error message instead. The only thing it re-raises is `asyncio.CancelledError` when the worker shuts down mid-step.

**Step by step**
1. (lines 143–148) Loads the run. If it is already finished, or it is paused and no answer was given, it returns at once (a stray retry must not restart it).
2. (lines 149–155) Builds a `RunContext`: the run's private "wallet" holding the model-call count, tokens and cost so far, so the limits in `call_llm` keep counting across a resume.
3. (lines 156–160) Builds the starting state with `initial_state(run)`, marks the run `"running"`, saves the start time.
4. (lines 162–167) Activates the context (every node can now find it with `current()`) and makes the config. `thread_id` = the run id: the checkpointer (it saves the graph's state to Postgres after every step) uses it to find this run's saved state. `recursion_limit` = 40 steps at most.
5. (lines 170–172) Picks the graph kind from the intent (`content`, `onboarding`, `brand_update`, `competitor_discovery`, `competitor_insights`), gets the compiled graph, and reads its saved state ("snapshot"). `snapshot.next` lists the steps still to run; empty means it has not started or is finished.
6. (lines 173–186) Decides what to feed the graph: the answer wrapped in `Command(resume=...)` if one was given; for a paused onboarding or a run paused at `human_approval`, it just re-marks it as waiting and returns; `None` if it crashed mid-run (continue from the last saved step); otherwise the fresh start state.
7. (line 187) Runs the graph with `ainvoke`. This goes node by node until the end or until a node calls `interrupt` (interrupt = the graph pauses and saves itself until a person answers).
8. (lines 188–190) Reads the state again. An onboarding run that stopped early is waiting for the owner, so `_onboarding_paused` stores the question and returns `"awaiting_input"`.
9. (lines 191–205) A content run that stopped early is paused at `human_approval`: sets `awaiting_approval` / `pending`, calls `_drafts_ready` (notifies the campaign's creator, or the reviewers if there is no campaign), sends an `end` event, returns `"awaiting_approval"`.
10. (lines 206–213) Otherwise the graph finished: marks the run `completed` with the finish time and the final `approval_status`.
11. (lines 214–222) For non-content runs: tells the onboarding service it finished (onboarding only), deletes the checkpoints with `forget` (the feed or posts it read are not kept), sends a "done" event.
12. (lines 223–231) For content runs: sends a "done" event with a message for the intent ("Draft saved", "Revision saved...", or "Campaign run finished") and the first draft's `content_id` so the page can open it.
13. (lines 232–236) Worker shutting down mid-step: leaves the run `"running"` so the worker's startup hook resumes it later, and re-raises as `CancelledError`.
14. (lines 237–245) Any other error becomes a short message: `RunFailed`/`LLMError`/`EmbeddingError` text as-is, `AppError.message`, or a generic "The agents stopped unexpectedly" for anything else. `finally` always deactivates the context.
15. (lines 246–256) On failure: saves `failed` with the error (max 500 characters), deletes checkpoints for non-content runs, tells the onboarding service, sends a `failed` event, returns `"failed"`.

**Used by:** `run_workflow_job` in `backend/app/workers/worker.py` (the ARQ background job). That job is queued by `create_run`, `create_revision_run` and `resume` in `backend/app/modules/workflows/service.py`, by the onboarding, competitor and insight services, and by the worker's `startup` hook to restart stuck runs.

### ⭐ `recorded`  ·  [backend/app/ai/agents/graph.py:110](backend/app/ai/agents/graph.py:110)  (lines 110–180)

```python
def recorded(name: str, fn: NodeFn) -> Callable[[Any], Awaitable[dict[str, Any]]]:
    """Wrap a node: workflow_steps row, start/finish events, timeout, token accounting."""

    async def run(state: Any) -> dict[str, Any]:
        ctx = current()
        ctx.step_tokens_in = ctx.step_tokens_out = 0
        t0 = time.monotonic()
        run_id = uuid.UUID(state["run_id"])
        async with get_sessionmaker()() as s:
            # A node interrupted (approval) or killed mid-way left a "running" row: reuse it.
            step = await s.scalar(
                select(WorkflowStep).where(
                    WorkflowStep.run_id == run_id,
                    WorkflowStep.node == name,
                    WorkflowStep.status == "running",
                )
            )
            if step is None:
                step = WorkflowStep(
                    workspace_id=ctx.workspace_id,
                    run_id=run_id,
                    node=name,
                    status="running",
                    input_summary=_input_summary(name, state),
                    started_at=datetime.now(UTC),
                )
                s.add(step)
                await s.commit()
            step_id = step.id
        await ctx.emit(name, "started", STARTED.get(name, name))

        async def finish(status: str, output: str = "", error: str | None = None) -> None:
            async with get_sessionmaker()() as s:
                st = await s.get(WorkflowStep, step_id)
                run_row = await s.get(WorkflowRun, run_id)
                if st:
                    st.status = status
                    st.output_summary = output[:500]
                    st.error = error[:500] if error else None
                    st.latency_ms = int((time.monotonic() - t0) * 1000)
                    st.tokens_in, st.tokens_out = ctx.step_tokens_in, ctx.step_tokens_out
                    st.finished_at = datetime.now(UTC) if status != "running" else None
                if run_row:
                    run_row.llm_calls = ctx.llm_calls
                    run_row.total_tokens = ctx.tokens
                    run_row.cost_usd = round(ctx.cost_usd, 6)
                await s.commit()

        try:
            limit = TIMEOUTS.get(name, NODE_TIMEOUT_S)
            update, summary = await asyncio.wait_for(fn(state), limit)
        except GraphInterrupt:
            waiting = WAITING.get(name, "Waiting for a reviewer to approve")
            await finish("running", WAITING.get(name, "Waiting for approval"))
            await ctx.emit(name, "waiting", waiting)
            raise
        except TimeoutError:
            msg = f"This step took longer than {limit} s and was stopped."
            await finish("failed", error=msg)
            await ctx.emit(name, "failed", msg)
            raise RunFailed(msg) from None
        except Exception as exc:
            msg = str(exc) or type(exc).__name__
            await finish("failed", error=msg)
            await ctx.emit(name, "failed", msg)
            raise
        await finish("completed", summary)
        await ctx.emit(name, "completed", summary)
        return update

    return run
```

**What it's for:** A wrapper put around every node (one AI step) when a graph is built. It writes a `workflow_steps` row for the Activity log, sends "started / completed / failed / waiting" live events, stops a step that runs too long, and saves token and cost counts. The node itself only has to return `(update, summary)`.

**Input**

| Name | Type | What it is |
|---|---|---|
| `name` | `str` | the node's name, e.g. `"content_creation"` |
| `fn` | `NodeFn` | the node function: takes the state, returns `(update_dict, summary_text)` |

**Output:** `Callable` — a new async function `run(state)` that LangGraph calls as the node. That function returns only the `update` dict (the summary goes into the step row and the event). Side effects: creates/updates a `WorkflowStep` row, updates `llm_calls`, `total_tokens`, `cost_usd` on the `WorkflowRun` row, sends events. Errors: a timeout becomes `RunFailed("This step took longer than N s and was stopped.")`; other errors are re-raised after the step is marked failed; `GraphInterrupt` (a pause) is re-raised so LangGraph can pause.

**Step by step**
1. (lines 113–117) Inside `run`: gets the run's context, resets the per-step token counters to 0, starts a timer, reads the run id from the state.
2. (lines 118–138) Looks for a step row for this node that is still `"running"` (left by a pause or a crash) and reuses it; otherwise creates a new row with a short input summary from `_input_summary`.
3. (line 139) Sends the "started" event with a friendly text from `STARTED` (e.g. "Drafting").
4. (lines 141–156) Defines `finish()`: saves the step's status, output summary, error, time taken (ms), tokens in/out, finish time, and copies the run totals (calls, tokens, cost) to the run row.
5. (lines 158–160) Runs the node with a time limit: 180 seconds, or 420 for `creative_asset` (`TIMEOUTS`).
6. (lines 161–165) If the node paused (`GraphInterrupt`): keeps the step `"running"` with a "waiting" text, sends a "waiting" event, and re-raises.
7. (lines 166–175) On timeout or any other error: marks the step failed, sends a "failed" event, raises.
8. (lines 176–178) On success: marks the step completed with the summary, sends a "completed" event, returns the `update` dict for LangGraph to merge into the state.

**Used by:** every graph builder in `backend/app/ai/agents/graph.py`: `build_graph`, `build_onboarding_graph`, `build_brand_update_graph`, `build_competitor_graph`, `build_insight_graph`.

### ⭐ `call_llm`  ·  [backend/app/ai/agents/context.py:63](backend/app/ai/agents/context.py:63)  (lines 63–144)

```python
async def call_llm(
    *,
    node: str,
    purpose: str,
    prompt_version: str,
    system: str,
    user: str,
    schema: dict[str, Any] | None,
    temperature: float = 0.7,
    max_tokens: int = 2048,
    images: list[tuple[bytes, str]] | None = None,
    image_labels: list[str] | None = None,
    web_search: bool = False,
) -> LLMResult:
    """The only way nodes reach the model: budget check, call, llm_calls row, counters.
    `images` are shown to the text model as data (e.g. a brand's recent post photos), each
    after its name in `image_labels` when the answer has to say which one it means.
    `web_search` lets the model search Google first (competitor discovery)."""
    ctx = current()
    if ctx.llm_calls >= MAX_LLM_CALLS:
        raise RunFailed(f"This run hit its limit of {MAX_LLM_CALLS} model calls.")
    if ctx.tokens >= MAX_TOKENS_PER_RUN:
        raise RunFailed("This run used its token budget.")
    ctx.llm_calls += 1
    llm = get_llm()
    s = get_settings()
    try:
        # Only pass images when there are some, so text-only adapters keep working.
        extra: dict[str, Any] = {"images": images} if images else {}
        if images and image_labels:
            extra["image_labels"] = image_labels
        if web_search:
            extra["web_search"] = True
        res = await llm.generate_json(
            system=system,
            user=user,
            schema=schema,
            temperature=temperature,
            max_tokens=max_tokens,
            **extra,
        )
    except LLMError as exc:
        async with get_sessionmaker()() as session:
            session.add(
                LLMCall(
                    workspace_id=ctx.workspace_id,
                    run_id=ctx.run_id,
                    node=node,
                    purpose=purpose,
                    model=getattr(llm, "model_name", "unknown"),
                    prompt_version=prompt_version,
                    status="error",
                    error=str(exc)[:500],
                )
            )
            await session.commit()
        raise
    cost = round(
        res.tokens_in * s.llm_price_in_per_m / 1e6 + res.tokens_out * s.llm_price_out_per_m / 1e6,
        6,
    )
    ctx.tokens += res.tokens_in + res.tokens_out
    ctx.cost_usd += cost
    ctx.step_tokens_in += res.tokens_in
    ctx.step_tokens_out += res.tokens_out
    async with get_sessionmaker()() as session:
        session.add(
            LLMCall(
                workspace_id=ctx.workspace_id,
                run_id=ctx.run_id,
                node=node,
                purpose=purpose,
                model=res.model,
                prompt_version=prompt_version,
                tokens_in=res.tokens_in,
                tokens_out=res.tokens_out,
                cost_usd=cost,
                latency_ms=res.latency_ms,
            )
        )
        await session.commit()
    return res
```

**What it's for:** The only door nodes use to talk to the AI model (the LLM, large language model). It checks the run's limits first, calls the model, then logs the call (model, tokens, cost) in the `llm_calls` table and adds the numbers to the run's counters.

**Input**

| Name | Type | What it is |
|---|---|---|
| `node` | `str` | which node is calling, e.g. `"content_strategy"` (saved on the log row) |
| `purpose` | `str` | why, e.g. `"content_create"` (saved on the log row) |
| `prompt_version` | `str` | the prompt's version name, e.g. `"content_strategy/v1"` |
| `system` | `str` | the system prompt (the model's standing instructions) |
| `user` | `str` | the user message (the actual task and data) |
| `schema` | `dict[str, Any] \| None` | the JSON shape the answer must follow, or `None` |
| `temperature` | `float` | creativity, default `0.7` (lower = more predictable) |
| `max_tokens` | `int` | longest answer allowed, default `2048` tokens (a token is about 3/4 of a word) |
| `images` | `list[tuple[bytes, str]] \| None` | optional pictures (bytes + type) for the model to look at |
| `image_labels` | `list[str] \| None` | a name for each picture, e.g. `"Photo 3"`, sent right before it, so the answer can say which one it means |
| `web_search` | `bool` | `True` lets the model search Google first (used for competitor discovery) |

**Output:** `LLMResult` — the answer: `data` (the JSON dict), `model`, `tokens_in`, `tokens_out`, `latency_ms` (plus web sources when searching). Raises `RunFailed` if the run already made 25 model calls (`MAX_LLM_CALLS`) or used 200,000 tokens (`MAX_TOKENS_PER_RUN`). Re-raises `LLMError` if the model call fails (after saving an `"error"` log row). Side effect: one `LLMCall` row per call.

**Step by step**
1. (lines 81–85) Gets the run's context and stops with `RunFailed` if a limit is already reached.
2. (lines 86–88) Counts this call (even if it later fails) and gets the model adapter and settings.
3. (lines 89–103) Adds `images` / `image_labels` / `web_search` only when used (so text-only adapters still work), then calls `llm.generate_json(...)`.
4. (lines 104–119) If the model fails: saves an `LLMCall` row with `status="error"` and the error text, then re-raises.
5. (lines 120–123) Works out the cost in US dollars from the token counts and the prices in settings (per million tokens in and out).
6. (lines 124–127) Adds tokens and cost to the run totals and to the current step's counters (which `recorded` saves on the step row).
7. (lines 128–144) Saves a success `LLMCall` row and returns the result.

**Used by:** `content_strategy` in `nodes.py`, `write_draft` in `backend/app/modules/content/generation.py` (used by `content_creation`), and nodes in `onboarding.py`, `brand_update.py`, `competitors.py` and `insights.py`.

### `check`  ·  [backend/app/ai/agents/tools.py:73](backend/app/ai/agents/tools.py:73)  (lines 73–77)

```python
def check(node: str, tool: str) -> None:
    if tool not in ALLOWLIST.get(node, frozenset()):
        log.warning("blocked tool call", extra={"node": node, "tool": tool})
        raise ToolNotAllowed(f"{node} may not call {tool}")
    log.info("tool call", extra={"node": node, "tool": tool})
```

**What it's for:** A safety gate. Each node is only allowed to use certain tools (listed in `ALLOWLIST`, e.g. `calendar` may only call `propose_slots`). Every tool calls `check` first, so a node can never use a tool it should not, and every tool use is logged.

**Input**

| Name | Type | What it is |
|---|---|---|
| `node` | `str` | the node asking, e.g. `"save_drafts"` |
| `tool` | `str` | the tool it wants, e.g. `"save_draft"` |

**Output:** `None` — nothing when allowed (it writes an info log line). Raises `ToolNotAllowed` (a kind of `PermissionError`) with the text "`node` may not call `tool`" when not allowed, after a warning log line.

**Step by step**
1. (line 74) Looks up the node's allowed tools; an unknown node gets an empty set, so it may use nothing.
2. (lines 75–76) Not allowed: logs a warning and raises `ToolNotAllowed`.
3. (line 77) Allowed: logs the tool call.

**Used by:** the first line of every agent tool: `get_brand_profile`, `retrieve_knowledge`, `save_draft`, `load_content`, `save_revision`, `set_review_status`, `propose_slots`, `generate_post_images` in `tools.py`, and the tools in `insight_tools.py`, `onboarding_tools.py` and `competitor_tools.py`.

### `find_injection`  ·  [backend/app/ai/guardrails/injection.py:22](backend/app/ai/guardrails/injection.py:22)  (lines 22–25)

```python
def find_injection(text: str) -> str | None:
    """Return the first suspicious phrase found, or None."""
    m = _RE.search(text)
    return m.group(0) if m else None
```

**What it's for:** A quick scan for "prompt injection": text hidden in a document or post that tries to give orders to the AI (for example "ignore all previous instructions"). It only finds such phrases; the caller decides what to do (flag the document, skip the post, and so on).

**Input**

| Name | Type | What it is |
|---|---|---|
| `text` | `str` | any untrusted text: an uploaded document, a caption, a bio |

**Output:** `str | None` — the first suspicious phrase found (exactly as written in the text), or `None` if the text looks clean. No errors, no side effects.

**Step by step**
1. (line 24) Searches the text with one big regular expression `_RE` (built from `_PATTERNS` at the top of the file, case ignored): phrases like "ignore previous instructions", "you are now a", "reveal your system prompt", `<system>` tags, "jailbreak".
2. (line 25) Returns the matched words, or `None`.

**Used by:** `run_ingestion` in `backend/app/modules/knowledge/service.py` (marks a document `flagged_injection`; `retrieve_knowledge` then skips flagged documents), `_flag` and `unsupported` in `onboarding.py`, `brand_update` in `brand_update.py`, `verify_accounts` in `competitors.py`, and `read_posts` in `insights.py`.

### ⭐ `validate_draft`  ·  [backend/app/ai/guardrails/content_checks.py:97](backend/app/ai/guardrails/content_checks.py:97)  (lines 97–222)

```python
def validate_draft(
    payload: DraftPayload,
    *,
    fmt: str,
    platform: str,
    rules: BrandRules,
    originals: Originals | None = None,
) -> ValidationReport:
    errors: list[ValidationIssue] = []
    warnings: list[ValidationIssue] = []
    text = full_text(payload)

    # Required fields
    if not payload.hook.strip():
        errors.append(
            ValidationIssue(code="missing_hook", message="The hook is empty.", field="hook")
        )
    if not payload.body.strip() and fmt != "carousel_outline":
        errors.append(
            ValidationIssue(code="missing_body", message="The body is empty.", field="body")
        )
    if not payload.cta.strip():
        warnings.append(
            ValidationIssue(code="missing_cta", message="No call to action.", field="cta")
        )

    # Brand rules
    for term in rules.words_to_avoid:
        if hit := find_term(text, term):
            errors.append(
                ValidationIssue(
                    code="banned_word",
                    message=f'Uses a word the brand avoids: "{term}"'
                    + (f' (found "{hit}")' if hit.lower() != term.lower() else "")
                    + ".",
                )
            )
    for claim in rules.claims_to_avoid:
        if hit := find_term(text, claim):
            errors.append(
                ValidationIssue(
                    code="banned_claim",
                    message=f'Makes a claim the brand avoids: "{claim}"'
                    + (f' (found "{hit}")' if hit.lower() != claim.lower() else "")
                    + ".",
                )
            )

    # Generic risky claims (skip ones already reported via the brand lists)
    reported = " ".join(e.message.lower() for e in errors)
    for pattern, label in RISKY_PATTERNS:
        if m := re.search(pattern, text, re.IGNORECASE):
            if m.group(0).lower() not in reported:
                errors.append(
                    ValidationIssue(
                        code="risky_claim",
                        message=f'Risky wording: "{m.group(0)}" reads as {label}.',
                    )
                )

    # Platform limits
    limit = PLATFORM_LIMITS.get(platform, 2200)
    length = len(caption_text(payload))
    if length > limit:
        errors.append(
            ValidationIssue(
                code="too_long",
                message=f"{length} characters; {platform} allows {limit}.",
                field="body",
            )
        )
    max_tags = MAX_HASHTAGS.get(platform, 30)
    if len(payload.hashtags) > max_tags:
        errors.append(
            ValidationIssue(
                code="hashtag_limit",
                message=f"{len(payload.hashtags)} hashtags; {platform} allows {max_tags}.",
                field="hashtags",
            )
        )
    if rng := _hashtag_range(rules.hashtag_policy):
        lo, hi = rng
        if not lo <= len(payload.hashtags) <= hi:
            warnings.append(
                ValidationIssue(
                    code="hashtag_policy",
                    message=f"{len(payload.hashtags)} hashtags; brand policy says {lo}-{hi}."
                    if lo
                    else f"{len(payload.hashtags)} hashtags; brand policy allows at most {hi}.",
                    field="hashtags",
                )
            )

    # Format specifics
    if fmt == "carousel_outline":
        n = len(payload.slides or [])
        if n == 0:
            errors.append(
                ValidationIssue(
                    code="missing_slides", message="A carousel needs slides.", field="slides"
                )
            )
        elif n > 20:
            errors.append(
                ValidationIssue(
                    code="too_many_slides",
                    message=f"{n} slides; the maximum is 20.",
                    field="slides",
                )
            )
        elif not 3 <= n <= 10:
            warnings.append(
                ValidationIssue(
                    code="slide_count", message=f"{n} slides; 3-10 works best.", field="slides"
                )
            )
    if platform == "instagram" and not (payload.alt_text or "").strip():
        warnings.append(
            ValidationIssue(
                code="missing_alt_text", message="Add alt text for accessibility.", field="alt_text"
            )
        )

    if originals:
        _check_originality(text, originals, errors, warnings)
    return ValidationReport(errors=errors, warnings=warnings, voice_score=None)
```

**What it's for:** Checks one written post with plain code (no AI), so the result is the same every time. It returns a list of errors (these block "Send for review") and warnings (only shown to the user): empty parts, banned words and claims, risky promises, platform length and hashtag limits, carousel slide count, alt text, and copying from competitors.

**Input**

| Name | Type | What it is |
|---|---|---|
| `payload` | `DraftPayload` | the post: `hook`, `body`, `cta`, `hashtags`, `alt_text`, `slides` (carousels) |
| `fmt` | `str` | the format, e.g. `"social_caption"`, `"carousel_outline"`, `"reel"` |
| `platform` | `str` | always `"instagram"` |
| `rules` | `BrandRules` | the brand's `words_to_avoid`, `claims_to_avoid` and `hashtag_policy` text |
| `originals` | `Originals \| None` | optional: stored competitor captions and names to compare against |

**Output:** `ValidationReport` — `errors` and `warnings` (each a `ValidationIssue` with `code`, `message`, optional `field`), and `voice_score=None`. No errors raised, no side effects.

**Step by step**
1. (lines 105–107) Starts two empty lists and joins all visible text (hook, body, CTA, hashtags, slide text) with `full_text`.
2. (lines 109–121) Required parts: empty hook = error `missing_hook`; empty body = error `missing_body` (not for carousels); no CTA (call to action) = warning `missing_cta`.
3. (lines 123–143) Brand rules: each word and claim the brand avoids is searched with `find_term` (exact match, or a close spelling like "guarenteed"). A hit = error `banned_word` or `banned_claim`.
4. (lines 145–155) Generic risky wording from `RISKY_PATTERNS` ("guaranteed", "100%", "cures", "risk-free", "clinically proven"...) = error `risky_claim`, unless the same words were already reported in step 3.
5. (lines 157–176) Platform limits: caption longer than the platform allows (Instagram 2,200 characters) = error `too_long`; more hashtags than allowed (30) = error `hashtag_limit`.
6. (lines 177–188) Brand hashtag policy: reads text like "3-5 hashtags" or "max 5" with `_hashtag_range`; outside that range = warning `hashtag_policy`.
7. (lines 190–212) Carousels: no slides = error, more than 20 = error, not 3–10 = warning.
8. (lines 213–218) Instagram post without alt text (a picture description for blind users) = warning `missing_alt_text`.
9. (lines 220–222) If competitor texts were given, `_check_originality` adds error `copies_competitor` (uses `copied`) or warning `names_competitor`. Returns the report.

**Used by:** `validation` node in `nodes.py`; `edit` in `backend/app/modules/content/service.py` (when a person edits a post); `add_planned` in `backend/app/modules/content/calendar.py`; `_checked_text` in `backend/app/modules/reels/jobs.py`.

### `copied`  ·  [backend/app/ai/guardrails/originality.py:59](backend/app/ai/guardrails/originality.py:59)  (lines 59–72)

```python
def copied(draft: str, caption: str) -> str | None:
    """The copied words if the draft takes RUN_WORDS in a row from the caption, or the
    reason if it's a light rewording of it; None if it's original."""
    ours, theirs = words(draft), words(caption)
    if len(ours) >= RUN_WORDS and len(theirs) >= RUN_WORDS:
        runs = _grams(theirs, RUN_WORDS)
        for i in range(len(ours) - RUN_WORDS + 1):
            if tuple(ours[i : i + RUN_WORDS]) in runs:
                return "“" + " ".join(ours[i : i + RUN_WORDS]) + "…”"
    if len(ours) >= MIN_WORDS and len(theirs) >= SHINGLE:
        mine = _grams(ours, SHINGLE)
        if mine and len(mine & _grams(theirs, SHINGLE)) / len(mine) >= REWORDED:
            return "most of its wording"
    return None
```

**What it's for:** Tells whether our text copies a competitor's caption. It catches two cases: 8 or more words in a row taken from the caption, or a light rewording where most small word groups are the same.

**Input**

| Name | Type | What it is |
|---|---|---|
| `draft` | `str` | our text (a post, hook or idea) |
| `caption` | `str` | one competitor caption to compare with |

**Output:** `str | None` — the copied words in quotes (lower-case, punctuation removed, e.g. `“the best way to start your morning is…”`), or `"most of its wording"` for a rewording, or `None` if the text is original. No side effects.

**Step by step**
1. (line 62) Splits both texts into lower-case words with `words()` (works for any language; hashtags and @mentions are dropped).
2. (lines 63–67) If both have at least 8 words (`RUN_WORDS`): makes every 8-word group of the caption, then slides an 8-word window over our text. The first match is returned in quotes.
3. (lines 68–71) If our text has at least 12 words (`MIN_WORDS`): makes all 3-word groups (`SHINGLE`) of both texts. If 60% (`REWORDED`) or more of our groups also appear in the caption, returns `"most of its wording"`.
4. (line 72) Otherwise returns `None`.

**Used by:** `_check_originality` in `backend/app/ai/guardrails/content_checks.py` (called by `validate_draft`); `clean_ideas` and `clean_rewrites` in `backend/app/ai/agents/insights.py`.

### `build_graph`  ·  [backend/app/ai/agents/graph.py:183](backend/app/ai/agents/graph.py:183)  (lines 183–211)

```python
def build_graph(checkpointer: BaseCheckpointSaver[Any]) -> CompiledStateGraph[Any, Any, Any, Any]:
    g: StateGraph[Any, Any, Any, Any] = StateGraph(WorkflowState)
    for name, fn in (
        ("supervisor", nodes.supervisor),
        ("brand_intelligence", nodes.brand_intelligence),
        ("content_strategy", nodes.content_strategy),
        ("content_creation", nodes.content_creation),
        ("validation", nodes.validation),
        ("save_drafts", nodes.save_drafts),
        ("creative_asset", nodes.creative_asset),
        ("human_approval", nodes.human_approval),
        ("calendar", nodes.calendar),
    ):
        g.add_node(name, recorded(name, fn))  # type: ignore[call-overload]
    g.add_edge(START, "supervisor")
    g.add_edge("supervisor", "brand_intelligence")
    g.add_conditional_edges(
        "brand_intelligence", nodes.route_after_brand, ["content_strategy", "content_creation"]
    )
    g.add_edge("content_strategy", "content_creation")
    g.add_edge("content_creation", "validation")
    g.add_conditional_edges(
        "validation", nodes.route_after_validation, ["content_creation", "save_drafts"]
    )
    g.add_edge("save_drafts", "creative_asset")
    g.add_conditional_edges("creative_asset", nodes.route_after_images, ["human_approval", END])
    g.add_conditional_edges("human_approval", nodes.route_after_approval, ["calendar", END])
    g.add_edge("calendar", END)
    return g.compile(checkpointer=checkpointer)
```

**What it's for:** Builds the content agent's graph: it lists the 9 steps (nodes) and draws the arrows (edges) between them, including the "choose a path" arrows. This is the map for single posts, campaigns and AI revisions.

**Input**

| Name | Type | What it is |
|---|---|---|
| `checkpointer` | `BaseCheckpointSaver[Any]` | where the graph saves its state after each step (Postgres, or in memory in tests) |

**Output:** `CompiledStateGraph` — the ready-to-run graph. No side effects.

**Step by step**
1. (line 184) Starts a graph whose shared state is `WorkflowState`.
2. (lines 185–196) Adds the 9 nodes, each wrapped with `recorded` (step log, events, timeout).
3. (lines 197–198) Fixed path: START → `supervisor` → `brand_intelligence`.
4. (lines 199–202) After `brand_intelligence`, `route_after_brand` chooses: campaigns go to `content_strategy` (plan first), others go straight to `content_creation`. `content_strategy` always goes on to `content_creation`.
5. (lines 203–206) `content_creation` → `validation`. Then `route_after_validation`: back to `content_creation` if any draft has errors and fewer than 2 revisions were made (`MAX_REVISIONS`), else `save_drafts`.
6. (lines 207–208) `save_drafts` → `creative_asset` (images). Then `route_after_images`: campaigns go to `human_approval`, others end.
7. (lines 209–211) `route_after_approval`: approved goes to `calendar`, else end. `calendar` → END. Compiles the graph with the checkpointer.

**Used by:** `get_graph("content")` in `graph.py`, through the `BUILDERS` table (which `run_workflow` calls).

### `supervisor`  ·  [backend/app/ai/agents/nodes.py:156](backend/app/ai/agents/nodes.py:156)  (lines 156–174)

```python
async def supervisor(state: WorkflowState) -> Out:
    intent = state["intent"]
    if intent == "revise":
        return await _revision_intake(state)
    slots = plan_slots(state["request"], intent)
    if intent == "single_post":
        s = slots[0]
        summary = f"Single post: {FORMAT_LABEL[s['format']]} for {PLATFORM_LABEL[s['platform']]}"
    else:
        names = sorted({PLATFORM_LABEL[s["platform"]] for s in slots})
        summary = f"Campaign: {_plural(len(slots), 'post')} across {', '.join(names)}"
    constraints = {
        "channels": sorted({s["platform"] for s in slots}),
        "formats": [s["format"] for s in slots],
        "tone": slots[0]["tone"],
        "goal": slots[0]["goal"],
        "posts": len(slots),
    }
    return {"slots": slots, "constraints": constraints, "revision_count": 0}, summary
```

**What it's for:** The first node. It reads the request and turns it into a list of "slots" (one slot = one post to write: format, platform, brief, tone, goal). It uses simple rules, not the AI.

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `WorkflowState` | reads `intent` and `request` (for a revision: `request["content_id"]` and `request["feedback"]`, plus `workspace_id`) |

**Output:** `(update_dict, summary)` (wrapped by `recorded`). Writes `slots`, `constraints` (channels, formats, tone, goal, post count) and `revision_count = 0`. For a revision it also writes `drafts` (the saved post), `feedback` and `feedback_done = False`. Summary example: "Campaign: 6 posts across Instagram, LinkedIn". Next node is always `brand_intelligence`.

**Step by step**
1. (lines 157–159) If the intent is `"revise"`, hands over to `_revision_intake`: it loads the saved post with the `load_content` tool (`AppError` 404 if it is gone) and makes one slot and one draft from it.
2. (line 160) Otherwise `plan_slots` makes the slots: one for a single post; for a campaign it spreads the posts over the chosen channels in turn, and on Instagram alternates captions and carousels.
3. (lines 161–166) Writes a short summary for the Activity log.
4. (lines 167–174) Builds `constraints` and returns the update.

**Used by:** `build_graph` in `graph.py` (first node after START).

### `brand_intelligence`  ·  [backend/app/ai/agents/nodes.py:198](backend/app/ai/agents/nodes.py:198)  (lines 198–233)

```python
async def brand_intelligence(state: WorkflowState) -> Out:
    ws, brand_id = _ids(state)
    _, g = await tools.get_brand_profile("brand_intelligence", ws, brand_id)
    req = state["request"]
    topic = req.get("brief") or req.get("objective", "")
    formats = ", ".join(sorted({FORMAT_LABEL[f] for f in state["constraints"]["formats"]}))
    query = f"{topic}\n{formats}. Goal: {state['constraints']['goal']}"
    # The brand's documents can be switched off for one post: then none are read.
    use_documents = req.get("use_documents", True) is not False
    found = (
        await tools.retrieve_knowledge("brand_intelligence", ws, brand_id, query, k=6)
        if use_documents
        else []
    )
    passages = [
        {
            "chunk_id": str(p.chunk_id),
            "document_id": str(p.document_id),
            "filename": p.filename,
            "doc_type": p.doc_type,
            "section": p.section,
            "page": p.page,
            "score": float(p.score),
            "text": p.text,
        }
        for p in found
    ]
    n = len(passages)
    summary = (
        "Brand documents switched off: writing from the brand profile only"
        if not use_documents
        else f"Brand context retrieved · {_plural(n, 'source')}"
        if n
        else "No brand documents yet: writing from the brand profile only"
    )
    return {"brand_context": {"guideline_version": g.version, "passages": passages}}, summary
```

**What it's for:** Finds the most useful pieces of the brand's uploaded documents for this request (this is RAG, retrieval: search the brand's documents and hand the best passages to the writer). The writer later uses these passages and can cite them.

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `WorkflowState` | reads `workspace_id`, `brand_id`, `request` (`brief` or `objective`, `use_documents`) and `constraints` (`formats`, `goal`) |

**Output:** `(update_dict, summary)` (wrapped by `recorded`). Writes `brand_context = {"guideline_version": ..., "passages": [...]}`; each passage has chunk id, document id, filename, type, section, page, score and text. Summary says how many sources were found, or that documents were off or missing. Next: `content_strategy` for campaigns, `content_creation` otherwise (`route_after_brand`).

**Step by step**
1. (lines 199–200) Gets the brand and its latest guidelines with the `get_brand_profile` tool (only the guideline version is used here).
2. (lines 201–204) Builds a search question from the topic, the format names and the goal.
3. (lines 206–211) If documents are not switched off for this post, calls `retrieve_knowledge` for the 6 best passages (documents flagged for injection are skipped); otherwise uses none.
4. (lines 212–224) Turns each passage into a plain dict (the state must be JSON so it can be saved in a checkpoint).
5. (lines 225–233) Writes the summary and returns.

**Used by:** `build_graph` in `graph.py` (after `supervisor`).

### `content_strategy`  ·  [backend/app/ai/agents/nodes.py:257](backend/app/ai/agents/nodes.py:257)  (lines 257–323)

```python
async def content_strategy(state: WorkflowState) -> Out:
    ws, brand_id = _ids(state)
    brand, g = await tools.get_brand_profile("content_strategy", ws, brand_id)
    slots = state["slots"]
    system = _STRATEGY.safe_substitute(
        brand_name=brand.name,
        brand_description=brand.description or "(no description)",
        voice=g.voice.tone or "-",
        audience=", ".join(g.audience.segments) or "-",
        claims_to_avoid=", ".join(g.claims_to_avoid) or "none",
        post_count=len(slots),
    )
    lines = "\n".join(
        f"{i}. {FORMAT_LABEL[s['format']]} for {PLATFORM_LABEL[s['platform']]}"
        for i, s in enumerate(slots, 1)
    )
    passages = _passages(state)
    req = state["request"]
    user = (
        f"Campaign objective: {req['objective']}\nTone: {req.get('tone')}\n"
        f"Goal: {req.get('goal')}\n\nSlots:\n{lines}"
    )
    if passages:
        user = f"{context_block(passages)}\n\n{user}"
    res = await call_llm(
        node="content_strategy",
        purpose="content_strategy",
        prompt_version=STRATEGY_PROMPT_VERSION,
        system=system,
        user=user,
        schema=STRATEGY_SCHEMA,
        temperature=0.6,
        max_tokens=1500,
    )
    data = res.data if isinstance(res.data, dict) else {}
    posts = [p for p in data.get("posts") or [] if isinstance(p, dict)]
    planned: list[Slot] = []
    for i, s in enumerate(slots):
        p = posts[i] if i < len(posts) else {}
        angle = str(p.get("angle") or "").strip()[:120]
        detail = str(p.get("brief") or "").strip()
        brief = req["objective"]
        if angle or detail:
            brief = f"{req['objective']}\nAngle: {angle}\n{detail}".strip()
        planned.append(Slot(**{**s, "angle": angle, "brief": brief[:2000]}))
    strategy = {
        "theme": str(data.get("theme") or "").strip()[:200],
        "pillars": [str(x)[:80] for x in (data.get("pillars") or [])][:4],
        "posts": [{"key": s["key"], "angle": s["angle"]} for s in planned],
    }
    summary = f"Plan: {strategy['theme'] or 'campaign'} · {_plural(len(planned), 'post')}"
    cid = _campaign_id(state)
    if cid:
        mix: dict[str, int] = {}
        for sl in planned:
            label = FORMAT_LABEL[sl["format"]]
            mix[label] = mix.get(label, 0) + 1
        async with get_sessionmaker()() as db:
            camp = await db.get(Campaign, cid)
            if camp and camp.workspace_id == ws:
                camp.strategy = {
                    "theme": strategy["theme"],
                    "pillars": strategy["pillars"],
                    "content_mix": mix,
                }
                await db.commit()
    return {"slots": planned, "strategy": strategy}, summary
```

**What it's for:** Campaigns only. Asks the AI to plan the whole campaign before writing: one theme, a few content pillars (main topics), and a different angle and short brief for each post, so the posts do not all say the same thing.

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `WorkflowState` | reads `workspace_id`, `brand_id`, `slots`, `request` (`objective`, `tone`, `goal`, `campaign_id`) and `brand_context.passages` |

**Output:** `(update_dict, summary)` (wrapped by `recorded`). Writes `slots` (the same slots, now with `angle` and a richer `brief`) and `strategy` (`theme`, up to 4 `pillars`, and each post's angle). Side effect: if the run belongs to a campaign, saves the theme, pillars and content mix on the `Campaign` row. Can raise `RunFailed` or `LLMError` from `call_llm`. Next node: `content_creation`.

**Step by step**
1. (lines 258–260) Gets the brand and guidelines with `get_brand_profile`, and the slots.
2. (lines 261–272) Fills the strategy prompt template (`content_strategy_v1.md`) with the brand name, description, voice, audience, claims to avoid and post count; lists the slots as "1. Carousel for Instagram"...
3. (lines 273–280) Writes the user message (objective, tone, goal, slots) and puts the brand passages in front of it if there are any.
4. (lines 281–290) Calls the AI with `call_llm` and `STRATEGY_SCHEMA` (answer must be JSON with `theme`, `pillars`, `posts`).
5. (lines 291–301) Reads the answer safely (bad or missing parts become empty) and gives each slot its angle (max 120 characters) and a brief = objective + angle + detail (max 2,000 characters).
6. (lines 302–307) Builds the `strategy` dict and the summary.
7. (lines 308–322) If there is a campaign in this workspace, counts posts per format and saves the strategy on the `Campaign` row.
8. (line 323) Returns the update.

**Used by:** `build_graph` in `graph.py` (only when `route_after_brand` sees a campaign).

### `content_creation`  ·  [backend/app/ai/agents/nodes.py:401](backend/app/ai/agents/nodes.py:401)  (lines 401–435)

```python
async def content_creation(state: WorkflowState) -> Out:
    ws, brand_id = _ids(state)
    brand, g = await tools.get_brand_profile("content_creation", ws, brand_id)
    ctx = current()
    existing = {d["key"]: d for d in state.get("drafts") or []}
    slots = {s["key"]: s for s in state["slots"]}
    feedback = state.get("feedback")
    if feedback and not state.get("feedback_done"):
        # Revise intent: rewrite the saved post the way the reviewer asked (once).
        await ctx.emit("content_creation", "progress", "Rewriting with the reviewer's request")
        written = await asyncio.gather(
            *(_write_one(state, slots[k], brand, g, d, feedback) for k, d in existing.items())
        )
        return {"drafts": list(written), "feedback_done": True}, (
            f"Rewrote {_plural(len(written), 'draft')} from the reviewer's request"
        )
    if not existing:
        todo: list[tuple[Slot, Draft | None]] = [(s, None) for s in state["slots"]]
        revision_count = state.get("revision_count", 0)
        await ctx.emit("content_creation", "progress", f"Drafting {_plural(len(todo), 'post')}")
    else:
        todo = [(slots[k], d) for k, d in existing.items() if d["validation"]["errors"]]
        revision_count = state.get("revision_count", 0) + 1
        issues = sum(len(d["validation"]["errors"]) for _, d in todo if d)
        await ctx.emit(
            "content_creation", "progress", f"Revising to fix {_plural(issues, 'issue')}"
        )
    written = await asyncio.gather(*(_write_one(state, s, brand, g, d) for s, d in todo))
    for d in written:
        existing[d["key"]] = d
    drafts = [existing[s["key"]] for s in state["slots"] if s["key"] in existing]
    verb = "Revised" if revision_count > state.get("revision_count", 0) else "Wrote"
    return {"drafts": drafts, "revision_count": revision_count}, (
        f"{verb} {_plural(len(written), 'draft')}"
    )
```

**What it's for:** The writer. It writes all posts at the same time (in parallel). It works in three modes: first draft of every slot; fixing only the drafts that failed validation; or, for an AI revision, rewriting the saved post the way the reviewer asked.

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `WorkflowState` | reads `workspace_id`, `brand_id`, `slots`, `drafts`, `feedback`, `feedback_done`, `revision_count`, `brand_context` (used inside `_write_one`) |

**Output:** `(update_dict, summary)` (wrapped by `recorded`). Writes `drafts` (each with an empty validation report, ready to be checked) and either `revision_count` or, in feedback mode, `feedback_done = True`. Sends "progress" events. Can raise `RunFailed` or `LLMError`. Next node: always `validation`.

**Step by step**
1. (lines 402–407) Gets the brand and guidelines, the run context (to send events), the existing drafts by key, the slots by key, and the feedback.
2. (lines 408–416) Feedback mode (revise intent, first pass only): rewrites each saved draft with the reviewer's words via `_write_one(..., feedback)`, returns `feedback_done = True`.
3. (lines 417–420) No drafts yet: plans to write every slot from scratch; `revision_count` stays the same.
4. (lines 421–427) Drafts exist (we came back from validation): plans to rewrite only drafts that have errors, adds 1 to `revision_count`, and tells the page how many issues it is fixing.
5. (line 428) Runs `_write_one` for all planned posts at once with `asyncio.gather`. `_write_one` builds the prompts and calls `write_draft`, which calls `call_llm`.
6. (lines 429–435) Puts the new drafts in place of the old ones, keeps the slot order, and returns with a "Wrote N drafts" or "Revised N drafts" summary.

**Used by:** `build_graph` in `graph.py` (after `brand_intelligence` or `content_strategy`, and again after `validation` when errors remain).

### `validation`  ·  [backend/app/ai/agents/nodes.py:439](backend/app/ai/agents/nodes.py:439)  (lines 439–458)

```python
async def validation(state: WorkflowState) -> Out:
    ws, brand_id = _ids(state)
    _, g = await tools.get_brand_profile("validation", ws, brand_id)
    rules = BrandRules(g.words_to_avoid, g.claims_to_avoid, g.hashtag_policy)
    originals = await insight_tools.competitor_texts("validation", ws, brand_id)
    drafts: list[Draft] = []
    errors = warnings = 0
    for d in state["drafts"]:
        report = validate_draft(
            DraftPayload.model_validate(d["payload"]),
            fmt=d["format"],
            platform=d["platform"],
            rules=rules,
            originals=originals,
        )
        errors += len(report.errors)
        warnings += len(report.warnings)
        drafts.append(Draft(**{**d, "validation": report.model_dump(mode="json")}))
    summary = f"Validation: {_plural(errors, 'error')} · {_plural(warnings, 'warning')}"
    return {"drafts": drafts, "validation": {"errors": errors, "warnings": warnings}}, summary
```

**What it's for:** Checks every draft against the brand rules, platform limits and competitor captions, using `validate_draft` (plain code, no AI). It attaches the report to each draft.

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `WorkflowState` | reads `workspace_id`, `brand_id` and `drafts` (each draft's `payload`, `format`, `platform`) |

**Output:** `(update_dict, summary)` (wrapped by `recorded`). Writes `drafts` (each with its `validation` report filled in) and `validation = {"errors": N, "warnings": M}` (totals). Summary example: "Validation: 1 error · 2 warnings". Next: `route_after_validation` sends it back to `content_creation` if any draft has errors and fewer than 2 revisions were made; otherwise to `save_drafts` (drafts may still have errors then; they are saved anyway and the errors block "Send for review").

**Step by step**
1. (lines 440–442) Gets the guidelines and builds `BrandRules` (words to avoid, claims to avoid, hashtag policy).
2. (line 443) Gets stored competitor captions and names with the `competitor_texts` tool (for the copying check).
3. (lines 444–456) For each draft runs `validate_draft`, adds up errors and warnings, and saves the report on a copy of the draft.
4. (lines 457–458) Writes the summary and returns.

**Used by:** `build_graph` in `graph.py` (always after `content_creation`).

### `save_drafts`  ·  [backend/app/ai/agents/nodes.py:469](backend/app/ai/agents/nodes.py:469)  (lines 469–550)

```python
async def save_drafts(state: WorkflowState) -> Out:
    ws, brand_id = _ids(state)
    run_id = uuid.UUID(state["run_id"])
    user_id = uuid.UUID(state["user_id"]) if state.get("user_id") else None
    if state["intent"] == "revise":
        saved: list[Draft] = []
        for d in state["drafts"]:
            version = await tools.save_revision(
                "save_drafts",
                workspace_id=ws,
                content_id=uuid.UUID(d["content_id"]),
                run_id=run_id,
                draft=dict(d),
                feedback=state.get("feedback") or "",
                author=AUTHOR,
                prompt_version=PROMPT_VERSION,
                guideline_version=state["brand_context"]["guideline_version"],
            )
            saved.append(d)
        async with get_sessionmaker()() as s:
            run = await s.get(WorkflowRun, run_id)
            if run:
                run.result = {**(run.result or {}), "content_ids": [d["content_id"] for d in saved]}
            audit(
                s,
                actor_id=user_id,
                workspace_id=ws,
                action="ai_revise",
                entity="content",
                entity_id=uuid.UUID(saved[0]["content_id"]),
                diff={"run_id": state["run_id"], "version": version},
            )
            await s.commit()
        return {"drafts": saved}, f"Saved as version {version} for the editor to check"
    campaign = state["intent"] == "campaign"
    drafts: list[Draft] = []
    for_review = 0
    for d in state["drafts"]:
        # Campaign drafts stay with the editor, who sends the whole campaign for review.
        status = "draft"
        for_review += not d["validation"]["errors"]
        cid = await tools.save_draft(
            "save_drafts",
            workspace_id=ws,
            brand_id=brand_id,
            run_id=run_id,
            user_id=user_id,
            campaign_id=_campaign_id(state),
            draft=dict(d),
            status=status,
            author=AUTHOR,
            prompt_version=PROMPT_VERSION,
            guideline_version=state["brand_context"]["guideline_version"],
        )
        drafts.append(Draft(**{**d, "content_id": str(cid)}))
    ids = [d["content_id"] for d in drafts]
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, run_id)
        if run:
            run.result = {**(run.result or {}), "content_ids": ids}
            if state.get("strategy"):
                run.result = {**run.result, "strategy": state["strategy"]}
        for d in drafts:
            audit(
                s,
                actor_id=user_id,
                workspace_id=ws,
                action="generate",
                entity="content",
                entity_id=uuid.UUID(d["content_id"]),
                diff={
                    "format": d["format"],
                    "platform": d["platform"],
                    "revisions": d.get("revisions", 0),
                    "run_id": state["run_id"],
                },
            )
        await s.commit()
    summary = f"Saved {_plural(len(drafts), 'draft')}"
    if campaign:
        summary += f" · {for_review} ready for the editor to send for review"
    return {"drafts": drafts}, summary
```

**What it's for:** Saves the finished drafts in the database as real posts (`ContentAsset` rows) so people can see and edit them. For an AI revision it saves the rewrite as the next version of the same post instead of a new post.

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `WorkflowState` | reads `workspace_id`, `brand_id`, `run_id`, `user_id`, `intent`, `drafts`, `feedback`, `brand_context.guideline_version`, `strategy`, `request.campaign_id` |

**Output:** `(update_dict, summary)` (wrapped by `recorded`). Writes `drafts` (each now has its `content_id`). Side effects: new `ContentAsset` + version 1 + status history rows (via `save_draft`), or a new `ContentVersion` (via `save_revision`); `content_ids` (and `strategy`) saved in the run's `result`; an audit log row per post (`"generate"` or `"ai_revise"`). `save_revision` can raise `AppError` 404 (post gone) or 409 `invalid_transition` (the post is no longer a draft). Next node: always `creative_asset`.

**Step by step**
1. (lines 470–472) Reads the workspace, brand, run and user ids from the state.
2. (lines 473–487) Revise intent: for each draft, `save_revision` saves it as the next version of the same post (it stays a draft for the editor to check). It is safe to repeat: the same run never saves twice.
3. (lines 488–502) Still revise: adds the post id to the run's `result`, writes an `"ai_revise"` audit row, commits, and returns "Saved as version N...".
4. (lines 503–509) New posts: every post is saved with status `"draft"` (campaign drafts stay with the editor, who sends the whole campaign for review). It counts drafts without errors as "ready".
5. (lines 510–523) Calls `save_draft` for each draft (also safe to repeat: one post per run and slot) and stores the new `content_id` on the draft.
6. (lines 524–546) Saves the post ids and the strategy on the run's `result`, and writes a `"generate"` audit row per post.
7. (lines 547–550) Summary "Saved N drafts" (campaigns add "· M ready for the editor to send for review") and returns.

**Used by:** `build_graph` in `graph.py` (after `validation`).

### `creative_asset`  ·  [backend/app/ai/agents/nodes.py:554](backend/app/ai/agents/nodes.py:554)  (lines 554–583)

```python
async def creative_asset(state: WorkflowState) -> Out:
    """Give every saved post its finished image(s). An AI revision redoes the image
    only when the reviewer's comment is about it, and the new image follows that comment. Image problems never fail the run:
    the post says what went wrong and can be regenerated."""
    from app.ai.images.creative import wants_new_image
    from app.core.config import get_settings

    if state["intent"] == "revise" and not wants_new_image(state.get("feedback") or ""):
        return {}, "Kept the current image(s): the request was about the text"
    ws, _ = _ids(state)
    ids = [uuid.UUID(d["content_id"]) for d in state["drafts"] if d.get("content_id")]
    if not ids:
        return {}, "No posts to illustrate"
    # On a revision the reviewer's words about the image guide the new one.
    notes = (state.get("feedback") or "").strip() if state["intent"] == "revise" else ""
    outcomes = await tools.generate_post_images(
        "creative_asset",
        workspace_id=ws,
        content_ids=ids,
        run_id=uuid.UUID(state["run_id"]),
        feedback=notes[:300] or None,
    )
    made = sum(o.made for o in outcomes)
    problems = [o.error for o in outcomes if o.error]
    ctx = current()
    ctx.cost_usd += made * get_settings().image_price_usd
    summary = f"Made {_plural(made, 'image')} for {_plural(len(ids), 'post')}"
    if problems:
        summary += f" · {problems[0]}"
    return {}, summary
```

**What it's for:** Makes the finished picture(s) for every saved post. For an AI revision it makes a new picture only if the reviewer's comment is about the picture. A picture problem never fails the run: the post just records what went wrong and can be redone.

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `WorkflowState` | reads `intent`, `feedback`, `workspace_id`, `run_id` and `drafts` (their `content_id`) |

**Output:** `(update_dict, summary)` (wrapped by `recorded`). The update is always empty `{}` (the pictures are saved on the posts by the image code, not in the state). Side effect: adds the image cost (count × `image_price_usd`) to the run's cost. Summary example: "Made 4 images for 2 posts", plus the first problem if any. Next: `human_approval` for campaigns, END for everything else (`route_after_images`). Time limit 420 seconds instead of 180.

**Step by step**
1. (lines 558–562) Revise intent and the comment is not about the picture (`wants_new_image` looks for picture words): keeps the old picture and stops.
2. (lines 563–566) Collects the saved post ids; none = nothing to do.
3. (line 568) For a revision, the reviewer's comment (max 300 characters) guides the new picture.
4. (lines 569–575) Calls the `generate_post_images` tool, which runs `illustrate` for each post, two posts at a time.
5. (lines 576–579) Counts the pictures made, collects error texts, and adds the picture cost to the run's cost.
6. (lines 580–583) Writes the summary and returns.

**Used by:** `build_graph` in `graph.py` (after `save_drafts`).

### `human_approval`  ·  [backend/app/ai/agents/nodes.py:591](backend/app/ai/agents/nodes.py:591)  (lines 591–639)

```python
async def human_approval(state: WorkflowState) -> Out:
    """Pauses the graph. Nothing here runs twice: interrupt() is the first statement,
    and LangGraph re-runs the node from the top only once, on resume."""
    decision: dict[str, Any] = interrupt(
        {"content_ids": [d["content_id"] for d in state["drafts"]], "kind": "campaign_approval"}
    )
    ws, _ = _ids(state)
    ids = [uuid.UUID(d["content_id"]) for d in state["drafts"]]
    actor = uuid.UUID(decision["user_id"]) if decision.get("user_id") else None
    comment = (decision.get("comment") or "").strip() or None
    if decision.get("action") == "approve":
        moved = await tools.set_review_status(
            "human_approval",
            workspace_id=ws,
            content_ids=ids,
            from_status="in_review",
            to_status="approved",
            actor_id=actor,
        )
        # The campaign decision usually moved the posts already; count this run's drafts.
        n = len(moved) or len(ids)
        status, summary = "approved", f"Approved · {_plural(n, 'post')} ready to schedule"
        action = "approve"
    else:
        moved = await tools.set_review_status(
            "human_approval",
            workspace_id=ws,
            content_ids=ids,
            from_status="in_review",
            to_status="draft",
            comment=comment,
            actor_id=actor,
        )
        status = "changes_requested"
        summary = f"Changes requested · {_plural(len(moved) or len(ids), 'draft')} sent back"
        action = "request-changes"
    async with get_sessionmaker()() as s:
        for cid in moved:
            audit(
                s,
                actor_id=actor,
                workspace_id=ws,
                action=action,
                entity="content",
                entity_id=cid,
                diff={"run_id": state["run_id"], "comment": comment},
            )
        await s.commit()
    return {"approval_status": status, "review_comment": comment}, summary
```

**What it's for:** Campaigns only. This is where the graph pauses and waits for a person (a reviewer) to approve the campaign or ask for changes. When the answer comes, it moves the posts to "approved" or back to "draft".

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `WorkflowState` | reads `drafts` (their `content_id`), `workspace_id`, `run_id` |
| (resume value) | `dict[str, Any]` | not a parameter: the reviewer's decision given back by `interrupt()` on resume: `action` (`"approve"` or anything else = request changes), `comment`, `user_id` |

**Output:** `(update_dict, summary)` (wrapped by `recorded`). Writes `approval_status` (`"approved"` or `"changes_requested"`) and `review_comment`. Side effects: moves posts that are still `in_review` with `set_review_status` and writes an audit row per moved post. The first time it runs it does not return at all: `interrupt()` pauses the graph (`recorded` keeps the step "waiting" and `run_workflow` marks the run `awaiting_approval`). Next: `calendar` if approved, else END (`route_after_approval`).

**Step by step**
1. (lines 594–596) `interrupt(...)` is the first line on purpose: the first time, the graph pauses and saves itself here, with the post ids. On resume LangGraph runs the node again from the top, and this time `interrupt` returns the reviewer's decision.
2. (lines 597–600) Reads the post ids, who decided (`actor`), and the comment (empty becomes `None`).
3. (lines 601–613) Approve: moves posts from `in_review` to `approved`. The campaign decision usually moved them already, so it counts this run's drafts if nothing moved.
4. (lines 614–626) Otherwise: moves posts from `in_review` back to `draft` with the reviewer's comment.
5. (lines 627–639) Writes an audit row for each post it moved, and returns the new approval status and comment.

**Used by:** `build_graph` in `graph.py` (after `creative_asset`, campaigns only). It is resumed when `resume` in `backend/app/modules/workflows/service.py` queues `run_workflow_job` with the decision (called from `decide` there and from `decide` in `backend/app/modules/campaigns/service.py`).

### `calendar`  ·  [backend/app/ai/agents/nodes.py:647](backend/app/ai/agents/nodes.py:647)  (lines 647–685)

```python
async def calendar(state: WorkflowState) -> Out:
    from sqlalchemy import select

    from app.modules.content.models import ContentAsset

    ws, _ = _ids(state)
    ids = [uuid.UUID(d["content_id"]) for d in state["drafts"]]
    async with get_sessionmaker()() as s:
        rows = (
            await s.scalars(
                select(ContentAsset).where(
                    ContentAsset.workspace_id == ws,
                    ContentAsset.id.in_(ids),
                    ContentAsset.status == "approved",
                )
            )
        ).all()
    by_id = {a.id: a for a in rows}
    items = [
        {
            "content_id": str(a.id),
            "title": a.title,
            "platform": a.platform,
            "format": a.format,
        }
        for cid in ids
        if (a := by_id.get(cid))
    ]
    proposal = await tools.propose_slots(
        "calendar", workspace_id=ws, items=items, campaign_id=_campaign_id(state)
    )
    async with get_sessionmaker()() as s:
        run = await s.get(WorkflowRun, uuid.UUID(state["run_id"]))
        if run:
            run.result = {**(run.result or {}), "schedule_proposal": proposal}
            await s.commit()
    if not proposal:
        return {"schedule_proposal": []}, "Nothing approved, so nothing to schedule"
    return {"schedule_proposal": proposal}, f"Proposed {_plural(len(proposal), 'slot')}"
```

**What it's for:** The last step of an approved campaign. It proposes a posting date and time for each approved post (one per day, at a usual good time for the platform). It only proposes: it does not schedule anything.

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `WorkflowState` | reads `workspace_id`, `drafts` (their `content_id`), `run_id`, `request.campaign_id` |

**Output:** `(update_dict, summary)` (wrapped by `recorded`). Writes `schedule_proposal`: a list of `{content_id, title, platform, format, slot}` where `slot` is a local date-time text. Side effect: saves the proposal in the run's `result`. Summary "Proposed N slots", or "Nothing approved, so nothing to schedule". Next: END.

**Step by step**
1. (lines 648–653) Imports what it needs and collects this run's post ids.
2. (lines 654–663) Loads only the posts of this workspace that are really `"approved"`.
3. (lines 664–674) Makes a short item per approved post, in the drafts' order.
4. (lines 675–677) Calls the `propose_slots` tool: one post per day from tomorrow (or the campaign's start day if later), at the platform's best local time (Instagram 18:30) in the workspace's time zone.
5. (lines 678–682) Saves the proposal on the run's `result`.
6. (lines 683–685) Returns the proposal and a summary.

**Used by:** `build_graph` in `graph.py` (after `human_approval` when approved).

---

## G. Posts, campaigns and publishing

### `request_generation`  ·  [backend/app/modules/content/service.py:102](backend/app/modules/content/service.py:102)  (lines 102–111)

```python
async def request_generation(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, req: GenerateIn
) -> WorkflowRun:
    """A Studio brief is a single-post run of the agent workflow (Phase 5)."""
    from app.modules.workflows import service as workflows
    from app.modules.workflows.schemas import SinglePostRunIn

    return await workflows.create_run(
        session, workspace_id, user_id, SinglePostRunIn(**req.model_dump())
    )
```

**What it's for:** Starts the AI writing one new post from a brief typed in the Studio. It does not write the post itself; it hands the job to the agent workflow (the AI "run" that the background worker carries out).

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace (team) the post belongs to |
| `user_id` | `uuid.UUID` | the person who asked for the post |
| `req` | `GenerateIn` | the Studio form: `brand_id`, `brief` (10–2000 characters), `format`, `platform`, `tone`, `goal`, optional `product_id`, `use_documents` |

**Output:** `WorkflowRun` — the new run row, with status `queued`. The post itself appears later, when the worker finishes. Errors come from `workflows.create_run`: `AppError 422 "format_unavailable"` (format not a caption, carousel or LinkedIn post), `AppError 422 "validation_error"` (LinkedIn post not on LinkedIn), `AppError 404 "not_found"` (brand not in this workspace), `AppError 503 "queue_unavailable"` (background queue down). Side effects: a `workflow_runs` row, an audit row, and a job in the queue.

**Step by step**
1. (lines 106–107) imports the workflows service and the `SinglePostRunIn` schema inside the function (an "inline import", used to avoid two modules importing each other in a loop).
2. (line 110) copies every field of `req` into a `SinglePostRunIn`. This schema is `GenerateIn` plus `intent = "single_post"`.
3. (lines 109–111) calls `workflows.create_run`, which checks the format and brand, saves the run, writes an audit row and queues the job. Its result is returned as is.

**Used by:** `generate` in `backend/app/modules/content/router.py` (`POST /content/generate`, owners and editors only).

### `edit`  ·  [backend/app/modules/content/service.py:160](backend/app/modules/content/service.py:160)  (lines 160–223)

```python
async def edit(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user: User,
    content_id: uuid.UUID,
    data: ContentPatch,
    role: Role | None = None,
) -> ContentAsset:
    """Manual edit: a new version marked edited_by_user, re-validated."""
    asset = await get_content(session, workspace_id, content_id)
    if asset.status == "published":
        raise AppError(409, "invalid_transition", "Published content can't be edited")
    if role == Role.reviewer and asset.status != "in_review":
        # Reviewers review: they may polish wording while deciding, nothing else.
        raise AppError(403, "forbidden", "Reviewers can only edit a draft while it is in review")
    if data.title is not None:
        asset.title = data.title.strip()
    if data.payload is not None:
        payload = data.payload
        if asset.format != "carousel_outline":
            payload.slides = None
        g = await latest_guidelines(session, workspace_id, asset.brand_id)
        report = validate_draft(
            payload,
            fmt=asset.format,
            platform=asset.platform,
            rules=BrandRules(g.words_to_avoid, g.claims_to_avoid, g.hashtag_policy),
            originals=await insight_service.originals(session, workspace_id, asset.brand_id),
        )
        latest = await session.scalar(
            select(func.max(ContentVersion.version)).where(ContentVersion.content_id == asset.id)
        )
        asset.current = payload.model_dump(mode="json")
        asset.validation = report.model_dump(mode="json")
        session.add(
            ContentVersion(
                workspace_id=workspace_id,
                content_id=asset.id,
                version=(latest or 0) + 1,
                payload=asset.current,
                validation=asset.validation,
                sources=asset.sources,
                edited_by_user=True,
                author=user.name,
                author_id=user.id,
                guideline_version=g.version,
            )
        )
        if asset.status in ("approved", "scheduled"):
            # Edits after approval need a fresh review.
            set_status(session, asset, "in_review", actor_id=user.id, note="edited after approval")
    asset.updated_at = datetime.now(UTC)
    audit(
        session,
        actor_id=user.id,
        workspace_id=workspace_id,
        action="edit",
        entity="content",
        entity_id=asset.id,
        diff={"payload_changed": data.payload is not None, "title": data.title},
    )
    await session.commit()
    await session.refresh(asset)
    return asset
```

**What it's for:** Saves a person's manual change to a post (its title and/or its text). A text change is checked again against the brand rules and saved as a new version, so the history keeps every edit.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace the post belongs to |
| `user` | `User` | the person making the edit (their name and id are saved on the version) |
| `content_id` | `uuid.UUID` | which post to edit |
| `data` | `ContentPatch` | what changed: `title` (optional, 1–200 characters) and `payload` (optional `DraftPayload`: hook, body, cta, hashtags, visual_brief, alt_text, slides) |
| `role` | `Role \| None` | the editor's role in the workspace (`owner`, `editor` or `reviewer`); default `None` |

**Output:** `ContentAsset` — the updated post, reloaded from the database. Errors: `AppError 404 "not_found"` (no such post), `AppError 409 "invalid_transition"` (post is already published), `AppError 403 "forbidden"` (a reviewer tries to edit a post that is not `in_review`). Side effects: a new `content_versions` row when the text changed, a status-history row if the post goes back to review, and an audit row.

**Step by step**
1. (line 169) loads the post with `get_content`; it must be in this workspace and not deleted.
2. (lines 170–171) refuses to edit a post that is already `published`.
3. (lines 172–174) a reviewer may only polish wording while the post is `in_review`; any other status gives 403.
4. (lines 175–176) if a new title was sent, saves it with spaces trimmed.
5. (lines 177–180) if new text was sent: slides are kept only for the `carousel_outline` format; for other formats they are removed.
6. (lines 181–188) loads the brand's latest guidelines and runs `validate_draft`. This "validation" checks the text against words and claims to avoid, the hashtag policy, and copying from competitor captions (`insight_service.originals`). It returns a report of errors and warnings.
7. (lines 189–193) finds the highest version number so far, then stores the new text in `asset.current` and the report in `asset.validation`.
8. (lines 194–207) adds a new `ContentVersion` row with the next version number, `edited_by_user=True`, the author's name and id, and the guideline version used.
9. (lines 208–210) if the post was `approved` or `scheduled`, a text change sends it back to `in_review` (a reviewer must look again). A title-only change does not do this.
10. (lines 211–220) sets `updated_at` and writes an audit row (says whether the text changed, and the new title).
11. (lines 221–223) commits (saves everything), reloads the post and returns it.

**Used by:** `edit_content` in `backend/app/modules/content/router.py` (`PATCH /content/{content_id}`, owners, editors and reviewers).

### `request_revision`  ·  [backend/app/modules/content/service.py:226](backend/app/modules/content/service.py:226)  (lines 226–252)

```python
async def request_revision(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user: User,
    content_id: uuid.UUID,
    note: str | None,
) -> WorkflowRun:
    """Editor: let the AI rewrite a sent-back draft from the reviewer's comment."""
    from app.modules.workflows import service as workflows

    asset = await get_content(session, workspace_id, content_id)
    if asset.status != "draft":
        raise AppError(
            409,
            "invalid_transition",
            "Only drafts can be revised with AI. Request changes on it first.",
        )
    parts = [p.strip() for p in (asset.review_comment, note) if p and p.strip()]
    if not parts:
        raise AppError(
            422,
            "nothing_to_revise",
            "Say what should change: there is no reviewer comment on this draft",
            {"field": "note"},
        )
    feedback = parts[0] if len(parts) == 1 else f"{parts[0]}\nEditor's note: {parts[1]}"
    return await workflows.create_revision_run(session, workspace_id, user.id, asset, feedback)
```

**What it's for:** When a reviewer sends a post back with a comment, the editor can press a button so the AI rewrites the draft from that comment. This function checks the request and starts that AI run.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace the post belongs to |
| `user` | `User` | the editor who asked for the rewrite |
| `content_id` | `uuid.UUID` | which post to rewrite |
| `note` | `str \| None` | an optional extra instruction from the editor (up to 1000 characters) |

**Output:** `WorkflowRun` — a new run with intent `revise` and status `queued`. Errors: `AppError 404 "not_found"` (no such post), `AppError 409 "invalid_transition"` (post is not a draft), `AppError 422 "nothing_to_revise"` (no reviewer comment and no note), and from `create_revision_run`: `AppError 409 "revision_running"` (the AI is already rewriting this post) or `AppError 503 "queue_unavailable"`. Side effects: a run row, an audit row, a queued job.

**Step by step**
1. (line 236) loads the post.
2. (lines 237–242) only a `draft` can be rewritten. A post comes back to `draft` when a reviewer uses "request changes".
3. (line 243) collects the non-empty texts out of the reviewer's comment (`asset.review_comment`) and the editor's `note`.
4. (lines 244–250) if both are empty there is nothing to tell the AI, so it stops with 422.
5. (line 251) builds the feedback: just the one text, or the reviewer comment followed by "Editor's note: ..." when both exist.
6. (line 252) calls `workflows.create_revision_run`, which saves the run and queues it for the worker.

**Used by:** `revise_with_ai` in `backend/app/modules/content/router.py` (`POST /content/{content_id}/revise`, owners and editors).

### ⭐ `transition`  ·  [backend/app/modules/content/service.py:255](backend/app/modules/content/service.py:255)  (lines 255–362)

```python
async def transition(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user: User,
    role: Role,
    content_id: uuid.UUID,
    action: str,
    comment: str | None,
) -> ContentAsset:
    if action not in TRANSITIONS:
        raise AppError(404, "not_found", "Unknown action")
    allowed_from, to, roles = TRANSITIONS[action]
    if role not in roles:
        raise AppError(
            403,
            "forbidden",
            "Only reviewers and owners can do this"
            if roles == CAN_REVIEW
            else "Only owners and editors can do this",
        )
    asset = await get_content(session, workspace_id, content_id)
    if asset.campaign_id and action in ("submit", "approve"):
        # Campaign posts are sent and approved together, as one package (campaigns.service).
        # A reviewer may still send ONE post back with its own comment (request-changes).
        raise AppError(
            409,
            "campaign_review",
            "This post is part of a campaign: send the whole campaign for review"
            if action == "submit"
            else "This post is part of a campaign: approve it with the campaign in Approvals",
        )
    if asset.campaign_id and action == "request-changes" and not (comment or "").strip():
        raise AppError(
            422, "comment_required", "Say what should change in this post for the editor"
        )
    if asset.status not in allowed_from:
        raise AppError(
            409,
            "invalid_transition",
            f"Can't {action.replace('-', ' ')} content that is {asset.status}",
        )
    if action in ("submit", "schedule") and asset.validation.get("errors"):
        raise AppError(
            409,
            "validation_failed",
            "Fix the validation errors before sending for review"
            if action == "submit"
            else "Fix the validation errors before scheduling",
        )
    now = datetime.now(UTC)
    if action == "schedule":
        # Publishing checklist: approved (status), validation passed (above), images, a slot.
        if problem := media_problem(asset):
            raise AppError(409, "image_missing", problem)
        if not asset.scheduled_at:
            raise AppError(409, "no_slot", "Pick a date on the calendar first")
        if asset.scheduled_at <= now:
            raise AppError(409, "in_past", "That time has passed. Pick a new slot first")
    if action == "schedule":
        asset.publish_attempts = 0  # hand-off: a new reminder for the new time
    if action == "retry":
        asset.publish_error = None
        if not asset.scheduled_at or asset.scheduled_at < now:
            asset.scheduled_at = now  # publish on the publisher's next tick
    before = asset.status
    # A reviewer's note is kept only while the draft is sent back for changes.
    asset.review_comment = (
        ((comment or "").strip() or None) if action == "request-changes" else None
    )
    if action == "request-changes" and (asset.brief or {}).get("ai_revision"):
        # A new request: the previous AI rewrite no longer answers it.
        asset.brief = {k: v for k, v in asset.brief.items() if k != "ai_revision"}
    set_status(session, asset, to, actor_id=user.id, note=asset.review_comment)
    if action == "request-changes" and asset.campaign_id:
        from app.modules.campaigns.models import Campaign

        camp = await session.get(Campaign, asset.campaign_id)
        if camp:
            notifications.notify(
                session,
                workspace_id=workspace_id,
                user_ids=[camp.submitted_by or camp.created_by],
                kind="campaign_review",
                message=f"Changes requested on \u201c{asset.title}\u201d in campaign "
                f"\u201c{camp.name}\u201d",
                link="/changes",
                skip=user.id,
            )
    if action == "submit":
        await notifications.notify_reviewers(
            session,
            workspace_id=workspace_id,
            message=f"“{asset.title}” needs review",
            link="/approvals",
            skip=user.id,
        )
    audit(
        session,
        actor_id=user.id,
        workspace_id=workspace_id,
        action=action,
        entity="content",
        entity_id=asset.id,
        diff={"status": {"from": before, "to": to}, "comment": asset.review_comment},
    )
    await session.commit()
    await session.refresh(asset)
    return asset
```

**What it's for:** Moves a post from one status to the next (for example from `draft` to `in_review`). It is the "status machine" (the set of rules for which status may follow which) for the review buttons: Submit, Approve, Request changes, Schedule, Unschedule and Retry. It checks the person's role and the post's state before changing anything.

The allowed moves, from the `TRANSITIONS` table at lines 61–68 of the same file:

| Action | From status | To status | Who may do it |
|---|---|---|---|
| `submit` | `draft` | `in_review` | owner, editor (`CAN_EDIT`) |
| `approve` | `in_review` | `approved` | owner, reviewer (`CAN_REVIEW`) |
| `request-changes` | `in_review` | `draft` | owner, reviewer (`CAN_REVIEW`) |
| `schedule` | `approved` | `scheduled` | owner, editor (`CAN_EDIT`) |
| `unschedule` | `scheduled` | `approved` | owner, editor (`CAN_EDIT`) |
| `retry` | `failed` | `scheduled` | owner, editor (`CAN_EDIT`) |

`scheduled` to `published` or `failed` is not here: the publisher (`publish_due`, `publish_now`) does that.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace the post belongs to |
| `user` | `User` | the person pressing the button |
| `role` | `Role` | that person's role in the workspace (`owner`, `editor` or `reviewer`) |
| `content_id` | `uuid.UUID` | which post |
| `action` | `str` | one of the six action names in the table above (taken from the URL) |
| `comment` | `str \| None` | the reviewer's note; only kept for `request-changes` |

**Output:** `ContentAsset` — the post with its new status. Errors:
- `AppError 404 "not_found"` "Unknown action" (action not in the table), or "Content not found".
- `AppError 403 "forbidden"` — wrong role for this action.
- `AppError 409 "campaign_review"` — `submit` or `approve` on a post that belongs to a campaign (those go through the campaign as one package).
- `AppError 422 "comment_required"` — `request-changes` on a campaign post with no comment.
- `AppError 409 "invalid_transition"` — the post is not in the right "from" status.
- `AppError 409 "validation_failed"` — `submit` or `schedule` while the post has validation errors.
- `AppError 409 "image_missing"`, `"no_slot"`, `"in_past"` — `schedule` without the needed image/video, without a date, or with a date that has passed.

Side effects: a status-history row (via `set_status`), notifications, an audit row.

**Step by step**
1. (lines 264–266) looks up the action in `TRANSITIONS`; gets the allowed "from" statuses, the target status and the allowed roles.
2. (lines 267–274) checks the role first, before loading the post. The error message depends on which group was needed.
3. (line 275) loads the post.
4. (lines 276–289) campaign rules: a campaign post cannot be submitted or approved alone (409). A reviewer may send back one campaign post, but must write a comment (422).
5. (lines 290–295) the post's current status must be in the allowed "from" list.
6. (lines 296–303) `submit` and `schedule` are blocked while `asset.validation` has errors.
7. (lines 304–312) extra checks for `schedule`: `media_problem` (an image for a post, every carousel slide's image, video for a reel), a chosen date (`scheduled_at`), and a date in the future.
8. (lines 313–318) `schedule` resets `publish_attempts` to 0, so the hand-off reminder will be sent again for the new time. `retry` clears the old error and, if the time has passed, sets it to now so the publisher picks it up within a minute.
9. (lines 319–326) remembers the old status. The reviewer's comment is saved only for `request-changes`; every other action clears it. A new change request also removes the old `ai_revision` mark from `asset.brief`.
10. (line 327) `set_status` changes the status and writes a `content_status_history` row.
11. (lines 328–342) for `request-changes` on a campaign post, notifies the person who sent the campaign for review (or who created it), but not the reviewer themself.
12. (lines 343–350) for `submit`, notifies every owner and reviewer (`notify_reviewers`), except the person who submitted.
13. (lines 351–362) writes an audit row with the "from" and "to" status, commits, reloads and returns the post.

**Used by:** `content_action` in `backend/app/modules/content/router.py` (`POST /content/{content_id}/{action}`; any member may call it, the role check is inside this function).

### `request_images`  ·  [backend/app/modules/content/service.py:376](backend/app/modules/content/service.py:376)  (lines 376–433)

```python
async def request_images(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user: User,
    content_id: uuid.UUID,
    slot: int | None,
    feedback: str | None = None,
    mode: str = "new",
) -> ContentAsset:
    """Remake the post's image(s), or one carousel slide's, in the background worker,
    following the team's notes when there are any (`mode` "edit" changes the current
    image, "new" makes a fresh scene). A new image on an approved post sends it back
    to review, like a text edit."""
    from app.ai.images.creative import blocked_reason
    from app.modules.jobs import service as jobs

    asset = await get_content(session, workspace_id, content_id)
    _check_images_changeable(asset)
    reason = blocked_reason(feedback or "")
    if reason:
        raise AppError(422, "blocked_request", reason)
    if mode == "edit":
        targets = [i for i in asset.images or [] if slot is None or i.get("slot") == slot]
        if not targets:
            raise AppError(
                409, "no_image", "There is no image to change yet. Choose New scene instead."
            )
        if not all(i.get("raw_key") for i in targets):
            raise AppError(
                409,
                "not_editable",
                "This image was made before “Change this image” existed. Choose New scene instead.",
            )
    if asset.status == "approved":
        set_status(session, asset, "in_review", actor_id=user.id, note="new image")
    asset.brief = {
        **{k: v for k, v in (asset.brief or {}).items() if k != "image_error"},
        "image_pending": True,
    }
    audit(
        session,
        actor_id=user.id,
        workspace_id=workspace_id,
        action="regenerate_image",
        entity="content",
        entity_id=asset.id,
        diff={"slot": slot, "mode": mode, "feedback": feedback},
    )
    await session.commit()
    try:
        pool = await jobs.get_pool()  # module lookup: tests swap in a fake queue
        await pool.enqueue_job("illustrate_job", str(asset.id), slot, feedback, mode)
    except Exception as exc:
        asset.brief = {k: v for k, v in asset.brief.items() if k != "image_pending"}
        await session.commit()
        raise AppError(503, "queue_unavailable", "Background queue is unavailable") from exc
    await session.refresh(asset)
    return asset
```

**What it's for:** Asks for new image(s) for a post, or for one carousel slide, following the team's notes. The images are made later by the background worker; this function only checks the request, marks the post as "image pending" and queues the job.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace the post belongs to |
| `user` | `User` | the person asking |
| `content_id` | `uuid.UUID` | which post |
| `slot` | `int \| None` | which image: 0–9 for one carousel slide (0 = first), or `None` for all of them |
| `feedback` | `str \| None` | the notes, e.g. "darker background" (up to 300 characters) |
| `mode` | `str` | `"new"` (default) = a fresh scene; `"edit"` = change the current image (the schema requires notes for this) |

**Output:** `ContentAsset` — the post, now with `image_pending` true. Errors: `AppError 404 "not_found"`; from `_check_images_changeable`: `409 "is_reel"` (reels use video), `409 "invalid_transition"` (status is not `draft`, `in_review` or `approved`), `409 "image_pending"` (images are already being made); `422 "blocked_request"` (notes ask for something images may not show); `409 "no_image"` and `409 "not_editable"` (edit mode with nothing to edit, or an old image without its original file); `503 "queue_unavailable"`. Side effects: maybe a status change back to review, an audit row, and an `illustrate_job` in the queue.

**Step by step**
1. (lines 389–390) inline imports of `blocked_reason` and the jobs service.
2. (lines 392–393) loads the post and runs `_check_images_changeable` (lines 365–373).
3. (lines 394–396) `blocked_reason` scans the notes for forbidden things (a fixed word list in `app/ai/images/creative.py`); if found, stops with 422.
4. (lines 397–408) in `"edit"` mode, finds the target image(s). There must be at least one, and each must have a `raw_key` (the stored original file that the edit starts from).
5. (lines 409–410) a new image on an `approved` post sends it back to `in_review`.
6. (lines 411–414) in `asset.brief` (a JSON field with extra data), removes any old `image_error` and sets `image_pending: True`.
7. (lines 415–424) writes an audit row (slot, mode, notes) and commits.
8. (lines 425–427) gets the ARQ queue (ARQ = the Redis job queue the worker reads) and adds `illustrate_job` with the post id, slot, notes and mode.
9. (lines 428–431) if the queue cannot be reached, removes `image_pending` again, saves, and raises 503.
10. (lines 432–433) reloads and returns the post.

**Used by:** `regenerate_images` in `backend/app/modules/content/router.py` (`POST /content/{content_id}/images/regenerate`, owners and editors). The job runs `illustrate_job` in `backend/app/workers/worker.py`.

### `create_campaign`  ·  [backend/app/modules/campaigns/service.py:206](backend/app/modules/campaigns/service.py:206)  (lines 206–239)

```python
async def create_campaign(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, data: CampaignCreate
) -> Campaign:
    await get_brand(session, workspace_id, data.brand_id)
    c = Campaign(
        workspace_id=workspace_id,
        brand_id=data.brand_id,
        name=data.name.strip(),
        objective=data.objective,
        audience_message=data.audience_message.strip(),
        start_date=data.start_date.astimezone(UTC),
        end_date=data.end_date.astimezone(UTC),
        channels=list(dict.fromkeys(data.channels)),
        status="planning",
        planned_count=data.posts if data.generate else 0,
        created_by=user_id,
    )
    session.add(c)
    await session.flush()
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="create",
        entity="campaign",
        entity_id=c.id,
        diff={"name": c.name, "generate": data.generate},
    )
    await session.commit()
    await session.refresh(c)
    if data.generate:
        await start_outline(session, c, user_id, data.posts, data.tone, data.use_documents)
        await session.refresh(c)
    return c
```

**What it's for:** Creates a new campaign (a group of posts with one goal and date range). If `generate` is on, it also starts the AI agents that plan and draft the campaign's posts.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace the campaign belongs to |
| `user_id` | `uuid.UUID` | the person creating it |
| `data` | `CampaignCreate` | the form: `brand_id`, `name` (1–100), `objective`, `audience_message` (10–2000), `start_date`, `end_date` (must not be before start), `channels` (1–4 platforms), `generate` (default true), `posts` (2–5, default 5), `tone`, `use_documents` |

**Output:** `Campaign` — the new campaign row, with status `planning`. Errors: `AppError 404 "not_found"` (brand not in this workspace); when `generate` is on, the errors of `workflows.create_run` (for example `503 "queue_unavailable"`). Side effects: a `campaigns` row, an audit row, and with `generate` a workflow run in the queue.

**Step by step**
1. (line 209) `get_brand` checks the brand exists in this workspace (404 if not).
2. (lines 210–222) builds the `Campaign`: trims the name and message, converts both dates to UTC, removes duplicate channels while keeping their order (`dict.fromkeys`), sets status `planning`, and sets `planned_count` to the number of posts only when the AI will draft them.
3. (lines 223–224) adds the row and "flushes" (sends it to the database without finishing the transaction) so `c.id` gets a value.
4. (lines 225–235) writes an audit row, commits, reloads.
5. (lines 236–238) if `generate` is on, calls `start_outline` (line 172), which starts a campaign agent run and saves its id on `c.run_id`; then reloads again.
6. (line 239) returns the campaign.

**Used by:** `create_campaign` in `backend/app/modules/campaigns/router.py` (`POST /campaigns`, owners and editors).

### `submit`  ·  [backend/app/modules/campaigns/service.py:325](backend/app/modules/campaigns/service.py:325)  (lines 325–365)

```python
async def submit(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, cid: uuid.UUID
) -> Campaign:
    """Send every draft of the campaign for review as one package."""
    c = await get_campaign(session, workspace_id, cid)
    drafts = await _posts(session, c, "draft")
    if not drafts:
        raise AppError(409, "nothing_to_send", "This campaign has no drafts to send for review")
    blocked = [d.title for d in drafts if d.validation.get("errors")]
    if blocked:
        raise AppError(
            409,
            "validation_failed",
            f"Fix the validation errors in {_plural(len(blocked), 'post')} "
            "before sending the campaign for review",
            details={"posts": blocked},
        )
    note = f"sent for review with campaign “{c.name}”"
    for d in drafts:
        d.review_comment = None
        set_status(session, d, "in_review", actor_id=user_id, note=note)
    c.submitted_by, c.submitted_at = user_id, datetime.now(UTC)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action="submit",
        entity="campaign",
        entity_id=c.id,
        diff={"posts": len(drafts)},
    )
    await notifications.notify_reviewers(
        session,
        workspace_id=workspace_id,
        message=f"Campaign “{c.name}” ({_plural(len(drafts), 'post')}) needs review",
        link=f"/approvals/campaigns/{c.id}",
        skip=user_id,
    )
    await session.commit()
    await session.refresh(c)
    return c
```

**What it's for:** Sends every draft post of a campaign for review together, as one package. (Single campaign posts cannot be submitted alone; see `transition`.)

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace the campaign belongs to |
| `user_id` | `uuid.UUID` | the person sending it |
| `cid` | `uuid.UUID` | the campaign id |

**Output:** `Campaign` — the campaign with `submitted_by` and `submitted_at` filled in. Errors: `AppError 404 "not_found"` (no such campaign), `AppError 409 "nothing_to_send"` (no drafts), `AppError 409 "validation_failed"` (some drafts have validation errors; `details.posts` lists their titles). Side effects: each draft moves to `in_review` (with history rows), an audit row, and a "needs review" notification to every owner and reviewer.

**Step by step**
1. (line 329) loads the campaign with `get_campaign`.
2. (lines 330–332) gets the campaign's posts that are `draft` (`_posts`, line 311, skips deleted posts). None means 409.
3. (lines 333–341) if any draft has validation errors, stops and lists those titles. Nothing is sent unless all are clean.
4. (lines 342–345) for each draft: clears the old reviewer comment and moves it to `in_review` with the note "sent for review with campaign ...".
5. (line 346) records who sent it and when.
6. (lines 347–355) writes an audit row with the number of posts.
7. (lines 356–362) notifies all owners and reviewers (except the sender), with a link to `/approvals/campaigns/{id}`.
8. (lines 363–365) commits, reloads and returns the campaign.

**Used by:** `submit_campaign` in `backend/app/modules/campaigns/router.py` (`POST /campaigns/{campaign_id}/submit`, owners and editors).

### `decide`  ·  [backend/app/modules/campaigns/service.py:368](backend/app/modules/campaigns/service.py:368)  (lines 368–464)

```python
async def decide(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    cid: uuid.UUID,
    action: str,
    comment: str | None,
) -> Campaign:
    """Approve the whole campaign, or send all of it back with one comment."""
    c = await get_campaign(session, workspace_id, cid)
    posts = await _posts(session, c, "in_review")
    if not posts:
        not_sent = bool(await _posts(session, c, "draft"))
        raise AppError(
            409,
            "invalid_transition",
            "This campaign hasn't been sent for review yet"
            if not_sent
            else "Nothing in this campaign is waiting for review",
        )
    note = (comment or "").strip() or None
    approve = action == "approve"
    if approve:
        blocked = [p.title for p in posts if p.validation.get("errors")]
        if blocked:
            raise AppError(
                409,
                "validation_failed",
                f"Fix the validation errors in {_plural(len(blocked), 'post')} before approving",
                details={"posts": blocked},
            )
    for p in posts:
        if approve:
            p.review_comment = None
            set_status(session, p, "approved", actor_id=user_id, note="approved with the campaign")
        else:
            p.review_comment = note
            if (p.brief or {}).get("ai_revision"):
                # A new request: the previous AI rewrite no longer answers it.
                p.brief = {k: v for k, v in p.brief.items() if k != "ai_revision"}
            set_status(session, p, "draft", actor_id=user_id, note=note)
    c.review_decision = "approved" if approve else "changes_requested"
    c.review_comment = note
    c.reviewed_by, c.reviewed_at = user_id, datetime.now(UTC)
    audit(
        session,
        actor_id=user_id,
        workspace_id=workspace_id,
        action=action,
        entity="campaign",
        entity_id=c.id,
        diff={"posts": len(posts), "comment": note},
    )
    # Posts the reviewer sent back one by one still wait for the editor after an approval.
    still_out = len(await _posts(session, c, "draft")) if approve else 0
    if approve and still_out:
        message = (
            f"{_plural(len(posts), 'post')} of campaign “{c.name}” approved; "
            f"{_plural(still_out, 'post')} still {'needs' if still_out == 1 else 'need'} your changes"
        )
    elif approve:
        message = (
            f"Campaign “{c.name}” was approved: {_plural(len(posts), 'post')} ready to schedule"
        )
    else:
        message = f"Changes requested on campaign “{c.name}”"
    notifications.notify(
        session,
        workspace_id=workspace_id,
        user_ids=[c.submitted_by or c.created_by],
        kind="campaign_review",
        message=message,
        link="/changes" if not approve or still_out else f"/campaigns/{c.id}",
        skip=user_id,
    )
    await session.commit()
    # The campaign's agent run may be paused on this decision: let it continue
    # (approved -> it proposes a schedule; sent back -> it ends).
    paused = (
        await session.scalars(
            select(WorkflowRun.id).where(
                WorkflowRun.workspace_id == workspace_id,
                WorkflowRun.status == "awaiting_approval",
                WorkflowRun.request["campaign_id"].astext == str(c.id),
            )
        )
    ).all()
    if paused:
        from app.modules.workflows import service as workflows

        for run_id in paused:
            try:
                await workflows.resume(session, workspace_id, user_id, run_id, action, note)
            except AppError:
                log.warning("could not resume a campaign run", extra={"run_id": str(run_id)})
    await session.refresh(c)
    return c
```

**What it's for:** The reviewer's decision on a whole campaign: approve every post that is waiting for review, or send all of them back to the editor with one comment. It also lets a paused AI campaign run continue after the decision.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace the campaign belongs to |
| `user_id` | `uuid.UUID` | the reviewer deciding |
| `cid` | `uuid.UUID` | the campaign id |
| `action` | `str` | `"approve"` or `"request-changes"`. Anything other than `"approve"` is treated as a send-back; the callers only ever pass these two |
| `comment` | `str \| None` | the reviewer's comment (optional) |

**Output:** `Campaign` — the campaign with `review_decision`, `review_comment`, `reviewed_by` and `reviewed_at` set. Errors: `AppError 404 "not_found"` (no such campaign), `AppError 409 "invalid_transition"` ("hasn't been sent for review yet" or "Nothing ... is waiting for review"), `AppError 409 "validation_failed"` (approve while some posts have validation errors; `details.posts` lists them). Side effects: every `in_review` post moves to `approved` or back to `draft`, an audit row, one notification to the editor, and paused workflow runs are resumed.

**Step by step**
1. (lines 377–387) loads the campaign and its `in_review` posts. If there are none, it says why: drafts exist but were never sent, or nothing is waiting.
2. (lines 388–389) cleans the comment (empty becomes `None`) and notes whether this is an approval.
3. (lines 390–398) for an approval, every post must be free of validation errors.
4. (lines 399–408) for each post: approval clears the comment and sets `approved`. A send-back stores the comment on the post, removes any old `ai_revision` mark, and sets `draft`.
5. (lines 409–411) saves the decision, comment, reviewer and time on the campaign.
6. (lines 412–420) writes an audit row.
7. (lines 421–433) builds the message. After an approval it also counts posts still in `draft` (posts the reviewer sent back one by one earlier) and mentions them.
8. (lines 434–442) notifies the person who submitted the campaign (or its creator), not the reviewer. The link is `/changes` when work is left to do, else the campaign page.
9. (line 443) commits.
10. (lines 446–454) finds workflow runs of this workspace that are `awaiting_approval` and whose `request` JSON has this `campaign_id`.
11. (lines 455–462) calls `workflows.resume` on each one with the same action and comment. After approval the run goes on to propose a schedule; after a send-back it ends. A failure here is only logged, not raised.
12. (lines 463–464) reloads and returns the campaign.

**Used by:** `approve_campaign` and `request_campaign_changes` in `backend/app/modules/campaigns/router.py` (`POST /campaigns/{id}/approve` and `/request-changes`, owners and reviewers), and `decide` in `backend/app/modules/workflows/service.py` (line 340), used by the workflow run approve / request-changes endpoints.

### ⭐ `publish_due`  ·  [backend/app/modules/publishing/service.py:59](backend/app/modules/publishing/service.py:59)  (lines 59–146)

```python
async def publish_due(now: datetime | None = None) -> dict[str, int]:
    """Publish every scheduled item whose time has come. Returns counts for logging.

    Posts for a connected Instagram account are posted through Meta's API. In hand-off
    mode everything else gets a "time to post" reminder instead.
    """
    now = now or datetime.now(UTC)
    publisher = get_publisher()
    handoff = getattr(publisher, "handoff", False)
    done = failed = 0
    query = select(ContentAsset).where(
        ContentAsset.status == "scheduled",
        ContentAsset.scheduled_at <= now,
        ContentAsset.deleted_at.is_(None),
    )
    if handoff:
        query = query.where(_auto_clause())
    # One post per transaction: each is saved (with the platform's id) as soon as it's out,
    # so a crash later in the batch can never post an earlier one a second time.
    for _ in range(BATCH):
        async with get_sessionmaker()() as s:
            item = await s.scalar(
                query.order_by(ContentAsset.scheduled_at).limit(1).with_for_update(skip_locked=True)
            )
            if item is None:
                break
            item.publish_attempts = (item.publish_attempts or 0) + 1
            account = await integrations.auto_publisher(s, item)
            name = "instagram" if account else publisher.name
            error = checklist(item)
            if error is None and not item.external_id:
                try:
                    res = (
                        await integrations.publish_with(account, item, s)
                        if account
                        else await publisher.publish(item, idempotency_key=str(item.id))
                    )
                    item.external_id, item.published_url = res.external_id, res.url
                except PublishError as exc:
                    error = str(exc) or "The platform refused the post"
                except Exception:
                    log.exception("publisher crashed on %s", item.id)
                    error = "The publisher failed unexpectedly"
            owners = await member_ids(s, item.workspace_id, OWNER_ONLY)
            if error is None:
                item.published_at = now
                item.publish_error = None
                set_status(s, item, "published", actor_id=None, source="publisher")
                where = f" on Instagram as @{account.username}" if account else ""
                notify(
                    s,
                    workspace_id=item.workspace_id,
                    user_ids=[item.created_by, *(owners if account else [])],
                    kind="published",
                    message=f"Published “{item.title}”{where}"
                    if account
                    else f"Published “{item.title}” ({name})",
                    link="/content?tab=published",
                )
                done += 1
            else:
                item.publish_error = error[:500]
                set_status(s, item, "failed", actor_id=None, source="publisher", note=error)
                notify(
                    s,
                    workspace_id=item.workspace_id,
                    user_ids=[item.created_by, *owners],
                    kind="publish_failed",
                    message=f"Publishing “{item.title}” failed: {error}",
                    link=f"/content?tab=scheduled&open={item.id}" if account else "/calendar",
                )
                failed += 1
            audit(
                s,
                actor_id=None,
                workspace_id=item.workspace_id,
                action="publish" if error is None else "publish_failed",
                entity="content",
                entity_id=item.id,
                diff={"external_id": item.external_id, "error": error, "publisher": name},
            )
            await s.commit()
    if done or failed:
        log.info("publisher tick", extra={"published": done, "failed": failed})
    if handoff:
        reminded = await remind_due(now)
        return {**reminded, "published": done, "failed": failed}
    return {"published": done, "failed": failed}
```

**What it's for:** The "publisher tick": every minute the worker calls this to post every scheduled post whose time has come. Instagram posts with a connected account go out through Meta's API. Other posts go to the configured publisher: `simulated` (the default, which only pretends to post) or `handoff` (which sends the owners a "time to post" reminder instead).

**Input**

| Name | Type | What it is |
|---|---|---|
| `now` | `datetime \| None` | the time to treat as "now"; default `None` means the real current UTC time (tests pass a fixed time) |

It opens its own database sessions; it does not get one from a request.

**Output:** `dict[str, int]` — counts for the log: `{"published": n, "failed": n}`, plus `"reminded"` in hand-off mode. It raises no errors for a single bad post: a failure is saved on that post instead. Side effects for each post: status becomes `published` or `failed`, `publish_attempts` goes up by 1, `external_id`/`published_url` or `publish_error` are saved, a history row, notifications and an audit row.

**Step by step**
1. (lines 65–68) picks the time and the publisher (`get_publisher`, chosen by the `publish_mode` setting) and checks whether it is hand-off mode.
2. (lines 69–73) builds the query: posts with status `scheduled`, `scheduled_at` not later than now, not deleted.
3. (lines 74–75) in hand-off mode, only posts that go out by themselves are taken here (`_auto_clause`, lines 46–56: Instagram posts in a workspace with a connected Instagram account, when Meta login is configured). The rest are left for `remind_due`.
4. (lines 78–84) handles up to 25 posts (`BATCH`), one per transaction. Each time it opens a new session and locks the oldest due post with `FOR UPDATE SKIP LOCKED` (a database lock; a second worker skips locked rows instead of waiting, so two workers never grab the same post). It stops when no post is left.
5. (lines 85–88) adds 1 to `publish_attempts`, asks `integrations.auto_publisher` for the connected Instagram account (or `None`), and runs `checklist` (lines 37–43: no validation errors, text not empty, image/video present).
6. (lines 89–96) if the checks pass and the post has no `external_id` yet, posts it with the Instagram account (`publish_with`) or the publisher (`publish`, using the post id as the "idempotency key", a key that makes a repeat give the same result). Saves the platform's id and link. A post that already has an `external_id` was posted before a crash, so it is not posted again.
7. (lines 97–101) `PublishError` (the platform said no) becomes the error text. Any other crash is logged and becomes "The publisher failed unexpectedly".
8. (line 102) gets the workspace owners.
9. (lines 103–118) success: sets `published_at`, clears the error, status `published` (source `publisher`), notifies the post's creator, and also the owners when it went to real Instagram.
10. (lines 119–130) failure: saves the error (first 500 characters), status `failed`, notifies the creator and the owners.
11. (lines 131–140) writes an audit row (`publish` or `publish_failed`) and commits this one post.
12. (lines 141–146) logs the counts. In hand-off mode it then calls `remind_due` and adds its counts to the result.

**Used by:** `publish_due_job` in `backend/app/workers/worker.py`, an ARQ cron job that runs every minute (`second=0`) and at worker start.

### `publish_now`  ·  [backend/app/modules/publishing/service.py:149](backend/app/modules/publishing/service.py:149)  (lines 149–207)

```python
async def publish_now(
    session: AsyncSession, workspace_id: uuid.UUID, user: User, content_id: uuid.UUID
) -> ContentAsset:
    """Post an approved/scheduled post to the connected Instagram account right away.

    The row is locked first, like the publisher tick does, so "Post now" and a scheduled
    time arriving at the same moment never post it twice."""
    item = await get_content(session, workspace_id, content_id)
    locked = await session.scalar(
        select(ContentAsset)
        .where(ContentAsset.id == item.id)
        .with_for_update(skip_locked=True)
        .execution_options(populate_existing=True)
    )
    if locked is None:
        raise AppError(
            409,
            "publishing",
            "This post is being posted or changed right now. Try again in a minute.",
        )
    item = locked
    if item.status == "published":
        return item  # already posted (by its scheduled time): never post again
    if item.status not in POSTABLE:
        raise AppError(409, "invalid_transition", f"Can't post content that is {item.status}")
    account = await integrations.auto_publisher(session, item)
    if not account:
        raise AppError(409, "not_connected", "Connect Instagram in Settings first")
    problem = checklist(item)
    if problem:
        raise AppError(422, "not_ready", problem)
    if not item.external_id:
        try:
            res = await integrations.publish_with(account, item, session)
        except PublishError as exc:
            if account.problem:
                await session.commit()  # keep the "reconnect Instagram" mark
            raise AppError(502, "publish_failed", str(exc) or "Instagram refused the post") from exc
        item.external_id, item.published_url = res.external_id, res.url
    before = item.status
    item.published_at = datetime.now(UTC)
    item.publish_error = None
    set_status(session, item, "published", actor_id=user.id, source="instagram")
    audit(
        session,
        actor_id=user.id,
        workspace_id=workspace_id,
        action="publish",
        entity="content",
        entity_id=item.id,
        diff={
            "status": {"from": before, "to": "published"},
            "publisher": "instagram",
            "external_id": item.external_id,
        },
    )
    await session.commit()
    await session.refresh(item)
    return item
```

**What it's for:** The "Post now" button: posts one post to the workspace's connected Instagram account right away, without waiting for its scheduled time. It locks the post first so "Post now" and the minute tick can never post it twice.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace the post belongs to |
| `user` | `User` | the owner pressing "Post now" |
| `content_id` | `uuid.UUID` | which post |

**Output:** `ContentAsset` — the post, now `published` with its Instagram id and link. Errors: `AppError 404 "not_found"`, `AppError 409 "publishing"` (someone else has the post locked right now), `AppError 409 "invalid_transition"` (status is not `approved`, `scheduled` or `failed`), `AppError 409 "not_connected"` (no Instagram account, or the post is not for Instagram), `AppError 422 "not_ready"` (checklist problem), `AppError 502 "publish_failed"` (Instagram refused). Side effects: status change with history row, audit row; on a refused login, the account is marked "needs reconnecting".

**Step by step**
1. (line 156) loads the post (404 if missing).
2. (lines 157–169) locks the same row with `FOR UPDATE SKIP LOCKED`, reloading fresh values (`populate_existing`). If the row is already locked, it stops with 409 instead of waiting.
3. (lines 170–171) if it is already `published` (the tick posted it a moment ago), returns it without posting again.
4. (lines 172–173) the status must be in `POSTABLE` (`approved`, `scheduled`, `failed`). So a post does not need to be scheduled first.
5. (lines 174–176) gets the connected Instagram account through `auto_publisher`; none means 409.
6. (lines 177–179) runs `checklist`; a problem means 422.
7. (lines 180–187) if not posted before, calls `integrations.publish_with`. On `PublishError`, it saves the account's "reconnect" mark if one was set, then raises 502. On success it saves the Instagram id and link.
8. (lines 188–191) sets `published_at`, clears any old error, and sets status `published` with source `instagram`.
9. (lines 192–207) writes an audit row, commits, reloads and returns the post.

**Used by:** `post_now` in `backend/app/modules/integrations/router.py` (`POST /integrations/instagram/posts/{content_id}`, owners only).

### `remind_due`  ·  [backend/app/modules/publishing/service.py:210](backend/app/modules/publishing/service.py:210)  (lines 210–256)

```python
async def remind_due(now: datetime) -> dict[str, int]:
    """Hand-off mode: tell the owners, once, that a post's time has come. It stays
    scheduled until an owner shares it from their phone and taps "I posted it"."""
    reminded = 0
    async with get_sessionmaker()() as s:
        due = (
            await s.scalars(
                select(ContentAsset)
                .where(
                    ContentAsset.status == "scheduled",
                    ContentAsset.scheduled_at <= now,
                    ContentAsset.deleted_at.is_(None),
                    ContentAsset.publish_attempts == 0,
                    ~_auto_clause(),
                )
                .order_by(ContentAsset.scheduled_at)
                .limit(BATCH)
                .with_for_update(skip_locked=True)
            )
        ).all()
        for item in due:
            item.publish_attempts = 1  # the reminder went out; a new time resets it
            owners = await member_ids(s, item.workspace_id, OWNER_ONLY)
            where = PLATFORM_NAME.get(item.platform, item.platform.title())
            notify(
                s,
                workspace_id=item.workspace_id,
                user_ids=owners,  # only owners post to the brand's accounts
                kind="post_due",
                message=f"Time to post “{item.title}” on {where}: open it on your phone "
                f"and tap Post to {where}",
                link=f"/content?tab=scheduled&open={item.id}",
            )
            audit(
                s,
                actor_id=None,
                workspace_id=item.workspace_id,
                action="post_due",
                entity="content",
                entity_id=item.id,
                diff={"publisher": "handoff"},
            )
            reminded += 1
        await s.commit()
    if reminded:
        log.info("hand-off reminders", extra={"reminded": reminded})
    return {"published": 0, "failed": 0, "reminded": reminded}
```

**What it's for:** In hand-off mode (`publish_mode = "handoff"`), the app does not post by itself. When a post's time comes, this function tells the owners once: "Time to post ...". The post stays `scheduled` until an owner shares it from their phone and taps "I posted it" (`mark_posted`).

**Input**

| Name | Type | What it is |
|---|---|---|
| `now` | `datetime` | the current time, passed in by `publish_due` |

It opens its own database session.

**Output:** `dict[str, int]` — `{"published": 0, "failed": 0, "reminded": n}`. No errors are raised on purpose. Side effects: `publish_attempts` set to 1 on each reminded post, one `post_due` notification per owner, an audit row per post.

**Step by step**
1. (lines 214–229) in one session, finds up to 25 posts that are `scheduled`, due, not deleted, not reminded yet (`publish_attempts == 0`) and not auto-posted (`~_auto_clause()` means "NOT the Instagram-auto posts", which `publish_due` handles). Locks them with `FOR UPDATE SKIP LOCKED`, oldest first.
2. (line 231) sets `publish_attempts = 1`, which marks "reminder sent". Scheduling the post again (`transition` "schedule") resets it to 0.
3. (lines 232–233) gets the workspace owners and the platform's display name ("Instagram").
4. (lines 234–242) notifies only the owners, because only owners post to the brand's accounts. The link opens the post.
5. (lines 243–252) writes an audit row (`post_due`) and counts the post.
6. (lines 253–256) commits all of them at once, logs the count and returns it.

**Used by:** `publish_due` in `backend/app/modules/publishing/service.py` (line 144), only in hand-off mode.

### `notify`  ·  [backend/app/modules/notifications/service.py:25](backend/app/modules/notifications/service.py:25)  (lines 25–45)

```python
def notify(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    user_ids: Iterable[uuid.UUID | None],
    kind: str,
    message: str,
    link: str | None = None,
    skip: uuid.UUID | None = None,
) -> None:
    """Queue one notification per person (deduplicated; `skip` = the person who acted)."""
    for uid in dict.fromkeys(u for u in user_ids if u and u != skip):
        session.add(
            Notification(
                workspace_id=workspace_id,
                user_id=uid,
                kind=kind,
                message=message[:500],
                link=link,
            )
        )
```

**What it's for:** Adds in-app notifications (the bell menu) for a list of people: one row per person, with no duplicates, and never for the person who did the action.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection; the rows are saved when the caller commits |
| `workspace_id` | `uuid.UUID` | the workspace the notification belongs to |
| `user_ids` | `Iterable[uuid.UUID \| None]` | the people to tell; `None` values are ignored |
| `kind` | `str` | the type, e.g. `review_needed`, `published`, `publish_failed`, `post_due`, `campaign_review` |
| `message` | `str` | the text shown (cut to 500 characters) |
| `link` | `str \| None` | the page to open when clicked, e.g. `/approvals` |
| `skip` | `uuid.UUID \| None` | the person who acted; they get no notification |

The `*` in the signature means every argument after `session` must be given by name (for example `kind="published"`).

**Output:** `None`. It is a normal function (not `async`) and does not commit; it only adds `Notification` rows to the session. Side effect: after the caller commits, the rows exist, and the worker's `push_pending` (every minute) may also send them to phones.

**Step by step**
1. (line 36) removes empty ids and the `skip` person, then removes duplicates while keeping the order (`dict.fromkeys`).
2. (lines 37–45) for each remaining person, adds a `Notification` row with the workspace, person, kind, message (max 500 characters) and link.

**Used by:** `notify_reviewers` in the same file; `transition` in `content/service.py`; `decide` in `campaigns/service.py`; `publish_due` and `remind_due` in `publishing/service.py`; two places in `integrations/service.py`; and `ai/agents/runner.py` and `ai/agents/insight_tools.py`.

---

## H. Reels

### `start_editing`  ·  [backend/app/modules/reels/service.py:443](backend/app/modules/reels/service.py:443)  (lines 443–465)

```python
async def start_editing(
    session: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, project_id: uuid.UUID
) -> VideoProject:
    """Uploads are done: make the preview copies and thumbnails, then the AI looks. While
    editing: make the new clips' previews and put them at the end of the timeline (the
    reel stays open meanwhile; each clip shows `ready` once it can be used)."""
    p = await get_project(session, workspace_id, project_id)
    if p.status == "ready":
        if any(not c.get("preview_key") for c in p.clips):
            p.error = None
            await session.commit()
            await _enqueue("reel_add_clips_job", str(p.id))
            await session.refresh(p)
        return p
    if p.status not in ("uploading", "failed"):
        return p
    if not p.clips:
        raise AppError(422, "no_clips", "Upload at least one video first")
    p.status, p.error, p.ai_status, p.ai_error = "preparing", None, "waiting", None
    await session.commit()
    await _enqueue("reel_prepare_job", str(p.id))
    await session.refresh(p)
    return p
```

**What it's for:** Runs when the person presses "start" after uploading their videos. It does not do the video work itself; it marks the reel as busy and puts a job in the background queue (ARQ = the job queue that the separate worker program reads from).

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the open database connection for this request |
| `workspace_id` | `uuid.UUID` | the workspace the reel must belong to (from the `X-Workspace-ID` header, or the person's first workspace) |
| `user_id` | `uuid.UUID` | the person pressing the button (passed in but not used inside this function) |
| `project_id` | `uuid.UUID` | the id of the VideoProject (the reel) |

**Output:** `VideoProject` — the reel row, refreshed from the database. Raises `AppError(404, "not_found")` if the reel is not in this workspace, `AppError(422, "no_clips")` if nothing was uploaded, and `AppError(503, "queue_unavailable")` if the job queue can't be reached. Side effects: changes `status`, `error`, `ai_status`, `ai_error` and queues `reel_prepare_job` or `reel_add_clips_job`.

**Step by step**
1. (line 449) Loads the reel with `get_project`, which only finds it inside this workspace and not deleted.
2. (lines 450-456) If the reel is already `ready` (the person is editing), it checks for new clips that have no preview copy yet (`preview_key` missing). If there are some, it clears the old error, saves, and queues `reel_add_clips_job`. Then it returns the reel.
3. (lines 457-458) If the reel is in any other busy state (for example `preparing`), it does nothing and returns the reel as it is.
4. (lines 459-460) If no clips were uploaded, it stops with a 422 error "Upload at least one video first".
5. (line 461) Sets `status = "preparing"`, `ai_status = "waiting"` and clears both error fields.
6. (lines 462-465) Saves, queues `reel_prepare_job` (which runs `prepare` below), reloads the row and returns it.

**Used by:** `start_editing` in `backend/app/modules/reels/router.py` (endpoint `POST /reels/{reel_id}/start`).

### `prepare`  ·  [backend/app/modules/reels/jobs.py:117](backend/app/modules/reels/jobs.py:117)  (lines 117–152)

```python
async def prepare(project_id: uuid.UUID) -> str:
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id)
        if p is None or p.deleted_at is not None:
            return "gone"
        clips = [dict(c) for c in p.clips or []]
        base = f"reels/{p.workspace_id}/{p.id}"
    try:
        with tempfile.TemporaryDirectory(prefix="reel-prep-") as tmp:
            for c in clips:
                if not c.get("preview_key"):
                    await _make_preview(c, base, tmp)
    except VideoError as exc:
        await _update(project_id, status="failed", error=str(exc))
        return "failed"
    except Exception:
        log.exception("reel prepare failed")
        await _update(
            project_id,
            status="failed",
            error="The videos couldn't be prepared. Try again, or try other clips.",
        )
        return "failed"
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id, with_for_update=True)
        if p is None:
            return "gone"
        p.clips = clips
        edit = EditList.model_validate(p.edit or {})
        if not edit.segments:
            p.edit = default_edit(clips).model_dump(mode="json")
        p.status, p.error = "ready", None
        p.updated_at = datetime.now(UTC)
        await s.commit()
    await run_ai(project_id)
    return "ready"
```

**What it's for:** The background job that gets uploaded clips ready for the editor. For each clip it makes a small preview video and timeline thumbnails, then builds a first timeline and asks the AI for suggestions.

**Input**

| Name | Type | What it is |
|---|---|---|
| `project_id` | `uuid.UUID` | the id of the VideoProject (the reel) |

**Output:** `str` — `"ready"` when it worked, `"failed"` when a clip could not be processed, `"gone"` if the reel was deleted. It never raises; errors are written into the row instead. Side effects: preview MP4s and thumbnail JPGs are uploaded to storage, and the row's `clips`, `edit`, `status`, `error` (and later the AI fields) change.

**Step by step**
1. (lines 118-123) Opens a database session, loads the reel, and stops with `"gone"` if it is missing or deleted. Copies the clip list and builds the storage folder name `reels/<workspace>/<reel>`.
2. (line 125) Makes a temporary folder on disk that is deleted automatically at the end.
3. (lines 126-128) For every clip without a `preview_key`, calls `_make_preview`. That helper downloads the original, uses ffmpeg (a command-line program that cuts, converts and joins video) to make a small preview copy and thumbnails, uploads them, and writes `preview_key` and `thumbs` into the clip.
4. (lines 129-131) If ffmpeg fails (`VideoError`), it saves `status = "failed"` with that plain message and returns `"failed"`.
5. (lines 132-139) Any other error is logged, and a general "couldn't be prepared" message is saved with `status = "failed"`.
6. (lines 140-143) Opens a new session and reloads the reel with a row lock (`with_for_update`), so nobody else can change it at the same moment.
7. (lines 144-147) Saves the updated clips. If the timeline is still empty, it makes the default one with `default_edit`: every clip once, whole, in upload order.
8. (lines 148-150) Sets `status = "ready"`, clears the error, updates `updated_at` and commits. Now the editor opens.
9. (lines 151-152) Runs `run_ai` straight away (the AI looks at the previews and suggests hooks, caption and cover), then returns `"ready"`.

**Used by:** `reel_prepare_job` in `backend/app/workers/worker.py`, which is queued by `start_editing` in `service.py` (and again by the worker after a restart).

### `analyse`  ·  [backend/app/ai/reels.py:482](backend/app/ai/reels.py:482)  (lines 482–543)

```python
async def analyse(
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    clips: list[dict[str, Any]],
    videos: list[VideoInput],
    use_documents: bool = True,
) -> dict[str, Any]:
    """Run the AI on the reel's preview copies. Returns parse_reel_ai's dict plus the
    sources it used; raises ReelAIError with a plain message. With `use_documents` off,
    no uploaded brand files are read: the brand profile alone, like a post."""
    async with get_sessionmaker()() as db:
        brand = await db.get(Brand, brand_id)
        if brand is None:
            raise ReelAIError("The brand wasn't found.")
        g = await latest_guidelines(db, workspace_id, brand_id)
        passages = (
            await retrieve(
                db,
                workspace_id=workspace_id,
                brand_id=brand_id,
                query=f"{brand.name} products, offers and story for an Instagram Reel caption",
                k=5,
                exclude_flagged=True,
            )
            if use_documents
            else []
        )
    if use_documents:
        # The brand's voice and hashtags, the same rules posts are written with (format
        # "reel"); build_system_prompt only reads the request's format and platform.
        req = cast(Any, SimpleNamespace(format="reel", platform="instagram"))
        system = build_system_prompt(brand, g, req)
        rules = {"voice_rule": BRAND_VOICE_RULE, "hashtag_rule": BRAND_HASHTAG_RULE}
    else:
        # A general post about the video: no brand voice, no brand hashtags.
        system = general_system(g)
        rules = {"voice_rule": GENERAL_VOICE_RULE, "hashtag_rule": GENERAL_HASHTAG_RULE}
    lines = "\n".join(
        f"Clip {i}: {float(c.get('duration') or 0):.1f} seconds" for i, c in enumerate(clips, 1)
    )
    user = Template(VIDEO_RULES).safe_substitute(clips=lines, **rules)
    if passages:
        user = f"{context_block(passages)}\n\n{user}"
    ai = get_video_ai()
    try:
        res = await ai.analyse(system=system, user=user, videos=videos, schema=REEL_SCHEMA)
    except LLMError as exc:
        await _log(workspace_id, ai.model_name, None, str(exc))
        log.warning("reel AI failed: %s", exc)
        raise ReelAIError(
            "The AI couldn't look at the video right now. You can still edit and make the "
            "reel; try the suggestions again in a minute."
        ) from exc
    await _log(workspace_id, ai.model_name, res)
    out = parse_reel_ai(res.data, clips)
    if not use_documents:
        out["caption"]["hashtags"] = drop_brand_hashtags(out["caption"]["hashtags"], brand)
    used = [passages[i - 1] for i in dict.fromkeys(out["sources_used"]) if 1 <= i <= len(passages)]
    out["sources"] = [{"chunk_id": str(p.chunk_id), "label": source_label(p)} for p in used]
    out["model"] = res.model
    return out
```

**What it's for:** Sends the reel's preview videos to Gemini (Google's AI model that can watch video) and gets back suggestions: a title, on-screen hooks, a caption with hashtags, best moments and a cover frame.

**Input**

| Name | Type | What it is |
|---|---|---|
| `workspace_id` | `uuid.UUID` | the workspace, used for searching documents and for the cost log |
| `brand_id` | `uuid.UUID` | the brand the reel is for |
| `clips` | `list[dict[str, Any]]` | the reel's clip records (id, duration, ...) |
| `videos` | `list[VideoInput]` | the downloaded preview files: `path`, `mime` and a label like "Clip 1" |
| `use_documents` | `bool` | `True` (default): use the brand voice and uploaded brand files; `False`: write a general post |

All inputs are keyword-only (the `*` in the signature means you must write `name=value`).

**Output:** `dict[str, Any]` — the result of `parse_reel_ai` (`title`, `has_speech`, `hooks`, `caption`, `best_moments`, `cover`, `sources_used`) plus `sources` (which document pieces were used) and `model`. Raises `ReelAIError` with a plain message if the brand is missing, the AI call fails, or the answer is unusable. Side effect: writes one `LLMCall` row (the AI usage and cost log).

**Step by step**
1. (lines 493-497) Opens a database session, loads the brand (raises `ReelAIError` if it does not exist) and its latest guidelines with `latest_guidelines`.
2. (lines 498-509) If documents are on, uses `retrieve` (RAG search = finding the best-matching pieces of the brand's uploaded files) to get 5 passages about products, offers and story. Flagged passages are skipped. If documents are off, the list is empty.
3. (lines 510-515) Documents on: builds the system prompt (the AI's standing instructions) with `build_system_prompt`, the same brand-voice rules used for normal posts, and picks the brand voice and hashtag rules.
4. (lines 516-519) Documents off: uses `general_system`, which keeps only the claims the brand must never make, with general voice and hashtag rules.
5. (lines 520-525) Builds the user message: one line per clip with its length, put into the `VIDEO_RULES` template. If there are passages, they go on top as a context block.
6. (lines 526-535) Gets the video AI with `get_video_ai` and calls `ai.analyse` with the prompts, the videos and `REEL_SCHEMA` (the JSON shape the answer must have). If that fails (`LLMError`), it logs the failure and raises `ReelAIError` with a friendly message.
7. (line 536) Logs the successful call (tokens and cost) with `_log`.
8. (line 537) Cleans the AI's raw JSON with `parse_reel_ai`: removes duplicate hooks, keeps times inside the clips, and raises if nothing usable came back.
9. (lines 538-539) Documents off: removes hashtags made from the brand's name or website with `drop_brand_hashtags`.
10. (lines 540-543) Turns the passage numbers the AI says it used into `sources` (chunk id and a readable label), adds the model name, and returns the dict.

**Used by:** `run_ai` in `backend/app/modules/reels/jobs.py` (line 228).

### `check_edit`  ·  [backend/app/modules/reels/service.py:501](backend/app/modules/reels/service.py:501)  (lines 501–537)

```python
def check_edit(
    edit: EditList, clips: list[dict[str, Any]], voices: list[dict[str, Any]] | None = None
) -> EditList:
    """Every piece points at an uploaded clip and stays inside it; every voiceover at a
    recorded voice (others are dropped)."""
    by_id = {c["id"]: c for c in clips}
    fixed: list[Segment] = []
    for seg in edit.segments:
        clip = by_id.get(seg.clip_id)
        if clip is None:
            raise AppError(422, "bad_edit", "A piece of the timeline points at a missing clip")
        dur = float(clip.get("duration") or 0)
        if seg.start >= dur:
            raise AppError(422, "bad_edit", "A trimmed piece starts after its clip ends")
        fixed.append(seg.model_copy(update={"end": min(seg.end, dur)}))
    # Cutaways: from an uploaded clip, and no longer than what is left of it.
    cutaways: list[Cutaway] = []
    for c in edit.cutaways:
        clip = by_id.get(c.clip_id)
        if clip is None:
            raise AppError(422, "bad_edit", "A cutaway points at a missing clip")
        left = float(clip.get("duration") or 0) - c.start
        if left < 0.3:
            raise AppError(422, "bad_edit", "A cutaway starts too close to the end of its clip")
        cutaways.append(c.model_copy(update={"length": round(min(c.length, left), 3)}))
    # Subtitle lines of a clip that is gone are dropped.
    subs = edit.subtitles
    lines = [line for line in subs.lines if line.clip_id in by_id]
    have = {v["id"] for v in voices or []}
    return edit.model_copy(
        update={
            "voiceovers": [vo for vo in edit.voiceovers if vo.id in have],
            "segments": fixed,
            "cutaways": cutaways,
            "subtitles": subs.model_copy(update={"lines": lines}),
        }
    )
```

**What it's for:** Checks a timeline sent from the browser before it is saved. It makes sure every piece points at a real uploaded clip and stays inside that clip's length, and it quietly removes things that point at deleted items.

**Input**

| Name | Type | What it is |
|---|---|---|
| `edit` | `EditList` | the timeline (edit list): segments, cutaways, subtitles, voiceovers, hook, music and so on (defined in `video/edit.py`) |
| `clips` | `list[dict[str, Any]]` | the reel's uploaded clips, each with an `id` and `duration` |
| `voices` | `list[dict[str, Any]] \| None` | the reel's recorded voiceovers (default `None` = none) |

**Output:** `EditList` — a fixed copy of the timeline. Raises `AppError(422, "bad_edit", ...)` if a segment or cutaway points at a missing clip, if a segment starts after its clip ends, or if a cutaway starts less than 0.3 seconds before its clip ends. No database changes; it is a pure check.

**Step by step**
1. (line 506) Makes a lookup table from clip id to clip.
2. (lines 508-515) For each segment (a trimmed piece on the main timeline): raises an error if its clip is missing or if it starts at or after the clip's end. Otherwise it keeps a copy whose `end` is cut down to the clip's length if needed.
3. (lines 517-525) For each cutaway (a short clip shown over the main video while its sound keeps playing): raises an error if the clip is missing or if less than 0.3 seconds is left after its start. Otherwise it shortens `length` so it does not go past the clip's end.
4. (lines 527-528) Keeps only subtitle lines whose clip still exists.
5. (line 529) Collects the ids of the recorded voices.
6. (lines 530-537) Returns a copy of the edit with the fixed segments, fixed cutaways, the filtered subtitle lines, and only the voiceovers that still have a recording.

**Used by:** `save` in `backend/app/modules/reels/service.py` (line 555), which is called by `save_reel` (`PATCH /reels/{reel_id}`) in `router.py`.

### `render`  ·  [backend/app/modules/reels/jobs.py:337](backend/app/modules/reels/jobs.py:337)  (lines 337–348)

```python
async def render(project_id: uuid.UUID, user_id: uuid.UUID | None, redis: Any = None) -> str:
    """Make the finished reel. A Redis lock keeps it to one render at a time."""
    lock = redis.lock(RENDER_LOCK, timeout=3600, blocking_timeout=3600) if redis else None
    if lock is not None and not await lock.acquire():
        await _update(project_id, render_status="failed", render_error=FAILED)
        return "busy"
    try:
        return await _render(project_id, user_id)
    finally:
        if lock is not None:
            with contextlib.suppress(Exception):
                await lock.release()
```

**What it's for:** A thin wrapper around `_render` that makes sure only one reel is rendered at a time across the whole server, because making a video uses a lot of CPU.

**Input**

| Name | Type | What it is |
|---|---|---|
| `project_id` | `uuid.UUID` | the id of the VideoProject (the reel) |
| `user_id` | `uuid.UUID \| None` | the person who pressed "Create reel" (used for the content history) |
| `redis` | `Any` | the Redis connection from the worker (Redis = a fast in-memory store, used here for a lock); `None` means no lock |

**Output:** `str` — whatever `_render` returns (`"done"`, `"failed"`, `"skipped"`, `"gone"`), or `"busy"` if the lock could not be taken. Side effect when busy: sets `render_status = "failed"` with the general `FAILED` message.

**Step by step**
1. (line 339) If Redis is given, makes a lock named `reel-render-lock`. It expires after 3600 seconds (1 hour), and the job waits up to 1 hour to get it.
2. (lines 340-342) If the lock can't be taken in that time, it marks the reel's render as failed and returns `"busy"`.
3. (lines 343-344) Runs `_render`, which does the real work.
4. (lines 345-348) Always releases the lock at the end, even if `_render` crashed. Errors while releasing are ignored.

**Used by:** `reel_render_job` in `backend/app/workers/worker.py`, which is queued by `request_render` in `service.py` (line 615).

### `_render`  ·  [backend/app/modules/reels/jobs.py:351](backend/app/modules/reels/jobs.py:351)  (lines 351–542)

```python
async def _render(project_id: uuid.UUID, user_id: uuid.UUID | None) -> str:
    s_ = get_settings()
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id)
        if p is None or p.deleted_at is not None or p.render_status != "queued":
            return "skipped"
        p.render_status, p.render_progress = "rendering", 1
        await s.commit()
        edit = EditList.model_validate(p.edit or {})
        clips = {c["id"]: dict(c) for c in p.clips or []}
        ai = dict(p.ai or {})
        base = f"reels/{p.workspace_id}/{p.id}"
        version = int((p.output_meta or {}).get("version") or 0) + 1
        old = [k for k in (p.output_key, p.cover_key) if k]
        song = dict(p.music) if p.music and edit.music.on else None
        voices = {v["id"]: dict(v) for v in p.voices or []}
    store = get_store()
    progress = _Progress(project_id)
    total = edit.length
    try:
        with tempfile.TemporaryDirectory(prefix="reel-render-") as tmp:
            # With cutaways, the picture follows the picture plan and the sound is made
            # apart from the main pieces, so a voice carries on under a cutaway. Still one
            # video decoded at a time.
            windows = cutaway_windows(edit)
            raws: dict[str, str] = {}
            used = [seg.clip_id for seg in edit.segments] + [c.clip_id for _a, _b, c in windows]
            for clip_id in used:
                if clip_id not in raws:
                    c = clips[clip_id]
                    raws[clip_id] = os.path.join(tmp, f"raw-{c['id']}{_ext(c['key'])}")
                    await store.download(c["key"], raws[clip_id])

            def as_piece(cut: Cut) -> ff.Piece:
                return ff.Piece(
                    segment=cut,
                    path=raws[cut.clip_id],
                    info=info_of(clips[cut.clip_id]),
                    tail=as_piece(cut.tail) if cut.tail else None,  # a transition's outgoing clip
                )

            pieces = [as_piece(cut) for cut in picture_plan(edit)]
            picture_share = 55 if windows else 70  # of the progress bar
            parts: list[str] = []
            done = 0.0
            for i, piece in enumerate(pieces):
                out = os.path.join(tmp, f"part-{i:03d}.mkv")
                length = piece.segment.length
                start = done

                async def step(f: float, start: float = start, length: float = length) -> None:
                    await progress.set(picture_share * (start + f * length) / total)

                await ff.run(
                    ff.segment_command(
                        piece, edit, out, s_.reel_render_threads, "video" if windows else "both"
                    ),
                    seconds=length,
                    on_progress=step,
                )
                parts.append(out)
                done += length
            sounds: list[str] = []
            if windows:
                for i, seg in enumerate(edit.segments):
                    out = os.path.join(tmp, f"sound-{i:03d}.wav")
                    piece = ff.Piece(
                        segment=seg, path=raws[seg.clip_id], info=info_of(clips[seg.clip_id])
                    )
                    await ff.run(
                        ff.segment_command(piece, edit, out, s_.reel_render_threads, "audio")
                    )
                    sounds.append(out)
                    await progress.set(55 + 15 * (i + 1) / len(edit.segments))
            for path in raws.values():
                os.remove(path)
            list_file = os.path.join(tmp, "parts.txt")
            await asyncio.to_thread(
                Path(list_file).write_text, ff.concat_list(parts), encoding="utf-8"
            )
            audio_list = None
            if sounds:
                audio_list = os.path.join(tmp, "sounds.txt")
                await asyncio.to_thread(
                    Path(audio_list).write_text, ff.concat_list(sounds), encoding="utf-8"
                )
            hook_file = None
            if edit.hook.on and edit.hook.text.strip():
                hook_file = os.path.join(tmp, "hook.txt")
                await asyncio.to_thread(
                    Path(hook_file).write_text,
                    ff.wrap_hook(edit.hook.text, edit.hook),
                    encoding="utf-8",
                )
            text_files: list[str | None] = []
            for i, item in enumerate(edit.texts):
                if not item.text.strip():
                    text_files.append(None)
                    continue
                text_file = os.path.join(tmp, f"text-{i:02d}.txt")
                text_files.append(text_file)
                await asyncio.to_thread(
                    Path(text_file).write_text, ff.wrap_hook(item.text, item), encoding="utf-8"
                )
            subtitle_files: list[str] = []
            for i, (_a, _b, words) in enumerate(subtitle_windows(edit)):
                sub_file = os.path.join(tmp, f"sub-{i:03d}.txt")
                subtitle_files.append(sub_file)
                await asyncio.to_thread(
                    Path(sub_file).write_text,
                    ff.wrap_hook(words, edit.subtitles),
                    encoding="utf-8",
                )
            music_file = None
            if song:
                music_file = os.path.join(tmp, f"music{_ext(song['key'])}")
                await store.download(song["key"], music_file)
            voice_files: list[tuple[str, Voiceover, float]] = []
            for vo in edit.voiceovers:
                v = voices.get(vo.id)
                if v is None or vo.at >= total:
                    continue
                path = os.path.join(tmp, f"voice-{len(voice_files)}.m4a")
                await store.download(v["key"], path)
                voice_files.append((path, vo, float(v["duration"])))
            final = os.path.join(tmp, "reel.mp4")

            async def last(f: float) -> None:
                await progress.set(70 + 28 * f)

            await ff.run(
                ff.final_command(
                    list_file,
                    edit,
                    final,
                    hook_file,
                    s_.reel_render_threads,
                    audio_list=audio_list,
                    text_files=text_files,
                    subtitle_files=subtitle_files,
                    music_file=music_file,
                    voice_files=voice_files,
                    seconds=total,
                ),
                seconds=total,
                on_progress=last,
            )
            for path in parts + sounds:
                os.remove(path)
            made = await probe(final)
            cover_at = edit.cover_time
            if cover_at is None and ai.get("cover"):
                cover_at = timeline_time(edit, ai["cover"]["clip_id"], ai["cover"]["time"])
            if cover_at is None:
                cover_at = min(1.0, made.duration / 2)
            cover_at = max(0.0, min(cover_at, made.duration - 0.1))
            cover = os.path.join(tmp, "cover.jpg")
            await ff.run(ff.cover_command(final, cover_at, cover))
            out_key, cover_key = f"{base}/reel-v{version}.mp4", f"{base}/cover-v{version}.jpg"
            await store.put_file(out_key, final, "video/mp4")
            await store.put_file(cover_key, cover, "image/jpeg")
            size = await asyncio.to_thread(os.path.getsize, final)
    except VideoError as exc:
        await _update(project_id, render_status="failed", render_error=str(exc), render_progress=0)
        return "failed"
    except Exception:
        log.exception("reel render failed")
        await _update(project_id, render_status="failed", render_error=FAILED, render_progress=0)
        return "failed"
    now = datetime.now(UTC)
    async with get_sessionmaker()() as s:
        p = await s.get(VideoProject, project_id, with_for_update=True)
        if p is None:
            return "gone"
        p.output_key, p.cover_key = out_key, cover_key
        p.output_meta = {
            "version": version,
            "duration": round(made.duration, 2),
            "size": size,
            "width": made.width,
            "height": made.height,
            "cover_time": round(cover_at, 2),
        }
        p.rendered_at = now
        p.first_rendered_at = p.first_rendered_at or now
        p.render_status, p.render_progress, p.render_error = "done", 100, None
        await attach_to_content(s, p, user_id)
        await s.commit()
    for k in old:
        with contextlib.suppress(Exception):
            await store.delete(k)
    return "done"
```

**What it's for:** Makes the finished reel MP4 and its cover picture from the timeline, uploads both to storage, and links the reel to a post in the normal content flow. This is the heaviest function in the reel editor.

**Input**

| Name | Type | What it is |
|---|---|---|
| `project_id` | `uuid.UUID` | the id of the VideoProject (the reel) |
| `user_id` | `uuid.UUID \| None` | the person who asked for the render |

**Output:** `str` — `"done"`, `"failed"`, `"skipped"` (deleted, or `render_status` was not `queued`) or `"gone"` (deleted during the render). It does not raise; errors go into `render_error`. Side effects: `reel-v<N>.mp4` and `cover-v<N>.jpg` are uploaded, the row's `render_status`, `render_progress`, `output_key`, `cover_key`, `output_meta`, `rendered_at` and `first_rendered_at` change, a ContentAsset (post) is made or updated, and the previous version's files are deleted.

**Step by step**
1. (lines 352-358) Loads the reel. If it is gone or not `queued`, returns `"skipped"`. Otherwise sets `render_status = "rendering"`, progress 1%, and saves.
2. (lines 359-366) Takes a copy of everything it needs: the timeline (`EditList`), clips by id, AI results, the storage folder, the next version number, the old output keys (to delete later), the music (only if music is on) and the recorded voices.
3. (lines 367-371) Gets the file store and a `_Progress` helper (it writes the percentage to the row, but not on every tiny change), reads the total reel length, and makes a temporary folder.
4. (lines 375-382) Works out the cutaway windows, then downloads each original clip that is used, once only.
5. (lines 384-392) Turns the `picture_plan` (the list of picture pieces, see below) into ffmpeg `Piece` objects. A piece with a transition also carries its `tail` (the end of the clip before it).
6. (lines 393-412) Step 1 of rendering: for each piece, runs ffmpeg with `segment_command` (cut, speed, turn upright, scale to 1080x1920 at 30 fps) into `part-NNN.mkv`. The progress bar moves to 70% (or 55% if there are cutaways).
7. (lines 413-424) If there are cutaways, it makes the sound separately from the main segments (`sound-NNN.wav`), so a voice keeps playing under a cutaway. Progress moves from 55% to 70%.
8. (lines 425-436) Deletes the downloaded originals to save disk space, and writes the list files that ffmpeg uses to join the parts (`parts.txt` and, if needed, `sounds.txt`).
9. (lines 437-463) Writes the text files for the overlays: the hook (big opening text, if on), each extra text item, and each subtitle window. Each one is wrapped into lines with `wrap_hook`.
10. (lines 464-475) Downloads the music file, if any, and each voiceover that starts before the reel ends.
11. (lines 476-497) Step 2 of rendering: runs ffmpeg once with `final_command`. It joins the parts and adds colour, text, subtitles, music and voices into `reel.mp4`. Progress moves from 70% to 98%.
12. (lines 498-500) Deletes the part files and reads the finished file's real length and size with `probe` (ffprobe).
13. (lines 501-508) Picks the cover time: the person's choice, else the AI's cover moment moved onto the timeline, else 1 second (or the middle of a short reel), kept inside the video. Then saves that frame as `cover.jpg` with ffmpeg.
14. (lines 509-512) Uploads the MP4 and the cover as new versioned files (`reel-v<N>.mp4`, `cover-v<N>.jpg`) and reads the file size.
15. (lines 513-519) If anything failed: saves `render_status = "failed"`, progress 0, and either ffmpeg's plain message or the general `FAILED` message. Returns `"failed"`.
16. (lines 521-536) Reloads the row with a lock and saves the new keys, `output_meta` (version, duration, size, width, height, cover time), `rendered_at`, `first_rendered_at` (only the first time; this is what the monthly reel limit counts), and `render_status = "done"` at 100%.
17. (lines 537-538) Calls `attach_to_content` to make or update the post, then commits.
18. (lines 539-542) Deletes the previous version's video and cover (errors ignored) and returns `"done"`.

**Used by:** `render` in the same file (line 344).

### `picture_plan`  ·  [backend/app/video/edit.py:384](backend/app/video/edit.py:384)  (lines 384–427)

```python
def picture_plan(edit: EditList) -> list[Cut]:
    """The picture of the finished reel, piece by piece: the main pieces, with each
    cutaway's window showing the cutaway clip instead, and the transitions between pieces. The
    sound is not in this plan; it is always the main pieces', so a voice carries on under
    a cutaway (and cuts straight across a transition)."""
    spans: list[tuple[float, float, int, Segment]] = []
    t = 0.0
    for i, seg in enumerate(edit.segments):
        spans.append((t, t + seg.length, i, seg))
        t += seg.length
    joins = transitions(edit)
    out: list[Cut] = []

    def main(a: float, b: float) -> None:
        for sa, sb, i, seg in spans:
            lo, hi = max(a, sa), min(b, sb)
            if hi - lo < 0.5 / FPS:  # slivers under half a frame make no picture
                continue
            kind: Transition = "none"
            d, tail = 0.0, None
            if i in joins and lo - sa < 0.5 / FPS:
                prev = edit.segments[i - 1]
                d = joins[i][1]
                kind = seg.transition
                tail = Cut(prev.clip_id, prev.end, prev.end + d * prev.speed, prev.speed)
            out.append(
                Cut(
                    seg.clip_id,
                    seg.start + (lo - sa) * seg.speed,
                    seg.start + (hi - sa) * seg.speed,
                    seg.speed,
                    transition=kind,
                    transition_seconds=d,
                    tail=tail,
                )
            )

    pos = 0.0
    for a, b, c in cutaway_windows(edit):
        main(pos, a)
        out.append(Cut(c.clip_id, c.start, c.start + (b - a), 1.0, cutaway=True))
        pos = b
    main(pos, t)
    return out
```

**What it's for:** Turns the timeline into an ordered list of picture pieces for the final video. Where a cutaway shows, the main video is cut out and the cutaway clip goes in. Pieces that start with a transition (a wipe or zoom between two pieces) are marked. Sound is not part of this plan.

**Input**

| Name | Type | What it is |
|---|---|---|
| `edit` | `EditList` | the reel's timeline (segments, cutaways, transitions, ...) |

**Output:** `list[Cut]` — the pieces in play order. Each `Cut` says which clip, its start and end seconds inside that clip, speed, whether it is a cutaway, the transition type and length, and `tail` (the clip before, for the transition). No errors, no side effects.

**Step by step**
1. (lines 389-393) Lists each main segment with where it starts and ends on the reel's clock (`t` adds up the segment lengths).
2. (line 394) Gets the transitions that will really play with `transitions(edit)`. A transition is skipped where a cutaway covers that join.
3. (lines 397-401) Defines a helper `main(a, b)` that adds the main video between reel seconds `a` and `b`. For each segment it finds the overlap and skips slivers shorter than half a frame (FPS = 30 frames per second).
4. (lines 402-408) If this overlap is the very start of a segment that has a transition, it records the transition type and length and builds the `tail`: the previous clip, continuing on from where it was cut.
5. (lines 409-419) Adds a `Cut` for the overlap. The reel time is changed back into clip time using the segment's `speed`.
6. (lines 421-426) Walks through the cutaway windows in time order. For each one it adds the main video up to the window, then the cutaway clip for the window's length (always speed 1.0, marked `cutaway=True`), and then the main video after the last window.
7. (line 427) Returns the list.

**Used by:** `_render` in `backend/app/modules/reels/jobs.py` (line 392).

### `attach_to_content`  ·  [backend/app/modules/reels/jobs.py:555](backend/app/modules/reels/jobs.py:555)  (lines 555–612)

```python
async def attach_to_content(s: Any, p: VideoProject, user_id: uuid.UUID | None) -> None:
    """The first time: a new draft reel in the normal content flow (review, schedule,
    publish). Later: the new video replaces the old one; an approved or scheduled reel
    goes back to review, like any edited post."""
    if p.content_id:
        item = await s.get(ContentAsset, p.content_id)
        if item is not None and item.deleted_at is None:
            item.brief = {**(item.brief or {}), "reel": reel_brief(p)}
            if item.status in ("approved", "scheduled"):
                set_status(s, item, "in_review", actor_id=user_id, note="reel video changed")
            item.updated_at = datetime.now(UTC)
            return
    ai = dict(p.ai or {})
    caption = Caption.model_validate(ai.get("caption") or {})
    payload, report, g = await _checked_text(s, p, caption)
    title = (p.title or caption.hook or "Reel").strip().splitlines()[0][:120] or "Reel"
    item = ContentAsset(
        workspace_id=p.workspace_id,
        brand_id=p.brand_id,
        title=title,
        format="reel",
        platform="instagram",
        status="draft",
        brief={"brief": "Made in the Reel editor", "reel": reel_brief(p)},
        current=payload.model_dump(mode="json"),
        validation=report.model_dump(mode="json"),
        sources=ai.get("sources") or [],
        created_by=user_id or p.created_by,
    )
    s.add(item)
    await s.flush()
    s.add(
        ContentVersion(
            workspace_id=p.workspace_id,
            content_id=item.id,
            version=1,
            payload=item.current,
            validation=item.validation,
            sources=item.sources,
            edited_by_user=False,
            author=AUTHOR,
            model=ai.get("model"),
            prompt_version=reels_ai.PROMPT_VERSION,
            guideline_version=g.version,
        )
    )
    s.add(
        ContentStatusHistory(
            workspace_id=p.workspace_id,
            content_id=item.id,
            from_status=None,
            to_status="draft",
            actor_id=user_id,
            source="user",
            note="made in the Reel editor",
        )
    )
    p.content_id = item.id
```

**What it's for:** Links a finished reel to a post (ContentAsset) so it goes through the normal review, schedule and publish flow. The first time, it makes a new draft post. After that, it points the existing post at the new video.

**Input**

| Name | Type | What it is |
|---|---|---|
| `s` | `Any` | the open database session (from `_render`) |
| `p` | `VideoProject` | the reel row, already loaded with a lock |
| `user_id` | `uuid.UUID \| None` | the person who rendered it (for history rows) |

**Output:** `None`. It does not commit; the caller (`_render`) commits. Side effects: either updates the post's `brief` (and may move it back to `in_review`), or adds a new `ContentAsset`, a `ContentVersion` (version 1) and a `ContentStatusHistory` row, and sets `p.content_id`.

**Step by step**
1. (lines 559-566) If the reel already has a post that is not deleted: puts the new reel info (`reel_brief`: project id, version, duration, cover time) into the post's `brief`. If the post was `approved` or `scheduled`, it goes back to `in_review` with `set_status`, because the video changed. Updates `updated_at` and stops.
2. (lines 567-569) Otherwise reads the AI caption, and with `_checked_text` turns it into post text and checks it against the brand's rules (banned words, banned claims, hashtag policy).
3. (line 570) Picks a title: the reel title, else the caption hook, else "Reel". It uses only the first line, at most 120 characters.
4. (lines 571-585) Makes a new draft post (format `reel`, platform `instagram`) with the text, the check report and the AI sources. Adds it and flushes (sends it to the database so it gets an id, without committing yet).
5. (lines 586-600) Adds version 1 of the post text, marked as written by "Reel editor" (not by a person), with the model and prompt version.
6. (lines 601-611) Adds a status history row: nothing to `draft`, note "made in the Reel editor".
7. (line 612) Saves the new post's id on the reel (`p.content_id`).

**Used by:** `_render` in the same file (line 537).

### `write_script`  ·  [backend/app/ai/reel_maker.py:377](backend/app/ai/reel_maker.py:377)  (lines 377–424)

```python
async def write_script(
    *,
    workspace_id: uuid.UUID,
    brand: Brand,
    g: GuidelinesRead,
    plan: dict[str, Any],
    passages: list[Retrieved],
    images: list[tuple[bytes, str]] | None = None,
) -> tuple[dict[str, Any], float]:
    """(script, cost in USD). `images` are the product photos (small JPEGs) for the model
    to look at. Raises ScriptError with a plain message."""
    system, user = build_prompts(brand=brand, g=g, plan=plan, passages=passages)
    llm = get_llm()
    try:
        res = await llm.generate_json(
            system=system,
            user=user,
            schema=SCRIPT_SCHEMA,
            temperature=0.7,
            max_tokens=4096,
            images=images or None,
        )
    except LLMError as exc:
        log.warning("reel script failed: %s", exc)
        await log_call(
            workspace_id,
            purpose=PURPOSE,
            model=llm.model_name,
            prompt_version=PROMPT_VERSION,
            error=str(exc),
        )
        raise ScriptError(
            "The AI couldn't write the script right now. Try again in a minute."
        ) from exc
    cost = text_cost(res)
    await log_call(
        workspace_id,
        purpose=PURPOSE,
        model=res.model,
        prompt_version=PROMPT_VERSION,
        tokens_in=res.tokens_in,
        tokens_out=res.tokens_out,
        cost_usd=cost,
        latency_ms=res.latency_ms,
    )
    script = parse_script(res.data, int(plan.get("seconds") or 30))
    script["model"] = res.model
    return script, cost
```

**What it's for:** Asks the text AI (Gemini, through `get_llm`) to write the script for an AI reel: the scenes (what the voice says, on-screen text, picture ideas) plus a hook and a caption. It also returns what the call cost.

**Input**

| Name | Type | What it is |
|---|---|---|
| `workspace_id` | `uuid.UUID` | the workspace, for the usage/cost log |
| `brand` | `Brand` | the brand the reel is for |
| `g` | `GuidelinesRead` | the brand's latest guidelines (voice, words and claims to avoid, hashtag policy) |
| `plan` | `dict[str, Any]` | the person's request: description, length in seconds, style, linked page and so on |
| `passages` | `list[Retrieved]` | matching pieces of the brand's uploaded documents (can be empty) |
| `images` | `list[tuple[bytes, str]] \| None` | product photos as (bytes, mime type) for the AI to look at; default none |

All inputs are keyword-only.

**Output:** `tuple[dict[str, Any], float]` — the cleaned script (`title`, `hook`, `scenes`, `caption`, plus `model`) and the cost in US dollars. Raises `ScriptError` with a plain message if the AI call fails or the answer has fewer than 2 usable scenes. Side effect: writes one `LLMCall` row (success or error).

**Step by step**
1. (line 388) Builds the system and user prompts from the brand, guidelines, plan and passages with `build_prompts`.
2. (line 389) Gets the AI client with `get_llm`.
3. (lines 390-398) Asks for a JSON answer in the shape of `SCRIPT_SCHEMA`, with temperature 0.7 (a bit creative), up to 4096 output tokens, and the photos if there are any.
4. (lines 399-410) If the AI call fails (`LLMError`), it logs a warning, writes an error row with `log_call`, and raises `ScriptError` "Try again in a minute".
5. (lines 411-421) Works out the cost from the input and output tokens with `text_cost`, and writes a success row with tokens, cost and speed.
6. (line 422) Cleans the answer with `parse_script`: drops scenes with no words, limits the number of scenes for the chosen length, clears the first scene's on-screen text, and tidies the caption.
7. (lines 423-424) Adds the model name and returns the script and the cost.

**Used by:** `write_script` in `backend/app/modules/reels/ai_jobs.py` (line 156), run by `ai_reel_script_job` in `workers/worker.py`.

### `build`  ·  [backend/app/modules/reels/ai_jobs.py:470](backend/app/modules/reels/ai_jobs.py:470)  (lines 470–605)

```python
async def build(project_id: uuid.UUID, user_id: uuid.UUID | None) -> str:
    p = await _load(project_id)
    if p is None:
        return "gone"
    plan = dict(p.plan or {})
    scenes = [dict(sc) for sc in plan.get("scenes") or []]
    language = str(plan.get("language") or "en")
    async with get_sessionmaker()() as s:
        brand = await s.get(Brand, p.brand_id)
        products = list(
            (
                await s.scalars(
                    select(BrandAsset)
                    .where(
                        BrandAsset.workspace_id == p.workspace_id,
                        BrandAsset.brand_id == p.brand_id,
                        BrandAsset.kind == "product",
                    )
                    .order_by(BrandAsset.created_at)
                )
            ).all()
        )
        if brand is not None:
            s.expunge(brand)
        for a in products:
            s.expunge(a)
    if brand is None or not scenes:
        await _fail(project_id, "There is no script to make a reel from.")
        return "failed"
    try:
        with tempfile.TemporaryDirectory(prefix="ai-reel-") as tmp:
            b = Builder(p, brand, tmp)
            b.images_left = await _image_room(p.workspace_id)
            voices: list[dict[str, Any]] = []
            clips: list[dict[str, Any]] = []
            made: list[maker.MadeScene] = []
            n = len(scenes)
            for i, scene in enumerate(scenes):
                await _set_plan(
                    project_id,
                    build_step=f"Scene {i + 1} of {n}: voice and picture",
                    build_progress=round(80 * i / n),
                )
                v = await b.voice(scene)
                seconds = maker.scene_seconds(v["duration"], last=i == n - 1)
                c = await b.clip(scene, i, seconds, products)
                voices.append(v)
                clips.append(c)
                made.append(
                    maker.MadeScene(
                        clip_id=c["id"],
                        voice_id=v["id"],
                        voice_seconds=float(v["duration"]),
                        subtitle=maker.subtitle_text(scene, language),
                        on_screen=str(scene.get("on_screen") or ""),
                    )
                )
            await _set_plan(project_id, build_step="Getting the scenes ready", build_progress=85)
            for c in clips:
                await jobs._make_preview(c, b.base, tmp)
            edit = maker.build_edit(
                made, hook=str(plan.get("hook") or ""), style=str(plan.get("style"))
            )
    except (tts.TTSError, VideoError) as exc:
        log.warning("AI reel build failed: %s", exc)
        await _fail(project_id, "The AI voice or a scene couldn't be made right now. Try again.")
        return "failed"
    except Exception:
        log.exception("AI reel build failed")
        await _fail(project_id, BUILD_FAILED)
        return "failed"
    async with get_sessionmaker()() as s:
        row = await s.get(VideoProject, project_id, with_for_update=True)
        if row is None:
            return "gone"
        keep = {c["key"] for c in clips} | {v["key"] for v in voices}
        stale = [
            k
            for k in [
                *(c.get("key") for c in row.clips or []),
                *(c.get("preview_key") for c in row.clips or []),
                *(
                    f"{b.base}/thumb-{c['id']}-{i}.jpg"
                    for c in row.clips or []
                    for i in range(int(c.get("thumbs") or 0))
                ),
                *(v.get("key") for v in row.voices or []),
            ]
            if k and k not in keep
        ]
        caption = dict(plan.get("caption") or {})
        row.clips = clips
        row.voices = voices
        row.edit = edit.model_dump(mode="json")
        row.ai = {
            "title": plan.get("title") or "",
            "has_speech": True,
            "hooks": [plan["hook"]] if plan.get("hook") else [],
            "caption": caption,
            "best_moments": [],
            "cover": None,
            "sources_used": [],
            "sources": [],
            "model": plan.get("model"),
        }
        row.ai_status, row.ai_error = "done", None
        row.status, row.error = "ready", None
        row.plan = {
            **(row.plan or {}),
            "scenes": scenes,
            "build_status": "done",
            "build_step": "",
            "build_progress": 100,
            "build_error": None,
            "built_at": datetime.now(UTC).isoformat(),
            "cost_usd": round(float((row.plan or {}).get("cost_usd") or 0) + b.cost, 6),
        }
        row.updated_at = datetime.now(UTC)
        await jobs.fill_empty_post(s, row)
        await s.commit()
    for k in stale:
        with contextlib.suppress(Exception):
            await get_store().delete(k)
    # Make the MP4 right away, like pressing Create reel in the editor.
    from app.modules.reels import service

    async with get_sessionmaker()() as s:
        try:
            await service.request_render(s, p.workspace_id, user_id or p.created_by, project_id)  # type: ignore[arg-type]
        except AppError as exc:
            await s.rollback()
            row = await s.get(VideoProject, project_id)
            if row is not None:
                row.render_error = exc.message
                await s.commit()
    return "done"
```

**What it's for:** The background job that turns an AI reel's script into a real reel. For each scene it makes an AI voice and a picture clip, then builds a timeline the normal Reel editor understands, saves everything, and starts the MP4 render.

**Input**

| Name | Type | What it is |
|---|---|---|
| `project_id` | `uuid.UUID` | the id of the VideoProject (an AI reel, `kind = "ai"`) |
| `user_id` | `uuid.UUID \| None` | the person who pressed "Make reel" |

**Output:** `str` — `"done"`, `"failed"` or `"gone"`. It does not raise; failures are saved with `_fail` (it sets `plan.build_status = "failed"`, `plan.build_error`, and `status` back to `draft`, or `ready` if an older build exists). Side effects: voice and clip files and previews are uploaded to storage. The row's `clips`, `voices`, `edit`, `ai`, `status`, `ai_status` and `plan` are replaced. Old files are deleted. The post text is filled in if empty, and a render is requested.

**Step by step**
1. (lines 471-476) Loads the AI reel with `_load` (returns `"gone"` if it is missing, deleted or not an AI reel). Reads the plan, its scenes and the language (default `en`).
2. (lines 477-495) Loads the brand and its product photos (`BrandAsset` rows with `kind = "product"`, oldest first). It detaches them from the session (`expunge`) so they can be used after the session closes.
3. (lines 496-498) If there is no brand or no scenes, it fails with "There is no script to make a reel from."
4. (lines 500-506) Makes a temporary folder and a `Builder` (the helper that makes scenes). Sets how many AI pictures may still be made this month with `_image_room`.
5. (lines 507-512) For each scene, writes progress into the plan, for example "Scene 2 of 5: voice and picture" (0-80%).
6. (lines 513-515) Makes the scene's AI voice (`b.voice`, reused if the words did not change). Works out the scene length from the voice length with `scene_seconds`, then makes the picture clip (`b.clip`: the first source that works out of the person's photos, brand product photos, the linked page's picture, stock video, an AI picture, or a plain brand-colour card; it is made into a silent 1080x1920 clip).
7. (lines 516-526) Keeps the voice, the clip and a `MadeScene` record (clip id, voice id, voice length, subtitle text, on-screen text).
8. (lines 527-529) Progress 85%, "Getting the scenes ready". Makes preview copies and thumbnails for every clip with `jobs._make_preview`, the same helper the normal editor uses.
9. (lines 530-532) Builds the timeline (`EditList`) from the scenes, hook and style with `maker.build_edit`.
10. (lines 533-540) If the voice engine (`TTSError`) or ffmpeg (`VideoError`) failed, it saves a "couldn't be made right now" message. Any other error saves `BUILD_FAILED`. Both return `"failed"`.
11. (lines 541-559) Reloads the row with a lock. Makes a list of old storage files (old clips, previews, thumbnails, voices) that are not part of the new build.
12. (lines 560-576) Saves the new clips, voices and timeline. Fills `ai` from the script (title, hook, caption, model). Sets `ai_status = "done"` and `status = "ready"`.
13. (lines 577-587) Updates the plan: the scenes (now with their picture sources), `build_status = "done"`, progress 100, `built_at` time, and adds this build's cost to `cost_usd`.
14. (lines 588-589) If the reel already has an empty draft post, fills in its text with `jobs.fill_empty_post`. Then commits.
15. (lines 590-592) Deletes the old files it listed (errors ignored).
16. (lines 594-604) Asks for the MP4 straight away with `service.request_render`, like pressing "Create reel". If that is refused (for example the monthly reel limit), it rolls back and saves the reason in `render_error`.
17. (line 605) Returns `"done"`.

**Used by:** `ai_reel_build_job` in `backend/app/workers/worker.py`, which is queued by `build` in `backend/app/modules/reels/ai_service.py` (endpoint `POST /ai-reels/{reel_id}/build`).

---

## I. Competitors

### `start_discovery`  ·  [backend/app/modules/competitors/service.py:146](backend/app/modules/competitors/service.py:146)  (lines 146–180)

```python
async def start_discovery(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    user_id: uuid.UUID | None,
    market: str | None = None,
) -> WorkflowRun:
    """Queue a discovery run (one at a time per brand). It shows in the Activity log."""
    brand = await get_brand(session, workspace_id, brand_id)
    await lock_brand(session, brand_id, INTENT)  # released when the new run is committed
    run = await latest_run(session, workspace_id, brand_id)
    if run and run.status in ACTIVE_RUN:
        return run
    market = scoring.chosen_market(market) or await market_for(session, workspace_id, brand_id)
    where = " worldwide" if market == scoring.WORLDWIDE else f" in {market}" if market else ""
    run = WorkflowRun(
        workspace_id=workspace_id,
        brand_id=brand.id,
        created_by=user_id,
        intent=INTENT,
        title="Finding competitors" + where,
        request={"market": market},
        trace_id=uuid.uuid4().hex,
    )
    session.add(run)
    await session.commit()
    await session.refresh(run)
    pool = await jobs.get_pool()
    try:
        await pool.enqueue_job("run_workflow_job", str(run.id), _job_id=f"run:{run.id}")
    except Exception:  # the queue being down must not break onboarding or the page
        run.status, run.error = "failed", "Queue unavailable"
        await session.commit()
    return run
```

**What it's for:** Starts a "find my competitors" AI run for a brand. It does not do the search itself: it creates a `WorkflowRun` row and puts a job in the queue for the worker. Only one discovery run per brand can be active at a time.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection |
| `workspace_id` | `uuid.UUID` | the caller's workspace |
| `brand_id` | `uuid.UUID` | the brand to find competitors for |
| `user_id` | `uuid.UUID \| None` | who started it (saved as `created_by`) |
| `market` | `str \| None` | where to look, e.g. "India"; empty or "worldwide" means anywhere; `None` means use the default |

**Output:** `WorkflowRun` — the new run, or the run that is already active. Raises `AppError 404 "not_found"` if the brand is not in this workspace. Side effects: commits a `WorkflowRun` row (status starts as "queued") and queues `run_workflow_job`; if the queue is down, the run is saved as "failed" with "Queue unavailable" instead of raising an error.

**Step by step**
1. (line 155) Loads the brand (404 if missing).
2. (line 156) `lock_brand` takes a Postgres "advisory lock" (a named lock held until this transaction ends) for this brand and intent, so two clicks at the same time can't both start a paid AI run.
3. (lines 157-159) If the latest discovery run is still "queued" or "running", returns that run instead of starting a new one.
4. (line 160) Decides the market: what the owner typed (`scoring.chosen_market` turns "", "worldwide", "global" and so on into "Anywhere"), or else `market_for` (the last market searched, or a guess from the workspace time zone).
5. (line 161) Makes the title ending: " worldwide", " in India", or nothing.
6. (lines 162-173) Creates the `WorkflowRun` (intent `competitor_discovery`, title like "Finding competitors in India", `request={"market": ...}`, a new trace id), commits it (this also releases the lock) and reloads it.
7. (lines 174-176) Gets the ARQ queue and queues `run_workflow_job` with the run id. The job id `run:<id>` stops the same run from being queued twice.
8. (lines 177-179) If the queue is down, marks the run "failed" and commits, so the page and onboarding keep working.
9. (line 180) Returns the run.

**Used by:** `discover` route in `modules/competitors/router.py` (POST `.../competitors/discover`) and `_find_competitors` in `modules/onboarding/service.py` (after onboarding finishes, only if Instagram is connected).

### `find_candidates`  ·  [backend/app/ai/agents/competitors.py:155](backend/app/ai/agents/competitors.py:155)  (lines 155–233)

```python
async def find_candidates(state: CompetitorState) -> Out:
    ws, _ = _ids(state)
    own = state.get("own") or {}
    skip = set(state.get("skip") or [])
    groups: list[dict[str, Any]] = []

    # The owner's own names come first and are always checked.
    for n in state.get("owner_names") or []:
        if n.get("username") and n["username"] not in skip:
            u = n["username"]
            groups.append(
                {"name": u, "website": "", "usernames": [u], "why": "", "source": "owner"}
            )
        elif n.get("website"):
            w = n["website"]
            groups.append(
                {"name": host(w), "website": w, "usernames": [], "why": "", "source": "owner"}
            )

    named = ", ".join(
        n.get("username") or n.get("website") or "" for n in state.get("owner_names") or []
    )
    user = (
        f"Brand profile: {state.get('profile', '')}\n"
        f"Its Instagram account: @{own.get('username', '')}\n"
        + (
            f"Market: {state['market']}\n"
            if state.get("market")
            else "Market: the whole world. Don't limit it to one country: give the brands that "
            "compete worldwide, with their main global Instagram accounts.\n"
        )
        + (f"The owner says customers compare them with: {named}\n" if named else "")
        + (f"Don't suggest: {', '.join(sorted(skip))}\n" if skip else "")
    )
    search = "google"
    try:
        res = await call_llm(
            node="find_candidates",
            purpose="competitor_find",
            prompt_version=VERSION,
            system=FIND_SYSTEM,
            user=user,
            schema=FIND_SCHEMA,
            temperature=0.2,
            max_tokens=2000,
            web_search=True,
        )
    except LLMError:
        # No Google Search on this key (or it failed): the model's own knowledge.
        search = "model"
        res = await call_llm(
            node="find_candidates",
            purpose="competitor_find",
            prompt_version=VERSION,
            system=FIND_SYSTEM,
            user=user,
            schema=FIND_SCHEMA,
            temperature=0.2,
            max_tokens=2000,
        )
    found = _from_model(res.data, skip, "search" if search == "google" else "model")
    groups.extend(found)

    # Who we mention, and who the competitors we follow mention (the snowball).
    seen = {u for g in groups for u in g["usernames"]} | skip
    extra: list[tuple[str, str]] = [
        (u, "own_mentions") for u in (own.get("mentions") or []) if u not in seen
    ][:MAX_MENTIONS]
    snow: list[str] = []
    for t in (state.get("tracked") or [])[:3]:
        acc = await tools.business_discovery("find_candidates", ws, t)
        if acc:
            snow += tools.mentions([p["caption"] for p in acc["posts"]])
    extra += [(u, "snowball") for u in dict.fromkeys(snow) if u not in seen][:MAX_MENTIONS]
    for u, src in extra:
        groups.append({"name": u, "website": "", "usernames": [u], "why": "", "source": src})

    how = "with Google Search" if search == "google" else "from the model (no web search)"
    return {"groups": groups, "search": search}, f"{len(found)} brands found {how}"
```

**What it's for:** Step 2 of the competitor discovery agent (a LangGraph node). It makes the list of possible competitors from three places: names the owner gave, names the AI suggests (using Google Search when possible), and accounts mentioned in captions. Nothing is checked yet; later steps check every account with Instagram.

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `CompetitorState` | the run's shared memory. Reads: `workspace_id`, `own` (our username, followers, accounts we mention), `skip` (usernames never to suggest: our own and dismissed ones), `owner_names` (names or websites the owner gave), `profile` (our brand in a few lines), `market`, `tracked` (competitors already followed) |

**Output:** `(update_dict, summary)` — `recorded()` in `ai/agents/graph.py` saves the summary in the step log and merges the dict into the state. Writes `groups` (one dict per brand: `name`, `website`, `usernames`, `why`, `source`, and `leader` for AI ones) and `search` (`"google"` or `"model"`). Summary example: "9 brands found with Google Search". Errors: `LLMError` if both AI calls fail; `RunFailed` if the run is over its AI budget or Instagram's login for the connected account has expired. Side effects: AI calls are logged as `llm_calls` rows by `call_llm`.

**Step by step**
1. (lines 156-159) Reads the workspace id, our own account info and the skip list, and starts an empty list `groups`.
2. (lines 161-172) Adds the owner's names first, with source "owner": an Instagram username (if not in skip), or else a website (named after its host, e.g. `puma.com`).
3. (lines 174-187) Writes the AI's user message: the brand profile, our Instagram username, the market (or "the whole world"), the names the owner gave, and the names not to suggest.
4. (lines 189-201) Asks the AI (`call_llm`) for 8 to 12 competitors in the `FIND_SCHEMA` format (name, website, Instagram usernames, why, leader), with Google Search turned on.
5. (lines 202-214) If that fails (for example the API key has no Google Search), asks again without search, so the answer comes from the model's own knowledge.
6. (lines 215-216) `_from_model` cleans the answer (valid usernames only, not in skip, at most 3 per brand, at most 12 brands) and adds them with source "search" or "model".
7. (lines 219-222) "Snowball" part 1: takes up to 4 accounts that our own captions @mention and that are not already listed (source "own_mentions").
8. (lines 223-228) Snowball part 2: for up to 3 competitors already followed, reads their recent posts with Instagram Business Discovery, and takes up to 4 accounts they mention most (source "snowball").
9. (lines 229-230) Adds those extra accounts to `groups`.
10. (lines 232-233) Returns `groups` and `search`, and a summary saying how many brands the AI found and how.

**Used by:** registered as the `find_candidates` node in `build_competitor_graph` in `ai/agents/graph.py` (runs after `load_profile`, before `read_websites`).

### `verify_accounts`  ·  [backend/app/ai/agents/competitors.py:260](backend/app/ai/agents/competitors.py:260)  (lines 260–284)

```python
async def verify_accounts(state: CompetitorState) -> Out:
    ws, _ = _ids(state)
    skip = set(state.get("skip") or [])
    order = sorted(state.get("groups") or [], key=lambda g: g["source"] != "owner")
    names = list(dict.fromkeys(u for g in order for u in g["usernames"] if u not in skip))
    names = names[:MAX_ACCOUNTS]
    sem = asyncio.Semaphore(4)

    async def one(u: str) -> dict[str, Any] | None:
        async with sem:
            return await tools.business_discovery("verify_accounts", ws, u)

    found = await asyncio.gather(*(one(u) for u in names))
    accounts: dict[str, Any] = {}
    for u, acc in zip(names, found, strict=True):
        if acc is None or acc["username"] in skip:
            accounts[u] = None
            continue
        # Bios and captions are data: anything that reads like instructions is left out.
        if find_injection(acc["biography"]):
            acc["biography"] = ""
        acc["posts"] = [p for p in acc["posts"] if not find_injection(p["caption"])]
        accounts[u] = acc
    ok = sum(a is not None for a in accounts.values())
    return {"accounts": accounts}, f"Checked {len(names)} accounts with Instagram · {ok} readable"
```

**What it's for:** Step 4 of the competitor discovery agent (a LangGraph node). It checks every candidate username with Meta's Business Discovery (an Instagram API that reads another Business or Creator account's public profile and recent posts). Accounts that don't exist or are personal are marked as unreadable, and text that looks like instructions to an AI is removed.

**Input**

| Name | Type | What it is |
|---|---|---|
| `state` | `CompetitorState` | the run's shared memory. Reads: `workspace_id`, `skip` (usernames never to suggest), `groups` (the candidate brands and their usernames from earlier steps) |

**Output:** `(update_dict, summary)` — wrapped by `recorded()` in `ai/agents/graph.py`. Writes `accounts`: a dict from username to the account data (`username`, `name`, `biography`, `website`, `followers`, `posts` and more), or `None` when it can't be read. Summary example: "Checked 18 accounts with Instagram · 12 readable". Error: `RunFailed` if the connected Instagram account itself can't call Meta (login expired, no permission or rate limited).

**Step by step**
1. (lines 261-263) Reads the ids and skip list, and sorts the groups so the owner's own names come first.
2. (lines 264-265) Makes one list of usernames with no repeats and nothing from skip, and keeps at most 24 (`MAX_ACCOUNTS`, to limit API calls per run).
3. (lines 266-272) Checks all usernames at the same time, but at most 4 at once (a "semaphore" is a counter that only lets 4 tasks in together). Each check calls `business_discovery`.
4. (lines 274-277) For each result: if it couldn't be read, or Meta's real username is in skip (for example our own account), stores `None`.
5. (lines 279-282) Otherwise, empties the bio if `find_injection` finds instruction-like text, drops posts whose caption has such text, and stores the account.
6. (lines 283-284) Counts readable accounts and returns `accounts` with the summary.

**Used by:** registered as the `verify_accounts` node in `build_competitor_graph` in `ai/agents/graph.py` (runs after `read_websites`, before `pick_official`).

### `add`  ·  [backend/app/modules/competitors/service.py:302](backend/app/modules/competitors/service.py:302)  (lines 302–386)

```python
async def add(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brand_id: uuid.UUID,
    user_id: uuid.UUID,
    data: CompetitorIn,
) -> Competitor:
    """Check the account (or website) now and follow it. Raises AppError with a message
    the owner can act on when it can't be read."""
    brand = await get_brand(session, workspace_id, brand_id)
    market = await market_for(session, workspace_id, brand_id)
    conn = await _connected(session, workspace_id)
    website = (data.website or "").strip()
    username: str | None = None
    found_site: autofill.Found | None = None

    if (data.username or "").strip():
        username = instagram.clean_username(data.username or "")
        if not username:
            raise AppError(422, "bad_username", "That doesn't look like an Instagram username")
    else:
        found_site = autofill.Found()
        await autofill.read_website(website, found_site)  # AppError when it can't be read
        own = conn[0].username.lower() if conn else ""
        username = next((n for n in found_site.instagram if n != own), None)

    if username:
        if conn is None:
            raise AppError(
                409,
                "instagram_not_connected",
                "Connect Instagram in Settings first, so we can check the account.",
            )
        acc, token = conn
        if username == acc.username.lower():
            raise AppError(422, "own_account", "That's your own account")
        found = await _discover(acc, token, username)
        if found:
            me = await _discover(acc, token, acc.username)
            ours = int(me["followers"]) if me else None
            g = await latest_guidelines(session, workspace_id, brand_id)
            ours_text = profile_text(brand, g, await product_names(session, brand_id))
            [sim] = await scoring.similarities(ours_text, [scoring.account_text(found)])
            fields = account_fields(
                found, market=market, ours=ours, closeness=sim, why="", owner=True
            )
            if found_site and not fields["website"]:
                fields["website"] = found_site.website
            return await _upsert(
                session,
                workspace_id=workspace_id,
                brand_id=brand_id,
                user_id=user_id,
                key=found["username"],
                fields=fields,
            )
        if not found_site:
            raise AppError(
                422,
                "cant_read",
                f"@{username} can't be read: it doesn't exist, or it's a personal account. "
                "Only Business and Creator accounts can be checked. Add their website instead.",
            )

    # A website without a readable Instagram account: follow the website alone.
    assert found_site is not None
    host = urlparse(found_site.website or "").netloc.lower().removeprefix("www.")
    if not host:
        raise AppError(422, "bad_website", "That website couldn't be read")
    return await _upsert(
        session,
        workspace_id=workspace_id,
        brand_id=brand_id,
        user_id=user_id,
        key=host,
        fields={
            "username": None,
            "name": (found_site.name_hint or host)[:200],
            "website": found_site.website,
            "market": market,
            "label": "direct_rival",
            "score": 0,
            "reasons": ["You named them", "Website only: no Instagram account we could read"],
        },
    )
```

**What it's for:** Adds one competitor by hand, from an Instagram username (or link) or a website. It checks the account right away with Instagram, scores how close it is to our brand, and follows it. If only a website can be read, it follows the website alone.

**Input**

| Name | Type | What it is |
|---|---|---|
| `session` | `AsyncSession` | the database connection |
| `workspace_id` | `uuid.UUID` | the caller's workspace |
| `brand_id` | `uuid.UUID` | the brand the competitor is for |
| `user_id` | `uuid.UUID` | the user adding it (saved as `added_by`) |
| `data` | `CompetitorIn` | `username` (e.g. "@puma" or an instagram.com link) or `website`; at least one is required |

**Output:** `Competitor` — the saved competitor row (new or updated), with `source="owner"` and status "tracked" (followed), or "suggested" if 5 are already followed. Errors (all `AppError`): `404 "not_found"` (brand), `422 "bad_username"`, `422 "bad_source"` (website can't be read, from `read_website`), `409 "instagram_not_connected"`, `422 "own_account"`, `502 "instagram_error"` (Meta refused the call), `422 "cant_read"` (account doesn't exist or is personal), `422 "bad_website"`. Side effects: commits the competitor row and saves a copy of its profile picture (`keep_pictures_quietly`).

**Step by step**
1. (lines 311-316) Loads the brand (404 if missing), the market to use, and the connected Instagram account with its decrypted token (`_connected`, or `None`).
2. (lines 318-321) If a username was given, cleans it (`clean_username` turns "@Puma" or "instagram.com/puma/" into "puma"). If it can't be a username, 422 "bad_username".
3. (lines 322-326) If only a website was given, reads it with `autofill.read_website` and takes the first Instagram account the site links to (not our own).
4. (lines 328-334) If there is a username but Instagram is not connected, 409 "Connect Instagram in Settings first...". Note: this also happens when the website links to an Instagram account; it does not fall back to "website only" in that case.
5. (lines 335-337) If the username is our own account, 422 "That's your own account".
6. (line 338) `_discover` reads the account with Meta Business Discovery (profile + recent posts), or gets `None` if it can't be read.
7. (lines 339-344) If found: reads our own follower count, builds our brand text (`profile_text`: name, description, industry, audience, words, product names) and compares it with their bio and captions using embeddings (`scoring.similarities`, 0 to 1).
8. (lines 345-349) `account_fields` works out the columns: followers, engagement rate, last post date, label (`leader` if much bigger than us, else `direct_rival`), score (0-100) and reasons. If the account has no website but we read one, uses ours.
9. (lines 350-357) Saves with `_upsert` (update if the same username is already stored, else insert) and returns it.
10. (lines 358-364) If the account can't be read and no website was given, 422 "cant_read ... Add their website instead."
11. (lines 366-370) Website-only case: takes the host (e.g. `puma.com`); if there is none, 422 "bad_website".
12. (lines 371-386) Saves the website as a competitor with no username, label "direct_rival", score 0 and two reasons ("You named them", "Website only...").

**Used by:** `add_competitor` route in `modules/competitors/router.py` (POST `.../competitors`).

---

## J. The worker (background jobs)

### `startup`  ·  [backend/app/workers/worker.py:201](backend/app/workers/worker.py:201)  (lines 201–244)

```python
async def startup(ctx: dict[str, Any]) -> None:
    """Pick up runs that were mid-flight when the worker last stopped.

    Their LangGraph checkpoint lets them continue from the last finished node. The
    ARQ job id matches the original one, so a run ARQ is already retrying isn't
    enqueued twice.
    """
    configure_logging(get_settings().log_level)
    async with get_sessionmaker()() as session:
        stuck = (
            await session.scalars(
                select(WorkflowRun).where(WorkflowRun.status.in_(["queued", "running"]))
            )
        ).all()
    from app.modules.reels import ai_jobs
    from app.modules.reels.jobs import adding, recover

    preparing = await recover()  # renders cut off by the restart are marked failed
    await ai_jobs.recover()  # AI reel scripts and builds too
    redis = ctx.get("redis")
    if redis is None:
        return
    for project_id in preparing:
        await redis.enqueue_job(
            "reel_prepare_job", str(project_id), _job_id=f"reel-prepare:{project_id}:restart"
        )
    for project_id in await adding():
        await redis.enqueue_job(
            "reel_add_clips_job", str(project_id), _job_id=f"reel-add:{project_id}:restart"
        )
    for run in stuck:
        if run.approval_status in ("approved", "changes_requested"):
            # A reviewer already decided: replay that decision.
            action = "approve" if run.approval_status == "approved" else "request-changes"
            decision = {
                "action": action,
                "comment": run.review_comment,
                "user_id": str(run.reviewed_by) if run.reviewed_by else None,
            }
            await redis.enqueue_job(
                "run_workflow_job", str(run.id), _job_id=f"run:{run.id}:resume", resume=decision
            )
        else:
            await redis.enqueue_job("run_workflow_job", str(run.id), _job_id=f"run:{run.id}")
```

**What it's for:** Runs once each time the background worker starts. It cleans up work that was cut off when the worker last stopped (for example a restart or crash) and puts the unfinished jobs back in the queue. AI runs continue from their last finished step, because LangGraph saved a "checkpoint" after each step.

**Input**

| Name | Type | What it is |
|---|---|---|
| `ctx` | `dict[str, Any]` | ARQ's worker context; `ctx["redis"]` is the connection to the Redis job queue |

**Output:** `None`. Side effects: reel projects whose render, AI edit or subtitles were cut off are marked "failed" in the database; AI reel scripts and builds that were cut off are marked "failed"; and jobs are queued again: `reel_prepare_job`, `reel_add_clips_job` and `run_workflow_job` (with or without a reviewer's decision).

**Step by step**
1. (line 208) Sets up logging at the level from the settings.
2. (lines 209-214) Loads every `WorkflowRun` (an AI run) whose status is still "queued" or "running": these were not finished.
3. (lines 215-216) Imports the reel helpers `ai_jobs`, `adding` and `recover` (inside the function, not at the top of the file).
4. (line 218) `recover()` in `modules/reels/jobs.py` marks reel renders, AI edits and subtitle jobs that were cut off as "failed", and returns the ids of projects still "preparing".
5. (line 219) `ai_jobs.recover()` in `modules/reels/ai_jobs.py` marks AI reel scripts ("writing") and builds ("building") as "failed".
6. (lines 220-222) Gets the Redis connection; if there is none (for example in a test), stops here.
7. (lines 223-226) Queues `reel_prepare_job` again for each project that was still preparing.
8. (lines 227-230) `adding()` finds open reels with clips that have no preview yet; queues `reel_add_clips_job` again for each.
9. (lines 231-242) For each unfinished AI run where a reviewer had already approved or asked for changes, queues `run_workflow_job` with that decision (`action`, `comment`, `user_id`) as `resume`, so the run continues past the approval step.
10. (lines 243-244) Every other unfinished run is queued again with the same job id it had first (`run:<id>`). ARQ skips a job id it already knows, so a run that ARQ is already retrying is not queued twice.

**Used by:** ARQ itself: `WorkerSettings.on_startup = startup` in `workers/worker.py` (line 270).

---

Next: the line-by-line chapters in this folder, starting with `03-brand-profile.md`.
