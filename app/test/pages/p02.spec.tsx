import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAYROLL_VERSION_KINDS, PAYSLIP_HALT_REASONS } from '@tajwal/contracts'
import type {
  PayCycleHalf,
  PayCycleRow,
  PayrollRunHalt,
  PayrollRunInputChangeEvent,
  PayrollRunPayslipsResponse,
  PayrollRunResponse,
  PayrollRunRow,
  PayslipRow,
  StartPayrollRunResponse,
} from '@tajwal/contracts'
import P02PayrollRun from '../../src/pages/payroll/P02PayrollRun'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'
import { fmtDateTime } from '../../src/lib/format'

/**
 * P-2 «تشغيل الرواتب» — the wired screen (`P02PayrollRun.tsx`).
 *
 * `spec.md` («5. Frontend wiring», the P-2 row — the brief's «§6.5»):
 *
 *   > **P-2**: start a run (version kind select) → SSE progress bar → results table with
 *   > `total_row_count`; halted list by reason with the queue link; the `KIND_LEGEND`
 *   > maps to the halt reasons of §2.1.
 *
 * Route table (`spec.md` §4):
 *
 *   > `POST /payroll/runs` `{accounting_period_id | pay_cycle_id, version_kind}` →
 *   > `{run_id, job_id}` | 409 if the period is closed; progress on `/events`
 *   > `GET /payroll/runs/{id}` → run with status, halts by reason, counts, snapshot ids
 *   > `GET /payroll/runs/{id}/payslips?halted=` → slips with `total_row_count`
 *
 * `gate.md` §3 item 2: *"start an `audit` run …; progress streams; … the halted list shows
 * one seeded negative-net person and one `tax_brackets_missing` … with links to their
 * queue items."*
 *
 * PROGRESS IS POLLING, NOT SSE. `app/src/api/imports.ts:35-38` (PD-292): progress is
 * reported by polling and there is *"no `EventSource` anywhere in `app/src`"* —
 * `app/src/api/classification.ts` describes an eventual stream but ships no helper, and
 * the classify run's own progress is read back through `GET /classification/runs/{id}`.
 * This file therefore serves `GET /payroll/runs/{id}` and asserts the screen polls it.
 *
 * PINS.
 *   · `StartPayrollRunResponse {run_id, job_id}` — `run.ts:32-36`;
 *     `startPayrollRunSchema {accounting_period_id?, pay_cycle_id?, version_kind}` —
 *     `run.ts:15-29`; `PAYROLL_VERSION_KINDS = ['audit','post_audit','payment']` —
 *     `enums.ts:121`.
 *   · `PayrollRunResponse {run, halts, counts, rule_snapshot_id, rule_set_version,
 *     input_snapshot_id}` — `run.ts:56-64`; `PayrollRunHalt {person_id, reason,
 *     queue_item_id}` — `run.ts:39-44`.
 *   · `PAYSLIP_HALT_REASONS` — the closed halt vocabulary (`enums.ts:95-105`): `negative_net`,
 *     `continuity`, `no_rule`, `ambiguous_rule`, `tax_brackets_empty`,
 *     `roster_exceeds_nominal`, `ss_reservation_pending`, `denominator_inversion`,
 *     `ss_pot_missing`. The current contract also includes the run-specific and conflict
 *     reasons added since the original page spec; P-2 maps every member of this set.
 *   · `PayrollRunPayslipsResponse {rows, total_row_count, totals}` — `run.ts:90-99`
 *     (INV-9).
 *   · T-7's path is `/attendance/queues` (`screens.ts:107`); a halt's `queue_item_id`
 *     links there.
 *
 * The approved page (PD-6) today reads `PAYSLIPS` / `CYCLE_MATRIX` / `EMPLOYEES` and
 * fakes the run with a 900 ms `setTimeout`; its local `BlockKind` legend has four members,
 * not the contract's fifteen. No request leaves the browser.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P2 = screenDef('P-2')

// ── the fixture ─────────────────────────────────────────────────────────────

const RUN_ID = '01RUN00000000000000P02RUN1'
const JOB_ID = 'JOB-P02-0001'
const PERIOD_ID = '01PERIOD00000000P02202608'
const LEDGER = '2026-08-01T06:00:00+03:00'
const PERSON_ID = '01PERSON0000000000P02HALT1'

const START_RESPONSE: StartPayrollRunResponse = { run_id: RUN_ID, job_id: JOB_ID }

/**
 * PD-421: the free-date cycle beside the department × month cells. A run started from
 * it names `pay_cycle_id` (never a period), and the screen shows its two halves.
 */
