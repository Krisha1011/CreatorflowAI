# One example, end to end: "Make an Instagram post"

This follows **one click** through every file and function. Each step shows what goes
**in**, what the function **does**, what comes **out**, and **where it goes next**.

> **Example:** brand **Crafty K** (a handmade-crafts shop). An editor opens **Create → Studio**,
> types a brief and clicks **Generate**.
>
> IDs are shortened (`brand-111`, `run-999`…) and the AI text is made up, so the example is
> easy to read. The **shapes** of the data and the **order of the calls** are real.

```
 STEP  WHERE                                   WHAT
 ───── ─────────────────────────────────────── ───────────────────────────────────────────
  1    frontend  BriefForm.tsx                 user fills the form
  2    frontend  StudioPage.tsx  start()       adds brand_id, calls the hook
  3    frontend  queries.ts  useGenerate()     POST /content/generate
  4    frontend  api.ts  apiFetch()            adds token + workspace headers, sends fetch
  5    backend   main.py → content/router.py   endpoint generate()
  6    backend   api/deps.py                   who is calling? which workspace? allowed?
  7    backend   content/service.py            request_generation()
  8    backend   workflows/service.py          create_run(): save run row, enqueue job
  9    backend   (returns 202 to browser)      {"job_id": run-999, "run_id": run-999}
 10    frontend  useJobEvents.ts               opens GET /workflows/runs/run-999/events (SSE)
 11    worker    worker.py run_workflow_job    job picked up from Redis
 12    worker    agents/runner.py              run_workflow(): build state, start the graph
 13    worker    agents/graph.py recorded()    wraps every node: step row + events
 14    worker    nodes.supervisor              plan the post (slots)
 15    worker    nodes.brand_intelligence      brand rules + search brand documents (RAG)
 16    worker    nodes.content_creation        build prompt → Gemini → draft
 17    worker    nodes.validation              check the draft against brand rules
 18    worker    nodes.save_drafts             save the post in the database
 19    worker    nodes.creative_asset          make the image
 20    worker    runner.py (end)               mark run completed, send the "done" event
 21    frontend  StudioPage.tsx                load the saved post and show the preview
```

---

## STEP 1 — The form: `frontend/src/features/studio/BriefForm.tsx`

The user types into the brief form. The form is validated with **zod** (`briefSchema`),
which checks that the brief is long enough and the format, platform, tone and goal are set.

**Out:** on Submit, `onSubmit(values)` is called with:
```json
{
  "brief": "Launch our new hand-painted Diwali mug as a gift idea",
  "format": "social_caption",
  "platform": "instagram",
  "tone": "Friendly and engaging",
  "goal": "Engagement",
  "product_id": "prod-555"
}
```
**Next →** `start(values)` in `StudioPage.tsx`.

---

## STEP 2 — `StudioPage.tsx` → `start(values)`

```ts
const generate = useGenerate()
const [job, setJob] = useState<JobRef | null>(null)
const stream = useJobEvents(job?.job_id ?? null)            // ← waits for a job id
const { data: generated } = useContent(stream.done?.content_id)

async function start(values) {
  const { product_id, ...rest } = values
  setJob(await generate.mutateAsync({ ...rest, brand_id: brand.id, ...(product_id ? { product_id } : {}) }))
}
```
**In:** the form values. **Does:** adds `brand_id` (from `useActiveBrand()`).
**Out:** the request body:
```json
{ "brief": "...Diwali mug...", "format": "social_caption", "platform": "instagram",
  "tone": "Friendly and engaging", "goal": "Engagement",
  "brand_id": "brand-111", "product_id": "prod-555" }
```
**Next →** `generate.mutateAsync(...)` = `useGenerate()` in `lib/queries.ts`.

---

## STEP 3 — `lib/queries.ts` → `useGenerate()`

