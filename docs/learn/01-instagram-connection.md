# Chapter 1: Connecting Instagram, line by line

**Goal of this feature:** an *owner* links the workspace's Instagram Business/Creator
account once. After that, CreatorFlow can:
- read the account (onboarding, auto-fill),
- read *other* accounts (competitors, through "Business Discovery"),
- post to it by itself at the scheduled time.

**Files in this chapter (read them side by side with this guide):**

| # | File | Lines | Job |
|---|---|---|---|
| 1 | [backend/app/modules/integrations/models.py](../../backend/app/modules/integrations/models.py) | 39 | The `social_accounts` table |
| 2 | [backend/app/modules/integrations/crypto.py](../../backend/app/modules/integrations/crypto.py) | 31 | Encrypts the Instagram token |
| 3 | [frontend/src/features/settings/ConnectedAccountsCard.tsx](../../frontend/src/features/settings/ConnectedAccountsCard.tsx) | 165 | The card + buttons on the Settings page |
| 4 | [frontend/src/lib/queries.ts](../../frontend/src/lib/queries.ts) (lines 754–797) | – | Hooks that call the API |
| 5 | [backend/app/modules/integrations/router.py](../../backend/app/modules/integrations/router.py) | 162 | The HTTP endpoints |
| 6 | [backend/app/modules/integrations/service.py](../../backend/app/modules/integrations/service.py) | 289 | Logic: state token, save, health check |
| 7 | [backend/app/modules/integrations/instagram.py](../../backend/app/modules/integrations/instagram.py) | 555 | Every call to Meta's Graph API |
| 8 | [backend/app/workers/worker.py](../../backend/app/workers/worker.py) (lines 171–180) | – | Nightly health check job |

---

## Part A: Concepts you need first

**OAuth login ("Log in with Facebook").** CreatorFlow never sees the user's Instagram
password. It works like this:
1. We send the browser to `facebook.com/dialog/oauth?...` with our app id.
2. The user logs in *on Meta's site* and ticks the Instagram account to share.
3. Meta sends the browser back to our **callback URL** with a one-time `code`.
4. Our server swaps that `code` (plus our secret app key) for an **access token**.
5. We use the token (`Authorization: Bearer <token>`) on later Graph API calls.

**`state` parameter.** We give Meta a string, and Meta hands it back to us unchanged on
the callback. We use it to remember *who* started the login: which workspace and which
user. Anyone could call the callback URL, so we **sign** the state (HMAC). That way
nobody can forge it.

**Why a public address (ngrok)?** Meta must be able to send the browser to the callback,
and Meta must be able to *download* images and videos when posting. `localhost` doesn't
work for that. So `PUBLIC_BASE_URL` is a public `https://…ngrok…` address that tunnels
to your PC.

**Encryption at rest.** The token is a key to the user's Instagram account, so the
database only stores it encrypted (`token_enc`).

**Python `async`/`await`.** Functions marked `async def` can pause while they wait for
the network or the database (`await`). Meanwhile the server serves other requests.

**FastAPI `Depends`.** This means: "before this endpoint runs, run that function and give
me its result." The project uses it for login and role checks.

---

## Part B: The database table — `models.py`

```python
11 class SocialAccount(UUIDPk, Timestamps, WorkspaceScoped, Base):
```
- One Python class = one database table. It inherits ready-made columns from "mixins":
  - `UUIDPk` → `id` (a UUID primary key),
  - `Timestamps` → `created_at`, `updated_at`,
  - `WorkspaceScoped` → `workspace_id` (every row belongs to one workspace, which is how
    one customer's data stays separate from another's),
  - `Base` → SQLAlchemy's base class (from `core/db.py`).
- Lines 12–16 (docstring): the token is encrypted and **never** leaves the server. It is
  never in API answers, logs or AI prompts.

```python
18 __tablename__ = "social_accounts"
19 __table_args__ = (UniqueConstraint("workspace_id", "platform"),)
```
- 18: the real table name in Postgres.
- 19: **at most one account per platform per workspace.** A workspace can't have two
  Instagram rows. That is why reconnecting *updates* the row instead of adding a new one.

