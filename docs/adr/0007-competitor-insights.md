# ADR 0007 — Competitor insights and post ideas

- Status: accepted
- Date: 2026-12-05
- Plan: `docs/plans/competitor-insights.md`
- Builds on: ADR 0006 (competitor discovery)

## Context
Once the owner follows competitors, they want to know what works for them and what to post
next. The risk is a tool that copies competitors or makes claims no post supports. Instagram's
Business Discovery already gives us each account's last posts with captions, like and comment
counts, format (reel, carousel, photo) and a link. Reels come without an image.

## Decision
1. **A `competitor_insights` LangGraph graph** (`app/ai/agents/insights.py`), run by the same
   runner and worker as the other agents:
   `load_insights → read_posts → measure_posts → describe_posts → suggest_ideas → save_insights`.
2. **Code does the numbers** (`app/modules/competitors/insights.py`): the last 25 posts of
   our account and of each followed competitor give posts a week, busiest days, the share of
   each format and its engagement compared with the account's average, engagement rate,
   hashtags, caption length, how often captions ask a question, and the top posts. The plain
   "gaps" (posting rhythm, best format, questions) are computed, not written by the model.
3. **The model describes and suggests:** one call per competitor, which sees the top posts'
   images (photos and carousels only), returns themes, hooks, offers, tone and look. One more
   call writes up to 8 ideas for our brand. Every point and idea must cite post numbers.
   Code then drops:
   - points and ideas whose posts don't exist;
   - ideas that name a competitor;
   - formats we can't make (only posts and carousels);
   - products we don't sell.

   The evidence text ("@x: a reel at 2.4× their usual engagement") is written by code from the
   real numbers.
4. **"Create post"** opens the Studio with the idea's brief, format, platform and product
   filled in. The idea is marked used once generation starts. "Not for us" hides it. A new
   analysis replaces unused ideas and keeps used ones.
5. **Originality check** (`app/ai/guardrails/originality.py`), in the writer's validation step
   and when an edited draft is saved:
   - error when a draft shares 8 words in a row with a stored competitor caption, or when 60%
     of its word triples come from one (a light rewording);
   - warning when it names a followed competitor or tags its handle.

   Plain word matching, so the result is the same every time and says what was copied.
6. **Little is kept:** the computed numbers, the model's points, the top 5 posts per competitor
   (caption cut to 500 characters, for the originality check) and the ideas. Captions are
   deleted after 30 days by a daily worker job (03:30). The page shows 140 characters.
7. **Who:** owners start an analysis. Editors see the insights and use ideas. Reviewers see
   neither (as with competitors). An analysis runs at most every 15 minutes, unless the
   followed competitors changed.

## Consequences
- An analysis costs up to 6 Gemini calls (5 competitors + 1) with up to 15 small images, and
  6 free Business Discovery calls.
- Reel-heavy accounts get no "look" description, because Instagram gives no image for reels.
- Weekly tracking (phase 3) can reuse the reports table and the measurement code.
