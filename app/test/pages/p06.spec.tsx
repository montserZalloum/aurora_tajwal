import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADVANCE_RECOVERY_STAGES,
  type AdvanceInstallmentRow,
  type AdvanceListRow,
  type AdvanceRecoveryRow,
  type AdvanceRow,
} from '@tajwal/contracts'
import P06Advances from '../../src/pages/payroll/P06Advances'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * P-6 «السلف» against the real API (phase-5 spec §6.5 «P-6»; gate.md §3 item 6).
 *
 * The §6.5 line this file is written to: *"window state, request → review → approve →
 * voucher → disburse mutations; installments; reconciliation card from
 * `/advances/reconciliation` (unmatched vouchers, «سلم لم توزع» gap); recovery drawer
 * with stages."* gate.md §3 item 6 walks the same path by hand: *"open a window,
 * request 50, review to 40, approve, voucher (the form refuses an empty voucher
 * number), disburse; the reconciliation card lists the seeded 6,470 gap by row; open
 * recovery on the seeded absent advance holder and step it to `contacted`."*
 *
 * Every payload below is the shape the server sends, built from the contracts:
 *   - `AdvanceRow` / `AdvanceResponse` — `advance.ts:75`, `rows.ts:398-418`
 *   - `AdvanceInstallmentsResponse` — `advance.ts:78-83`
 *   - `AdvanceReconciliationResponse` / `AdvanceReconciliationRow` — `advance.ts:86-104`
 *     (H3, §2.12: 25,750 withheld vs 19,280 vouchered ⇒ the 6,470 «سلم لم توزع» gap,
 *     listed BY ROW, never a bare constant; the gap is served as the 4-dp string
 *     `'6470.0000'` — `moneyString`, spec §4 «Money in responses is a string»)
 *   - `AdvanceRecoveryRow` / `AdvanceResponse` — `advance.ts:106-131`, `rows.ts:432-447`
 *   - the six stages are the contract enum `ADVANCE_RECOVERY_STAGES` (`enums.ts:188-196`)
 *   - the request/review/approve/voucher/disburse bodies are the strict schemas
 *     `createAdvanceSchema` / `reviewAdvanceSchema` / `approveAdvanceSchema` /
 *     `voucherAdvanceSchema` / `disburseAdvanceSchema` (`advance.ts:31-65`)
 *   - INV-17's voucher rule is `voucher_no` `min(1)` (`advance.ts:54`), checked by the
 *     form BEFORE any call (gate §3.6) and, if it ever reaches the wire, a 422 whose
 *     envelope `message_ar` the screen must show verbatim (PD-178: an unsourced
 *     201/422 is a defect; this 422 is zod's own).
 *
 * Approved UI (PD-6): `P06Advances.tsx` is wired in place, never rewritten. Today it
 * reads `ADVANCES` from `../../data/payroll`, holds its rows in a `useState`, and its
 * «اعتماد» button only edits that local array. Nothing reaches the network, so every
 * assertion below is red — that is the point.
 *
 * PIN-NEEDED: spec §4's advance row names no read for the advance LIST or the request
 * WINDOW (`api/src/money/payroll/payroll-advance.controller.ts` registers `POST
 * /advance-windows`, `POST /advances`, the four `{id}` writes, `GET
 * /advances/{id}/installments`, `GET /advances/reconciliation` and the recovery
 * writes — no `GET /advances`, no window read). This file serves the list at
 * `GET /api/advances?cycle=` in the `{rows, total_row_count}` envelope (PD-94) because
 * the screen cannot render a row it cannot read; the route is owed by a later task.
 *
 * msw is not installed and stays uninstalled (PD-164 / A.6): the stub is
 * `vi.stubGlobal('fetch', …)` with a `serve(method, path, reply)` table and a 501
 * `NoRouteInSpec` envelope for anything unserved, exactly `e08.spec.tsx`'s pattern.
 * Nothing here imports `app/src/api/advances.ts` — it does not exist yet and importing
 * it would break `pnpm typecheck`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P6 = screenDef('P-6')

const ADVANCE_ID = '01ADV00000000000000000001'
const PERSON_ID = '01PERSON0000000000000042'
const PERSON_NAME = 'أحمد الرياحي'
const RECON_PERSON_A = 'سليم المطابقة'
const RECON_PERSON_B = 'ليان المطابقة'
const RECON_PERSON_A_ID = '01PERSON0000000000000901'
const RECON_PERSON_B_ID = '01PERSON0000000000000902'
const WINDOW_ID = '01ADVWINDOW00000000000001'
const CYCLE_ID = '01CYCLE000000000000000001'

/** The strict bodies the five mutations take (advance.ts:31-65). */
const REQUESTED_AMOUNT = '50.0000'
const APPROVED_AMOUNT = '40.0000'
const VOUCHER_NO = 'VCH-20311'
const DISBURSE_CHANNEL = 'bank'

function advance(over: Partial<AdvanceRow> = {}): AdvanceRow {
  return {
    id: ADVANCE_ID,
    legal_entity_id: 'TAJWAL',
    person_id: PERSON_ID,
    requested_amount: REQUESTED_AMOUNT,
    approved_amount: null,
    voucher_no: null,
    pay_cycle_id: CYCLE_ID,
    channel: null,
    disbursed_at: null,
    status: 'requested',
    recovery_status: 'none',
    recovery_opened_at: null,
    requested_at: '2026-08-20T07:00:00+03:00',
    reviewed_by: null,
    approved_by: null,
    statement_ref: null,
    request_window_id: WINDOW_ID,
    created_at: '2026-08-20T07:00:00+03:00',
    issue_date: null,
    first_due_period: null,
    instalment_mode: null,
    instalment_count: null,
    instalment_amount: null,
    ...over,
  }
}

/** H3's own figures (§2.12 / gate §3.6): 25,750 withheld vs 19,280 vouchered. */
const VOUCHERED_TOTAL = '19280.0000'
const WITHHELD_TOTAL = '25750.0000'
const GAP = '6470.0000'

const INSTALLMENTS: AdvanceInstallmentRow[] = [
  { advance_id: ADVANCE_ID, legal_entity_id: 'TAJWAL', sequence: 1, due_period: '2026-09', amount: '13.3400', posted_payslip_line_id: null, migration_posted: false, recovery_events: [{ event_type: 'recovered', payroll_run_id: '01RUN00000000000000000001', run_sequence: 2, related_run_id: null, pay_cycle_id: CYCLE_ID, period_ref: '2026-09', target_period_ref: null, amount: '13.3400', payslip_line_id: '01LINE000000000000000001', actor_id: 'USER-1', occurred_at: '2026-09-30T12:00:00.000Z' }] },
  { advance_id: ADVANCE_ID, legal_entity_id: 'TAJWAL', sequence: 2, due_period: '2026-10', amount: '13.3300', posted_payslip_line_id: null, migration_posted: false },
  { advance_id: ADVANCE_ID, legal_entity_id: 'TAJWAL', sequence: 3, due_period: '2026-11', amount: '13.3300', posted_payslip_line_id: null, migration_posted: false },
]

function recovery(over: Partial<AdvanceRecoveryRow> = {}): AdvanceRecoveryRow {
  return {
    id: '01ADVREC00000000000000001',
    legal_entity_id: 'TAJWAL',
    advance_id: ADVANCE_ID,
    opened_at: '2026-08-25T09:00:00+03:00',
    opened_by: 'USER-1',
    last_known_contact: '07 9000 0000',
    stage: 'detected',
    next_action_due: null,
    actor_id: 'USER-1',
    outcome: null,
    written_off_by: null,
    write_off_reason_code_id: null,
    write_off_approved_by: null,
    ...over,
  }
}

const RECONCILIATION = {
  pay_cycle_id: CYCLE_ID,
  vouchered_total: VOUCHERED_TOTAL,
  withheld_total: WITHHELD_TOTAL,
  gap: GAP,
  unmatched_rows: [
    { person_id: '01PERSON0000000000000901', voucher_no: 'VCH-19903', vouchered: '150.0000', withheld: '0.0000', gap: '150.0000' },
    { person_id: '01PERSON0000000000000902', voucher_no: null, vouchered: '0.0000', withheld: '220.0000', gap: '-220.0000' },
  ],
  total_row_count: 2,
}

/** zod's own 422 as the Nest validation pipe emits it, envelope verbatim. */
const VOUCHER_422 = {
  code: 'ValidationFailed',
  message_ar: 'رقم السند مطلوب — لا يمكن صرف سلفة بلا سند',
  message_en: 'voucher_no must contain at least 1 character',
  details: { fields: [{ path: 'voucher_no', message: 'String must contain at least 1 character(s)' }] },
  trace_id: '01TRACE0000000000000000061',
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
          message_en: `p06.spec.tsx has no route for ${method} ${url}`,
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

/** The row list read the screen needs but spec §4 does not name (PIN-NEEDED, header). */
function serveList(rows: AdvanceRow[] = [advance()]) {
  serve('GET', /^\/api\/advances(\?.*)?$/, {
    body: {
      rows: rows.map((row) => ({ recovered_amount: '0.0000', outstanding_amount: '0.0000', ...row })),
      total_row_count: rows.length,
      totals: {},
    },
  })
  serve('GET', /^\/api\/persons(\?.*)?$/, {
    body: {
      rows: [
        {
          id: PERSON_ID,
          master_job_number: '1021',
          name_ar: PERSON_NAME,
          status: 'active',
          sites: ['JPMC'],
          attendance_types: ['شهري'],
          tags: [],
          merged: false,
        },
        {
          id: RECON_PERSON_A_ID,
          master_job_number: '2201',
          name_ar: RECON_PERSON_A,
          status: 'active',
          sites: ['JPMC'],
          attendance_types: ['شهري'],
          tags: [],
          merged: false,
        },
        {
          id: RECON_PERSON_B_ID,
          master_job_number: '2202',
          name_ar: RECON_PERSON_B,
          status: 'active',
          sites: ['JPMC'],
          attendance_types: ['شهري'],
          tags: [],
          merged: false,
        },
      ],
      total_row_count: 1,
      totals: {},
    },
  })
  // PD-571: advance reasons come from A-6's reference list, not from /reason-codes.
  serve('GET', /^\/api\/lookups\/advance-reasons(\?.*)?$/, {
    body: { rows: [{ id: 'RC-01', code: 'RC-01', name_ar: 'سبب اختبار', name_en: null, archived_at: null, usage_count: 0 }], total_row_count: 1, totals: { archived_count: 0, unreferenced_count: 1 } },
  })
}

/** The `GET /auth/me` the reschedule gate reads (E2E-R02-007 review). */
function serveMe(permissions: string[]) {
  serve('GET', /^\/api\/auth\/me(\?.*)?$/, {
    body: {
      user: { id: 'U-1', login: 'accountant', display_name: 'محاسب' },
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions,
      scopes: [{ kind: 'legal_entity', ref: 'TAJWAL' }],
      field_visibility: {},
    },
  })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P6.path]}>
        <P06Advances screen={P6} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * Give a WIRED screen's list query a moment to resolve, without making a red screen
 * fail HERE: each case below carries its own assertion, and a red run must fail on the
 * mutation or element that case is about, not on a shared setup line.
 */
async function settle(): Promise<void> {
  // Asserted by THROWING until the wire read happened AND its row rendered, so the
  // cases observe served data rather than the first paint.
  await waitFor(
    () => {
      if (
        !(
          callsTo('GET', /^\/api\/advances(\?.*)?$/).length > 0 &&
          (document.body.textContent ?? '').includes(PERSON_NAME)
        )
      ) {
        throw new Error('the served advance has not rendered yet')
      }
    },
    { timeout: 1500 },
  ).catch(() => undefined)
}

function clickIf(regex: RegExp): boolean {
  const button = screen.queryAllByRole('button').find((b) => regex.test(b.textContent ?? ''))
  if (!button) return false
  fireEvent.click(button)
  return true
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
  const option = await waitFor(() => screen.getAllByTestId(TESTIDS.p6.personOption)[0], {
    timeout: 2000,
  })
  fireEvent.click(option)
}

function modal(): HTMLElement {
  return (document.querySelector('.fixed.inset-0.z-50') as HTMLElement | null) ?? document.body
}

// ── the five mutations, each its own served scenario ────────────────────────

describe('the advance lifecycle is five POSTs with the contract bodies (spec §6.5 P-6)', () => {
  it('requests a new advance with POST /advances and the person + requested amount', async () => {
    expect(P6.permission, 'P-6 registry permission drifted').toBe('payroll.advance.read')
    serveList()
    serve('POST', /^\/api\/advances$/, { body: { advance: advance({ status: 'requested' }) } })
    mount()
    await settle()

    if (!clickIf(/طلب سلفة جديدة|سلفة جديدة/)) {
      throw new Error('P-6 offers no «طلب سلفة جديدة» control')
    }
    const input = within(modal()).getByTestId(TESTIDS.p6.newAmount)
    fireEvent.change(input, { target: { value: REQUESTED_AMOUNT } })
    if (!clickIf(/إرسال الطلب|حفظ|طلب/)) {
      throw new Error('the request form offers no submit control')
    }

    await waitFor(() => {
      if (callsTo('POST', /^\/api\/advances$/).length === 0) {
        throw new Error(
          'the request never left the browser — `submitNew()` still prepends a row to the local ' +
            '`rows` useState and shows a toast',
        )
      }
    })
    const body = bodyOf(callsTo('POST', /^\/api\/advances$/)[0])
    expect(body.person_id, 'the request names no person').toBe(PERSON_ID)
    expect(body.requested_amount, 'the requested amount is not the 4-dp money string').toBe(REQUESTED_AMOUNT)
    expect(
      Object.keys(body).every((key) => ['person_id', 'requested_amount', 'pay_cycle_id', 'request_window_id', 'statement_ref', 'issue_date', 'first_due_period', 'instalment_mode', 'instalment_count', 'instalment_amount'].includes(key)),
      `the request body carries a key 'createAdvanceSchema' does not declare: ${Object.keys(body).join(', ')}`,
    ).toBe(true)
  })

  it('searches the register with q= from the advance form (PD-423)', async () => {
    serveList()
    mount()
    await settle()

    if (!clickIf(/طلب سلفة جديدة|سلفة جديدة/)) {
      throw new Error('P-6 offers no «طلب سلفة جديدة» control')
    }
    await pickPerson(PERSON_NAME)

    await waitFor(
      () =>
        expect(
          callsTo('GET', /^\/api\/persons\?q=/).length,
          'the person picker never sent a q= search to GET /api/persons',
        ).toBeGreaterThan(0),
      { timeout: 2000 },
    )
  })

  it('reviews it with POST /advances/{id}/review and the ADJUSTED amount (50 → 40)', async () => {
    serveList()
    serve('POST', /^\/api\/advances\/[^/]+\/review$/, {
      body: { advance: advance({ status: 'under_review', approved_amount: APPROVED_AMOUNT, reviewed_by: 'USER-9' }) },
    })
    mount()
    await settle()

    if (!clickIf(/مراجعة/)) throw new Error('P-6 offers no «مراجعة» action on a requested advance')
    const input = within(modal()).getByRole('spinbutton')
    fireEvent.change(input, { target: { value: APPROVED_AMOUNT } })
    if (!clickIf(/مراجعة|حفظ|تأكيد/)) throw new Error('the review form offers no confirm control')

    await waitFor(() => {
      if (callsTo('POST', /\/review$/).length === 0) {
        throw new Error('the review never reached the wire — the amount change is still local `useState`')
      }
    })
    const body = bodyOf(callsTo('POST', /\/review$/)[0])
    expect(body.approved_amount, 'the review did not send the adjusted amount').toBe(APPROVED_AMOUNT)
    expect(Object.keys(body).sort(), 'the review body is not `reviewAdvanceSchema`').toEqual(['approved_amount', 'note'])
  })

  it('approves it with POST /advances/{id}/approve', async () => {
    serveList([advance({ status: 'under_review', approved_amount: APPROVED_AMOUNT })])
    serve('POST', /^\/api\/advances\/[^/]+\/approve$/, {
      body: { advance: advance({ status: 'approved', approved_amount: APPROVED_AMOUNT, approved_by: 'USER-7' }) },
    })
    mount()
    await settle()

    if (!clickIf(/اعتماد/)) throw new Error('P-6 offers no «اعتماد» action on a reviewed advance')
    await waitFor(() => {
      if (callsTo('POST', /\/approve$/).length === 0) {
        throw new Error('the approve never reached the wire — `approve()` still maps the local `rows` array')
      }
    })
    const [call] = callsTo('POST', /\/approve$/)
    expect(call.url).toBe(`/api/advances/${ADVANCE_ID}/approve`)
    expect(bodyOf(call)).toHaveProperty('note')
  })

  it('vouchers it, refusing an EMPTY voucher number before any call and surfacing the route 422 verbatim', async () => {
    serveList([advance({ status: 'approved', approved_amount: APPROVED_AMOUNT })])
    serve('POST', /^\/api\/advances\/[^/]+\/voucher$/, { status: 422, body: VOUCHER_422 })
    mount()
    await settle()

    if (!clickIf(/سند|قيد السند/)) throw new Error('P-6 offers no voucher action on an approved advance')
    const voucherInput = within(modal()).queryAllByRole('textbox')[0]
    if (!voucherInput) throw new Error('the voucher form offers no voucher-number field')

    // INV-17 + gate §3.6: an empty voucher number is refused BY THE FORM, before any call.
    fireEvent.change(voucherInput, { target: { value: '' } })
    if (!clickIf(/حفظ|اعتماد|تأكيد|إصدار/)) throw new Error('the voucher form offers no confirm control')
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(
      callsTo('POST', /\/voucher$/).length,
      'an empty voucher number reached the wire — INV-17 requires the person key to exist before the call',
    ).toBe(0)

    // And if a malformed number ever does come back 422, the envelope is shown verbatim.
    fireEvent.change(voucherInput, { target: { value: VOUCHER_NO } })
    if (!clickIf(/حفظ|اعتماد|تأكيد|إصدار/)) throw new Error('the voucher form offers no confirm control')
    await waitFor(() => {
      if (callsTo('POST', /\/voucher$/).length === 0) {
        throw new Error('a valid voucher number never reached POST /advances/{id}/voucher')
      }
    })
    await waitFor(() =>
      expect(
        screen.getAllByText(VOUCHER_422.message_ar).length,
        'the 422 came back and the envelope message_ar was swallowed',
      ).toBeGreaterThan(0),
    )
  })

  it('disburses it with POST /advances/{id}/disburse and the chosen channel', async () => {
    serveList([advance({ status: 'approved', approved_amount: APPROVED_AMOUNT, voucher_no: VOUCHER_NO })])
    serve('POST', /^\/api\/advances\/[^/]+\/disburse$/, {
      body: { advance: advance({ status: 'disbursed', approved_amount: APPROVED_AMOUNT, voucher_no: VOUCHER_NO, channel: DISBURSE_CHANNEL, disbursed_at: '2026-08-26T10:00:00+03:00' }) },
    })
    mount()
    await settle()

    if (!clickIf(/صرف|disburse/)) throw new Error('P-6 offers no disburse action on a vouchered advance')
    await waitFor(() => {
      if (callsTo('POST', /\/disburse$/).length === 0) {
        throw new Error('the disburse never reached the wire')
      }
    })
    const [call] = callsTo('POST', /\/disburse$/)
    expect(call.url).toBe(`/api/advances/${ADVANCE_ID}/disburse`)
    expect(bodyOf(call).channel, 'the disburse carries no channel').toBe(DISBURSE_CHANNEL)
  })
})

// ── the two reads ───────────────────────────────────────────────────────────

describe('the instalments and the reconciliation come from the served payloads (spec §6.5 P-6)', () => {
  it('shows each advance’s recovered and outstanding amounts from the list read model', async () => {
    const row = { ...advance({ status: 'disbursed', approved_amount: '100.0000' }), recovered_amount: '31.0000', outstanding_amount: '69.0000' }
    serveList([row as AdvanceListRow])
    serve('GET', /^\/api\/advances\/reconciliation(\?.*)?$/, { body: RECONCILIATION })
    mount()
    await settle()

    expect(screen.getByText('المسترد')).toBeTruthy()
    expect(screen.getByText('المتبقي')).toBeTruthy()
    expect(screen.getAllByText('31.0000').length).toBeGreaterThan(0)
    expect(screen.getAllByText('69.0000').length).toBeGreaterThan(0)
  })

  it('keeps reconciliation read-only on load and raises only after the authorized explicit action', async () => {
    serveList()
    serveMe(['payroll.advance.read', 'payroll.advance.recovery'])
    serve('GET', /^\/api\/advances\/reconciliation(\?.*)?$/, { body: RECONCILIATION })
    serve('POST', /^\/api\/advances\/reconciliation(\?.*)?$/, { body: RECONCILIATION })
    mount()
    await settle()

    expect(callsTo('POST', /^\/api\/advances\/reconciliation(\?.*)?$/)).toHaveLength(0)
    fireEvent.change(screen.getByTestId(`${TESTIDS.p6.reconciliationPeriod}-month`), { target: { value: '2026-05' } })
    await waitFor(() => {
      expect(callsTo('GET', /^\/api\/advances\/reconciliation\?cycle=2026-05$/).length).toBe(1)
    })
    const reconcileButton = screen.getByRole('button', { name: /مطابقة الآن/ })
    fireEvent.click(reconcileButton)
    await waitFor(() => {
      expect(callsTo('POST', /^\/api\/advances\/reconciliation(\?.*)?$/).length).toBe(1)
    })
    expect(callsTo('POST', /^\/api\/advances\/reconciliation\?cycle=2026-05$/)).toHaveLength(1)
    expect(JSON.parse(String(callsTo('POST', /^\/api\/advances\/reconciliation(\?.*)?$/)[0]?.init.body ?? '{}'))).toEqual({})
  })

  it('opens the instalments table from GET /advances/{id}/installments', async () => {
    serveList([advance({ status: 'disbursed', approved_amount: APPROVED_AMOUNT, voucher_no: VOUCHER_NO })])
    serve('GET', /^\/api\/advances\/[^/]+\/installments(?:\?.*)?$/, {
      body: { advance_id: ADVANCE_ID, rows: INSTALLMENTS, total_row_count: INSTALLMENTS.length },
    })
    mount()
    await settle()

    if (!clickIf(/الأقساط|أقساط/)) throw new Error('P-6 offers no instalments action')
    await waitFor(() => {
      if (callsTo('GET', /\/installments(?:\?|$)/).length === 0) {
        throw new Error('the instalments table never asked GET /advances/{id}/installments')
      }
    })
    // The served sequence numbers and due periods render (the local page shows `installments`/`paidInstallments` integers).
    for (const value of ['13.3400', '13.3300']) {
      await waitFor(() => expect(screen.getAllByText(value).length, `instalment ${value} is not rendered`).toBeGreaterThan(0))
      expect(
        screen.getAllByText(value).every((el) => el.closest('.num') !== null),
        `instalment ${value} renders outside the numeric UI`,
      ).toBe(true)
    }
    expect(screen.getByText('استرداد')).toBeTruthy()
    expect(screen.getByText(/نصف الدورة 2026-09/)).toBeTruthy()
    expect(screen.getByText(CYCLE_ID)).toBeTruthy()
    expect(screen.getByText(/الإصدار 2/)).toBeTruthy()
    expect(screen.getByText('01LINE000000000000000001')).toBeTruthy()
  })

  it('draws the reconciliation card with H3\'s rows and the served 6,470 gap (never a local constant)', async () => {
    serveList()
    serve('GET', /^\/api\/advances\/reconciliation(\?.*)?$/, { body: RECONCILIATION })
    mount()
    await settle()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/advances\/reconciliation(\?.*)?$/).length === 0) {
        throw new Error('the reconciliation card reads no server payload — it recomputes `withheld - vouchered` from the seeded rows')
      }
    })
    // The served 4-dp gap — `'6470.0000'` renders as `6,470.0000`, not the local `6,470.000`.
    await waitFor(() => expect(screen.getAllByText('6,470.0000').length, 'the served 6,470.0000 gap is absent').toBeGreaterThan(0))
    expect(screen.queryAllByText('6,470.000').length, 'the local 3-dp constant is still rendered').toBe(0)
    // The unmatched rows are listed by row, keyed on the served person ids / vouchers.
    for (const value of ['VCH-19903', RECON_PERSON_A, RECON_PERSON_B, '-220.0000']) {
      await waitFor(() => expect(document.body.textContent ?? '', `reconciliation row value ${value} is absent`).toContain(value))
    }
    expect(document.body.textContent).not.toContain(RECON_PERSON_A_ID)
    expect(document.body.textContent).not.toContain(RECON_PERSON_B_ID)
    // INV-9: the card states the served row count.
    expect(document.body.textContent ?? '', 'the card does not state its served total_row_count').toMatch(/2\b/)
  })
})