```ts
export function useGenerate() {
  return useMutation({
    mutationFn: (req: GenerateRequest) => api.post<JobRef>('/content/generate', req),
  })
}
```
This is a React Query "mutation" (a write). It does nothing itself except call `api.post`.
**Next →** `api.post` → `apiFetch()` in `lib/api.ts`.

---

## STEP 4 — `lib/api.ts` → `apiFetch()` → `rawFetch()` → `buildHeaders()`

**In:** path `/content/generate`, the body above.
**Does:**
1. `buildHeaders` adds `Content-Type: application/json`,
   `Authorization: Bearer <access token>` and `X-Workspace-ID: ws-222`
   (both come from `app/auth.tsx` via `configureApiSession`).
2. `fetch("http://localhost:8000/api/v1/content/generate", { method: "POST", ... })`.
3. If the answer is **401** (token expired), it calls `session.refresh()` and tries once more.
4. If not OK, it throws `ApiError(status, body)`. If OK, it parses the JSON.

**Next →** the HTTP request reaches the backend.

---

## STEP 5 — Backend entry: `main.py` → `content/router.py` → `generate()`

`main.py` mounted `content_router` under `/api/v1`, so `POST /api/v1/content/generate`
lands here:

```python
@router.post("/generate", response_model=JobRef, status_code=202)
async def generate(data: GenerateIn, session: SessionDep, ctx: Editor) -> JobRef:
    run = await service.request_generation(session, ctx.workspace_id, ctx.user.id, data)
    return JobRef(job_id=run.id, run_id=run.id)
```
Before the function body runs, FastAPI fills in its three parameters:

| Parameter | Filled by | Value in our example |
|---|---|---|
| `data: GenerateIn` | Pydantic parses the JSON body (`content/schemas.py`). Brief shorter than 10 chars or an unknown format → **422** automatically. | `GenerateIn(brand_id=brand-111, brief="...", format="social_caption", platform="instagram", tone=..., goal=..., product_id=prod-555)` |
| `session` | `core/db.get_session()` opens a DB session for this request | an `AsyncSession` |
| `ctx: Editor` | `api/deps.py` (next step) | `WorkspaceCtx(user=Asha, workspace=ws-222, role="editor")` |

---

## STEP 6 — `api/deps.py` (security check)

1. `get_current_user`: reads `Authorization: Bearer ...` → `core/security.decode_access_token()`
   → user id → loads `User` from the DB. Bad or missing token → **401**.
2. `get_workspace_ctx`: reads `X-Workspace-ID: ws-222` → checks that this user is a **member**
   of ws-222 and gets their role. Not a member → **404** (never 403, so other workspaces stay invisible).
3. `require_role(...)` (that is what `Editor` means): role must be owner or editor.
   A reviewer → **403** "Your role can't do this".

**Out:** `ctx = WorkspaceCtx(user=<User Asha>, workspace=<Workspace ws-222>, role="editor")`.

---

## STEP 7 — `content/service.py` → `request_generation()`

```python
async def request_generation(session, workspace_id, user_id, req: GenerateIn) -> WorkflowRun:
    return await workflows.create_run(session, workspace_id, user_id, SinglePostRunIn(**req.model_dump()))
```
**Does:** turns the `GenerateIn` into a `SinglePostRunIn`, the same fields plus
`intent="single_post"`. A Studio post is just a **one-post agent run**.
**Next →** `workflows/service.py create_run()`.

---

## STEP 8 — `workflows/service.py` → `create_run()`

**In:** `workspace_id=ws-222`, `user_id=asha`, `data=SinglePostRunIn(...)`.
**Does, in order:**
1. Checks the format is allowed (`MVP_FORMATS`) → else 422.
2. `get_brand(session, ws-222, brand-111)`: the brand must be in **this** workspace → else 404.
3. Creates the run row:
   ```python
   WorkflowRun(
       workspace_id=ws-222, brand_id=brand-111, created_by=asha,
       intent="single_post",
       title="Caption: Launch our new hand-painted Diwali mug as a gift idea",   # _title()
       status="queued", approval_status="none",
       request={"brief": "...", "format": "social_caption", "platform": "instagram",
                "tone": "...", "goal": "...", "product_id": "prod-555"},
       result={}, trace_id="a1b2c3...",       # the request id from RequestIdMiddleware
   )
   ```
