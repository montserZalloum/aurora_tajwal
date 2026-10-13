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
 * P4-FIX-09 — T-1's classification footer must describe CLASSIFIED DAY ROWS, not contracts
 * (P4-T14 repair scope 4).
 *
 * The T14 gate found the classification totals footer reusing the grid's «عقد» wording for
 * a number that is not a contract count:
 *
 *   > the classification footer labels its day-row `total_row_count` as contracts alongside
 *   > the attendance grid's actual contract count. (handoff, scope 4)
 *
 * `T01MonthlyGrid.tsx:1357` binds the classification footer to
 * `classification.total_row_count` — the number of underlying `day_classification` rows — and
 * labels it `"عقد"`. The attendance-grid footer (`:1312`) binds `grid.total_row_count`, which
 * IS a contract count (PRD §6.4.1: a grid row is a contract) and must keep its «عقد» label.
 *
 * This is a NEW file on purpose: the P4-T12 assertions in `t01-totals.spec.tsx` stay
 * untouched.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The two fixtures carry DELIBERATELY different counts
 *   (`grid.total_row_count = 3` contracts vs `classification.total_row_count = 42` classified
 *   day rows), so a footer that keeps binding the grid count cannot pass, and the footer's
 *   current `"عقد"` label is asserted absent — a real wrong-render/red-label failure, never a
 *   missing module.
 * - **Reaches the writer.** The screen renders the served summary's own `total_row_count`;
 *   nothing is re-summed from the grid rows.
 * - **Golden not from the SUT.** The distinct counts and `qualifying_days` are chosen here.
 * - **Negative control is reachable.** The attendance-grid footer must STILL declare the
 *   contract count with «عقد»; a fix that deletes the grid footer or drops the contract
 *   label fails.
 * - **Pins sourced.** `grid.ts:409-410` («the footer's «عقد», CONTRACT rows»), the
 *   classification summary's `total_row_count`, DS-11 (numerals through the numeric UI).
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
const CONTRACT_ID = '01CONTRACT0000000P4FIX09A'
const PERSON_ID = '01PERSON00000000P4FIX09A1'
const PERIOD = '2026-08'
const DAYS = 3
const LEGAL_ENTITY_ID = '01LEGALENTITY00000P4FIX091'

/** The grid's own contract-row count — the footer that legitimately says «عقد». */
const GRID_CONTRACTS = 3
/** The classification summary's day-row count — NOT contracts, and deliberately ≠ 3. */
const CLASSIFIED_DAY_ROWS = 42
/** A third distinct number, so the day-row count cannot be confused with qualifying days. */
const QUALIFYING_DAYS = 7

function coverageState(
  status: GridResponse['classification_coverage']['status'],
): GridResponse['classification_coverage'] {
  return {
    status,
    records: status === 'empty' ? 0 : 3,
    classified: status === 'partial' ? 2 : status === 'none' ? 0 : 3,
    missing: status === 'partial' ? 1 : status === 'none' ? 3 : 0,
    stale: status === 'stale' ? 1 : 0,
    halted: 0,
    in_flight: null,
    in_flight_error: null,
    last_run_at: null,
    refresh_state: status === 'empty' || status === 'complete' ? 'current' : 'refreshing',
    refresh_reason: null,
    period_frozen: false,
  }
}

const SITE_ROW: SiteRow = {
  id: SITE_ID,
  legal_entity_id: LEGAL_ENTITY_ID,
  client_id: '01CLIENT000000000P4FIX091',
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
  series_id: 'SERIES-MAINT-C',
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
  midnight_split: null,
  note: null,
}

const GRID_TOTALS: GridTotals = {
  actual: '61.5',
  matloub: '248.0',
  basic: null,
  ot_authorised: null,
  ot_unauthorised: null,
  rest: null,
  holiday: null,
}

function buildGridResponse(coverage = coverageState('complete')): GridResponse {
  const cells: readonly GridCell[] = Array.from({ length: DAYS }, (_, i) => ({
    ...BASE_CELL,
    day: i + 1,
    date: dateOf(i + 1),
    hours: '8.0',
    source: 'آلي',
    record_id: `RECORD-P4FIX09-${i + 1}`,
    version: 1,
  }))
  const row: GridContractRow = {
    employment_contract_id: CONTRACT_ID,
    site_id: SITE_ID,
    department_id: DEPARTMENT_ID,
    department_name_ar: DEPARTMENT_NAME,
    job_title_ar: 'فني اختبار',
    attendance_type: 'شفتات',
    pattern_code: 'PAT-P4FIX09',
    cells,
    totals: GRID_TOTALS,
  }
  const group: GridPersonGroup = {
    person_id: PERSON_ID,
    job_no: 'P4FIX09-01',
    name_ar: 'اختبار تسمية تذييل التصنيف',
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
    classification_coverage: coverage,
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
    total_row_count: GRID_CONTRACTS,
    total_person_count: GRID_CONTRACTS,
    groups_with_alerts: 0,
    totals: { ...GRID_TOTALS, actual: '12480.7' },
    generated_at: '2026-08-15T06:00:00.000Z',
    trace_id: '01TRACE0000000000P4FIX091',
  }
}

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
        basic: bucket('33.5', 120600),
        overtime_authorised: bucket('6.5', 23400),
        overtime_unauthorised: bucket('4.5', 16200),
        rest_day: bucket('3.5', 12600),
        holiday: bucket('5.5', 19800),
        ph_allowance: bucket('0', 0),
        qualifying_days: QUALIFYING_DAYS,
      },
    ],
    totals: {
      actual: bucket('111.5', 401400),
      basic: bucket('88.5', 318600),
      overtime_authorised: bucket('7.5', 27000),
      overtime_unauthorised: bucket('5.5', 19800),
      rest_day: bucket('4.5', 16200),
      holiday: bucket('5.5', 19800),
      ph_allowance: bucket('0', 0),
      qualifying_days: QUALIFYING_DAYS,
    },
    total_row_count: CLASSIFIED_DAY_ROWS,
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

