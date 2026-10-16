import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InternalTransferRow, PayslipLineWire, PayslipRow } from '@tajwal/contracts'
import P13Transfers from '../../src/pages/payroll/P13Transfers'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * P-13 «التحويلات الداخلية» against the real API (phase-5 spec §6.5 «P-13»; gate.md §3 item 7).
 *
 * The §6.5 line: *"create/apply/void transfers with the two-slip preview; source shows
 * `transferred` with zero payable."* gate.md §3 item 7: *"create a «نقل» of 24 h from
 * department A's slip to B; preview shows both deltas; apply; A's slip shows the hours
 * as `transferred` with zero payable; T-7 shows no duplicate item; void it."*
 *
 * Payloads, from the contracts:
 *   - `POST /internal-transfers/preview` body `createInternalTransferSchema`
 *     (`transfer.ts:19-38`) → `internalTransferPreviewResponseSchema` with BOTH sides'
 *     deltas and lines (`transfer.ts:50-56`).
 *   - `POST /internal-transfers` then `POST /internal-transfers/{id}/apply` →
 *     `{transfer}` (`internalTransferRowSchema`, `rows.ts:632-653`); the kind is the
 *     contract's Arabic-coded `TRANSFER_KINDS` (`enums.ts:276-277`), and 24 h crosses as
 *     an INTEGER SECONDS quantity — `hours_seconds: 86400` (CONVENTIONS §3 / INV-5).
 *   - `POST /internal-transfers/{id}/void` body `voidInternalTransferSchema` `{reason}`
 *     (`transfer.ts:64`).
 *   - the applied source line carries `source_status: 'transferred'` and `payable: false`
 *     while staying visible; the target receives `transfer_in` (`payslipLineRowSchema`,
 *     `rows.ts:215-241`; spec §2.15).
 *   - PD-398: `apply` refuses a side whose ref names no payslip — a 409
 *     `target_slip_missing` / `source_slip_missing` envelope the screen must show verbatim.
 *
 * Approved UI (PD-6): `P13Transfers.tsx` renders the module-local `TRANSFERS` array and
 * `NewTransferModal.submit()` calls a local `onCreate`; nothing reaches the network —
 * every case is red.
 *
 * msw is not installed (PD-164): `vi.stubGlobal('fetch', …)` + `serve(method, path, reply)`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P13 = screenDef('P-13')

const PERSON_ID = '01PERSON00000000000080007'
const SOURCE_SLIP = '01PAYSLIP0000000000SRC01'
const TARGET_SLIP = '01PAYSLIP0000000000TGT01'
const TRANSFER_ID = '01XFER0000000000000000001'
const DEPT_A = '01DEPARTMENT000000000A'
const DEPT_B = '01DEPARTMENT000000000B'
const HOURS_SECONDS = 86400
const CLOSED_AT = '2026-08-26T10:00:00+03:00'

function transferRow(over: Partial<InternalTransferRow> = {}): InternalTransferRow {
  return {
    id: TRANSFER_ID,
    legal_entity_id: 'TAJWAL',
    person_id: PERSON_ID,
    from_ref: { payslip_id: SOURCE_SLIP, department_id: DEPT_A },
    to_ref: { payslip_id: TARGET_SLIP, department_id: DEPT_B },
    kind: 'نقل_department_hours',
    hours_seconds: HOURS_SECONDS,
    amount: null,
    source_attendance_record_ids: ['ATT-1', 'ATT-2'],
    source_payslip_id: SOURCE_SLIP,
    target_payslip_id: TARGET_SLIP,
    decided_by: 'USER-1',
    decided_at: CLOSED_AT,
    reason: 'تصحيح تصنيف قسم — ساعات مدير المشروع على القسم الآخر',
    status: 'draft',
    applied_at: null,
    voided_by: null,
    voided_at: null,
    void_reason: null,
    ...over,
  }
}

function payslip(id: string): PayslipRow {
  return {
    id,
    legal_entity_id: 'TAJWAL',
    payroll_run_id: '01RUN0000000000000000001',
    person_id: PERSON_ID,
    employment_contract_id: '01CONTRACT0000000000001',
    is_person_primary: true,
    gross: '480.0000',
    deductions: '0.0000',
    net: '480.0000',
    trace_id: null,
    status: 'computed',
    halt_reason: null,
    period_ref: '2026-08',
  }
}

let lineSeq = 0
function transferLine(over: Partial<PayslipLineWire> = {}): PayslipLineWire {
  lineSeq += 1
  return {
    id: `01LINE0000000000000000${lineSeq}`,
    legal_entity_id: 'TAJWAL',
    payslip_id: SOURCE_SLIP,
    line_type: 'transfer_out',
    hour_class: 'transfer',
    quantity_seconds: HOURS_SECONDS,
    quantity: null,
    unit_rate: '2.00000000000000000000',
    exact_amount: '-48.00000000000000000000',
    amount: '-48.0000',
    rule_id: null,
    rule_set_id: null,
    rule_set_version: null,
    trace_id: null,
    is_override: false,
    override_id: null,
    override_reason_code_id: null,
    override_actor_id: null,
    settlement_category_id: null,
    transfer_id: TRANSFER_ID,
    attendance_record_id: null,
    leave_type_id: null,
    unpaid_days: '0.00',
    description_ar: null,
    leave_request_id: null,
    payable: false,
    source_status: 'transferred',
    sequence: 1,
    quantity_twin: { seconds: HOURS_SECONDS, hours: '24' },
    ...over,
  }
}

