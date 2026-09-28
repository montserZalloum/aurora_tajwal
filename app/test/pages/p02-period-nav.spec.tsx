import { TESTIDS } from '../../src/testids'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PayrollVersionKind } from '@tajwal/contracts'
import P02PayrollRun from '../../src/pages/payroll/P02PayrollRun'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R02-008 (E2E-R02-008) — P-2's month navigation.
 *
 * The defect: P-2's department × month picker was built from `payrollMonthsBack(3)`
 * (current − 2 … current), so an older month — a late onboarding catch-up, or a
 * correction to an older month — could not be picked, and the month's
 * `accounting_period` row (created by its first run) could therefore never exist.
 *
 * The owner's ruling (28 Sep 2026): P-2 gets a month control (`p2-month`) reaching any
 * month from the entity's earliest payroll-data month up to the current month; the
 * current month is preselected. A month whose period is `closed` or `proposed` still
 * shows, but the start-run control explains that a new run is refused (the server still
 * refuses it).
 *
 * The floor travels on the matrix envelope as `earliest_year_month`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P2 = screenDef('P-2')

const DEP_ID = '01DEPT0000000000000P2NV01'
const RUN_ID = '01RUN00000000000000P2NV001'
const SEPT_PERIOD_ID = '01PERIOD00000000P2NV2026'

type PeriodsOptions = {
  earliest?: string | null
  statusByMonth?: Record<string, 'open' | 'proposed' | 'closed' | 'reopened'>
  periodIdByMonth?: Record<string, string | null>
}

type Reply = { status?: number; body: unknown }
type Handler = { method: string; path: RegExp; reply: Reply | ((url: string) => Reply) }

let handlers: Handler[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Handler['reply']) {
  handlers.unshift({ method, path, reply })
}

