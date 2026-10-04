import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  attendanceSegmentSchema,
  personMonthQuerySchema,
  type AttendanceMonthSummary,
  type AttendanceSegment,
  type ClassificationCoverage,
  type PersonMonthContractStrip,
  type PersonMonthDayCell,
  type PersonMonthResponse,
  type PersonMonthTotals,
  type QueueKind,
  type SegmentOrigin,
} from '@tajwal/contracts'
import T04EmployeeMonth from '../../src/pages/attendance/T04EmployeeMonth'
import { TESTIDS } from '../../src/testids'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * T-4's DAY DETAIL DRAWER under PD-673 — the parts the month strip cannot show: a day's
 * segments and WHO VOUCHES for each, the superseded evidence on demand, and the day's state.
 *
 * ## Why this file exists separately from `t04.spec.tsx`
 * That file owns INV-7's blank-vs-zero and PD-153's three meanings of "0.0" on the STRIPS.
 * It opens the drawer for none of them. The drawer's own behaviour — R1's segments with
 * their origin, R2's superseded evidence, and the day's state as three MUTUALLY EXCLUSIVE
 * statements — had no pixel-level test at all, so each of those could be deleted from the
 * page with all three T-4 suites green.
 *
 * ## The fixtures are built from the contracts, not from the plan's prose
 * Every segment goes out through `attendanceSegmentSchema.array().parse(...)` and every
 * person-month request is validated with `personMonthQuerySchema.parse(...)` (422 otherwise),
 * per the suite's fetch-stub rule. There is no `personMonthResponseSchema` in
 * `@tajwal/contracts` — the response is a TYPE (`PersonMonthResponse`, `record.ts:1210`) with
 * only the QUERY validated — so the response is typed rather than parsed, and the one
 * sub-shape that HAS a schema (the segments, `segment.ts:82-88`, deliberately strict) is
 * parsed. A segment row that fails its schema fails this file loudly instead of being
 * dropped by a filter.
 *
 * ## What is deliberately NOT asserted here
 * The month's TOTALS, the strips' blank-vs-zero rendering and the coverage callout are
 * `t04.spec.tsx`'s and `t04-coverage.spec.tsx`'s; the superseded-evidence REQUEST counts
 * stay here because the drawer is what asks. R9's exempt day and R6's open-evidence line
 * ARE asserted here — they are drawer statements, and the two below prove they stay
 * separate from the conflict and incomplete-reason branches rather than joining them.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T4 = screenDef('T-4')
const JOB_NO = '90001'
const PERSON_ID = '01PERSON00000000T4SEG01'
const CONTRACT_ID = '01CONTRACT000000T4SEG01'
const SITE_ID = '01SITE00000000000T4SEG01'
const PERIOD = '2026-08'
const DAYS = 31
/** The screen's own nav permission (`nav/screens.ts:129`) and the controller's
 *  `@RequirePermission` on the same read (`grid.controller.ts:73`). */
const READ_PERMISSION = 'attendance.attendance_record.read'

function dateOf(day: number): string {
  return `${PERIOD}-${String(day).padStart(2, '0')}`
}

// ── segments: real Amman instants, the four origins, and the 24 h spelling ─────────────

/** `pair_id` values are ULID-shaped on purpose: the drawer's text must never carry one. */
/** `in_at` is the given day's date, `out_at` the next day unless the segment is a 24 h
 *  one — the only spelling of 24 h is equal clocks plus the crossing flag
 *  (`segment.ts:27-32`). The day is an argument, never shared state between fixtures. */
function segment(
  day: number,
  pairId: string,
  origin: SegmentOrigin,
  inAt: string,
  outAt: string,
  crossesMidnight = false,
): AttendanceSegment {
  return attendanceSegmentSchema.parse({
    pair_id: pairId,
    origin,
    in_at: `${dateOf(day)}T${inAt}:00+03:00`,
    out_at: `${outAt === inAt ? dateOf(day) : dateOf(day + 1)}T${outAt}:00+03:00`,
    crosses_midnight: crossesMidnight,
  })
}