| Line | Column | Meaning |
|---|---|---|
| 21 | `platform` | Always `"instagram"` for now |
| 22 | `external_id` | Instagram's own id for the account (used in Graph URLs like `/{ig_id}/media`) |
| 23 | `username` | e.g. `crafty_k` |
| 24 | `name` | Display name; `nullable=True` means it may be empty (Python `None`) |
| 25 | `picture_url` | Profile picture (shown on the card) |
| 27 | `media_count` | How many posts the account had when it was connected. Onboarding asks fewer questions when there are more than 5 posts to read |
| 28 | `token_enc` | The **encrypted** access token |
| 29–31 | `token_expires_at` | When the token stops working (~60 days); `timezone=True` stores it in UTC |
| 34 | `problem` | `None` = working. A text = broken, and the text says why → the UI shows "Reconnect" |
| 36 | `checked_at` | Last time we asked Meta "is this token still valid?" |
| 37–39 | `connected_by` | The user who connected it. `ondelete="SET NULL"`: if that user is deleted, the field becomes empty instead of deleting the account |

`Mapped[str | None]` is a type hint: "this column holds a string or None".

The migrations that created this table are `alembic/versions/0011_social_accounts.py` and
`0023_social_account_health.py` (which added `problem` and `checked_at`).

---

## Part C: Encrypting the token — `crypto.py`

```python
1-2  """... The key is derived from JWT_SECRET (HKDF) ... rotating JWT_SECRET means reconnecting"""
```
There is no separate encryption key. It is *derived* from `JWT_SECRET` (the same secret
that signs login tokens). **Consequence:** if `.env` has a different `JWT_SECRET` (for
example in another copy of the project), old tokens can't be decrypted, and the user has
to reconnect.

```python
14 @lru_cache
15 def _fernet(secret: str) -> Fernet:
16     key = HKDF(
17         algorithm=hashes.SHA256(), length=32, salt=None, info=b"creatorflow-social-tokens"
18     ).derive(secret.encode())
19     return Fernet(base64.urlsafe_b64encode(key))
```
- 14 `@lru_cache`: remember the result for the same `secret`, so the key is built only once.
- 16–18 **HKDF** turns any secret string into a strong 32-byte key. The `info` label
  ("creatorflow-social-tokens") makes this key different from any other key that might
  be derived from the same secret.
- 19 **Fernet** (from the `cryptography` library) = AES encryption plus a tamper check.
  It wants its key in URL-safe base64, hence `urlsafe_b64encode`.

```python
22 def encrypt(token: str) -> str:
23     return _fernet(get_settings().jwt_secret).encrypt(token.encode()).decode()
```
- `get_settings()` reads `.env` (see `core/config.py`, line 23: `jwt_secret`).
- `.encode()` turns text into bytes, `.encrypt(...)` encrypts them, and `.decode()` turns
  the result back into text so it fits a `Text` column.

```python
26 def decrypt(token_enc: str) -> str | None:
28     try:
29         return _fernet(...).decrypt(token_enc.encode()).decode()
30     except InvalidToken:
31         return None
```
- If the key is wrong or the data was changed, Fernet raises `InvalidToken`. We return
  `None` instead of crashing. Callers treat `None` as "can't read → needs reconnecting"
  (see `UNREADABLE` in service.py).

---

## Part D: The button — `ConnectedAccountsCard.tsx`

### Imports (lines 1–18)
- 1 `lucide-react`: icons (warning triangle, camera, link).
- 2 React hooks: `useEffect` (run code after render), `useRef` (a value that survives
  re-renders without causing one), `useState` (a value that re-renders on change).
- 3 `useSearchParams`: read and change the `?query=` part of the URL.
- 4 `useActiveWorkspace`: the workspace you are in, including **your role** in it.
- 5–15 Shared UI pieces from `components/ui`.
- 16 `ApiError`: the error type `lib/api.ts` throws, with a readable `.message`.
- 17 `can(role, action)`: the frontend copy of the permission rules (`lib/permissions.ts`).
- 18 The three hooks from `queries.ts` (Part E).

