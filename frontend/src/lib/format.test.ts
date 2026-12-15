import { describe, expect, it } from 'vitest'
import { formatCompact } from './format'

describe('formatCompact', () => {
  it('reads like Instagram: exact under 10,000, then cut down, never rounded up', () => {
    expect(
      [3000, 9_999, 17_266, 42_091, 629_483, 1_560_359, 29_763_910, 150_000_000].map(formatCompact),
    ).toEqual(['3,000', '9,999', '17.2K', '42K', '629K', '1.5M', '29.7M', '150M'])
  })
})