const DEVICE_PAIR = '01PAIR0000000000T4SEGM1'
const TYPED_PAIR = '01PAIR0000000000T4SEGM2'
const NIGHT_PAIR = '01PAIR0000000000T4SEGM3'
const FULL_DAY_PAIR = '01PAIR0000000000T4SEGM4'
const FIRST_PAIRING = '01PAIR0000000000T4SEGM5'
const SOLO_PAIR = '01PAIR0000000000T4SEGM6'

// ── the response ───────────────────────────────────────────────────────────────────────

function totals(): PersonMonthTotals {
  return {
    device: { seconds: 28_800 }, payable: { seconds: 28_800 }, required: null,
    basic: null, ot_authorised: null, ot_unauthorised: null, rest: null, holiday: null,
    recorded_days: 1, zero_days: 0, out_of_roster_days: 0, unaccepted_out_of_roster_days: 0, adjusted_days: 0,
  }
}

const NO_ATTENDANCE: AttendanceMonthSummary = {
  present_days: 0, absent_days: 0, pending_days: 0, not_assessed_days: 0,
  late_days: 0, late_seconds: 0, lateness_not_assessed_days: 0, absent_dates: [], pending_dates: [],
}

/** `refresh_state: 'current'` keeps the coverage callout from polling, which would
 *  refetch the month under the request counts asserted below. */
const COVERAGE: ClassificationCoverage = {
  status: 'none', records: 1, classified: 0, missing: 1, stale: 0, halted: 0,
  in_flight: null, in_flight_error: null, last_run_at: null, refresh_state: 'current',
  refresh_reason: null, refresh_reason_code: null, period_closed: false, period_frozen: false,
}

type DayOverride = Partial<PersonMonthDayCell>

function baseCell(day: number): PersonMonthDayCell {
  return {
    day,
    date: dateOf(day),
    segments: [],
    superseded_segments: [],
    // PD-673 R9/R6 — the ORDINARY day: no exemption, no open evidence. The `true` cases are
    // the two specs below that set them, so nothing here passes by accident.
    contract_exempt: false,
    has_open_evidence: false,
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
    locked: false,
      // G-21 — the server's own day fact; these specs assert how the drawer STATES it.
    attendance: {
      employment_contract_id: CONTRACT_ID,
      date: dateOf(day),
      status: 'present',
      absence_rule_id: null,
      pending_reasons: [],
      lateness: null,
      lateness_not_assessed: null,
      leave_paid: null,
    },
  }
}

/**
 * `superseded_segments` is returned ONLY when the caller asked for it, because that is what
 * the endpoint does: `personMonth.service.ts:112` reads the superseded evidence only under
 * `include_superseded`, and `supersededByKey` is an EMPTY map on every default call — which
 * is why the contract types it `[]` and never `null` (`record.ts:1083-1095`).
 */
function monthResponse(
  days: Record<number, DayOverride>,
  includeSuperseded: boolean,
  lockedDays: number[] = [],
): PersonMonthResponse {
  const cells = Array.from({ length: DAYS }, (_, index) => {
    const day = index + 1
    const override = days[day] ?? {}
    const cell = { ...baseCell(day), ...override }
    return {
      ...cell,
      segments: attendanceSegmentSchema.array().parse(cell.segments),
      superseded_segments: includeSuperseded
        ? attendanceSegmentSchema.array().parse(cell.superseded_segments)
        : [],
    }
  })
  const row: PersonMonthContractStrip = {
    employment_contract_id: CONTRACT_ID,
    job_title_ar: 'فني اختبار الفترات',
    department_id: null,
    department_name_ar: null,
    classification_coverage: COVERAGE,
    site_id: SITE_ID,
    site_name_ar: 'موقع الاختبار',
    attendance_type: 'يوميات',
    employed_days: DAYS,
    cells,
    totals: totals(),
    attendance: NO_ATTENDANCE,
  }
  return {
    person_id: PERSON_ID,
    person_name_ar: 'اختبار فترات اليوم',
    job_no: JOB_NO,
    period: PERIOD,
    days_in_month: DAYS,
    classification_coverage: COVERAGE,
    rows: [row],
    total_row_count: 1,
    totals: totals(),
    attendance: NO_ATTENDANCE,
    person_days: [],
    alerts: [],
    // The COLUMN lock is the response's own list of day NUMBERS (`locked_days`,
    // `record.ts:1231`), not a cell flag — the drawer reads the two separately.
    locked_days: lockedDays,
    trace_id: '01TRACE0000000000T4SEG01',
  }
}