### `useLoginResult()` (lines 20–36): show the result after Meta sends you back
When the login finishes, the backend redirects to `/settings?instagram=connected` (or
`cancelled`, or `error&reason=...`). This hook turns that into a toast message.
- 22 read the URL query.
- 23 `shown` is a ref used as a flag, so the toast appears **once** (React may run effects
  twice in development).
- 25 `params.get('instagram')` → `"connected"` / `"cancelled"` / `"error"` / `null`.
- 26 nothing to show, or already shown → stop.
- 28–30 pick the toast: success, neutral, or error with the `reason` text.
- 31–34 remove `instagram` and `reason` from the URL. `replace: true` means the browser's
  back button doesn't bring them back, so a refresh won't show the toast again.
- 35 `[params, setParams]`: run again only when these change.

### `ConnectInstagramButton` (lines 38–58)
A small button that other pages reuse (the Competitors page when Instagram isn't
connected).
- 40 `connect` = the mutation from `useConnectInstagram()`.
- 44 `loading={connect.isPending}` shows a spinner while the request runs.
- 47 `await connect.mutateAsync()` → calls the backend, which returns `{ url }`.
- 48 `window.location.assign(url)` **leaves our app** and opens Meta's login page.
- 49–51 on failure, show the server's message (e.g. "the tunnel isn't answering").

### `ConnectedAccountsCard` (lines 60–165): the Settings card
- 61 run `useLoginResult()` (toasts after coming back).
- 62–63 `owner = can(ws?.role, 'content.post')`. In `lib/permissions.ts`, `content.post`
  is `['owner']`, so only owners see the action buttons. (The backend checks this again;
  the frontend check only hides buttons.)
- 64 `useIntegrations()` → `GET /integrations`. Gives `data`, `isPending` (loading),
  `error` and `refetch`.
- 67 `confirm`: whether the "Disconnect?" dialog is open.
- 68–69 `ig = data?.instagram` and `account = ig?.account`. The `?.` means "if the left
  side is missing, give `undefined` instead of crashing".
- 71 `broken = !!account?.needs_reconnect`. `!!` turns any value into a true/false.
- 73–80 `start()`: the same logic as the small button.
- 85–86 loading skeleton / error box with a Retry button.
- 89–95 profile picture, or a camera icon when there is none.
- 99 `@username` or "Not connected".
- **102–120: which button to show**, a chain of `? :` (if / else if):

  | Situation | Shown |
  |---|---|
  | broken and owner | **Reconnect** button |
  | broken, not owner | amber tag "Needs reconnecting" |
  | connected, owner | **Disconnect** (opens the confirm dialog) |
  | connected, not owner | green tag "Connected" |
  | not connected, server has Meta keys (`ig.available`), owner | **Connect Instagram** |
  | otherwise | nothing |
- 123–136 the amber warning with Meta's reason (`account.problem`) when it's broken.
- 137–147 a help note that changes with the state (auto-posting vs reminders on the
  phone). `ig.available` is false when the server has no Meta keys, so posts go through
  "post from your phone" reminders instead.
- 148–162 `ConfirmDialog`: on confirm → `disconnect.mutateAsync()` → toast.

---

## Part E: The API hooks — `queries.ts` 754–797

```ts
754 export function useIntegrations() {
755   const ws = useWs()
756   return useQuery({
757     queryKey: keys.integrations(ws),         // ['ws', ws, 'integrations']
758     queryFn: () => api.get<Integrations>('/integrations'),
759     enabled: !!ws,                           // wait until a workspace is chosen
760   })
```
- **React Query** caches the answer under `queryKey`. Every component that asks for the
  same key shares one request. The workspace id is part of the key, so switching
  workspace fetches new data.

```ts
764 export function useInstagramAccount() {
766   return ig?.available ? (ig.account ?? null) : null
```
- Other pages use this to ask: "is there an account that posts by itself?" `null` means
  phone hand-off.

```ts
771 export function useConnectInstagram(returnTo: 'settings' | 'onboarding' = 'settings') {
772   return useMutation({
773     mutationFn: () =>
774       api.post<{ url: string }>('/integrations/instagram/connect', {
775         back_to: window.location.origin,   // e.g. http://localhost:5173 or the ngrok address
776         return_to: returnTo,               // which page to land on after Meta
```
- `useMutation` is for actions that *change* something (POST/PUT/DELETE). It runs only
  when called.
