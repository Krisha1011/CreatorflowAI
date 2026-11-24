/**
 * Time-zone helpers for the calendar. A "civil day" is a calendar date with no
 * time zone, represented as the UTC-midnight timestamp of that date, so plain
 * arithmetic (± 86 400 000 ms) moves between days safely.
 */

export const DAY_MS = 86_400_000

export interface ZonedParts {
  year: number
  month: number // 1–12
  day: number
  hour: number
  minute: number
  /** 0 = Monday … 6 = Sunday */
  weekday: number
}

const fmtCache = new Map<string, Intl.DateTimeFormat>()
function partsFormatter(tz: string) {
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      weekday: 'short',
    })
    fmtCache.set(tz, f)
  }
  return f
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** Wall-clock parts of an instant in a time zone. */
export function zonedParts(instant: Date | string | number, tz: string): ZonedParts {
  const parts = partsFormatter(tz).formatToParts(new Date(instant))
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '0'
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    weekday: WEEKDAYS.indexOf(get('weekday')),
  }
}

/** Offset (ms) of a time zone from UTC at an instant. */
function offsetMs(tz: string, utcMs: number): number {
  const whole = Math.floor(utcMs / 60_000) * 60_000
  const p = zonedParts(whole, tz)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - whole
}

/** Wall-clock time in a time zone → UTC instant. */
export function zonedToUtc(civilDay: number, hour: number, minute: number, tz: string): Date {
  const guess = civilDay + hour * 3_600_000 + minute * 60_000
  let utc = guess - offsetMs(tz, guess)
  // Second pass handles DST boundaries.
  utc = guess - offsetMs(tz, utc)
  return new Date(utc)
}

/** The civil day (UTC-midnight ms) that an instant falls on in a time zone. */
export function civilDayOf(instant: Date | string | number, tz: string): number {
  const p = zonedParts(instant, tz)
  return Date.UTC(p.year, p.month - 1, p.day)
}

/** Civil day from a "YYYY-MM-DD" input value. */
export function civilDayFromInput(value: string): number {
  const [y, m, d] = value.split('-').map(Number)
  return Date.UTC(y!, m! - 1, d!)
}

export function civilDayToInput(day: number): string {
  return new Date(day).toISOString().slice(0, 10)
}

/** Monday (civil day) of the week that contains the instant, in the zone. */
export function weekStartOf(instant: Date | string | number, tz: string): number {
  const p = zonedParts(instant, tz)
  return Date.UTC(p.year, p.month - 1, p.day) - p.weekday * DAY_MS
}

/** UTC ISO bounds [from, to) of a Mon–Sun week starting at a civil Monday. */
export function weekBounds(monday: number, tz: string): { from: string; to: string } {
  return {
    from: zonedToUtc(monday, 0, 0, tz).toISOString(),
    to: zonedToUtc(monday + 7 * DAY_MS, 0, 0, tz).toISOString(),
  }
}

/** Move an instant to another civil day, keeping its wall-clock time in the zone. */
export function moveToDay(iso: string, targetDay: number, tz: string): string {
  const p = zonedParts(iso, tz)
  return zonedToUtc(targetDay, p.hour, p.minute, tz).toISOString()
}

/** "November 23 – 29, 2026", "November 30 – December 6, 2026", spanning years as needed. */
export function weekLabel(monday: number): string {
  const sunday = monday + 6 * DAY_MS
  const a = new Date(monday)
  const b = new Date(sunday)
  const month = (d: Date) => d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })
  if (a.getUTCFullYear() !== b.getUTCFullYear()) {
    return `${month(a)} ${a.getUTCDate()}, ${a.getUTCFullYear()} – ${month(b)} ${b.getUTCDate()}, ${b.getUTCFullYear()}`
  }
  if (a.getUTCMonth() !== b.getUTCMonth()) {
    return `${month(a)} ${a.getUTCDate()} – ${month(b)} ${b.getUTCDate()}, ${b.getUTCFullYear()}`
  }
  return `${month(a)} ${a.getUTCDate()} – ${b.getUTCDate()}, ${b.getUTCFullYear()}`
}

/** "MON 23" */
export function dayLabel(day: number): string {
  const d = new Date(day)
  return `${WEEKDAYS[(d.getUTCDay() + 6) % 7]!.toUpperCase()} ${d.getUTCDate()}`
}

/** "6:30 PM" in the zone. */
export function timeLabel(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso))
}

/** "HH:MM" input value for an instant in the zone. */
export function timeInputOf(iso: string, tz: string): string {
  const p = zonedParts(iso, tz)
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`
}

/** Parse "YYYY-MM-DD" + "HH:MM" entered in the zone → UTC ISO. */
export function inputsToUtcIso(date: string, time: string, tz: string): string {
  const [hh, mm] = time.split(':').map(Number)
  return zonedToUtc(civilDayFromInput(date), hh ?? 0, mm ?? 0, tz).toISOString()
}
