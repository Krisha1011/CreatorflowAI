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
   `load_insights → read_posts → measure_posts → describe_posts → find_moves → suggest_ideas
   → write_drafts → save_insights` (moves and ready-made posts were added later, see below).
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

## Update (2026-12-05): moves, ready-made posts, weekly check, a visual page
Owners found the first page too long to read and wanted to see what competitors *do*, not
only what they post.

8. **Moves** (`find_moves` step): signings, sponsorships, collaborations, launches,
   campaigns, events, store openings and offers from the last 6 months, each with "your
   move" (what our brand could do). Two calls, because Gemini returns no Google sources
   when the answer is forced into JSON:
   - a plain question with Google Search ("what did these brands do lately, in this
     market?"). Code keeps only the sentences Google backs (grounding supports), numbered,
     each with its links and the brand heading it was written under;
   - a second call, without search, turns those numbered facts and the competitors' posts
     into moves. Each move cites fact numbers or a post number.

   Code keeps a move only when it cites a real post, or real facts that say what the move
   says (at least 30% of its words). Moves older than 270 days are dropped. The facts'
   links are shown. If the search fails, moves still come from the posts.
9. **Ready-made posts** (`write_drafts` step): the writer (same prompts, guardrails and one
   rewrite) writes the best 3 ideas as finished posts, checked for originality against all
   the captions read. They are stored on the idea, **not** as content: Content, the calendar
   and approvals never see them. "Use this post" creates the draft (checked again), starts
   its image and opens it in the editor, where it is sent for approval as usual. Images are
   only made for picked posts.
10. **Weekly check:** a daily worker job (04:00) starts an analysis for every brand whose
   last one is 7 days old (or never ran), and tells owners and editors when it's ready.
   A run that failed is not retried the same day.
11. **Pictures:** Business Discovery gives Reels a cover (`thumbnail_url`). Small copies of
   each competitor's top 5 posts are kept in our storage (served by signed links, deleted
   with the captions after 30 days), so the page shows a grid of their best posts. The
   model now also sees Reel covers.
12. **The page** leads with headline numbers, then the ready-made posts, moves, two charts
   (engagement by format; posts a week, you included; each with a table view) and the
   best-posts grid. Gaps and the per-competitor details come last, folded.

Cost per analysis: up to 14 model calls (5 describe, 2 for moves, 1 ideas, 3 posts and up to 3
rewrites), well inside the 25-call budget. The search uses the free monthly grounding
allowance.

## Update (2026-12-07): review fixes
A code review of the phase found these gaps; all are fixed:

13. **Pictures:** for a Reel, `media_url` is the video, so only `thumbnail_url` (its cover)
    is used as its picture; photos and carousels use `media_url`. Pictures no post refers to
    any more (a run that stopped halfway) are deleted by the daily purge after 6 hours.
14. **Little is kept, also on failure:** a failed analysis forgets its checkpoint (which held
    the captions). The daily purge also blanks the captions kept in old reports.
15. **One run at a time:** "Analyse" (and "Find again" for discovery) takes a Postgres
    advisory lock per brand before checking for a running run, so two clicks start one run.
    The weekly job takes the same lock, and allows 12 hours of slack so a brand analysed
    just under 7 days ago isn't skipped for a day.
16. **Waiting:** "stale" compares with the last *completed* run. A failed run only makes the
    owner wait 15 minutes if it spent model calls; the button turns back on by itself when
    the wait is over.
17. **Activity log:** reviewers don't see competitor runs in the agent runs list or their
    events (404), as with the competitor pages.
18. **Ideas:** a product counts only when the name matches one of ours as whole words
    ("Bag" is not "Bagel set"). Ideas naming a product we don't sell are dropped.
    A ready-made post whose hook is blank is titled after the idea.
19. **Hidden likes:** when an account hides likes on any post, its posts are compared on
    comments alone, and its engagement rate uses comments only.
20. **Untrusted names:** a competitor's name or bio that carries instructions is left out of
    the prompts (its username is used instead), like captions.
21. **Originality in any script:** words are split by Unicode letter classes (Hindi, CJK and
    accented text included), text is NFKC-folded, and `#brand` counts as naming the brand.
