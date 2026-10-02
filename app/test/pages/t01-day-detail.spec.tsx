import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ClassificationDayResponse,
  ClassificationSummaryResponse,
  ClassificationTraceStep,
  DayClassificationRow,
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
 * Phase-4, `app/test/pages/t01-day-detail.spec.tsx` (P4-FIX-08's T-1 regression spec,
 * P4-T14 repair scope 4). A NEW file on purpose: the existing P4-T12 assertions in
 * `t01-totals.spec.tsx` stay untouched.
 *
 * The T14 gate found the day tooltip rendering the contract-MONTH's summary values and
 * exposing no trace action:
 *
 *   > `T01MonthlyGrid.tsx:825` displays `ClassificationSummaryRow` monthly values in day
 *   > tooltips; … Wire actual day evidence and the trace action. (gate review, scope 4)
 *
 * What this file pins:
 *
 * 1. **A selected recorded cell fetches `GET /api/classification/day?record=<exact id>`** and
 *    the VISIBLE day detail renders the returned DAY buckets — never the monthly
 *    `ClassificationSummaryRow` values. The two fixtures are deliberately contradictory
 *    (monthly basic `191.0` / unauthorised `0.75` — the gate's own numbers — vs the day's
 *    actual `15.5` / basic `7.5` / authorised OT `1.5` / unauthorised OT `0.5` / rest `2.5`
 *    / holiday `3.5`), so a detail that kept drawing the monthly row fails. The set is the
 *    complete operator-visible one spec §5 lists (actual plus the five buckets); PH allowance
 *    is not part of T-1 and is not asserted.
 * 2. **The day detail exposes a «لماذا هذا الرقم؟» control** backed by the returned `trace_id`;
 *    opening it fetches `GET /api/traces/<trace_id>`, maps the steps through
 *    `classificationTraceToDisplaySteps` and renders them through the existing
 *    `WhyThisNumber` UI. The trace fixture carries distinctive labels/layers — including the
 *    `أولوية` pair a multi-candidate `rule` step produces and the `تجاوز` a `split` that
 *    overrode its default produces — so an unmapped kind table cannot pass; the opened
 *    disclosure is additionally pinned by `§4.5 · G1` / `الناتج النهائي`, chrome unique to the
 *    shared component, so a bespoke lookalike panel cannot pass either.
 * 3. **Blank cells never request `/classification/day`** (INV-7: no record, no read).
 * 4. **F2 / double-click editing is preserved**: double-clicking a recorded cell still opens
 *    the F2 editor, so the day detail's interaction is non-conflicting.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason (before P4-FIX-08).** Today no cell carries a day-detail
 *   interaction, so `data-testid="day-detail"` never renders and the `GET
 *   /api/classification/day` assertion fails — a real missing-render red, not a missing
 *   module (the page, the `useDayClassification` hook and the trace adapter all resolve).
 * - **Reaches the writer.** The page must render the values from the served day response and
 *   the served trace response; the fixtures never pre-render the detail.
 * - **Golden not from the SUT.** The two contradictory number sets are the gate's own
 *   (`191.0` / `0.75`) and the day's authored buckets; the trace labels/layers are from spec
 *   §2.10's mapping.
 * - **Negative control is reachable.** The monthly values the old tooltip used are served and
 *   asserted ABSENT from the day detail; a component that collapses to the monthly row fails.
 * - **Pins sourced.** spec §5 (T-1: "a cell tooltip shows the day's buckets and a 'Why this
 *   number?' trigger … through the existing WhyThisNumber with the adapter"); spec §4
 *   (`GET /classification/day?record=`, `GET /traces/{id}`); DS-11/DS-51 (numbers through the
 *   numeric UI).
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
const CONTRACT_ID = '01CONTRACT0000000T12DAY01'
const PERSON_ID = '01PERSON00000000T12DAY001'
const PERIOD = '2026-08'
const DAYS = 3
const LEGAL_ENTITY_ID = '01LEGALENTITY00000T12DAY01'
const CONTRACT_LABEL = 'فني اختبار · الفوسفات — الشيدية'

const RECORD_DAY_1 = 'RECORD-CLASS-DAY-1'
const RECORD_DAY_3 = 'RECORD-CLASS-DAY-3'
const TRACE_ID = 'TR-CLASS-DAY-1'

const SITE_ROW: SiteRow = {
  id: SITE_ID,
  legal_entity_id: LEGAL_ENTITY_ID,
  client_id: '01CLIENT000000000T12DAY01',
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

/** Day 1 recorded, day 2 blank (INV-7), day 3 recorded. */
const CELL_OVERRIDES: Record<number, Partial<GridCell>> = {
  1: { hours: '8.0', source: 'آلي', record_id: RECORD_DAY_1, version: 1 },
  3: { hours: '9.0', source: 'آلي', record_id: RECORD_DAY_3, version: 1 },
}

function gridCell(day: number): GridCell {
  return { ...BASE_CELL, day, date: dateOf(day), ...CELL_OVERRIDES[day] }
}

const GRID_TOTALS: GridTotals = {
  actual: '17.0',
  matloub: '24.0',
  basic: null,
  ot_authorised: null,
  ot_unauthorised: null,
  rest: null,
  holiday: null,
}

function buildGridResponse(): GridResponse {
  const cells = Array.from({ length: DAYS }, (_, i) => gridCell(i + 1))
  const row: GridContractRow = {
    employment_contract_id: CONTRACT_ID,
    site_id: SITE_ID,
    department_id: DEPARTMENT_ID,
    department_name_ar: DEPARTMENT_NAME,
    job_title_ar: 'فني اختبار',
    attendance_type: 'شفتات',
    pattern_code: 'PAT-DAY',
    cells,
    totals: GRID_TOTALS,
  }
  const group: GridPersonGroup = {
    person_id: PERSON_ID,
    job_no: 'T12-DAY-01',
    name_ar: 'اختبار تفصيل اليوم',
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
      hours: '17.0',
      headcount: 1,
      locked: false,
    })),
    total_row_count: 1,
    total_person_count: 1,
    groups_with_alerts: 0,
    totals: { ...GRID_TOTALS, actual: '17.0' },
    generated_at: '2026-08-15T06:00:00.000Z',
    trace_id: '01TRACE0000000000T12DAY01',
  }
}