// ── the recovery drawer ─────────────────────────────────────────────────────

describe('the recovery drawer opens and steps through the contract stages (spec §6.5 P-6; gate §3.6)', () => {
  it('opens with POST /advances/{id}/recovery then moves to `contacted` with POST …/recovery/stage', async () => {
    serveList([advance({ status: 'disbursed', approved_amount: APPROVED_AMOUNT, voucher_no: VOUCHER_NO })])
    serve('POST', /^\/api\/advances\/[^/]+\/recovery$/, { body: { recovery: recovery({ stage: 'detected' }) } })
    serve('POST', /^\/api\/advances\/[^/]+\/recovery\/stage$/, {
      body: { recovery: recovery({ stage: 'contacted', next_action_due: '2026-09-10' }) },
    })
    mount()
    await settle()

    if (!clickIf(/استرجاع|تحصيل|recovery/)) throw new Error('P-6 offers no recovery control on a disbursed advance')
    await waitFor(() => {
      if (callsTo('POST', /\/recovery$/).length === 0) {
        throw new Error('opening the recovery never called POST /advances/{id}/recovery')
      }
    })

    // The contract's closed stage vocabulary, in `ADVANCE_RECOVERY_STAGES` order.
    expect(ADVANCE_RECOVERY_STAGES, 'the recovery stage enum moved').toHaveLength(6)
    const stageControl = within(modal()).queryAllByRole('combobox')[0]
    if (stageControl) {
      const optionValues = Array.from((stageControl as HTMLSelectElement).options).map((o) => o.value)
      expect(optionValues.slice(0, 6), 'the stage control does not offer all six stages in order').toEqual([
        ...ADVANCE_RECOVERY_STAGES,
      ])
      fireEvent.change(stageControl, { target: { value: 'contacted' } })
      if (!clickIf(/حفظ|تأكيد|نقل|تحديث/)) throw new Error('the recovery drawer offers no stage-confirm control')
      await waitFor(() => {
        if (callsTo('POST', /\/recovery\/stage$/).length === 0) {
          throw new Error('the stage change never called POST /advances/{id}/recovery/stage')
        }
      })
      const body = bodyOf(callsTo('POST', /\/recovery\/stage$/)[0])
      expect(body.stage, 'the stage body does not carry `contacted`').toBe('contacted')
      expect(Object.keys(body).sort(), 'the stage body is not `advanceRecoveryStageSchema`').toEqual([
        'next_action_due',
        'note',
        'stage',
      ])
    } else {
      throw new Error('the recovery drawer exposes no stage control at all — the six stages are not representable')
    }
    // The served reply's stage is what the drawer now shows.
    await waitFor(() => expect(document.body.textContent ?? '', 'the served `contacted` stage is not reflected').toMatch(/contacted|تم التواصل|التواصل/))
  })

  it('PD-571: the write-off reason select offers A-6\'s «أسباب السلف», never /reason-codes', async () => {
    serveList([advance({ status: 'disbursed', approved_amount: APPROVED_AMOUNT, voucher_no: VOUCHER_NO })])
    serve('POST', /^\/api\/advances\/[^/]+\/recovery$/, { body: { recovery: recovery({ stage: 'detected' }) } })
    mount()
    await settle()
    if (!clickIf(/استرجاع|تحصيل|recovery/)) throw new Error('P-6 offers no recovery control on a disbursed advance')
    const reasonSelect = await waitFor(() => {
      const found = within(modal()).queryAllByRole('combobox').find((el) =>
        Array.from((el as HTMLSelectElement).options).some((o) => o.textContent === '— اختر سبباً —'),
      ) as HTMLSelectElement | undefined
      if (!found || found.options.length < 2) throw new Error('the write-off reason select has not loaded')
      return found
    })
    expect(Array.from(reasonSelect.options).map((o) => o.value)).toEqual(['', 'RC-01'])
    expect(callsTo('GET', /^\/api\/reason-codes/), 'P-6 no longer reads /reason-codes').toHaveLength(0)
  })
})