- Onboarding calls `useConnectInstagram('onboarding')` (StartSteps.tsx line 71), so after
  Meta the user lands back in the onboarding wizard.

```ts
781 export function useDisconnectInstagram() {
785     mutationFn: () => api.delete<void>('/integrations/instagram'),
786     onSuccess: () => void qc.invalidateQueries({ queryKey: keys.integrations(ws) }),
```
- After disconnecting, **invalidate** the cached status, so React Query refetches it and
  the card updates by itself.

`usePostToInstagram` (790–797) is the "Post now" button. It is covered in chapter 10
(publishing).

---

## Part F: The endpoints — `router.py`

### Lines 1–27: imports and the owner rule
- 12 `Ctx`, `SessionDep`, `WorkspaceCtx`, `require_role` from `api/deps.py`:
  - `SessionDep` = a database session for this request,
  - `Ctx` = `WorkspaceCtx` (user + workspace + role), built from the login token and the
    `X-Workspace-ID` header.
- 22 `router = APIRouter(prefix="/integrations", ...)`. `main.py` mounts it under
  `/api/v1`, so the full path is `/api/v1/integrations/...`.
- 24–27 **`Owner`** = a ready-made dependency: "give me the context, but answer
  **403 Forbidden** unless the role is in `OWNER_ONLY`". `OWNER_ONLY` is
  `frozenset({Role.owner})` (workspaces/models.py line 26). `require_role` (deps.py
  82–92) is a *factory*: it returns a small `check()` function that FastAPI runs before
  the endpoint.

### Lines 30–60: the JSON shapes (Pydantic models)
- `AccountRead` (30–39): what the browser gets about the account. Note that **there is no
  token field**. `needs_reconnect` and `problem` drive the "Reconnect" UI.
- `InstagramStatus` (42–45): `available` (server is set up) + `account` (or `None`).
- `Integrations` (48–49): the wrapper. Other platforms could be added next to `instagram`.
- `ConnectIn` (52–56): the body of the connect request.
  - `back_to`: max 200 characters (Pydantic rejects longer input with a 422 error).
  - `return_to: Literal["settings", "onboarding"]`: **only** those two words are
    accepted. This stops someone from sending the user to any page they like.
- `ConnectOut` (59–60): `{ "url": "https://www.facebook.com/dialog/oauth?..." }`.

### `_read()` (63–73)
Turns a database row into `AccountRead`. Line 71: `needs_reconnect = a.problem is not None`.

### `GET /integrations` → `status()` (76–85)
```python
78 acc = await service.get_account(session, ctx.workspace_id, "instagram")
79 if acc and instagram.configured():
80     acc = await service.check_if_stale(session, acc)
```
- 78 load this workspace's Instagram row (or `None`).
- 79–80 if there is one, **maybe** ask Meta whether the token still works. This happens at
  most every 6 hours (Part H), so opening Settings stays fast.
- 81–85 build the answer.

### `POST /instagram/connect` → `connect()` (88–107)
```python
89 async def connect(ctx: Owner, data: ConnectIn | None = None) -> ConnectOut:
```
- `ctx: Owner` → only owners get this far. The body is optional (`None` allowed).
- 91–92 server has no Meta keys → error **409** `not_configured`.
- 95–101 **ping our own public address first.** If ngrok is down, Meta could never send
  the user back. So we fail now with a clear message (**503** `tunnel_down`) instead of
  after the user has gone through all of Meta's screens.
- 102 `allowed_origins()` = the app's own addresses (Part G).
- 103 `.rstrip("/")` removes a trailing slash.
- 104 **security:** use `back_to` only if it is one of our own addresses. Otherwise use
  the first allowed one. Without this check, an attacker could make the callback redirect
  people to their own site (an "open redirect").
- 105 which page (settings/onboarding).
- 106 build the signed `state`.
- 107 build Meta's login link and return it.

