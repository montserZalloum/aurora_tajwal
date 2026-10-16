import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AdvanceRow,
  AssembledPayslipResponse,
  AttendanceSegment,
  LeaveRequestRow,
  MyAdvancesResponse,
  MyAttendanceResponse,
  MyLeaveBalancesResponse,
  PayslipLineWire,
  PayslipTraceResponse,
  SegmentOrigin,
} from '@tajwal/contracts'
import {
  assembledPayslipQuerySchema,
  myAdvancesQuerySchema,
  myAttendanceQuerySchema,
  myLeaveBalancesQuerySchema,
  myAttendanceResponseSchema,
  submitAdvanceRequestSchema,
  submitLeaveRequestSchema,
} from '@tajwal/contracts'
import type { MeResponse as PortalMeResponse } from '@tajwal/contracts'
import S01EmployeePortal from '../../src/pages/portal/S01EmployeePortal'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'
import { SEGMENT_ORIGIN_AR } from '../../src/lib/segment-origin'
import { ATTENDANCE_DAY_STATUS_AR } from '@tajwal/contracts'

/**
 * S-1 «بوابة الموظف» — RED against today's prototype (`S01EmployeePortal.tsx`).
 *
 * Task P6-T13s. Sources:
 *   · spec.md §2.10: "role `employee_self_service`, scope `person_id = session.user.
 *     person_id`, endpoints under `/api/portal/me/*` ... Read-only except leave/advance
 *     requests ... The slip is phase 5's assembled `GET /persons/{id}/payslip?period=`
 *     with both SS shares (`ss_employee`, `ss_employer_display`) ... a responsive
 *     touch-class screen set of the same SPA."
 *   · spec.md §5: "tabs identity/attendance/slip/advances/requests from `useMe*`; the
 *     slip shows every line with «لماذا هذا الرقم؟» from phase 5's trace; leave and
 *     advance request forms (RHF + the contracts' Zod schemas) with the pending state
 *     after submit; collapses to one column at phone width."
 *   · gate.md §2 Frontend row: S-1 asserts ≥44px targets and text-sm base (DS-54).
 *   · gate.md §3 item 9: "S-1 on a phone-width viewport (375 px): one column, ≥44px
 *     targets, the slip shows both SS shares and «لماذا هذا الرقم؟» opens the trace."
 *   · DECISIONS.md PD-463: S-1's permission is `workflow.employee.view` (reads) /
 *     `workflow.employee.request` (the two writes) — NOT `portals.*` (external realm).
 *   · api/src/surfaces/portals/employee-portal.controller.ts:49-104 (landed) —
 *     `@Controller('portal/me')`: `GET` (me), `GET attendance`, `GET payslip` →
 *     `AssembledPayslipResponse` (CONFIRMS spec's "assembled slip" — not a per-line
 *     `GET /payslips/{id}`), `GET advances`, `GET leave-balances`, `POST leave-requests`
 *     → `LeaveRequestRow`, `POST advance-requests` → `AdvanceRow`.
 *   · packages/contracts/src/workflow/portal.ts:81-164 — `meResponseSchema {person_id,
 *     display_name, job_no, contracts[]}`; `myAttendanceResponseSchema`;
 *     `submitLeaveRequestSchema` (`createLeaveRequestSchema` minus `person_id`);
 *     `submitAdvanceRequestSchema` (`createAdvanceSchema` minus `person_id`).
 *   · packages/contracts/src/payroll/payslip.ts:96-106 — `assembledPayslipResponseSchema
 *     {person_id, period, slips, primary_payslip_id, person_level_lines, halves,
 *     summed_net, status}`; the two SS shares are `payslip_line.line_type` values
 *     (`ss_employee`, `ss_employer_display`, `enums.ts:36-38`) inside `person_level_lines`.
 *   · app/test/pages/p04.spec.tsx (P-4, the reused idiom for the trace):
 *     `GET /payslips/{id}/trace` → `PayslipTraceResponse`, the `button[title="لماذا هذا
 *     الرقم؟"]` control (`p04.spec.tsx:517`).
 *   · app/src/pages/attendance/T04EmployeeMonth.tsx:53-65 — the ONLY landed JS-driven
 *     responsive idiom in this codebase (`window.matchMedia((max-width:…)).matches`) —
 *     Tailwind's `md:`-prefixed classes are strings jsdom never evaluates, so a
 *     `grid-cols-1`/`flex-col` assertion is what a phone-width case can pin.
 *   · app/src/lib/format.ts:1-7 — `fmtHours(n) = fmtNum(n,1)`.
 *
 * Today's prototype reads `ADVANCES`/`EMPLOYEES`/`employeeByJobNo`/`buildGridRows`/
 * `buildPayslip`/`LEAVE_TYPES` from `../../data` and a hardcoded `ME` — no `fetch`
 * leaves the browser, and the leave/advance forms mutate local `useState`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const S1 = screenDef('S-1')

// ── the fixture ─────────────────────────────────────────────────────────────

const PERSON_ID = '01PERSON000000000S01PER01'
const JOB_NO = '90501'
const DISPLAY_NAME = 'موظف اختبار الذاتية'
const PERIOD = '2026-09'
const CONTRACT_ID = '01CONTRACT00000000S01C001'

const ME_RESPONSE: PortalMeResponse = {
  person_id: PERSON_ID,
  display_name: DISPLAY_NAME,
  job_no: JOB_NO,
  contracts: [
    {
      id: CONTRACT_ID,
      site_id: '01SITE00000000000000S01ST',
      department_id: '01DEPT000000000000000S01D',
      attendance_type: 'شهري',
      valid_from: '2024-01-01',
      valid_to: null,
    },
  ],
}

/**
 * PD-673 R1/D2 + R9 — the fixture has to carry what the row now carries: the segments
 * behind `payable_seconds` (each with its ORIGIN) and the day's state.
 *
 * Three days, each earning its place:
 *   · a plain worked day from the DEVICE, so the origin «من الجهاز» has a home;
 *   · a worked day whose hours came from an ACCEPTED ROSTER SUGGESTION — D2's case, the
 *     one that must stay visibly «accepted by a supervisor» rather than an anonymous total;
 *   · an EXEMPT day (R9) that still carries an evidence-only punch. This is the case the
 *     day state exists for: the employee has no hour requirement, so a zero would read
 *     as a missed day, and DROPPING the day would read as missing data. Neither.
 */