4. `audit(...)` writes "asha started workflow_run run-999".
5. `session.commit()` saves both rows in **Postgres** (`workflow_runs`, `audit_logs`).
6. `_enqueue(run, "run:run-999")` → `jobs.get_pool()` →
   `pool.enqueue_job("run_workflow_job", "run-999", _job_id="run:run-999")`.
   This pushes a message into **Redis**. If Redis is down → run marked failed + **503**.

**Out:** the `WorkflowRun` object (`id = run-999`).

---

## STEP 9 — Response goes back to the browser

`generate()` returns `JobRef(job_id=run-999, run_id=run-999)` → FastAPI sends
**HTTP 202 Accepted**:
```json
{ "job_id": "run-999", "run_id": "run-999" }
```
The whole API part took only milliseconds. **No AI has run yet.**

Back in `StudioPage.tsx`: `setJob({job_id: "run-999", ...})`.

---

## STEP 10 — Frontend starts listening: `lib/useJobEvents.ts`

Because `job.job_id` now has a value, `useJobEvents("run-999")` runs:
```ts
streamEvents(`/workflows/runs/${jobId}/events`, (e) => update(t => ({ ...t, events: [...t.events, e],
                                                                     done: e.status === 'done' ? e : t.done })))
```
→ `GET /api/v1/workflows/runs/run-999/events` → `workflows/router.py run_events()` →
`core/sse.py event_stream("run-999", fallback)`.

`event_stream` loops: `bus.read("run-999", after, block_ms=10000)`, which reads the
Redis Stream `job:run-999:events`. Each event is sent to the browser as
`data: {...}\n\n`. The loop stops after an `end` event.
If nothing arrives (for example the run finished long ago), `fallback()` answers from the
`workflow_runs` row instead.

Meanwhile `AgentTimeline.tsx` turns the events into one row per step on screen.

**Now the API is idle. The worker does everything that follows.**

---

## STEP 11 — `workers/worker.py` → `run_workflow_job()`

The ARQ worker sees the Redis message `run_workflow_job("run-999")`:
```python
async def run_workflow_job(_ctx, run_id: str, resume=None) -> str:
    return await run_workflow(uuid.UUID(run_id), resume=resume)
```
**In:** `"run-999"`, `resume=None` (a new run).
**Next →** `ai/agents/runner.py run_workflow()`.

---

## STEP 12 — `ai/agents/runner.py` → `run_workflow()`

**Does:**
1. Loads the `WorkflowRun` row. It is `queued`, so it continues.
2. Builds a `RunContext(run_id, workspace_id, llm_calls=0, tokens=0, cost_usd=0)`. It is
   stored in a context variable (`activate(ctx)`) so every node can call `current()` to get it.
3. `initial_state(run)` builds the **graph state** (a plain dict, saved to Postgres after every node):
   ```python
   {
     "run_id": "run-999", "trace_id": "a1b2c3...", "workspace_id": "ws-222",
     "user_id": "asha", "brand_id": "brand-111",
     "request": {"brief": "...Diwali mug...", "format": "social_caption", "platform": "instagram",
                 "tone": "...", "goal": "Engagement", "product_id": "prod-555"},
     "intent": "single_post",
     "drafts": [], "errors": [], "revision_count": 0, "feedback": None,
     "feedback_done": False, "approval_status": "none", "strategy": None
   }
   ```
4. Sets the run `status = "running"`, `started_at = now` → commit.
5. `graph_kind("single_post")` → `"content"` → `get_graph("content")` returns the compiled
   graph from `graph.build_graph()`, with the Postgres checkpointer.
