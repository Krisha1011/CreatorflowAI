# Plan — Competitor insights and post ideas (phase 2 of competitor analysis)

- Status: built (ADR 0007)
- Date: 2026-12-05
- Builds on: competitor discovery (ADR 0006, `feature/competitor-discovery`)
- Branch: `feature/competitor-insights`

## Goal

Learn from what the competitors the owner follows post, and turn it into post ideas for **our**
brand: our voice, our products, never copied. "Create post" sends an idea to the existing writer.

## The agent: `competitor_insights` graph

Run by the same runner and worker as the other agents (Activity log, events, token budget).

```
load_insights → read_posts → measure_posts → describe_posts → suggest_ideas → save_insights
```

1. **`load_insights`**: the followed competitors (Instagram ones), our account, the brand profile,
   guidelines and product names. Fails with a clear message when nothing is followed or Instagram
   isn't connected.
2. **`read_posts`**: Business Discovery with the last **25 posts** of each followed competitor and
   of our own account (caption, format, likes, comments, date, link, image URL). Free calls.
3. **`measure_posts`** (code, exact):
   - posts a week, and the days they post;
   - format mix and how each format does: each post's engagement compared with that account's own
     average, so a 1.5M brand and a 20K brand compare fairly;
   - the top 3 posts by that relative engagement;
   - hashtags per post and the most used ones, caption length, how often captions ask a question.
4. **`describe_posts`**: one Gemini call per competitor (at most 5) with its captions and the
   images of its top 3 posts: themes, hooks of the best posts, tone, offers and launches, visual
   style. Every point names the posts it comes from; a point with no post behind it is dropped.
   Captions go through `find_injection` first.
5. **`suggest_ideas`**: one Gemini call with the analyses, our numbers and captions, our brand
   profile and products: 3–5 **gaps** ("they post 4 reels a week, you post 1"; "athlete stories
   are their best theme, you have none") and **6–8 ideas**, each with a title, format, hook, which
   of our products, a brief for the writer and the evidence. Ideas that name a competitor are
   dropped; product names must be ours.
6. **`save_insights`**: stores a report per account, each competitor's top 5 posts and the ideas.
   New ideas replace the previous run's unused ones.

About 6 model calls and a few image looks per run: under $0.03.

## Data: migration `0014_competitor_insights`

- `competitor_reports`: one per followed competitor plus one for our account (`competitor_id`
  null): `stats` (the numbers) and `insights` (themes, hooks… with post references; gaps on ours).
- `competitor_posts`: each competitor's top 5 posts: link, caption (≤ 500 characters), format,
  likes, comments, date, relative engagement. Used for the evidence links and the originality
  check. Captions older than 30 days are deleted.
- `content_ideas`: title, format, hook, brief, product, why and evidence, status
  (`new` / `used` / `dismissed`).

## Originality check (in the writer's validation step)

- **Error** when a draft shares a run of 8 or more words with a stored competitor caption, or
  is very close to one overall (word-shingle overlap): "This copies a post by @x. Rewrite it in
  your own words."
- **Warning** when a draft names a competitor or tags its handle.
- Competitor images are never used as references for our images.

## API

| Method | Path | Who | Does |
|---|---|---|---|
| GET | `/brands/{id}/competitors/insights` | owner, editor | Reports, top posts, gaps, ideas, the latest run |
| POST | `/brands/{id}/competitors/analyse` | owner | Starts a run (202); one at a time, not again within 15 minutes |
| PATCH | `/brands/{id}/competitors/ideas/{idea}` | owner, editor | `used`, `dismissed` or back to `new` |

The page says when the followed list changed since the last analysis ("Analyse again").

## Screens (Competitors page)

- **Insights** on each followed competitor: posts a week, best format, themes, hooks, top posts
  (links to Instagram).
- **"What they do that you don't"**: the gaps.
- **Post ideas**: cards with the evidence, **Create post** (opens Create with the brief, format
  and product filled in; the idea is marked used) and **Not for us**.
- A Home card when there are new ideas.

## Rules

Only public data through Meta's official API, for analysis. Competitor posts and images are never
republished; competitor names never go into our posts.

## Later (phase 3)

Weekly refresh, trends over time, alerts for new products.