function mount({
  withSummary = true,
  coverage = coverageState('complete'),
  summaryStatus = 200,
  permissions = [],
}: {
  withSummary?: boolean
  coverage?: GridResponse['classification_coverage']
  summaryStatus?: number
  permissions?: string[]
} = {}) {
  serve('GET', /^\/api\/sites(?:\?.*)?$/, { body: { rows: [SITE_ROW], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/sites\/[^/]+\/departments(?:\?.*)?$/, {
    body: { rows: [DEPARTMENT_ROW], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/reason-codes/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/attendance\/grid/, { body: buildGridResponse(coverage) })
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: '01USER0000000000P4FIX09', login: 'test', display_name: 'اختبار' },
      realm: 'staff', roles: [], permissions, scopes: [], field_visibility: {},
    },
  })
  serve('POST', /^\/api\/classification\/requests\?/, {
    body: {
      id: '01REQUEST000000000P4FIX09', legal_entity_id: LEGAL_ENTITY_ID,
      scope_kind: 'department', scope_ref: DEPARTMENT_ID, period: PERIOD,
      status: 'pending', source_kind: 'manual', source_kinds: ['manual'], source_ref: null, attempts: 0,
      not_before: null, last_error_code: null, last_error: null, run_id: null,
      requested_by: null, requested_at: '2026-08-31T09:00:00.000Z',
      started_at: null, finished_at: null,
    },
  })
  // `withSummary: false` leaves the summary route unserved, so the hook 501s and the bar
  // must stay unavailable — never borrow the grid payload's contract count.
  if (withSummary) serve('GET', /^\/api\/classification\/summary/, {
    status: summaryStatus,
    body: summaryStatus === 200 ? buildSummaryResponse() : {
      code: 'Forbidden', message_ar: 'لا تملك صلاحية عرض تفاصيل التصنيف.', message_en: 'Forbidden',
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T1.path]}>
        <T01MonthlyGrid screen={T1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, path: RegExp) {
  return calls.filter((call) => call.method === method && path.test(call.url))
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

/** The attendance-grid footer: the day-totals strip above the classification row. */
function gridFooter(): HTMLElement {
  const marker = screen.getByText(/إجمالي\/حضور القسم/)
  const footer = marker.closest<HTMLElement>('[dir="ltr"]')
  if (!footer) throw new Error('the attendance-grid footer strip is missing')
  return footer
}

describe('P4-FIX-09 · the classification footer names classified day rows, never contracts', () => {
  it('explains complete coverage with preserved client-approved days instead of an unexplained zero', async () => {
    mount({ coverage: { ...coverageState('complete'), client_final_preserved: 160 } })
    await chooseDepartment(DEPARTMENT_NAME)

    const coverage = await screen.findByTestId(TESTIDS.t1.classificationCoverage)
    expect(coverage.textContent).toContain('160 يوماً معتمداً من العميل تبقى على تصنيفها المعتمد')
    expect(within(coverage).queryByRole('button')).toBeNull()
  })

  it('keeps the preserved count visible through a manual retry and the refreshed coverage', async () => {
    mount({
      coverage: {
        ...coverageState('none'), client_final_preserved: 2,
        refresh_state: 'attention', refresh_reason_code: 'request_failed',
        refresh_reason: 'تعذّر التحديث.',
      },
      permissions: ['classification.run.execute'],
    })
    await chooseDepartment(DEPARTMENT_NAME)
    const retry = await screen.findByTestId(TESTIDS.t1.classificationAction)
    serve('GET', /^\/api\/attendance\/grid/, {
      body: buildGridResponse({ ...coverageState('complete'), client_final_preserved: 2 }),
    })
    fireEvent.click(retry)
    await waitFor(() => expect(callsTo('POST', /^\/api\/classification\/requests\?/)).toHaveLength(1))
    await waitFor(() => {
      const coverage = screen.getByTestId(TESTIDS.t1.classificationCoverage)
      expect(coverage.textContent).toContain('2 يوماً معتمداً من العميل تبقى على تصنيفها المعتمد')
      expect(within(coverage).queryByRole('button')).toBeNull()
    })
  })

  it('does not show a preserved-days message when the count is zero', async () => {
    mount({ coverage: { ...coverageState('complete'), client_final_preserved: 0 } })
    await chooseDepartment(DEPARTMENT_NAME)
    await screen.findByTestId(TESTIDS.t1.classificationTotals)
    expect(screen.queryByTestId(TESTIDS.t1.classificationCoverage)).toBeNull()
  })

  it('negative control: the attendance-grid footer still declares the CONTRACT count with «عقد»', async () => {
    mount()
    await chooseDepartment(DEPARTMENT_NAME)

    const contractCount = await waitFor(() => within(gridFooter()).getByText(/محسوب عن/), {
      timeout: 500,
    })
    const contractText = contractCount.textContent ?? ''
    expect(contractText, 'the attendance-grid footer must keep its «عقد» label').toMatch(/عقد/)
    expect(contractText, 'the attendance-grid footer must state the contract count').toContain(
      String(GRID_CONTRACTS),
    )
  })

  it('labels the classification day-row count as days, not contracts', async () => {
    mount()
    await chooseDepartment(DEPARTMENT_NAME)

    const bar = await waitFor(() => screen.getByTestId(TESTIDS.t1.classificationTotals), { timeout: 500 })

    // The classification footer's count is the summary's day-row count, NOT the grid's
    // contract count.
    const dayCount = within(bar).getByText(String(CLASSIFIED_DAY_ROWS))
    expect(
      within(bar).queryByText(String(GRID_CONTRACTS)),
      'the classification footer must not reuse the grid contract count',
    ).toBeNull()

    // It must not call its day rows contracts...
    expect(
      within(bar).queryByText(/عقد/),
      'the classification footer still labels its day rows «عقد» (T01MonthlyGrid.tsx:1357)',
    ).toBeNull()

    // ...and it must describe them truthfully as days.
    const label = dayCount.parentElement?.textContent ?? ''
    expect(label, 'the classification footer must describe classified DAY rows').toMatch(/يوم|أيام/)
    expect(label, 'the classification footer must not call classified day rows contracts').not.toMatch(/عقد/)
  })

  it('leaves the classification count unavailable — never the grid contract count — when the summary is absent', async () => {
    mount({ withSummary: false })
    await chooseDepartment(DEPARTMENT_NAME)

    const bar = await waitFor(() => screen.getByTestId(TESTIDS.t1.classificationTotals), { timeout: 500 })
    // The bar says it failed before the count is judged — the summary request 501s and the
    // hook settles into its error state, never a silent zero.
    await waitFor(() => within(bar).getByText(/تعذّر تحميل إجماليات التصنيف/), { timeout: 500 })

    // An unavailable summary must NOT fall back to `grid.total_row_count` (3): that is a
    // CONTRACT-row count and cannot truthfully stand in for classified-day rows.
    expect(
      within(bar).queryByText(String(GRID_CONTRACTS)),
      'the classification bar repeated the grid contract count as if it were classified days',
    ).toBeNull()

    // Unavailable means NO row-count declaration at all — never the grid's 3 relabelled.
    expect(
      within(bar).queryByText(/محسوب عن/),
      'the classification footer declared a row count borrowed from the grid payload',
    ).toBeNull()
  })

  it('shows the attendance coverage explanation and marks partial classification totals', async () => {
    mount({ coverage: coverageState('partial') })
    await chooseDepartment(DEPARTMENT_NAME)

    const coverage = await waitFor(() => screen.getByTestId(TESTIDS.t1.classificationCoverage), { timeout: 500 })
    expect(within(coverage).getByText('جارٍ تحديث التصنيف تلقائياً…')).toBeTruthy()
    expect(within(screen.getByTestId(TESTIDS.t1.classificationTotals)).getByText('ناقص')).toBeTruthy()
  })

  it('queues a manual classification with the selected department and month when permitted', async () => {
    mount({
      coverage: {
        ...coverageState('none'),
        refresh_state: 'attention',
        refresh_reason: 'تعذّر التحديث بعد ثلاث محاولات.',
        refresh_reason_code: 'retry_budget_exhausted',
        in_flight: 'failed',
        in_flight_error: 'تعذّر التحديث بعد ثلاث محاولات.',
      },
      permissions: ['classification.run.execute'],
    })
    await chooseDepartment(DEPARTMENT_NAME)
    fireEvent.click(await screen.findByRole('button', { name: 'إعادة المحاولة يدوياً' }))

    await waitFor(() => expect(callsTo('POST', /^\/api\/classification\/requests\?/)).toHaveLength(1), {
      timeout: 500,
    })
    const request = new URL(callsTo('POST', /^\/api\/classification\/requests\?/)[0]!.url, window.location.origin)
    expect(request.searchParams.get('scope')).toBe('department')
    expect(request.searchParams.get('ref')).toBe(DEPARTMENT_ID)
    expect(request.searchParams.get('period')).toBe(PERIOD)
  })

  it('keeps attendance coverage visible beside a 403 classification details message', async () => {
    mount({ coverage: coverageState('partial'), summaryStatus: 403 })
    await chooseDepartment(DEPARTMENT_NAME)

    const callouts = await waitFor(() => screen.getByTestId(TESTIDS.t1.classificationCoverage), { timeout: 500 })
    expect(within(callouts).getByText('جارٍ تحديث التصنيف تلقائياً…')).toBeTruthy()
    expect(within(callouts).getByText('لا تملك صلاحية عرض تفاصيل التصنيف.')).toBeTruthy()
  })
})