function serveP2(options: PeriodsOptions = {}) {
  const earliest = options.earliest === undefined ? '2026-01' : options.earliest
  const statusByMonth = options.statusByMonth ?? {}
  const periodIdByMonth = options.periodIdByMonth ?? { '2026-09': SEPT_PERIOD_ID }

  serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, (url) => {
    const parsed = new URL(url, 'http://p2.test')
    const month = parsed.searchParams.get('from') ?? '2026-09'
    return {
      body: {
        rows: [{
          accounting_period_id: periodIdByMonth[month] ?? null,
          department_id: DEP_ID,
          year_month: month,
          status: statusByMonth[month] ?? 'open',
          blocking: [],
          target_day: null,
          days_late: 0,
          alert: false,
        }],
        total_row_count: 1,
        totals: {},
        earliest_year_month: earliest,
      },
    }
  })
  serve('GET', /^\/api\/sites(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('GET', /^\/api\/pay-cycles(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: 'USER-1', login: 'payroll', display_name: 'محاسب الرواتب' },
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['payroll.run.compute'],
      scopes: [],
      field_visibility: {},
    },
  })
  serve('GET', /^\/api\/payroll\/runs(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  serve('POST', /^\/api\/payroll\/runs$/, { status: 202, body: { run_id: RUN_ID, job_id: 'JOB-P2NV' } })
  serve('GET', new RegExp(`^/api/payroll/runs/${RUN_ID}$`), {
    body: {
      run: {
        id: RUN_ID, legal_entity_id: 'TAJWAL', accounting_period_id: null, pay_cycle_id: null,
        version_kind: 'audit' as PayrollVersionKind, sequence: 1, status: 'running',
        halt_reasons: [], progress_done: 0, progress_total: 1, resumed_from_run_id: null,
        job_id: 'JOB-P2NV', rule_snapshot_id: null, rule_set_version: 1, input_snapshot_id: null,
        frozen: false, computed_at: null, computed_by: null,
        started_at: '2026-09-15T06:00:00+03:00', finished_at: null,
      },
      halts: [],
      counts: { contracts: 1, slips: 0, lines: 0, halted: 0 },
      rule_snapshot_id: null,
      rule_set_version: 1,
      input_snapshot_id: null,
    },
  })
}

beforeEach(() => {
  handlers = []
  calls = []
  vi.stubGlobal('fetch', vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })
    for (const handler of handlers) {
      if (handler.method !== method || !handler.path.test(url)) continue
      const reply = typeof handler.reply === 'function' ? handler.reply(url) : handler.reply
      return Promise.resolve(new Response(JSON.stringify(reply.body), {
        status: reply.status ?? 200,
        headers: { 'content-type': 'application/json' },
      }))
    }
    return Promise.resolve(new Response(
      JSON.stringify({ code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ', message_en: `no route for ${method} ${url}` }),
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

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function monthSelect(): HTMLSelectElement {
  return screen.getByTestId(TESTIDS.p2.month) as HTMLSelectElement
}

function monthOptions(): string[] {
  return [...monthSelect().options].map((option) => option.value)
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, refetchInterval: 50 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P2.path]}>
        <P02PayrollRun screen={P2} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('R02-008 · P-2 reaches a month older than the old 3-month window', () => {
  it('offers months from the floor to the current month and starts a run for the picked older month', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T07:00:00Z'))
    serveP2()
    mount()

    await waitFor(() => expect(monthSelect().value).toBe('2026-09'))
    await waitFor(() => expect(monthOptions()).toContain('2026-03'))
    expect(monthOptions()[0], 'the month control reaches the served floor (2026-01)').toBe('2026-01')

    fireEvent.change(monthSelect(), { target: { value: '2026-03' } })

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/payroll\/periods/).some((call) => {
          const url = new URL(call.url, 'http://p2.test')
          return url.searchParams.get('from') === '2026-03' && url.searchParams.get('to') === '2026-03'
        }),
        'selecting 2026-03 did not read that month — a month older than the old window is unreachable',
      ).toBe(true),
    )

    // The department × month picker now offers the older month's cell, with no period row
    // yet (PD-400): the first run for it names {department_id, year_month}.
    const picker = screen.getByLabelText('القسم × الشهر') as HTMLSelectElement
    await waitFor(() => expect(picker.value).toBe(`${DEP_ID}|2026-03`))

    fireEvent.click(screen.getByRole('button', { name: 'احتساب الرواتب' }))

    await waitFor(() => expect(callsTo('POST', /^\/api\/payroll\/runs$/).length).toBeGreaterThan(0))
    const body = JSON.parse(String(callsTo('POST', /^\/api\/payroll\/runs$/)[0].init.body ?? '{}')) as Record<string, unknown>
    expect(body.year_month, 'the start request does not carry the picked older month').toBe('2026-03')
    expect(body.department_id).toBe(DEP_ID)
    expect(body.accounting_period_id, 'a month with no period row must not name a period id').toBeUndefined()
  })

  it('does not offer a month before the served floor', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T07:00:00Z'))
    serveP2({ earliest: '2026-06' })
    mount()

    await waitFor(() => expect(monthOptions()).toContain('2026-06'))
    expect(monthOptions()).toEqual(['2026-06', '2026-07', '2026-08', '2026-09'])
    expect(monthOptions(), 'a pre-floor month (2026-05) is offered').not.toContain('2026-05')
  })
})

describe('R02-008 · a closed month shows but a new run is refused with an explanation', () => {
  it('shows the closed month and explains the refusal on the start control', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T07:00:00Z'))
    serveP2({ statusByMonth: { '2026-08': 'closed' } })
    mount()

    await waitFor(() => expect(monthOptions()).toContain('2026-08'))
    fireEvent.change(monthSelect(), { target: { value: '2026-08' } })

    await waitFor(() => expect(screen.getByTestId(TESTIDS.p2.periodRefusal)).toBeTruthy())
    const explanation = screen.getByTestId(TESTIDS.p2.periodRefusal).textContent ?? ''
    expect(explanation, 'the refusal explanation must name the closed state in Arabic').toContain('مقفل')
    expect(
      (screen.getByRole('button', { name: 'احتساب الرواتب' }) as HTMLButtonElement).disabled,
      'the start control must be refused on a closed month',
    ).toBe(true)
    expect(
      callsTo('POST', /^\/api\/payroll\/runs$/).length,
      'a refused month must not even reach the server',
    ).toBe(0)
  })
})
