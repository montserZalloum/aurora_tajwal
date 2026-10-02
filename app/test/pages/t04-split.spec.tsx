import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  PersonDayClassificationRow,
  PersonDayResponse,
  PersonDayTotal,
  PersonMonthContractStrip,
  PersonMonthDayCell,
  AttendanceMonthSummary,
  PersonMonthResponse,
  PersonMonthTotals,
  PersonRow,
} from '@tajwal/contracts'
import T04EmployeeMonth from '../../src/pages/attendance/T04EmployeeMonth'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'
import { fmtDate } from '../../src/lib/format'

/**
 * Phase-4, `app/test/pages/t04-split.spec.tsx` (P4-T12's focused page spec):
 * T-4 renders the person-day classification split and the concurrency check from
 * `GET /classification/person-day`, verbatim and only when the server supplies them
 * (spec §5; gate.md §2's `t04-split.spec.tsx` row; FR-EMP-16; §5.4.5).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason (before P4-T12).** The assertions read the
 *   `[data-testid="person-day-classification"]` card the wiring lane adds; before it the
 *   `getByTestId` fails against a real missing render, not a missing module.
 * - **Reaches the writer.** The stub answers the classification route; the statutory
 *   values are the server's, so a client that re-splits the month cannot fake them.
 * - **Golden not from the SUT.** The chosen seconds give hours (`6.5`, `2.5`) that are
 *   NOT day-of-month labels and NOT the month's own totals — a client-side invention
 *   cannot land on them by accident.
 * - **Negative control is reachable.** With the person-day route ABSENT the card must
 *   not exist at all (the second test) — an unavailable compliance view is never
 *   rendered as a zero.
 * - **Pins sourced.** spec §5 (T-4), `gate.md` §2, §5.4.5 (the UI says which check ran).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T4 = screenDef('T-4')

const JOB_NO = '90001'
const PERSON_ID = '01PERSON00000000T12T04STUB1'
const PERSON_NAME_AR = 'اختبار تقسيم الشخص-اليوم'
const CONTRACT_ID = '01CONTRACT0000000T12T04ST1'
const JOB_TITLE_AR = 'فني اختبار'
const SITE_ID = '01SITE00000000000T12T04ST1'
const SITE_NAME_AR = 'موقع الاختبار'
const CONTRACT_LABEL = `${JOB_TITLE_AR} · ${SITE_NAME_AR}`
const DEPARTMENT_ID = '01DEPT0000000000T12T04ST1'
const DEPARTMENT_NAME_AR = 'قسم الاختبار'
const PERIOD = '2026-08'
const DAYS = 3

function dateOf(day: number): string {
  return `${PERIOD}-${String(day).padStart(2, '0')}`
}

const BASE_CELL: Omit<PersonMonthDayCell, 'day' | 'date'> = {
  // PD-673 R9/R6 — an ordinary day: not exempt, and no open `unpaired_punch`/`orphan_out`
  // for this person-day. `t04-segments.spec.tsx` is where a `true` is asserted.
  contract_exempt: false,
  has_open_evidence: false,
  segments: [],
  superseded_segments: [],
  attendance_record_id: null,
  payable_seconds: null,
  hours: null,
  day_kind: 'عمل',
  source: null,
  adjusted: false,
  corrected: false,
  crosses_midnight: false,
  out_of_roster: false,
  out_of_roster_accepted: false,
  times_unknown: false,
  locked: false,
  suggested_seconds: null,
  // G-21: the server's day fact; these specs are about hours and blanks, not attendance.
  attendance: {
    employment_contract_id: '',
    date: '',
    status: 'not_assessed',
    absence_rule_id: null,
    pending_reasons: [],
    lateness: null,
    lateness_not_assessed: null,
    leave_paid: null,
  },
}

const NO_ATTENDANCE: AttendanceMonthSummary = {
  present_days: 0,
  absent_days: 0,
  pending_days: 0,
  not_assessed_days: 0,
  late_days: 0,
  late_seconds: 0,
  lateness_not_assessed_days: 0,
  absent_dates: [],
  pending_dates: [],
}

const CELLS: readonly PersonMonthDayCell[] = Array.from({ length: DAYS }, (_, i) => ({
  ...BASE_CELL,
  day: i + 1,
  date: dateOf(i + 1),
  attendance_record_id: `RECORD-DAY-${i + 1}`,
  payable_seconds: { seconds: 28800 },
  hours: '8.0',
  source: 'آلي',
}))

const TOTALS: PersonMonthTotals = {
  device: { seconds: 28800 },
  payable: { seconds: 28800 },
  required: { seconds: 28800 },
  basic: null,
  ot_authorised: null,
  ot_unauthorised: null,
  rest: null,
  holiday: null,
  recorded_days: 3,
  zero_days: 0,
  out_of_roster_days: 0,
  unaccepted_out_of_roster_days: 0,
  adjusted_days: 0,
}

const STRIP: PersonMonthContractStrip = {
  employment_contract_id: CONTRACT_ID,
  classification_coverage: {
    status: 'complete', records: DAYS, classified: DAYS, missing: 0, stale: 0, halted: 0,
    in_flight: null, in_flight_error: null, last_run_at: null,
  },
  job_title_ar: JOB_TITLE_AR,
  department_id: DEPARTMENT_ID,
  department_name_ar: DEPARTMENT_NAME_AR,
  site_id: SITE_ID,
  site_name_ar: SITE_NAME_AR,
  attendance_type: 'شهري',
  employed_days: DAYS,
  cells: CELLS,
  totals: TOTALS,
  attendance: NO_ATTENDANCE,
}

const PERSON_DAYS: readonly PersonDayTotal[] = Array.from({ length: DAYS }, (_, i) => ({
  day: i + 1,
  date: dateOf(i + 1),
  payable_seconds: { seconds: 28800 },
  hours: '8.0',
  claimant_contract_count: 1,
  record_count: 1,
  alert: null,
}))

function buildMonthResponse(): PersonMonthResponse {
  return {
    person_id: PERSON_ID,
    person_name_ar: PERSON_NAME_AR,
    job_no: JOB_NO,
    period: PERIOD,
    days_in_month: DAYS,
    classification_coverage: {
      status: 'complete', records: DAYS, classified: DAYS, missing: 0, stale: 0, halted: 0,
      in_flight: null, in_flight_error: null, last_run_at: null,
    },
    rows: [STRIP],
    total_row_count: 1,
    totals: TOTALS,
    attendance: NO_ATTENDANCE,
    person_days: PERSON_DAYS,
    alerts: [],
    locked_days: [],
    trace_id: '01TRACE0000000000T12T04ST1',
  }
}

/**
 * The statutory split the server supplies: day 1 is 6.5 h basic + 2.5 h statutory
 * overtime (a totals-only site, so `day_sum_only`); day 2 is 8 h basic + 8 h overtime
 * over the 8 h statutory day (a timed site, `time_overlap`). `23400`/`9000` seconds —
 * distinctive hours a client re-split of the month's 8 h days cannot produce.
 */
