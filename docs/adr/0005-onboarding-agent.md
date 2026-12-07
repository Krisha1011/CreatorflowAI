# ADR 0005 — Onboarding agent and brand change proposals

- Status: accepted
- Date: 2026-12-04

## Context
A new owner used to land on an empty Brand page and fill in about twenty fields before the AI could write anything that sounded like them. Most of that information already exists in their Instagram profile, their captions, their photos and their website.

## Decision
1. **Onboarding is a separate LangGraph graph** (`app/ai/agents/onboarding.py`). It reuses the content graph's step recording, checkpointer, run events and Activity log entry (`intent = "onboarding"`). The nodes are:
   - `collect_answers`
   - `read_instagram` (bio and the last 15 posts)
   - `read_website` (home and about page)
   - `look_at_photos` (multimodal: up to 8 photos at 768 px)
   - `assess_gaps`
   - `draft_profile` (every field comes with evidence)
   - `check_draft`
   - `human_confirm`
   - `sample_posts`
   - `sample_feedback`
   - `adjust_profile` (runs once)

   Each node may only call the tools on its allowlist.
2. **The agent asks only for what is missing.** These gap rules are fixed, not chosen by the model, and it asks at most two questions:
   - fewer than 5 usable captions → a voice question
   - products seen in the photos → "Do you sell these?"
   - no website, few captions and a short answer → an audience question
3. **Nothing is saved until the owner confirms.** `human_confirm` pauses the run with the draft. The wizard shows every field as editable, with its evidence. Only the confirmed profile, the profile picture (as the logo) and the product photos the owner ticked are stored. Captions, the website text and the other photos are not kept.
4. **`check_draft` uses rules, not a second model call.** A price, date, guarantee, medical or financial claim must appear word for word in the source material. Otherwise it is dropped and the wizard says why. Text that looks like a prompt injection is dropped when it is read, so it never reaches the model.
5. **Sample posts are never saved.** The three posts are written with the saved profile, labelled "Sample, not saved" and thrown away. If the owner says "Not quite", the voice fields are adjusted once and three new posts are written.
6. **Pauses use LangGraph `interrupt`.** The runner stores the interrupt payload in `onboarding_sessions.pending`, sets the run to `awaiting_input` and publishes an `end` event. The wizard fetches the new step when that event arrives, and polls every 2 s as a fallback. When the run finishes, its checkpoint thread is deleted, because the checkpoint holds the feed.
7. **Later changes are proposals.** After onboarding, the `brand_update` graph runs when any of these happen:
   - a document finishes ingesting
   - a product photo is uploaded
   - the guidelines are edited by hand

   It writes `brand_proposals` rows (field, value it was made against, proposed value, evidence) and never edits the brand itself. Accepting a proposal applies it to the *latest* profile: list fields only gain the new items, so an edit made in between is kept. Each accept creates a new guidelines version and an audit entry. Proposals are owner-only.
8. **Instagram tokens are long-lived.** The OAuth code is exchanged for a short-lived token and then for a 60-day token (`fb_exchange_token`), and the expiry is stored. The OAuth state carries the page to return to (`settings` or `onboarding`).

## Meta limits
- Only Instagram **Business or Creator** accounts can be read through the Graph API. Personal accounts must switch first, or skip and answer the questions.
- While the Meta app is in development mode, only accounts added as **testers** can connect. Going live needs App Review for `instagram_basic`.
- `media_url` is missing for some media (for example copyrighted audio reels). Videos use `thumbnail_url`. Posts without an image are read for their caption only.

## Consequences
- An onboarding costs about $0.03–0.05 in model calls: one multimodal call, one draft, three sample posts, plus one adjust call if the owner says "Not quite". Tests use fakes and cost nothing.
- Signup creates an `onboarding_sessions` row, so Home shows "Finish setting up your brand" until the owner is done or skips. Workspaces created before this change see no card and can open `/onboarding` themselves.
- Brand edits now queue a background run. If the queue is down, the save still succeeds and the run is marked failed.

## Update (2026-12-07): no sample posts; Instagram with enough posts asks nothing
Owners found the sample-posts step slowed setup down, and the questions felt pointless
when their Instagram already says who they are.

9. **No sample posts.** `sample_posts`, `sample_feedback` and `adjust_profile` are gone:
   `human_confirm` saves the profile and the run ends (setup is done, the wizard opens
   Create). The `samples/feedback` endpoint is removed; an old session left at `samples`
   reads as `done`.
10. **More than 5 posts: no questions.** When the connected account has more than 5 posts
    (`ENOUGH_POSTS`), the profile is built from them:
    - the account's post count (`media_count`) is stored when it is connected, so the
      wizard knows before it starts. It skips the "About you" step: coming back from
      Meta's login it starts the run at once, and an account connected earlier gets a
      "Build my brand profile" button;
    - `assess_gaps` never pauses when the run read more than 5 posts. Photos that look
      like products are offered on the draft, unticked ("Do you sell any of these?"),
      and are not given to the model as facts.

    With 5 posts or fewer (or no Instagram) the questions and follow-ups work as before.
    The owner still checks the draft before anything is saved (point 3).
