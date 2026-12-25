# ADR 0001 — MVP scope

- Status: accepted
- Date: 2026-11-24

> **Update, 2026-12-25:** CreatorFlow is for **Instagram only**: captions, carousels and reels.
> LinkedIn, Facebook and YouTube, and the formats made for them, were removed from the app and
> the API (migration 0028).

## Context
The build plan gives the MVP 28 days. The prototype offers 6 formats and 5 platforms, and building all of them would not fit.

## Decision
The MVP supports **Instagram caption, Instagram carousel outline and LinkedIn post**.
Video script, blog outline, YouTube and Facebook are Stretch work.

Formats are added in this order: Instagram caption + LinkedIn post (Phase 4), then carousel outline, then short video script if there's time.

## Consequences
- Format/channel enums include the Stretch values, so they can be switched on later without a migration, but the UI shows only the MVP ones.
- Each format has its own Pydantic output schema (see Phase 4).