// ── the fetch stub (PD-164) — built in-file, no shared support file ─────────────────────

type StaticReply = { status?: number; body: unknown }
type Reply = StaticReply | ((url: URL) => StaticReply)
type Route = { method: string; path: RegExp; reply: Reply }
type FetchCall = { method: string; url: string; body: string | undefined }

let routes: Route[] = []
let calls: FetchCall[] = []
/** The parsed `personMonthQuerySchema` of every person-month read, in order. */
let monthQueries: Array<{ person: string; period: string; include_superseded: boolean }> = []
/** The response's own `locked_days`, the COLUMN lock the drawer's callout reads. */
let responseLockedDays: number[] = []

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  // `Date` only: faking `setInterval` would let the coverage callout's 5 s poll run and
  // refetch the month, which the request-count assertions below would then read as a
  // superseded read the toggle never asked for.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-08-31T09:00:00Z'))
  routes = []
  calls = []
  monthQueries = []
  responseLockedDays = []
  vi.stubGlobal('fetch', vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, body: typeof init.body === 'string' ? init.body : undefined })
    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      const parsed = new URL(url, 'http://t4-segments.test')
      const value: StaticReply = typeof route.reply === 'function' ? route.reply(parsed) : route.reply
      return Promise.resolve(new Response(JSON.stringify(value.body), {
        status: value.status ?? 200,
        headers: { 'content-type': 'application/json' },
      }))
    }
    return Promise.resolve(new Response(JSON.stringify({
      code: 'NoRouteInSpec', message_ar: 'لا يوجد ردّ معرّف لهذا الطلب', message_en: `${method} ${url}`,
    }), { status: 501, headers: { 'content-type': 'application/json' } }))
  }))
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function mount(
  days: Record<number, DayOverride>,
  permissions: string[] = [READ_PERMISSION],
  lockedDays: number[] = [],
) {
  responseLockedDays = lockedDays
  serve('GET', /^\/api\/persons(\?.*)?$/, {
    body: { total_row_count: 1, totals: {}, rows: [{
      id: PERSON_ID, legal_entity_id: 'TAJWAL', master_job_number: JOB_NO, name_ar: 'اختبار فترات اليوم',
      name_en: null, nationality_id: null, hire_date: '2020-01-01', gender: null, status: 'active',
      ss_enrolled: false, ss_enrolled_from: null, ss_number: null, fingerprint_exempt: false,
      primary_contract_id: null, phone: null, notes: null, merged_into_person_id: null,
      merged: false, archived_at: null, created_at: '2020-01-01T00:00:00.000Z',
    }] },
  })
  // The list query is validated with the contracts schema and answers 422 otherwise, so a
  // request this screen could not legally make fails as the server would refuse it.
  serve('GET', /^\/api\/attendance\/person-month\?/, (url) => {
    const parsed = personMonthQuerySchema.safeParse(Object.fromEntries(url.searchParams.entries()))
    if (!parsed.success) {
      return {
        status: 422,
        body: { code: 'ValidationFailed', message_ar: 'استعلام غير صالح', details: parsed.error.issues },
      }
    }
    monthQueries.push(parsed.data)
    return { body: monthResponse(days, parsed.data.include_superseded, responseLockedDays) }
  })
  serve('GET', /^\/api\/classification\/person-day\?/, {
    body: { person_id: PERSON_ID, period: PERIOD, rows: [], total_row_count: 0 },
  })
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: '01USER0000000000T4SEG01', login: 'test', display_name: 'اختبار' },
      realm: 'staff', roles: [], permissions, scopes: [], field_visibility: {},
    },
  })

  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T4.path]}>
        <T04EmployeeMonth screen={T4} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  const input = screen.getByPlaceholderText('اسم أو رقم وظيفي…')
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: JOB_NO } })
  fireEvent.click(await waitFor(() => screen.getByTestId(TESTIDS.t4.personSearchOption), { timeout: 1500 }))
  await screen.findByTestId(TESTIDS.t4.monthTotals)
  await waitFor(() => expect(monthQueries.length).toBeGreaterThan(0), { timeout: 1000 })
}

