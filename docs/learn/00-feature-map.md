# CreatorFlow: feature map (learning guide, step 0)

This map shows which files each feature passes through, from the button in the browser
down to the database, worker and AI. Features are in the order you meet them as a user.
Each feature has its own line-by-line chapter in this folder (`01-…`, `02-…`).

> `docs/FILE_FLOW.md` is older and misses reels, AI reels, competitors and the Instagram
> health check. Its onboarding graph (with `sample_posts`) is also out of date. Use this
> map instead.

---

## 0. Foundations: how every feature is built

Every feature follows the same path, so learn it once:

```
Browser page (frontend/src/features/<feature>/XxxPage.tsx)
  → a hook in frontend/src/lib/queries.ts          (useXxx: React Query)
  → frontend/src/lib/api.ts  api.get/post(...)      (adds "Authorization: Bearer <token>"
                                                       and "X-Workspace-ID", refreshes on 401)
  → backend/app/main.py                             (mounts every router under /api/v1)
  → backend/app/modules/<feature>/router.py         (the HTTP endpoint, kept thin)
       ↳ backend/app/api/deps.py                    (who is calling? which workspace? which role?)
  → backend/app/modules/<feature>/service.py        (the real logic + database queries)
  → backend/app/modules/<feature>/models.py         (SQLAlchemy tables → Postgres)
  ← backend/app/modules/<feature>/schemas.py        (Pydantic: the JSON shape sent back)
```

**Slow work never runs inside the request.** The service saves a row, puts a job on the
Redis queue and returns at once with status `202 Accepted`. The **worker**
(`backend/app/workers/worker.py`) picks the job up and does the slow part: AI calls,
video rendering, Instagram calls. It writes progress into Redis, and the browser follows
it live over SSE (Server-Sent Events, `core/events.py` → `core/sse.py` →
`frontend/src/lib/useJobEvents.ts`).

**AI "agents" are LangGraph graphs.** They are defined in `backend/app/ai/agents/graph.py`.
Each step (a "node") is a plain async Python function. `runner.py` runs the graph, and a
checkpoint is saved in Postgres after every step. That is how a run can stop to wait for
the user (an "interrupt") and continue later, even after a restart.

| Graph name (`BUILDERS` in graph.py) | Steps (nodes), in order | Used by |
|---|---|---|
| `content` | supervisor → brand_intelligence → [content_strategy] → content_creation → validation ↺ → save_drafts → creative_asset → [human_approval → calendar] | One post, campaigns, AI revise |
| `onboarding` | collect_answers → [read_instagram] → [read_website] → [look_at_photos] → assess_gaps → draft_profile → check_draft → human_confirm | Onboarding |
| `brand_update` | brand_update | New document → brand change proposals |
| `competitor_discovery` | load_profile → find_candidates → read_websites → verify_accounts → pick_official → score_and_save | Find competitors |
| `competitor_insights` | load_insights → read_posts → measure_posts → describe_posts → find_moves → suggest_ideas → save_insights → picture_ideas | Analyse competitors |

Steps in `[ ]` are skipped when they don't apply.

**Worker jobs** (`workers/worker.py`):
`run_workflow_job` (runs any graph above), `ingest_document_job`, `illustrate_job`,
`reel_prepare_job`, `reel_ai_job`, `reel_add_clips_job`, `reel_subtitles_job`,
`reel_render_job`, `ai_reel_script_job`, `ai_reel_build_job`, `clean_workspace_job` (files left
after an account is deleted), `ping_job`.
**Timed (cron) jobs:** `publish_due_job` (every minute), `instagram_check_job` (05:00 and
at start), `weekly_competitor_check_job` (04:00), `purge_competitor_posts_job` (03:30),
`purge_reel_uploads_job` (03:45).

---

## 1. Connect Instagram  → chapter `01-instagram-connection.md`

