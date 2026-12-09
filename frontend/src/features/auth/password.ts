import { z } from 'zod'

/** What a new password needs. The server checks the same rules on sign-up. */
export const RULES: { label: string; need: string; ok: (p: string) => boolean }[] = [
  { label: '8 or more characters', need: 'at least 8 characters', ok: (p) => p.length >= 8 },
  { label: 'A capital letter', need: 'a capital letter', ok: (p) => /\p{Lu}/u.test(p) },
  { label: 'A small letter', need: 'a small letter', ok: (p) => /\p{Ll}/u.test(p) },
  { label: 'A number', need: 'a number', ok: (p) => /\p{N}/u.test(p) },
  {
    label: 'A special character (!@#)',
    need: 'a special character such as ! @ # $',
    ok: (p) => /[^\p{L}\p{N}\s]/u.test(p),
  },
]

export const newPassword = z
  .string()
  .max(128, 'Use 128 characters or fewer')
  .superRefine((p, ctx) => {
    const needs = RULES.filter((r) => !r.ok(p)).map((r) => r.need)
    if (needs.length)
      ctx.addIssue({ code: 'custom', message: `Password needs ${needs.join(', ')}` })
  })
