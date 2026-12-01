# Manual test — Team invitations & role-based dashboards

> **Update 2026-12-01:** the demo accounts (demo@creatorflow.ai, ana@ and raj@violetatelier.studio) and the Violet Atelier / Northwind workspaces no longer exist. Use your own workspace and invite people for the editor and reviewer roles. The current end-to-end checklist is the crafty_k Manual Test Set.

Roles are now **Owner, Editor, Reviewer** (Viewer was removed; any old viewers became reviewers).
Tick each row ✅ / ❌.

**Before you start**
- App running, open http://localhost:5173.
- Emails: until a Gmail App Password is in `.env`, every email lands in **Mailpit** →
  http://localhost:8025 (nothing is really sent). See "Turn on real Gmail" at the bottom.
- Seeded logins (password `creatorflow-demo`): `demo@creatorflow.ai` (owner of Violet Atelier),
  `ana@violetatelier.studio` (reviewer), `raj@violetatelier.studio` (editor).
- Tip: use a second browser or a private window for the invitee, so the owner stays signed in.

| Role | Sees in the sidebar |
|---|---|
| Owner | everything; Settings has Team + Connected accounts + API usage |
| Editor | everything **except Approvals**; Settings = Profile + Your role |
| Reviewer | no **AI Content Studio**, no **AI Agents**; Brand Studio is **read-only**; Settings = Profile + Your role |

## A. Invite (owner)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| A1 | Sign in as the owner → Settings → **Team** | Members with a role dropdown; your own row says Owner | |
| A2 | Invite `nia@example.com` as **Editor** → Send invite | Box: "caught by the local test inbox (Mailpit)" + the link + **Copy link**; Nia appears under **Pending invitations** | |
| A3 | Open http://localhost:8025 | Email "… invited you to Violet Atelier on CreatorFlow AI" with an **Accept invitation** button | |
| A4 | Invite `ana@violetatelier.studio` | Error "This person is already in the workspace" | |
| A5 | Invite Nia again as **Reviewer** | Same pending row, role now Reviewer; the first link stops working | |
| A6 | Pending row → **Resend** | New link + new email; expiry pushed to 7 days from now | |
| A7 | Invite `temp@example.com`, then **Cancel** it | Row disappears; opening its link says it was cancelled | |

## B. Accept (invitee)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| B1 | In a private window open Nia's link (from Mailpit or Copy link) | "Join Violet Atelier", role, who invited, expiry; email is pre-filled and locked | |
| B2 | Enter a name + password → **Create account & join** | Lands on Overview of Violet Atelier; bottom-left says "· Reviewer" (or Editor); no own workspace was created | |
| B3 | Open the same link again | "This invitation was already used" | |
| B4 | Invite an email that already has an account (e.g. create one first), open the link signed out | "Sign in to accept" → sign in → back on the invite → **Accept invitation** | |
| B5 | Open an invite while signed in as a different user | "You're signed in as … but this invitation is for …" + Sign out and continue | |

## C. Role-based dashboard

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| C1 | Sign in as **Raj (editor)** | No Approvals in the sidebar; "Needs your attention" lists drafts / drafts sent back | |
| C2 | As Raj, type `/approvals` in the address bar | "Your role doesn't include this" | |
| C3 | Sign in as **Ana (reviewer)** | No AI Content Studio / AI Agents; hero button says **Review drafts ✓**; "N posts are waiting for your review" | |
| C4 | As Ana open Brand Studio | "Read-only" tag; fields and upload disabled | |
| C5 | As Ana open a draft **in review** → change the hook → **Save edits** | Saved as a new version "Edited by Ana Reviewer"; still In review; then **Approve** works | |
| C6 | As Ana open a **draft** (not yet submitted) | No "Send for review" button (only editors/owners submit) | |

## D. Manage members (owner)

| # | Do this | Expected | ✅/❌ |
|---|---|---|---|
| D1 | Change Raj's role dropdown to Reviewer | Toast; Raj's sidebar changes after he refreshes | |
| D2 | **Remove** a member → confirm | They disappear; they lose access immediately (their next request is 404) | |
| D3 | As a non-owner, Settings → **Leave workspace** | You're removed and switched to your other workspace | |
| D4 | Try to make the only owner an editor (API) | Refused: "A workspace needs at least one owner" | |

## Turn on real Gmail

1. On the Gmail account, turn on **2-Step Verification**, then create an **App Password** at
   https://myaccount.google.com/apppasswords (16 characters).
2. In `creatorflow/.env` paste it after `SMTP_PASSWORD=` (no spaces). The username and
   from-address are already set. Never put it in `.env.example`.
3. Restart the backend: `docker compose -f infra/docker-compose.yml --env-file .env up -d backend`.
4. Invite a real address: the box now says **"Invite emailed to …"**. If Gmail refuses, the box
   says the email couldn't be sent — the link still works via **Copy link**.