### `GET /instagram/callback` → `callback()` (110–144)
Meta's redirect lands here. `include_in_schema=False` hides it from the API docs and the
generated frontend types, because only Meta calls it.
- 111–116 the query parameters Meta sends: `state`, `code` (the one-time login code) and
  `error` (set if the user cancelled). Each has a max length, so huge input is rejected.
- **There is no login header here:** the browser is coming from facebook.com and doesn't
  carry our token. That is why the signed state is needed.
- 119 `read_state` checks the signature and the expiry.
- 120–123 invalid or expired → back to `/settings` with "The link expired".
- 124 unpack: workspace, user, origin, page.
- 125 e.g. `http://localhost:5173/settings`.
- 126–127 the user pressed Cancel on Meta → `?instagram=cancelled`.
- 128–134 **check the role again in the database.** The person might have lost owner
  rights in the hour since they started.
- 135–136 do the real work (Part G).
- 137–138 Meta refused something → show Meta's message.
- 139–143 any other bug → log it with the traceback (`log.exception`), **undo** the half-
  finished database changes (`rollback`), and still send the user back to the app
  instead of a raw error page.
- 144 success → `?instagram=connected`.

### `_back()` (147–149)
```python
148 q = {"instagram": result, **({"reason": reason[:200]} if reason else {})}
149 return RedirectResponse(f"{page_url}?{urlencode(q)}", status_code=303)
```
- `**{...}` merges `reason` into the dict only when there is one. `[:200]` keeps it short.
- `urlencode` escapes spaces and symbols for a URL.
- **303 "See Other"** tells the browser to load the page with GET.

### `DELETE /instagram` → `disconnect()` (152–155)
Owner only. Deletes the row, then returns **204 No Content**.

### `POST /instagram/posts/{content_id}` → `post_now()` (158–162)
"Post now" for one post. It calls `publishing.service.publish_now`, then returns the
updated post (`_detail` is borrowed from the content router). Covered in chapter 10.

---

## Part G: The logic — `service.py`

### Constants (24–33)
- `STATE_TTL_S = 60*60`: a login link works for 1 hour. Meta's business setup screens
  can be slow.
- `RECHECK_AFTER = 6 hours`: how often a status read asks Meta again.
- `WARN_DAYS = (7, 1)`: warn owners 7 days and 1 day before the token expires.
- `UNREADABLE`: the message used when `crypto.decrypt` returns `None`.

### Signing the state (37–75)
```python
37 def _sig(payload: bytes) -> str:
38     key = get_settings().jwt_secret.encode()
39     return hmac.new(key, b"ig-state|" + payload, hashlib.sha256).hexdigest()[:32]
```
- **HMAC-SHA256** = a fingerprint of `payload` that only someone with the secret key can
  make. The prefix `ig-state|` means this signature can't be reused for some other
  signed thing. `[:32]` keeps 32 hex characters (128 bits), which is still very secure.

```python
46 def make_state(workspace_id, user_id, back_to, page="settings") -> str:
49     payload = json.dumps({
51         "w": str(workspace_id), "u": str(user_id), "b": back_to,
54         "p": page if page in RETURN_PAGES else "settings",
55         "e": int(time.time()) + STATE_TTL_S,          # expiry, unix seconds
57     }, separators=(",", ":")).encode()               # compact JSON, no spaces
59     return base64.urlsafe_b64encode(payload).decode().rstrip("=") + "." + _sig(payload)
```
- Short keys (`w`, `u`, …) keep the URL short.
- The result looks like `eyJ3Ijoi...` `.` `a3f9…`, i.e. *data.signature*, the same idea
  as a JWT. `rstrip("=")` removes the base64 padding.

```python
62 def read_state(state: str) -> tuple[...] | None:
65     body, sig = state.rsplit(".", 1)                       # split at the LAST dot
66     payload = base64.urlsafe_b64decode(body + "=" * (-len(body) % 4))   # put padding back
67     if not hmac.compare_digest(_sig(payload), sig):        # signature must match
68         return None
70     if d["e"] < time.time():                               # expired?
71         return None
72     page = d.get("p") if d.get("p") in RETURN_PAGES else "settings"
73     return uuid.UUID(d["w"]), uuid.UUID(d["u"]), str(d["b"]), page
74 except (ValueError, KeyError, TypeError):                  # any garbage → None
75     return None
```
- `-len(body) % 4` is the number of `=` characters needed to make the length a multiple
  of 4 again.