const CYCLE_ID = '01CYCLE000000000P02CYCLE1'
const CYCLE: PayCycleRow = {
  id: CYCLE_ID,
  legal_entity_id: 'TAJWAL',
  kind: 'free_date',
  period_start: '2026-04-15',
  period_end: '2026-05-16',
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
  created_at: '2026-04-15T06:00:00+03:00',
}
const CYCLE_HALVES: PayCycleHalf[] = [
  { year_month: '2026-04', accounting_period_id: '01PERIOD00000000P02202604', payslip_ids: ['01SLIP-P02-APR-1'] },
  { year_month: '2026-05', accounting_period_id: '01PERIOD00000000P02202605', payslip_ids: ['01SLIP-P02-MAY-1'] },
]

function runRow(status: PayrollRunRow['status'], done: number): PayrollRunRow {
  return {
    id: RUN_ID,
    legal_entity_id: 'TAJWAL',
    accounting_period_id: PERIOD_ID,
    pay_cycle_id: null,
    version_kind: 'audit',
    sequence: 1,
    status,
    halt_reasons: [],
    progress_done: done,
    progress_total: 3,
    resumed_from_run_id: null,
    job_id: JOB_ID,
    rule_snapshot_id: '01RULESNAPSHOT0000P02VER01',
    rule_set_version: 7,
    input_snapshot_id: null,
    allowance_stale_at: null,
    frozen: false,
    computed_at: status === 'completed' ? LEDGER : null,
    computed_by: '01USER000000000000P02USER1',
    started_at: LEDGER,
    finished_at: status === 'completed' ? LEDGER : null,
  }
}

function queueId(reason: string): string {
  return `01QUEUE000000000P02${reason.replace(/_/g, '').toUpperCase().slice(0, 8)}`
}

/** One halt per `PAYSLIP_HALT_REASONS` member, each with its queue item except the last. */
const HALTS: PayrollRunHalt[] = PAYSLIP_HALT_REASONS.map((reason, index) => ({
  person_id: `${PERSON_ID}${index}`,
  reason,
  queue_item_id: index === PAYSLIP_HALT_REASONS.length - 1 ? null : queueId(reason),
  ...(reason === 'required_seconds_zero'
    ? {
        employment_contract_id: '01M41G184P8K6SEV1Z0Z0400G1',
        person_name_ar: 'موظف اختبار QA-E01',
        master_job_number: '88161',
      }
    : {}),
  ...(reason === 'negative_net' ? { summed_net: '-59.6200' } : {}),
  ...(reason === 'sick_leave_attendance_conflict'
    ? { conflict_dates: ['2026-05-12', '2026-05-13'], conflict_leave_type_names_ar: ['إجازة سنوية'] }
    : {}),
}))

function runResponse(status: 'running' | 'completed', done: number): PayrollRunResponse {
  return {
    run: runRow(status, done),
    halts: status === 'completed' ? HALTS : [],
    counts: {
      contracts: 3,
      slips: 3,
      lines: 42,
      halted: status === 'completed' ? HALTS.length : 0,
    },
    rule_snapshot_id: '01RULESNAPSHOT0000P02VER01',
    rule_set_version: 7,
    input_snapshot_id: '01INPUTSNAP000000P02INP01',
  }
}

function payslip(id: string, personIndex: number): PayslipRow {
  return {
    id,
    legal_entity_id: 'TAJWAL',
    payroll_run_id: RUN_ID,
    person_id: `${PERSON_ID}${personIndex}`,
    employment_contract_id: `01CONTRACT00000000P02CNT${personIndex}`,
    is_person_primary: personIndex === 0,
    gross: '600.0000',
    deductions: '23.0770',
    net: '576.9230',
    trace_id: null,
    status: 'computed',
    halt_reason: null,
    period_ref: '2026-08',
  }
}

/**
 * `total_row_count` is deliberately SEVEN while three rows are served: INV-9's whole
 * point is that the footer states the SERVER's count over the full set, never the number
 * of rows the client happened to draw. A test that served 3 rows and asserted 3 could not
 * tell a wired footer from the prototype's own row count.
 */
const PAYSLIPS: PayrollRunPayslipsResponse = {
  rows: [payslip('01PAYSLIP0000000P02SLP1', 0), payslip('01PAYSLIP0000000P02SLP2', 1), payslip('01PAYSLIP0000000P02SLP3', 2)],
  total_row_count: 7,
  totals: { gross: '1800.0000', deductions: '69.2310', net: '1730.7690' },
}

// ── the fetch stub (PD-164) ─────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | ((call: number) => Reply) }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
let runPolls = 0
let paymentRunFrozen = false
let paymentRunAllowanceStale = false
let paymentRunInputOutdated = false

