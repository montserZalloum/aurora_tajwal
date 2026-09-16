import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import T01MonthlyGrid from '../../src/pages/attendance/T01MonthlyGrid'
import T04EmployeeMonth from '../../src/pages/attendance/T04EmployeeMonth'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { WhyThisNumber } from '../../src/ui/Trace'
import type { TraceStep } from '../../src/ui/Trace'

/**
 * P4-FIX-16 — two things the phase-4 gate's browser walk (16 Sep 2026) could not do on the
 * screens as shipped, both fixed here and pinned so they stay fixed:
 *
 * 1. **The month picker offered June–August only** (`MONTH_OPTIONS = [6, 7, 8]` in T-1 and
 *    T-4, a mockup residue). The gate's witnesses are May 2026 Cementra (`gate.md` §3 items
 *    2, 3, 5; P4-FIX-11's seed) and the server accepts any `YYYY-MM`; a picker that cannot ask
 *    for May hides the data the running-app check exists to show. Both screens now offer the
 *    twelve months of the year.
 * 2. **`WhyThisNumber` opened its popover below and to the left of the trigger** — right for
 *    a figure in the flow of a page, wrong inside T-1's day-detail panel pinned to the
 *    viewport's bottom-right corner: the twelve trace steps rendered 600 px under the fold
 *    and 270 px past the right edge (present in the DOM, visible to nobody). The component
 *    takes `placement="above"` and the day detail uses it.
 *
 * Both are pure rendering pins: no server, `fetch` answers 501 for everything, and the
 * screens are mounted only far enough to render their toolbars.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const MONTHS_2026 = [
  'كانون الثاني 2026', 'شباط 2026', 'آذار 2026', 'نيسان 2026', 'أيار 2026', 'حزيران 2026',
  'تموز 2026', 'آب 2026', 'أيلول 2026', 'تشرين الأول 2026', 'تشرين الثاني 2026', 'كانون الأول 2026',
]

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ code: 'NoRouteInSpec', message_en: 'unserved' }), {
          status: 501,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    ),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function mount(node: React.ReactElement, path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
    </QueryClientProvider>,
  )
}

function monthOptions(): string[] {
  return screen
    .getAllByRole('option')
    .map((option) => (option.textContent ?? '').trim())
    .filter((text) => /2026$/.test(text))
}

describe('P4-FIX-16 · the month picker offers the whole year', () => {
  it('T-1 lists the twelve months of 2026, May among them', async () => {
    const t1 = screenDef('T-1')
    mount(<T01MonthlyGrid screen={t1} />, t1.path)
    await waitFor(() => expect(monthOptions().length).toBeGreaterThan(0))
    expect(monthOptions(), 'T-1’s month picker must offer every month — the May witnesses were unreachable').toEqual(MONTHS_2026)
  })

  it('T-4 lists the twelve months of 2026, May among them', async () => {
    const t4 = screenDef('T-4')
    mount(<T04EmployeeMonth screen={t4} />, t4.path)
    await waitFor(() => expect(monthOptions().length).toBeGreaterThan(0))
    expect(monthOptions(), 'T-4’s month picker must offer every month').toEqual(MONTHS_2026)
  })
})

describe('P4-FIX-16 · WhyThisNumber can open above its trigger', () => {
  const steps: TraceStep[] = [
    { layer: 'مدخل', label: 'input', value: 1 },
    { layer: 'ناتج', label: 'output', value: 1 },
  ]

  it('the default placement hangs the popover below-start', () => {
    const { container } = render(<WhyThisNumber value={1} kind="hours" steps={steps} />)
    fireEvent.click(screen.getByTitle('لماذا هذا الرقم؟'))
    const popover = container.querySelector('ol')?.parentElement
    expect(popover?.className).toContain('top-5')
    expect(popover?.className).not.toContain('bottom-5')
  })

  it('placement="above" anchors the popover to the trigger’s top-right — the bottom-pinned panel’s case', () => {
    const { container } = render(<WhyThisNumber value={1} kind="hours" steps={steps} placement="above" />)
    fireEvent.click(screen.getByTitle('لماذا هذا الرقم؟'))
    const popover = container.querySelector('ol')?.parentElement
    expect(
      popover?.className,
      'a popover under a bottom-pinned panel renders below the fold — it must open above (P4-FIX-16)',
    ).toContain('bottom-5')
    expect(popover?.className).toContain('right-0')
    expect(popover?.className).not.toContain('top-5')
  })
})
