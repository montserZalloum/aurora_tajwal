import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { ComponentType } from 'react'
import { SCREENS } from '../src/nav/screens'
import Login from '../src/pages/Login'
import { REQUIRED_TESTIDS, screenTestId, screenToken } from '../src/testids'

beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  })) as never
  window.print ??= (() => {}) as never
  Object.defineProperty(window, 'ResizeObserver', {
    writable: true,
    value: class { observe() {} unobserve() {} disconnect() {} },
  })
  Object.defineProperty(window, 'scrollTo', { writable: true, value: () => {} })
})

afterEach(cleanup)

it('Login renders its stable root and required controls', () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const { container } = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><Login /></MemoryRouter>
    </QueryClientProvider>,
  )
  for (const id of REQUIRED_TESTIDS.login) {
    expect(container.querySelector(`[data-testid="${id}"]`), `Login is missing required test id ${id}`).not.toBeNull()
  }
})

// Resolve page modules directly so Suspense never has to settle.
const mods = import.meta.glob('../src/pages/*/*.tsx') as Record<string, () => Promise<{ default: ComponentType<any> }>>

const IGNORE = ['not wrapped in act', 'validateDOMNesting', 'unique "key"', 'Warning: React does not recognize']

describe('all 86 screens render without throwing', () => {
  for (const s of SCREENS) {
    it(`${s.id} — ${s.titleAr}`, async () => {
      const prefix = fileOf(s.id)
      // Exactly one depth-2 file may carry a screen's prefix: sibling files of a screen
      // (its modals, hooks, vocab, pure logic) live in a per-screen folder such as `admin/A18/`,
      // which this glob does not descend into. A second match here means a
      // sibling landed at depth 2 and this smoke test would mount the wrong module for it.
      const candidates = Object.keys(mods).filter(
        (k) => k.includes(`/pages/${s.module}/`) && (k.split('/').pop() ?? '').startsWith(prefix) && !k.endsWith('.help.tsx'),
      )
      expect(candidates, `${s.id}: expected exactly one page module, found ${candidates.join(', ') || 'none'}`).toHaveLength(1)
      const key = candidates[0]
      const mod = await mods[key!]()
      const C = mod.default
      expect(typeof C, `${s.id} has no default export`).toBe('function')

      const errors: string[] = []
      const spy = vi.spyOn(console, 'error').mockImplementation((...a) => { errors.push(String(a[0])) })
      let container: HTMLElement | null = null
      try {
        container = render(<MemoryRouter initialEntries={[s.path]}><C screen={s} /></MemoryRouter>).container
      } finally {
        spy.mockRestore()
      }

      const real = errors.filter((e) => !IGNORE.some((i) => e.includes(i)))
      expect(real, `${s.id} console errors: ${real.slice(0, 1).join(' | ').slice(0, 400)}`).toHaveLength(0)
      expect(container!.innerHTML.length, `${s.id} rendered empty`).toBeGreaterThan(500)
      expect(
        container!.querySelector(`[data-testid="${screenTestId(s.id)}"]`),
        `${s.id} did not render its Page screen root`,
      ).not.toBeNull()
      const required = (REQUIRED_TESTIDS as Record<string, readonly string[]>)[screenToken(s.id)] ?? []
      for (const id of required) {
        expect(container!.querySelector(`[data-testid="${id}"]`), `${s.id} is missing required test id ${id}`).not.toBeNull()
      }
    })
  }
})

function fileOf(id: string) {
  const [pre, n] = id.split('-')
  return pre === 'RP' ? `RP${n}` : `${pre}${n.padStart(2, '0')}`
}