function buildPersonDayResponse(): PersonDayResponse {
  const rows: PersonDayClassificationRow[] = [
    {
      id: 'PDC-1',
      legal_entity_id: 'TAJWAL',
      person_id: PERSON_ID,
      entry_date: dateOf(1),
      total_actual_seconds: 23400,
      summed_contract_seconds: 23400,
      interval_union_seconds: null,
      overlap_seconds: null,
      cross_contract_overlap_open: false,
      cross_date_overlap_seconds: 0,
      cross_date_overlap_dates: [],
      statutory_basic_seconds: 23400,
      statutory_overtime_seconds: 9000,
      contract_count: 1,
      contributing_contract_ids: [CONTRACT_ID],
      trace_id: null,
      concurrency_check_kind: 'day_sum_only',
      over_16h: false,
      over_24h: false,
      statutory_day_seconds: 28800,
      computed_at: '2026-09-01T06:00:00.000Z',
      superseded_at: null,
      superseded_by: null,
    },
    {
      id: 'PDC-2',
      legal_entity_id: 'TAJWAL',
      person_id: PERSON_ID,
      entry_date: dateOf(2),
      total_actual_seconds: 57600,
      summed_contract_seconds: 57600,
      interval_union_seconds: 57600,
      overlap_seconds: 0,
      cross_contract_overlap_open: false,
      cross_date_overlap_seconds: 0,
      cross_date_overlap_dates: [],
      statutory_basic_seconds: 28800,
      statutory_overtime_seconds: 28800,
      contract_count: 1,
      contributing_contract_ids: [CONTRACT_ID],
      trace_id: null,
      concurrency_check_kind: 'time_overlap',
      over_16h: false,
      over_24h: false,
      statutory_day_seconds: 28800,
      computed_at: '2026-09-01T06:00:00.000Z',
      superseded_at: null,
      superseded_by: null,
    },
    {
      id: 'PDC-3',
      legal_entity_id: 'TAJWAL',
      person_id: PERSON_ID,
      entry_date: dateOf(3),
      total_actual_seconds: 43200,
      summed_contract_seconds: 57600,
      interval_union_seconds: 43200,
      overlap_seconds: 14400,
      cross_contract_overlap_open: true,
      cross_date_overlap_seconds: 3600,
      cross_date_overlap_dates: [dateOf(4)],
      statutory_basic_seconds: 28800,
      statutory_overtime_seconds: 14400,
      contract_count: 2,
      contributing_contract_ids: [CONTRACT_ID, CONTRACT_ID_2],
      trace_id: null,
      concurrency_check_kind: 'time_overlap',
      over_16h: false,
      over_24h: false,
      statutory_day_seconds: 28800,
      computed_at: '2026-09-01T06:00:00.000Z',
      superseded_at: null,
      superseded_by: null,
    },
  ]
  return { rows, total_row_count: rows.length }
}

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | ((match: RegExpExecArray) => Reply) }

