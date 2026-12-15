# Plan — Competitor discovery (phase 1 of competitor analysis)

- Status: phase 1 built (see ADR 0006)
- Date: 2026-12-04
- Builds on: the onboarding agent (`feature/onboarding-agent`, ADR 0005)

## Goal

After a brand or creator connects Instagram, CreatorFlow finds the competitors that matter most
and shows them as cards. The owner ticks the ones to follow, removes wrong ones and adds any
that were missed. Example: for **adidas India** it suggests **@pumaindia, @nike, @reebok…**
(the official accounts, for the right region). For a small brand like **crafty_k** it suggests
small Indian DIY craft-kit shops.

Phase 1 only finds and saves competitors. Analysing them and turning that into content ideas is
phase 2 (outlined at the end).

## Where candidates come from

Every source only produces **candidate usernames**. Nothing is shown until Meta confirms the
account (step 6).

| Source | What it gives | Priority |
|---|---|---|
| Owner's own names | New optional onboarding question "Who do your customers compare you with?" plus "Add by username" | Always shown first |
| Gemini + Google Search | Brands like this one, their official website and Instagram accounts, including regional ones | Main source |
| Gemini without search | Same, from the model's own knowledge | Fallback when grounding isn't available |
| Competitor websites | The `instagram.com/...` link on their site (the existing website reader already collects links) | Confirms the official account |
| Owner's own captions | Accounts @mentioned in their posts | Low, often partners rather than rivals |
| Snowball | Accounts that the picked competitors @mention or collaborate with | After the owner picks |

Not used: hashtag search (no usernames, needs extra Meta approval), Google Custom Search (closed
to new users), paid databases and scrapers (break the "official Instagram tools only" rule).

## The agent: `competitor_discovery` graph

A new LangGraph graph, run by the existing runner and worker like `brand_update`, so it gets
step recording, the Activity log, events and token accounting for free.

```
load_profile → gather_candidates → read_websites → verify → pick_official → score → store
```

1. **`load_profile`**: brand, guidelines, product names, the Instagram bio, and the **market**
   (country and language). The market comes from the onboarding answers, bio, website and the
   workspace timezone (`Asia/Kolkata` → India). The owner can change it on the page
   ("Looking in: India").
2. **`gather_candidates`**:
   - the owner's names;
   - one **Gemini call with Google Search** (`tools: [{google_search: {}}]`) asking for 10–15
     competitors: name, official website, Instagram username(s) including regional or
     category accounts (`@pumaindia`, `@pumafootball`), and why;
   - @mentions from the owner's own recent captions.
   If grounding fails or isn't allowed on the key, it falls back to the same call without search.
3. **`read_websites`**: for candidates with a website, read the home page with the existing safe
   reader and pick out `instagram.com/<name>` links. These confirm or add the official username.
4. **`verify`**: Meta **Business Discovery** for each username (at most 20 calls), through the
   owner's own token:
   `business_discovery.username(x){username,name,biography,website,followers_count,media_count,profile_picture_url,media.limit(12){caption,timestamp,like_count,comments_count,media_type}}`
   - Not found, a personal account or an error → dropped (or "can't be read" if the owner
     typed it).
   - The owner's own account → dropped.
   - No post in the last 90 days → dropped.
5. **`pick_official`** (code, not AI): one account per brand.
   - The account's website domain matches the brand's official domain → official.
   - Otherwise the account with the brand name and the most followers.
   - Fan, reseller and copy accounts are dropped. Signs: website on another domain, "fan",
     "store", "resale" in the name or bio, far fewer followers than the official account.
   - **Region and category:** among a brand's official accounts, prefer the one for the owner's
     market (`@pumaindia` for an India brand) or niche (`@pumafootball` for a football page).
6. **`score`** (code, not AI): 0 to 100, with the reasons kept for the card.
   - **Closeness**: embedding similarity between their bio and recent captions and our profile
     (the existing `gemini-embedding-001` embedder), same market, same language.
   - **Importance**: followers compared with ours, engagement rate
     ((likes + comments) ÷ followers over the 12 posts), posted in the last 30 days.
   - **Labels**: "Direct rival" (very close, 0.3–3× our size), "Leader to learn from" (very
     close, bigger, strong engagement). Loosely related accounts are dropped.
   - The top 10 are kept: owner's names first, then by score.
7. **`store`**: saves the suggestions. Captions are used for scoring and then thrown away.