```
Settings page → ConnectedAccountsCard.tsx  "Connect Instagram"
  (also: StartSteps.tsx in onboarding, ConnectInstagramButton on CompetitorsPage.tsx)
  → queries.ts useConnectInstagram() → POST /integrations/instagram/connect
  → integrations/router.py connect()        [owners only]
       instagram.configured()               Meta keys + public https address set?
       instagram.public_address_works()     is the ngrok tunnel answering?
       service.make_state(...)              signed "who started this" token
       instagram.login_url(state)           facebook.com/dialog/oauth?... link
  ← { url } → browser goes to Meta, the user logs in and picks their account
  → Meta redirects to GET /integrations/instagram/callback?code=…&state=…
  → router.callback()
       service.read_state(state)            check signature + expiry
       role check (owner)                   WorkspaceMember table
       service.connect_instagram(code)
          instagram.exchange_code(code)     code → short token → long_lived() ~60-day token
          instagram.first_account(token)    which Instagram account was shared
          crypto.encrypt(token)             token stored encrypted (Fernet, key from JWT_SECRET)
          SocialAccount row saved + audit()
  ← redirect to /settings?instagram=connected → useLoginResult() shows a toast

Health:  GET /integrations → status() → service.check_if_stale() → check() → instagram.check_token()
         worker instagram_check_job (nightly) → service.check_all()
         a broken login → SocialAccount.problem is set → "Reconnect" button + notification
Uses later: posting (publishing/service → service.publish_with → instagram.publish/publish_reel),
            onboarding (instagram.profile_for_brand), competitors (instagram.business_discovery)
```
Files: `frontend/src/features/settings/ConnectedAccountsCard.tsx`, `frontend/src/lib/queries.ts`,
`backend/app/modules/integrations/{router,service,instagram,crypto,models}.py`,
`backend/alembic/versions/0011_social_accounts.py`, `0023_social_account_health.py`.

---

## 2. Onboarding (the AI interviews the owner and drafts the brand)  → chapter `02-onboarding.md`

```
OnboardingPage.tsx (+ StartSteps.tsx, FollowUpStep.tsx, DraftStep.tsx)
  → GET /onboarding, POST /onboarding/start
  → onboarding/router.py → onboarding/service.start()
       creates WorkflowRun(intent="onboarding") → enqueue run_workflow_job
  → worker → ai/agents/runner.py → graph "onboarding" (ai/agents/onboarding.py nodes):
       collect_answers → read_instagram (instagram.profile_for_brand) → read_website
       → look_at_photos → assess_gaps → draft_profile → check_draft
       → human_confirm  ⏸ INTERRUPT (waits for the user)
     tools: ai/agents/onboarding_tools.py (save the profile + guidelines)
  ⏸ the page shows a follow-up question or the draft profile; the user answers:
  → POST /onboarding/answers | /onboarding/confirm | /onboarding/skip
  → service._enqueue(... resume=decision) → runner continues from the checkpoint
  → saved: Brand profile + a guidelines version (modules/onboarding/profile.py)
```

## 3. Brand profile (Brand Studio)

```
BrandStudioPage.tsx → BrandProfileForm.tsx, Pickers.tsx, VisualIdentityPanel.tsx,
                      ProductUploader.tsx, AutofillCard.tsx
  GET/PUT  /brands/{id}                 brands/router → brands/service
  GET/PUT  /brands/{id}/guidelines      a new guidelines *version* every save
  POST     /brands/{id}/autofill        brands/autofill.py: read website/Instagram → suggestions
  POST     /brands/{id}/autofill/logo
  GET/POST /brands/{id}/assets, PATCH/DELETE /brand-assets/{id}    media/router + media/service
           (logos, product photos → SeaweedFS storage, served via signed /media/... links)
Tables: brands, brand_guidelines (versions), brand_assets  (brands/models.py)
```

## 4. Brand documents (knowledge / RAG) and proposals

```
KnowledgePanel.tsx → POST /brands/{id}/knowledge (file upload)
  → knowledge/router → knowledge/service.upload()
       file → SeaweedFS (core/storage.py), KnowledgeDocument row
       jobs.enqueue("ingest_document_job")
  → worker.ingest_document_job → knowledge/service.run_ingestion()
       ai/rag/extract.py (PDF/DOCX/TXT → text) → ai/rag/pipeline.py (split into chunks)
       → ai/rag/embeddings.py (vectors) → KnowledgeChunk rows (pgvector)
  → worker._propose_from_document → onboarding/proposals.py start_update
       → graph "brand_update" (ai/agents/brand_update.py)
       → proposals shown in ProposalsPanel.tsx (accept / dismiss → brand updated)
Search / ask: POST /brands/{id}/knowledge/search|ask → ai/rag/retrieval.py → ai/rag/answer.py
Later the content agent reads these chunks: ai/agents/tools.retrieve_knowledge
```

