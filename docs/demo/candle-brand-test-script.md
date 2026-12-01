# Test script — "Ember & Wick" candle brand

> **Update 2026-12-01:** the demo accounts (demo@creatorflow.ai, ana@ and raj@violetatelier.studio) and the Violet Atelier / Northwind workspaces no longer exist. Use your own workspace and invite people for the editor and reviewer roles. The current end-to-end checklist is the crafty_k Manual Test Set.

A fictional brand for testing every screen quickly. Copy the values straight into the app.
Open the app at http://localhost:5173 in Chrome or Edge (not the in-app preview pane).

> **Real vs sample data (Phase 2).** Signup, login, workspaces, **Brand Studio → Profile & guardrails**
> and **Settings → Profile / Members** save to the real database. Every other screen still runs on
> built-in sample data (the "Violet Atelier" demo) until its phase is built. You can use those
> screens fully, but what you create there resets when you reload the page, and their lists will
> show the demo items, not candles.

---

## 1. Sign up (real)
Go to **Create an account**.

| Field | Value |
|---|---|
| Your name | `Aanya Mehta` |
| Email | `owner@emberandwick.test` |
| Password | any 8+ characters you'll remember (only for this local test) |
| Workspace name | `Ember & Wick` |

Expected: you land on Overview, signed in. Top-right switcher shows **Ember & Wick** (you're the owner).

**Quick error checks**
- Same email again → "An account with this email already exists".
- Password `abc` → "at least 8 characters" error, nothing sent.

---

## 2. Brand Studio → Profile & guardrails (real)
Sidebar → **Brand Studio**. Replace the fields:

**Brand identity**

| Field | Value |
|---|---|
| Brand / business name | `Ember & Wick` |
| What does your brand do? | `Hand-poured soy and coconut-wax candles made in small batches in Jaipur. We design sculpted pillar candles, scented jar candles and seasonal gift sets with fragrances inspired by Indian gardens, monsoon rain and festive sweets.` |
| Primary audience | `Home decor lovers 22-40, Gift buyers, Wellness and self-care enthusiasts, Small cafes and boutique hotels` |
| Primary platform | `Instagram` |
| Brand voice | `Friendly, confident and creative` |
| Call-to-action style | `Warm and inviting ("Light it up", "Find your scent", "Gift a glow")` |
| Emoji policy | `Light` |

**Brand knowledge & guardrails**

| Field | Value |
|---|---|
| Words and phrases to use | `hand-poured, small-batch, soy wax, clean-burning cotton wick, cozy, slow living, gifting, made in Jaipur` |
| Words to avoid | `cheap, chemical, toxic-free, best candle ever` |
| Claims to avoid | `cures anxiety, 100% smoke-free, guaranteed to last forever, aromatherapy treatment, non-toxic certified` |
| Hashtag policy | `3-5 hashtags: one brand tag #EmberAndWick plus relevant topic tags; never banned or spammy tags` |
| Brand guidelines / knowledge notes | `Speak like a friend who loves slow evenings at home. Describe scents with sensory, specific words (notes of jasmine, wet earth, cardamom). Always include a candle-safety reminder on posts about burning tips: trim wick to 5 mm, never leave a lit candle unattended, keep away from children and pets. Mention burn time as "approximately". Do not make health or therapeutic claims. Prices are in INR.` |

Click **Save brand profile** → toast "Saved · guidelines v2".

**Checks**
- Refresh the page (F5) → every value is still there.
- Save again after any small change → **v3** (each save is a new version).
- Clear the name and save → "Name is required"; nothing is saved.

---

## 3. Brand Studio → Knowledge (sample data)
Click the **Knowledge** tab → upload these files from `docs/demo/` (pick the type):

| File | Document type |
|---|---|
| `ember-and-wick-guidelines.md` | Guideline |
| `ember-and-wick-product-catalog.md` | Product |
| `ember-and-wick-faq.txt` | FAQ |

Expected: each moves uploaded → extracting → chunking → embedding → **ready** (simulated for now; Phase 3 makes it real).

**Ask brand memory box** — try: `what claims must we avoid?` and `how long does the jasmine candle burn?`
(For now the answers are sample text; in Phase 3 they come from the files you uploaded.)

**Error check:** try uploading an image (.png) → "Upload a PDF, DOCX, TXT or MD file".

---

## 4. AI Content Studio (sample data)
Sidebar → **AI Content Studio**. Run these briefs one at a time.

**Brief A — Instagram caption**
- What do you want to create? `Launch post for our new Monsoon Petrichor candle: notes of wet earth, vetiver and green tea, 45-hour approximate burn time, hand-poured soy wax, ₹1,299.`
- Format `Social media caption` · Platform `Instagram` · Tone `Storytelling` · Goal `Product promotion`

**Brief B — Carousel**
- `5 tips to make your candle burn evenly and last longer (trim the wick, first burn rule, avoid drafts, use a lid, stop at 1 cm of wax).`
- Format `Carousel outline` · Platform `Instagram` · Tone `Educational` · Goal `Engagement`

**Brief C — LinkedIn post**
- `Behind the scenes: how two friends turned a home candle hobby into a small-batch studio in Jaipur that now supplies 12 boutique cafes.`
- Format `LinkedIn post` (platform switches to LinkedIn) · Tone `Professional` · Goal `Brand awareness`

**Brief D — guardrail test (should be blocked)**
- `Calm Lavender is 100% smoke-free and guaranteed to work.`
- Any format. Expected: validation shows red "Risky claim" errors and **Send for review** stays disabled.
  (Today's checks are a fixed list — "100%", "guaranteed", "best in the world". Phase 4 checks your
  brand's own words/claims to avoid.)

For each draft, check: live agent steps appear → editable result → edit the hook → **Save draft**
→ **Open in editor** shows a new version → **Send for review**.

---

## 5. Content Calendar (sample data)
Click **＋ Add content**:

| Field | Value |
|---|---|
| Title | `Diwali gift set reveal` |
| Platform | `Instagram` |
| Format | `Carousel outline` |
| Date / time | a date later this week, `19:00` |

Then: drag an item to another day (time stays the same) · use **Move…** on an item · click an item to open the editor · switch weeks with ‹ › · filter by channel.

**Error check:** a date in the past → "Pick a time in the future".

---

## 6. Campaign Manager (sample data)
Click **＋ New campaign**:

| Step | Field | Value |
|---|---|---|
| 1 | Name | `Festive Glow — Diwali Collection` |
| 1 | Objective | `Sales / conversion` |
| 1 | Start / end | 1 Dec 2026 → 31 Dec 2026 |
| 1 | Channels | Instagram, Facebook |
| 2 | Audience & key message | `Gift buyers and families decorating for Diwali. Our hand-poured festive candles (Kesar Mithai, Diya Glow, Sandalwood Night) make homes feel warm and make thoughtful gifts — order by 20 Dec for delivery.` |

Expected: opens the campaign page with strategy pillars, content mix and 5 linked drafts.

**Error checks:** empty name; end date before start date; no channel ticked.

---

## 7. Approvals (sample data)
Approve one item · use **Request changes** with comment
`Add the candle-safety line and mention burn time is approximate.` · open one with **Review**.
Items with red errors can't be approved.

---

## 8. AI Analytics & AI Agents (sample data)
- Analytics: switch 7 / 30 / 90 days, expand **Based on …** on an insight, click **Create experiment**.
- Agents: open a run in **Run history** → step timeline with tokens and timings; open the failed run.

---

## 9. Settings
- **Profile (real):** change your name to `Aanya M.` → save → avatar initials update.
- **Members (real):** shows you as owner of Ember & Wick.
- Connected accounts / Usage: sample data.

---

## 10. Workspace isolation (real)
Sign out (avatar menu) → **Try the demo workspace** → you see Violet Atelier and Northwind, not
Ember & Wick. Sign back in as `owner@emberandwick.test` → only Ember & Wick.