let routes: Route[] = []
let calls: Array<{ method: string; url: string }> = []

function serve(method: string, path: RegExp, reply: Route['reply']) {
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
        if (route.method !== method) continue
        const match = route.path.exec(url)
        if (!match) continue
        const reply = typeof route.reply === 'function' ? route.reply(match) : route.reply
        return Promise.resolve(
          new Response(JSON.stringify(reply.body), {
            status: reply.status ?? 200,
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

const PERSON_ROW: PersonRow = {
  id: PERSON_ID,
  legal_entity_id: 'TAJWAL',
  master_job_number: JOB_NO,
  name_ar: PERSON_NAME_AR,
  name_en: null,
  nationality_id: null,
  hire_date: '2020-01-01',
  gender: null,
  status: 'active',
  ss_enrolled: false,
  ss_enrolled_from: null,
  ss_number: null,
  fingerprint_exempt: false,
  primary_contract_id: null,
  phone: null,
  notes: null,
  merged_into_person_id: null,
  merged: false,
  archived_at: null,
  created_at: '2020-01-01T00:00:00+03:00',
}

function mount() {
  serve('GET', /^\/api\/persons(\?.*)?$/, { body: { rows: [PERSON_ROW], total_row_count: 1, totals: {} } })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T4.path]}>
        <T04EmployeeMonth screen={T4} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function openMonth() {
  mount()
  const input = screen.getByPlaceholderText('اسم أو رقم وظيفي…')
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: JOB_NO } })
  fireEvent.click(await waitFor(() => screen.getByTestId(TESTIDS.t4.personSearchOption), { timeout: 1500 }))
  return waitFor(
    () => {
      const name = screen.queryByText(CONTRACT_LABEL)
      const strip = name?.closest<HTMLElement>('[dir="ltr"]')
      if (!strip) throw new Error('T-4 never rendered the person-month strip')
      expect(screen.queryByText(CONTRACT_ID)).toBeNull()
      return strip
    },
    { timeout: 500 },
  )
}