function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  routes = []
  calls = []
  runPolls = 0
  paymentRunFrozen = false
  paymentRunAllowanceStale = false
  paymentRunInputOutdated = false
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })
    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      const reply =
        typeof route.reply === 'function' ? route.reply(runPolls) : route.reply
      return Promise.resolve(
        new Response(JSON.stringify(reply.body), {
          status: reply.status ?? 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `p02.spec.tsx has no route for ${method} ${url}`,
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

function serveP2(
  start: Reply = { status: 202, body: START_RESPONSE },
  notices?: PayrollRunResponse['notices'],
) {
  // PD-400: the picker reads the P-1 matrix; this row already has its period id.
  serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, {
    body: {
      rows: [
        {
          accounting_period_id: PERIOD_ID,
          department_id: '01DEPT0000000000000P02001',
          year_month: '2026-05',
          status: 'open',
          blocking: [],
          target_day: null,
          days_late: 0,
          alert: false,
        },
      ],
      total_row_count: 1,
    },
  })
  serve('GET', /^\/api\/sites(\?.*)?$/, { body: { rows: [], total_row_count: 0 } })
  // PD-421: the free-date cycle list, and the halves of the run's cycle.
  serve('GET', /^\/api\/pay-cycles(\?.*)?$/, { body: { rows: [CYCLE], total_row_count: 1 } })
  serve('GET', new RegExp(`^/api/pay-cycles/${CYCLE_ID}/halves$`), {
    body: { pay_cycle_id: CYCLE_ID, rows: CYCLE_HALVES, total_row_count: CYCLE_HALVES.length },
  })
  serve('POST', /^\/api\/payroll\/runs$/, start)
  serve('GET', new RegExp(`^/api/payroll/runs/${RUN_ID}$`), () => {
    runPolls += 1
    if (runPolls === 1) return { body: runResponse('running', 1) }
    const response = runResponse('completed', 3)
    return { body: notices ? { ...response, notices } : response }
  })
  serve('GET', new RegExp(`^/api/payroll/runs/${RUN_ID}/payslips(\\?.*)?$`), {
    body: PAYSLIPS,
  })
}

function serveP2PaymentFreeze() {
  serveP2()
  const paymentRow = (): PayrollRunRow => ({
    ...runRow('completed', 3),
    version_kind: 'payment',
    status: paymentRunFrozen ? 'frozen' : 'completed',
    frozen: paymentRunFrozen,
    allowance_stale_at: paymentRunAllowanceStale ? LEDGER : null,
    input_change_at: paymentRunInputOutdated ? LEDGER : null,
    input_change_kind: paymentRunInputOutdated ? 'allowance' : null,
    input_change_events: paymentRunInputOutdated ? [
      {
        id: '01INPUTEVENT00000000000001',
        source_kind: 'allowance',
        source_table: 'contract_allowance',
        source_id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
        operation: 'update',
        employment_contract_id: '01CONTRACT0000000000000001',
        period_ref: '2026-05',
        changed_from: '2026-05-01',
        changed_to: null,
        actor_id: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
        actor_name: 'سمر المحاسبة',
        recorded_at: LEDGER,
      } satisfies PayrollRunInputChangeEvent,
    ] : [],
    year_month: '2026-05',
  })
  const paymentResponse = (): PayrollRunResponse => {
    const base = runResponse('completed', 3)
    return {
      ...base,
      run: paymentRow(),
    }
  }
  serve('GET', /^\/api\/payroll\/runs(\?.*)?$/, () => ({
    body: { rows: [paymentRow()], total_row_count: 1 },
  }))
  serve('GET', new RegExp(`^/api/payroll/runs/${RUN_ID}$`), () => ({ body: paymentResponse() }))
  serve('GET', new RegExp(`^/api/payroll/runs/${RUN_ID}/payslips(\\?.*)?$`), { body: PAYSLIPS })
  serve('GET', /^\/api\/auth\/me$/, {
    body: {
      user: { id: 'USER-P02', login: 'payroll', display_name: 'محاسب الرواتب' },
      realm: 'staff', roles: ['payroll_accountant'], permissions: ['payroll.run.freeze', 'attendance.attendance_record.manage'], scopes: [], field_visibility: {},
    },
  })
  serve('POST', new RegExp(`^/api/payroll/runs/${RUN_ID}/freeze$`), () => {
    paymentRunFrozen = true
    return { status: 201, body: { run_id: RUN_ID, frozen: true, status: 'frozen' } }
  })
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, refetchInterval: 50 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P2.path]}>
        <P02PayrollRun screen={P2} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * Choose `version_kind = audit` in the version-kind select, then start the run.
 * Best-effort: on today's page there is no version-kind select and the start action only
 * sets local state, so each `it()` below fails on ITS OWN assertion.
 */
async function startRun(stage: 'audit' | 'payment' = 'audit') {
  try {
    const select = await waitFor(() => {
      const found = [...document.querySelectorAll('select')].find((candidate) =>
        [...candidate.options].some((option) =>
          (PAYROLL_VERSION_KINDS as readonly string[]).includes(option.value),
        ),
      )
      if (!found) throw new Error('no version-kind select yet')
      return found as HTMLSelectElement
    }, { timeout: 1200 })
    fireEvent.change(select, { target: { value: stage } })

    // PD-400: the start needs a picked department × month from the served matrix; wait
    // for the picker to offer the served row before pressing the action.
    await waitFor(() => {
      const picker = [...document.querySelectorAll('select')].find((candidate) =>
        [...candidate.options].some((option) => option.value.includes('|2026-05')),
      )
      if (!picker) throw new Error('no department × month picker yet')
    }, { timeout: 1200 })

    const action = await waitFor(() => {
      const found = screen
        .queryAllByRole('button')
        .find((button) => /احتساب الرواتب|تشغيل|بدء/.test(button.textContent ?? ''))
      if (!found || (found as HTMLButtonElement).disabled) throw new Error('the start action is not ready')
      return found
    }, { timeout: 1200 })
    fireEvent.click(action)
  } catch {
    // The case's own assertion is the red.
  }
}

/**
 * PD-421: pick the free-date cycle from the same picker (its option value is
 * `cycle:<id>`) and press the start action. Best-effort: the case's own assertion is the red.
 */
async function startCycleRun() {
  try {
    const picker = await waitFor(() => {
      const found = [...document.querySelectorAll('select')].find((candidate) =>
        [...candidate.options].some((option) => option.value === `cycle:${CYCLE_ID}`),
      )
      if (!found) throw new Error('the picker offers no free-date cycle yet')
      return found as HTMLSelectElement
    }, { timeout: 1200 })
    fireEvent.change(picker, { target: { value: `cycle:${CYCLE_ID}` } })

    const action = await waitFor(() => {
      const found = screen
        .queryAllByRole('button')
        .find((button) => /احتساب الرواتب|تشغيل|بدء/.test(button.textContent ?? ''))
      if (!found || (found as HTMLButtonElement).disabled) throw new Error('the start action is not ready')
      return found
    }, { timeout: 1200 })
    fireEvent.click(action)
  } catch {
    // The case's own assertion is the red.
  }
}

// ── starting the run (spec §5 P-2) ──────────────────────────────────────────

describe('P-2 starts a run and polls its progress', () => {
  it('renders payroll period options without nested span elements', async () => {
    serveP2()
    mount()
    const periodSelect = await screen.findByTestId(TESTIDS.p2.period)
    await waitFor(() => {
      expect(
        Array.from(periodSelect.querySelectorAll('option')).some((option) => option.value.startsWith('01DEPT0000000000000P02001|')),
        'the served department × month option is present',
      ).toBe(true)
    })
    const periodOption = Array.from(periodSelect.querySelectorAll('option')).find((option) =>
      option.value.startsWith('01DEPT0000000000000P02001|'),
    )
    expect(periodOption?.querySelector('span'), 'HTML options must contain text, not the Name component span').toBeNull()
  })

  it('POSTs {accounting_period_id, version_kind} and gets {run_id, job_id}', async () => {
    serveP2()
    mount()
    await startRun()

    await waitFor(() =>
      expect(
        callsTo('POST', /^\/api\/payroll\/runs$/).length,
        'the start action sent nothing to POST /api/payroll/runs — the run is still the local 900 ms setTimeout',
      ).toBeGreaterThan(0),
    )
    const body = JSON.parse(String(callsTo('POST', /^\/api\/payroll\/runs$/)[0].init.body ?? '{}')) as Record<string, unknown>
    // PD-400: the picked matrix row carries its period id, so the start names it (a row
    // with none would name {department_id, year_month} and the first run creates it).
    expect(body.accounting_period_id, 'the start body names the picked period').toBe(PERIOD_ID)
    expect(
      PAYROLL_VERSION_KINDS as readonly string[],
      'the start body carries a version_kind outside the closed enum',
    ).toContain(body.version_kind)
  })

  it('reads progress and results back through GET /payroll/runs/{id}', async () => {
    serveP2()
    mount()
    await startRun()

    // PD-292: no EventSource — the run is polled. The completion frame carries the
    // results and the halted list.
    await waitFor(
      () =>
        expect(
          callsTo('GET', new RegExp(`^/api/payroll/runs/${RUN_ID}$`)).length,
          'the run was never polled at GET /api/payroll/runs/{id}',
        ).toBeGreaterThan(0),
      { timeout: 5000 },
    )
    await waitFor(
      () =>
        expect(
          callsTo('GET', new RegExp(`^/api/payroll/runs/${RUN_ID}/payslips`)).length,
          'the completed run did not read its payslips with total_row_count',
        ).toBeGreaterThan(0),
      { timeout: 5000 },
    )
  })
})

describe('P-2 freezes the final payment run with a reason', () => {
  it('shows the final-version state and requires a reason in the confirmation dialog', async () => {
    serveP2PaymentFreeze()
    mount()
    await startRun('payment')

    const freeze = await screen.findByTestId(TESTIDS.p2.freeze, {}, { timeout: 5000 })
    expect(screen.getByTestId(TESTIDS.p2.freezeStatus).textContent).toContain('نسخة الدفع')
    fireEvent.click(freeze)

    const dialog = screen.getByTestId(TESTIDS.p2.freezeDialog)
    expect(dialog.textContent).toContain('لا يُقفل الشهر')
    const confirm = within(dialog).getByTestId(TESTIDS.p2.confirmFreeze) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(within(dialog).getByTestId(TESTIDS.p2.freezeReason), {
      target: { value: 'اعتماد النسخة النهائية قبل التسوية' },
    })
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)

    await waitFor(() => expect(callsTo('POST', new RegExp(`/api/payroll/runs/${RUN_ID}/freeze$`))).toHaveLength(1))
    const body = JSON.parse(String(callsTo('POST', new RegExp(`/api/payroll/runs/${RUN_ID}/freeze$`))[0]?.init.body ?? '{}')) as Record<string, unknown>
    expect(body).toEqual({ reason: 'اعتماد النسخة النهائية قبل التسوية' })
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p2.freezeStatus).textContent).toContain('نسخة الدفع مجمّدة'))
  })
})

