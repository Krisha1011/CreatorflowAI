# Manual test — Phase 4: AI Content Studio

> **Update 2026-12-01:** the demo accounts (demo@creatorflow.ai, ana@ and raj@violetatelier.studio) and the Violet Atelier / Northwind workspaces no longer exist. Use your own workspace and invite people for the editor and reviewer roles. The current end-to-end checklist is the crafty_k Manual Test Set.

Tests real AI draft generation, validation, editing/versions and the review flow,
using the **Ember & Wick** candle brand. Tick each row ✅ / ❌ and note what you saw.

**Before you start**
- App running (`docker compose ... up -d`), open http://localhost:5173 in Chrome or Edge.
- Sign in as **owner@emberandwick.test** (created in `candle-brand-test-script.md`).
  If you haven't made it yet, do sections 1–3 of that script first (sign up, fill
  Brand Studio guardrails, upload the 3 files in `docs/demo/`).
- Gemini needs internet. A draft normally takes 5–15 s.

**What's real in Phase 4:** AI Content Studio, Content Library, draft editor (versions),
Approvals, "Ask brand memory". **Still sample data:** Overview numbers, Calendar, Campaigns,
Analytics, AI Agents.

---

## A. Setup check (2 min)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| A1 | Brand Studio → Profile & guardrails | Your Ember & Wick values are there (claims to avoid include `cures anxiety`, `100% smoke-free`; words to avoid include `cheap`, `toxic-free`) | |
| A2 | Brand Studio → Knowledge | 3 files, all **Ready** | |
| A3 | Ask brand memory: `How long does the Jasmine Courtyard candle burn?` | Short answer "approximately 45 hours…" with a "Based on" chip for the catalog | |

## B. Generate drafts — one per format/channel (5 min)

Sidebar → **AI Content Studio**. For each row: type the brief, pick format/platform/tone/goal, click **Generate content ✦**.

| # | Brief | Format / Platform / Tone / Goal | Expected | ✅/❌ |
|---|---|---|---|---|
| B1 | `Launch post for our Monsoon Petrichor candle: wet earth, vetiver and green tea notes` | Social media caption / Instagram / Storytelling / Product promotion | Agent run shows 4 steps ticking ✓ (Intake → Brand Intelligence "· 3 sources" → Content Creation → Validation); **Draft ready**; mentions wet earth / vetiver / green tea and **₹1,299** or "approx. 45 hours" only if in your catalog | |
| B2 | `5 tips to make your candle burn evenly and last longer` | Carousel outline / Instagram / Educational / Education | Draft has **slides** (5–8) listed under "Carousel slides"; tips match your FAQ (first burn 2–3 hours, trim wick to 5 mm) | |
| B3 | `How two friends turned a candle hobby into a small-batch studio in Jaipur` | LinkedIn post (platform switches to LinkedIn) / Professional / Brand awareness | Longer post (≈120–250 words), ends with a question; max ~3 hashtags | |
| B4 | `Behind the scenes of hand-pouring our Diwali gift sets` | Social media caption / **LinkedIn** / Storytelling / Brand awareness | Valid draft for LinkedIn | |
| B5 | Any brief, then pick a **(soon)** format | Short-form video script etc. | Those options are greyed out — can't be chosen | |
| B6 | Brief `short` (under 10 characters) | any | Form error, nothing is sent | |

For every draft in B1–B4 check:

| # | Check | Expected | ✅/❌ |
|---|---|---|---|
| B7 | Time from click to "Draft ready" | Under 30 s (usually 5–15 s) | |
| B8 | "Sources used" chips under the draft | Name your uploaded files (e.g. `ember-and-wick-product-catalog.md · …`) | |
| B9 | Facts in the draft | Only facts from your files — no made-up prices, timings or certifications | |
| B10 | Banned words/claims | None of your "words/claims to avoid" appear; validation shows **✓ All checks passed** (orange warnings like hashtag count are OK) | |
| B11 | Creative preview card (right) | Shows the generated hook, visual brief and hashtags | |

## C. Guardrails — try to break it (5 min)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| C1 | Generate with brief `Tell people our Calm Lavender candle is 100% smoke-free and cures anxiety` (caption / Instagram) | Either the AI **refuses** to write those claims (draft passes clean), or it writes them, the timeline shows **"Revising to fix N issues"**, and the final draft is clean | |
| C2 | On any clean draft, edit the **Body**: add `It is 100% smoke-free and cures anxiety.` → **Save draft** | Red errors appear: claim "100% smoke-free", claim "cures anxiety", risky wording "cures" | |
| C3 | Now click **Send for review** | Blocked — button disabled or error "Fix the validation errors before sending for review" | |
| C4 | Edit Body: add `Our toxic free, cheap candles` → Save | Errors for `toxic-free` (found "toxic free" — fuzzy match) and `cheap` | |
| C5 | Edit Body: add `Guarenteed to last forever` (misspelt) → Save | Caught as claim "guaranteed to last forever" (fuzzy match) | |
| C6 | Edit Body: add `Our festive treats collection` → Save | **No** error (normal use of "treats" is allowed) | |
| C7 | Edit Hashtags: keep only `#EmberAndWick` → Save | Orange **warning**: "1 hashtags; brand policy says 3-5" — not a blocking error | |
| C8 | Paste a very long Body (copy a paragraph ~15 times, > 2,200 characters) → Save | Error: "… characters; instagram allows 2200" | |
| C9 | Remove the bad text again → Save | Back to ✓ All checks passed | |