const SOURCE_LINE = transferLine({ payslip_id: SOURCE_SLIP, line_type: 'transfer_out', amount: '-48.0000', payable: false, source_status: 'transferred' })
const TARGET_LINE = transferLine({ payslip_id: TARGET_SLIP, line_type: 'transfer_in', amount: '48.0000', payable: true, source_status: null })

const PREVIEW = {
  source_delta: '-48.0000',
  target_delta: '48.0000',
  source_lines: [{ payslip_id: SOURCE_SLIP, line_type: 'transfer_out' as const, amount: '-48.0000', hours_seconds: HOURS_SECONDS }],
  target_lines: [{ payslip_id: TARGET_SLIP, line_type: 'transfer_in' as const, amount: '48.0000', hours_seconds: HOURS_SECONDS }],
}

/** PD-398: apply refuses a side that names no payslip. Envelope verbatim. */
const TARGET_SLIP_MISSING = {
  code: 'target_slip_missing',
  message_ar: 'تعذّر التطبيق — لا يوجد قسيمة هدف لهذه الفترة؛ شغّل فترة الهدف أولاً',
  message_en: 'apply refused: the target ref names no payslip',
  details: { side: 'target', pay_cycle_id: '01CYCLE0000000000000000A' },
  trace_id: '01TRACE0000000000000000151',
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
          message_en: `p13.spec.tsx has no route for ${method} ${url}`,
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

function serveBase(reason = 'تصحيح تصنيف قسم — ساعات مدير المشروع على القسم الآخر') {
  // PIN-NEEDED: spec §4 names no transfer LIST read; this serves the idiomatic
  // `{rows,total_row_count}` envelope (PD-94) so the screen can render a row.
  serve('GET', /^\/api\/internal-transfers(\?.*)?$/, { body: { rows: [transferRow({ reason })], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/sites(\?.*)?$/, {
    body: { rows: [{ id: 'CEM', legal_entity_id: 'TAJWAL', client_id: 'C-1', code: 'CEM', name_ar: 'سمنترا' }], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, {
    body: { rows: [{ id: 'RC-XFER', domain: 'transfer', code: 'RC-XFER', name_ar: 'سبب نقل', name_en: null, requires_note: false, requires_approval: false, created_at: '2026-01-01T00:00:00Z', retired_at: null }], total_row_count: 1, totals: {} },
  })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P13.path]}>
        <P13Transfers screen={P13} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

function clickIf(regex: RegExp, root: ParentNode = document): boolean {
  const button = Array.from(root.querySelectorAll('button')).find((b) => regex.test(b.textContent ?? ''))
  if (!button) return false
  fireEvent.click(button)
  return true
}

function panel(): HTMLElement {
  return (document.querySelector('.fixed.inset-0.z-50') as HTMLElement | null) ?? document.body
}

describe('P-13 previews the two slips before moving anything (spec §6.5 P-13; gate §3.7)', () => {
  it('POSTs /internal-transfers/preview with 24 h as integer seconds and renders BOTH deltas', async () => {
    expect(P13.permission, 'P-13 registry permission drifted').toBe('payroll.transfer.write')
    serveBase()
    serve('POST', /^\/api\/internal-transfers\/preview$/, { body: PREVIEW })
    mount()
    await settle()

    if (!clickIf(/تحويل جديد/)) throw new Error('P-13 offers no «تحويل جديد» control')
    const hours = within(panel()).queryAllByRole('spinbutton')[0]
    if (hours) fireEvent.change(hours, { target: { value: '24' } })
    if (!clickIf(/معاينة|إنشاء الحركة|تحويل/)) throw new Error('the transfer form offers no preview control')

    await waitFor(() => {
      if (callsTo('POST', /^\/api\/internal-transfers\/preview$/).length === 0) {
        throw new Error(
          'no preview was ever requested — `NewTransferModal.submit()` calls a local `onCreate` and the balance ' +
            'check is `amount` arithmetic in the page',
        )
      }
    })
    const body = bodyOf(callsTo('POST', /^\/api\/internal-transfers\/preview$/)[0])
    expect(['نقل_department_hours', 'على_راتبه_cycle_to_monthly'], 'the kind is not the contract vocabulary').toContain(body.kind)
    // 24 h is an integer-seconds quantity on the wire (CONVENTIONS §3 / INV-5).
    expect(body.hours_seconds, 'the moved hours are not integer seconds').toBe(HOURS_SECONDS)
    // BOTH deltas, as served.
    await waitFor(() => expect(document.body.textContent ?? '', 'the source delta is absent').toMatch(/48\.0000|48\.00/))
    expect(document.body.textContent ?? '', 'the target delta is absent').toContain('48.0000')
  })
})

describe('P-13 applies, shows the transferred source and the typed target, then voids (spec §6.5 P-13)', () => {
  it('POSTs /internal-transfers then /apply, and shows Arabic transfer labels with zero payable at the source', async () => {
    const migrationReasonName = 'تحويل داخلي قائم عند تاريخ القطع'
    serveBase(migrationReasonName)
    serve('POST', /^\/api\/internal-transfers\/preview$/, { body: PREVIEW })
    serve('POST', /^\/api\/internal-transfers$/, { body: { transfer: transferRow({ status: 'draft', reason: migrationReasonName }) } })
    serve('POST', /^\/api\/internal-transfers\/[^/]+\/apply$/, { body: { transfer: transferRow({ status: 'applied', applied_at: CLOSED_AT, reason: migrationReasonName }) } })
    serve('GET', new RegExp(`^/api/payslips/${SOURCE_SLIP}$`), { body: { payslip: payslip(SOURCE_SLIP), lines: [SOURCE_LINE] } })
    serve('GET', new RegExp(`^/api/payslips/${TARGET_SLIP}$`), { body: { payslip: payslip(TARGET_SLIP), lines: [TARGET_LINE] } })
    mount()
    await settle()

    if (!clickIf(/تحويل جديد/)) throw new Error('P-13 offers no «تحويل جديد» control')
    const hours = within(panel()).queryAllByRole('spinbutton')[0]
    if (hours) fireEvent.change(hours, { target: { value: '24' } })
    if (!clickIf(/معاينة|إرسال|تحويل/)) throw new Error('the transfer form offers no create control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/internal-transfers$/).length === 0) {
        throw new Error('the transfer was never created with POST /internal-transfers')
      }
    })
    if (!clickIf(/تطبيق|apply/)) throw new Error('P-13 offers no apply control')
    await waitFor(() => {
      if (callsTo('POST', /\/apply$/).length === 0) throw new Error('apply never called POST /internal-transfers/{id}/apply')
    })
    // The source shows the hours as «منقول» with zero payable; the target is «نقل وارد».
    await waitFor(() => expect(document.body.textContent ?? '', 'the source status label is absent').toContain('منقول'))
    expect(document.body.textContent ?? '', 'the target line label is absent').toContain('نقل وارد')
    expect(document.body.textContent).not.toContain('transferred')
    expect(document.body.textContent).not.toContain('transfer_in')
    expect(document.body.textContent).toContain(migrationReasonName)
    expect(document.body.textContent).not.toContain('migration.inflight')
  })

  it('voids with POST /internal-transfers/{id}/void and a reason', async () => {
    serveBase()
    serve('POST', /^\/api\/internal-transfers\/[^/]+\/void$/, { body: { transfer: transferRow({ status: 'void', void_reason: 'أُلغي بعد المراجعة' }) } })
    mount()
    await settle()

    if (!clickIf(/إلغاء|void|إبطال/)) throw new Error('P-13 exposes no void control on a transfer')
    const reason = within(panel()).queryAllByRole('textbox')[0]
    if (reason) fireEvent.change(reason, { target: { value: 'أُلغي بعد المراجعة' } })
    if (!clickIf(/تأكيد|إلغاء|حفظ/)) throw new Error('the void form offers no confirm control')
    await waitFor(() => {
      if (callsTo('POST', /\/void$/).length === 0) {
        throw new Error('void never reached POST /internal-transfers/{id}/void')
      }
    })
    const body = bodyOf(callsTo('POST', /\/void$/)[0])
    expect(typeof body.reason, 'the void carries no reason').toBe('string')
    expect(Object.keys(body), 'the void body is not `voidInternalTransferSchema`').toEqual(['reason'])
  })

  it('keeps void confirmation disabled until the trimmed reason has three characters', async () => {
    serveBase()
    serve('POST', /^\/api\/internal-transfers\/[^/]+\/void$/, { body: { transfer: transferRow({ status: 'void' }) } })
    mount()
    await settle()

    if (!clickIf(/إلغاء|void|إبطال/)) throw new Error('P-13 exposes no void control on a transfer')
    const confirm = screen.getByRole('button', { name: 'تأكيد الإلغاء' })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    const reason = within(panel()).getByRole('textbox')
    fireEvent.change(reason, { target: { value: 'أ' } })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(reason, { target: { value: 'سبب' } })
    expect((confirm as HTMLButtonElement).disabled).toBe(false)
  })

  it('surfaces the 409 target_slip_missing envelope verbatim', async () => {
    serveBase()
    serve('POST', /^\/api\/internal-transfers\/[^/]+\/apply$/, { status: 409, body: TARGET_SLIP_MISSING })
    mount()
    await settle()

    if (!clickIf(/تطبيق|apply/)) throw new Error('P-13 exposes no apply control')
    await waitFor(() => {
      if (callsTo('POST', /\/apply$/).length === 0) throw new Error('apply never reached the wire')
    })
    await waitFor(() =>
      expect(
        screen.getAllByText(TARGET_SLIP_MISSING.message_ar).length,
        'the 409 target_slip_missing message_ar was swallowed — PD-398 says apply refuses a slip-less side',
      ).toBeGreaterThan(0),
    )
  })
})
