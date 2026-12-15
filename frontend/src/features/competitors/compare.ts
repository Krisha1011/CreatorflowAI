/** The numbers on the Compare page and the overview table, worded for someone who has never
 * run an Instagram account. Measured in code only. */
import {
  CalendarDays,
  Camera,
  Clapperboard,
  GalleryHorizontal,
  Heart,
  Users,
  Video,
  type LucideIcon,
} from 'lucide-react'
import type { AccountStats, CompetitorInsight } from '@/lib/types'
import { formatCompact, formatDate, formatRelative } from '@/lib/format'
import { FORMAT_NAME } from './takeaways'

export const FORMATS = ['reel', 'carousel', 'photo', 'video'] as const
export type Format = (typeof FORMATS)[number]

export const FORMAT_ICON: Record<Format, LucideIcon> = {
  reel: Clapperboard,
  carousel: GalleryHorizontal,
  photo: Camera,
  video: Video,
}
export const METRIC_ICON: Record<Metric['id'], LucideIcon> = {
  followers: Users,
  rhythm: CalendarDays,
  engagement: Heart,
}
export type TopPost = AccountStats['top'][number]
/** Who is ahead on a number; null when there's nothing to compare. */
export type Side = 'them' | 'you' | 'even' | null

export const formatName = (f: string) => FORMAT_NAME[f] ?? f
/** "reel" for "Reels": one of a kind. */
export const formatOne = (f: string) => formatName(f).replace(/s$/, '').toLowerCase()

/** Higher wins, unless the two are within 5% of each other. */
export function ahead(them: number | null | undefined, you: number | null | undefined): Side {
  if (them == null || you == null) return null
  const hi = Math.max(them, you)
  const lo = Math.min(them, you)
  if (hi === 0 || lo / hi >= 0.95) return 'even'
  return them > you ? 'them' : 'you'
}

/** A number where more is better, with what it means in a few plain words. */
export interface Metric {
  id: 'followers' | 'rhythm' | 'engagement'
  label: string
  meaning: string
  get: (s: AccountStats) => number | null
  show: (n: number | null) => string
}

export const METRICS: Metric[] = [
  {
    id: 'followers',
    label: 'Followers',
    meaning: 'People who see their posts',
    get: (s) => s.followers,
    show: (n) => (n == null ? '—' : formatCompact(n)),
  },
  {
    id: 'rhythm',
    label: 'Posts a week',
    meaning: 'How often they post',
    get: (s) => s.posts_per_week,
    // Whole posts: "4", never "4.5"; under one a week says so.
    show: (n) => (n == null ? '—' : n > 0 && n < 0.5 ? 'Under 1' : `${Math.round(n)}`),
  },
  {
    id: 'engagement',
    label: 'Fans who react',
    meaning: 'How many of every 100 followers like or comment on a post',
    get: (s) => s.engagement_rate,
    show: (n) => (n == null ? '—' : per100(n)),
  },
]

/** How many of the numbers each side leads. */
export function score(t: AccountStats, y: AccountStats | null) {
  const sides = y ? METRICS.map((m) => ahead(m.get(t), m.get(y))).filter(Boolean) : []
  return {
    them: sides.filter((s) => s === 'them').length,
    you: sides.filter((s) => s === 'you').length,
    of: sides.length,
  }
}

/** Each format's best post: the one that did best against the account's usual post. */
export function bestByFormat(top: TopPost[]): Partial<Record<Format, TopPost>> {
  const out: Partial<Record<Format, TopPost>> = {}
  for (const p of top) {
    const f = p.format as Format
    if (!out[f] || p.relative > out[f]!.relative) out[f] = p
  }
  return out
}

/** "3 in 100", "0.4 in 100": how many of every 100 followers like or comment on a post. One
 * scale for every brand, so a big brand and a small one read side by side. */
export function per100(rate: number) {
  const n = rate * 100
  const shown = n >= 10 ? Math.round(n) : Math.round(n * 10) / 10
  return n > 0 && shown === 0 ? 'Under 0.1 in 100' : `${shown} in 100`
}

/** Who is ahead, in plain sentences: "Puma is ahead on followers. You’re level on posts a
 * week and fans who react." '' when there's nothing of ours to compare. */