describe('P4 · T-4 renders the person-day classification split from the server', () => {
  it('asks for the person-day layer and renders the statutory split and the check actually run', async () => {
    serve('GET', /^\/api\/attendance\/person-month/, { body: buildMonthResponse() })
    serve('GET', /^\/api\/classification\/person-day/, { body: buildPersonDayResponse() })
    await openMonth()

    const [call] = await waitFor(
      () => {
        const found = calls.filter((entry) => /^\/api\/classification\/person-day/.test(entry.url))
        if (found.length === 0) throw new Error('T-4 sent no GET /api/classification/person-day')
        return found
      },
      { timeout: 500 },
    )
    const url = new URL(call.url, 'http://t04.test')
    expect(url.searchParams.get('person')).toBe(PERSON_ID)
    expect(url.searchParams.get('period')).toBe(PERIOD)

    const card = await waitFor(() => screen.getByTestId(TESTIDS.t4.personDayClassification), { timeout: 500 })
    // Day 1: 6.5 h statutory basic + 2.5 h statutory overtime (23400 / 9000 seconds).
    expect(within(card).getAllByText('6.5').length, 'the statutory basic split is missing').toBeGreaterThan(0)
    expect(within(card).getAllByText('2.5').length, 'the statutory overtime split is missing').toBeGreaterThan(0)
    // §5.4.5: the screen says WHICH check ran, in the contract's own vocabulary.
    expect(within(card).getByText('طريقة الفحص:')).toBeTruthy()
    expect(within(card).getByText(/بمجموع اليوم فقط/)).toBeTruthy()
    expect(within(card).getByText('بالنطاق الزمني')).toBeTruthy()
    expect(within(card).getAllByText('مجموع اليوم').length, 'the totals-only per-day badge is missing').toBeGreaterThan(0)
    expect(within(card).getByTestId(TESTIDS.t4.overlapFlag)).toBeTruthy()
    expect(within(card).getByTestId(TESTIDS.t4.moneyBlocked).textContent).toMatch(/الرواتب والفوترة/)
    expect(within(card).getAllByTestId(TESTIDS.t4.overlapDetails)).toHaveLength(1)
    const cleanDay = within(card).getAllByTestId(TESTIDS.t4.row)
      .find((row) => row.getAttribute('data-row-key') === dateOf(2))
    expect(cleanDay).toBeTruthy()
    expect(cleanDay?.querySelector(`[data-testid="${TESTIDS.t4.overlapFlag}"]`)).toBeNull()
    const overlapDay = within(card).getAllByTestId(TESTIDS.t4.row)
      .find((row) => row.getAttribute('data-row-key') === dateOf(3))
    expect(overlapDay?.textContent).toContain('ساعات متداخلة بين العقود')
    expect(within(overlapDay!).getByTestId(TESTIDS.t4.overlapSeconds).textContent).toContain('5:00')
    expect(within(overlapDay!).getByTestId(TESTIDS.t4.crossDateOverlapSeconds).textContent).toContain('1:00')
    expect(within(overlapDay!).getByTestId(TESTIDS.t4.sameDateOverlapSeconds).textContent).toContain('4:00')
    expect(within(overlapDay!).getByTestId(TESTIDS.t4.overlapActual).textContent).toContain('12')
    expect(within(overlapDay!).getByTestId(TESTIDS.t4.summedSeconds).textContent).toContain('16')
    expect(within(overlapDay!).getByTestId(TESTIDS.t4.overlapDates).textContent).toContain(fmtDate(dateOf(4)))
    expect(overlapDay?.textContent).toContain('من أصل 16:00 مسجلة')
  })

  it('renders no person-day card at all when the classification layer is unavailable', async () => {
    serve('GET', /^\/api\/attendance\/person-month/, { body: buildMonthResponse() })
    // No person-day route served.
    await openMonth()

    expect(screen.queryByTestId(TESTIDS.t4.personDayClassification), 'T-4 invented a compliance view').toBeNull()
    // The month itself still renders — the missing classification layer is not fatal.
    expect(screen.getAllByText(JOB_TITLE_AR).length).toBeGreaterThan(0)
  })
})

/**
 * Phase-4, `t04-split.spec.tsx` (P4-FIX-17, PD-352): T-4's PER-CONTRACT Phase-4 buckets.
 *
 * `gate.md` §3 item 5 asks T-4 for «two contract rows with 0 overtime each»; `spec.md` §5's
 * T-4 bullet asks for «per-contract bucket columns from the summary filtered by contract».
 * PD-352 routes that through the response the screen already reads — the person-month READ
 * fills `PersonMonthTotals.{basic, ot_authorised, ot_unauthorised, rest, holiday}` from
 * `day_classification` — so the screen renders them beside «فعلي / جهاز» in each strip's
 * label block (`data-testid="strip-buckets"`) and in the «إجماليات الشهر» card
 * (`data-testid="month-totals"`).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason (before P4-FIX-17).** The strip's `[data-testid="strip-buckets"]`
 *   does not exist, so the `getByTestId` fails against a real missing render, not a missing
 *   module.
 * - **Reaches the writer.** The stub carries the server's numbers; a client that invents a
 *   bucket cannot land on these decimals (whole-hour values chosen to be `toString()`-stable).
 * - **Negative control is reachable.** The second strip carries `null` buckets and must render
 *   «—» for each of the five — never «0.0» — while its `payable` is still its own number.
 * - **Pins sourced.** `gate.md` §3 item 5, `spec.md` §5 (T-4), PD-352, INV-7/INV-9.
 */