// ── E2E-R02-007: the schedule plan at request time and the reschedule path ──

describe('P-6 captures the instalment schedule before submit (E2E-R02-007)', () => {
  it('shows the generated schedule from the amount / first month / count and sends the plan', async () => {
    serveList()
    serve('POST', /^\/api\/advances$/, { body: { advance: advance({ status: 'requested' }) } })
    mount()
    await settle()

    if (!clickIf(/طلب سلفة جديدة|سلفة جديدة/)) {
      throw new Error('P-6 offers no «طلب سلفة جديدة» control')
    }

    fireEvent.change(within(modal()).getByTestId(TESTIDS.p6.newAmount), {
      target: { value: '100.0000' },
    })
    fireEvent.change(within(modal()).getByTestId(TESTIDS.p6.instalmentCount), {
      target: { value: '3' },
    })

    // The preview is the exact 4-dp split the API will materialise: 33.3333 ×2 + 33.3334.
    await waitFor(() => {
      expect(
        screen.getAllByText('33.3333').length,
        'the proposed schedule (33.3333 ×2) is not on screen before submit',
      ).toBeGreaterThanOrEqual(2)
      expect(screen.getAllByText('33.3334').length, 'the last instalment must absorb the remainder').toBeGreaterThanOrEqual(1)
    })
    expect(screen.getAllByText('100.0000').length, 'the schedule total is not the requested amount').toBeGreaterThan(0)
    expect(screen.queryByTestId(TESTIDS.p6.schedulePreview), 'the schedule preview table has no test id').not.toBeNull()

    if (!clickIf(/إرسال الطلب|حفظ|طلب/)) throw new Error('the request form offers no submit control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/advances$/).length === 0) {
        throw new Error('the request with a schedule never reached POST /advances')
      }
    })
    const body = bodyOf(callsTo('POST', /^\/api\/advances$/)[0])
    expect(body.instalment_mode, 'the request carries no scheduling mode').toBe('count')
    expect(body.instalment_count, 'the request carries no instalment count').toBe(3)
    expect(body.instalment_amount, 'a count plan sends no fixed amount').toBeNull()
    expect(String(body.first_due_period), 'the request carries no first deduction month').toMatch(/^\d{4}-\d{2}$/)
  })

  it('honours a FIXED per-instalment amount: 100 at 30/month shows and sends 30,30,30,10', async () => {
    serveList()
    serve('POST', /^\/api\/advances$/, { body: { advance: advance({ status: 'requested' }) } })
    mount()
    await settle()

    if (!clickIf(/طلب سلفة جديدة|سلفة جديدة/)) throw new Error('P-6 offers no «طلب سلفة جديدة» control')
    fireEvent.change(within(modal()).getByTestId(TESTIDS.p6.newAmount), { target: { value: '100.0000' } })
    fireEvent.click(within(modal()).getByTestId(TESTIDS.p6.scheduleModeFixed))
    fireEvent.change(within(modal()).getByTestId(TESTIDS.p6.fixedInstalment), { target: { value: '30.0000' } })

    // The preview pays the fixed amount, NOT an equal 25 each: 30,30,30,10.
    await waitFor(() => {
      expect(screen.getAllByText('30.0000').length, 'the fixed 30 instalments are not shown').toBeGreaterThanOrEqual(3)
      expect(screen.getAllByText('10.0000').length, 'the last (remainder) instalment is not shown').toBeGreaterThanOrEqual(1)
    })
    expect(screen.queryAllByText('25.0000').length, 'the fixed amount was equal-split instead').toBe(0)

    if (!clickIf(/إرسال الطلب|حفظ|طلب/)) throw new Error('the request form offers no submit control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/advances$/).length === 0) throw new Error('the fixed-plan request never reached POST /advances')
    })
    const body = bodyOf(callsTo('POST', /^\/api\/advances$/)[0])
    expect(body.instalment_mode, 'a fixed plan sends mode=amount').toBe('amount')
    expect(body.instalment_amount, 'a fixed plan sends the fixed amount').toBe('30.0000')
    expect(body.instalment_count, 'a fixed plan sends no count').toBeNull()
  })

  it('reschedules an existing schedule with POST /advances/{id}/reschedule and a reason', async () => {
    serveList([advance({ status: 'disbursed', approved_amount: APPROVED_AMOUNT, voucher_no: VOUCHER_NO })])
    serveMe(['payroll.advance.approve'])
    serve('GET', /^\/api\/advances\/[^/]+\/installments(?:\?.*)?$/, {
      body: { advance_id: ADVANCE_ID, rows: INSTALLMENTS, total_row_count: INSTALLMENTS.length },
    })
    serve('POST', /^\/api\/advances\/[^/]+\/reschedule$/, {
      body: { advance: advance({ status: 'disbursed', approved_amount: APPROVED_AMOUNT, voucher_no: VOUCHER_NO }) },
    })
    mount()
    await settle()

    if (!clickIf(/الأقساط|أقساط/)) throw new Error('P-6 offers no instalments action')
    await waitFor(() => expect(callsTo('GET', /\/installments(?:\?|$)/).length).toBeGreaterThan(0))

    const rescheduleButton = await waitFor(() => screen.getByTestId(TESTIDS.p6.reschedule))
    fireEvent.click(rescheduleButton)

    const reason = await waitFor(() => screen.getByTestId(TESTIDS.p6.rescheduleReason) as HTMLSelectElement)
    fireEvent.change(reason, { target: { value: 'RC-01' } })
    fireEvent.click(screen.getByTestId(TESTIDS.p6.submitReschedule))

    await waitFor(() => {
      if (callsTo('POST', /\/reschedule$/).length === 0) {
        throw new Error('the reschedule never reached POST /advances/{id}/reschedule')
      }
    })
    const [call] = callsTo('POST', /\/reschedule$/)
    expect(call.url).toBe(`/api/advances/${ADVANCE_ID}/reschedule`)
    const body = bodyOf(call)
    expect(String(body.first_due_period), 'the reschedule names no new first month').toMatch(/^\d{4}-\d{2}$/)
    expect(body.reason_code_id, 'the reschedule carries no reason code').toBe('RC-01')
  })

  it('hides the reschedule action from a user without payroll.advance.approve (E2E-R02-007 review)', async () => {
    serveList([advance({ status: 'disbursed', approved_amount: APPROVED_AMOUNT, voucher_no: VOUCHER_NO })])
    serveMe([])
    serve('GET', /^\/api\/advances\/[^/]+\/installments(?:\?.*)?$/, {
      body: { advance_id: ADVANCE_ID, rows: INSTALLMENTS, total_row_count: INSTALLMENTS.length },
    })
    mount()
    await settle()

    if (!clickIf(/الأقساط|أقساط/)) throw new Error('P-6 offers no instalments action')
    await waitFor(() => expect(callsTo('GET', /\/installments(?:\?|$)/).length).toBeGreaterThan(0))
    expect(
      screen.queryByTestId(TESTIDS.p6.reschedule),
      'a user without payroll.advance.approve is shown a reschedule button that would 403',
    ).toBeNull()
  })
})
