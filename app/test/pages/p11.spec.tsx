import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PayrollRunRow } from '@tajwal/contracts'
import P11Close from '../../src/pages/payroll/P11Close'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * P-11 «إقفال الفترة» against the real API (phase-5 spec §6.5 «P-11»; gate.md §3 item 9).
 *
 * The §6.5 line: *"propose/approve with the blocking list by kind and owner; snapshot;
 * reopen with reason; the timeline from the audit endpoint."* gate.md §3 item 9:
 * *"propose close on a department with an open `unauthorised_overtime` item → the
 * blocking list names it with its owner; resolve it in T-7; propose again; approve as a
 * different user; reopen with a reason → the settlement is superseded and a new run
 * sequence opens."*
 *
 * Payloads, from the contracts:
 *   - `POST /payroll/periods/{id}/propose-close` / `…/approve-close` take
 *     `{reason_code_id?, note?}` (`periods.ts:50-62`) and answer 409 `BlockingItems`
 *     (`blockingItemsSchema`, `periods.ts:78-87`) or 409 `SameActor` (`sameActorSchema`,
 *     `periods.ts:90-93`).
 *   - `POST /payroll/periods/{id}/reopen` takes `reopenPeriodSchema`
 *     `{reason_code_id, note?}` — reason code REQUIRED (`periods.ts:65-69`).
 *   - the frozen snapshot is the payment-version run; a `payroll_run` row is
 *     `payrollRunRowSchema` (`rows.ts:157-180`) with `version_kind = 'payment'` and
 *     `frozen = true`, read through `GET /payroll/runs?period=` (`run.ts:66-77`).
 *   - the timeline is `GET /api/audit?entity_type=&entity_id=` (`audit.controller.ts:14-31`).
 *
 * CONTRADICTION: the task brief (and this file's own summary above) writes the blocking
 * detail as `details.blocking[] {kind, owner_role, queue_item_id}`. The CONTRACT is
 * `blockingItemsSchema` = `{ items: [{kind, owner_role, queue_item_id}] }`
 * (`packages/contracts/src/payroll/periods.ts:78-87`) and the server throws exactly that
 * (`api/src/money/payroll/close/periods.service.ts:68` — `new BlockingItems({ items })`).
 * This file mocks `details.items[]`, the shape the server really sends; the prose's
 * `blocking[]` is the defect.
 *
 * Approved UI (PD-6): `P11Close.tsx` reads `CYCLE_MATRIX`/`PAYSLIPS`/`QUEUE_KINDS` from
 * `src/data`, and `propose()`/`approve()`/`confirmReopen()` only write local `overrides`
 * state. Nothing reaches the network — every case is red.
 *
 * msw is not installed (PD-164): `vi.stubGlobal('fetch', …)` + `serve(method, path, reply)`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P11 = screenDef('P-11')

const PERIOD_ID = '01ACCTPERIOD00000000000001'
const DEPARTMENT_ID = '01DEPARTMENT000000000001'
const SNAPSHOT_RUN_ID = '01RUN00000000000000PAY1'
const RUN_MONTH = '2026-09'
const OWNER_ROLE_CODE = 'department_engineer'
const OWNER_ROLE_NAME = 'مهندس القسم'
const AUDIT_ACTOR_NAME = 'مستخدم التدقيق'

/** 409 BlockingItems — the contract's own `items[]`, not the prose's `blocking[]`. */
const BLOCKING_ITEMS = {
  code: 'BlockingItems',
  message_ar: 'لا يمكن اقتراح الإقفال — بنود حاجبة مفتوحة',
  message_en: 'the period has open blocking items',
  details: {
    items: [
      { kind: 'unauthorised_overtime', owner_role: OWNER_ROLE_CODE, owner_role_name_ar: OWNER_ROLE_NAME, subject: 'عامل إضافي · 14/05/2026', queue_item_id: 'RQ-OT-1' },
      { kind: 'negative_rest_gap', owner_role: 'محاسب الرواتب', owner_role_name_ar: 'محاسب الرواتب', subject: 'عامل الرواتب · 2026-09', queue_item_id: 'RQ-GAP-1' },
    ],
  },
  trace_id: '01TRACE0000000000000000131',
}

/** 409 SameActor — approve by the proposer (§7.3 segregation). */
const SAME_ACTOR = {
  code: 'SameActor',
  message_ar: 'لا يمكن اعتماد الإقفال من نفس الفاعل الذي اقترحه — فصل الصلاحيات',
  message_en: 'approve requires a different actor',
  details: { period_id: PERIOD_ID, actor_id: 'USER-1' },
  trace_id: '01TRACE0000000000000000132',
}

const SNAPSHOT_RUN: PayrollRunRow = {
  id: SNAPSHOT_RUN_ID,
  legal_entity_id: 'TAJWAL',
  accounting_period_id: PERIOD_ID,
  pay_cycle_id: null,
  version_kind: 'payment',
  sequence: 3,
  status: 'frozen',
  halt_reasons: [],
  progress_done: 456,
  progress_total: 456,
  resumed_from_run_id: null,
  job_id: null,
  rule_snapshot_id: '01RULESET000000000000001',
  rule_set_version: 4,
  input_snapshot_id: '01INPUTSNAP00000000000001',
  frozen: true,
  allowance_stale_at: null,
  computed_at: '2026-09-01T06:00:00+03:00',
  computed_by: 'USER-1',
  started_at: '2026-09-01T05:00:00+03:00',
  finished_at: '2026-09-01T06:00:00+03:00',
  year_month: RUN_MONTH,
}

const AUDIT_ROWS = [
  { id: 'AUD-1', entity_type: 'accounting_period', entity_id: PERIOD_ID, action: 'update', actor_id: 'USER-1', actor_display_name: 'مستخدم الاقتراح', at: '2026-09-01T06:10:00+03:00', before: null, after: { status: 'proposed' }, reason_code_id: null },
  { id: 'AUD-2', entity_type: 'accounting_period', entity_id: PERIOD_ID, action: 'approve', actor_id: 'USER-2', actor_display_name: AUDIT_ACTOR_NAME, at: '2026-09-01T07:20:00+03:00', before: { status: 'proposed' }, after: { status: 'closed' }, reason_code_id: null },
]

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
          message_en: `p11.spec.tsx has no route for ${method} ${url}`,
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

function serveBase(periodStatus: 'open' | 'proposed' | 'closed' = 'open') {
  serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, {
    body: {
      rows: [{ accounting_period_id: PERIOD_ID, department_id: DEPARTMENT_ID, year_month: RUN_MONTH, status: periodStatus, blocking: [{ kind: 'unauthorised_overtime', owner_role: OWNER_ROLE_CODE, owner_role_name_ar: OWNER_ROLE_NAME, subject: 'عامل إضافي · 14/05/2026', count: 1 }], target_day: 5, days_late: 2, alert: true }],
      total_row_count: 1,
    },
  })
  serve('GET', /^\/api\/sites(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, {
    body: {
      rows: [{ id: 'RC-REOPEN', domain: 'payroll', code: 'RC-REOPEN', name_ar: 'سبب إعادة الفتح', name_en: null, requires_note: true, requires_approval: false, created_at: '2026-01-01T00:00:00Z', retired_at: null }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/payroll\/runs(\?.*)?$/, { body: { rows: [SNAPSHOT_RUN], total_row_count: 1 } })
  serve('GET', new RegExp(`^/api/payroll/periods/${PERIOD_ID}/close-blockers$`), {
    body: {
      items: [],
      workflow: {
        latest_payment_run_id: SNAPSHOT_RUN_ID,
        latest_payment_run_status: 'frozen',
        unsettled_slip_count: 0,
        unready_instruction_count: 0,
        state: 'ready',
        ready: true,
      },
    },
  })
  serve('GET', /^\/api\/audit(\?.*)?$/, { body: { rows: AUDIT_ROWS, total_row_count: AUDIT_ROWS.length, totals: {} } })
  serve('GET', /^\/api\/roles(\?.*)?$/, { body: { rows: [{ id: 'ROLE-ENG', code: OWNER_ROLE_CODE, name_ar: OWNER_ROLE_NAME }], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/users(\?.*)?$/, { body: { rows: [{ id: 'USER-1', display_name: 'مستخدم الاقتراح' }, { id: 'USER-2', display_name: AUDIT_ACTOR_NAME }], total_row_count: 2, totals: {} } })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P11.path]}>
        <P11Close screen={P11} />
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

describe('P-11 propose-close names the blocking items by kind and owner (spec §6.5 P-11; gate §3.9)', () => {
  it('surfaces the 409 BlockingItems details.items[] and links each kind to T-7', async () => {
    expect(P11.permission, 'P-11 registry permission drifted').toBe('payroll.period.read')
    serveBase()
    serve('POST', /^\/api\/payroll\/periods\/[^/]+\/propose-close$/, { status: 409, body: BLOCKING_ITEMS })
    mount()
    await settle()

    if (!clickIf(/اقتراح الإقفال/)) throw new Error('P-11 offers no «اقتراح الإقفال» control')
    await waitFor(() => {
      if (callsTo('POST', /\/propose-close$/).length === 0) {
        throw new Error(
          'the proposal never reached POST /payroll/periods/{id}/propose-close — `propose()` only writes local ' +
            '`overrides` state',
        )
      }
    })
    // BY KIND (the contract queue kind) and BY OWNER (the role).
    await waitFor(() => expect(document.body.textContent ?? '', 'the blocking kind is not named').toContain('عمل إضافي غير مفوَّض'))
    expect(document.body.textContent ?? '', 'the blocking owner role name is not shown').toContain(OWNER_ROLE_NAME)
    expect(document.body.textContent).not.toContain('unauthorised_overtime')
    // gate §3.9: each blocking item links to T-7 so it can be resolved there.
    const links = Array.from(document.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') ?? '')
    expect(
      links.some((href) => href.includes('/attendance/queues') || href.includes('/attendance/queues?')),
      `no blocking item links to T-7 (/attendance/queues); hrefs: ${links.join(', ')}`,
    ).toBe(true)
  })
})

describe('P-11 approve-close is a different actor; reopen needs a reason (spec §6.5 P-11)', () => {
  it('surfaces the 409 SameActor verbatim when the approver is the proposer', async () => {
    serveBase()
    serve('POST', /^\/api\/payroll\/periods\/[^/]+\/approve-close$/, { status: 409, body: SAME_ACTOR })
    mount()
    await settle()

    if (!clickIf(/اعتماد الإقفال|اعتماد/)) throw new Error('P-11 exposes no «اعتماد الإقفال» control')
    await waitFor(() => {
      if (callsTo('POST', /\/approve-close$/).length === 0) {
        throw new Error('the approval never reached POST /payroll/periods/{id}/approve-close')
      }
    })
    await waitFor(() =>
      expect(
        screen.getAllByText(SAME_ACTOR.message_ar).length,
        'the 409 SameActor message_ar was swallowed — §2.17 requires a different actor',
      ).toBeGreaterThan(0),
    )
  })

  it('refuses reopen without a reason code, then POSTs it when one is chosen', async () => {
    serveBase()
    serve('POST', /^\/api\/payroll\/periods\/[^/]+\/propose-close$/, { body: { period_id: PERIOD_ID, status: 'proposed' } })
    serve('POST', /^\/api\/payroll\/periods\/[^/]+\/reopen$/, { body: { period_id: PERIOD_ID, status: 'reopened' } })
    mount()
    await settle()

    if (!clickIf(/إعادة الفتح|إعادة فتح/)) throw new Error('P-11 exposes no «إعادة الفتح» control')
    // The reopen confirm is blocked without a reason_code_id (spec §2.17: top permission + reason).
    const confirm = Array.from(document.querySelectorAll('button')).find((b) => /تأكيد إعادة الفتح|تأكيد/.test(b.textContent ?? '')) as HTMLButtonElement | undefined
    if (!confirm) throw new Error('the reopen dialog offers no confirm control')
    if (!confirm.disabled) {
      fireEvent.click(confirm)
      await new Promise((r) => setTimeout(r, 20))
      expect(
        callsTo('POST', /\/reopen$/).length,
        'the reopen was submitted with no reason_code_id — §2.17 requires one',
      ).toBe(0)
    }
    const reason = document.querySelector('.fixed.inset-0.z-50 select') as HTMLSelectElement | null
    if (!reason) throw new Error('the reopen dialog exposes no reason-code control')
    fireEvent.change(reason, { target: { value: reason.options[0]?.value ?? '' } })
    fireEvent.click(confirm)
    await waitFor(() => {
      if (callsTo('POST', /\/reopen$/).length === 0) throw new Error('the reopen never reached POST …/reopen')
    })
    const body = bodyOf(callsTo('POST', /\/reopen$/)[0])
    expect(typeof body.reason_code_id, 'the reopen body carries no reason_code_id').toBe('string')
    expect(Object.keys(body).sort(), 'the reopen body is not `reopenPeriodSchema`').toEqual(['note', 'reason_code_id'])
  })

  it('shows the 409 CycleSettlementSpansPeriod message verbatim (PD-625)', async () => {
    const refusal = {
      code: 'CycleSettlementSpansPeriod',
      message_ar: 'لا يمكن إعادة فتح شهر 2026-04: فيه نصف أول من دورة تمتد إلى شهر لاحق، وتسوية الدورة مسجّلة في شهر نهايتها (2026-05).',
      message_en: 'period 2026-04 cannot be reopened (PD-625)',
      details: { period_id: PERIOD_ID, year_month: '2026-04', settlements: [] },
      trace_id: '01TRACE0000000000000000625',
    }
    serveBase()
    serve('POST', /^\/api\/payroll\/periods\/[^/]+\/reopen$/, { status: 409, body: refusal })
    mount()
    await settle()

    if (!clickIf(/إعادة الفتح|إعادة فتح/)) throw new Error('P-11 exposes no «إعادة الفتح» control')
    const confirm = Array.from(document.querySelectorAll('button')).find((b) => /تأكيد إعادة الفتح/.test(b.textContent ?? '')) as HTMLButtonElement | undefined
    if (!confirm) throw new Error('the reopen dialog offers no confirm control')
    const reason = document.querySelector('.fixed.inset-0.z-50 select') as HTMLSelectElement | null
    if (!reason) throw new Error('the reopen dialog exposes no reason-code control')
    fireEvent.change(reason, { target: { value: reason.options[0]?.value ?? '' } })
    fireEvent.click(confirm)
    await waitFor(() =>
      expect(
        screen.getAllByText(refusal.message_ar).length,
        'the PD-625 refusal was swallowed',
      ).toBeGreaterThan(0),
    )
  })
})

describe('P-11 the snapshot run and the audit timeline (spec §6.5 P-11)', () => {
  it('shows the frozen payment-version snapshot summary from GET /payroll/runs?period=', async () => {
    serveBase()
    serve('POST', /^\/api\/payroll\/periods\/[^/]+\/approve-close$/, { body: { period_id: PERIOD_ID, status: 'closed' } })
    mount()
    await settle()
    if (!clickIf(/اعتماد الإقفال|اعتماد/)) throw new Error('P-11 exposes no approve control')
    await waitFor(() => {
      if (callsTo('POST', /\/approve-close$/).length === 0) throw new Error('no close to snapshot')
    })
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the frozen snapshot summary is not shown').toContain(`${RUN_MONTH} · مجمَّد`),
    )
    expect(document.body.textContent).not.toContain(SNAPSHOT_RUN_ID)
  })

  it('blocks close on an outdated frozen snapshot and shows the new-sequence remedy', async () => {
    serveBase('proposed')
    serve('GET', new RegExp(`^/api/payroll/periods/${PERIOD_ID}/close-blockers$`), {
      body: {
        items: [],
        workflow: {
          latest_payment_run_id: SNAPSHOT_RUN_ID,
          latest_payment_run_status: 'frozen',
          unsettled_slip_count: 0,
          unready_instruction_count: 0,
          state: 'input_changed_after_freeze',
          input_change_at: '2026-10-18T10:00:00Z',
          input_change_kind: 'allowance',
          reason: 'payroll_run_input_changed_after_freeze',
          ready: false,
        },
      },
    })
    mount()
    await settle()

    await waitFor(() => expect(screen.getByTestId(TESTIDS.p11.paymentRunReadiness).textContent).toContain('أعد احتساب نسخة دفع جديدة'))
    const gate = screen.getByTestId(TESTIDS.p11.workflowGate)
    expect(gate.textContent).toContain('تغيّرت بيانات الرواتب بعد تجميد نسخة الدفع')
    expect(gate.textContent).toContain('اسحب اقتراح الإقفال أولاً')
    expect(gate.textContent).toContain('تشغيل الرواتب')
    expect(gate.textContent).not.toMatch(/P-\d+/)
    expect((screen.getByTestId(TESTIDS.p11.propose) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId(TESTIDS.p11.approve) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows an open transmitted difference and posts its reason and note from the P-11 form', async () => {
    const differenceId = '01DIFFERENCE00000000000001'
    serveBase()
    serve('GET', /^\/api\/auth\/me$/, {
      body: {
        user: { id: 'USER-ACK', login: 'payroll', display_name: 'مقرّ الفرق' },
        realm: 'staff', roles: ['payroll_accountant'], permissions: ['payroll.settlement.settle'], scopes: [], field_visibility: {},
      },
    })
    serve('GET', /^\/api\/payroll\/transmitted-differences(\?.*)?$/, {
      body: {
        rows: [{
          id: differenceId,
          legal_entity_id: 'TAJWAL',
          accounting_period_id: PERIOD_ID,
          pay_cycle_id: null,
          person_id: '01PERSON0000000000000042',
          person_name_ar: 'موظف الاختبار',
          period_ref: RUN_MONTH,
          old_settlement_id: '01SETTLEMENT00000000000001',
          transmitted_file_id: '01PAYFILE0000000000000001',
          old_net: '358.2100',
          new_payroll_run_id: SNAPSHOT_RUN_ID,
          new_payslip_ids: ['01PAYSLIP0000000000000001'],
          new_net: '368.2123',
          already_carried_amount: '0.0000',
          signed_delta: '10.0000',
          source_event_ids: ['01INPUTEVENT00000000000001'],
          status: 'open',
          carry_status: 'open',
          created_at: '2026-10-18T10:00:00Z',
          acknowledged_by: null,
          acknowledged_at: null,
          reason_code_id: null,
          note: null,
          superseded_by: null,
          superseded_at: null,
          settlement_component_id: null,
        }],
      },
    })
    serve('POST', new RegExp(`^/api/payroll/transmitted-differences/${differenceId}/acknowledge$`), { body: { id: differenceId } })
    serve('GET', new RegExp(`^/api/payroll/periods/${PERIOD_ID}/close-blockers$`), {
      body: {
        items: [],
        workflow: {
          latest_payment_run_id: SNAPSHOT_RUN_ID,
          latest_payment_run_status: 'frozen',
          unsettled_slip_count: 0,
          unready_instruction_count: 0,
          state: 'transmitted_difference_pending',
          open_transmitted_difference_count: 1,
          transmitted_difference_run_ids: [SNAPSHOT_RUN_ID],
          reason: 'payroll_transmitted_difference_acknowledgement_required',
          ready: false,
        },
      },
    })
    mount()
    await settle()

    const row = await waitFor(() => screen.getByTestId(TESTIDS.p11.transmittedDifferenceRow))
    expect(row.textContent).toContain('10.0000')
    fireEvent.click(screen.getByTestId(TESTIDS.p11.acknowledgeDifference(differenceId)))
    const dialog = screen.getByTestId(TESTIDS.p11.acknowledgeDifferenceDialog)
    expect(dialog.textContent).toContain('التحويل السابق يبقى كما أُرسل')
    fireEvent.change(screen.getByTestId(TESTIDS.p11.acknowledgeDifferenceReason), { target: { value: 'RC-REOPEN' } })
    fireEvent.change(screen.getByTestId(TESTIDS.p11.acknowledgeDifferenceNote), { target: { value: 'إقرار فرق التحويل للمعالجة اللاحقة' } })
    fireEvent.click(screen.getByTestId(TESTIDS.p11.acknowledgeDifferenceSubmit))
    await waitFor(() => expect(callsTo('POST', new RegExp(`/api/payroll/transmitted-differences/${differenceId}/acknowledge$`))).toHaveLength(1))
    expect(bodyOf(callsTo('POST', new RegExp(`/api/payroll/transmitted-differences/${differenceId}/acknowledge$`))[0])).toEqual({
      reason_code_id: 'RC-REOPEN',
      note: 'إقرار فرق التحويل للمعالجة اللاحقة',
    })
  })

  it('draws the timeline from GET /api/audit with the served actions and actors', async () => {
    serveBase()
    mount()
    await settle()

    const reads = callsTo('GET', /^\/api\/audit(\?.*)?$/)
    if (reads.length === 0) {
      throw new Error('the timeline reads no audit endpoint — `timelineItems` is assembled in the page from local state')
    }
    const url = new URL(reads[0].url, 'http://p11.test')
    expect(url.searchParams.get('entity_type'), 'the audit read names no entity_type').toBeTruthy()
    await waitFor(() => expect(document.body.textContent ?? '', 'the shared audit update label is absent').toContain('تعديل'))
    expect(document.body.textContent ?? '', 'the shared audit approve label is absent').toContain('اعتماد')
    expect(document.body.textContent ?? '', 'the serving actor name is absent').toContain(AUDIT_ACTOR_NAME)
    expect(document.body.textContent).not.toContain('update')
    expect(document.body.textContent).not.toContain('approve')
    expect(document.body.textContent).not.toContain('USER-2')
  })
})

// P5-FIX-17: the reopen reasons are read from the payroll domain (RC-P02), the only
// domain the seed registers for a reopen; `period` was never seeded.
describe('P-11 reads its reopen reasons from domain=payroll (FIX-17)', () => {
  it('calls GET /api/reason-codes?domain=payroll', async () => {
    serveBase()
    mount()
    await waitFor(() =>
      expect(
        calls.some((call) => call.method === 'GET' && /\/api\/reason-codes\?.*domain=payroll/.test(call.url)),
        'the reason list must be the payroll domain’s',
      ).toBe(true),
    )
  })
})

// P5-FIX-17: the picker reads a three-month window, never the server's current-month default.
describe('P-11 reads three months of periods (FIX-17)', () => {
  it('calls GET /api/payroll/periods with from= and to=', async () => {
    serveBase()
    mount()
    await waitFor(() =>
      expect(
        calls.some((call) => call.method === 'GET' && /\/api\/payroll\/periods\?.*from=\d{4}-\d{2}.*to=\d{4}-\d{2}/.test(call.url)),
        'the periods read carries a window',
      ).toBe(true),
    )
  })
})