6. `graph.aget_state({"thread_id": "run-999"})`: there is no checkpoint yet, so the input is the start state.
7. `await graph.ainvoke(start_state, cfg)` **runs the graph** (steps 13–19).

---

## STEP 13 — `ai/agents/graph.py` → `recorded(name, fn)` (around every node)

Every node is wrapped by `recorded()`. For each node it:
1. Inserts a `workflow_steps` row (`node="supervisor", status="running"`).
2. `ctx.emit(name, "started", "...")` → `core/events.py` → `RedisEventBus.publish()` →
   `XADD job:run-999:events`. **The browser timeline shows "started".**
3. Runs the real node with a timeout: `update, summary = await fn(state)`.
4. Saves the step as `completed` with the summary, latency and tokens, and updates the run's cost.
5. `ctx.emit(name, "completed", summary)` → **the browser shows the green tick + summary**.
6. Returns `update`. LangGraph **merges** it into the state and checkpoints the state.

So **each node only returns "what changed"** and never talks to the next node directly.

The content graph:
```
START → supervisor → brand_intelligence ─(single_post)→ content_creation → validation
                                       └(campaign)→ content_strategy ┘          │
                         validation ─(errors and fewer than 2 revisions)→ content_creation
                         validation ─(ok)→ save_drafts → creative_asset ─(single_post)→ END
                                                                      └(campaign)→ human_approval → calendar → END
```

---

## STEP 14 — `nodes.supervisor(state)`

**In:** `intent="single_post"`, `request={...}`.
**Does:** `plan_slots(request, "single_post")` → one slot (one post to write).
**Out (update):**
```python
{
  "slots": [{"key": "p1", "format": "social_caption", "platform": "instagram",
             "brief": "Launch our new hand-painted Diwali mug as a gift idea",
             "tone": "Friendly and engaging", "goal": "Engagement",
             "angle": "", "product_id": "prod-555"}],
  "constraints": {"channels": ["instagram"], "formats": ["social_caption"],
                  "tone": "Friendly and engaging", "goal": "Engagement", "posts": 1},
  "revision_count": 0
}
```
**Summary event:** `"Single post: Caption for Instagram"`.
**Next →** `brand_intelligence`.

---

## STEP 15 — `nodes.brand_intelligence(state)` (brand rules + RAG)

**In:** `workspace_id`, `brand_id`, the brief, `constraints`.
**Does:**
1. `tools.get_brand_profile("brand_intelligence", ws, brand)`:
   - `tools.check()` makes sure this node is **allowed** to call this tool (allowlist).
   - `brands/service.get_brand()` + `latest_guidelines()` → the `Brand` row + guidelines v3
     (voice, words to avoid, claims to avoid, hashtag policy…).
2. Builds a search query:
   `"Launch our new hand-painted Diwali mug as a gift idea\nCaption. Goal: Engagement"`.
3. `tools.retrieve_knowledge(..., query, k=6)` → `ai/rag/retrieval.py retrieve()`:
   - `get_embedder().embed([query], task="query")` → Gemini embedding → a 768-number vector.
   - SQL on `knowledge_chunks` with pgvector: `ORDER BY embedding <=> vector LIMIT 6`,
     filtered **inside the SQL** by `workspace_id` and `brand_id`, skipping documents flagged for injection.
   - Returns `Retrieved` objects (chunk text, file name, section, page, score).

**Out (update):**
```python
{"brand_context": {
   "guideline_version": 3,
   "passages": [
     {"chunk_id": "ch-1", "filename": "crafty-k-product-catalog.md", "section": "Mugs",
      "page": None, "score": 0.82, "text": "Hand-painted ceramic mug, 350 ml, food-safe glaze..."},
     {"chunk_id": "ch-2", "filename": "crafty-k-brand-guidelines.md", "section": "Voice",
      "score": 0.71, "text": "Warm, personal, never pushy. Say 'handmade', not 'cheap'..."}
     ...
   ]}}
```
**Summary event:** `"Brand context retrieved · 6 sources"`.
**Next →** `route_after_brand(state)`: the intent is not "campaign", so it goes to **`content_creation`**.

