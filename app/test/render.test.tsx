import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ComponentType } from 'react'
import { SCREENS } from '../src/nav/screens'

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

// Resolve page modules directly so Suspense never has to settle.
const mods = import.meta.glob('../src/pages/*/*.tsx') as Record<string, () => Promise<{ default: ComponentType<any> }>>

const IGNORE = ['not wrapped in act', 'validateDOMNesting', 'unique "key"', 'Warning: React does not recognize']

/**
 * Registry rows whose page module does not exist yet. P7-T04 (wave 0) added B-7
 * («عروض الأسعار», spec §5) to `src/nav/screens.ts`; the page `B07Quotations.tsx` is
 * T16's, and T04 may not create it. The smoke test cannot mount a module that is not
 * there, so it skips this one screen — and the moment T16 lands the file, DELETE this
 * set, or the new page will never be smoke-tested.
 */
const PAGE_NOT_YET_CREATED = new Set(['B-7'])

describe('all 84 screens render without throwing', () => {
  for (const s of SCREENS) {
    it(`${s.id} — ${s.titleAr}`, async () => {
      if (PAGE_NOT_YET_CREATED.has(s.id)) return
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
      let html = ''
      try {
        const { container } = render(<MemoryRouter initialEntries={[s.path]}><C screen={s} /></MemoryRouter>)
        html = container.innerHTML
      } finally {
        spy.mockRestore()
      }

      const real = errors.filter((e) => !IGNORE.some((i) => e.includes(i)))
      expect(real, `${s.id} console errors: ${real.slice(0, 1).join(' | ').slice(0, 400)}`).toHaveLength(0)
      expect(html.length, `${s.id} rendered empty`).toBeGreaterThan(500)
    })
  }
})

function fileOf(id: string) {
  const [pre, n] = id.split('-')
  return pre === 'RP' ? `RP${n}` : `${pre}${n.padStart(2, '0')}`
}