function segment(pairId: string, origin: SegmentOrigin, inAt: string, outAt: string): AttendanceSegment {
  return { pair_id: pairId, in_at: inAt, out_at: outAt, origin, crosses_midnight: false }
}

const DEVICE_DAY_ID = '01AREC00000000000S01A001'
const SUGGESTION_DAY_ID = '01AREC00000000000S01A002'
const EXEMPT_DAY_ID = '01AREC00000000000S01A003'

/** The exempt day's only punch pair — evidence (it is why the day was looked at), and
 *  `payable_seconds` 0 because an exempt worker has no hour requirement to satisfy. */
const EXEMPT_DAY_EVIDENCE = segment('01PAIR000000000S01PE001', 'device', '2026-09-03T05:30:00.000Z', '2026-09-03T06:15:00.000Z')

const ATTENDANCE_RESPONSE: MyAttendanceResponse = {
  rows: [
    {
      attendance_record_id: DEVICE_DAY_ID,
      entry_date: '2026-08-01',
      payable_seconds: 30600, // 8.5h
      day_status: 'present',
      segments: [segment('01PAIR000000000S01PD001', 'device', '2026-08-01T05:00:00.000Z', '2026-08-01T13:30:00.000Z')],
      approval_reason: 'approved',
    },
    {
      attendance_record_id: SUGGESTION_DAY_ID,
      entry_date: '2026-08-02',
      payable_seconds: 25200, // 7h
      day_status: 'present',
      segments: [segment('01PAIR000000000S01PS001', 'roster_suggestion_accepted', '2026-08-02T06:00:00.000Z', '2026-08-02T13:00:00.000Z')],
      approval_reason: 'approved',
    },
    {
      attendance_record_id: EXEMPT_DAY_ID,
      entry_date: '2026-09-03',
      payable_seconds: 0,
      day_status: 'exempt',
      segments: [EXEMPT_DAY_EVIDENCE],
      approval_reason: 'approved',
    },
  ],
  total_row_count: 3,
}

const SLIP_ID = '01PAYSLIP0000000S01SLIP01'
const SS_EMPLOYEE_AMOUNT = '21.5000'
const SS_EMPLOYER_AMOUNT = '40.8500'
const BASIC_AMOUNT = '520.0000'

function line(id: string, lineType: PayslipLineWire['line_type'], amount: string, sequence: number, over: Partial<PayslipLineWire> = {}): PayslipLineWire {
  return {
    id,
    legal_entity_id: 'TAJWAL',
    payslip_id: SLIP_ID,
    line_type: lineType,
    hour_class: null,
    quantity_seconds: null,
    quantity: null,
    unit_rate: null,
    exact_amount: `${amount}0000000000000000`,
    amount,
    rule_id: null,
    rule_set_id: null,
    rule_set_version: null,
    trace_id: '01TRACE000000000S01LINE1',
    is_override: false,
    override_id: null,
    override_reason_code_id: null,
    override_actor_id: null,
    settlement_category_id: null,
    transfer_id: null,
    attendance_record_id: null,
    leave_type_id: null,
    unpaid_days: '0.00',
    description_ar: null,
    leave_request_id: null,
    payable: true,
    source_status: null,
    sequence,
    quantity_twin: { quantity: amount },
    ...over,
  }
}

