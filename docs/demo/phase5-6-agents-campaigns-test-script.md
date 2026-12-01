# Manual test — Phases 5 & 6: AI agents, campaigns, calendar, publishing

> **Update 2026-12-01:** the demo accounts (demo@creatorflow.ai, ana@ and raj@violetatelier.studio) and the Violet Atelier / Northwind workspaces no longer exist. Use your own workspace and invite people for the editor and reviewer roles. The current end-to-end checklist is the crafty_k Manual Test Set.

Sign in as the workspace owner (e.g. `demo@creatorflow.ai` / `creatorflow-demo`, or your own).
For reviewer checks use `ana@violetatelier.studio`, for editor checks `raj@violetatelier.studio`
(same password). Publishing is **simulated**: nothing is posted to Instagram or LinkedIn.
Tick each row ✅ / ❌.

## A. Campaign with an AI outline (5 min)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| A1 | Campaign Manager → **＋ New campaign** → name, dates, channels → Next → audience & message → keep **Draft the posts with AI agents** ticked, 5 posts → **Create AI campaign outline** | Lands on the campaign; "Agent run · Running" | |
| A2 | Wait ~20 s (no refresh) | Strategy card fills (theme, pillars, content mix); **Linked content (5)**; status **Needs review**; agent run **Awaiting approval** | |
| A3 | **View agent run →** | Steps Supervisor → Brand Intelligence → Content Strategy → Content Creation → Validation → Save drafts → Human approval (open); tokens and cost shown | |
| A4 | Bell icon | "Campaign run … is waiting for approval" (reviewers/owners) | |

## B. Approve and schedule (5 min)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| B1 | Approvals → approve **3** of the 5 drafts | Campaign progress **3 of 5 approved** | |
| B2 | Content Library → Ready to post → **Open** an approved post → **Schedule this post**: pick a date/time a few minutes ahead → **Schedule post** | Toast "Scheduled…"; status **Scheduled**; editor stays open | |
| B3 | Schedule the other two approved posts the same way | All 3 appear on the **Content Calendar** at their times (workspace time zone) | |
| B4 | Try a time in the past | Error "Pick a time in the future" | |
| B5 | Try a date outside the campaign's dates | Error "Must be within the dates of …" | |
| B6 | Calendar → drag a scheduled post to another day (or use Move) | It moves; still Scheduled | |

## C. Simulated publishing (wait for the time)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| C1 | Wait until each post's time (the publisher runs every minute) | Status **Published**; editor shows "View post (simulated) ↗" | |
| C2 | Bell icon | "Published “…” (simulated)" for the post's author | |
| C3 | Try to edit or move a published post | Refused (published posts are history) | |

## D. Agent run approval path (alternative to C) (4 min)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| D1 | AI Agents → **Start a campaign run** (2–3 posts) → wait | Run pauses at **Waiting for your approval** | |
| D2 | As **Raj (editor)** open the run | Approval panel says only reviewers/owners can approve | |
| D3 | As owner/reviewer click **Approve all & continue** | Drafts **Approved**; **Proposed schedule** (one per day, best local time) | |
| D4 | Click **Schedule N posts** | Posts become **Scheduled**; "N on the calendar →" link | |
| D5 | Instead of D3, **Request changes** with a comment on another run | Drafts back to **Draft** with your comment; run ends | |

## E. Status rules (2 min)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| E1 | Edit an approved or scheduled post and save | Goes back to **In review** | |
| E2 | Scheduled post → **Unschedule** | Back to **Approved** (keeps its time) | |
| E3 | Submit a draft as an editor | Reviewers get "“…” needs review" in the bell | |

## F. Change requests → Revise with AI (4 min)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| F1 | As owner/reviewer: Approvals → **Request changes** on a draft, e.g. `Make it shorter and end with a question about their brand colour` | Draft leaves the queue | |
| F2 | As the editor (or owner): Content Library → **Changes requested** tab | The draft with an orange "Reviewer asked" box showing the comment | |
| F3 | Click **Revise with AI ✦** | "Rewriting with the reviewer's request…", then **✓ AI revised (v2)** (~10 s) | |
| F4 | **Check & send** | Editor shows "The AI rewrote this from the request (version 2)"; the text follows the request; Versions tab has v1 and v2 | |
| F5 | Optionally edit, then **Send for review** | Back in Approvals; the tab count drops | |
| F6 | Open a sent-back draft → type an **Extra note for the AI** → Revise with AI | The rewrite follows the reviewer's comment and your note | |
| F7 | Agent run → **Request changes** → on the run page click **Revise N drafts with AI** | All sent-back drafts get "AI revised"; check them in the Changes requested tab | |
| F8 | As **Ana (reviewer)** | No Changes requested tab and no Revise button (reviewers ask, editors revise) | |
| F9 | AI Agents → Run history | Each revision is a **Revision** run with its steps, tokens and cost | |

## G. Database (optional, pgAdmin on port 55432)

```sql
-- every status change of the newest post
select from_status, to_status, source, note, created_at
from content_status_history
where content_id = (select id from content_assets order by updated_at desc limit 1)
order by created_at;

-- what the publisher did
select title, status, scheduled_at, published_at, external_id, publish_error, publish_attempts
from content_assets where status in ('scheduled', 'published', 'failed') order by scheduled_at;

-- agent runs and their cost
select title, intent, status, approval_status, llm_calls, total_tokens, cost_usd
from workflow_runs order by created_at desc;
```

## Known limits (not bugs)

- Publishing is simulated (no real Instagram/LinkedIn accounts yet; that's a Stretch item).
- Overview numbers and Analytics are still sample data until Phase 8.
- A failed publish (only possible with a real platform or invalid content) shows the reason in
  the editor and a **Retry publish** button.