Bios and captions go through `find_injection` when they're read, like onboarding.

## Data: migration `0013_competitors`

Table `competitors`:

| Column | Notes |
|---|---|
| id, workspace_id, brand_id | Unique on (brand_id, username) |
| username, name, website, profile_picture_url | From Business Discovery |
| followers, media_count, engagement_rate | Numbers at the last check |
| market | Market it was found for |
| label | `direct_rival` / `leader` / `owner_added` |
| score, reasons | 0–100 and the short reasons shown on the card |
| source | `owner`, `search`, `model`, `website`, `own_mentions`, `snowball` |
| status | `suggested`, `tracked`, `dismissed` (dismissed ones aren't suggested again) |
| run_id, added_by, created_at, checked_at | |

Captions and photos are not stored in phase 1.

## API (`/brands/{brand_id}/competitors`)

| Method | Path | Does |
|---|---|---|
| GET | `/` | Suggested and tracked competitors |
| POST | `/discover` | Starts a discovery run (202, returns the run id for live progress) |
| POST | `/` `{username}` or `{website}` | Adds one now: checks it with Business Discovery and returns the card or "can't be read" |
| PATCH | `/{id}` `{status}` | Track (at most 5) or dismiss |
| DELETE | `/{id}` | Removes a tracked competitor |

Who can do what: the owner manages competitors. Editors can view the list (useful when writing)
but can't change it. Reviewers don't see it. *(To confirm.)*

## Screens

- **Onboarding:** an optional field "Who do your customers compare you with? (Instagram names or
  websites)". After the owner says "Sounds like me", discovery starts in the background.
- **Home card:** "We found 9 brands like yours" → opens the Competitors page.
- **Competitors page** (new menu item): cards with picture, @username, followers, one-line bio,
  label, "Why suggested" (e.g. "Also sells beginner embroidery kits in India"), Track / Dismiss.
  An "Add by username or website" box, "Looking in: India" (editable), "Find again", and live
  progress while a run is going.

## Before building: setup in Meta

- Business Discovery needs **`instagram_manage_insights`** and **`pages_read_engagement`** added to the app's login
  configuration in the Meta dashboard (the owner does this), then reconnecting Instagram.
  Development mode works with the tester account; going live needs App Review.
- Google Search grounding needs a paid Gemini key (free up to 5,000 searches a month for Gemini
  3 and newer, then $14 per 1,000). Without it, the model-only fallback is used.
- To check early: whether Gemini 3.8 Flash accepts Google Search together with a JSON schema in
  one call. If not, it becomes two calls: a grounded search, then a cheap structured extraction.

## Tests

All with fakes (no Meta or Gemini calls, no cost):

- An adidas-style case: official @puma picked over `@puma_shoes_store`; `@pumaindia` picked for
  an India brand.
- Personal account and not-found username → dropped, or "can't be read" when added by hand.
- The owner's own account and inactive accounts are excluded.
- Scoring gives the right labels; dismissed accounts aren't suggested again; at most 5 tracked.
- Grounding failure → fallback without search.
- Injection text in a bio is dropped.
- Role checks: owner manages, editor views, reviewer sees nothing.
- Frontend: the cards, Track/Dismiss, add by username, the Home card, the onboarding field.

## Cost per discovery run

One grounded Gemini call (inside the free monthly search allowance), one embedding batch, up to
20 free Business Discovery calls. About $0.005–0.01 in model tokens.

## Build order

1. Business Discovery client function and the fake for tests.
2. Migration, model, schemas, API.
3. The graph and its nodes, with the scoring rules.
4. Onboarding field and the automatic run after onboarding.
5. Competitors page, Home card.
6. Tests, ADR 0006, then a live check with the tester account.

Branch: `feature/competitor-discovery`, started from `feature/onboarding-agent`.

## Later phases

- **Phase 2 — Analysis and ideas:** a report per tracked competitor (formats, posting rhythm,
  engagement by format, hooks, hashtags, product and price positioning), gaps compared with our
  brand, and 5–10 content ideas with evidence. "Create post" sends an idea to the existing
  writer. A new **originality check** rejects drafts too close to any competitor caption.
  Competitor facts and names never go into our posts.
- **Phase 3 — Weekly tracking:** a weekly refresh, trends ("moved to reels this month"), alerts
  for new products, and a comparison with our own Instagram numbers.