export function leadWords(t: AccountStats, y: AccountStats | null, name: string) {
  if (!y) return ''
  const on = (side: Side) =>
    METRICS.filter((m) => ahead(m.get(t), m.get(y)) === side).map((m) => m.label.toLowerCase())
  const list = (xs: string[]) =>
    xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : (xs[0] ?? '')
  const them = on('them')
  const you = on('you')
  const even = on('even')
  const out: string[] = []
  if (them.length) out.push(`${name} is ahead on ${list(them)}.`)
  if (you.length) out.push(`You’re ahead on ${list(you)}.`)
  if (even.length)
    out.push(
      even.length === METRICS.length
        ? 'You’re level on all of them.'
        : `You’re level on ${list(even)}.`,
    )
  return out.join(' ')
}

// ---------------- kinds of post and single posts, in plain words ----------------
/** One name for each kind of post, the one Instagram uses, everywhere on the page. */
export const KIND: Record<Format, { label: string; many: string }> = {
  reel: { label: 'Reel', many: 'reels' },
  video: { label: 'Video', many: 'videos' },
  carousel: { label: 'Carousel', many: 'carousels' },
  photo: { label: 'Photo', many: 'photos' },
}
export const kindOf = (f: string) => KIND[f as Format] ?? KIND.photo

/** How a post, or a kind of post, did against the account's average post, in words: `short`
 * for a badge ("almost 2×"), `full` for a sentence ("almost 2× the likes and comments of
 * their average post"). The lift is measured on likes and comments together, as the analysis
 * does. One way of saying it everywhere, so two numbers never disagree. */
export function likesVs(rel: number, avg = 'their average post') {
  const pct = Math.round(Math.abs(rel - 1) * 100)
  const what = 'likes and comments'
  if (rel >= 1.95) {
    const x = rel >= 4 ? Math.round(rel) : Math.round(rel * 2) / 2
    return { short: `${x}×`, full: `${x}× the ${what} of ${avg}` }
  }
  if (rel >= 1.7) return { short: 'almost 2×', full: `almost 2× the ${what} of ${avg}` }
  if (rel >= 1.05) return { short: `${pct}% more`, full: `${pct}% more ${what} than ${avg}` }
  if (rel > 0.95) return { short: 'the same', full: `about the same ${what} as ${avg}` }
  return { short: `${pct}% fewer`, full: `${pct}% fewer ${what} than ${avg}` }
}

/** A caption's first sentence, 12 words at most: a title for a post the analysis hasn't
 * summed up (older analyses). */
export function firstWords(caption: string, words = 12) {
  const first = caption.trim().split(/(?<=[.!?])\s+/)[0] ?? ''
  const w = first.split(/\s+/).filter(Boolean)
  return w.length > words ? `${w.slice(0, words).join(' ')}…` : w.join(' ')
}