- `hmac.compare_digest` compares in **constant time**, so an attacker can't guess the
  signature letter by letter from how long the comparison takes.

### `allowed_origins()` (78–84)
The list of addresses we may send people back to: `APP_BASE_URL` (e.g. localhost:5173),
plus the public ngrok address if there is one.

### Reading accounts (88–106)
- `get_account`: `SELECT * FROM social_accounts WHERE workspace_id=? AND platform=?`.
  `session.scalar` returns the first row or `None`.
- `list_accounts`: all accounts of the workspace, sorted by platform.

### `connect_instagram()` (109–139): the heart of connecting
```python
112 token, expires_in = await instagram.exchange_code(code)   # code → long-lived token
113 acc = await instagram.first_account(token)                # which IG account was shared
114 row = await get_account(session, workspace_id) or SocialAccount(
115     workspace_id=workspace_id, platform="instagram")      # update the old row, or make one
117-121  copy id, username (or the id if there's no username), name, picture, media_count
122 row.token_enc = crypto.encrypt(token)                     # store encrypted only
123 row.token_expires_at = now + expires_in seconds  (or None = never expires)
124 row.connected_by = user_id
125 row.problem = None                                        # a reconnect clears "broken"
126 row.checked_at = now
127 session.add(row)
128-136 audit(...)   # a line in the audit log: who connected which account
137 await session.commit()                                    # write everything in one go
138 await session.refresh(row)                                # reload (gets id, timestamps)
```
`A or B` in Python: if `A` is `None`, use `B`. That is how "update, or create new" fits
on one line.

### `disconnect()` (142–159)
`DELETE FROM social_accounts WHERE ...`, plus an audit line, then commit.

### Health check (162–262): "does the saved login still work?"
- **`flag()`** (163–166) = `mark()` + `commit()`.
- **`mark()`** (169–183):
  - 171 `first = acc.problem is None`: was it fine until now?
  - 172 store the reason (max 500 characters). 173 note the time.
  - 174–183 **only the first time**: log a warning and send all owners an in-app
    notification ("Instagram @x needs reconnecting", link to /settings). Later failures
    don't repeat the notification.
- **`check()`** (186–218):
  - 189 decrypt. 190–192 can't decrypt → flag as `UNREADABLE`.
  - 193 ask Meta (`instagram.check_token`).
  - 194–195 `valid is None` means Meta couldn't be reached. **Change nothing.** A short
    Meta outage must never mark a working account as broken.
  - 196–198 Meta says invalid → flag it with Meta's reason.
  - 199–201 valid → clear the problem and note the time.
  - 202–216 save the new expiry date. If it is exactly 7 days or 1 day away, warn the
    owners.
  - 217 commit.
- **`check_if_stale()`** (221–230), used by `GET /integrations`:
  - already broken → return it as is. It stays broken until the user reconnects.
  - token unreadable → flag at once. No need to ask Meta.
  - checked less than 6 hours ago → skip.
  - otherwise → `check()`.
- **`check_all()`** (233–245), used by the nightly worker job: checks every account.
  `try/except` per account means one account's trouble never stops the others. 
  `broken += acc.problem is not None` works because in Python `True` counts as 1.
- **`flag_if_refused()`** (248–254): after any Graph call fails, if Meta's error code is
  **190** (the login expired or was revoked), mark the account.
- **`usable_token()`** (257–262): decrypt, or flag and return `None`. Onboarding and
  competitors use this before calling Meta.

### Posting helpers (266–289): introduced here, covered in chapter 10
- `auto_publisher()`: is there an account that posts this item by itself? (Instagram
  posts only, server set up, account connected.)
- `publish_with()`: decrypt → `instagram.publish(...)`. If Meta refused the login (190),
  mark the account inside the caller's transaction (`mark`, not `flag`, so there is no
  separate commit).

---

## Part H: Talking to Meta — `instagram.py`

### Top of file (1–38)
- 24 httpx logs every URL at INFO level, and those URLs contain codes and ids. Raising
  its level to WARNING keeps secrets out of the logs.
