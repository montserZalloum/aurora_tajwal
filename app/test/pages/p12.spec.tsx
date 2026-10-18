import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssembledPayslipResponse, PayCycleHalf, PayCycleRow, PayrollRunRow, PayslipRow, SettlementRow } from '@tajwal/contracts'
import P12SettlementAssembly from '../../src/pages/payroll/P12SettlementAssembly'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * P-12 «تجميع التسوية» against the real API (phase-5 spec §6.5 «P-12»; gate.md §3 item 8,
 * first half).
 *
 * The §6.5 line: *"person's slips → settlement assembly preview → settle; `TRUNC` step
 * shown once; one instruction."* gate.md §3 item 8: *"assemble the seeded April+May cycle
 * halves for one worker → one settlement, `net_payable` truncated once."*
 *
 * Payloads, from the contracts:
 *   - `GET /persons/{id}/payslip?period=` → `assembledPayslipResponseSchema`
 *     (`payslip.ts:96-105`): the sibling slips, the primary marker, the halves.
 *   - `POST /settlements` body `createSettlementInputSchema` `{pay_cycle_id | period,
 *     person_id}` (`settlement.ts:19-33`) → `{settlement}` (`settlementResponseSchema`,
 *     `settlement.ts:35-38`).
 *   - **PD-398**: an `assembled` settlement carries NO `net_payable` — `settle()` is the
 *     ONE cut (`settlementRowSchema.net_payable` is `netPayableString.nullable()`,
 *     `rows.ts:552-569`). The preview therefore shows `net` at 4 dp and `net_payable` is
 *     null; after `POST /settlements/{id}/settle` it is the served 2-dp `'25.01'` and
 *     exactly one `payment_instruction_id` exists (`settleSettlementResponseSchema`,
 *     `settlement.ts:41-45`).
 *   - the contract's own cut is `truncate(net, 2)`, applied once (BR-13 / INV-6).
 *
 * Approved UI (PD-6): `P12SettlementAssembly.tsx` builds its `CASES` from
 * `buildPayslip()` over `src/data`, computes `trunc2()` in the page, and its
 * «اعتماد تعليمة الصرف» only pushes to local `approvedIds`. Nothing reaches the network
 * — every case is red.
 *
 * msw is not installed (PD-164): `vi.stubGlobal('fetch', …)` + `serve(method, path, reply)`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P12 = screenDef('P-12')

const PERSON_ID = '01PERSON00000000000080017'
const PERSON_NAME = 'رامي عوض أبو زيد'
const PERIOD = '2026-08'
const AP_PAYSLIP = '01PAYSLIP00000000000APR01'
const MAY_PAYSLIP = '01PAYSLIP00000000000MAY01'
const SETTLEMENT_ID = '01SETTLE00000000000000001'
const INSTRUCTION_ID = '01PAYINSTR000000000000001'
const APR_RUN_ID = '01RUN00000000000000000APR'
const MAY_RUN_ID = '01RUN00000000000000000MAY'
const CYCLE_RUN_ID = '01RUN00000000000000000CYC'
const SIBLING_RUN_ID = '01RUN00000000000000SIB'
const SIBLING_PERIOD_ID = '01PERIOD00000000000P12SIB'
const SIBLING_SLIP_ID = '01PAYSLIP00000000000SIB01'

/** 12.5000 + 12.5130 = 25.0130 before the ONE truncation. */
const NET_APR = '12.5000'
const NET_MAY = '12.5130'
const SUMMED_NET = '25.0130'
const NET_PAYABLE = '25.01'

