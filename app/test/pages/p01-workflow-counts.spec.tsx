import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DepartmentRow, PayrollPeriodRow, PayrollPeriodsResponse, SiteRow } from '@tajwal/contracts'
import P01CycleDashboard from '../../src/pages/payroll/P01CycleDashboard'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * P6-T12s (lane A) — P-1's WORKFLOW COUNTS: the per-department `sla_breaches` /
 * `blocking_queue_items` from `GET /approvals/stats?department_id=` (spec §5's P-1
 * row: *"the blocking-queue counts and SLA breaches per department"*). TESTS ONLY
 * (brief P6-T12s.md). `p01.spec.tsx` already covers and MUST STAY GREEN for the
 * `/payroll/periods` matrix itself, its by-kind blocking counts, the target-day alert
 * and the T-7 links — none of that is repeated here.
 *
 * `P01CycleDashboard.tsx` today has NO `approvals/stats` read at all: its only
 * per-department numbers come from `PayrollPeriodRow.blocking[]` (phase 5, by
 * QUEUE KIND) and `days_late`/`alert` — none of which is `sla_breaches` or
 * `blocking_queue_items` (phase 6's own department-level aggregate). Every
 * assertion below is red because the read, and the row it would populate, do not
 * exist yet.
 *
 * PINS.
 *   `GET /approvals/stats?department_id=` → `ApprovalStatsResponse.departments:
 *   [{department_id, sla_breaches, blocking_queue_items}]`
 *   (`packages/contracts/src/workflow/chain.ts:160-167, 169-193`), served by
 *   `EscalationController.stats` (`escalation.controller.ts:29-46`) — unfiltered when
 *   no `department_id` is given, so the dashboard may read it ONCE for the whole
 *   matrix and index by `department_id` rather than one call per row.
 *   CONVENTIONS §6: a department whose stats read fails shows «—», never `0` — `0`
 *   is a claim about the department ("no breaches"), «—» is an admission the number
 *   was never read.
 *
 * `fetch` is stubbed with `vi.stubGlobal`, not msw (PD-164) — mirrors `p01.spec.tsx`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P1 = screenDef('P-1')

const SITE_ID = '01SITE00000000000P1WFTEST'
const DEP_A_ID = '01DEPT0000000000P1WFA0001'
const DEP_B_ID = '01DEPT0000000000P1WFB0002'
const DEP_A_NAME = 'قسم اختبار عدّادات A'
const DEP_B_NAME = 'قسم اختبار عدّادات B'
const LEDGER = '2026-01-04T07:00:00.000Z'

const SITE_ROW: SiteRow = {
  id: SITE_ID, legal_entity_id: 'TAJWAL', client_id: '01CLIENT000000000P1WFTEST', code: 'P1WF',
  name_ar: 'موقع اختبار عدّادات', name_en: 'P1 Workflow Counts Test Site', geo_label: null,
  geo_lat: null, geo_lng: null, timezone: 'Asia/Amman', profile_id: null, tone: 'emerald',
  archived_at: null, created_by: 'seed', created_at: LEDGER,
}

function department(id: string, code: string, name: string): DepartmentRow {
  return {
    id, legal_entity_id: 'TAJWAL', site_id: SITE_ID, code, name_ar: name, name_en: null,
    opened_on: '2026-01-01', closed_on: null, outside_base_contract: false, price_list_override_id: null,
    cost_centre: null, headcount: 1, created_by: 'seed', created_at: LEDGER,
  }
}

function periodRow(over: Partial<PayrollPeriodRow> & Pick<PayrollPeriodRow, 'department_id' | 'year_month' | 'status'>): PayrollPeriodRow {
  return {
    accounting_period_id: null, blocking: [{ kind: 'negative_net', owner_role: 'payroll_accountant', owner_role_name_ar: 'محاسب الرواتب اختبار', subject: 'عامل الاختبار · 2026-08', count: 3 }],
    target_day: 5, days_late: 0, alert: false, ...over,
  }
}

const PERIODS: PayrollPeriodsResponse = {
  rows: [
    periodRow({ department_id: DEP_A_ID, year_month: '2026-08', status: 'open' }),
    periodRow({ department_id: DEP_B_ID, year_month: '2026-08', status: 'open' }),
  ],
  total_row_count: 2,
  totals: { closed_count: 0, proposed_count: 0, open_count: 2, late_count: 0 },
}

// Distinctly larger than anything countable from PERIODS.rows[*].blocking (count: 3) or
// rows.length (2) — proves the KPI is the served aggregate, never a local computation.
const STATS_BOTH = {
  stations: [],
  departments: [
    { department_id: DEP_A_ID, sla_breaches: 23, blocking_queue_items: 47 },
    { department_id: DEP_B_ID, sla_breaches: 6, blocking_queue_items: 11 },
  ],
}
// DEP_B absent — its stats were never served.
const STATS_ONLY_A = { stations: [], departments: [{ department_id: DEP_A_ID, sla_breaches: 23, blocking_queue_items: 47 }] }

// ── the fetch stub (PD-164, mirrors p01.spec.tsx) ────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }
let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
let fetchMock: ReturnType<typeof vi.fn>

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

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
          message_en: `p01-workflow-counts.spec.tsx has no route for ${method} ${url}`,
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
})

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function serveLanded() {
  serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, { body: PERIODS })
  serve('GET', /^\/api\/sites(\?.*)?$/, { body: { rows: [SITE_ROW], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/sites\/[^/]+\/departments(\?.*)?$/, {
    body: { rows: [department(DEP_A_ID, 'P1WFA', DEP_A_NAME), department(DEP_B_ID, 'P1WFB', DEP_B_NAME)], total_row_count: 2, totals: {} },
  })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P1.path]}>
        <P01CycleDashboard screen={P1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

// ── the read (spec §5 «P-1») ─────────────────────────────────────────────────

describe('P-1 renders the served per-department sla_breaches/blocking_queue_items from GET /api/approvals/stats', () => {
  it('calls GET /api/approvals/stats and shows the served numbers, not a local count', async () => {
    serveLanded()
    serve('GET', /^\/api\/approvals\/stats(\?.*)?$/, { body: STATS_BOTH })
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/approvals\/stats(\?.*)?$/).length === 0) {
        throw new Error('P-1 never calls GET /approvals/stats — the department rows carry no sla_breaches/blocking_queue_items at all')
      }
    })
    const text = document.body.textContent ?? ''
    expect(text, "department A's served sla_breaches (23) never renders").toContain('23')
    expect(text, "department A's served blocking_queue_items (47) never renders").toContain('47')
    expect(text, "department B's served sla_breaches (6) never renders").toContain('6')
    expect(text, "department B's served blocking_queue_items (11) never renders").toContain('11')
  })
})