/**
 * Open the drawer on `day` through the contract strip's own day button, found by its
 * `data-row-key` and its `… يوم {day}:` title marker. The person-level strip below renders
 * buttons carrying the same marker, so the row key is what keeps the two apart.
 */
async function openDay(day: number): Promise<HTMLElement> {
  const marker = `يوم ${day}:`
  const button = await waitFor(() => {
    const found = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="t4-cell"]')).find((candidate) =>
      candidate.dataset.rowKey === CONTRACT_ID && candidate.title.includes(marker))
    if (!found) throw new Error(`no day-${day} button on the ${CONTRACT_ID} strip carries the marker "${marker}"`)
    return found
  }, { timeout: 1000 })
  fireEvent.click(button)
  return waitFor(() => {
    const drawer = screen.queryByTestId(TESTIDS.t4.dayDetail)
    if (!drawer) throw new Error('clicking a day cell did not open the day-detail drawer')
    if (drawer.textContent?.includes(`تفاصيل اليوم`)) return drawer
    throw new Error('the drawer is open but carries no day title')
  }, { timeout: 1000 })
}

function personMonthRequests() {
  return calls.filter((call) => call.method === 'GET' && /^\/api\/attendance\/person-month\?/.test(call.url))
}

// ── R1: the day's segments, each with who vouches for it ────────────────────────────────