---

## STEP 16 — `nodes.content_creation(state)` → `_write_one()` → Gemini

**In:** `slots`, `brand_context`, `drafts=[]`.
**Does:**
1. `tools.get_brand_profile(...)` again → `brand`, `g` (guidelines).
2. `drafts` is empty, so this is a first draft for every slot. Emits progress `"Drafting 1 post"`.
3. `_write_one(state, slot, brand, g, prior=None)`:
   - `_request(state, slot)` → a `GenerateIn` for this slot.
   - `_passages(state)` → turns the dicts back into `Retrieved` objects.
   - `content/generation.build_system_prompt(brand, g, req)` fills the template with
     brand name, voice, audience, words/claims to avoid, hashtag policy, format rules and
     the Instagram character limit (2200).
   - User message = `context_block(passages)` (the documents, wrapped in
     `<retrieved_context>`, numbered [1]…[6]) + `build_brief(req)`:
     ```
     Brief: Launch our new hand-painted Diwali mug as a gift idea
     Tone: Friendly and engaging
     Goal: Engagement
     Write one Caption for Instagram.
     ```
     Documents go **only** in the user message, never in the system prompt (protection against prompt injection).
   - `generation.write_draft(node, purpose="content_create", system, user)`:
     - `agents/context.call_llm(...)`:
       - Budget check: at most 25 LLM calls and 200k tokens per run, otherwise `RunFailed`.
       - `get_llm().generate_json(system, user, schema=DRAFT_SCHEMA)` → `ai/llm/provider.py GeminiLLM`
         → HTTPS call to Gemini, which must reply with JSON in the draft shape.
       - Calculates the cost from tokens and saves an `llm_calls` row.
       - Adds tokens and cost to `RunContext`.
     - `DraftOutput.model_validate(res.data)`. If the JSON shape is wrong, it asks again **once** ("repair").
   - Returns a `Draft` dict.

**What Gemini returns (`res.data`):**
```json
{ "hook": "This Diwali, gift something made by hand 🪔",
  "body": "Our new hand-painted mug is glazed in festive marigold...",
  "cta": "Tap the link in bio to order before 25 Oct",
  "hashtags": ["#Diwali", "#HandmadeGifts", "#CraftyK", "#DiwaliGifts"],
  "visual_brief": "The mug on a wooden table with diyas and marigold petals, warm light",
  "alt_text": "Hand-painted orange mug surrounded by lit diyas",
  "slides": [], "sources_used": [1, 2], "assumptions": ["Order deadline is 25 Oct"] }
```

**Out (update):**
```python
{"drafts": [{
    "key": "p1", "format": "social_caption", "platform": "instagram",
    "request": {...GenerateIn as JSON...},
    "payload": {"hook": "...", "body": "...", "cta": "...", "hashtags": [...],
                "visual_brief": "...", "alt_text": "...", "slides": None},
    "assumptions": ["Order deadline is 25 Oct"],
    "sources_used": [1, 2],
    "sources": [{"chunk_id": "ch-1", "label": "crafty-k-product-catalog.md · Mugs"},
                {"chunk_id": "ch-2", "label": "crafty-k-brand-guidelines.md · Voice"}],
    "model": "gemini-3.8-flash",
    "validation": {"errors": [], "warnings": [], "voice_score": None},
    "revisions": 0}],
 "revision_count": 0}
```
**Summary event:** `"Wrote 1 draft"`.
**Next →** `validation`.

---

## STEP 17 — `nodes.validation(state)` (plain code, no AI)

**In:** `drafts`.
**Does:**
1. Loads the guidelines → `BrandRules(words_to_avoid, claims_to_avoid, hashtag_policy)`.
2. For each draft: `ai/guardrails/content_checks.validate_draft(payload, fmt, platform, rules)`
   checks banned words and claims (exact and fuzzy), risky claims ("guaranteed", "100%"),
   the Instagram length limit, the number of hashtags and missing fields.

