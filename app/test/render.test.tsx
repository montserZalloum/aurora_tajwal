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

describe('all 81 screens render without throwing', () => {
  for (const s of SCREENS) {
    it(`${s.id} — ${s.titleAr}`, async () => {
      const prefix = fileOf(s.id)
      const key = Object.keys(mods).find(
        (k) => k.includes(`/pages/${s.module}/`) && (k.split('/').pop() ?? '').startsWith(prefix),
      )
      expect(key, `no module found for ${s.id}`).toBeTruthy()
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