describe('T-4 drawer — the day\'s segments carry their origin in plain Arabic (PD-673 R1)', () => {
  it('lists every effective segment with its clocks and its origin, and renders no enum key, pairing rule or row id', async () => {
    await mount({
      10: {
        source: 'آلي',
        hours: '10.0',
        segments: [
          segment(10, DEVICE_PAIR, 'device', '08:00', '12:00'),
          segment(10, TYPED_PAIR, 'supervisor_typed', '14:00', '18:00'),
        ],
      },
    })
    const drawer = await openDay(10)

    const list = within(drawer).getByTestId(TESTIDS.t4.daySegments)
    const rows = within(list).getAllByTestId(TESTIDS.t4.daySegment)
    expect(rows.length, 'both effective segments are listed, not just the first').toBe(2)

    // The Amman wall clock of each instant, through the page's own `fmtClock` — the same
    // formatter the lateness line uses. The fixture's `+03:00` instants must read as those
    // two clocks, never as UTC-shifted ones.
    expect(rows[0].textContent).toContain('08:00')
    expect(rows[0].textContent).toContain('12:00')
    expect(rows[1].textContent).toContain('14:00')
    expect(rows[1].textContent).toContain('18:00')

    // `origin` in words, per origin — the four spellings PD-673 R1 and the §20 T-4 row mean.
    const origins = within(list).getAllByTestId(TESTIDS.t4.daySegmentOrigin).map((node) => node.textContent)
    expect(origins).toEqual(['من الجهاز', 'يدوي'])

    // The three things the drawer must never speak: the enum key, the pairing rule's
    // vocabulary and the row's own id.
    const text = drawer.textContent ?? ''
    for (const internal of [
      DEVICE_PAIR, TYPED_PAIR,
      'device', 'supervisor_typed', 'device_repaired', 'roster_suggestion_accepted',
      'pair_id', 'crosses_midnight',
    ]) {
      expect(text, `the drawer rendered the internal token "${internal}"`).not.toContain(internal)
    }
  })

  it('marks a midnight-crossing segment in plain Arabic — and a 24 h segment, whose clocks are equal, too', async () => {
    await mount({
      11: {
        crosses_midnight: true,
        segments: [
          segment(11, NIGHT_PAIR, 'device_repaired', '22:00', '06:00', true),
          // R1: "the only spelling of a 24 h segment is equal clocks plus ends_next_day" —
          // so `out_at` EQUALS `in_at` here, and without the crossing mark this row would
          // read as an empty 06:00–06:00 shift (`segment.ts:27-32`).
          segment(11, FULL_DAY_PAIR, 'roster_suggestion_accepted', '06:00', '06:00', true),
        ],
      },
    })
    const drawer = await openDay(11)

    const list = within(drawer).getByTestId(TESTIDS.t4.daySegments)
    const rows = within(list).getAllByTestId(TESTIDS.t4.daySegment)
    expect(rows[0].textContent, 'the overnight segment is marked as crossing midnight').toContain('تعبر منتصف الليل')
    expect(rows[1].textContent, 'the 24 h segment has EQUAL clocks, so the mark is the only thing that reads it as a shift').toContain('تعبر منتصف الليل')

    // The three remaining origins, in the same words as the first test's two.
    const origins = within(list).getAllByTestId(TESTIDS.t4.daySegmentOrigin).map((node) => node.textContent)
    expect(origins).toEqual(['مصلح', 'مقترح من الروستر — اعتمده المشرف'])
  })

  it('renders no segment list for an absent day-state with no attendance record', async () => {
    await mount({
      12: {
        hours: null,
        attendance_record_id: null,
        day_kind: 'غياب',
        attendance: { ...baseCell(12).attendance, status: 'absent' },
      },
    })
    const drawer = await openDay(12)
    expect(within(drawer).queryByTestId(TESTIDS.t4.daySegments)).toBeNull()
    expect(within(drawer).queryByTestId(TESTIDS.t4.daySegment)).toBeNull()
  })
})

// ── R2: the superseded evidence, on demand and never merged ────────────────────────────