**Two possible outcomes:**

*Case A, clean:* `validation = {"errors": [], "warnings": [...]}` →
`route_after_validation` sends it to **`save_drafts`**.

*Case B, a problem:* suppose the body said "the **cheapest** gift" and "cheap" is in
words to avoid:
```python
"validation": {"errors": [{"code": "banned_word", "message": "Avoid 'cheap'", ...}], ...}
```
`route_after_validation`: there are errors and `revision_count (0) < MAX_REVISIONS (2)`, so it goes
**back to `content_creation`**. This time `drafts` is not empty, so `content_creation` rewrites
**only the drafts with errors** using `generation.revision_prompt(...)`. That prompt contains the old
draft and the list of errors ("fix these"), and `revision_count` becomes 1. Then validation runs
again. After 2 revisions it goes to `save_drafts` anyway, and the errors stay on the post,
which **blocks "Send for review"** until a person fixes it.

**Summary event:** `"Validation: 0 errors · 1 warning"`.

---

## STEP 18 — `nodes.save_drafts(state)` → `tools.save_draft()`

**In:** the validated `drafts`.
**Does (for each draft):** `tools.save_draft("save_drafts", ..., status="draft")`:
1. **Idempotency:** if this run already saved slot `p1` (for example a worker restart
   repeated the node), it returns the existing id and saves nothing new.
2. Inserts **3 rows** in Postgres:
   - `content_assets`: the post itself (`title` = hook, `status="draft"`, `current=payload`,
     `validation`, `sources`, `brief={...request, "slot_key": "p1"}`, `run_id=run-999`).
   - `content_versions`: version 1 (payload, model, prompt version, guideline version 3).
   - `content_status_history`: `None → draft`, source "agent".
3. Returns the new id, `content-777`.

Then it writes `run.result = {"content_ids": ["content-777"]}` and an audit row ("generate").

**Out (update):** `{"drafts": [{...same draft..., "content_id": "content-777"}]}`
**Summary event:** `"Saved 1 draft"`. **The post now exists in the Content library.**
**Next →** `creative_asset`.

---

## STEP 19 — `nodes.creative_asset(state)` → `images/creative.illustrate()`

**In:** `drafts[0].content_id = "content-777"`.
**Does:** `tools.generate_post_images(...)` → `illustrate(content-777, run_id=run-999)`:
1. Loads the post, brand, brand assets (logo + products), guidelines and workspace.
2. Safety and limits: `blocked_reason()` checks the visual brief, and the **monthly image limit** is
   checked (`_month_count` against `image_limit`). If it is over the limit, it doesn't fail the run: it saves an
   `image_error` on the post and continues.
3. `_pick_product()` → product photo `prod-555` (the mug) → read from **SeaweedFS**
   (`core/storage.get_store().get(key)`).
4. `_scene_prompt(...)` builds the scene from the post's `visual_brief`, the brand colours and tone,
   with the real product photo as a **reference**.
5. `get_image_model().generate(prompt, aspect="4:5", reference=mug_photo)` →
   `ai/images/provider.py GeminiImageModel` (Nano Banana).
6. `ai/images/compose.py`: `fit()` crops to the exact Instagram size, then `overlay_logo()` adds the
   **real** logo (AI models garble logos).
7. Saves the JPEG files to storage and writes `content_assets.images = [{slot: 0, url/key...}]`.
8. Logs the image cost.

**Out:** `{}` (state unchanged; the image lives on the post row).
**Summary event:** `"Made 1 image for 1 post"`.
**Next →** `route_after_images`: the intent is not "campaign", so the graph goes to **END**.