const CONTRACT_ID_2 = '01CONTRACT0000000T12T04ST2'
const JOB_TITLE_AR_2 = 'فني اختبار T-4 (٢)'
const CONTRACT_LABEL_2 = `${JOB_TITLE_AR_2} · ${SITE_NAME_AR}`

/** Whole hours, so `hoursDisplay`'s one-decimal render is the exact string, not a rounding. */
const CLASSIFIED_STRIP_TOTALS: PersonMonthTotals = {
  ...TOTALS,
  basic: { seconds: 28800 }, // 8
  ot_authorised: { seconds: 3600 }, // 1
  ot_unauthorised: { seconds: 7200 }, // 2
  rest: { seconds: 10800 }, // 3
  holiday: { seconds: 14400 }, // 4
}

/** The contract's classification has not run: all five stay «—», never a fabricated 0. */
const UNCLASSIFIED_STRIP_TOTALS: PersonMonthTotals = {
  ...TOTALS,
  basic: null,
  ot_authorised: null,
  ot_unauthorised: null,
  rest: null,
  holiday: null,
}

/** Distinct from every strip value, so the card's binding is the card's own. */
const BUCKET_MONTH_TOTALS: PersonMonthTotals = {
  ...TOTALS,
  basic: { seconds: 36000 }, // 10
  ot_authorised: { seconds: 25200 }, // 7
  ot_unauthorised: { seconds: 32400 }, // 9
  rest: { seconds: 39600 }, // 11
  holiday: { seconds: 43200 }, // 12
}

function buildBucketsResponse(): PersonMonthResponse {
  return {
    ...buildMonthResponse(),
    rows: [
      { ...STRIP, employment_contract_id: CONTRACT_ID, totals: CLASSIFIED_STRIP_TOTALS },
      {
        ...STRIP,
        employment_contract_id: CONTRACT_ID_2,
        job_title_ar: JOB_TITLE_AR_2,
        totals: UNCLASSIFIED_STRIP_TOTALS,
      },
    ],
    total_row_count: 2,
    totals: BUCKET_MONTH_TOTALS,
  }
}

/** The strip element for a contract summary; the opaque id remains only a wire/test key. */
function stripEl(contractId: string, label: string): HTMLElement {
  const name = screen.getByText(label)
  const el = name.closest<HTMLElement>('[dir="ltr"]')
  if (!el) throw new Error(`no dir="ltr" strip contains ${label}`)
  expect(screen.queryByText(contractId)).toBeNull()
  return el
}

describe('P4 · T-4 renders the per-contract Phase-4 buckets from the server (PD-352)', () => {
  it('renders the five values on a classified strip, «—» on an unclassified one, and the month card totals', async () => {
    serve('GET', /^\/api\/attendance\/person-month/, { body: buildBucketsResponse() })
    await openMonth()

    const classifiedBuckets = within(stripEl(CONTRACT_ID, CONTRACT_LABEL)).getByTestId(TESTIDS.t4.stripBuckets)
    for (const [value, field] of [
      ['8', 'basic'],
      ['1', 'ot_authorised'],
      ['2', 'ot_unauthorised'],
      ['3', 'rest'],
      ['4', 'holiday'],
    ] as const) {
      expect(
        within(classifiedBuckets).getAllByText(value).length,
        `the strip does not render its ${field} bucket (${value})`,
      ).toBeGreaterThan(0)
    }

    const unclassifiedBuckets = within(stripEl(CONTRACT_ID_2, CONTRACT_LABEL_2)).getByTestId(TESTIDS.t4.stripBuckets)
    expect(
      within(unclassifiedBuckets).getAllByText('—').length,
      'an unclassified strip must render «—» for each of the five buckets',
    ).toBe(5)
    expect(
      within(unclassifiedBuckets).queryByText('0'),
      'an unclassified bucket is «not computed yet», never a zero',
    ).toBeNull()
    expect(within(unclassifiedBuckets).queryByText('0.0')).toBeNull()

    const card = screen.getByTestId(TESTIDS.t4.monthTotals)
    for (const [value, field] of [
      ['10', 'basic'],
      ['7', 'ot_authorised'],
      ['9', 'ot_unauthorised'],
      ['11', 'rest'],
      ['12', 'holiday'],
    ] as const) {
      expect(
        within(card).getAllByText(value).length,
        `the «إجماليات الشهر» card does not render the total ${field} (${value})`,
      ).toBeGreaterThan(0)
    }
  })
})