describe('P-2 blocks stale allowance results and starts a fresh sequence', () => {
  it('shows the stale badge, hides freeze, and offers recompute for the selected period and kind', async () => {
    paymentRunAllowanceStale = true
    serveP2PaymentFreeze()
    mount()
    await startRun('payment')

    const stale = await screen.findByTestId(TESTIDS.p2.allowanceStale, {}, { timeout: 5000 })
    expect(stale.textContent).toContain('أعد احتساب الرواتب')
    expect(screen.getByTestId(TESTIDS.p2.allowanceStaleRow).textContent).toContain('تغيّرت البدلات')
    expect(screen.queryByTestId(TESTIDS.p2.freeze)).toBeNull()

    fireEvent.click(screen.getByTestId(TESTIDS.p2.recomputeAllowance))
    await waitFor(() => expect(callsTo('POST', /^\/api\/payroll\/runs$/)).toHaveLength(2))
    const recompute = callsTo('POST', /^\/api\/payroll\/runs$/)[1]
    expect(JSON.parse(String(recompute?.init.body ?? '{}'))).toEqual({ accounting_period_id: PERIOD_ID, version_kind: 'payment' })
  })

  it('marks a frozen payment snapshot outdated, shows its source event, and gives the new-sequence remedy', async () => {
    paymentRunFrozen = true
    paymentRunInputOutdated = true
    serveP2PaymentFreeze()
    mount()
    await startRun('payment')

    const notice = await screen.findByTestId(TESTIDS.p2.outdatedFrozen)
    expect(screen.getByTestId(TESTIDS.p2.outdatedFrozenRow).textContent).toContain('تغيّرت المدخلات بعد التجميد')
    expect(notice.textContent).toContain('نسخة دفع جديدة')
    expect(notice.textContent).toContain('لا تعدّل النسخة المجمّدة')
    const eventLine = screen.getByTestId(TESTIDS.p2.inputChangeEvent)
    expect(eventLine.textContent).toContain('بدل في العقد')
    expect(eventLine.textContent).toContain('تعديل')
    expect(eventLine.textContent).toContain('سمر المحاسبة')
    expect(eventLine.textContent).toContain('01/05/2026')
    expect(eventLine.textContent).toContain(fmtDateTime(LEDGER))
    expect(eventLine.textContent).not.toContain('01ARZ3NDEKTSV4RRFFQ69G5FAV')
    expect(eventLine.textContent).not.toContain('01ARZ3NDEKTSV4RRFFQ69G5FAW')
    expect(eventLine.textContent).not.toMatch(/contract_allowance|leave_correction|update|cancel|replace/i)
    expect(eventLine.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T/)
    expect(screen.getByTestId(TESTIDS.p2.recomputeAllowance)).toBeTruthy()
    expect(screen.queryByTestId(TESTIDS.p2.freeze)).toBeNull()
    expect(notice.textContent).not.toMatch(/P-\d+/)
  })
})