*(For a campaign it would go to `human_approval`, where `interrupt()` **pauses** the graph.
The run waits as `awaiting_approval` until a reviewer clicks Approve, and then
`workflows/service.resume()` → `run_workflow_job(resume={...})` continues it.)*

---

## STEP 20 — Back in `runner.run_workflow()` (the end)

`graph.ainvoke` returns. `snapshot.next` is empty, so the graph is finished:
1. `_update(run-999, status="completed", finished_at=now, approval_status="none")`.
2. `drafts[0].content_id = "content-777"` → final event:
   ```python
   bus.publish("run-999", event("run-999", "end", "done", "Draft saved", content_id="content-777"))
   ```
3. Returns `"completed"` → `run_workflow_job` returns it → ARQ marks the job finished.

(If anything had raised, for example Gemini was down (`LLMError`), the budget ran out (`RunFailed`) or the
brand was deleted (`AppError`), the run would become `failed` with a readable message and the final event
would be `("end", "failed", message)`.)

---

## STEP 21 — Frontend shows the result

1. `core/sse.py` sees the `end` + `done` event, sends it, and **closes the stream**.
2. `useJobEvents` sets `done = {node:"end", status:"done", message:"Draft saved", content_id:"content-777"}`.
3. `StudioPage`: `useContent(stream.done?.content_id)` → `GET /api/v1/content/content-777` →
   `content/router.get_content()` → `content/service.get_content()` (workspace-scoped) +
   versions → JSON with the hook, body, hashtags, image URL (a **signed** `/media/...` link)…
4. `api.ts withMediaUrls()` turns the image paths into full backend URLs.
5. `PostPreview.tsx` shows the finished Instagram post with its image. The user can open it in
   `ContentDrawer.tsx` to edit, submit for review, or schedule it.

---

## What the browser saw (the SSE events, in order)

```
supervisor          started    → completed  "Single post: Caption for Instagram"
brand_intelligence  started    → completed  "Brand context retrieved · 6 sources"
content_creation    started    → progress "Drafting 1 post" → completed "Wrote 1 draft"
validation          started    → completed  "Validation: 0 errors · 1 warning"
save_drafts         started    → completed  "Saved 1 draft"
creative_asset      started    → completed  "Made 1 image for 1 post"
end                 done       "Draft saved"   (content_id = content-777)
```

## What ended up in the database

| Table | Rows written by this one click |
|---|---|
| `workflow_runs` | 1 (run-999: queued → running → completed, tokens, cost) |
| `workflow_steps` | 6 (one per node, with summary, latency, tokens) |
| `llm_calls` | 1+ (each Gemini call: tokens, cost, model; plus one per revision/repair) |
| `content_assets` | 1 (content-777, status `draft`, with image) |
| `content_versions` | 1 (version 1) |
| `content_status_history` | 1 (`None → draft`) |
| `audit_logs` | 2 (start run, generate content) |
| LangGraph checkpoint tables | the state after every node (for resume after a crash) |
| Redis | the job message (then removed) and the event stream `job:run-999:events` (expires) |
| SeaweedFS | the image file(s) |

---

## The same pattern everywhere else

Once you know this example, the other features are variations of it:

| Feature | Differs from this example by |
|---|---|
| **Campaign** | `intent="campaign"`. `supervisor` makes several slots, `content_strategy` runs, and the run **pauses** at `human_approval` until a reviewer decides, then `calendar` proposes times. |
| **Revise with AI** | `intent="revise"`. `supervisor` → `_revision_intake` loads the existing post and the reviewer's comment, and `save_drafts` calls `tools.save_revision` (a new version, not a new post). |
| **Onboarding** | Same runner, different graph (`build_onboarding_graph`). It pauses at `human_confirm` / `sample_feedback` for the owner's answers. |
| **Upload a document** | Not a graph: `ingest_document_job` → `knowledge/service.run_ingestion` (extract → chunk → embed). |
| **Scheduled post goes out** | No user click: the worker's every-minute cron `publish_due_job` → `publishing/service.publish_due`. |