- 26 `CALLBACK_PATH`: must match the "Valid OAuth Redirect URI" set in the Meta app.
- 27–30 limits: at most 10 carousel pictures, 2200 caption characters, and polling every
  2 s up to 30 times.
- 32–38 `_transport` / `set_transport`: a **test seam**. Tests plug in a fake transport,
  so no real Meta calls happen (see `backend/tests/test_instagram.py`).

### `GraphError` (41–46)
Our own error type. `str(error)` is a message safe to show users, and `.code` is Meta's
error number. **190** means "token expired or removed".

### Set-up checks (49–73)
- `configured()`: true only if app id, app secret, login config id **and** a public https
  address are all set in `.env` (`META_APP_ID`, `META_APP_SECRET`,
  `META_LOGIN_CONFIG_ID`, `PUBLIC_BASE_URL`).
- `public_base()`: the public address, only if it really starts with `https://`.
- `redirect_uri()`: public address + callback path.
- `login_url(state)`: builds
  `https://www.facebook.com/dialog/oauth?client_id=…&config_id=…&redirect_uri=…&response_type=code&state=…`.
  `config_id` is a "Facebook Login for Business" configuration made in Meta's dashboard.
  It lists which permissions to ask for.

### `_client(token)` (76–83)
A configured HTTP client: base URL `https://graph.facebook.com/v27.0` (from settings),
the Bearer token if there is one, and a 30-second timeout.

### `_error(res)` (86–98)
Reads Meta's error JSON `{"error": {"message", "code", "error_user_msg", ...}}`.
- Prefers `error_user_msg`, which Meta writes for end users.
- Logs only the status and codes, never the URL or token.
- Code 190 → our own clear message ("Reconnect Instagram in Settings").

### Retrying (101–150)
- `TRANSIENT_CODES` are Meta's "try later" codes (temporary error, throttled, rate
  limited). `RETRY_WAITS_S = (1, 3, 8)`: wait 1 s, then 3 s, then 8 s, so up to 4 tries.
- `_transient(res)`: 5xx, 429, `is_transient: true`, or a code in the set.
- **`_call()`** is used for every Graph request:
  - 127 loop over the attempts. 128 `last` = is this the final try?
  - 130–133 GET sends `params` in the URL; POST sends them as a form body.
  - 134–139 **network failure.** `sent` = did the request possibly reach Meta? A
    *ConnectError* means it surely didn't. **A POST that may have reached Meta is never
    retried.** Otherwise one Instagram post could be published twice. GETs are safe to
    retry.
  - 140–144 HTTP error: retry only GETs with temporary errors; otherwise raise
    `_error(res)`.
  - 145–149 parse the JSON and return it.

### Health (153–193)
- `TokenCheck`: `valid` is True, False, or **None** ("couldn't ask").
  `@dataclass(frozen=True)` = a simple read-only record.
- `check_token()`: calls `GET /debug_token?input_token=<user token>`, authenticated with
  the **app's own** key `app_id|app_secret` (168). Code 190 → invalid; any other failure
  → `valid=None`; `is_valid` false → invalid with Meta's reason; else valid + expiry.
- `public_address_works()`: `GET {public}/api/v1/health` with 8 s timeout. The header
  `ngrok-skip-browser-warning` skips ngrok's "are you sure?" page. Must answer 200.

### Login (196–273)
- `Account` (197–203): a small record of the connected account.
- **`exchange_code(code)`** (206–223): `GET /oauth/access_token` with client id, secret,
  the same redirect URI, and the code → `access_token` (short-lived, about 1 hour). It
  then hands it to `long_lived()`.
- **`long_lived()`** (226–248): `grant_type=fb_exchange_token` swaps it for a token that
  lasts about 60 days. If that fails, keep the short one. A working connection now beats
  a perfect one.
- **`first_account(token)`** (251–273):
  - 254 `GET /me/assigned_instagram_accounts` → the Instagram accounts the user ticked.
  - 256–259 none ticked → a clear error telling them to tick one.
  - 260 take the first.
  - 262–266 fetch username, name, picture, media_count. If this fails, continue with
    what we have (`prof = {}`).