const BASIC_LINE = line('01PAYLINE00000000S01BAS1', 'basic', BASIC_AMOUNT, 1)
const SS_EMPLOYEE_LINE = line('01PAYLINE00000000S01SSE1', 'ss_employee', SS_EMPLOYEE_AMOUNT, 2)
const SS_EMPLOYER_LINE = line('01PAYLINE00000000S01SSR1', 'ss_employer_display', SS_EMPLOYER_AMOUNT, 3, { payable: false })

const ASSEMBLED_PAYSLIP: AssembledPayslipResponse = {
  person_id: PERSON_ID,
  period: PERIOD,
  slips: [
    {
      id: SLIP_ID,
      legal_entity_id: 'TAJWAL',
      payroll_run_id: '01RUN00000000000000S01RUN',
      person_id: PERSON_ID,
      employment_contract_id: CONTRACT_ID,
      is_person_primary: true,
      gross: '541.5000',
      deductions: '62.3500',
      net: '479.1500',
      trace_id: null,
      status: 'computed',
      halt_reason: null,
      period_ref: PERIOD,
    },
  ],
  primary_payslip_id: SLIP_ID,
  person_level_lines: [SS_EMPLOYEE_LINE, SS_EMPLOYER_LINE],
  halves: [],
  summed_net: '479.1500',
  status: 'computed',
}

const TRACE: PayslipTraceResponse = {
  payslip_id: SLIP_ID,
  lines: [
    { line_id: BASIC_LINE.id, trace_id: BASIC_LINE.trace_id, steps: [{ kind: 'formula', label: 'الصيغة المطبَّقة', from: 'pay_model', value: BASIC_AMOUNT, unit: 'JOD' }] },
    { line_id: SS_EMPLOYEE_LINE.id, trace_id: SS_EMPLOYEE_LINE.trace_id, steps: [{ kind: 'formula', label: 'الوعاء × 7.50%', from: 'ss_policy', value: SS_EMPLOYEE_AMOUNT, unit: 'JOD' }] },
    { line_id: SS_EMPLOYER_LINE.id, trace_id: SS_EMPLOYER_LINE.trace_id, steps: [{ kind: 'formula', label: 'الوعاء × 14.25%', from: 'ss_policy', value: SS_EMPLOYER_AMOUNT, unit: 'JOD' }] },
  ],
}

const ADVANCE_ROW: AdvanceRow = {
  id: '01ADVANCE00000000S01ADV01',
  legal_entity_id: 'TAJWAL',
  person_id: PERSON_ID,
  requested_amount: '150.0000',
  approved_amount: '120.0000',
  voucher_no: null,
  pay_cycle_id: null,
  channel: null,
  disbursed_at: null,
  status: 'approved',
  recovery_status: 'none',
  recovery_opened_at: null,
  requested_at: '2026-07-01T09:00:00Z',
  reviewed_by: null,
  approved_by: 'U-ACCOUNTANT-1',
  statement_ref: null,
  request_window_id: null,
  created_at: '2026-07-01T09:00:00Z',
  issue_date: null,
  first_due_period: null,
  instalment_mode: null,
  instalment_count: null,
  instalment_amount: null,
}
const ADVANCES_RESPONSE: MyAdvancesResponse = { rows: [ADVANCE_ROW], total_row_count: 1, totals: {} }

const LEAVE_TYPE_ID = '01LEAVETYPE0000000S01LT01'
const LEAVE_BALANCE_ROW: MyLeaveBalancesResponse['rows'][number] = {
  id: '01LEAVEBAL00000000S01LB01',
  legal_entity_id: 'TAJWAL',
  person_id: PERSON_ID,
  leave_type_id: LEAVE_TYPE_ID,
  leave_type_name_ar: 'إجازة سنوية',
  as_of: '2026-08-26',
  opening_days: '14.00',
  accrued: '7.00',
  taken: '3.00',
  unpaid_days: '0.00',
  adjusted: '0.00',
  available: '18.00',
  contract_year_anchor: '2024-01-01',
  source: 'accrual',
  reason_code_id: null,
  created_at: '2026-08-01T00:00:00Z',
}
const LEAVE_BALANCES_RESPONSE: MyLeaveBalancesResponse = { rows: [LEAVE_BALANCE_ROW], total_row_count: 1, totals: {} }

const SUBMITTED_LEAVE_REQUEST: LeaveRequestRow = {
  id: '01LEAVEREQ0000000S01LR001',
  legal_entity_id: 'TAJWAL',
  person_id: PERSON_ID,
  employment_contract_id: CONTRACT_ID,
  leave_type_id: LEAVE_TYPE_ID,
  from_date: '2026-09-05',
  to_date: '2026-09-06',
  days: '2.00',
  entitlement_days_taken: '0.00',
  unpaid_days: '0.00',
  status: 'requested',
  document_key: null,
  approved_by: null,
  capped_at_balance: false,
  tier_applied: [],
  requested_at: '2026-08-26T10:00:00Z',
  decided_at: null,
  counts_toward_rest_week: null,
}

