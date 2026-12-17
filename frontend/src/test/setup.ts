import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { resetDb } from '@/mocks/db'
import { server } from '@/mocks/server'
import { mockConfig } from '@/mocks/utils'

// Generous async timeouts: full-app renders are slow when the machine is busy.
configure({ asyncUtilTimeout: 4000 })

// jsdom has no object URLs; photo previews (bulk product upload) use them.
URL.createObjectURL ??= () => 'blob:preview'
URL.revokeObjectURL ??= () => {}

// jsdom has no ResizeObserver; Recharts' ResponsiveContainer needs one.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// jsdom doesn't scroll: pages scroll to the top on navigation and to the agent run on Generate.
window.scrollTo = () => {}
Element.prototype.scrollIntoView ??= () => {}

// Freeze "now" (Date only — real timers keep running) to the seeded demo week,
// so tests don't start failing once Nov 2026 is in the past.
export const TEST_NOW = new Date('2026-11-24T06:00:00Z')
vi.useFakeTimers({ toFake: ['Date'], now: TEST_NOW })

mockConfig.latencyMs = 0
mockConfig.streamStepMs = 0

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
beforeEach(() => {
  resetDb()
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  server.resetHandlers()
  vi.restoreAllMocks()
})
afterAll(() => server.close())