/** "2 days ago" from Instagram's time ("2026-12-08T10:00:00+0000"); '' if unreadable. */
export function postedAgo(ts: string | null | undefined, now = new Date()) {
  if (!ts) return ''
  const d = new Date(ts.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
  return Number.isNaN(d.getTime()) ? '' : formatRelative(d.toISOString(), now)
}

/** Their product post next to ours, from the analysis. */
export type VsYou = NonNullable<CompetitorInsight['vs_you']>

// ---------------- kinds of post, grouped as the pages show them ----------------
/** The kinds of post by Instagram's names, used on both pages, with a plain hint for each.
 * Videos count with reels. */
export const KINDS: {
  id: 'video' | 'carousel' | 'photo'
  formats: Format[]
  label: string
  hint: string
  one: string
}[] = [
  {
    id: 'video',
    formats: ['reel', 'video'],
    label: 'Reels',
    hint: 'Short videos',
    one: 'reel',
  },
  {
    id: 'carousel',
    formats: ['carousel'],
    label: 'Carousels',
    hint: 'Posts you swipe through',
    one: 'carousel',
  },
  {
    id: 'photo',
    formats: ['photo'],
    label: 'Photos',
    hint: 'One picture',
    one: 'photo',
  },
]
export type KindId = (typeof KINDS)[number]['id']
export const kindGroup = (f: string | null | undefined) =>
  f ? KINDS.find((k) => k.formats.includes(f as Format)) : undefined

/** "once a week", "4 times a week", "less than once a week". */
export function perWeek(n: number) {
  if (n < 0.5) return 'less than once a week'
  const r = Math.round(n)
  return r === 1 ? 'once a week' : `${r} times a week`
}

/** One line of the overview: something measured, and what to try because of it. */
export interface Glance {
  id: 'kind' | 'rhythm' | 'reactions'
  fact: string
  tip: string
}

/** The overview's few lines, worked out from the numbers we measured (nothing guessed): the
 * kind of post that works for most of the brands you follow, how often they post against
 * you, and whether their followers react more than yours. */
export function glance(rivals: { name: string; s: AccountStats }[], you: AccountStats | null) {
  const out: Glance[] = []
  const n = rivals.length
  if (!n) return out
  const one = n === 1 ? rivals[0]!.name : ''

  // The kind of post that works best for most of them.
  const wins = new Map<KindId, number>()
  for (const r of rivals) {
    const k = kindGroup(r.s.best_format)
    if (k) wins.set(k.id, (wins.get(k.id) ?? 0) + 1)
  }
  const [topId, count] = [...wins].sort((a, b) => b[1] - a[1])[0] ?? []
  const top = KINDS.find((k) => k.id === topId)
  if (top && count) {
    const mine = kindGroup(you?.best_format)
    out.push({
      id: 'kind',
      fact: one
        ? `${top.label} work best for ${one}.`
        : count === n
          ? `${top.label} work best for all ${n} brands you follow.`
          : `${top.label} work best for ${count} of the ${n} brands you follow.`,
      tip:
        mine?.id === top.id
          ? 'They work best for you too. Keep posting them.'
          : `Try a few ${top.label.toLowerCase()} this week.`,
    })
  }

  // How often they post (the middle one of them), next to you.
  const rates = rivals
    .map((r) => r.s.posts_per_week)
    .filter((x): x is number => x != null)
    .sort((a, b) => a - b)
  if (rates.length) {
    const h = rates.length / 2
    const mid = rates.length % 2 ? rates[Math.floor(h)]! : (rates[h - 1]! + rates[h]!) / 2
    const yours = you?.posts_per_week ?? null
    const side = ahead(mid, yours)
    const them = `${one ? `${one} posts` : 'They post'} about ${perWeek(mid)}.`
    // Under two weeks of your posts: a weekly rate would mislead, so say what you posted.
    const span = you && yours != null ? postsSpan(you.posts, yours) : ''
    if (span.endsWith('days')) {
      out.push({
        id: 'rhythm',
        fact: `${them} You’ve posted ${you!.posts} times in ${span}.`,
        tip: 'Keep a steady rhythm. We compare it once you’ve posted for a few weeks.',
      })
    } else {
      out.push({
        id: 'rhythm',
        fact: `${them}${yours == null ? '' : ` You post ${perWeek(yours)}.`}`,
        tip:
          side === 'them'
            ? 'Try adding one more post a week.'
            : side === 'you'
              ? 'You post more often. Keep it steady.'
              : side === 'even'
                ? 'You keep up with them.'
                : '',
      })
    }
  }

  // Whether their followers react more than yours.
  const y = you?.engagement_rate
  if (y != null) {
    const rated = rivals.filter((r) => r.s.engagement_rate != null)
    const more = rated.filter((r) => ahead(r.s.engagement_rate, y) === 'them')
    if (rated.length) {
      out.push({
        id: 'reactions',
        fact: !more.length
          ? `Your followers react as much as theirs, or more (${per100(y)}).`
          : rated.length === 1
            ? `More of ${rated[0]!.name}’s followers react: ${per100(rated[0]!.s.engagement_rate!)}, against ${per100(y)} for you.`
            : more.length === rated.length
              ? `All ${rated.length} brands get more of their followers to react than you do.`
              : `${more.length} of the ${rated.length} brands get more of their followers to react than you do.`,
        tip: more.length
          ? 'Compare shows which of their posts people react to.'
          : 'Keep doing what gets people talking.',
      })
    }
  }
  return out
}

// ---------------- single posts, for the side by side and the best content ----------------
/** An account's posts we kept: its best and its newest, each once. */
export function postsOf(s: AccountStats): TopPost[] {
  const seen = new Set<number>()
  return [...s.top, ...(s.recent ?? [])].filter((p) => !seen.has(p.n) && !!seen.add(p.n))
}

/** How many followers liked or commented on one post, as a share of all of them; null, with
 * the reason, when it can't be worked out (never shown as zero). */
export function postRate(p: TopPost, followers: number | null | undefined) {
  if (p.likes == null) return { value: null, why: 'Likes are hidden on this post' }
  if (followers === 0)
    return { value: null, why: 'No followers yet, so there’s nothing to count from' }
  if (!followers) return { value: null, why: 'The follower count isn’t available' }
  return { value: (p.likes + p.comments) / followers, why: '' }
}

/** "8 Dec 2026" from Instagram's time ("2026-12-08T10:00:00+0000"); '' if unreadable. */
export function postedOn(ts: string | null | undefined) {
  if (!ts) return ''
  const d = new Date(ts.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
  return Number.isNaN(d.getTime()) ? '' : formatDate(d.toISOString())
}

/** Roughly how far back an account's last posts go, from how often it posts: "5 weeks". ''
 * when it can't be told. */
export function postsSpan(posts: number, perWeekRate: number | null | undefined) {
  if (posts < 2 || !perWeekRate || perWeekRate === posts) return ''
  const days = (7 * (posts - 1)) / perWeekRate
  if (days < 14) return `${Math.max(1, Math.round(days))} days`
  if (days < 60) return `${Math.round(days / 7)} weeks`
  return `${Math.round(days / 30.4)} months`
}

/** "From their last 25 posts, over about 5 weeks · Updated 2 hours ago". */
export function fromLine(t: AccountStats, analysedAt: string | null, now = new Date()) {
  const span = postsSpan(t.posts, t.posts_per_week)
  const from = `From their last ${t.posts} post${t.posts === 1 ? '' : 's'}${span ? `, over about ${span}` : ''}`
  return analysedAt ? `${from} · Updated ${formatRelative(analysedAt, now)}` : from
}

/** Their post and one of yours of the same kind (a reel with a reel): `prefer` first if
 * given, then their best posts. Yours is undefined when you have none of a kind they post. */
export function matchPosts(
  theirs: TopPost[],
  mine: TopPost[],
  prefer?: TopPost,
): [TopPost | undefined, TopPost | undefined] {
  const best = (xs: TopPost[]) => [...xs].sort((a, b) => b.relative - a.relative)
  const order = prefer ? [prefer, ...best(theirs).filter((p) => p !== prefer)] : best(theirs)
  const yours = best(mine)
  for (const t of order) {
    const m = yours.find((p) => kindGroup(p.format)?.id === kindGroup(t.format)?.id)
    if (m) return [t, m]
  }
  return [order[0], undefined]
}

/** Photos and carousels: the side by side compares a picture with a picture, never a reel. */
export const isStill = (p: TopPost) => p.format === 'photo' || p.format === 'carousel'

/** Their post and one of yours for the side by side, photos and carousels only: the same
 * kind first (a photo with a photo), else your best photo or carousel. */
export function matchStills(
  theirs: TopPost[],
  mine: TopPost[],
  prefer?: TopPost,
): [TopPost | undefined, TopPost | undefined] {
  const t = theirs.filter(isStill)
  const m = mine.filter(isStill)
  const [a, b] = matchPosts(t, m, prefer && isStill(prefer) ? prefer : undefined)
  if (!a) return [undefined, undefined]
  return [a, b ?? [...m].sort((x, y) => y.relative - x.relative)[0]]
}

/** "Almost 2× the likes…" from "almost 2× the likes…". */
export const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** "show someone…" from "Show someone…", for the middle of a sentence ("TV" stays). */
export const lowerFirst = (s: string) =>
  /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s

// ---------------- emoji for "What works for them" ----------------
/** One emoji per kind of post. */
export const KIND_EMOJI: Record<KindId, string> = { video: '🎬', carousel: '🗂️', photo: '📸' }

/** Their best post of one kind among the posts we read (their last ones): the most likes and
 * comments against their average post, the newest when two tie. */
export function bestOfKind(s: AccountStats, id: KindId): TopPost | undefined {
  const k = KINDS.find((x) => x.id === id)
  return postsOf(s)
    .filter((p) => !!k?.formats.includes(p.format as Format))
    .sort(
      (a, b) => b.relative - a.relative || (b.timestamp ?? '').localeCompare(a.timestamp ?? ''),
    )[0]
}

// First match wins: the more telling words come first ("Pink Friday sales" is shopping, not
// pink; "under-eye blush" is blush, not eyes).
const TOPIC_EMOJI: [RegExp, string][] = [
  [/\b(sales?|discounts?|deals?|hauls?|shopping|store|retail)\b/i, '🛍️'],
  [/\b(wedding|bridal|brides?|shaadi)\b/i, '💍'],
  [/\b(festive|festival|diwali|holi|party|parties|celebrat\w*)\b/i, '🎉'],
  [/\b(celebrit\w*|influencers?|ambassadors?|stars?|creators?)\b/i, '⭐'],
  [/\b(memes?|humou?r|funny|jokes?|cats?)\b/i, '😂'],
  [/\b(concerts?|music|dance|dancing)\b/i, '🎤'],
  [/\b(office|work|desk|commute)\b/i, '💼'],
  [/\blip/i, '💄'],
  [/\b(blush\w*|cheeks?)\b/i, '🌸'],
  [/\b(eye\w*|kajal|kohl|mascara|lash\w*|brows?)|liner/i, '👁️'],
  [/\b(trend\w*|viral|pop culture)\b/i, '🔥'],
  [/\b(skin|base|foundations?|tints?|primers?|serums?|sprays?|dewy|glow)\b/i, '✨'],
  [/\b(swatch\w*|shades?|colou?rs?|palettes?)\b/i, '🎨'],
  [/\b(tutorials?|how-to|how to|hacks?|tips?|routines?|steps?|guides?)\b/i, '🎓'],
  [/\b(launch\w*|re-launch\w*|new|drops?|announce\w*|restock\w*)\b/i, '🚀'],
  [/\b(behind|making|made|process|studio)\b/i, '🎬'],
  [/\b(shoes?|sneakers?|running|runners?)\b/i, '👟'],
  [/\b(toys?|crochet|plush\w*)\b/i, '🧸'],
  [/\b(food|cakes?|bak\w*|recipes?)\b/i, '🍰'],
  [/\b(customers?|reviews?|testimonials?)\b/i, '💬'],
]
/** An emoji for a topic they post about, from its words; ✨ when none fits. */
export const topicEmoji = (text: string) => TOPIC_EMOJI.find(([re]) => re.test(text))?.[1] ?? '✨'

// ---------------- what works, for them and for you ----------------
/** Each kind an account posts, with how it does against its average post (videos and reels
 * together, weighted by how many of each) and its best post, best kind first. */
export function kindRows(t: AccountStats) {
  const best = bestByFormat(t.top)
  return KINDS.map((k) => {
    const stats = k.formats.map((f) => t.formats[f]).filter((s) => !!s && s.count > 0)
    const count = stats.reduce((n, s) => n + s!.count, 0)
    const post = k.formats
      .map((f) => best[f])
      .filter((p): p is TopPost => !!p)
      .sort((a, b) => b.relative - a.relative)[0]
    return {
      ...k,
      count,
      share: stats.reduce((n, s) => n + s!.share, 0),
      relative: count ? stats.reduce((n, s) => n + s!.relative * s!.count, 0) / count : 0,
      post,
    }
  })
    .filter((r) => r.count > 0)
    .sort((a, b) => b.relative - a.relative)
}
export type KindRow = ReturnType<typeof kindRows>[number]

/** The kind of post that does best for an account, only when its posts show one: two or more
 * posts of it, with clearly more likes and comments than the account's average post. Else
 * why not, in plain words. `flat`: its posts have had no likes or comments at all, so every
 * kind scores the same and none may be called better. */
export function bestKind(
  s: AccountStats | null | undefined,
  you = false,
): { row: KindRow | null; why: string; flat: boolean } {
  const no = (why: string, flat = false) => ({ row: null, why, flat })
  if (!s || !s.posts) {
    return no(you ? 'We haven’t read any posts of yours yet.' : 'We haven’t read their posts yet.')
  }
  const seen = postsOf(s)
  const shown = seen.filter((p) => p.likes !== null)
  if (shown.length && seen.every((p) => (p.likes ?? 0) + p.comments === 0)) {
    const n = s.posts
    return no(
      `${you ? 'Your' : 'Their'} ${n} post${n === 1 ? ' hasn’t' : 's haven’t'} had likes or comments yet.`,
      true,
    )
  }
  const rows = kindRows(s)
  if (rows.length === 1) {
    return no(`${you ? 'You’ve' : 'They’ve'} only posted ${rows[0]!.label.toLowerCase()} so far.`)
  }
  const top = rows.filter((r) => r.count >= 2)[0]
  if (!top) return no('There aren’t two posts of any one kind yet.')
  if (top.relative < 1.05) return no('Every kind of post does about the same so far.')
  return { row: top, why: '', flat: false }
}

/** The kind of post an account posts most: "photos (4 of 6)". '' with none. */
export function mostPosted(s: AccountStats | null | undefined) {
  const top = topKind(s)
  return top && s ? `${top.label.toLowerCase()} (${top.count} of ${s.posts})` : ''
}

/** The kind of post an account posts most, or undefined with none. */
function topKind(s: AccountStats | null | undefined) {
  return s ? [...kindRows(s)].sort((a, b) => b.count - a.count)[0] : undefined
}

/** What you post and how often, read from your posts alone, for when likes and comments
 * can't show what works for you yet: "Mostly photos (4 of 6), about 9 times a week." */
export function yourMix(y: AccountStats | null | undefined) {
  const top = topKind(y)
  if (!y || !top) return ''
  const kind =
    top.count === y.posts
      ? `Only ${top.label.toLowerCase()} (${top.count})`
      : `Mostly ${top.label.toLowerCase()} (${top.count} of ${y.posts})`
  const n = y.posts_per_week
  const often = n == null ? '' : n < 0.5 ? `, ${perWeek(n)}` : `, about ${perWeek(n)}`
  return `${kind}${often}.`
}

/** The page's key takeaway, from the measured numbers only: what works for them, what works
 * for you (or, while your likes can't tell yet, what you post most), the next step in a few
 * words, and why it matters, each in one sentence.
 * What to show in that post is the side by side's job, so it isn't repeated here. */
export function takeaway(name: string, t: AccountStats, y: AccountStats | null) {
  const them = bestKind(t)
  const you = bestKind(y, true)
  const T = them.row
  const M = you.row
  const same = !!T && !!M && T.id === M.id
  const many = (k: KindRow) => k.label.toLowerCase()
  // Without a best kind of your own: what you post most, and how many of theirs you've made.
  const most = topKind(y)
  const mostly = most && y ? (most.count === y.posts ? 'only' : 'mostly') : ''
  const tried = T && y ? (kindRows(y).find((r) => r.id === T.id)?.count ?? 0) : 0

  const headline =
    T && M
      ? same
        ? `${T.label} do best for ${name}, and for you too.`
        : `${T.label} do best for ${name}; ${many(M)} do best for you.`
      : T
        ? most
          ? most.id === T.id
            ? `${T.label} do best for ${name}, and you post ${mostly} ${many(most)} too.`
            : `${T.label} do best for ${name}; you post ${mostly} ${many(most)}.`
          : `${T.label} do best for ${name}.`
        : M
          ? `${M.label} do best for you. Nothing stands out for ${name} yet.`
          : leadWords(t, y, name) || `We need more of ${name}’s posts to say what works.`

  const next =
    T && M
      ? same
        ? `Keep posting ${many(M)}, made your own way.`
        : `Keep your ${many(M)}, and borrow one idea from their ${many(T)}.`
      : T
        ? tried
          ? `Post more ${many(T)}, made your own way.`
          : `Make your first ${T.one}, your own way.`
        : M
          ? `Keep posting ${many(M)}.`
          : ''

  // One sentence, from the numbers.
  const why = M
    ? `Your ${many(M)} get ${likesVs(M.relative, 'your average post').full}.`
    : T
      ? `Their ${many(T)} get ${likesVs(T.relative).full}.`
      : ''

  // The kind of post to try: yours, as it already works for you; else theirs.
  return { them, you, kind: M ?? T, headline, next, why }
}

/** Counts as whole tenths that add up to 10, the largest remainders rounded up: 4 and 2 make
 * 7 and 3. All zeros with nothing counted. */
export function outOfTen(counts: number[]) {
  const total = counts.reduce((a, b) => a + b, 0)
  if (!total) return counts.map(() => 0)
  const raw = counts.map((c) => (c / total) * 10)
  const out = raw.map((r) => Math.floor(r))
  const order = raw.map((r, i) => ({ i, rest: r - Math.floor(r) })).sort((a, b) => b.rest - a.rest)
  let left = 10 - out.reduce((a, b) => a + b, 0)
  for (const { i } of order) {
    if (!left) break
    out[i] = out[i]! + 1
    left -= 1
  }
  return out
}