/** PD-421: the free-date cycle the settler may assemble by, and its two halves. */
const CYCLE_ID = '01CYCLE0000000000000000A'
const CYCLE: PayCycleRow = {
  id: CYCLE_ID,
  legal_entity_id: 'TAJWAL',
  kind: 'free_date',
  period_start: '2026-04-13',
  period_end: '2026-05-17',
  end_mode: 'planned_editable',
  status: 'open',
  opened_by: 'USER-1',
  closed_by: null,
  work_package_ids: [],
  pay_model_rule_id: null,
  advance_batch_id: null,
  declared_standard_day_hours: 12,
  closed_at: null,
  close_decided_by: null,
  created_at: '2026-04-13T06:00:00+03:00',
}
const CYCLE_HALVES: PayCycleHalf[] = [
  { year_month: '2026-04', accounting_period_id: '01PERIOD00000000000P12APR', payslip_ids: [AP_PAYSLIP] },
  { year_month: '2026-05', accounting_period_id: '01PERIOD00000000000P12MAY', payslip_ids: [MAY_PAYSLIP] },
]

function slip(id: string, period_ref: string, net: string): PayslipRow {
  return {
    id,
    legal_entity_id: 'TAJWAL',
    payroll_run_id: period_ref === '2026-04' ? APR_RUN_ID : MAY_RUN_ID,
    person_id: PERSON_ID,
    employment_contract_id: '01CONTRACT0000000000SHD1',
    is_person_primary: id === AP_PAYSLIP,
    gross: net,
    deductions: '0.0000',
    net,
    trace_id: null,
    status: 'computed',
    halt_reason: null,
    period_ref,
  }
}

const ASSEMBLED: SettlementRow = {
  id: SETTLEMENT_ID,
  legal_entity_id: 'TAJWAL',
  pay_cycle_id: '01CYCLE0000000000000000A',
  person_id: PERSON_ID,
  period_ref: PERIOD,
  payslip_ids: [AP_PAYSLIP, MAY_PAYSLIP],
  gross: SUMMED_NET,
  deductions: '0.0000',
  net: SUMMED_NET,
  net_payable: null,
  settled_at: null,
  settled_by: null,
  work_package_ids: [],
  status: 'assembled',
  superseded_by_settlement_id: null,
}

const SETTLED: SettlementRow = {
  ...ASSEMBLED,
  net_payable: NET_PAYABLE,
  settled_at: '2026-08-31T10:00:00+03:00',
  settled_by: 'USER-1',
  status: 'settled',
}

const ASSEMBLED_PAYSLIP: AssembledPayslipResponse = {
  person_id: PERSON_ID,
  period: PERIOD,
  slips: [slip(AP_PAYSLIP, '2026-04', NET_APR), slip(MAY_PAYSLIP, '2026-05', NET_MAY)],
  primary_payslip_id: AP_PAYSLIP,
  person_level_lines: [],
  halves: [
    { period_ref: '2026-04', payslip_id: AP_PAYSLIP },
    { period_ref: '2026-05', payslip_id: MAY_PAYSLIP },
  ],
  summed_net: SUMMED_NET,
  status: 'computed',
}

// ── the fetch stub ──────────────────────────────────────────────────────────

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
          message_en: `p12.spec.tsx has no route for ${method} ${url}`,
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

function bodyOf(call: { init: RequestInit } | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body ?? '{}')) as Record<string, unknown>
}

function paymentRun(
  id: string,
  status: PayrollRunRow['status'],
  scope: { periodId?: string; yearMonth?: string; cycleId?: string },
  outdatedFrozen = false,
): PayrollRunRow {
  return {
    id,
    legal_entity_id: 'TAJWAL',
    accounting_period_id: scope.periodId ?? null,
    pay_cycle_id: scope.cycleId ?? null,
    version_kind: 'payment',
    sequence: 1,
    status,
    halt_reasons: [],
    progress_done: 1,
    progress_total: 1,
    resumed_from_run_id: null,
    job_id: `JOB-${id}`,
    rule_snapshot_id: '01RULESNAPSHOT000000P12',
    rule_set_version: 1,
    input_snapshot_id: null,
    allowance_stale_at: null,
    input_change_at: outdatedFrozen ? '2026-10-18T10:00:00Z' : null,
    input_change_kind: outdatedFrozen ? 'allowance' : null,
    frozen: status === 'frozen',
    computed_at: '2026-08-01T06:00:00Z',
    computed_by: '01USER000000000000000P12',
    started_at: '2026-08-01T06:00:00Z',
    finished_at: '2026-08-01T06:00:00Z',
    year_month: scope.yearMonth ?? null,
    period_start: scope.yearMonth ? `${scope.yearMonth}-01` : null,
    period_end: scope.yearMonth ? `${scope.yearMonth}-30` : null,
  }
}

