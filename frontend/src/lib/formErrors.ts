import { ApiError } from './api'

/** Server wording a person shouldn't have to decode, mapped to plain language. */
function plain(msg: string): string {
  if (/valid email/i.test(msg)) {
    return /special-use|reserved/i.test(msg)
      ? "This email address can't receive mail. Use your real email."
      : 'Enter a valid email address'
  }
  return msg.replace(/^Value error,\s*/i, '').replace(/^value is not a valid [^:]+:\s*/i, '')
}

/**
 * Field errors from an API error, keyed by field name. Understands both shapes the backend
 * sends: request validation (`details: [{loc: ["body", "email"], msg}]`) and app errors that
 * name one field (`details: {field: "email"}`, with the error's own message).
 */
export function apiFieldErrors(e: unknown): Record<string, string> {
  if (!(e instanceof ApiError)) return {}
  const out: Record<string, string> = {}
  const d = e.details
  if (Array.isArray(d)) {
    for (const item of d as { loc?: unknown[]; msg?: string }[]) {
      const loc = Array.isArray(item?.loc) ? item.loc : []
      const field = loc.filter((p) => p !== 'body' && typeof p === 'string').at(-1)
      if (typeof field === 'string' && item.msg && !out[field]) out[field] = plain(item.msg)
    }
  } else if (d && typeof d === 'object' && typeof (d as { field?: unknown }).field === 'string') {
    out[(d as { field: string }).field] = plain(e.message)
  }
  return out
}

/**
 * Put an API error on the form: every field it names gets its message under that field.
 * Returns the message to show above the button when no field matched (or null).
 */
export function applyApiError<F extends string>(
  e: unknown,
  fields: readonly F[],
  setError: (name: F, error: { message: string }) => void,
  fallback = 'Something went wrong. Try again.',
): string | null {
  const byField = apiFieldErrors(e)
  let placed = false
  for (const f of fields) {
    if (byField[f]) {
      setError(f, { message: byField[f] })
      placed = true
    }
  }
  if (placed) return null
  if (e instanceof ApiError && e.code === 'validation_error') {
    // "Request validation failed" means nothing to a person; say what to do instead.
    return "Some details weren't accepted. Check them and try again."
  }
  return e instanceof ApiError ? e.message : fallback
}
