import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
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
 * P-1 «لوحة الدورة الشهرية» — the wired screen (`P01CycleDashboard.tsx`, registry
 * `device: 'dual'`).
 *
 * `spec.md` («5. Frontend wiring», the P-1 row — the brief's «§6.5»):
 *
 *   > **P-1** (Dual): matrix from `/payroll/periods`; blocking counts by kind link to
 *   > T-7 filtered; target-day alert; the touch layout collapses to a department list.
 *
 * Route table (`spec.md` §4):
 *
 *   > `GET /payroll/periods?site=&from=&to=` → department × month matrix with state,
 *   > blocking counts by kind + owner, target-day alert | P-1
 *
 * `gate.md` §3 item 1: *"the seeded departments × months matrix shows states and
 * blocking counts; the target-day alert appears on a late department **without locking
 * anything**."*
 *
 * PINS.
 *   · `PayrollPeriodsResponse {rows, total_row_count}` and `PayrollPeriodRow
 *     {department_id, year_month, status, blocking[], target_day, days_late, alert}` —
 *     `packages/contracts/src/payroll/periods.ts:32-48`.
 *   · `PayrollPeriodBlocking {kind, owner_role, count}` — `periods.ts:24-29`; `kind` is
 *     a `QueueKind`, `owner_role` is the server-resolved escalation role.
 *   · The alert is `alert = days_late > 0 && status <> 'closed'` and is NEVER a lock —
 *     `api/src/money/payroll/close/matrix.query.ts:133`, §5.5.9, `FR-WFL-4`; gate §3.1.
 *   · T-7's path is `/attendance/queues` (`app/src/nav/screens.ts:107`), so a blocking
 *     count links to it filtered by the served `kind` (`screens.ts` T-7 row).
 *   · PIN-NEEDED (see report): `/payroll/periods` rows carry `department_id` only, so
 *     the screen resolves names through the phase-1 catalogue (`GET /sites`,
 *     `GET /sites/{id}/departments`) — this file serves those.
 *
 * The approved page (PD-6) today reads `CYCLE_MATRIX` / `SITES` / `QUEUE_KINDS` from
 * `app/src/data` and computes the prior months locally (`historyCell`). No request
 * leaves the browser; every assertion below fails on that state.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P1 = screenDef('P-1')

// ── the fixture ─────────────────────────────────────────────────────────────

const SITE_ID = '01SITE00000000000P1TEST'
const DEP_A_ID = '01DEPT0000000000P1A0001'
const DEP_B_ID = '01DEPT0000000000P1B0002'
const DEP_A_NAME = 'قسم اختبار P1 ألف'
const DEP_B_NAME = 'قسم اختبار P1 باء'
const LEDGER = '2026-01-04T07:00:00.000Z'

const OWNER_A = 'محاسب الرواتب'
const OWNER_B = 'رئيس القسم'
const OWNER_A_CODE = 'payroll_accountant'
const OWNER_B_CODE = 'department_head'

const SITE_ROW: SiteRow = {
  id: SITE_ID,
  legal_entity_id: 'TAJWAL',
  client_id: '01CLIENT000000000P1TEST',
  code: 'P1T',
  name_ar: 'موقع اختبار P1',
  name_en: 'P1 Test Site',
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
    id,
    legal_entity_id: 'TAJWAL',
    site_id: SITE_ID,
    code,
    name_ar: name,
    name_en: null,
    opened_on: '2026-01-01',
    closed_on: null,
    outside_base_contract: false,
    price_list_override_id: null,
    cost_centre: null,
    headcount: 1,
    created_by: 'seed',
    created_at: LEDGER,
  }
}

function periodRow(over: Partial<PayrollPeriodRow> & Pick<PayrollPeriodRow, 'department_id' | 'year_month' | 'status'>): PayrollPeriodRow {
  return {
    // PD-400: a month with no row yet carries no period id.
    accounting_period_id: null,
    blocking: [],
    target_day: 5,
    days_late: 0,
    alert: false,
    ...over,
  }
}

/**
 * Four cells: department A's August is the LATE one (§3.1): status `open`, one blocking
 * kind with its owner, `days_late` 4 > 0 ⇒ `alert: true`. Department B's August is
 * `proposed` with a different blocking kind. Both prior months are `closed`.
 */
const PERIODS: PayrollPeriodsResponse = {
  rows: [
    periodRow({
      department_id: DEP_A_ID,
      year_month: '2026-08',
      status: 'open',
      blocking: [{ kind: 'negative_net', owner_role: OWNER_A_CODE, owner_role_name_ar: OWNER_A, subject: 'عامل صافي سالب · 2026-08', count: 3 }],
      days_late: 4,
      alert: true,
    }),
    periodRow({ department_id: DEP_B_ID, year_month: '2026-07', status: 'closed' }),
    periodRow({ department_id: DEP_A_ID, year_month: '2026-07', status: 'closed' }),
    periodRow({
      department_id: DEP_B_ID,
      year_month: '2026-08',
      status: 'proposed',
      blocking: [{ kind: 'roster_exceeds_nominal', owner_role: OWNER_B_CODE, owner_role_name_ar: OWNER_B, subject: 'عامل الروستر · 2026-08', count: 1 }],
    }),
  ],
  total_row_count: 4,
  totals: { closed_count: 2, proposed_count: 1, open_count: 1, late_count: 1 },
}