// ── the contradictory classification fixtures ─────────────────────────────────
//
// The monthly row is the gate's evidence (191 basic, 0.75 unauthorised). The day rows are
// different on purpose, so the two can never be confused by a passing test.

const MONTHLY_ACTUAL = '205.0'
const MONTHLY_BASIC = '191.0'
const MONTHLY_OT_AUTH = '6.5'
const MONTHLY_OT_UNAUTH = '0.75'
const MONTHLY_REST = '11.5'
const MONTHLY_HOLIDAY = '4.25'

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
        actual: bucket(MONTHLY_ACTUAL, 738000),
        basic: bucket(MONTHLY_BASIC, 687600),
        overtime_authorised: bucket(MONTHLY_OT_AUTH, 23400),
        overtime_unauthorised: bucket(MONTHLY_OT_UNAUTH, 2700),
        rest_day: bucket(MONTHLY_REST, 41400),
        holiday: bucket(MONTHLY_HOLIDAY, 15300),
        ph_allowance: bucket('0', 0),
        qualifying_days: 3,
      },
    ],
    totals: {
      actual: bucket(MONTHLY_ACTUAL, 738000),
      basic: bucket(MONTHLY_BASIC, 687600),
      overtime_authorised: bucket(MONTHLY_OT_AUTH, 23400),
      overtime_unauthorised: bucket(MONTHLY_OT_UNAUTH, 2700),
      rest_day: bucket(MONTHLY_REST, 41400),
      holiday: bucket(MONTHLY_HOLIDAY, 15300),
      ph_allowance: bucket('0', 0),
      qualifying_days: 3,
    },
    total_row_count: 1,
  }
}

/**
 * The day's complete operator-visible classification set (spec §5): actual 15.5h = basic
 * 7.5h + overtime 2h (authorised 1.5h + unauthorised 0.5h) + rest 2.5h + holiday 3.5h. Every
 * value is distinct at one decimal place, so `Hours.toDecimalHours()` and `<Num kind="hours">`
 * render the same string and no two buckets can be confused for one another. PH allowance is
 * NOT part of T-1's operator-visible set and is not asserted.
 */
const DAY_ACTUAL = '15.5'
const DAY_BASIC = '7.5'
const DAY_OT_AUTHORISED = '1.5'
const DAY_OT_UNAUTHORISED = '0.5'
const DAY_REST = '2.5'
const DAY_HOLIDAY = '3.5'