const SUBMITTED_ADVANCE_REQUEST: AdvanceRow = {
  ...ADVANCE_ROW,
  id: '01ADVANCE00000000S01ADV02',
  requested_amount: '75.0000',
  approved_amount: null,
  status: 'requested',
  approved_by: null,
}

// ── the fetch stub (house idiom) ──────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }
type Call = { method: string; url: string; body: unknown; init: RequestInit }

let routes: Route[] = []
let calls: Call[] = []
/** Every request the stub REFUSED because the contracts schema rejected it. A case that
 *  expects a call must assert this is empty — otherwise the call "happened" as a 422 and
 *  the case passes for the wrong reason. */
let validationFailures: Call[] = []

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}
function bodyOf(call: { init: RequestInit } | undefined): unknown {
  return call?.init.body ? JSON.parse(String(call.init.body)) : undefined
}
function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

/**
 * The stub VALIDATES the request against the contracts schema the api's own controller
 * pipes with — the same schemas `employee-portal.controller.ts:62-92` uses — and answers
 * 422 otherwise. Without it a screen that posted the wrong body would still "pass" every
 * case, because the stub would have answered 200 regardless.
 *
 * The attendance RESPONSE is likewise served as `myAttendanceResponseSchema.parse(...)`,
 * so a fixture that drifts from the contract fails here instead of rendering in a
 * browser and being asserted against.
 */