function serveBase(options: {
  paymentRunStatus?: PayrollRunRow['status']
  staleAllowanceRunId?: string
  outdatedFrozenRunId?: string
  siblingDepartmentStale?: boolean
} = {}) {
  const assembled = options.siblingDepartmentStale
    ? {
        ...ASSEMBLED_PAYSLIP,
        slips: [
          ...ASSEMBLED_PAYSLIP.slips,
          { ...slip(SIBLING_SLIP_ID, '2026-04', '10.0000'), payroll_run_id: SIBLING_RUN_ID },
        ],
      }
    : ASSEMBLED_PAYSLIP
  serve('GET', /^\/api\/persons\/[^/]+\/payslip(\?.*)?$/, { body: assembled })
  serve('GET', /^\/api\/persons(\?.*)?$/, {
    body: {
      rows: [{ id: PERSON_ID, master_job_number: '80017', name_ar: PERSON_NAME, status: 'active', sites: ['SHD'], attendance_types: ['يوميات'], tags: [], merged: false }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/payroll\/runs(\?.*)?$/, {
    body: {
      rows: [
        { ...paymentRun(APR_RUN_ID, options.paymentRunStatus ?? 'frozen', { periodId: CYCLE_HALVES[0]!.accounting_period_id ?? undefined, yearMonth: '2026-04' }, options.outdatedFrozenRunId === APR_RUN_ID), allowance_stale_at: options.staleAllowanceRunId === APR_RUN_ID ? '2026-08-01T06:00:00Z' : null },
        paymentRun(MAY_RUN_ID, options.paymentRunStatus ?? 'frozen', { periodId: CYCLE_HALVES[1]!.accounting_period_id ?? undefined, yearMonth: '2026-05' }),
        paymentRun(CYCLE_RUN_ID, options.paymentRunStatus ?? 'frozen', { cycleId: CYCLE_ID }),
        ...(options.siblingDepartmentStale
          ? [{
              ...paymentRun(SIBLING_RUN_ID, 'completed', { periodId: SIBLING_PERIOD_ID, yearMonth: '2026-04' }),
              allowance_stale_at: '2026-08-01T06:00:00Z',
            }]
          : []),
      ],
      total_row_count: 3,
    },
  })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P12.path]}>
        <P12SettlementAssembly screen={P12} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await waitFor(
    () => {
      if (callsTo('GET', /^\/api\/persons\/[^/]+\/payslip(\?.*)?$/).length > 0) return
    },
    { timeout: 600 },
  ).catch(() => undefined)
}

function clickIf(regex: RegExp, root: ParentNode = document): boolean {
  const button = Array.from(root.querySelectorAll('button')).find((b) => regex.test(b.textContent ?? ''))
  if (!button) return false
  fireEvent.click(button)
  return true
}

describe('P-12 assembles the person\'s slips, then settles once (spec §6.5 P-12; PD-398)', () => {
  it('refuses a stale latest allowance result and links to recompute in P-2', async () => {
    serveBase({ paymentRunStatus: 'completed', staleAllowanceRunId: APR_RUN_ID })
    mount()
    await settle()

    const notice = await waitFor(() => screen.getByTestId(TESTIDS.p12.allowanceStale))
    expect(notice.textContent).toContain('أعد احتساب الرواتب')
    expect(notice.querySelector('a')?.getAttribute('href')).toBe('/payroll/run')
    expect((screen.getByTestId(TESTIDS.p12.assemble) as HTMLButtonElement).disabled).toBe(true)
  })

  it('refuses assembly and settlement when the latest frozen run was changed after freeze', async () => {
    serveBase({ outdatedFrozenRunId: APR_RUN_ID })
    mount()
    await settle()

    const notice = await waitFor(() => screen.getByTestId(TESTIDS.p12.outdatedFrozen))
    expect(notice.textContent).toContain('أعد احتساب نسخة دفع جديدة وجمّدها')
    expect(notice.querySelector('a')?.getAttribute('href')).toBe('/payroll/run')
    expect((screen.getByTestId(TESTIDS.p12.assemble) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByTestId(TESTIDS.p12.settle)).toBeNull()
    expect(notice.textContent).not.toMatch(/P-\d+/)
  })

  it('shows the transmitted-difference remedy when the fresh successor is already covered by sent money', async () => {
    serveBase()
    serve('POST', /^\/api\/settlements$/, {
      status: 409,
      body: {
        code: 'ValidationFailed',
        message_ar: 'هناك فرق تحويل سابق بانتظار الإقرار. يبقى التحويل السابق كما أُرسل؛ أقرّ الفرق ثم سجّله كبند فروقات لاحق قبل متابعة تجميع التسوية.',
        message_en: 'a transmitted payroll difference still needs acknowledgement',
        details: { reason: 'payroll_transmitted_difference_acknowledgement_required', transmitted_difference_id: '01DIFFERENCE0000000000001' },
        trace_id: '01TRACE0000000000000186',
      },
    })
    mount()
    await settle()
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p12.runReadiness).textContent).toContain('أحدث نسخة دفع مجمّدة'))

    fireEvent.click(screen.getByTestId(TESTIDS.p12.assemble))
    await waitFor(() => expect(callsTo('POST', /^\/api\/settlements$/)).toHaveLength(1))
    const notice = await waitFor(() => screen.getByTestId(TESTIDS.p12.transmittedDifferenceRefusal))
    expect(notice.textContent).toContain('التحويل السابق كما أُرسل')
    expect(notice.textContent).toContain('فروقات')
    expect(notice.textContent).not.toMatch(/P-\d+/)
  })

  it('does not let a stale sibling-department run block this person\'s frozen settlement slips', async () => {
    serveBase({ siblingDepartmentStale: true })
    serve('POST', /^\/api\/settlements$/, { body: { settlement: ASSEMBLED } })
    mount()
    await settle()

    await waitFor(() => expect(screen.getByTestId(TESTIDS.p12.runReadiness).textContent).toContain('أحدث نسخة دفع مجمّدة'))
    expect(screen.queryByTestId(TESTIDS.p12.allowanceStale)).toBeNull()
    expect((screen.getByTestId(TESTIDS.p12.assemble) as HTMLButtonElement).disabled).toBe(false)
    if (!clickIf(/تجميع|تسوية|اعتماد تعليمة الصرف/)) throw new Error('P-12 offers no assemble control')
    await waitFor(() => expect(callsTo('POST', /^\/api\/settlements$/)).toHaveLength(1))
  })

  it('keeps assemble and settle gated until the latest payment version is frozen', async () => {
    serveBase({ paymentRunStatus: 'completed' })
    mount()
    await settle()

    await waitFor(() => expect(screen.getByTestId(TESTIDS.p12.runReadiness).textContent).toContain('لا توجد نسخة دفع مجمّدة'))
    expect((screen.getByTestId(TESTIDS.p12.assemble) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByTestId(TESTIDS.p12.settle)).toBeNull()
  })

  it('reads the person\'s assembled slips, then POSTs /settlements with the person and period', async () => {
    expect(P12.permission, 'P-12 registry permission drifted').toBe('payroll.settlement.read')
    serveBase()
    serve('POST', /^\/api\/settlements$/, { body: { settlement: ASSEMBLED } })
    mount()
    await settle()

    if (callsTo('GET', /^\/api\/persons\/[^/]+\/payslip(\?.*)?$/).length === 0) {
      throw new Error(
        'the screen never read GET /persons/{id}/payslip?period= — P-12 builds its CASES from `buildPayslip()` over src/data',
      )
    }
    // The served sibling slips render.
    await waitFor(() => expect(document.body.textContent ?? '', 'the April half net is absent').toContain(NET_APR))
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p12.runReadiness).textContent).toContain('أحدث نسخة دفع مجمّدة'))

    if (!clickIf(/تجميع|تسوية|اعتماد تعليمة الصرف/)) throw new Error('P-12 offers no assemble control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/settlements$/).length === 0) {
        throw new Error('the assembly never reached POST /settlements')
      }
    })
    const body = bodyOf(callsTo('POST', /^\/api\/settlements$/)[0])
    expect(body.person_id, 'the assembly names no person').toBe(PERSON_ID)
    expect(
      body.period ?? body.pay_cycle_id,
      'the assembly names neither a period nor a cycle',
    ).toBeTruthy()
  })

  it('shows the ASSEMBLED preview at 4 dp with NO net_payable yet (PD-398)', async () => {
    serveBase()
    serve('POST', /^\/api\/settlements$/, { body: { settlement: ASSEMBLED } })
    mount()
    await settle()
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p12.runReadiness).textContent).toContain('أحدث نسخة دفع مجمّدة'))
    if (!clickIf(/تجميع|تسوية|اعتماد تعليمة الصرف/)) throw new Error('P-12 offers no assemble control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/settlements$/).length === 0) throw new Error('no assembly to preview')
    })
    await waitFor(() => expect(screen.getAllByText(SUMMED_NET).length, 'the assembled net at 4 dp is not shown').toBeGreaterThan(0))
    // An assembled settlement has no net_payable; the page must not invent one.
    expect(
      screen.queryAllByText(NET_PAYABLE).length,
      'the assembled preview already shows a net_payable — PD-398 says an assembled settlement has none',
    ).toBe(0)
  })

  it('settles with POST /settlements/{id}/settle, showing the served 2-dp net_payable and ONE instruction', async () => {
    serveBase()
    serve('POST', /^\/api\/settlements$/, { body: { settlement: ASSEMBLED } })
    serve('POST', /^\/api\/settlements\/[^/]+\/settle$/, { body: { settlement: SETTLED, payment_instruction_id: INSTRUCTION_ID } })
    mount()
    await settle()
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p12.runReadiness).textContent).toContain('أحدث نسخة دفع مجمّدة'))
    if (!clickIf(/تجميع|تسوية|اعتماد تعليمة الصرف/)) throw new Error('P-12 offers no assemble control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/settlements$/).length === 0) throw new Error('no settlement to settle')
    })
    if (!clickIf(/تسوية|اعتماد تعليمة الصرف|settle/)) throw new Error('P-12 offers no settle control')
    await waitFor(() => {
      if (callsTo('POST', /\/settle$/).length === 0) {
        throw new Error('the settle never reached POST /settlements/{id}/settle')
      }
    })
    const [call] = callsTo('POST', /\/settle$/)
    expect(call.url).toBe(`/api/settlements/${SETTLEMENT_ID}/settle`)
    // The served 2-dp net_payable — and exactly one payment instruction.
    await waitFor(() => expect(screen.getAllByText(NET_PAYABLE).length, 'the served net_payable 25.01 is absent').toBeGreaterThan(0))
    expect(document.body.textContent ?? '', 'the payment instruction summary is absent').toContain(`${PERSON_NAME} · ${PERIOD}`)
    expect(document.body.textContent).not.toContain(INSTRUCTION_ID)
  })

  it('shows the TRUNC step exactly once', async () => {
    serveBase()
    serve('POST', /^\/api\/settlements$/, { body: { settlement: ASSEMBLED } })
    mount()
    await settle()
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p12.runReadiness).textContent).toContain('أحدث نسخة دفع مجمّدة'))
    if (!clickIf(/تجميع|تسوية|اعتماد تعليمة الصرف/)) throw new Error('P-12 offers no assemble control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/settlements$/).length === 0) throw new Error('no assembly to show the cut for')
    })
    const occurrences = (document.body.textContent ?? '').match(/TRUNC/g)?.length ?? 0
    expect(
      occurrences,
      `TRUNC is shown ${occurrences} times — INV-6 applies the cut ONCE and the screen must state it once`,
    ).toBe(1)
  })
})