function dayRow(recordId: string, overrides: Partial<DayClassificationRow> = {}): DayClassificationRow {
  return {
    id: `DC-${recordId}`,
    legal_entity_id: LEGAL_ENTITY_ID,
    attendance_record_id: recordId,
    employment_contract_id: CONTRACT_ID,
    person_id: PERSON_ID,
    entry_date: dateOf(1),
    roster_seconds: 28800,
    roster_day_kind: 'work',
    // Exact integer-second continuity: 27000 + 7200 + 9000 + 12600 = 55800, and
    // 5400 + 1800 = 7200.
    actual_seconds: 55800,
    basic_seconds: 27000,
    overtime_seconds: 7200,
    rest_day_seconds: 9000,
    holiday_seconds: 12600,
    ph_allowance_seconds: 0,
    authorised_overtime_seconds: 5400,
    unauthorised_overtime_seconds: 1800,
    midnight_split_applied: false,
    midnight_split_source: null,
    rule_set_id: 'RS-DAY',
    rule_set_version: 1,
    classifier_version: 1,
    trace_id: TRACE_ID,
    classification_source: 'roster_comparison',
    standard_day_applied: false,
    qualifies_as_worked_day: true,
    resolved_multipliers: {},
    midnight_decision_id: null,
    input_hash: `hash-${recordId}`,
    computed_at: '2026-08-01T06:00:00+03:00',
    computed_by_run_id: 'CRUN-DAY',
    ...overrides,
  }
}

function buildDayResponse(recordId: string): ClassificationDayResponse {
  return {
    day_classification: dayRow(recordId, {
      trace_id: recordId === RECORD_DAY_1 ? TRACE_ID : `TR-${recordId}`,
    }),
    open_queue_items: [],
    trace_id: recordId === RECORD_DAY_1 ? TRACE_ID : `TR-${recordId}`,
  }
}

// ── the trace fixture: distinctive labels, first استهداف/أولوية pair, a تجاوز split ──

const TRACE_LABEL_FORMULA = 'صيغة الأساسي المميّزة'
const TRACE_LABEL_SPLIT = 'انقسام منتصف الليل المميّز'
const TRACE_LABEL_OUTPUT = 'ناتج اليوم المميّز'

const TRACE_STEPS: ClassificationTraceStep[] = [
  {
    kind: 'input',
    label: 'مدخل يوم مميّز',
    from: `attendance_record#${RECORD_DAY_1}`,
    value: '46800',
    unit: 's',
  },
  {
    kind: 'rule',
    label: 'قاعدة مصدر التصنيف',
    from: 'scope=system',
    ruleId: 'RULE-CS-DAY-1',
    matched: [
      { rule_id: 'RULE-CS-DAY-1', scope: 'system', priority: 0, because: 'scope=system', won: true },
      { rule_id: 'RULE-CS-DAY-2', scope: 'site', priority: 10, because: 'scope=site(JPMC)', won: false },
    ],
  },
  {
    kind: 'formula',
    label: TRACE_LABEL_FORMULA,
    from: 'spec §2.2',
    expr: 'basic = MIN(46800, 28800)',
  },
  {
    kind: 'split',
    label: TRACE_LABEL_SPLIT,
    from: 'midnight_ph_decision#MPD-DAY-1',
    defaultSource: 'overtime_first',
    chosenSource: 'basic_first',
  },
  {
    kind: 'output',
    label: TRACE_LABEL_OUTPUT,
    from: `day_classification#DC-${RECORD_DAY_1}`,
    value: '46800',
    unit: 's',
  },
]