describe('P-2 records the BR-9e decision as an override proposal', () => {
  it('opens a reasoned decision dialog from the negative-net blocker with its money effect', async () => {
    serveP2()
    serve('GET', /^\/api\/reason-codes(\?.*)?$/, {
      body: {
        rows: [
          ...['RC-P08', 'RC-P09', 'RC-P10'].map((code) => ({
            id: code,
            domain: 'payroll',
            system_key: code === 'RC-P08' ? 'payroll.negative_net.carry_forward'
              : code === 'RC-P09' ? 'payroll.negative_net.employer_absorbs'
                : 'payroll.negative_net.documented_suspension',
            name_ar: code === 'RC-P08' ? 'ترحيل' : code === 'RC-P09' ? 'تتحمله الشركة' : 'تعليق موثّق',
            name_en: null,
            requires_note: true,
            requires_approval: true,
            created_at: LEDGER,
            retired_at: null,
          })),
        ],
        total_row_count: 3,
        totals: {},
      },
    })
    mount()
    await startRun()

    await waitFor(() => expect(screen.getByTestId(TESTIDS.p2.negativeNetDecision)).toBeTruthy(), { timeout: 5000 })
    fireEvent.click(screen.getByTestId(TESTIDS.p2.negativeNetDecision))

    expect(await screen.findByTestId(TESTIDS.p2.negativeNetDecisionDialog)).toBeTruthy()
    expect(screen.getByTestId(TESTIDS.p2.negativeNetNote)).toBeTruthy()
    expect(screen.getByTestId(TESTIDS.p2.negativeNetEffect)).toBeTruthy()
    const decision = screen.getByTestId(TESTIDS.p2.negativeNetChoice) as HTMLSelectElement
    const proposal = screen.getByTestId(TESTIDS.p2.negativeNetPropose) as HTMLButtonElement
    expect(decision.value).toBe('')
    expect(decision.options[0]?.textContent).toBe('اختر القرار…')
    expect(proposal.disabled).toBe(true)

    fireEvent.change(decision, { target: { value: 'carry_forward' } })
    await waitFor(() => expect((screen.getByTestId(TESTIDS.p2.negativeNetReason) as HTMLSelectElement).options.length).toBe(2))
    expect(screen.getByTestId(TESTIDS.p2.negativeNetReason).textContent).not.toContain('تتحمله الشركة')
    expect(screen.getByTestId(TESTIDS.p2.negativeNetReason).textContent).not.toContain('تعليق موثّق')
  })

  it('shows the stale-decision notice with approved and current amounts', async () => {
    serveP2(undefined, [{
      person_id: PERSON_ID,
      reason: 'negative_net_decision_stale',
      override_id: '01OVERRIDE000000000P02STALE1',
      approved_amount: '59.6200',
      current_net: '10.0000',
      person_name_ar: 'موظف الاختبار',
    }])
    mount()
    await startRun()

    const notice = await screen.findByTestId(TESTIDS.p2.negativeNetDecisionStale)
    expect(notice.textContent).toContain('القرار السابق لم يعد مطابقاً للصافي الحالي — يلزم قرار جديد')
    expect(notice.textContent).toContain('59.6200')
    expect(notice.textContent).toContain('10.0000')
  })
})

