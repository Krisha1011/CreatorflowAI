import { describe, expect, it } from 'vitest'
import { reach } from './takeaways'

describe('reach', () => {
  it('puts reactions in people', () => {
    // One scale for every brand: big and small brands read the same way.
    expect(reach(0.0398)).toBe('398')
    expect(reach(0.0127)).toBe('127')
    expect(reach(0.0007)).toBe('7')
    expect(reach(0.1234)).toBe('1,234')
    expect(reach(0.00002)).toBe('Under 1')
    expect(reach(0)).toBe('0')
  })
})
