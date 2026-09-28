import { TESTIDS } from '../../src/testids'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DepartmentRow,
  PayrollPeriodRow,
  PayrollPeriodsResponse,
  SiteRow,
} from '@tajwal/contracts'
import P01CycleDashboard from '../../src/pages/payroll/P01CycleDashboard'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R02-008 (E2E-R02-008) — P-1's month navigation.
 *
 * The defect: P-1 only ever offered the current month and the two before it
 * (`currentPeriod()` + `shiftPeriod(-2)`), so a month older than that — a late
 * onboarding catch-up, or a correction to an older month — could not be reached.
 *
 * The owner's ruling (28 Sep 2026): P-1 steps the 3-month window back and forward
 * (`p1-prev-months` / `p1-next-months`) from the entity's earliest payroll-data month up
 * to the current month. The window never reaches before that floor, so a month with no
 * payroll data is never offered and never requested.
 *
 * The floor travels on the matrix envelope as `earliest_year_month`
 * (`payrollPeriodsResponseSchema`), so the app can bound the navigation without a
 * second read. This fixture serves `2026-06` as the floor and pins the clock to
 * September 2026 (the month in the defect report).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P1 = screenDef('P-1')

const SITE_ID = '01SITE00000000000P1NV0001'
const DEP_A_ID = '01DEPT0000000000P1NVA001'
const DEP_A_NAME = 'قسم اختبار التنقّل ألف'
const LEDGER = '2026-01-04T07:00:00.000Z'

const SITE_ROW: SiteRow = {
  id: SITE_ID,
  legal_entity_id: 'TAJWAL',
  client_id: '01CLIENT000000000P1NVTST',
  code: 'P1NV',
  name_ar: 'موقع اختبار التنقّل',
  name_en: 'P1 Nav Test Site',
  geo_label: null,
  geo_lat: null,
  geo_lng: null,
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: 'emerald',
  archived_at: null,
  created_by: 'seed',
  created_at: LEDGER,
}

function department(id: string, code: string, name: string): DepartmentRow {
  return {
    id, legal_entity_id: 'TAJWAL', site_id: SITE_ID, code, name_ar: name, name_en: null,
    opened_on: '2026-01-01', closed_on: null, outside_base_contract: false, price_list_override_id: null,
    cost_centre: null, headcount: 1, created_by: 'seed', created_at: LEDGER,
  }
}

function periodRow(yearMonth: string): PayrollPeriodRow {
  return {
    accounting_period_id: null,
    department_id: DEP_A_ID,
    year_month: yearMonth,
    status: 'open',
    blocking: [],
    target_day: 5,
    days_late: 0,
    alert: false,
  }
}