describe('T-4 drawer — the superseded evidence is asked for, then shown beside the effective one (PD-673 R2)', () => {
  const DAYS_WITH_BOTH: Record<number, DayOverride> = {
    10: {
      source: 'مصلح',
      hours: '8.0',
      segments: [segment(10, DEVICE_PAIR, 'device_repaired', '08:00', '16:00')],
      // The machine's FIRST pairing — the wrong one — kept as evidence, not deleted.
      superseded_segments: [segment(10, FIRST_PAIRING, 'device', '08:00', '17:30')],
    },
  }

  it('does not ask for the evidence until the control is used, and then asks with include_superseded=true', async () => {
    await mount(DAYS_WITH_BOTH)
    await openDay(10)

    expect(monthQueries).toHaveLength(1)
    expect(monthQueries[0].include_superseded, 'the default month read carries no evidence the caller did not ask for').toBe(false)
    expect(within(screen.getByTestId(TESTIDS.t4.dayDetail)).queryByTestId(TESTIDS.t4.supersededSegments)).toBeNull()

    fireEvent.click(screen.getByTestId(TESTIDS.t4.supersededToggle))

    await waitFor(() => expect(monthQueries.length).toBe(2), { timeout: 1000 })
    expect(monthQueries[1].include_superseded, 'the toggle asks for the superseded evidence by name').toBe(true)
    expect(monthQueries[1].person, 'the evidence read is the same person').toBe(PERSON_ID)
    expect(monthQueries[1].period, 'the evidence read is the same month').toBe(PERIOD)
  })

  it('shows the replaced pairing in its own list — beside the one that stands, never inside it', async () => {
    await mount(DAYS_WITH_BOTH)
    const drawer = await openDay(10)
    fireEvent.click(screen.getByTestId(TESTIDS.t4.supersededToggle))
    const superseded = await waitFor(
      () => within(drawer).getByTestId(TESTIDS.t4.supersededSegments),
      { timeout: 1000 },
    )

    // Both pieces of evidence are now readable, each with its own origin and its own clocks.
    const replaced = within(superseded).getAllByTestId(TESTIDS.t4.daySegment)
    expect(replaced).toHaveLength(1)
    expect(replaced[0].textContent).toContain('08:00')
    expect(replaced[0].textContent).toContain('17:30')
    expect(within(superseded).getByTestId(TESTIDS.t4.daySegmentOrigin).textContent).toBe('من الجهاز')

    // THE POINT of R2: the effective list is untouched — still one segment, still the
    // repaired one, and the machine's 17:30 is nowhere in it. A single merged list would
    // make «which pairing won?» unanswerable, which is the whole reason this is two lists.
    const effective = within(drawer).getByTestId(TESTIDS.t4.daySegments)
    const effectiveRows = within(effective).getAllByTestId(TESTIDS.t4.daySegment)
    expect(effectiveRows).toHaveLength(1)
    expect(effectiveRows[0].textContent).toContain('16:00')
    expect(effective.textContent, 'the machine\'s first pairing leaked into the effective list').not.toContain('17:30')
    expect(within(effective).getByTestId(TESTIDS.t4.daySegmentOrigin).textContent).toBe('مصلح')
  })

  it('shows no superseded list when the caller asked and the server returned no evidence', async () => {
    // The control was used; `superseded_segments` came back `[]` — the answer on an ordinary
    // month, for every one of the 31 × N cells. An empty heading would be a claim that
    // something was replaced.
    await mount({ 15: { segments: [segment(15, SOLO_PAIR, 'device', '08:00', '12:00')], superseded_segments: [] } })
    const drawer = await openDay(15)
    fireEvent.click(screen.getByTestId(TESTIDS.t4.supersededToggle))

    await waitFor(() => expect(monthQueries[1]?.include_superseded).toBe(true), { timeout: 1000 })
    expect(within(drawer).getByTestId(TESTIDS.t4.daySegments)).toBeTruthy()
    expect(within(drawer).queryByTestId(TESTIDS.t4.supersededSegments)).toBeNull()
  })

  it('hides the control — and never sends the query — for a caller without the attendance read', async () => {
    await mount(DAYS_WITH_BOTH, [])
    await openDay(10)

    expect(screen.queryByTestId(TESTIDS.t4.supersededToggle), 'the control is offered to a caller who cannot read the evidence').toBeNull()
    const reads = personMonthRequests()
    expect(reads).toHaveLength(1)
    expect(new URL(reads[0].url, 'http://t4-segments.test').searchParams.get('include_superseded')).toBeNull()
    expect(monthQueries.every((query) => query.include_superseded === false)).toBe(true)
  })
})

// ── the day's state: one statement, and a conflict is not an incomplete reason ──────────