// ── the free-date cycle selector (PD-421) ───────────────────────────────────

describe('P-12 assembles by a free-date cycle when one is chosen (PD-421)', () => {
  it('POSTs {pay_cycle_id, person_id} and shows the halves it aggregated', async () => {
    serveBase()
    serve('GET', /^\/api\/pay-cycles(\?.*)?$/, { body: { rows: [CYCLE], total_row_count: 1 } })
    serve('GET', /^\/api\/pay-cycles\/[^/]+\/halves$/, {
      body: { pay_cycle_id: CYCLE_ID, rows: CYCLE_HALVES, total_row_count: CYCLE_HALVES.length },
    })
    serve('POST', /^\/api\/settlements$/, { body: { settlement: ASSEMBLED } })
    mount()
    await settle()

    const select = await waitFor(() => {
      const found = [...document.querySelectorAll('select')].find((candidate) =>
        [...candidate.options].some((option) => option.value === CYCLE_ID),
      )
      if (!found) throw new Error('P-12 offers no cycle selector yet')
      return found as HTMLSelectElement
    }, { timeout: 1200 })
    fireEvent.change(select, { target: { value: CYCLE_ID } })
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p12.runReadiness).textContent).toContain('أحدث نسخة دفع مجمّدة'))

    if (!clickIf(/تجميع|تسوية/)) throw new Error('P-12 offers no assemble control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/settlements$/).length === 0) {
        throw new Error('the cycle assembly never reached POST /settlements')
      }
    })
    const body = bodyOf(callsTo('POST', /^\/api\/settlements$/)[0])
    expect(body.pay_cycle_id, 'the assembly does not name the chosen cycle').toBe(CYCLE_ID)
    expect(body.person_id, 'the assembly names no person').toBe(PERSON_ID)
    expect(body.period, 'a cycle assembly must not also name a period').toBeUndefined()

    // The halves it aggregated — the two period refs and their payslip count.
    await waitFor(
      () =>
        expect(
          document.body.textContent ?? '',
          'the aggregated halves block is absent',
        ).toContain('أنصاف الدورة المجمَّعة'),
      { timeout: 1200 },
    )
    expect(document.body.textContent ?? '', 'the April half ref is absent').toContain('2026-04')
    expect(document.body.textContent ?? '', 'the May half ref is absent').toContain('2026-05')
  })
})