function requestValid(call: Call): boolean {
  const url = new URL(call.url, 'http://s01.test')
  const query = Object.fromEntries(url.searchParams.entries())
  if (call.method === 'GET' && /^\/api\/portal\/me\/attendance$/.test(url.pathname)) return myAttendanceQuerySchema.safeParse(query).success
  if (call.method === 'GET' && /^\/api\/portal\/me\/payslip$/.test(url.pathname)) return assembledPayslipQuerySchema.pick({ period: true }).safeParse(query).success
  if (call.method === 'GET' && /^\/api\/portal\/me\/advances$/.test(url.pathname)) return myAdvancesQuerySchema.safeParse(query).success
  if (call.method === 'GET' && /^\/api\/portal\/me\/leave-balances$/.test(url.pathname)) return myLeaveBalancesQuerySchema.safeParse(query).success
  if (call.method === 'POST' && /^\/api\/portal\/me\/leave-requests$/.test(url.pathname)) return submitLeaveRequestSchema.safeParse(call.body).success
  if (call.method === 'POST' && /^\/api\/portal\/me\/advance-requests$/.test(url.pathname)) return submitAdvanceRequestSchema.safeParse(call.body).success
  return true
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  routes = []
  calls = []
  validationFailures = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    const call: Call = { method, url, body: bodyOf({ init }), init }
    calls.push(call)
    if (!requestValid(call)) {
      validationFailures.push(call)
      return Promise.resolve(
        new Response(
          JSON.stringify({ code: 'ContractValidationFailed', message_ar: 'صيغة الطلب غير صالحة', message_en: 'contract validation failed' }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        ),
      )
    }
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
          message_en: `s01.spec.tsx has no route for ${method} ${url}`,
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

function serveS1() {
  serve('GET', /^\/api\/portal\/me(\?.*)?$/, { body: ME_RESPONSE })
  serve('GET', /^\/api\/portal\/me\/attendance(\?.*)?$/, { body: myAttendanceResponseSchema.parse(ATTENDANCE_RESPONSE) })
  serve('GET', /^\/api\/portal\/me\/payslip(\?.*)?$/, { body: ASSEMBLED_PAYSLIP })
  serve('GET', new RegExp(`^/api/payslips/${SLIP_ID}/trace$`), { body: TRACE })
  serve('GET', /^\/api\/portal\/me\/advances(\?.*)?$/, { body: ADVANCES_RESPONSE })
  serve('GET', /^\/api\/portal\/me\/leave-balances(\?.*)?$/, { body: LEAVE_BALANCES_RESPONSE })
  serve('POST', /^\/api\/portal\/me\/leave-requests$/, { status: 201, body: SUBMITTED_LEAVE_REQUEST })
  serve('POST', /^\/api\/portal\/me\/advance-requests$/, { status: 201, body: SUBMITTED_ADVANCE_REQUEST })
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[S1.path]}>
        <S01EmployeePortal screen={S1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function awaitMeRead() {
  try {
    await waitFor(() => expect(callsTo('GET', /\/portal\/me(\?|$)/).length).toBeGreaterThan(0), { timeout: 1200 })
  } catch {
    // the case's own assertion is the red
  }
}

/** Switch tab by its Segmented label — best effort, the tab labels are the prototype's
 *  own and are very likely preserved across wiring (only the data source changes). */
function goToTab(label: string) {
  const tab = screen.queryAllByText(label).find((el) => el.closest('button'))
  if (tab) fireEvent.click(tab.closest('button') ?? tab)
}

// ── identity tab (spec §5) ────────────────────────────────────────────────────

describe('S-1 identity tab reads GET /api/portal/me, not the prototype\'s ME constant', () => {
  it('renders the served display_name and job_no', async () => {
    serveS1()
    mount()
    await awaitMeRead()

    await waitFor(() =>
      expect(
        callsTo('GET', /\/portal\/me(\?|$)/).length,
        'no GET /api/portal/me — the identity tab still reads the local ME constant',
      ).toBeGreaterThan(0),
    )
    await waitFor(() =>
      expect(screen.queryAllByText(DISPLAY_NAME).length, 'the served display_name is not shown').toBeGreaterThan(0),
    )
    expect(screen.queryAllByText(JOB_NO).length, 'the served job_no is not shown').toBeGreaterThan(0)
  })
})

// ── attendance tab (spec §5) ───────────────────────────────────────────────────

describe('S-1 attendance tab reads GET /api/portal/me/attendance?period=', () => {
  it('renders the served payable_seconds as hours, not buildGridRows()', async () => {
    serveS1()
    mount()
    goToTab('دوامي')
    await awaitMeRead()

    await waitFor(
      () =>
        expect(
          callsTo('GET', /\/portal\/me\/attendance/).length,
          'no GET /api/portal/me/attendance?period= — the tab still reads buildGridRows() from ../../data',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
    // fmtHours(30600/3600) = fmtHours(8.5) = "8.5"
    await waitFor(() =>
      expect(screen.queryAllByText('8.5').length, 'the served day\'s payable_seconds (30600s) is not rendered as "8.5"').toBeGreaterThan(0),
    )
  })

  it('opens on the Amman month at a UTC month boundary', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-31T22:30:00Z'))
    serveS1()
    mount()
    goToTab('دوامي')
    await awaitMeRead()

    await waitFor(() => expect(callsTo('GET', /\/portal\/me\/attendance/).length).toBeGreaterThan(0))
    const url = new URL(callsTo('GET', /\/portal\/me\/attendance/)[0].url, 'http://s01.test')
    expect(url.searchParams.get('period')).toBe('2026-09')
  })
})

/** The attendance table's rows, addressed by the `data-row-key` the server's own
 *  `attendance_record_id` rides on — never by array position, which a re-order would
 *  silently turn into a false pass. */
function attendanceRowByKey(): Map<string, HTMLElement> {
  const byKey = new Map<string, HTMLElement>()
  for (const row of screen.queryAllByTestId(TESTIDS.s1.row)) {
    const key = row.getAttribute('data-row-key')
    if (key) byKey.set(key, row)
  }
  return byKey
}

/** The whole attendance table, for the rendered-text rules. */
function attendanceTable(): HTMLElement {
  const table = screen.queryAllByTestId(TESTIDS.s1.row)[0]?.closest('table')
  if (!table) throw new Error('the attendance table is not rendered yet')
  return table
}

async function awaitAttendanceRows(): Promise<Map<string, HTMLElement>> {
  await waitFor(
    () =>
      expect(
        callsTo('GET', /\/portal\/me\/attendance/).length,
        'no GET /api/portal/me/attendance?period= — the segments column has nothing to render without it',
      ).toBeGreaterThan(0),
    { timeout: 1500 },
  )
  await waitFor(() => {
    if (attendanceRowByKey().size === 0) throw new Error('the attendance rows are not rendered yet')
  }, { timeout: 1500 })
  return attendanceRowByKey()
}

/**
 * PD-673 R1/D2 — the row is not a NUMBER. S-1 shows the employee's OWN segments and the
 * hours that came out of them, and the ORIGIN beside each one, so a worked day reads as
 * «these hours, from this, vouched for by that» rather than «8.5».
 */
describe('S-1 attendance tab shows the segments behind the hours, with their origin (PD-673 R1/D2)', () => {
  it('renders each served segment with its Amman clocks and its origin', async () => {
    serveS1()
    mount()
    goToTab('دوامي')
    await awaitMeRead()

    const rows = await awaitAttendanceRows()
    expect(
      validationFailures,
      'the attendance list query was refused by the contracts schema — the screen asked with a shape the server would reject with 422',
    ).toEqual([])
    for (const row of ATTENDANCE_RESPONSE.rows) {
      expect(
        rows.has(row.attendance_record_id),
        `the served row ${row.entry_date} (${row.day_status}) is not rendered — no row is dropped`,
      ).toBe(true)
    }

    // The worked day: two Amman clocks (05:00Z and 13:30Z are 08:00 and 16:30 in Amman)
    // and the origin in words.
    const deviceSegments = within(rows.get(DEVICE_DAY_ID)!).getAllByTestId(TESTIDS.s1.rowSegment)
    expect(deviceSegments.length, 'the worked day\'s served segment is not rendered').toBe(1)
    expect(
      deviceSegments[0].getAttribute('data-row-key'),
      'a segment must be addressable by its own pair id without rendering it as text',
    ).toBe('01PAIR000000000S01PD001')
    expect(deviceSegments[0].textContent, 'the segment\'s Amman clocks are not rendered').toContain('08:00')
    expect(deviceSegments[0].textContent).toContain('16:30')
    expect(
      within(deviceSegments[0]).getByTestId(TESTIDS.s1.rowSegmentOrigin).textContent,
      'the device origin must be shown in words, never as the enum key `device`',
    ).toBe(SEGMENT_ORIGIN_AR.device)

    // D2's case: the accepted roster suggestion stays visibly «accepted by a supervisor».
    const suggestionSegments = within(rows.get(SUGGESTION_DAY_ID)!).getAllByTestId(TESTIDS.s1.rowSegment)
    expect(suggestionSegments.length, 'the accepted-suggestion day\'s segment is not rendered').toBe(1)
    expect(
      within(suggestionSegments[0]).getByTestId(TESTIDS.s1.rowSegmentOrigin).textContent,
      'an accepted roster suggestion must stay visibly «accepted by a supervisor» (D2), not render as `roster_suggestion_accepted` and not read as a device punch',
    ).toBe(SEGMENT_ORIGIN_AR.roster_suggestion_accepted)

    // Rendered-text rules over the whole table: no raw ULID, no enum key, no unit token.
    const rendered = attendanceTable().textContent ?? ''
    for (const row of ATTENDANCE_RESPONSE.rows) {
      expect(rendered, 'a raw attendance_record_id is rendered text').not.toContain(row.attendance_record_id)
    }
    expect(rendered, 'a segment pair_id is rendered text').not.toContain('01PAIR000000000S01P')
    expect(rendered, 'an enum key is rendered text').not.toContain('roster_suggestion_accepted')
    expect(rendered, 'an enum key is rendered text').not.toContain('roster_suggestion')
  })
})

/**
 * PD-673 R9/OD-6 — an exempt employee has NO hour requirement on the day. The screen must
 * say so («معفى من البصمة») and must NOT render hours for it; the evidence-only punch
 * behind the exemption stays visible, because a day judged exempt is neither a missing
 * day nor a zero-hour day.
 */
describe('S-1 renders an exempt day as exempt, not as a missing or zero day (PD-673 R9/OD-6)', () => {
  it('shows «معفى من البصمة», no hours, and keeps the evidence-only punch visible', async () => {
    serveS1()
    mount()
    goToTab('دوامي')
    await awaitMeRead()

    const rows = await awaitAttendanceRows()
    const exemptRow = rows.get(EXEMPT_DAY_ID)
    if (!exemptRow) throw new Error('the exempt day was not rendered at all — R9 forbids dropping the row')

    const row = within(exemptRow)
    expect(
      row.getByTestId(TESTIDS.s1.rowDayStatus).textContent,
      'the exempt day must carry the day-facts verdict in Arabic words — never the `exempt` enum key',
    ).toBe(ATTENDANCE_DAY_STATUS_AR.exempt)

    // The hours cell: a dash, not a numeral. A `0` here is the exact thing R9 forbids —
    // it tells an exempt employee their day was recorded as zero worked hours.
    const hoursCell = exemptRow.querySelector('[data-col-key="hours"]')
    if (!hoursCell) throw new Error('the hours cell is not rendered on the attendance row')
    expect(hoursCell.textContent, 'the exempt day renders hours, which it has no requirement for').toBe('—')
    expect(hoursCell.textContent, 'the exempt day renders a numeral where R9 requires a dash').not.toMatch(/[0-9٠-٩]/)

    // The evidence behind the exemption is still the employee's to see, with its origin.
    const evidence = row.getAllByTestId(TESTIDS.s1.rowSegment)
    expect(evidence.length, 'the exempt day\'s evidence-only punch is not shown — the day reads as missing data').toBe(1)
    expect(within(evidence[0]).getByTestId(TESTIDS.s1.rowSegmentOrigin).textContent).toBe(SEGMENT_ORIGIN_AR.device)
  })
})

// ── slip tab: both SS shares + trace (spec §2.10, §5; gate.md §3 item 9) ─────

describe('S-1 slip tab reads the assembled GET /api/portal/me/payslip?period=', () => {
  it('renders ss_employee AND ss_employer_display, and «لماذا هذا الرقم؟» opens the trace', async () => {
    serveS1()
    mount()
    goToTab('قسيمتي')
    await awaitMeRead()

    await waitFor(
      () =>
        expect(
          callsTo('GET', /\/portal\/me\/payslip/).length,
          'no GET /api/portal/me/payslip?period= — the slip tab still reads buildPayslip() from ../../data',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
    await waitFor(() =>
      expect(
        screen.queryAllByText(SS_EMPLOYEE_AMOUNT).length,
        'the served ss_employee line amount is not shown',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByText(SS_EMPLOYER_AMOUNT).length,
      'the served ss_employer_display line amount (the employer\'s own share) is not shown',
    ).toBeGreaterThan(0)

    await waitFor(() => {
      const why = document.querySelector<HTMLElement>('button[title="لماذا هذا الرقم؟"]')
      if (!why) throw new Error('no «لماذا هذا الرقم؟» trigger rendered yet for the ss_employee/ss_employer_display lines')
      fireEvent.click(why)
    })

    await waitFor(
      () =>
        expect(
          callsTo('GET', new RegExp(`/payslips/${SLIP_ID}/trace`)).length,
          'no GET /api/payslips/{id}/trace — «لماذا هذا الرقم؟» opens no trace',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
  })
})

// ── advances tab (spec §2.10) ─────────────────────────────────────────────────

describe('S-1 advances tab reads GET /api/portal/me/advances', () => {
  it('renders the served advance, not the local ADVANCES/MY_ADVANCE fixture', async () => {
    serveS1()
    mount()
    goToTab('رصيد سلفتي')
    await awaitMeRead()

    await waitFor(
      () =>
        expect(
          callsTo('GET', /\/portal\/me\/advances/).length,
          'no GET /api/portal/me/advances — the tab still reads ADVANCES/MY_ADVANCE from ../../data',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
    await waitFor(() =>
      expect(
        screen.queryAllByText(/120\.000/).length,
        'the served advance.approved_amount (120.0000) is not shown',
      ).toBeGreaterThan(0),
    )
  })
})

// ── leave balances + request form (spec §2.10, §5) ───────────────────────────

describe('S-1 leave tab reads GET /api/portal/me/leave-balances, not the local LEAVE_BALANCES map', () => {
  it('renders the served available balance', async () => {
    serveS1()
    mount()
    goToTab('طلب إجازة')
    await awaitMeRead()

    await waitFor(
      () =>
        expect(
          callsTo('GET', /\/portal\/me\/leave-balances/).length,
          'no GET /api/portal/me/leave-balances — the tab still computes LEAVE_BALANCES locally',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
    await waitFor(() =>
      expect(screen.queryAllByText(/18\.0/).length, 'the served available balance (18.00) is not shown').toBeGreaterThan(0),
    )
  })

  it('shows the API-projected annual balance and the unpaid sick-day count', async () => {
    serveS1()
    serve('GET', /^\/api\/portal\/me\/leave-balances(?:\?.*)?$/, {
      body: {
        ...LEAVE_BALANCES_RESPONSE,
        rows: [{ ...LEAVE_BALANCE_ROW, available: '10.50', unpaid_days: '5.00' }],
      },
    })
    mount()
    goToTab('طلب إجازة')
    await awaitMeRead()

    await waitFor(() => expect(screen.getAllByText(/10\.50/).length).toBeGreaterThan(0))
    expect(screen.getByTestId('s1-leave-unpaid-days').textContent).toContain('5.00 يوم مرضي غير مدفوع · 0٪')
  })

  it('renders employee-scoped leave type names in the balance cards and request picker', async () => {
    serveS1()
    serve('GET', /^\/api\/portal\/me\/leave-balances(?:\?.*)?$/, {
      body: {
        ...LEAVE_BALANCES_RESPONSE,
        rows: [{ ...LEAVE_BALANCE_ROW, leave_type_name_ar: 'إجازة مرضية' }],
      } as MyLeaveBalancesResponse,
    })
    mount()
    goToTab('طلب إجازة')
    await awaitMeRead()

    await waitFor(() => expect(screen.getByText('إجازة مرضية', { exact: true }).textContent).toBe('إجازة مرضية'))
    expect(screen.getAllByTestId(TESTIDS.s1.leaveBalance)).toHaveLength(1)
    expect(screen.getByTestId(TESTIDS.s1.leaveType).textContent).toContain('إجازة مرضية — متاح 18.00 يوم')
    expect(callsTo('GET', /\/leave-types(?:\?|$)/), 'employee realm must not query the payroll-only type catalogue').toHaveLength(0)
  })

  it('posts POST /api/portal/me/leave-requests through submitLeaveRequestSchema and shows the pending state after 201', async () => {
    serveS1()
    mount()
    goToTab('طلب إجازة')
    await awaitMeRead()

    await waitFor(() => {
      const submit = screen.queryAllByRole('button').find((el) => /إرسال الطلب/.test(el.textContent ?? ''))
      if (!submit) throw new Error('no «إرسال الطلب» submit control rendered yet on the leave-request form')
      fireEvent.click(submit)
    })

    await waitFor(
      () =>
        expect(
          callsTo('POST', /\/portal\/me\/leave-requests$/).length,
          'no POST /api/portal/me/leave-requests — the form still appends to local useState (SEEDED_REQUESTS)',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
    const body = bodyOf(callsTo('POST', /\/portal\/me\/leave-requests$/)[0]) as Record<string, unknown>
    expect(body, 'the posted body has no person_id-free leave-request shape (leave_type_id)').toHaveProperty('leave_type_id')
    expect(body).toHaveProperty('from_date')
    expect(body).toHaveProperty('to_date')
    expect(body, 'the posted body must never carry person_id — the server sets it from the session (portal.ts:139-141)').not.toHaveProperty(
      'person_id',
    )

    await waitFor(() =>
      expect(
        screen.queryAllByText(/قيد المراجعة|بانتظار الموافقة/).length,
        'no pending-state indicator for the submitted request after the 201 (LeaveRequestRow.status = "requested")',
      ).toBeGreaterThan(0),
    )
  })
})

// ── advance request form — the control does not exist yet (spec §2.10) ───────

describe('S-1 advance request form posts POST /api/portal/me/advance-requests', () => {
  it('has a request control (today\'s AdvanceTab has none) and shows the pending state after 201', async () => {
    serveS1()
    mount()
    goToTab('رصيد سلفتي')
    await awaitMeRead()

    let requestButton: HTMLElement | undefined
    await waitFor(() => {
      requestButton = screen.queryAllByRole('button').find((el) => /طلب سلفة|تقديم طلب سلفة|سلفة جديدة/.test(el.textContent ?? ''))
      if (!requestButton) {
        throw new Error(
          'no advance-request control on the advance tab — today\'s AdvanceTab only displays the balance, spec §2.10 requires a request form',
        )
      }
      fireEvent.click(requestButton)
    })

    await waitFor(() => {
      const amountInput = document.querySelector<HTMLInputElement>('input[type="number"], input.fld-num, input[inputmode="decimal"]')
      if (!amountInput) throw new Error('no amount input rendered yet on the advance-request form')
      fireEvent.change(amountInput, { target: { value: '75' } })
      const submit = screen.queryAllByRole('button').find((el) => /إرسال|تأكيد/.test(el.textContent ?? '') && el !== requestButton)
      if (!submit) throw new Error('no submit control rendered yet on the advance-request form')
      fireEvent.click(submit)
    })

    await waitFor(
      () =>
        expect(
          callsTo('POST', /\/portal\/me\/advance-requests$/).length,
          'no POST /api/portal/me/advance-requests',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
    const body = bodyOf(callsTo('POST', /\/portal\/me\/advance-requests$/)[0]) as Record<string, unknown>
    expect(body, 'requested_amount missing from the advance-request body').toHaveProperty('requested_amount')
    expect(body, 'the posted body must never carry person_id').not.toHaveProperty('person_id')
  })
})

// ── responsive: one column at phone width (spec §5; gate.md §3 item 9) ───────

describe('S-1 collapses to one column at 375px (spec §5)', () => {
  /**
   * Two candidate mechanisms (brief: "window.innerWidth stubbed / matchMedia"):
   * a Tailwind MOBILE-FIRST class (`grid-cols-1 md:grid-cols-3` — the bare, unprefixed
   * class is the phone-width default, no JS needed) or a JS-driven breakpoint watcher,
   * the ONLY landed precedent for which is `T04EmployeeMonth.tsx:53-65`'s
   * `window.matchMedia((max-width:…)).matches`. Both are stubbed/probed so either
   * answers correctly; `main`'s own structural `flex flex-col` (`Page.tsx:55`, present
   * regardless of viewport) is explicitly excluded so it can never produce a false pass.
   */
  function stubNarrowViewport() {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 375 })
    ;(window as unknown as { matchMedia: (q: string) => MediaQueryList }).matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as (q: string) => MediaQueryList
    window.dispatchEvent(new Event('resize'))
  }

  it('renders a bare grid-cols-1 (mobile-first) somewhere in the tab content, not only the desktop grid-cols-2/3', async () => {
    stubNarrowViewport()
    serveS1()
    mount()
    await awaitMeRead()

    const main = document.querySelector('main')
    await waitFor(() => {
      const candidates = document.querySelectorAll('[class*="grid-cols-1"]')
      const oneColumn = Array.from(candidates).some((el) => {
        if (el === main) return false
        const cls = el.getAttribute('class') ?? ''
        return /(?:^|\s)grid-cols-1(?:\s|$)/.test(cls)
      })
      expect(
        oneColumn,
        'no tab-content element declares a bare grid-cols-1 at 375px — the identity/attendance grids still render the fixed grid-cols-2 md:grid-cols-3 desktop classes unconditionally',
      ).toBe(true)
    })
  })
})

// ── DS-54's other half: text-sm density (the buttons already carry `touch`) ──

describe('S-1 renders at touch density (DS-54)', () => {
  it('gives the main content a text-sm base', async () => {
    serveS1()
    mount()
    await awaitMeRead()

    expect(
      document.querySelector('main')?.getAttribute('class') ?? '',
      'the touch screen main content is not text-sm density (DS-54) — `Page` needs `contentClass="text-sm"`',
    ).toMatch(/text-sm/)
  })
})