## 5. Create one post (Studio)  → chapter `05-create-one-post.md`

```
StudioPage.tsx → CreateTabs.tsx → BriefForm.tsx → useGenerate → POST /content/generate
  → content/router → content/service.request_generation()
  → workflows/service.create_run() → WorkflowRun(queued) → enqueue run_workflow_job
  ← run id → AgentTimeline.tsx + useJobEvents → GET /workflows/runs/{id}/events (SSE live)
worker → runner → graph "content" (ai/agents/nodes.py), each node wrapped by graph.recorded():
  supervisor         plan the post(s)
  brand_intelligence tools.get_brand_profile + tools.retrieve_knowledge (RAG)
  content_creation   content/generation.py builds the prompt → ai/llm/provider.py (Gemini)
  validation         ai/guardrails/content_checks.py (+ originality.py); fails → write again
  save_drafts        tools.save_draft → ContentAsset + ContentVersion rows
  creative_asset     ai/images/creative.py → images/provider.py → images/compose.py (logo, text)
  → run completed → the post opens in ContentDrawer.tsx (features/content/)
```

## 6. Campaign (several posts, reviewed together)

```
CampaignsPage.tsx → CampaignWizard.tsx → POST /campaigns → POST /campaigns/{id}/generate
  → campaigns/service → workflows/service.create_run(...)
  → same "content" graph, but content_strategy runs (an angle per post)
    and the run stops at human_approval ⏸ ("Drafts ready")
CampaignDetailPage.tsx / AgentRunCard.tsx → POST /campaigns/{id}/submit (reviewers notified)
ApprovalsPage.tsx / CampaignReviewPage.tsx → POST /campaigns/{id}/approve | /request-changes
  → campaigns/service.decide → workflows/service.resume → run continues:
    approve → calendar node schedules the posts;   request changes → back to the owner
```

## 7. Reel editor (your own video clips)

```
ReelPages.tsx (list + new) → ReelUpload.tsx → POST /reels, POST /reels/{id}/clips (+ music, voices)
  → reels/router → reels/service.create_project / add_clip / set_music / add_voice
  → POST /reels/{id}/start → service.start_editing → enqueue reel_prepare_job
worker:
  reel_prepare_job   reels/jobs.prepare: video/probe.py (ffprobe) + preview copy + thumbnails
  reel_ai_job        reels/jobs.run_ai → ai/reels.py analyse(): Gemini watches the clips →
                     3 hooks, caption, hashtags, best moments, cover frame
  reel_subtitles_job reels/jobs.run_subtitles → ai/reels.transcribe
  reel_add_clips_job clips added while editing
ReelEditor.tsx (ReelTimeline.tsx, ReelPreview.tsx, ReelPanels.tsx, AddClips.tsx, editList.ts)
  → PATCH /reels/{id}  (the "edit list": cuts, order, hooks, subtitles, music…)
     service.check_edit validates it
  → POST /reels/{id}/render → service.request_render → reel_render_job
worker reel_render_job → reels/jobs.render (Redis lock: one render at a time)
     video/edit.py (timing plan) → video/render.py (ffmpeg commands) → MP4 + cover
     → jobs.attach_to_content: becomes a draft "reel" post in the normal content flow
Posting: instagram.publish_reel (needs PUBLIC_BASE_URL). Cleanup: purge_reel_uploads_job.
```

## 8. AI reels (reel made from a description + product photos)