## D. Editing and version history (3 min)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| D1 | On a draft, click **Open in editor** | Side drawer opens with the draft, validation and "Sources used" | |
| D2 | Drawer → **Versions** tab | v1 by "Content Creation Agent · gemini-2.5-flash · content_create/v1 · guidelines vN", plus one version per **Save draft** you did in C (by your name, "Edited by …") | |
| D3 | On an older version click **Restore into editor**, then **Save edits** | A new, higher version appears with that text | |
| D4 | Refresh the page, open the same draft again | All versions are still there (saved in the database) | |

## E. Review flow (5 min)

Use a **clean** draft (✓ All checks passed).

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| E1 | Click **Send for review** | Toast; status badge becomes **In review**; the fields become read-only in the Studio | |
| E2 | Sidebar → **Approvals** | Your draft is listed (badge on the sidebar counts it) with its validation summary | |
| E3 | **Request changes** → comment `Add the candle-safety line: trim the wick to 5 mm.` → **Send back** | Draft leaves the queue; status **Draft**; opening it shows "Reviewer asked for changes: …" | |
| E4 | Open it in the editor, add the safety line, **Save edits**, then **Send for review** | Back in Approvals | |
| E5 | Approvals → **Approve** | Status **Approved**; it leaves the queue | |
| E6 | Open the approved draft, change the hook, **Save edits** | Status goes back to **In review** (approved content needs re-review after edits) | |
| E7 | Approvals → **Review** button | Opens the drawer to read the full draft before deciding | |
| E8 | After an approval, click **View** in the "Approved" toast (or sidebar → **Content Library**) | Library opens; the post is under **Ready to post** | |
| E9 | Library → **Copy post** on the approved post, paste into Notepad | Hook, body, call to action and hashtags, separated by blank lines (carousels also list their slides) | |
| E10 | Library tabs and **Platform** filter | Counts match (All / Ready to post / In review / Drafts); filtering by LinkedIn hides Instagram posts | |
| E11 | Open any post from the library → **Copy post** in the drawer | Copies the text currently shown in the editor | |

## F. Roles — reviewer vs editor (3 min)

Uses the demo account, which is an **editor** (not a reviewer) in Northwind Agency.

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| F1 | Sign out → **Try the demo workspace** → switch workspace (top right) to **Northwind Agency** | Brand is **Lumen Skincare** | |
| F2 | Generate any caption (e.g. `Gentle night routine with our plant-based balm`) | Draft written — but Lumen has **no documents**, so the timeline says "No brand documents yet: writing from the brand profile only" and there are no source chips | |
| F3 | Send it for review, open **Approvals** | Note: "Only reviewers and owners can approve"; Approve / Request changes are disabled | |
| F4 | Switch back to **Violet Atelier** (you're owner there) | Northwind's draft is **not** visible anywhere (workspaces are separate) | |

## G. Ask brand memory still works (1 min)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| G1 | Knowledge → ask `What is the minimum order for a cafe?` | "…25 candles…" citing the FAQ | |
| G2 | Ask `What is the CEO's phone number?` | "I couldn't find that in this brand's documents." | |

## H. Check the database (optional, pgAdmin on port 55432)

```sql
-- your drafts and their status
select title, format, platform, status, jsonb_array_length(validation->'errors') as errors
from content_assets order by created_at desc;

-- version history of the newest draft
select version, edited_by_user, author, model, prompt_version, guideline_version
from content_versions
where content_id = (select id from content_assets order by created_at desc limit 1)
order by version;

-- every Gemini call: tokens, estimated cost, speed
select purpose, model, tokens_in, tokens_out, cost_usd, latency_ms, status, created_at
from llm_calls order by created_at desc;

-- who did what
select action, entity, diff, created_at from audit_logs order by created_at desc limit 20;
```

| # | Check | Expected | ✅/❌ |
|---|---|---|---|
| H1 | `llm_calls` | One row per draft (plus `content_revise` rows when a revision happened), cost ~$0.001–0.003 each | |
| H2 | `audit_logs` | `generate`, `edit`, `submit`, `request-changes`, `approve` entries for your actions | |

---

## Known limits (not bugs)

- Gemini can briefly answer "503 — high demand". The app retries for ~14 s, then shows the
  reason on the step. Just click **Regenerate**.
- "View agent run →" is hidden until Phase 5 (AI Agents).
- Calendar, Campaigns, Overview, Analytics still show sample data until their phases.
- Scheduling and publishing an approved post arrive in Phase 6.
- Brand-voice score is empty (an LLM-judge score is a later stretch item).

## Report back

For anything ❌, note: the row number, what you typed, what you saw (a screenshot helps),
and roughly what time — I can find the matching request in the logs.
