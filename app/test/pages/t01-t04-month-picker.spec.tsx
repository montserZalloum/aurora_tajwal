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
 *    twelve months of the year, and (MonthPicker) of any year — the year is a stepper, no
 *    longer `SEED_PERIOD.year`.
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

const MONTH_NAMES = [
  'كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران',
  'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول',
]

beforeEach(() => {
  // The screen opens on the business clock's month (MonthPicker); pin it to 2026 so
  // the fixtures stay reachable whatever year the suite runs in. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-15T09:00:00Z'))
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
  vi.useRealTimers()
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

function monthSelect(): HTMLSelectElement {
  const found = document.querySelector<HTMLSelectElement>('[data-month-picker] select')
  if (!found) throw new Error('the «الشهر» chip has no MonthPicker')
  return found
}

const optionValues = () => Array.from(monthSelect().options).map((o) => o.value)

/**
 * Every month of the shown year — May among them — and the year is not a fixed list: the
 * stepper reaches the next year and the option values follow it (the picker used to be
 * `{MONTHS_AR[mo - 1]} {SEED_PERIOD.year}`, twelve months of 2026 and nothing else).
 */
async function assertWholeYearAndBeyond(label: string) {
  await waitFor(() => expect(monthSelect().options.length).toBe(12))
  expect(
    Array.from(monthSelect().options).map((o) => (o.textContent ?? '').trim()),
    `${label}’s month picker must offer every month — the May witnesses were unreachable`,
  ).toEqual(MONTH_NAMES)
  expect(optionValues()).toEqual(MONTH_NAMES.map((_, i) => `2026-${String(i + 1).padStart(2, '0')}`))
  expect(monthSelect().value, `${label} opens on the business clock's month`).toBe('2026-09')

  fireEvent.click(screen.getByRole('button', { name: 'السنة التالية' }))
  expect(optionValues(), `${label}’s year is a stepper, not a list pinned to 2026`).toContain('2027-05')
  expect(monthSelect().value).toBe('2027-09')
}

describe('P4-FIX-16 · the month picker offers the whole year, of any year', () => {
  it('T-1 lists the twelve months, May among them, and steps to the next year', async () => {
    const t1 = screenDef('T-1')
    mount(<T01MonthlyGrid screen={t1} />, t1.path)
    await assertWholeYearAndBeyond('T-1')
  })

  it('T-4 lists the twelve months, May among them, and steps to the next year', async () => {
    const t4 = screenDef('T-4')
    mount(<T04EmployeeMonth screen={t4} />, t4.path)
    await assertWholeYearAndBeyond('T-4')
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