```
AIReelPages.tsx → GET /ai-reels/settings, POST /ai-reels (description + photos)
  → reels/ai_router → reels/ai_service.create (clean_photo, monthly limits, budget)
  → enqueue ai_reel_script_job → reels/ai_jobs.write_script → ai/reel_maker.write_script
       (Gemini writes JSON: hook + 3–10 scenes: words, on-screen text, what to show)
  ← the user reads/edits the script: PATCH /ai-reels/{id}/script (ai_service.merge_scenes)
     or POST /ai-reels/{id}/script (rewrite)
  → POST /ai-reels/{id}/build → ai_service.build → ai_reel_build_job → ai_jobs.build:
       per scene: a picture (ai_jobs.candidates: your photos → brand photos → stock
       (ai/stock.py) → AI image (images/provider) → card_picture) + voice (ai/tts.py)
       → reel_maker.build_edit → the same edit list the Reel editor uses
       → the normal reel render (step 7)
  POST /ai-reels/{id}/scenes/{scene}/swap → swap_picture: next picture for one scene, rebuild
```

## 9. Competitors

```
CompetitorsPage.tsx
 Find:    POST /brands/{id}/competitors/discover → competitors/service.start_discovery
          → graph "competitor_discovery" (ai/agents/competitors.py + competitor_tools.py):
            load_profile → find_candidates (Gemini, optional Google Search) → read_websites
            → verify_accounts (instagram.business_discovery) → pick_official
            → score_and_save (competitors/scoring.py)
 Manage:  POST / PATCH / DELETE /brands/{id}/competitors[/{cid}]   (add by hand, follow, dismiss)
 Analyse: POST /brands/{id}/competitors/analyse → insight_service.start_analysis
          → graph "competitor_insights" (ai/agents/insights.py + insight_tools.py):
            load_insights → read_posts → measure_posts (competitors/insights.py numbers)
            → describe_posts → find_moves → suggest_ideas → save_insights → picture_ideas
          GET /brands/{id}/competitors/insights → Insights.tsx, BrandVoice.tsx
          PATCH /ideas/{idea_id}  (use an idea as a ready-made post / dismiss)
 Compare: ComparePage.tsx → POST /brands/{id}/competitors/{cid}/compare → insight_service.compare_pair
 Timed:   weekly_competitor_check_job → start_due_analyses; purge_competitor_posts_job
```

## 10. Everything else

| Feature | Frontend | Backend |
|---|---|---|
| Sign up / log in / reset password | `features/auth/*`, `app/auth.tsx` | `modules/auth/*`, `core/security.py` |
| Team, invites, roles | `features/settings/TeamCard.tsx`, `InvitePage.tsx` | `modules/workspaces/*` (`invitations.py`) |
| Content library, edit, AI revise, image regenerate | `features/library/*`, `features/content/*` | `modules/content/router.py`, `service.py`, `illustrate_job` |
| Calendar + scheduling | `features/calendar/*` | `modules/content/calendar.py` |
| Publishing (automatic) | `PostToInstagram.tsx`, `PostOnPhone.tsx` | `publish_due_job` → `modules/publishing/service.py` → `integrations` or phone reminder |
| Notifications + phone push | `TopBar.tsx`, `PhoneNotificationsCard.tsx`, `public/sw.js` | `modules/notifications/*` |
| Overview, analytics, AI cost | `features/overview/*`, `features/analytics/*`, `AiCostCard.tsx` | `modules/insights/*` |
| Agent activity log | `features/agents/*` | `modules/workflows/router.py` |
| Delete account | `features/settings/DeleteAccountCard.tsx` | `modules/auth/deletion.py`, `clean_workspace_job` |
| Privacy, terms, data deletion pages | `/privacy`, `/terms`, `/data-deletion` in `app/router.tsx` | none: plain pages |

---

## Order of the chapters

1. `01-instagram-connection.md` ✅
2. `02-onboarding.md` ✅
3. `03-brand-profile.md`
4. `04-brand-documents.md`
5. `05-create-one-post.md` ✅
6. `06-campaigns.md`
7. `07-reel-editor.md`
8. `08-ai-reels.md`
9. `09-competitors.md`
10. `10-everything-else.md`

Also: `functions-reference.md` — the 80 main functions with their code, inputs, output and step-by-step explanation (⭐ = learn first).

Also: `ai-prompts.md` — every AI prompt in the app: what starts it, its inputs, settings, output, and what the code does with the answer.

Also: `tech-stack.md` — every tool the project uses (Docker, Postgres, Redis, ngrok, Web Push, Gemini, ffmpeg…): what it is in general, what it does here, and why it was picked.