// ── the fetch stub (PD-164) ───────────────────────────────────────────────────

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
          JSON.stringify({
            code: 'NoRouteInSpec',
            message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
            message_en: `t01-day-detail.spec.tsx has no route for ${method} ${url}`,
          }),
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
  serve('GET', /^\/api\/classification\/summary/, { body: buildSummaryResponse() })
  serve('GET', /^\/api\/classification\/day/, { body: buildDayResponse(RECORD_DAY_1) })
  serve('GET', /^\/api\/traces\//, {
    body: {
      id: TRACE_ID,
      subject: { attendance_record_id: RECORD_DAY_1 },
      producedValue: null,
      steps: TRACE_STEPS,
      ruleSetId: 'RS-DAY',
      ruleSetVersion: 1,
      computedAt: '2026-08-01T06:00:00+03:00',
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

function contractRowEl(label = CONTRACT_LABEL): HTMLElement {
  const summary = screen.queryByText(label)
  if (!summary) throw new Error(`no element renders contract summary ${label}`)
  const row = summary.closest<HTMLElement>('[dir="ltr"]')
  if (!row) throw new Error(`no LTR-wrapped row contains ${label}`)
  expect(screen.queryByText(CONTRACT_ID)).toBeNull()
  return row
}

function dayCellEl(rowEl: HTMLElement, day: number): HTMLElement {
  const cells = Array.from(rowEl.querySelectorAll<HTMLElement>('[tabindex]'))
  const found = cells[day - 1]
  if (!found) throw new Error(`row carries ${cells.length} day cells, none at index ${day - 1}`)
  return found
}

function dayRequests() {
  return calls.filter((call) => call.method === 'GET' && /^\/api\/classification\/day/.test(call.url))
}

function dayDetail(): HTMLElement {
  const found = screen.queryByTestId(TESTIDS.t1.dayDetail)
  if (!found) {
    throw new Error(
      'selecting a recorded cell rendered no [data-testid="day-detail"] — the day detail is still the ' +
        'monthly-summary tooltip (T01MonthlyGrid.tsx:825)',
    )
  }
  return found
}

/**
 * The «لماذا هذا الرقم؟» control: the page's own testid, else the WhyThisNumber marker.
 * `isMarker` says whether clicking it also expands the shared WhyThisNumber panel — when it
 * does not, the caller still has to expand that marker after the trace arrives.
 */
function whyControl(container: HTMLElement): { el: HTMLElement; isMarker: boolean } {
  const byTestId = container.querySelector<HTMLElement>(`[data-testid="${TESTIDS.t1.dayDetailWhy}"]`)
  if (byTestId) return { el: byTestId, isMarker: false }
  const marker = Array.from(container.querySelectorAll<HTMLElement>('button[title="لماذا هذا الرقم؟"]'))[0]
  if (marker) return { el: marker, isMarker: true }
  const byText = Array.from(container.querySelectorAll<HTMLElement>('button')).find((button) =>
    (button.textContent ?? '').includes('لماذا هذا الرقم؟'),
  )
  if (byText) return { el: byText, isMarker: false }
  throw new Error('the day detail exposes no «لماذا هذا الرقم؟» control')
}

/** A real user selects a cell by clicking it; jsdom needs the focus dispatched explicitly. */
function selectCell(cell: HTMLElement) {
  fireEvent.focus(cell)
  fireEvent.click(cell)
}

async function openDayDetail(day: number): Promise<HTMLElement> {
  const row = await waitFor(() => contractRowEl(), { timeout: 500 })
  selectCell(dayCellEl(row, day))
  return waitFor(() => dayDetail(), { timeout: 500 })
}

describe('P4-FIX-08 · T-1 day detail renders the day read, not the contract-month summary', () => {
  it('selecting a recorded cell requests /classification/day by its exact record id and shows the DAY buckets', async () => {
    mount()
    await chooseDepartment(DEPARTMENT_NAME)
    const detail = await openDayDetail(1)

    // The exact record id, not the contract's / person's / department's.
    const request = await waitFor(
      () => {
        const found = dayRequests().find(
          (call) => new URL(call.url, 'http://t01.test').searchParams.get('record') === RECORD_DAY_1,
        )
        if (!found) {
          throw new Error(
            'selecting a recorded cell sent no GET /api/classification/day?record=<record id> — the ' +
              'tooltip still reads the monthly ClassificationSummaryRow (T01MonthlyGrid.tsx:825)',
          )
        }
        return found
      },
      { timeout: 500 },
    )
    expect(new URL(request.url, 'http://t01.test').pathname).toBe('/api/classification/day')

    // The complete operator-visible classification set (spec §5), each through the numeric UI
    // convention (a .num render, never Arabic prose).
    for (const value of [
      DAY_ACTUAL,
      DAY_BASIC,
      DAY_OT_AUTHORISED,
      DAY_OT_UNAUTHORISED,
      DAY_REST,
      DAY_HOLIDAY,
    ]) {
      const rendered = within(detail).getAllByText(value)
      expect(rendered.length, `the day detail omits the day bucket ${value}`).toBeGreaterThan(0)
      expect(
        rendered.every((element) => element.closest('.num') !== null),
        `the day detail renders ${value} outside the numeric UI (.num)`,
      ).toBe(true)
    }

    // The monthly summary values the old tooltip used must NOT appear in the day detail.
    for (const monthly of [
      MONTHLY_ACTUAL,
      MONTHLY_BASIC,
      MONTHLY_OT_AUTH,
      MONTHLY_OT_UNAUTH,
      MONTHLY_REST,
      MONTHLY_HOLIDAY,
    ]) {
      expect(
        within(detail).queryAllByText(monthly).length,
        `the day detail still renders the monthly summary value ${monthly}`,
      ).toBe(0)
    }
  })

  it('a blank cell never requests /classification/day (INV-7: no record, no read)', async () => {
    mount()
    await chooseDepartment(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(), { timeout: 500 })
    // Day 2 has GridCell.record_id === null.
    selectCell(dayCellEl(row, 2))
    // Let any erroneous request settle.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(dayRequests(), 'a blank cell must not ask the server for a day classification').toHaveLength(0)
  })

  it('renders the mapped classification trace through WhyThisNumber when «لماذا هذا الرقم؟» is opened', async () => {
    mount()
    await chooseDepartment(DEPARTMENT_NAME)
    const detail = await openDayDetail(1)

    const why = whyControl(detail)
    fireEvent.click(why.el)

    // Opening the control fetches the trace by the row's returned trace_id.
    await waitFor(
      () => {
        const found = calls.find(
          (call) => call.method === 'GET' && call.url === `/api/traces/${TRACE_ID}`,
        )
        if (!found) {
          throw new Error(
            `the «لماذا هذا الرقم؟» control sent no GET /api/traces/${TRACE_ID} — the trace action is missing`,
          )
        }
      },
      { timeout: 500 },
    )

    // The mapped steps must be visible. If the control only enabled the read (it is not the
    // marker), the shared WhyThisNumber marker still has to be expanded. The adapter's
    // `أولوية`/`تجاوز` layers are the proof the classification adapter ran, not the phase-0
    // kind table.
    if (!why.isMarker && !screen.queryByText('§4.5 · G1')) {
      const marker = screen.queryAllByTitle('لماذا هذا الرقم؟')[0]
      if (marker) fireEvent.click(marker)
    }
    // `§4.5 · G1` and `الناتج النهائي` are the opened disclosure's own chrome, unique to the
    // existing shared `WhyThisNumber` (`src/ui/Trace.tsx`): a bespoke lookalike panel cannot
    // fake them without re-implementing that component.
    await waitFor(() => expect(screen.getByText('§4.5 · G1')).toBeTruthy(), { timeout: 500 })
    expect(screen.getByText('الناتج النهائي')).toBeTruthy()

    expect(screen.getByText(TRACE_LABEL_FORMULA)).toBeTruthy()
    expect(screen.getByText(TRACE_LABEL_SPLIT)).toBeTruthy()
    expect(screen.getByText(TRACE_LABEL_OUTPUT)).toBeTruthy()

    // Distinctive layers: the multi-candidate rule yields أولوية and the override split تجاوز.
    expect(screen.getByText('أولوية')).toBeTruthy()
    expect(screen.getByText('تجاوز')).toBeTruthy()
  })

  // Owner report, 27 Sep: «إغلاق» closed the panel and it reopened at once. Closing
  // unmounted the focused button, focus fell to <body>, and the re-render's fresh cell ref
  // re-focused the last-focused cell, whose onFocus selected the day again. Real `.focus()`
  // calls (not synthetic focus events) are what move document.activeElement here.
  async function openWithRealFocus(): Promise<HTMLElement> {
    mount()
    await chooseDepartment(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(), { timeout: 500 })
    const cell = dayCellEl(row, 1)
    cell.focus()
    fireEvent.click(cell)
    return waitFor(() => dayDetail(), { timeout: 500 })
  }

  async function expectStaysClosed() {
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByText(/تفصيل اليوم — يوم/), 'the day detail reopened after closing').toBeNull()
  }

  it('«إغلاق» closes the day detail and it stays closed', async () => {
    const detail = await openWithRealFocus()
    const close = within(detail).getByRole('button', { name: 'إغلاق' })
    close.focus()
    fireEvent.click(close)
    await expectStaysClosed()
  })

  it('a press outside the day detail closes it and it stays closed', async () => {
    await openWithRealFocus()
    ;(document.activeElement as HTMLElement | null)?.blur()
    fireEvent.pointerDown(document.body)
    await expectStaysClosed()
  })

  it('Escape closes the day detail', async () => {
    await openWithRealFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    await expectStaysClosed()
  })

  it('a press inside the day detail keeps it open', async () => {
    const detail = await openWithRealFocus()
    fireEvent.pointerDown(detail)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(dayDetail()).toBeTruthy()
  })

  it('preserves the F2 editor: double-clicking a recorded cell still opens it', async () => {
    mount()
    await chooseDepartment(DEPARTMENT_NAME)
    const row = await waitFor(() => contractRowEl(), { timeout: 500 })

    fireEvent.doubleClick(dayCellEl(row, 1))
    await waitFor(() => expect(screen.getByRole('spinbutton')).toBeTruthy(), { timeout: 500 })
  })
})