// ── the results table with total_row_count (INV-9) ──────────────────────────

describe('P-2 states the results table\'s total_row_count', () => {
  it('renders each slip’s gross, deductions and net independently of the footer totals', async () => {
    serveP2()
    mount()
    await startRun()
    await waitFor(() => {
      const row = document.querySelector('tr[data-row-key="01PAYSLIP0000000P02SLP1"]')
      expect(row).not.toBeNull()
      expect(row?.textContent).toContain('600.0000')
      expect(row?.textContent).toContain('23.0770')
      expect(row?.textContent).toContain('576.9230')
      expect(row?.textContent).not.toContain('undefined')
    }, { timeout: 5000 })
    expect(document.body.textContent).toContain('1,800.0000')
    expect(document.body.textContent).toContain('69.2310')
    expect(document.body.textContent).toContain('1,730.7690')
  })

  it('declares the server\'s row count, not the number of rows it drew', async () => {
    serveP2()
    mount()
    await startRun()

    await waitFor(
      () =>
        expect(
          document.body.textContent,
          `the results table does not state the server's total_row_count (${PAYSLIPS.total_row_count}) — INV-9`,
        ).toMatch(new RegExp(`الإجمالي عن\\s*${PAYSLIPS.total_row_count}`)),
      { timeout: 5000 },
    )
    // The number of rows DRAWN (three) must not be what the footer declares.
    expect(
      document.body.textContent,
      'the footer is counting the rows it drew (3) rather than the server\'s total_row_count (7)',
    ).not.toMatch(/الإجمالي عن\s*3\b/)
  })
})

