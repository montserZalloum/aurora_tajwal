import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ClassificationSummaryResponse,
  DepartmentRow,
  GridCell,
  GridContractRow,
  GridPersonGroup,
  GridResponse,
  GridTotals,
  SiteRow,
} from '@tajwal/contracts'
import T01MonthlyGrid from '../../src/pages/attendance/T01MonthlyGrid'
import { TESTIDS } from '../../src/testids'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * Phase-4, `app/test/pages/t01-totals.spec.tsx` (P4-T12's focused page spec):
 * T-1's phase-4 totals bind to `GET /classification/summary` and never to a
 * client re-sum of the rendered rows (spec §5; gate.md §2's `t01-totals.spec.tsx` row;
 * INV-9; grid.ts:256).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason (before P4-T12).** Deliberately NOT a mount of the
 *   landed screen with a `throw` expected: the assertions below read the CLASSIFICATION
 *   row/columns the wiring lane adds. Before it, the screen has no
 *   `[data-testid="classification-totals"]` and no per-contract summary reading, so the
 *   `getByTestId`/`within` lookups fail — a real missing-render red, never a missing
 *   module (the page and its `src/api/classification.ts` hook both resolve).
 * - **Reaches the writer.** The stub answers the summary route; the rendered values are
 *   the server's, so a component that instead sums the grid rows cannot produce them.
 * - **Golden not from the SUT.** The two sets of numbers DIFFER: the grid's own row
 *   totals carry phase-4 nulls, and the summary carries the distinctive values below.
 * - **Negative control is reachable.** With the summary route ABSENT the same locations
 *   must render «—», never a computed `0` — the second test.
 * - **Pins sourced.** spec §5 (T-1), `gate.md` §2, `grid.ts:256` (null → «—»), INV-9.
 * - **msw absent** on purpose — the house convention is an in-file `vi.stubGlobal('fetch')`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T1 = screenDef('T-1')

const SITE_ID = 'JPMC'
const DEPARTMENT_ID = '01DEPARTMENT0000JPMCMAINT1'
const DEPARTMENT_NAME = 'الصيانة المركزية'
const CONTRACT_ID = '01CONTRACT0000000T12STUB01'
const PERSON_ID = '01PERSON00000000T12STUB001'
const CONTRACT_LABEL = 'فني اختبار · الفوسفات — الشيدية'
const PERIOD = '2026-08'
const DAYS = 3

const LEGAL_ENTITY_ID = '01LEGALENTITY00000T12STUB1'

const SITE_ROW: SiteRow = {
  id: SITE_ID,
  legal_entity_id: LEGAL_ENTITY_ID,
  client_id: '01CLIENT000000000T12STUB1',
  code: 'JPMC',
  name_ar: 'الفوسفات — الشيدية',
  name_en: 'JPMC Shadeeh',
  geo_label: null,
  geo_lat: null,
  geo_lng: null,
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: 'emerald',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const DEPARTMENT_ROW: DepartmentRow = {
  id: DEPARTMENT_ID,
  legal_entity_id: LEGAL_ENTITY_ID,
  site_id: SITE_ID,
  code: 'MAINT-C',
  name_ar: DEPARTMENT_NAME,
  name_en: null,
  opened_on: '2026-01-01',
  closed_on: null,
  outside_base_contract: false,
  price_list_override_id: null,
  cost_centre: null,
  headcount: 1,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

function dateOf(day: number): string {
  return `${PERIOD}-${String(day).padStart(2, '0')}`
}

const BASE_CELL: Omit<GridCell, 'day' | 'date'> = {
  segments: [],
  segment_count: 0,
  has_open_evidence: false,
  contract_exempt: false,
  hours: null,
  kind: 'عمل',
  adjusted: false,
  corrected: false,
  source: null,
  crosses_midnight: false,
  locked: false,
  out_of_roster: false,
  out_of_roster_accepted_at: null,
  record_id: null,
  version: null,
  suggested_hours: null,
  times_unknown: false,
  midnight_split: null,
  note: null,
}

/** Phase-4 grid totals stay NULL until the summary answers — never a fabricated 0. */
const GRID_TOTALS: GridTotals = {
  actual: '61.5',
  matloub: '248.0',
  basic: null,
  ot_authorised: null,
  ot_unauthorised: null,
  rest: null,
  holiday: null,
}

function buildGridResponse(): GridResponse {
  const cells: readonly GridCell[] = Array.from({ length: DAYS }, (_, i) => ({
    ...BASE_CELL,
    day: i + 1,
    date: dateOf(i + 1),
    hours: '8.0',
    source: 'آلي',
    record_id: `RECORD-DAY-${i + 1}`,
    version: 1,
  }))
  const row: GridContractRow = {
    employment_contract_id: CONTRACT_ID,
    site_id: SITE_ID,
    department_id: DEPARTMENT_ID,
    department_name_ar: DEPARTMENT_NAME,
    job_title_ar: 'فني اختبار',
    pattern_name_ar: 'نمط اختبار',
    attendance_type: 'شفتات',
    pattern_code: 'PAT-TEST',
    cells,
    totals: GRID_TOTALS,
  }
  const group: GridPersonGroup = {
    person_id: PERSON_ID,
    job_no: 'T12-STUB-01',
    name_ar: 'اختبار إجماليات التصنيف',
    site_id: SITE_ID,
    contract_count: 1,
    alerts: [],
    totals: GRID_TOTALS,
    rows: [row],
  }
  return {
    department_id: DEPARTMENT_ID,
    department_name_ar: DEPARTMENT_NAME,
    period: PERIOD,
    classification_coverage: {
      status: 'complete', records: 1, classified: 1, missing: 0, stale: 0, halted: 0,
      in_flight: null, in_flight_error: null, last_run_at: null,
    },
    days_in_month: DAYS,
    locked_days: [],
    groups: [group],
    column_totals: Array.from({ length: DAYS }, (_, i) => ({
      day: i + 1,
      date: dateOf(i + 1),
      hours: '24.0',
      headcount: 1,
      locked: false,
    })),
    total_row_count: 1,
    total_person_count: 1,
    groups_with_alerts: 0,
    totals: { ...GRID_TOTALS, actual: '12480.7' },
    generated_at: '2026-08-15T06:00:00.000Z',
    trace_id: '01TRACE0000000000T12STUB1',
  }
}

/**
 * The summary carries values the grid does NOT (the grid's phase-4 columns are null),
 * so a screen that re-sums the rendered rows cannot produce them — the binding proof.
 */
const SUMMARY_ROW_BASIC = '77.5'
const SUMMARY_ROW_OT_AUTH = '6.5'
const SUMMARY_ROW_OT_UNAUTH = '4.5'
const SUMMARY_ROW_REST = '3.5'
const SUMMARY_ROW_HOLIDAY = '2.5'
const SUMMARY_TOTAL_ACTUAL = '111.5'
const SUMMARY_TOTAL_BASIC = '88.5'
const SUMMARY_TOTAL_OT_AUTH = '7.5'
const SUMMARY_TOTAL_OT_UNAUTH = '5.5'
const SUMMARY_TOTAL_REST = '4.5'
const SUMMARY_TOTAL_HOLIDAY = '3.5'

function bucket(hours: string, seconds: number) {
  return { seconds, hours }
}

function buildSummaryResponse(): ClassificationSummaryResponse {
  return {
    coverage: {
      status: 'complete',
      records: 1,
      classified: 1,
      missing: 0,
      stale: 0,
      halted: 0,
      in_flight: null,
      in_flight_error: null,
      last_run_at: null,
    },
    rows: [
      {
        employment_contract_id: CONTRACT_ID,
        person_id: PERSON_ID,
        actual: bucket('53.5', 192600),
        basic: bucket(SUMMARY_ROW_BASIC, 279000),
        overtime_authorised: bucket(SUMMARY_ROW_OT_AUTH, 23400),
        overtime_unauthorised: bucket(SUMMARY_ROW_OT_UNAUTH, 16200),
        rest_day: bucket(SUMMARY_ROW_REST, 12600),
        holiday: bucket(SUMMARY_ROW_HOLIDAY, 9000),
        ph_allowance: bucket('0', 0),
        qualifying_days: 3,
      },
    ],
    totals: {
      actual: bucket(SUMMARY_TOTAL_ACTUAL, 401400),
      basic: bucket(SUMMARY_TOTAL_BASIC, 318600),
      overtime_authorised: bucket(SUMMARY_TOTAL_OT_AUTH, 27000),
      overtime_unauthorised: bucket(SUMMARY_TOTAL_OT_UNAUTH, 19800),
      rest_day: bucket(SUMMARY_TOTAL_REST, 16200),
      holiday: bucket(SUMMARY_TOTAL_HOLIDAY, 12600),
      ph_allowance: bucket('0', 0),
      qualifying_days: 3,
    },
    total_row_count: 1,
  }
}

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }

let routes: Route[] = []
let calls: Array<{ method: string; url: string }> = []

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  // The screen opens on the business clock's month (MonthPicker); pin it to the seeded August so
  // the fixtures stay reachable whatever year the suite runs in. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-08-31T09:00:00Z'))
  routes = []
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = String(input)
      const method = (init.method ?? 'GET').toUpperCase()
      calls.push({ method, url })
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
          JSON.stringify({ code: 'NoRouteInSpec', message_en: `${method} ${url}` }),
          { status: 501, headers: { 'content-type': 'application/json' } },
        ),
      )
    }),
  )
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mount() {
  serve('GET', /^\/api\/sites(?:\?.*)?$/, { body: { rows: [SITE_ROW], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/sites\/[^/]+\/departments(?:\?.*)?$/, {
    body: { rows: [DEPARTMENT_ROW], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/reason-codes/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse() })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T1.path]}>
        <T01MonthlyGrid screen={T1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function chooseDepartment(label: string) {
  const option = await waitFor(
    () => {
      const found = screen
        .getAllByRole('option')
        .find((candidate) => (candidate.textContent ?? '').trim() === label) as HTMLOptionElement | undefined
      if (!found) throw new Error(`no department option «${label}»`)
      return found
    },
    { timeout: 500 },
  )
  const select = option.closest('select')
  if (!select) throw new Error('the department option is not inside a select')
  fireEvent.change(select, { target: { value: option.value } })
}

function contractRowEl(label: string): HTMLElement {
  const name = screen.queryByText(label)
  if (!name) throw new Error(`no element renders contract ${label}`)
  const row = name.closest<HTMLElement>('[dir="ltr"]')
  if (!row) throw new Error(`no LTR-wrapped row contains ${label}`)
  expect(screen.queryByText(CONTRACT_ID)).toBeNull()
  return row
}

describe('P4 · T-1 totals bind to the classification summary, never a client re-sum', () => {
  it('asks for the department summary and renders its totals in the department classification row', async () => {
    serve('GET', /^\/api\/classification\/summary/, { body: buildSummaryResponse() })
    mount()
    await chooseDepartment(DEPARTMENT_NAME)

    const summaryCall = await waitFor(
      () => {
        const found = calls.find((call) => /^\/api\/classification\/summary/.test(call.url))
        if (!found) throw new Error('choosing a department sent no GET /api/classification/summary')
        return found
      },
      { timeout: 500 },
    )
    const url = new URL(summaryCall.url, 'http://t01.test')
    expect(url.pathname).toBe('/api/classification/summary')
    expect(url.searchParams.get('department')).toBeTruthy()
    expect(url.searchParams.get('period')).toBe(PERIOD)

    const bar = await waitFor(() => screen.getByTestId(TESTIDS.t1.classificationTotals), { timeout: 500 })
    // The five summary totals that differ from the grid's own (null) values.
    for (const value of [
      SUMMARY_TOTAL_ACTUAL,
      SUMMARY_TOTAL_BASIC,
      SUMMARY_TOTAL_OT_AUTH,
      SUMMARY_TOTAL_OT_UNAUTH,
      SUMMARY_TOTAL_REST,
      SUMMARY_TOTAL_HOLIDAY,
    ]) {
      expect(within(bar).getAllByText(value).length, `the classification totals row omits ${value}`).toBeGreaterThan(0)
    }
    // `matloub` is phase 2's projection and has no classification counterpart: exactly ONE «—».
    expect(
      within(bar).getAllByText('—').length,
      'the classification totals row invents a matloub value instead of rendering «—»',
    ).toBe(1)
  })

  it("reads each contract row's classification columns from the summary row, not from the grid", async () => {
    serve('GET', /^\/api\/classification\/summary/, { body: buildSummaryResponse() })
    mount()
    await chooseDepartment(DEPARTMENT_NAME)

    const row = await waitFor(() => contractRowEl(CONTRACT_LABEL), { timeout: 500 })
    for (const value of [
      SUMMARY_ROW_BASIC,
      SUMMARY_ROW_OT_AUTH,
      SUMMARY_ROW_OT_UNAUTH,
      SUMMARY_ROW_REST,
      SUMMARY_ROW_HOLIDAY,
    ]) {
      expect(within(row).getAllByText(value).length, `the contract row omits summary value ${value}`).toBeGreaterThan(0)
    }
    // The grid payload's own phase-4 columns were null — binding to the summary removed them.
    expect(within(row).queryAllByText('—').length, 'the row still renders the grid\u2019s null classification columns').toBe(0)
  })

  it('renders «—», never a computed 0, when the summary is unavailable', async () => {
    // No summary route served: the hook 501s and the page must not invent a zero.
    mount()
    await chooseDepartment(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(CONTRACT_LABEL), { timeout: 500 })

    const bar = screen.getByTestId(TESTIDS.t1.classificationTotals)
    // Seven classification cells, all unavailable.
    expect(
      within(bar).getAllByText('—').length,
      'the unavailable classification totals row must render «—» in all seven cells',
    ).toBe(7)
    // The five phase-4 columns of the contract row fall back to the grid's nulls, still «—».
    expect(within(row).getAllByText('—').length, 'the contract row invented a phase-4 zero').toBe(5)
  })
})