describe('T-4 drawer — the day\'s state is one of three statements, and a conflict is not an incomplete reason (PD-673 R7/R6)', () => {
  it('states an approved-vs-device conflict in its own words, and not as an incomplete reason', async () => {
    await mount({
      20: {
        segments: [segment(20, DEVICE_PAIR, 'roster_suggestion_accepted', '08:00', '16:00')],
        attendance: { ...baseCell(20).attendance, pending_reasons: ['segment_conflict'] },
      },
    })
    const drawer = await openDay(20)

    const conflict = within(drawer).getByTestId(TESTIDS.t4.dayConflict)
    expect(conflict.textContent).toBe('تعارض بين الحضور المعتمد وبصمة الجهاز')
    expect(within(drawer).queryByTestId(TESTIDS.t4.dayState), 'the conflict must not also be filed as a pending reason').toBeNull()
  })

  it('states an incomplete-evidence reason on its own', async () => {
    await mount({
      21: {
        segments: [],
        attendance: { ...baseCell(21).attendance, status: 'pending', pending_reasons: ['unpaired_punch'] },
      },
    })
    const drawer = await openDay(21)

    const state = within(drawer).getByTestId(TESTIDS.t4.dayState)
    expect(state.textContent).toContain('بصمات غير مقترنة')
    expect(within(drawer).queryByTestId(TESTIDS.t4.dayConflict)).toBeNull()
  })

  it('never merges the two: a day carrying both kinds shows the conflict alone', async () => {
    await mount({
      22: {
        segments: [segment(22, DEVICE_PAIR, 'device', '08:00', '12:00')],
        attendance: { ...baseCell(22).attendance, pending_reasons: ['segment_conflict', 'unpaired_punch'] satisfies QueueKind[] },
      },
    })
    const drawer = await openDay(22)

    expect(within(drawer).getByTestId(TESTIDS.t4.dayConflict).textContent).toBe('تعارض بين الحضور المعتمد وبصمة الجهاز')
    // The failure this forbids: one «بانتظار المراجعة: تعارض…، بصمات غير مقترنة» line, which
    // sends the supervisor to fix a missing punch when the real problem is a device punch
    // that disagrees with what was approved.
    expect(within(drawer).queryByTestId(TESTIDS.t4.dayState)).toBeNull()
    expect(drawer.textContent, 'the incomplete reason was rendered beside the conflict').not.toContain('بصمات غير مقترنة')
  })

  it('states nothing for a day with no pending reason', async () => {
    await mount({ 23: { segments: [segment(23, DEVICE_PAIR, 'device', '08:00', '12:00')] } })
    const drawer = await openDay(23)
    expect(within(drawer).queryByTestId(TESTIDS.t4.dayState)).toBeNull()
    expect(within(drawer).queryByTestId(TESTIDS.t4.dayConflict)).toBeNull()
  })
})

// ── R9 / R6: the two flags the server now carries on the cell ────────────────────────────

describe('T-4 drawer — an exempt day SAYS it is exempt, and open evidence is its own line (PD-673 R9/R6)', () => {
  it('says «معفى من البصمة» on an exempt day — and not «بانتظار المراجعة», because nothing was missing', async () => {
    // R9: this contract is not fingerprinted on this date, so there is nothing to fill and
    // nothing to review. The day is empty of records and segments, which is exactly the shape
    // a blank un-reviewed day has — only the flag tells them apart.
    await mount({
      16: { contract_exempt: true, hours: null, segments: [] },
    })
    const drawer = await openDay(16)

    const exempt = within(drawer).getByTestId(TESTIDS.t4.dayExempt)
    expect(exempt.textContent).toBe('معفى من البصمة')
    // The trap: an exempt day rendered as a day with no reason reads as «we have nothing to
    // say here», which sends a supervisor to compare two contracts instead of accepting that
    // no punch was ever required.
    expect(within(drawer).queryByTestId(TESTIDS.t4.dayState), 'an exempt day is not a pending review').toBeNull()
    expect(within(drawer).queryByTestId(TESTIDS.t4.dayConflict)).toBeNull()
    expect(within(drawer).queryByTestId(TESTIDS.t4.dayOpenEvidence)).toBeNull()
    // No internal token rides the line: neither the field name nor the enum behind it.
    expect(drawer.textContent).not.toContain('contract_exempt')
    expect(drawer.textContent).not.toContain('fixed_salary_no_premiums')
  })

  it('states open evidence in T-1\'s OWN sentence for the same condition, beside the queue line', async () => {
    // A day whose punch is still an open item: the day's fact carries no pending reason of its
    // own here, so the open-evidence line stands on its own rather than joining the list.
    await mount({
      17: { has_open_evidence: true, segments: [segment(17, DEVICE_PAIR, 'device', '08:00', '12:00')] },
    })
    const drawer = await openDay(17)

    const open = within(drawer).getByTestId(TESTIDS.t4.dayOpenEvidence)
    // Verbatim `T01/logic.ts:512` — one condition, one sentence, two screens.
    expect(open.textContent).toBe('تعارض بين الحضور المعتمد وبصمة الجهاز — غير محسوم بعد')
    expect(within(drawer).queryByTestId(TESTIDS.t4.dayConflict), 'the conflict branch reads pending_reasons, not this flag').toBeNull()
  })

  it('shows BOTH lines when a day is genuinely in both states, and neither is lost to the other', async () => {
    // The queue's reason AND the open-evidence flag are independent reads of one day: a lone
    // punch can leave an incomplete reason and an open item at the same time. Collapsing them
    // would hide one of the two facts the supervisor needs.
    await mount({
      18: {
        has_open_evidence: true,
        segments: [],
        attendance: { ...baseCell(18).attendance, status: 'pending', pending_reasons: ['orphan_out'] satisfies QueueKind[] },
      },
    })
    const drawer = await openDay(18)

    // `QUEUE_KIND_LABEL_AR`'s own spelling of `orphan_out` («بصمة يتيمة») — the queue's word,
    // not the flag's sentence.
    expect(within(drawer).getByTestId(TESTIDS.t4.dayState).textContent).toContain('بصمة يتيمة')
    expect(within(drawer).getByTestId(TESTIDS.t4.dayOpenEvidence).textContent).toContain('غير محسوم بعد')
  })

  it('says nothing on an ordinary day — an open-evidence flag that defaulted true would be noise on 31 × N cells', async () => {
    await mount({ 19: { segments: [segment(19, DEVICE_PAIR, 'device', '08:00', '12:00')] } })
    const drawer = await openDay(19)
    expect(within(drawer).queryByTestId(TESTIDS.t4.dayOpenEvidence)).toBeNull()
    expect(within(drawer).queryByTestId(TESTIDS.t4.dayExempt)).toBeNull()
  })
})