// ── the halted list by reason with its queue link (spec §5 P-2; gate §3.2) ───

describe('P-2 lists the halts BY REASON with their queue items', () => {
  it('shows the paid-leave name, conflict dates and zero-pay outcome with correction guidance', async () => {
    serveP2()
    serve('GET', /^\/api\/auth\/me$/, {
      body: {
        user: { id: 'USER-P02', login: 'payroll', display_name: 'محاسب الرواتب' },
        realm: 'staff', roles: ['payroll_accountant'],
        permissions: ['payroll.run.read', 'attendance.attendance_record.manage'],
        scopes: [], field_visibility: {},
      },
    })
    mount()
    await startRun()

    const detail = await screen.findByTestId('p2-sick-leave-attendance-conflict-details')
    expect(detail.textContent).toContain('2026-05-12، 2026-05-13')
    expect(detail.textContent).toContain('المبلغ الموقوف لهذا الشخص صفر')
    expect(detail.textContent).toContain('إجازة سنوية')
    expect(detail.textContent).toContain('لا يُحتسب الأساسي ولا أجر الإجازة')
    expect(screen.getByTestId(TESTIDS.p2.sickLeaveAttendanceConflict).textContent).toContain('خفّض ساعات الأجر')
    expect(screen.getByTestId(TESTIDS.p2.sickLeaveAttendanceConflict).textContent).toContain('تصحيح إجازة معتمدة')
    expect(screen.getByTestId(TESTIDS.p2.sickLeaveAttendanceConflict).textContent).toContain('موافقة مستخدم ثانٍ')
    expect(screen.getByTestId(TESTIDS.p2.sickLeaveAttendanceConflict).textContent).not.toContain('المسؤول المخوّل')
    expect(screen.getByTestId(TESTIDS.p2.sickLeaveAttendanceConflict).textContent).toContain('شبكة الدوام الشهرية')
    expect(screen.getByTestId(TESTIDS.p2.sickLeaveAttendanceConflictT1).getAttribute('href')).toBe('/attendance/monthly-grid')
    expect(screen.getByTestId(TESTIDS.p2.sickLeaveAttendanceConflict).textContent).not.toMatch(/T-\d|P-\d/)
  })

  it('keeps paid-leave conflict dates and type visible when an earlier halt reason remains primary', async () => {
    serveP2()
    const earlierHalt = HALTS.find((halt) => halt.reason === 'ss_pot_missing')
    if (!earlierHalt) throw new Error('the fixture must include the earlier ss_pot_missing halt reason')
    serve('GET', new RegExp(`^/api/payroll/runs/${RUN_ID}$`), () => {
      const response = runResponse('completed', 3)
      return {
        body: {
          ...response,
          halts: [{
            ...earlierHalt,
            conflict_item_ids: [queueId('sick_leave_attendance_conflict')],
            conflict_dates: ['2026-05-12'],
            conflict_leave_type_names_ar: ['إجازة سنوية'],
          }],
          counts: { ...response.counts, halted: 1 },
        },
      }
    })
    mount()
    await startRun()

    const detail = await screen.findByTestId(TESTIDS.p2.sickLeaveAttendanceConflictDetails)
    expect(detail.textContent).toContain('2026-05-12')
    expect(detail.textContent).toContain('إجازة سنوية')
    expect(detail.textContent).toContain('لا يُحتسب الأساسي ولا أجر الإجازة')
    expect(screen.getByTestId(TESTIDS.p2.queueItem).getAttribute('href')).toContain('queues?item=')
  })

  it('renders every served halt reason\'s queue_item_id as a link to T-7', async () => {
    serveP2()
    mount()
    await startRun()

    await waitFor(
      () =>
        expect(
          document.body.textContent,
          'the completed run rendered no halted list',
        ).toMatch(/محجوب|حجب/),
      { timeout: 5000 },
    )

    // Every halt with a queue_item_id links to T-7 filtered by it (`screens.ts:107`).
    for (const halt of HALTS.filter((entry) => entry.queue_item_id !== null)) {
      const id = halt.queue_item_id as string
      await waitFor(
        () =>
          expect(
            [...document.querySelectorAll('a')].some((anchor) =>
              (anchor.getAttribute('href') ?? '').includes(id),
            ),
            `the halt for «${halt.reason}» does not link to its queue item ${id}`,
          ).toBe(true),
        { timeout: 5000 },
      )
    }

    // The reasons are a server enum: the raw values must not be shown to an operator.
    for (const reason of PAYSLIP_HALT_REASONS) {
      expect(
        screen.queryAllByText(new RegExp(`^${reason}$`)),
        `«${reason}» is rendered raw instead of its Arabic label`,
      ).toHaveLength(0)
    }
    expect(screen.getAllByText('مقام المطلوب صفر لعقد الشفتات').length).toBeGreaterThan(0)
    expect(screen.getAllByTestId('p2-sick-leave-attendance-conflict').length).toBeGreaterThan(0)
    expect(screen.getAllByText('حضور يتداخل مع إجازة معتمدة').length).toBeGreaterThan(0)
    expect(screen.getByText('موظف اختبار QA-E01')).toBeTruthy()
    expect(screen.getByText('01M41G184P8K6SEV1Z0Z0400G1')).toBeTruthy()
  })

  it('the KIND_LEGEND represents every PAYSLIP_HALT_REASONS member', async () => {
    serveP2()
    mount()
    await startRun()

    // The legend is the card whose columns explain why a kind halts rather than guessing;
    // its row count must equal the closed halt vocabulary (spec §5 P-2).
    const legend = await waitFor(
      () => {
        const found = [...document.querySelectorAll('table')].find((table) =>
          /لماذا يُحجب|لماذا لا يُحسب/.test(table.querySelector('thead')?.textContent ?? ''),
        )
        if (!found) {
          throw new Error('the halt-kind legend is not on screen')
        }
        return found
      },
      { timeout: 5000 },
    )
    const rows = [...legend.querySelectorAll('tbody tr')]
    expect(
      rows.length,
      `the KIND_LEGEND lists ${rows.length} kinds — the closed PAYSLIP_HALT_REASONS set has ${PAYSLIP_HALT_REASONS.length}`,
    ).toBe(PAYSLIP_HALT_REASONS.length)
  })
})

