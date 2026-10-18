import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AssembledPayslipResponse,
  LeaveTypeRow,
  LeaveTypesResponse,
  OverridePreviewResponse,
  PayrollOverrideRow,
  PayslipLineWire,
  PayslipResponse,
  PayslipRow,
  PayslipTraceResponse,
  PersonListRow,
} from '@tajwal/contracts'
import P04Payslip from '../../src/pages/payroll/P04Payslip'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * P-4 «قسيمة الراتب (السلب)» — the wired screen (`P04Payslip.tsx`).
 *
 * `spec.md` («5. Frontend wiring», the P-4 row — the brief's «§6.5»):
 *
 *   > **P-4**: `/persons/{id}/payslip?period=`; tabs per sibling slip + the assembled
 *   > view; the primary badge; every line's `WhyThisNumber` from `/payslips/{id}/trace`
 *   > (steps adapted to `TraceStep` layers); both SS shares; remaining advances; the
 *   > held/negative states from the slip status, not from local demo data (`HELD_JOB_NO`,
 *   > `NEGATIVE_DEMO` deleted).
 *
 * Route table (`spec.md` §4):
 *
 *   > `GET /payslips/{id}` · `GET /payslips/{id}/trace` → lines with `trace_id`; the full
 *   > trace per line | trace < 200 ms
 *   > `GET /persons/{id}/payslip?period=` → the ASSEMBLED السلب | P-4
 *   > `GET /overrides/preview?subject=&applied_value=` → `money_effect`
 *
 * `gate.md` §3 item 3: *"two sibling tabs and the assembled view; the primary badge on
 * one; `ss_employee` on that slip only; every line's 'Why this number?' opens a trace
 * with `formula` and `rounding` steps; the amounts are monospace, LTR, 4 dp strings."*
 *
 * PINS.
 *   · `AssembledPayslipResponse {person_id, period, slips, primary_payslip_id,
 *     person_level_lines, halves, summed_net, status}` — `payslip.ts:96-105`;
 *     `assembledPayslipQuerySchema {period}` — `payslip.ts:86`.
 *   · `PayslipLineWire` = `payslipLineRowSchema` + `quantity_twin` — `payslip.ts:42-45`;
 *     a line's money is a STRING at the wire scale (INV-5).
 *   · `PayslipTraceResponse {payslip_id, lines: [{line_id, trace_id, steps}]}` —
 *     `payslip.ts:73-83`; the steps are `ResolutionTraceStep` kinds, mapped to display
 *     layers by `TRACE_LAYER_BY_KIND` (`rules/trace.ts:57-64`) — `formula` → أولوية,
 *     `rounding` → ناتج.
 *   · `OverridePreviewResponse {subject, applied_value, money_effect{line_delta,
 *     slip_net_delta, settlement_net_payable_delta}}` — `overrides.ts:27-39`.
 *   · PD-6: the approved page's demo constants `HELD_JOB_NO = '80381'`,
 *     `NEGATIVE_DEMO` (`ماهر مروان الدروبي`) and `buildSecondarySlip()` must be DELETED,
 *     not hidden (CONVENTIONS §6); the served person must appear instead.
 *
 * The approved page (PD-6) today reads `buildPayslip` / `EMPLOYEES` / `FEATURED` and the
 * local `HELD_JOB_NO` / `NEGATIVE_DEMO` / `SECONDARY_SLIP`. No request leaves the
 * browser; every assertion below fails on that state.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P4 = screenDef('P-4')

// ── the fixture ─────────────────────────────────────────────────────────────

const PERSON_ID = '01PERSON0000000000P04MULTI1'
const JOB_NO = '80477'
const PERSON_NAME = 'ياسر اختبار العقدين'
const PERIOD = '2026-08'
const PRIMARY_SLIP = '01PAYSLIP0000000P04SLP01'
const SIBLING_SLIP = '01PAYSLIP0000000P04SLP02'
const PRIMARY_CONTRACT = '01CONTRACT00000000P04C001'
const SIBLING_CONTRACT = '01CONTRACT00000000P04C002'
const SS_EMPLOYEE_AMOUNT = '43.0700'
const SS_EMPLOYER_AMOUNT = '86.1400'
const ADVANCE_AMOUNT = '16.5000'
const BASIC_AMOUNT = '576.9230'

const PERSON_ROW: PersonListRow = {
  id: PERSON_ID,
  master_job_number: JOB_NO,
  name_ar: PERSON_NAME,
  status: 'active',
  sites: ['SHD'],
  attendance_types: ['شهري'],
  tags: [],
  merged: false,
}

function payslip(id: string, contract: string, primary: boolean, gross: string, net: string): PayslipRow {
  return {
    id,
    legal_entity_id: 'TAJWAL',
    payroll_run_id: '01RUN00000000000000P04RUN1',
    person_id: PERSON_ID,
    employment_contract_id: contract,
    is_person_primary: primary,
    gross,
    deductions: '43.0700',
    net,
    trace_id: null,
    status: 'computed',
    halt_reason: null,
    period_ref: PERIOD,
    person_name_ar: PERSON_NAME,
    master_job_number: JOB_NO,
    job_title_ar: 'مهندس مشروع',
    site_name_ar: 'موقع الشمال',
    department_name_ar: 'قسم التشغيل',
  }
}

const SLIPS: PayslipRow[] = [
  payslip(PRIMARY_SLIP, PRIMARY_CONTRACT, true, '704.6330', '661.5630'),
  payslip(SIBLING_SLIP, SIBLING_CONTRACT, false, '576.9230', '576.9230'),
]

function line(
  id: string,
  payslipId: string,
  lineType: PayslipLineWire['line_type'],
  amount: string,
  sequence: number,
  over: Partial<PayslipLineWire> = {},
): PayslipLineWire {
  return {
    id,
    legal_entity_id: 'TAJWAL',
    payslip_id: payslipId,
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
    trace_id: '01TRACE000000000P04LINE1',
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

const PRIMARY_BASIC = line('01PAYLINE00000000P04BAS1', PRIMARY_SLIP, 'basic', BASIC_AMOUNT, 1)
const SS_EMPLOYEE = line('01PAYLINE00000000P04SSE1', PRIMARY_SLIP, 'ss_employee', SS_EMPLOYEE_AMOUNT, 2)
const SS_EMPLOYER = line('01PAYLINE00000000P04SSR1', PRIMARY_SLIP, 'ss_employer_display', SS_EMPLOYER_AMOUNT, 3, {
  payable: false,
})
const ADVANCE = line('01PAYLINE00000000P04ADV1', PRIMARY_SLIP, 'advance_repayment', ADVANCE_AMOUNT, 4)

const PRIMARY_LINES = [PRIMARY_BASIC, SS_EMPLOYEE, SS_EMPLOYER, ADVANCE]
const SIBLING_LINES = [line('01PAYLINE00000000P04BAS2', SIBLING_SLIP, 'basic', BASIC_AMOUNT, 1)]

const ASSEMBLED: AssembledPayslipResponse = {
  person_id: PERSON_ID,
  period: PERIOD,
  slips: SLIPS,
  primary_payslip_id: PRIMARY_SLIP,
  // The person-level lines carry the two SS shares and the advance instalment — the
  // assembled view is where they are shown once (spec §1.2 PLAN, §3.2.6).
  person_level_lines: [SS_EMPLOYEE, SS_EMPLOYER, ADVANCE],
  halves: [],
  summed_net: '1238.4860',
  status: 'computed',
}

function payslipResponse(payslipId: string, lines: PayslipLineWire[]): PayslipResponse {
  const slip = SLIPS.find((entry) => entry.id === payslipId) ?? SLIPS[0]
  return { payslip: slip, lines }
}

const TRACE_FORMULA_LABEL = 'الصيغة المطبَّقة — أساسي 208 ساعة'
const TRACE_ROUNDING_LABEL = 'قطع السطر إلى أربع خانات عشرية'

const TRACE: PayslipTraceResponse = {
  payslip_id: PRIMARY_SLIP,
  lines: [
    {
      line_id: PRIMARY_BASIC.id,
      trace_id: PRIMARY_BASIC.trace_id,
      steps: [
        { kind: 'input', label: 'قاعدة المدخل', from: 'contract 4412', value: '208', unit: 'ساعة' },
        { kind: 'formula', label: TRACE_FORMULA_LABEL, from: 'pay_model', expr: '208 × 2.7746', value: BASIC_AMOUNT, unit: 'JOD' },
        { kind: 'rounding', label: TRACE_ROUNDING_LABEL, from: 'INV-6', value: BASIC_AMOUNT, unit: 'JOD' },
      ],
    },
    { line_id: SS_EMPLOYEE.id, trace_id: SS_EMPLOYEE.trace_id, steps: [{ kind: 'formula', label: 'الوعاء × 7.50%', from: 'ss_policy', value: SS_EMPLOYEE_AMOUNT, unit: 'JOD' }] },
    { line_id: SS_EMPLOYER.id, trace_id: SS_EMPLOYER.trace_id, steps: [{ kind: 'formula', label: 'الوعاء × 14.25%', from: 'ss_policy', value: SS_EMPLOYER_AMOUNT, unit: 'JOD' }] },
    { line_id: ADVANCE.id, trace_id: ADVANCE.trace_id, steps: [{ kind: 'formula', label: 'قسط السلفة', from: 'advance', value: ADVANCE_AMOUNT, unit: 'JOD' }] },
  ],
}

/** `overrides.ts:34-39` — the money the proposed change would move, computed BEFORE approval. */
const OVERRIDE_PREVIEW: OverridePreviewResponse = {
  subject: { payslip_line: PRIMARY_BASIC.id },
  applied_value: '210',
  money_effect: {
    line_delta: '5.5492',
    slip_net_delta: '5.5492',
    settlement_net_payable_delta: '5.54',
  },
}

// ── PD-425: the line's overrides (the P-4 strip) ─────────────────────────────
//
// `GET /overrides?subject=` lists a line's overrides in the P5-FIX-01 envelope; the row
// is `payrollOverrideRowSchema` (`overrides.ts`). `POST /overrides/{id}/approve|apply|
// void` act on one, and the 409 envelopes (`SameActor`, `PeriodClosed`) are shown
// verbatim on the strip.

const OVERRIDE_ID = '01OVERRIDE0000000000P04OVR1'
const OVERRIDE_APPLIED = '210.0000'
const OVERRIDE_EFFECT = '5.5492'
const PROPOSER = 'payroll-accountant-1'
const APPROVER = 'finance-approver-1'
const PROPOSER_NAME = 'محاسب الرواتب'
const APPROVER_NAME = 'مدير المالية'

function overrideRow(over: Partial<PayrollOverrideRow> = {}): PayrollOverrideRow {
  return {
    id: OVERRIDE_ID,
    subject_ref: { payslip_line: PRIMARY_BASIC.id },
    status: 'proposed',
    proposed_by: PROPOSER,
    approved_by: null,
    proposed_by_display_name: PROPOSER_NAME,
    approved_by_display_name: null,
    applied_value: OVERRIDE_APPLIED,
    money_effect: OVERRIDE_EFFECT,
    ...over,
  }
}

/** §7.3 — approve by the proposer is refused 409 SameActor, envelope verbatim. */
const SAME_ACTOR_409 = {
  code: 'SameActor',
  message_ar: 'لا يمكن اعتماد تجاوز اقترحه نفس الفاعل — فصل الصلاحيات (§7.3)',
  message_en: 'approve requires a different actor from the proposer',
  details: { period_id: OVERRIDE_ID, actor_id: PROPOSER },
  trace_id: '01TRACE000000000000000P04O1',
}

/** §2.18 — apply after the month closed is refused 409 PeriodClosed, envelope verbatim. */
const PERIOD_CLOSED_409 = {
  code: 'PeriodClosed',
  message_ar: 'لا يمكن تطبيق التجاوز: الفترة المحاسبية مقفلة',
  message_en: 'cannot apply override: the accounting period is closed',
  details: { period_id: '01PERIOD0000000000000P04', year_month: PERIOD, status: 'closed' },
  trace_id: '01TRACE000000000000000P04O2',
}

// ── the fetch stub (PD-164) ─────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

function bodyOf(call: { init: RequestInit }): unknown {
  return call.init.body ? JSON.parse(String(call.init.body)) : undefined
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  // G-12: the screen opens on the business clock. Pin it inside the seeded August so the
  // fixtures below keep their opening day/month. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-08-18T09:00:00+03:00'))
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
          message_en: `p04.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function serveP4(assembled: AssembledPayslipResponse = ASSEMBLED) {
  serve('GET', /^\/api\/persons(\?.*)?$/, {
    body: { rows: [PERSON_ROW], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/persons\/[^/]+\/payslip(\?.*)?$/, { body: assembled })
  serve('GET', new RegExp(`^/api/payslips/${PRIMARY_SLIP}$`), {
    body: payslipResponse(PRIMARY_SLIP, PRIMARY_LINES),
  })
  serve('GET', new RegExp(`^/api/payslips/${SIBLING_SLIP}$`), {
    body: payslipResponse(SIBLING_SLIP, SIBLING_LINES),
  })
  serve('GET', new RegExp(`^/api/payslips/${PRIMARY_SLIP}/trace$`), { body: TRACE })
  serve('GET', new RegExp(`^/api/payslips/${SIBLING_SLIP}/trace$`), { body: TRACE })
  serve('GET', /^\/api\/overrides\/preview(\?.*)?$/, { body: OVERRIDE_PREVIEW })
  // PD-425: the P-4 strip reads each line's overrides; the default is an empty list, so a
  // line with no override renders no strip. A case below serves a specific line's rows.
  serve('GET', /^\/api\/overrides(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, {
    body: { rows: [{ id: 'RC-P04', domain: 'payroll', system_key: null, name_ar: 'سبب تجاوز', name_en: null, requires_note: false, requires_approval: false, created_at: '2026-01-01T00:00:00Z', retired_at: null }], total_row_count: 1, totals: {} },
  })
}

/** Serve one line's override rows (the strip's `GET /overrides?subject=…`). */
function serveLineOverrides(lineId: string, rows: PayrollOverrideRow[]) {
  serve('GET', new RegExp(`^/api/overrides\\?subject=.*${lineId}`), {
    body: { rows, total_row_count: rows.length, totals: {} },
  })
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function mount(initialEntry = P4.path) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <P04Payslip screen={P4} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * Best-effort prelude: on today's page no request leaves the browser, so each `it()`
 * below must fail on ITS OWN assertion (the assembled slip, the SS shares, the trace).
 */
async function awaitAssembled() {
  try {
    await waitFor(() => expect(callsTo('GET', /\/payslip(\?|$)/).length).toBeGreaterThan(0), {
      timeout: 1200,
    })
  } catch {
    // The case's own assertion is the red.
  }
}

/**
 * PD-423: the person control is a server-backed picker, not a `<select>` over the first
 * page. Type the name (≥2 characters), wait for `/persons?q=…`, then pick the option.
 */
async function pickPerson(name: string) {
  const input = screen.getByPlaceholderText('اسم أو رقم وظيفي…')
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: name } })
  // Wait for the debounced server search before picking — otherwise the first-page row
  // (still rendered while the debounce is pending) would be chosen and no q= would fire.
  await waitFor(
    () => expect(callsTo('GET', /^\/api\/persons\?q=/).length).toBeGreaterThan(0),
    { timeout: 2000 },
  )
  const option = await waitFor(() => screen.getAllByTestId(TESTIDS.p4.personSearchOption)[0], {
    timeout: 2000,
  })
  fireEvent.click(option)
}

// ── the assembled read and the demo deletion (spec §5 P-4; PD-6) ────────────

describe('P-4 reads the assembled slip and deletes its demo data', () => {
  it('calls /persons/{id}/payslip?period= and shows the served person, never the demo job number', async () => {
    serveP4()
    mount()
    await awaitAssembled()

    await waitFor(() =>
      expect(
        callsTo('GET', /\/payslip(\?|$)/).length,
        'P-4 sent nothing to GET /persons/{id}/payslip?period= — the slips are still `buildPayslip` / `SECONDARY_SLIP`',
      ).toBeGreaterThan(0),
    )
    const [request] = callsTo('GET', /\/payslip(\?|$)/)
    const url = new URL(request.url, 'http://p4.test')
    expect(url.pathname).toMatch(/^\/api\/persons\/[^/]+\/payslip$/)
    expect(url.searchParams.get('period'), 'the assembled read carries no period').toBeTruthy()

    await waitFor(() =>
      expect(
        screen.getAllByText(PERSON_NAME).length,
        'the served person is not on screen — the slip still belongs to the prototype roster',
      ).toBeGreaterThan(0),
    )

    // PD-6 / CONVENTIONS §6: the demo constants are DELETED, not hidden.
    expect(
      screen.queryAllByText('80381'),
      'HELD_JOB_NO = «80381» is still on screen — the held demo was not deleted',
    ).toHaveLength(0)
    expect(
      screen.queryAllByText('ماهر مروان الدروبي'),
      'NEGATIVE_DEMO is still on screen — the negative demo was not deleted',
    ).toHaveLength(0)
  })

  it('offers a tab per served sibling slip plus the assembled view, with the primary badge', async () => {
    serveP4()
    mount()
    await awaitAssembled()

    // The tab uses the projected contract context; the full opaque digest is not printed.
    await waitFor(() =>
      expect(
        document.body.textContent,
        'the sibling slip\'s projected contract context is not on screen',
      ).toContain('مهندس مشروع · موقع الشمال · قسم التشغيل'),
    )
    expect(
      document.body.textContent,
      'the tab still prints the full 26-character contract id',
    ).not.toContain(SIBLING_CONTRACT)
    expect(document.body.textContent).not.toContain(SIBLING_CONTRACT.slice(-6))
    expect(
      document.body.textContent,
      'the tab does not name the contract attendance type',
    ).toContain('شهري')
    // The primary marker, driven by `is_person_primary` (the approved page's own word).
    expect(document.body.textContent, 'no primary badge is rendered').toMatch(/رئيسي/)
  })

  it('searches the register with q=, not just the first page (PD-423)', async () => {
    serveP4()
    mount()
    await awaitAssembled()

    await pickPerson(PERSON_NAME)

    await waitFor(
      () =>
        expect(
          callsTo('GET', /^\/api\/persons\?q=/).length,
          'the person picker never sent a q= search to GET /api/persons',
        ).toBeGreaterThan(0),
      { timeout: 2000 },
    )
    const url = new URL(callsTo('GET', /^\/api\/persons\?q=/)[0].url, 'http://p4.test')
    expect(url.searchParams.get('q')).toBe(PERSON_NAME)
  })
})

// ── both SS shares and 4-dp monospace amounts (spec §5 P-4; gate §3.3) ───────

describe('P-4 shows both SS shares and renders amounts at their wire scale', () => {
  it('renders ss_employee and the display-only ss_employer_display, monospace LTR', async () => {
    serveP4()
    mount()
    await awaitAssembled()

    await waitFor(() =>
      expect(screen.getAllByText(SS_EMPLOYEE_AMOUNT).length, 'the served ss_employee line is not on screen').toBeGreaterThan(0),
    )
    expect(screen.getAllByText(SS_EMPLOYER_AMOUNT).length).toBeGreaterThan(0)
    // The advance instalment (the "remaining advances" line on this wire) renders too.
    expect(screen.getAllByText(ADVANCE_AMOUNT).length).toBeGreaterThan(0)

    for (const value of [SS_EMPLOYEE_AMOUNT, SS_EMPLOYER_AMOUNT, BASIC_AMOUNT]) {
      expect(
        screen
          .getAllByText(value)
          .every((element) => element.closest('.num') !== null),
        `${value} is rendered outside the .num numeric UI — it is not monospace/LTR (DS-11/DS-51)`,
      ).toBe(true)
    }
    // The employer share is DISPLAY-ONLY, never deducted (spec §5 P-4).
    expect(document.body.textContent, 'the employer share is not marked display-only').toMatch(
      /لا تُخصم|معلوماتي/,
    )
  })
})

// ── every line's WhyThisNumber from the trace endpoint (spec §5 P-4) ─────────

describe('P-4 opens WhyThisNumber from GET /payslips/{id}/trace', () => {
  it('fetches the trace and draws the formula and rounding steps as TraceStep layers', async () => {
    serveP4()
    mount()
    await awaitAssembled()

    const marker = await waitFor(
      () => {
        const found = document.querySelector<HTMLElement>('button[title="لماذا هذا الرقم؟"]')
        if (!found) throw new Error('P-4 exposes no «لماذا هذا الرقم؟» control')
        return found
      },
      { timeout: 3000 },
    )
    fireEvent.click(marker)

    await waitFor(
      () =>
        expect(
          callsTo('GET', /^\/api\/payslips\/[^/]+\/trace$/).length,
          'no GET /api/payslips/{id}/trace — the line trace is still the local `trace` array',
        ).toBeGreaterThan(0),
      { timeout: 3000 },
    )

    await waitFor(() => expect(screen.getByText('§4.5 · G1')).toBeTruthy())
    expect(screen.getByText(TRACE_FORMULA_LABEL)).toBeTruthy()
    expect(screen.getByText(TRACE_ROUNDING_LABEL)).toBeTruthy()
    // `TRACE_LAYER_BY_KIND`: `formula` → أولوية, `rounding` → ناتج.
    expect(screen.getByText('أولوية')).toBeTruthy()
    expect(screen.getByText('ناتج')).toBeTruthy()
  })
})

// ── the held / negative state from the slip status, not local demo (spec §5 P-4) ─

describe('P-4 takes the held/negative state from the served slip status', () => {
  it('renders a negative_net halt from the slip\'s own status/halt_reason', async () => {
    // The primary slip arrives halted with the contract's `negative_net` reason. The
    // screen must read `status`/`halt_reason` — the local `NEGATIVE_DEMO` is deleted.
    const halted: AssembledPayslipResponse = {
      ...ASSEMBLED,
      status: 'halted',
      slips: [{ ...SLIPS[0], status: 'halted', halt_reason: 'negative_net' }, SLIPS[1]],
    }
    serveP4(halted)
    mount()
    await awaitAssembled()

    // The approved page's own words for the negative state (its deleted NEGATIVE_DEMO
    // said «صافي سالب — محجوب هيكلياً»); the default page never renders this phrase, so
    // it is reach-wire, not the prototype's toolbar button («صافٍ سالب»).
    await waitFor(() =>
      expect(
        document.body.textContent,
        'a halted slip with halt_reason negative_net does not read as a negative state',
      ).toMatch(/صافي سالب/),
    )
    // The raw enum is a server value, not an operator-facing sentence.
    expect(
      screen.queryAllByText(/^negative_net$/),
      'the raw halt reason enum is shown to the operator',
    ).toHaveLength(0)
  })

  it('renders the paid-leave attendance halt with leave-general Arabic guidance', async () => {
    const halted: AssembledPayslipResponse = {
      ...ASSEMBLED,
      status: 'halted',
      slips: [{
        ...SLIPS[0], status: 'halted', halt_reason: 'sick_leave_attendance_conflict',
        conflict_leave_type_names_ar: ['إجازة سنوية'],
      }, SLIPS[1]],
    }
    serveP4(halted)
    mount()
    await awaitAssembled()

    await waitFor(() => {
      expect(document.body.textContent).toContain('تعارض الحضور مع الإجازة «إجازة سنوية»')
      expect(document.body.textContent).toContain('خفّض ساعات الأجر')
      expect(document.body.textContent).toContain('تصحيح إجازة معتمدة')
      expect(document.body.textContent).toContain('موافقة مستخدم ثانٍ')
      expect(document.body.textContent).not.toContain('المسؤول المخوّل')
      expect(document.body.textContent).toContain('شبكة الدوام الشهرية')
      expect(document.body.textContent).not.toContain('الإجازة المرضية')
    })
    expect(screen.queryAllByText(/^sick_leave_attendance_conflict$/)).toHaveLength(0)
    expect(document.body.textContent).not.toMatch(/(?:T|P)-\d/)
  })
})

// ── the override entry point: the money effect BEFORE approval (spec §5 P-4) ─

describe('P-4 previews an override\'s money effect before approval', () => {
  it('keeps advance repayments whole by disabling the generic partial override action', async () => {
    serveP4()
    mount()
    await awaitAssembled()

    const advanceRow = await waitFor(() => {
      const found = document.querySelector(`[data-testid="${TESTIDS.p4.row}"][data-row-key="${ADVANCE.id}"]`)
      if (!found) throw new Error('the advance repayment line has not rendered')
      return found
    })
    const overrideButton = advanceRow.querySelector<HTMLButtonElement>(`[data-testid="${TESTIDS.p4.override}"]`)
    expect(overrideButton?.disabled, 'a manual partial edit would make a posted full instalment look recovered').toBe(true)
    expect(overrideButton?.title).toContain('قسط السلفة يُسترد كاملاً')
  })

  it('proposes on a line and calls /overrides/preview?subject=&applied_value=', async () => {
    serveP4()
    mount()
    await awaitAssembled()

    const entry = await waitFor(
      () => {
        const found = screen
          .queryAllByRole('button')
          .find((button) => /تجاوز|اقتراح|تعديل يدوي|Override/i.test(button.textContent ?? ''))
        if (!found) {
          throw new Error('P-4 exposes no override entry point on its lines (spec §5 P-4)')
        }
        return found as HTMLButtonElement
      },
      { timeout: 3000 },
    )
    fireEvent.click(entry)

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/reason-codes\?.*domain=payroll/).length,
        'P-4 propose read reason codes without the payroll domain scope',
      ).toBeGreaterThan(0),
    )

    // The applied value is typed; the preview is asked for BEFORE any approval. Scope to
    // the override modal — the toolbar's person picker is also a text input (PD-423).
    const input = await waitFor(
      () => {
        const panel = document.querySelector('.fixed.inset-0.z-50') ?? document.body
        const found = [...panel.querySelectorAll('input')].find(
          (element) => (element as HTMLInputElement).type !== 'checkbox',
        )
        if (!found) throw new Error('the override entry point offers no value input')
        return found as HTMLInputElement
      },
      { timeout: 3000 },
    )
    fireEvent.change(input, { target: { value: '210' } })

    await waitFor(
      () =>
        expect(
          callsTo('GET', /^\/api\/overrides\/preview/).length,
          'no GET /api/overrides/preview — the money effect is not shown before approval',
        ).toBeGreaterThan(0),
      { timeout: 3000 },
    )

    const url = new URL(callsTo('GET', /^\/api\/overrides\/preview/)[0].url, 'http://p4.test')
    expect(url.searchParams.get('subject'), 'the preview names no subject').toBeTruthy()
    expect(url.searchParams.get('applied_value'), 'the preview carries no applied_value').toBeTruthy()

    // The delta the server computed, rendered before the operator approves anything.
    await waitFor(() =>
      expect(
        screen.getAllByText(OVERRIDE_PREVIEW.money_effect.line_delta).length,
        'the served money_effect.line_delta is not shown',
      ).toBeGreaterThan(0),
    )
  })
})

// ── PD-425: the line's overrides, approve / apply, and the 409 envelopes ─────

describe('P-4 lists a line\'s overrides and acts on them (PD-425)', () => {
  it('reads GET /overrides?subject=… per line and shows the strip with status, proposer, value and effect', async () => {
    serveP4()
    serveLineOverrides(PRIMARY_BASIC.id, [overrideRow()])
    mount()
    await awaitAssembled()

    await waitFor(
      () =>
        expect(
          callsTo('GET', /^\/api\/overrides\?/).some((call) => call.url.includes(PRIMARY_BASIC.id)),
          'the strip read no GET /api/overrides?subject=… for the line',
        ).toBe(true),
      { timeout: 3000 },
    )
    const listCall = callsTo('GET', /^\/api\/overrides\?/).find((call) => call.url.includes(PRIMARY_BASIC.id))!
    const url = new URL(listCall.url, 'http://p4.test')
    expect(url.searchParams.get('subject'), 'the list names no subject').toContain(PRIMARY_BASIC.id)

    await waitFor(() => expect(screen.getAllByText(/التجاوزات/).length).toBeGreaterThan(0))
    expect(screen.getAllByText(PROPOSER_NAME).length, 'the proposer name is absent from the strip').toBeGreaterThan(0)
    expect(screen.queryByText(PROPOSER)).toBeNull()
    expect(screen.getAllByText(OVERRIDE_APPLIED).length, 'the applied value is absent from the strip').toBeGreaterThan(0)
    expect(screen.getAllByText(OVERRIDE_EFFECT).length, 'the money effect is absent from the strip').toBeGreaterThan(0)
  })

  it('approves a proposed override with POST /overrides/{id}/approve', async () => {
    serveP4()
    serveLineOverrides(PRIMARY_BASIC.id, [overrideRow({ status: 'proposed' })])
    serve('POST', /^\/api\/overrides\/[^/]+\/approve$/, { body: { id: OVERRIDE_ID } })
    mount()
    await awaitAssembled()

    const button = await waitFor(() => screen.getByRole('button', { name: 'اعتماد' }), { timeout: 3000 })
    fireEvent.click(button)

    await waitFor(() => {
      if (callsTo('POST', /\/approve$/).length === 0) {
        throw new Error('approve never reached POST /overrides/{id}/approve')
      }
    })
    const call = callsTo('POST', /\/approve$/)[0]!
    expect(call.url).toContain(OVERRIDE_ID)
    const headers = call.init.headers as Record<string, string>
    expect(headers['Idempotency-Key'], 'the client mints an Idempotency-Key on the approve').toBeTruthy()
    expect(JSON.parse(String(call.init.body ?? '{}'))).toEqual({})
  })

  it('applies an approved override with POST /overrides/{id}/apply and the minted Idempotency-Key', async () => {
    serveP4()
    serveLineOverrides(PRIMARY_BASIC.id, [overrideRow({ status: 'approved', approved_by: APPROVER, approved_by_display_name: APPROVER_NAME })])
    serve('POST', /^\/api\/overrides\/[^/]+\/apply$/, { body: { id: OVERRIDE_ID } })
    mount()
    await awaitAssembled()

    const button = await waitFor(() => screen.getByRole('button', { name: 'تطبيق' }), { timeout: 3000 })
    // BR-16: apply is sensitive — the server answers ReasonRequired without a reason, so the
    // button stays disabled until one is typed and the body carries it.
    expect((button as HTMLButtonElement).disabled, 'no reason ⇒ disabled').toBe(true)
    fireEvent.change(screen.getByLabelText('سبب التطبيق'), { target: { value: 'القسم يؤكد 210' } })
    expect((button as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(button)

    await waitFor(() => {
      if (callsTo('POST', /\/apply$/).length === 0) {
        throw new Error('apply never reached POST /overrides/{id}/apply')
      }
    })
    const call = callsTo('POST', /\/apply$/)[0]!
    expect(call.url).toContain(OVERRIDE_ID)
    expect(bodyOf(call), 'the apply body carries the reason (BR-16)').toEqual({ reason: 'القسم يؤكد 210' })
    const key = (call.init.headers as Record<string, string>)['Idempotency-Key']
    expect(typeof key, 'the client mints an Idempotency-Key on the apply').toBe('string')
    expect(key.length).toBeGreaterThan(0)
  })

  it('shows the 409 SameActor envelope verbatim when the proposer approves', async () => {
    serveP4()
    serveLineOverrides(PRIMARY_BASIC.id, [overrideRow({ status: 'proposed' })])
    serve('POST', /^\/api\/overrides\/[^/]+\/approve$/, { status: 409, body: SAME_ACTOR_409 })
    mount()
    await awaitAssembled()

    const button = await waitFor(() => screen.getByRole('button', { name: 'اعتماد' }), { timeout: 3000 })
    fireEvent.click(button)
    await waitFor(() => {
      if (callsTo('POST', /\/approve$/).length === 0) throw new Error('approve never reached the server')
    })
    await waitFor(() =>
      expect(
        screen.getAllByText(SAME_ACTOR_409.message_ar).length,
        'the 409 SameActor message_ar was swallowed',
      ).toBeGreaterThan(0),
    )
  })

  it('shows the 409 PeriodClosed envelope verbatim when apply follows the close', async () => {
    serveP4()
    serveLineOverrides(PRIMARY_BASIC.id, [overrideRow({ status: 'approved', approved_by: APPROVER, approved_by_display_name: APPROVER_NAME })])
    serve('POST', /^\/api\/overrides\/[^/]+\/apply$/, { status: 409, body: PERIOD_CLOSED_409 })
    mount()
    await awaitAssembled()

    const button = await waitFor(() => screen.getByRole('button', { name: 'تطبيق' }), { timeout: 3000 })
    fireEvent.change(screen.getByLabelText('سبب التطبيق'), { target: { value: 'تطبيق بعد الإقفال' } })
    fireEvent.click(button)
    await waitFor(() => {
      if (callsTo('POST', /\/apply$/).length === 0) throw new Error('apply never reached the server')
    })
    await waitFor(() =>
      expect(
        screen.getAllByText(PERIOD_CLOSED_409.message_ar).length,
        'the 409 PeriodClosed message_ar was swallowed',
      ).toBeGreaterThan(0),
    )
  })

  it('renders no strip for a line with no override', async () => {
    serveP4()
    mount()
    await awaitAssembled()
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/overrides\?/).length,
        'the strip read nothing — the empty-list assertion is vacuous',
      ).toBeGreaterThan(0),
    )
    expect(screen.queryAllByText(/التجاوزات/)).toHaveLength(0)
  })
})

describe('P-4 reviews negative-net decision overrides', () => {
  it('shows the stale-decision notice on a currently payable person', async () => {
    serveP4({
      ...ASSEMBLED,
      summed_net: '10.0000',
      status: 'computed',
      slips: ASSEMBLED.slips.map((s, index) => index === 0
        ? {
            ...s,
            net: '10.0000',
            negative_net_decision_stale: {
              override_id: '01OVERRIDE000000000P04STALE1',
              approved_amount: '59.6200',
              current_net: '10.0000',
            },
          }
        : { ...s, net: '0.0000' }),
    })
    mount()

    await awaitAssembled()
    const notice = await screen.findByTestId(TESTIDS.p4.negativeNetDecisionStale)
    expect(notice.textContent).toContain('القرار السابق لم يعد مطابقاً للصافي الحالي — يلزم قرار جديد')
    expect(notice.textContent).toContain('59.6200')
    expect(notice.textContent).toContain('10.0000')
  })

  it('shows a pending BR-9e proposal with its separate approval action on the person payslip', async () => {
    const decisionRow = {
      ...overrideRow({
        subject_ref: { person_id: PERSON_ID, period_ref: PERIOD, negative_net_decision: 'carry_forward' },
      }),
      reason_code_name_ar: 'صافي سالب — ترحيل',
    } as PayrollOverrideRow
    serveP4({
      ...ASSEMBLED,
      summed_net: '-59.6200',
      status: 'halted',
      slips: ASSEMBLED.slips.map((s) => ({ ...s, status: 'halted', halt_reason: 'negative_net' })),
    })
    serve('GET', /^\/api\/overrides(\?.*)?$/, {
      body: { rows: [decisionRow], total_row_count: 1, totals: {} },
    })
    mount()

    await awaitAssembled()
    expect(await screen.findByTestId(TESTIDS.p4.negativeNetApprove)).toBeTruthy()
    fireEvent.click(screen.getByTestId(TESTIDS.p4.negativeNetApprove))
    await waitFor(() => expect(callsTo('POST', /\/api\/overrides\/[^/]+\/approve$/)).toHaveLength(1))
  })

  it('lets payroll void a blocked carry proposal before choosing another decision', async () => {
    const decisionRow = {
      ...overrideRow({
        subject_ref: { person_id: PERSON_ID, period_ref: PERIOD, negative_net_decision: 'carry_forward' },
        status: 'approved',
        approved_by: APPROVER,
        approved_by_display_name: APPROVER_NAME,
      }),
      reason_code_name_ar: 'صافي سالب — ترحيل',
    } as PayrollOverrideRow
    serveP4({
      ...ASSEMBLED,
      summed_net: '-59.6200',
      status: 'halted',
      slips: ASSEMBLED.slips.map((s) => ({ ...s, status: 'halted', halt_reason: 'negative_net' })),
    })
    serve('GET', /^\/api\/overrides(\?.*)?$/, {
      body: { rows: [decisionRow], total_row_count: 1, totals: {} },
    })
    serve('POST', new RegExp(`^/api/overrides/${OVERRIDE_ID}/void$`), { body: { id: OVERRIDE_ID } })
    mount()

    await awaitAssembled()
    fireEvent.click(await screen.findByTestId(TESTIDS.p4.voidOverride))
    fireEvent.change(await screen.findByTestId(TESTIDS.p4.voidReason), { target: { value: 'RC-P04' } })
    fireEvent.click(screen.getByTestId(TESTIDS.p4.confirmVoid))
    await waitFor(() => expect(callsTo('POST', new RegExp(`/api/overrides/${OVERRIDE_ID}/void$`))).toHaveLength(1))
    expect(bodyOf(callsTo('POST', new RegExp(`/api/overrides/${OVERRIDE_ID}/void$`))[0]!)).toMatchObject({ reason_code_id: 'RC-P04' })
  })
})

describe('P-4 follows the T-7 person and month link', () => {
  it('opens the linked person-month instead of the remembered month', async () => {
    vi.stubGlobal('localStorage', memoryStorage({ 'tajwal.p4.period': '2026-07' }))
    serveP4()
    mount(`${P4.path}?person_id=${PERSON_ID}&period=2026-05`)

    await waitFor(() => expect((screen.getByLabelText('الشهر') as HTMLSelectElement).value).toBe('2026-05'))
    await waitFor(() => expect(callsTo('GET', /\/api\/persons\/[^/]+\/payslip\?/).map((call) => new URL(call.url, 'http://p4.test').searchParams.get('period')), 'the P-4 read ignored the linked period/person').toContain('2026-05'))
    const assembledReads = callsTo('GET', /\/api\/persons\/[^/]+\/payslip\?/)
    const linkedRead = assembledReads.find((call) => new URL(call.url, 'http://p4.test').searchParams.get('period') === '2026-05')
    expect(linkedRead && new URL(linkedRead.url, 'http://p4.test').pathname).toBe(`/api/persons/${PERSON_ID}/payslip`)
  })
})

// ── PD-433: the leave_pay line carries its leave type (0519's leave_type_id) ─

describe('P-4 shows the leave type on a leave_pay line (PD-433)', () => {
  const LEAVE_TYPE_ID = 'LT-ANNUAL'
  const LEAVE_TYPE_NAME = 'إجازة سنوية'

  // Row shape copied from the served `LeaveTypeRow` fixtures in p05.spec.tsx / a07.spec.tsx
  // so the strict Zod schema (`leaveTypeRowSchema`, rows.ts:305-320) accepts it.
  const LEAVE_TYPE_ANNUAL: LeaveTypeRow = {
    id: LEAVE_TYPE_ID,
    legal_entity_id: 'TAJWAL',
    kind: 'annual',
    name_ar: LEAVE_TYPE_NAME,
    annual_entitlement_days: '14.00',
    accrual_rule: 'monthly_pro_rata',
    carries_over: true,
    expires_with_contract_year: false,
    balance_cap_days: '45.00',
    requires_document: false,
    direct_grant: false,
    counts_toward_rest_week: true,
    archived_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
  }

  it("renders the served leave type's name_ar beside a leave_pay line, and not on the slip's basic line", async () => {
    const leavePayLine = line('01PAYLINE00000000P04LVE1', PRIMARY_SLIP, 'leave_pay', '50.0000', 5, {
      leave_type_id: LEAVE_TYPE_ID,
      unpaid_days: '6.00',
      description_ar: 'أجر إجازة؛ 6.00 يوم مرضي غير مدفوع بسبب تجاوز الاستحقاق بنسبة 0٪',
      leave_request_id: '01LEAVEREQUEST000000P04SICK',
    })
    serveP4()
    const leaveTypesBody: LeaveTypesResponse = { rows: [LEAVE_TYPE_ANNUAL], total_row_count: 1, totals: {} }
    serve('GET', /^\/api\/leave-types(\?.*)?$/, { body: leaveTypesBody })
    // Same PRIMARY_SLIP route serveP4() already set, overridden with the leave_pay line
    // appended beside the existing basic line — both land in «بنود الاستحقاق».
    serve('GET', new RegExp(`^/api/payslips/${PRIMARY_SLIP}$`), {
      body: payslipResponse(PRIMARY_SLIP, [...PRIMARY_LINES, leavePayLine]),
    })
    mount()
    await awaitAssembled()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/leave-types(\?|$)/).length,
        'P-4 sent nothing to GET /leave-types',
      ).toBeGreaterThan(0),
    )
    await waitFor(() =>
      expect(
        document.body.textContent,
        'the served leave type name_ar never reached the leave_pay line',
      ).toContain(LEAVE_TYPE_NAME),
    )

    const rows = [...document.querySelectorAll('.border-b.border-slate-100')]
    const leaveRow = rows.find((r) => r.textContent?.includes('أجر إجازة'))
    expect(leaveRow, 'no line row renders the leave_pay label').toBeTruthy()
    expect(
      leaveRow!.textContent,
      'the leave_pay line does not carry its leave type name beside the label',
    ).toContain(LEAVE_TYPE_NAME)
    expect(leaveRow!.textContent).toContain('6.00 يوم مرضي غير مدفوع · 0٪')
    expect(leaveRow!.textContent).toContain('تجاوز الاستحقاق بنسبة 0٪')
    expect(leaveRow!.querySelector('[data-testid="p4-unpaid-days"]')).not.toBeNull()

    const basicRow = rows.find((r) => r.textContent?.includes('الأجر الأساسي'))
    expect(basicRow, 'no line row renders the basic label').toBeTruthy()
    expect(
      basicRow!.textContent,
      'a basic line must never carry a leave type name',
    ).not.toContain(LEAVE_TYPE_NAME)
  })
})

function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed))
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
    data,
  }
}

describe('G-12: the period opens on the business month or on the last one chosen — never a fixed 2026-08', () => {
  const slipPeriods = () =>
    callsTo('GET', /\/payslip(\?|$)/).map((call) => new URL(call.url, 'http://p4.test').searchParams.get('period'))

  it('opens on the business month and reads the slip for it', async () => {
    vi.setSystemTime(new Date('2026-09-30T22:30:00Z')) // already 1 Oct in Amman
    vi.stubGlobal('localStorage', memoryStorage())
    serveP4()
    mount()
    await waitFor(() => expect(slipPeriods()).toContain('2026-10'))
  })

  it('reopens on the last month chosen, and a new month is read and remembered', async () => {
    const storage = memoryStorage({ 'tajwal.p4.period': '2026-07' })
    vi.stubGlobal('localStorage', storage)
    serveP4()
    mount()
    await waitFor(() => expect(slipPeriods()).toContain('2026-07'))
    fireEvent.click(screen.getByRole('button', { name: 'الشهر السابق' }))
    await waitFor(() => expect(slipPeriods()).toContain('2026-06'))
    expect(storage.data.get('tajwal.p4.period')).toBe('2026-06')
  })
})

// ── E2E-010: the run versions of the month are history, reachable but not summed ─

describe('P-4 lists the month\'s run versions and opens an earlier one read-only (E2E-010)', () => {
  const CURRENT_RUN = '01M3E2E010CURRENTRUN000000'
  const OLD_RUN = '01M3E2E010OLDHALTEDRUN0000'
  const VERSIONS: NonNullable<AssembledPayslipResponse['versions']> = [
    { run_id: CURRENT_RUN, version_kind: 'payment', sequence: 2, run_status: 'frozen', allowance_stale_at: null, started_at: '2026-08-01T05:00:00.000Z', net: '1238.4860', halted: false, is_current: true },
    { run_id: OLD_RUN, version_kind: 'payment', sequence: 1, run_status: 'halted', allowance_stale_at: null, started_at: '2026-08-01T02:00:00.000Z', net: '1003.8228', halted: true, is_current: false },
  ]

  it('labels the selected stale historical slip and links back to P-2', async () => {
    const staleVersions = VERSIONS.map((version) => version.run_id === CURRENT_RUN
      ? { ...version, run_status: 'completed' as const, allowance_stale_at: '2026-08-01T07:00:00.000Z' }
      : version)
    serveP4({ ...ASSEMBLED, run_id: CURRENT_RUN, versions: staleVersions })
    mount()
    await awaitAssembled()

    const notice = await waitFor(() => screen.getByTestId(TESTIDS.p4.allowanceStale))
    expect(notice.textContent).toContain('هذه القسيمة احتُسبت قبل تغيير البدلات')
    expect(notice.textContent).not.toContain('P-2')
    expect(notice.querySelector('a')?.getAttribute('href')).toBe('/payroll/run')
  })

  it('offers a «الإصدار» picker, reads run_id= for an earlier version, and locks its lines behind a banner', async () => {
    serveP4({ ...ASSEMBLED, run_id: CURRENT_RUN, versions: VERSIONS })
    serve('GET', new RegExp(`^/api/persons/[^/]+/payslip\\?.*run_id=${OLD_RUN}`), {
      body: { ...ASSEMBLED, summed_net: '1003.8228', run_id: OLD_RUN, versions: VERSIONS },
    })
    mount()
    await awaitAssembled()

    const picker = await waitFor(() => screen.getByLabelText('إصدار تشغيل الرواتب') as HTMLSelectElement)
    expect(picker.value, 'the current version is the one shown by default').toBe(CURRENT_RUN)
    expect(picker.textContent).toContain('(الحالي)')
    expect(picker.textContent, 'the halted earlier version is listed with its own net').toContain('1003.8228')
    expect(document.body.textContent, 'no history banner on the current version').not.toContain('إصدار سابق')
    expect(screen.queryAllByTitle('القسيمة مقفلة — لا تعديل')).toHaveLength(0)

    fireEvent.change(picker, { target: { value: OLD_RUN } })

    await waitFor(() =>
      expect(callsTo('GET', new RegExp(`/payslip\\?.*run_id=${OLD_RUN}`)).length).toBeGreaterThan(0),
    )
    await waitFor(() => expect(document.body.textContent).toContain('إصدار سابق — الصرف (التشغيل 1)'))
    await waitFor(() => expect(screen.getAllByTitle('القسيمة مقفلة — لا تعديل').length).toBeGreaterThan(0))

    fireEvent.click(screen.getByText('عرض الإصدار الحالي'))
    await waitFor(() => expect(document.body.textContent).not.toContain('إصدار سابق —'))
  })

  it('shows no picker when the month has a single version', async () => {
    serveP4({ ...ASSEMBLED, run_id: CURRENT_RUN, versions: VERSIONS.slice(0, 1) })
    mount()
    await awaitAssembled()
    await waitFor(() => expect(screen.getAllByText(PERSON_NAME).length).toBeGreaterThan(0))
    expect(screen.queryByLabelText('إصدار تشغيل الرواتب')).toBeNull()
  })
})

// ── E2E-016: a frozen close snapshot's slip is locked ─────────────────────────

describe('P-4 locks the line overrides of a frozen / closed-period slip (E2E-016)', () => {
  it('renders every «تجاوز» disabled with the فروقات hint when the server marks the slip locked', async () => {
    // A frozen close snapshot's slips stay `computed`; only the server's `locked` says so.
    const lockedSlips = SLIPS.map((slip) => ({ ...slip, locked: true }))
    serveP4({ ...ASSEMBLED, slips: lockedSlips })
    serve('GET', new RegExp(`^/api/payslips/${PRIMARY_SLIP}$`), {
      body: { payslip: lockedSlips[0], lines: PRIMARY_LINES },
    })
    mount()
    await awaitAssembled()

    await waitFor(() => expect(screen.getByText('القسيمة مقفلة — لا تعديل')).toBeTruthy())
    const overrideButtons = screen
      .queryAllByRole('button')
      .filter((button) => (button.textContent ?? '').trim() === 'تجاوز') as HTMLButtonElement[]
    expect(overrideButtons.length).toBeGreaterThan(0)
    expect(overrideButtons.every((button) => button.disabled)).toBe(true)
  })

  it('leaves «تجاوز» enabled on an open slip', async () => {
    serveP4()
    mount()
    await awaitAssembled()
    const first = await waitFor(() => {
      const found = screen.queryAllByRole('button').find((button) => (button.textContent ?? '').trim() === 'تجاوز')
      if (!found) throw new Error('no «تجاوز» yet')
      return found as HTMLButtonElement
    })
    expect(first.disabled).toBe(false)
    expect(screen.queryByText('القسيمة مقفلة — لا تعديل')).toBeNull()
  })
})