### Reading accounts (276–318): used in later chapters
- `media_count()`: how many posts.
- `profile_for_brand()`: bio, website, picture and the **last 15 posts** (caption, type,
  image URL). Onboarding and auto-fill read these (chapters 2 and 3). For a video, the
  cover (`thumbnail_url`) is used, because `media_url` would be the MP4.

### Other accounts (321–427): used in chapter 9 (competitors)
- `clean_username()`: turns `"@Puma"`, `"instagram.com/puma/"` or `"puma"` into `"puma"`,
  using regular expressions. Returns `None` if the result can't be a valid username.
- `business_discovery()`: reads *another* business account's public profile and recent
  posts through our own token: `GET /{our_ig_id}?fields=business_discovery.username(puma){...}`.
  Returns `None` for unknown or personal accounts. A missing permission → a clear message
  about which Meta permissions to add.
- `post_format()`: Meta's two type fields → `reel` / `carousel` / `video` / `photo`.

### Posting (430–555): used in chapter 10
- `caption_for()`: hook + body + CTA + hashtags, joined with blank lines, max 2200
  characters.
- `image_urls()`: **signed** public links, so Meta can download our images without logging
  in (`core/signing.py`).
- Instagram posting is 2 steps: **create a container** (`POST /{ig_id}/media`), wait until
  `status_code` is `FINISHED` (`_wait_ready`), then **publish** it
  (`POST /{ig_id}/media_publish`).
- Carousel: one child container per image (`is_carousel_item`), then a parent with
  `media_type=CAROUSEL`.
- Reel: `media_type=REELS` + `video_url`, polled every 5 s for up to 6 minutes.
  `thumb_offset` picks the cover frame (in milliseconds).
- `GraphError` is turned into `PublishError`, which the publishing module understands.

---

## Part I: The nightly check — `worker.py` 171–180

```python
171 async def instagram_check_job(_ctx) -> dict[str, int]:
174     from app.modules.integrations import instagram          # imported inside: loads only when it runs
177     if not instagram.configured():
178         return {"needs_reconnect": 0}
179     async with get_sessionmaker()() as s:                   # a DB session for the worker
180         return {"needs_reconnect": await check_all(s)}
```
It is registered at line 258 as `cron(instagram_check_job, hour=5, minute=0, second=0,
run_at_startup=True)`: every day at 05:00 **and** whenever the worker starts.

---

## Part J: The whole story in one picture

```
[Owner clicks Connect]                    ConnectedAccountsCard.start()
        │ POST /api/v1/integrations/instagram/connect {back_to, return_to}
        ▼
router.connect ─ Owner check ─ configured? ─ tunnel answers? ─ make_state ─ login_url
        │ ← {url}
        ▼
browser → facebook.com (login, tick account) → Meta redirects:
GET /api/v1/integrations/instagram/callback?code=XYZ&state=SIGNED
        ▼
router.callback ─ read_state ✔ ─ still owner ✔ ─ service.connect_instagram
        │                         exchange_code → long_lived → first_account
        │                         crypto.encrypt → SocialAccount saved → audit
        ▼ 303 redirect
/settings?instagram=connected → useLoginResult → toast "Instagram connected"
        ▼
GET /integrations (status, re-checked every 6h) + nightly instagram_check_job
```

---

## Check yourself (answers are in the parts above)

1. Why does the callback endpoint not use the normal login (`Ctx`)? What replaces it?
2. What happens to every connected account if someone changes `JWT_SECRET` in `.env`?
3. Why is a failed POST to Meta not retried, but a failed GET is?
4. Where does `needs_reconnect` come from, and what two things can set it?
5. Why does `connect()` ping `/api/v1/health` on the public address before giving the
   login link?
6. Why can't `back_to` be any URL the browser sends?

**Try it:** open `backend/tests/test_instagram.py` and read
`test_bad_state_cancel_and_no_account` (line 187). It sends a forged state, a cancelled
login and a login with no account ticked, and checks where each one redirects. Tests
show each function's expected input and output.

**Next chapter:** `02-onboarding.md`, where the onboarding agent reads this Instagram
account with `profile_for_brand()`.