describe('P-12 shows the server\'s PD-629 refusal when the booking month is locked', () => {
  it('a 409 BookingMonthLocked on settle renders its message_ar naming the month', async () => {
    const LOCKED_AR = 'شهر 2026-08 مغلق — لا يمكن تسوية الدفع يُسجَّل في هذا الشهر.'
    serveBase()
    serve('POST', /^\/api\/settlements$/, { body: { settlement: ASSEMBLED } })
    serve('POST', /^\/api\/settlements\/[^/]+\/settle$/, {
      status: 409,
      body: { code: 'BookingMonthLocked', message_ar: LOCKED_AR, message_en: 'locked', details: { year_month: PERIOD, periods: [] } },
    })
    mount()
    await settle()
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p12.runReadiness).textContent).toContain('أحدث نسخة دفع مجمّدة'))
    if (!clickIf(/تجميع|تسوية|اعتماد تعليمة الصرف/)) throw new Error('P-12 offers no assemble control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/settlements$/).length === 0) throw new Error('no settlement to settle')
    })
    if (!clickIf(/تسوية|اعتماد تعليمة الصرف|settle/)) throw new Error('P-12 offers no settle control')
    await waitFor(() => expect(callsTo('POST', /\/settle$/).length).toBeGreaterThan(0))
    await waitFor(() => expect(document.body.textContent ?? '', 'the PD-629 refusal is not shown').toContain(LOCKED_AR))
  })
})
