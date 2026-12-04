# ADR 0006 — Competitor discovery

- Status: accepted
- Date: 2026-12-04
- Plan: `docs/plans/competitor-discovery.md`

## Context
Owners want to compare themselves with the brands and creators their customers also follow, and
later to turn that into content ideas. Finding those competitors is the hard part: the Instagram
API has no "similar accounts" search. Business Discovery reads another Business or Creator
account, but only when you already know its exact username. Hashtag search returns posts without
usernames and needs extra Meta approval.

## Decision
1. **A `competitor_discovery` LangGraph graph** (`app/ai/agents/competitors.py`), run by the same
   runner and worker as the other agents. Every step shows in the Activity log:
   `load_profile → find_candidates → read_websites → verify_accounts → pick_official → score_and_save`.
2. **Candidates come from several sources:**
   - the owner's own names: the onboarding question "Who do your customers compare you with?" and
     "Add by username or website";
   - one Gemini call with **Google Search** grounding (`web_search=True`), asking for 8–12
     competitors with their official website and Instagram accounts, including regional or
     niche accounts (`pumaindia`, `pumafootball`);
   - Instagram links on the competitors' websites (the existing safe website reader);
   - accounts @mentioned in our own captions, and in the captions of competitors we follow.

   If the key can't use Google Search, the same call runs without it ("from the model").
3. **Nothing is shown that Meta didn't confirm.** Every username is read with Business Discovery
   using the owner's own token, at most 24 accounts per run. Accounts that don't exist, personal
   accounts, our own account, dismissed ones and accounts with no post in 90 days are dropped.
4. **Code, not the model, picks the official account and the numbers:**
   - Official account: the account the brand's website links to, or whose website is the brand's
     domain. Otherwise fan, reseller and copy pages are dropped and the biggest account wins.
   - Several official accounts: the one for the owner's market wins (`in_market`: name, bio,
     username, website domain).
   - Score 0–100: 60% closeness (embedding similarity of bio and captions to our profile, compared
     with the closest account found, plus market), 40% importance (size compared with ours,
     engagement rate, recent posts). Accounts less than half as close as the closest are dropped,
     except the owner's names and the 3–5 best-known brands of the category, which the model
     marks (`leader`): a big brand posts about more than one niche, so it can look less close
     than it is. Those are also kept when the list is cut to 10.
   - Label: "Direct rival" (up to 3× our followers) or "Leader to learn from" (more).
   - "Why suggested" lines: the model's reason plus the computed facts.
5. **The owner decides.** Suggestions (top 10) can be followed (at most 5) or dismissed.
   Dismissed accounts are never suggested again. The owner's own names are followed straight
   away. A new run replaces old suggestions and keeps followed ones.
6. **Little is kept.** Only the public profile numbers, a 300-character bio and the reasons are
   stored (`competitors` table). Captions are only read for scoring; the run's checkpoint is
   deleted when it ends.
7. **Who sees it:** owners manage competitors; editors can look at them (useful when writing);
   reviewers don't see them. The market defaults to the workspace timezone (Asia/Kolkata → India)
   and can be changed on the page.
8. **When it runs:** automatically when onboarding finishes (if Instagram is connected), and when
   the owner clicks "Find again".

## Meta limits
- Business Discovery needs `instagram_basic`, `instagram_manage_insights` and
  `pages_read_engagement` in the app's login configuration (plus `ads_read` or `ads_management`
  when the Page role comes through Business Manager). Without them Meta answers every account
  with error #10, and the run stops with that message. In development mode it works for tester
  accounts; going live needs App Review.
- Only Business and Creator accounts can be read. A competitor with a personal account can only
  be followed by its website.
- Like counts are missing when an account hides them; the engagement rate then uses comments only.

## Consequences
- A discovery run costs one grounded Gemini call (inside the free monthly search allowance for
  Gemini 3 and newer models on a paid key), one embedding batch and up to 25 free Business
  Discovery calls: well under $0.01 in tokens.
- Small or local brands get fewer web results, which is why the owner's own names and "Add" matter.
- Phase 2 (analysing followed competitors and turning it into content ideas, with an
  originality check) and phase 3 (weekly tracking) build on the `competitors` table.