// ── the drawer keeps what it already showed (PD-673 does not remove it) ─────────────────

describe('T-4 drawer — the day facts the drawer already carried still render', () => {
  it('keeps the locked callout, the lateness line, out-of-roster and the adjustment callout', async () => {
    const lateness = {
      employment_contract_id: CONTRACT_ID, date: dateOf(27),
      expected_start: '08:00', first_in_at: `${dateOf(27)}T08:15:00+03:00`,
      late_seconds: 900, count_mode: 'beyond_grace' as const, counted_seconds: 900,
      within_grace: false, grace_minutes: 10,
      lateness_rule_id: '01RULE00000000000T4SEGL1', grace_rule_id: null,
    }
    await mount({
      27: {
        locked: true,
        adjusted: true,
        out_of_roster: true,
        out_of_roster_accepted: false,
        corrected: true,
        source: 'آلي',
        hours: '7.8',
        crosses_midnight: true,
        segments: [segment(27, DEVICE_PAIR, 'device', '08:15', '16:00')],
        attendance: { ...baseCell(27).attendance, lateness },
      },
    }, [READ_PERMISSION], [27])
    const drawer = await openDay(27)

    // The COLUMN lock callout, read off the response's `locked_days` …
    expect(within(drawer).getByText('عمود مقفل')).toBeTruthy()
    // … and the day-cell's own «مقفل» badge, which is a different fact.
    expect(within(drawer).getAllByText('مقفل').length).toBeGreaterThan(0)
    expect(within(drawer).getByTestId(TESTIDS.t4.dayLateness).textContent).toContain('التأخير المحتسب')
    expect(within(drawer).getByText('خارج الروستر — بانتظار القبول (FR-ATT-6)')).toBeTruthy()
    expect(within(drawer).getByTestId(TESTIDS.t4.correctedBadge)).toBeTruthy()
    expect(within(drawer).getByText('تعديل يدوي مطبَّق')).toBeTruthy()
    expect(within(drawer).getByTestId(TESTIDS.t4.daySegments), 'and the segments sit alongside them').toBeTruthy()
  })
})