22. **Google's terms:** grounding links (`vertexaisearch.cloud.google.com` redirects that
    expire) are resolved to the page they lead to, reading only the redirect. Google's
    "Search suggestions" are shown under the moves when a move came from its news, as
    Google's own HTML in a sandboxed frame (no scripts; links open a new tab).
23. **Publishing:** the scheduled publisher saves each post in its own transaction as soon
    as it is out, so a crash later in a batch can't post an earlier one twice.

## Update (2026-12-07): ideas only, charts first, less reading
Owners didn't read the long analysis text, didn't understand the format chart, and didn't
want posts written for them before they picked an idea.

24. **No ready-made posts.** The `write_drafts` step, the `/ideas/{id}/use` endpoint and the
    `draft` field on ideas are gone (point 9 is replaced). An analysis now ends with
    suggested post ideas; "Create post" takes one to the Studio, where the post is written,
    checked and sent for approval as usual. This saves up to 6 model calls per analysis
    (now up to 8). The `content_ideas.draft` column stays, unused.
25. **The page** (replaces point 12): the followed accounts fold into one row of avatars
    and names (open it to see each card and unfollow), and the two charts come right
    under it. "What works for them" is a grid of bubbles, one line per account (you
    last) and one column per kind of post: each bubble shows "1.8×" against the account's
    own average post, grows with it, and the winner is green with a trophy. A headline says
    which kind wins most ("Reels win for 3 of 4 competitors"); tapping a bubble says it in
    words underneath ("Reels: 1.8× the likes & comments of their average post (12 of 25
    posts)"). The numbers come from the last 25 posts. Then come short
    takeaway tiles, the suggested posts as cards, moves, best posts, gaps as tiles, and
    each competitor's details as stat tiles and chips instead of paragraphs.
26. The weekly notification says how many post ideas are ready and links to them.
27. **The top boxes** each ask a question ("What works best", "How often to post", "How many
    followers react", "What they did lately"), answer it big and say in one sentence what
    that means. They use the *typical* competitor (the median), because one account posting
    16 times a week or with 3.6% engagement made the averages misleading. Engagement is
    said in people ("1 in 1,000 followers like or comment"). Each box says how we compare
    (green when on par, amber when behind) only once we have 3 or more posts; before that,
    one line under the boxes says so.
28. **Moves** are grouped into one card per brand (most moves first), folded to its picture,
    name, number of moves and latest move. Opening it shows each move newest first on a small
    timeline, with "Your move" and its sources.
29. **Their best posts** show one brand at a time (picked from chips): big picture cards
    ranked 1–3, each with how many times their average post it got, likes, comments, kind
    and age. The "What they do that you don't" list is no longer shown (gaps are still
    worked out, and the posting and engagement boxes cover the main ones).
30. **Suggested posts** show a preview of how each could look on Instagram, in the brand's
    colours: the handle, the opening line on the picture (with the product and, for a
    carousel, its slides), and the start of the caption. Nothing is generated for it. The
    competitor posts it comes from show under "Inspired by", with their picture where kept.
31. **Google's Search suggestions are no longer shown**, at the owner's request. Google's
    terms ask for them wherever its search grounded the answer, as the moves are; the HTML
    is still stored, so showing them again is a one-line change. Point 22's display part is
    replaced.
32. **Layout:** the Analyse bar (when it last ran, Analyse again) sits right under "Looking
    in". Suggested posts fold behind a "See N post ideas" button (open when reached from
    Home's #ideas link). Each competitor at a glance is a profile card folded to its picture,
    name, followers and a one-line summary; opening it shows the four numbers, topics as
    chips that wrap, and how captions start and offers as short lines.
33. **Adding brands:** an "Add a brand" button sits beside Analyse (or, before any are
    followed, in a short bar under "Looking in"). It opens a window to add one by Instagram
    username or website, follow one of the other suggestions, or undo a dismiss. Once at
    least one brand is followed, the Suggestions list and the Dismissed list leave the
    bottom of the page; they live in that window.
34. **One card per competitor:** "What they are doing" and "Each competitor at a glance"
    are merged into "Your competitors". Each card is folded to its picture, name,
    followers and a summary ("3.6 posts a week · Reels work best · 2 moves"); opening it
    shows the four numbers, up to 4 topics, and its moves newest first with "Your move"
    and the source. How captions start, offers, style, hashtags and the move details are
    no longer shown. Your own card comes last with your numbers.