// ── the fetch stub (PD-164 — no msw) ────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })
    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      return Promise.resolve(
        new Response(JSON.stringify(route.reply.body), {
          status: route.reply.status ?? 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `p01.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function serveP1() {
  serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, { body: PERIODS })
  serve('GET', /^\/api\/sites(\?.*)?$/, {
    body: { rows: [SITE_ROW], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/sites\/[^/]+\/departments(\?.*)?$/, {
    body: {
      rows: [department(DEP_A_ID, 'P1A', DEP_A_NAME), department(DEP_B_ID, 'P1B', DEP_B_NAME)],
      total_row_count: 2,
      totals: {},
    },
  })
}

function periodsCalls() {
  return calls.filter((call) => call.method === 'GET' && /^\/api\/payroll\/periods/.test(call.url))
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

/**
 * Best-effort prelude: on today's page no request leaves the browser, so each `it()`
 * below must fail on ITS OWN assertion (the matrix cells, the alert, the T-7 link).
 */
async function awaitMatrix() {
  try {
    await waitFor(() => expect(periodsCalls().length).toBeGreaterThan(0), { timeout: 1200 })
  } catch {
    // The case's own assertion is the red.
  }
}

/** The matrix `DataTable`'s own `<table>` — the first in DOM order. */
function matrixRows(): HTMLElement[] {
  const table = document.querySelectorAll('table')[0]
  if (!table) throw new Error('no <table> rendered for the periods matrix')
  return [...table.querySelectorAll('tbody tr')] as HTMLElement[]
}

function rowFor(text: string): HTMLElement {
  const rows = matrixRows()
  const found = rows.find((row) => (row.textContent ?? '').includes(text))
  if (!found) throw new Error(`no matrix row carries «${text}»`)
  return found
}

// ── the matrix read (spec §5 P-1) ───────────────────────────────────────────

describe('P-1 reads /payroll/periods?site=&from=&to= and draws the served matrix', () => {
  it('calls GET /api/payroll/periods with a from/to window and one row per served cell', async () => {
    serveP1()
    mount()
    await awaitMatrix()

    await waitFor(() =>
      expect(
        periodsCalls().length,
        'P-1 sent nothing to GET /api/payroll/periods — the matrix is still the local `CYCLE_MATRIX` + `historyCell` history',
      ).toBeGreaterThan(0),
    )
    const url = new URL(periodsCalls()[0].url, 'http://p1.test')
    expect(url.pathname).toBe('/api/payroll/periods')
    expect(url.searchParams.get('from'), 'the matrix read carries no `from`').toBeTruthy()
    expect(url.searchParams.get('to'), 'the matrix read carries no `to`').toBeTruthy()

    // The registry check (ORCHESTRATION §2.5 A, tenancy/permission — asserted once): the
    // screen is the DUAL P-1 gated on `payroll.period.read`, and the matrix above is what
    // that screen is for.
    expect(P1.permission).toBe('payroll.period.read')
    expect(P1.device, 'P-1 must collapse to the touch list — the registry says otherwise').toBe('dual')

    // INV-9: the table declares the server's row count — four cells, not the two the
    // prototype's live month had.
    await waitFor(() =>
      expect(
        matrixRows().length,
        'the matrix is not drawing the served cells — it is still `CYCLE_MATRIX`',
      ).toBe(PERIODS.rows.length),
    )
  })

  it('uses the Amman month at a UTC month boundary for the three-month window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-31T22:30:00Z'))
    serveP1()
    mount()
    await awaitMatrix()

    await waitFor(() => expect(periodsCalls().length).toBeGreaterThan(0))
    const url = new URL(periodsCalls()[0].url, 'http://p1.test')
    expect(url.searchParams.get('from')).toBe('2026-07')
    expect(url.searchParams.get('to')).toBe('2026-09')
  })

  // P5-FIX-11 (gate walk, item 1): with the site filter on «all», the page resolved names
  // from the FIRST site's catalogue only, so every other site's department rendered its
  // raw id. Two sites are served here; the second site's department must be named.
  it('names a department of the SECOND site when the filter is «all sites»', async () => {
    const SITE_2 = '01SITE00000000000P1TWO0'
    const DEP_C_ID = '01DEPT0000000000P1C0003'
    const DEP_C_NAME = 'قسم اختبار P1 جيم'
    serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, {
      body: {
        rows: [...PERIODS.rows, periodRow({ department_id: DEP_C_ID, year_month: '2026-08', status: 'open' })],
        total_row_count: PERIODS.rows.length + 1,
        totals: {},
      },
    })
    serve('GET', /^\/api\/sites(\?.*)?$/, {
      body: { rows: [SITE_ROW, { ...SITE_ROW, id: SITE_2, code: 'P1U', name_ar: 'موقع اختبار P1 الثاني' }], total_row_count: 2, totals: {} },
    })
    serve('GET', new RegExp(`^/api/sites/${SITE_ID}/departments(\\?.*)?$`), {
      body: { rows: [department(DEP_A_ID, 'P1A', DEP_A_NAME), department(DEP_B_ID, 'P1B', DEP_B_NAME)], total_row_count: 2, totals: {} },
    })
    serve('GET', new RegExp(`^/api/sites/${SITE_2}/departments(\\?.*)?$`), {
      body: { rows: [{ ...department(DEP_C_ID, 'P1C', DEP_C_NAME), site_id: SITE_2 }], total_row_count: 1, totals: {} },
    })
    mount()
    await awaitMatrix()
    await waitFor(() =>
      expect(screen.getAllByText(DEP_C_NAME).length, 'the second site’s department is named, not its id').toBeGreaterThan(0),
    )
    expect(screen.queryByText(DEP_C_ID), 'no raw department id on the matrix').toBeNull()
  })

  it('names the department catalogue the rows hang off', async () => {
    serveP1()
    mount()
    await awaitMatrix()
    await waitFor(() =>
      expect(
        screen.getAllByText(DEP_A_NAME).length + screen.getAllByText(DEP_B_NAME).length,
        'the served departments are not on the matrix — names are not resolved from the catalogue',
      ).toBeGreaterThan(0),
    )
  })
})

// ── the target-day alert is an alert, never a lock (gate.md §3.1; matrix.query:133) ─

describe('P-1 raises the target-day alert without locking the department (gate §3.1)', () => {
  it('shows days_late on the late department and no «مقفل» lock affordance on its row', async () => {
    serveP1()
    mount()
    await awaitMatrix()

    await waitFor(() =>
      expect(screen.getAllByText(DEP_A_NAME).length).toBeGreaterThan(0),
    )
    const late = rowFor(DEP_A_NAME)
    expect(late.textContent, 'the late department does not show its days_late').toMatch(/4/)
    expect(
      late.textContent,
      'the late department reads as locked — the target day is an ALERT, never a lock (§5.5.9, FR-WFL-4)',
    ).not.toContain('مقفل')

    // The closed prior month legitimately reads «مقفل»: the absence above is a statement
    // about the LATE row, not about the word.
    expect(rowFor(DEP_B_NAME).textContent).toContain('مقفل')
  })
})

// ── statuses and blocking counts by kind + owner (gate.md §3.1) ─────────────

describe('P-1 shows each cell\'s status and its blocking counts by kind with the owner', () => {
  it('draws the served statuses, the kind counts and the server-resolved owner_role', async () => {
    serveP1()
    mount()
    await awaitMatrix()

    // The approved page's own status vocabulary (PD-6 keeps `STATE_TONE`); the enum
    // `closed`/`proposed`/`open` maps onto it.
    await waitFor(() => expect(screen.getAllByText('مقفل').length).toBeGreaterThan(0))
    expect(screen.getAllByText('مقترح للإقفال').length).toBeGreaterThan(0)
    expect(screen.getAllByText('مفتوح').length).toBeGreaterThan(0)

    // gate §3.1: the blocking count and the OWNER the server resolved.
    await waitFor(() =>
      expect(
        screen.getAllByText(OWNER_A).length,
        'the served owner_role is not on screen — the count has no owner',
      ).toBeGreaterThan(0),
    )
    expect(screen.getAllByText(OWNER_B).length).toBeGreaterThan(0)
    expect(document.body.textContent, 'the blocking count 3 is missing').toMatch(/3/)
    expect(document.body.textContent, 'the blocking count 1 is missing').toMatch(/1/)
  })

  it('links a blocking count to T-7 filtered by its kind', async () => {
    serveP1()
    mount()
    await awaitMatrix()

    // spec §5 P-1: «blocking counts by kind link to T-7 filtered». The T-7 path is
    // `/attendance/queues` (`screens.ts:107`); the filter is the served `kind`.
    for (const kind of ['negative_net', 'roster_exceeds_nominal']) {
      await waitFor(
        () =>
          expect(
            [...document.querySelectorAll('a')].some((anchor) =>
              (anchor.getAttribute('href') ?? '').includes(`kind=${kind}`),
            ),
            `no control links to T-7 filtered by kind=${kind}`,
          ).toBe(true),
        { timeout: 3000 },
      )
    }
    expect(
      [...document.querySelectorAll('a')].some((anchor) =>
        (anchor.getAttribute('href') ?? '').includes('/attendance/queues'),
      ),
      'the blocking link does not address T-7 (screens.ts:107)',
    ).toBe(true)
  })
})