// ── a failed/partial stats read shows «—», never 0 (CONVENTIONS §6) ─────────

describe('P-1 a department whose stats read fails shows «—», not 0', () => {
  it('shows «—» for every department when GET /approvals/stats itself fails', async () => {
    serveLanded()
    serve('GET', /^\/api\/approvals\/stats(\?.*)?$/, { status: 500, body: { code: 'Internal', message_ar: 'خطأ', message_en: 'error' } })
    mount()
    await settle()
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/approvals\/stats(\?.*)?$/).length, 'P-1 never called GET /approvals/stats').toBeGreaterThan(0),
    )

    const text = document.body.textContent ?? ''
    expect(text, 'a failed stats read renders a bare 0 for a workflow count instead of «—»').not.toMatch(/\bsla_breaches\D*0\b/)
    expect(text.includes('—') || text.includes('–'), 'a failed stats read shows no «—» placeholder anywhere on the matrix').toBe(true)
  })

  it("shows «—» for a department absent from the stats response's departments[] (never 0)", async () => {
    serveLanded()
    serve('GET', /^\/api\/approvals\/stats(\?.*)?$/, { body: STATS_ONLY_A })
    mount()
    await settle()
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/approvals\/stats(\?.*)?$/).length, 'P-1 never called GET /approvals/stats').toBeGreaterThan(0),
    )

    const table = document.querySelectorAll('table')[0]
    if (!table) throw new Error('no matrix <table> rendered')
    const rows = Array.from(table.querySelectorAll('tbody tr')) as HTMLElement[]
    const depBRow = rows.find((row) => (row.textContent ?? '').includes(DEP_B_NAME))
    if (!depBRow) throw new Error(`no matrix row carries department B («${DEP_B_NAME}»)`)
    expect(
      depBRow.textContent ?? '',
      'department B (absent from departments[]) shows a bare 0 for its workflow counts instead of «—»',
    ).toMatch(/—|–/)
  })
})