// ── the free-date cycle beside the month cells (PD-421) ──────────────────────

describe('P-2 starts a free-date cycle run and shows its halves (PD-421)', () => {
  it('offers the cycles in an optgroup beside the month cells and POSTs {pay_cycle_id, version_kind}', async () => {
    serveP2()
    mount()
    await startCycleRun()

    await waitFor(() =>
      expect(
        callsTo('POST', /^\/api\/payroll\/runs$/).length,
        'the cycle picker sent nothing to POST /api/payroll/runs',
      ).toBeGreaterThan(0),
    )
    expect(
      document.querySelector('optgroup[label="دورات التواريخ الحرة"]'),
      'the picker has no «دورات التواريخ الحرة» optgroup',
    ).not.toBeNull()
    const body = JSON.parse(String(callsTo('POST', /^\/api\/payroll\/runs$/)[0].init.body ?? '{}')) as Record<string, unknown>
    expect(body.pay_cycle_id, 'the start body does not name the picked cycle').toBe(CYCLE_ID)
    expect(body.accounting_period_id, 'a cycle run must not name a period').toBeUndefined()
    expect(PAYROLL_VERSION_KINDS as readonly string[], 'the version kind is outside the enum').toContain(
      body.version_kind,
    )
  })

  it('reads GET /pay-cycles/{id}/halves beside the cycle run progress', async () => {
    serveP2()
    mount()
    await startCycleRun()

    await waitFor(
      () =>
        expect(
          callsTo('GET', new RegExp(`^/api/pay-cycles/${CYCLE_ID}/halves$`)).length,
          'a cycle run did not read its two halves at GET /pay-cycles/{id}/halves',
        ).toBeGreaterThan(0),
      { timeout: 5000 },
    )
    await waitFor(
      () => expect(document.body.textContent ?? '', 'the April half is absent').toContain('2026-04'),
      { timeout: 5000 },
    )
  })
})

// ── PD-629: the booking-month lock is shown verbatim ─────────────────────────

describe('P-2 shows the server\'s PD-629 refusal when the cycle\'s booking month is locked', () => {
  it('a 409 BookingMonthLocked on start renders its message_ar naming the month', async () => {
    const LOCKED_AR = 'شهر 2026-05 مقترح للإغلاق — لا يمكن بدء تشغيل دفع يُسجَّل في هذا الشهر.'
    serveP2({
      status: 409,
      body: { code: 'BookingMonthLocked', message_ar: LOCKED_AR, message_en: 'locked', details: { year_month: '2026-05', periods: [] } },
    })
    mount()
    await startCycleRun()
    await waitFor(() => expect(document.body.textContent ?? '', 'the PD-629 refusal is not shown').toContain(LOCKED_AR))
  })
})