/** The served matrix envelope — with the entity's earliest-data month (June 2026). */
const PERIODS: PayrollPeriodsResponse = {
  rows: [periodRow('2026-07'), periodRow('2026-08'), periodRow('2026-09')],
  total_row_count: 3,
  totals: { closed_count: 0, proposed_count: 0, open_count: 3, late_count: 0 },
  earliest_year_month: '2026-06',
}

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []
  vi.stubGlobal('fetch', vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })
    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      return Promise.resolve(new Response(JSON.stringify(route.reply.body), {
        status: route.reply.status ?? 200,
        headers: { 'content-type': 'application/json' },
      }))
    }
    return Promise.resolve(new Response(
      JSON.stringify({ code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ', message_en: `no route for ${url}` }),
      { status: 501, headers: { 'content-type': 'application/json' } },
    ))
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function serveP1() {
  serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, { body: PERIODS })
  serve('GET', /^\/api\/sites(\?.*)?$/, { body: { rows: [SITE_ROW], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/sites\/[^/]+\/departments(\?.*)?$/, {
    body: { rows: [department(DEP_A_ID, 'P1NV', DEP_A_NAME)], total_row_count: 1, totals: {} },
  })
}

function periodsCalls() {
  return calls.filter((call) => call.method === 'GET' && /^\/api\/payroll\/periods/.test(call.url))
}

function windowOf(call: { url: string }): { from: string; to: string } {
  const url = new URL(call.url, 'http://p1.test')
  return { from: url.searchParams.get('from') ?? '', to: url.searchParams.get('to') ?? '' }
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P1.path]}>
        <P01CycleDashboard screen={P1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function awaitFirstWindow() {
  await waitFor(() =>
    expect(periodsCalls().length, 'P-1 sent nothing to GET /payroll/periods').toBeGreaterThan(0),
  )
  return windowOf(periodsCalls()[0])
}

/** The window control only steps once the served floor has arrived. */
async function awaitNavReady() {
  await waitFor(() =>
    expect(
      (screen.getByTestId(TESTIDS.p1.prevMonths) as HTMLButtonElement).disabled,
      'the previous-months control never became ready',
    ).toBe(false),
  )
}

describe('R02-008 · P-1 steps its 3-month window within [earliest-data, current]', () => {
  it('defaults to current − 2 … current and steps back with p1-prev-months', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T07:00:00Z'))
    serveP1()
    mount()

    const first = await awaitFirstWindow()
    expect(first.from, 'the default window starts two months before the current month').toBe('2026-07')
    expect(first.to, 'the default window ends on the current month').toBe('2026-09')

    await awaitNavReady()
    fireEvent.click(screen.getByTestId(TESTIDS.p1.prevMonths))

    await waitFor(() => {
      const windows = periodsCalls().map(windowOf)
      expect(
        windows.some((w) => w.from === '2026-06' && w.to === '2026-08'),
        'p1-prev-months did not request the preceding 3-month window',
      ).toBe(true)
    })

    // Go-live is 2026-06: the window never steps before it.
    for (const window of periodsCalls().map(windowOf)) {
      expect(window.from >= '2026-06', `P-1 requested ${window.from}, before the floor`).toBe(true)
    }
    expect(
      (screen.getByTestId(TESTIDS.p1.prevMonths) as HTMLButtonElement).disabled,
      'at the floor the previous-months control must be disabled, not silently ignored',
    ).toBe(true)
  })

  it('steps forward again with p1-next-months and stops at the current month', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T07:00:00Z'))
    serveP1()
    mount()
    await awaitFirstWindow()
    await awaitNavReady()

    fireEvent.click(screen.getByTestId(TESTIDS.p1.prevMonths))
    await waitFor(() => expect(periodsCalls().map(windowOf).some((w) => w.to === '2026-08')).toBe(true))

    fireEvent.click(screen.getByTestId(TESTIDS.p1.nextMonths))
    await waitFor(() =>
      expect(periodsCalls().map(windowOf).some((w) => w.from === '2026-07' && w.to === '2026-09')).toBe(true),
    )
    expect(
      (screen.getByTestId(TESTIDS.p1.nextMonths) as HTMLButtonElement).disabled,
      'at the current month the next-months control must be disabled',
    ).toBe(true)
  })

  it('clamps the default window so a week after the floor never offers a pre-floor month', async () => {
    const gated: PayrollPeriodsResponse = { ...PERIODS, earliest_year_month: '2026-08' }
    serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, { body: gated })
    serve('GET', /^\/api\/sites(\?.*)?$/, { body: { rows: [SITE_ROW], total_row_count: 1, totals: {} } })
    serve('GET', /^\/api\/sites\/[^/]+\/departments(\?.*)?$/, {
      body: { rows: [department(DEP_A_ID, 'P1NV', DEP_A_NAME)], total_row_count: 1, totals: {} },
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T07:00:00Z'))
    mount()

    // The window control renders the CLAMPED start (the served floor) …
    await waitFor(() => expect(screen.getAllByText('2026-08').length).toBeGreaterThan(0))
    // … a pre-floor month is not offered/rendered …
    expect(screen.queryByText('2026-07'), 'a pre-floor month (2026-07) is rendered').toBeNull()
    // … and the control cannot step below the floor.
    expect((screen.getByTestId(TESTIDS.p1.prevMonths) as HTMLButtonElement).disabled).toBe(true)
  })
})
