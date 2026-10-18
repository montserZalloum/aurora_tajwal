import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ErrorEnvelope,
  LeaveBalanceRow,
  LeaveBalancesResponse,
  LeaveRequestApproveResponse,
  LeaveRequestRow,
  LeaveTypeRow,
  LeaveTypesResponse,
  PersonListRow,
} from '@tajwal/contracts'
import P05Leave from '../../src/pages/payroll/P05Leave'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * P-5 «طلبات الإجازات والأرصدة» — the wired screen (`P05Leave.tsx`).
 *
 * `spec.md` («5. Frontend wiring», the P-5 row — the brief's «§6.5»):
 *
 *   > **P-5**: requests and balances from `/leave-*`; cap-at-balance indicator; tier
 *   > applied per day; document upload through the phase-0 object store.
 *
 * Route table (`spec.md` §4):
 *
 *   > `GET /leave-balances?person=&as_of=` · `POST /leave-requests` ·
 *   > `POST /leave-requests/{id}/approve` · `…/reject` · `…/cancel` | `{document_key?}` |
 *   > cap-at-balance flag; tier applied returned
 *
 * `gate.md` §3 item 4 (second half): *"P-5 approve a 20-day sick request without
 * hospitalisation evidence — days 15–20 show 0 % with the reason."*
 *
 * PINS.
 *   · `LeaveBalancesResponse {rows, total_row_count}` and `LeaveBalanceRow` —
 *     `packages/contracts/src/payroll/leave.ts:90`, `rows.ts:343-359`.
 *   · `LeaveRequestRow` (`status`, `document_key`, `capped_at_balance`, `tier_applied`) —
 *     `rows.ts:362-382`.
 *   · `LeaveRequestApproveResponse {request, tier_applied, capped_at_balance}` —
 *     `leave.ts:167-172`; `tier_applied` is «the tier applied PER DAY
 *     (`{sequence, pct, condition_evidence_key}`)» — `leave.ts:164-165`.
 *   · `decideLeaveRequestSchema {note, document_key, condition_kind}` — `leave.ts:156-161`;
 *     approving an evidence-requiring condition without a document is a 422 (PD-372).
 *   · The status vocabulary on screen (`بانتظار الموافقة` / `معتمدة` / `مرفوضة`) and the
 *     cap indicator (`مسقوف عند الرصيد`) are the approved page's own (PD-6).
 *   · PIN-NEEDED (see report): there is NO `GET /leave-requests` list route in §4 or in
 *     the landed `LeaveRequestController` (only `POST` + `{id}/approve|reject|cancel`),
 *     and no list response schema. This file serves `GET /api/leave-requests?person=&as_of=`
 *     with `{rows: leaveRequestRowSchema[], total_row_count}` (CONVENTIONS §4) and fails
 *     until that read exists.
 *
 * The approved page (PD-6) today reads `LEAVE_TYPES` / `EMPLOYEES` and builds its own
 * `BALANCE_EMPLOYEES` / `buildRequests()`; the approve buttons only flip local state. No
 * request leaves the browser; every assertion below fails on that state.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P5 = screenDef('P-5')

// ── the fixture ─────────────────────────────────────────────────────────────

const PERSON_ID = '01PERSON0000000000P05LEAV1'
const JOB_NO = '80512'
const PERSON_NAME = 'سامر اختبار الإجازات'
const SICK_TYPE_ID = '01LEAVETYPE0000000P05SICK1'
const REQUEST_ID = '01LEAVEREQ00000000P05R001'
const CONTRACT_ID = '01CONTRACT00000000P05CNT01'
const AS_OF = '2026-08-01'
const LEDGER = '2026-08-01T06:00:00+03:00'
const AVAILABLE_DAYS = '21.50'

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

const SICK_TYPE: LeaveTypeRow = {
  id: SICK_TYPE_ID,
  legal_entity_id: 'TAJWAL',
  kind: 'sick',
  name_ar: 'إجازة مرضية اختبارية',
  annual_entitlement_days: '14.00',
  accrual_rule: 'monthly_pro_rata',
  carries_over: false,
  expires_with_contract_year: true,
  balance_cap_days: '28.00',
  requires_document: true,
  direct_grant: false,
  counts_toward_rest_week: false,
  archived_at: null,
  created_at: LEDGER,
}

const TYPES: LeaveTypesResponse = { rows: [SICK_TYPE], total_row_count: 1, totals: {} }

const BALANCE: LeaveBalanceRow = {
  id: '01LEAVEBALANCE0000P05BAL1',
  legal_entity_id: 'TAJWAL',
  person_id: PERSON_ID,
  leave_type_id: SICK_TYPE_ID,
  as_of: AS_OF,
  opening_days: '0.00',
  accrued: '28.00',
  taken: '6.50',
  unpaid_days: '0.00',
  adjusted: '0.00',
  available: AVAILABLE_DAYS,
  contract_year_anchor: '2026-06-01',
  source: 'accrual',
  reason_code_id: null,
  created_at: LEDGER,
}

const BALANCES: LeaveBalancesResponse = { rows: [BALANCE], total_row_count: 1, totals: {} }

/** The 20-day sick request, `requested`; approval keeps the full absence duration. */
const REQUEST: LeaveRequestRow = {
  id: REQUEST_ID,
  legal_entity_id: 'TAJWAL',
  person_id: PERSON_ID,
  employment_contract_id: CONTRACT_ID,
  leave_type_id: SICK_TYPE_ID,
  from_date: '2026-08-01',
  to_date: '2026-08-20',
  days: '20.00',
  entitlement_days_taken: '0.00',
  unpaid_days: '0.00',
  status: 'requested',
  document_key: null,
  approved_by: null,
  capped_at_balance: false,
  tier_applied: [],
  requested_at: LEDGER,
  decided_at: null,
  counts_toward_rest_week: null,
}

/**
 * The approval of the 20-day request WITHOUT hospitalisation evidence: days 1–14 at the
 * unconditional 100 %, days 15–20 at 0 % with the reason (gate §3.4). `tier_applied` is
 * `z.array(z.unknown())` (`leave.ts:169`, deliberately open), so each element carries the
 * day, the percentage and the reason the screen must render.
 */
const DAY_15_REASON = 'لا يوجد دخول مستشفى موثّق — اليوم 15 فما فوق لا تشمله شريحة مدفوعة'

const APPROVE_RESPONSE: LeaveRequestApproveResponse = {
  request: {
    ...REQUEST,
    status: 'approved',
    decided_at: LEDGER,
    capped_at_balance: false,
    unpaid_days: '6.00',
    entitlement_days_taken: '14.00',
  } as LeaveRequestRow,
  tier_applied: [
    { day: 1, sequence: 1, pct: '100.00', condition_kind: 'none', condition_evidence_key: null },
    { day: 14, sequence: 1, pct: '100.00', condition_kind: 'none', condition_evidence_key: null },
    { day: 15, sequence: null, pct: '0.00', condition_kind: 'none', condition_evidence_key: null, unpaid_sick_day: true, reason_ar: DAY_15_REASON },
    { day: 20, sequence: null, pct: '0.00', condition_kind: 'none', condition_evidence_key: null, unpaid_sick_day: true, reason_ar: DAY_15_REASON },
  ],
  capped_at_balance: false,
}

/** PD-372: an evidence-requiring condition with no document. The envelope, verbatim. */
const EVIDENCE_REQUIRED_422: ErrorEnvelope = {
  code: 'ValidationFailed',
  message_ar: 'الاعتماد بشرط «دخول مستشفى» يتطلب مستنداً مسانداً — لا يمكن اعتماد الشرط بلا وثيقة',
  message_en: 'approving condition hospitalised requires a document_key',
  details: {
    reason: 'evidence_required',
    fields: [
      {
        path: 'document_key',
        code: 'required',
        message_ar: 'وثيقة الشرط مطلوبة',
        message_en: 'document_key is required',
      },
    ],
  },
  trace_id: '01TRACE000000000P05EVID01',
}

const SICK_ATTENDANCE_CONFLICT_409: ErrorEnvelope = {
  code: 'SickLeaveAttendanceConflict',
  message_ar: 'لا يمكن اعتماد طلب إجازة «إجازة سنوية»: يوجد حضور مسجّل في الأيام 2026-05-12، 2026-05-13. إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من شاشة «شبكة الدوام الشهرية» مع تسجيل السبب، ثم أعد المحاولة. أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).',
  message_en: 'Sick leave approval conflicts with worked attendance days.',
  details: { conflicting_dates: ['2026-05-12', '2026-05-13'] },
  trace_id: '01TRACE000000000P05SICK01',
}

// ── the fetch stub (PD-164) ─────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | ((url: string) => Reply) }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })
    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      const reply = typeof route.reply === 'function' ? route.reply(url) : route.reply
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
          message_en: `p05.spec.tsx has no route for ${method} ${url}`,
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

function serveP5(
  approve: Reply = { body: APPROVE_RESPONSE },
  options: { request?: LeaveRequestRow; correctionRows?: unknown[]; permissions?: string[]; preview?: unknown } = {},
) {
  const request = options.request ?? REQUEST
  serve('GET', /^\/api\/persons(\?.*)?$/, {
    body: { rows: [PERSON_ROW], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/auth\/me$/, { body: {
    user: { id: 'P05-HR-2', login: 'hr-2', display_name: 'موظف الموارد البشرية' },
    realm: 'staff', roles: ['hr'], permissions: options.permissions ?? ['payroll.leave.correct', 'payroll.leave.correct_approve'],
    scopes: [{ kind: 'legal_entity', ref: 'TAJWAL' }], field_visibility: {},
  } })
  serve('GET', /^\/api\/leave-types(\?.*)?$/, { body: TYPES })
  serve('GET', /^\/api\/leave-balances(\?.*)?$/, { body: BALANCES })
  serve('GET', /^\/api\/leave-requests(\?.*)?$/, {
    body: { rows: [request], total_row_count: 1 },
  })
  serve('GET', /^\/api\/leave-corrections(\?.*)?$/, { body: {
    rows: options.correctionRows ?? [], total_row_count: options.correctionRows?.length ?? 0,
    totals: { proposed_count: 0, approved_count: 0 },
  } })
  serve('GET', /^\/api\/lookups\/leave-correction-reasons(\?.*)?$/, { body: {
    rows: [{ id: '01LEAVECORRECTIONREASON00001', name_ar: 'عمل الموظف خلال الإجازة' }],
    total_row_count: 1, totals: {},
  } })
  serve('GET', /^\/api\/leave-requests\/[^/]+\/correction-preview(?:\?.*)?$/, { body: {
    attended_dates: ['2026-08-03'], non_working_dates: [],
    later_tier_impacts: [],
    ...(options.preview as Record<string, unknown> | undefined),
  } })
  serve('POST', new RegExp(`^/api/leave-requests/${REQUEST_ID}/approve$`), approve)
  serve('POST', new RegExp(`^/api/leave-requests/${REQUEST_ID}/corrections$`), { body: { correction: { id: 'CORRECTION-1' } } })
  serve('POST', /^\/api\/leave-corrections\/[^/]+\/(approve|reject|withdraw)$/, { body: { correction: {} } })
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P5.path]}>
        <P05Leave screen={P5} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * Best-effort prelude: on today's page no request leaves the browser, so each `it()`
 * below must fail on ITS OWN assertion (the balance, the request, the approval).
 */
async function awaitBalances() {
  try {
    await waitFor(() => expect(callsTo('GET', /^\/api\/leave-balances/).length).toBeGreaterThan(0), {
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
  const option = await waitFor(() => screen.getAllByTestId('person-picker-option')[0], {
    timeout: 2000,
  })
  fireEvent.click(option)
}

/**
 * Approve the served pending request; set the condition/document if a dialog offers them.
 * Best-effort: each `it()` must fail on ITS OWN assertion (the POST body, the 422), not
 * on this helper.
 */
async function approveServedRequest(conditionKind: string | null) {
  try {
    const cell = await waitFor(() => {
      const found = screen.queryByText(PERSON_NAME)
      if (!found) throw new Error('the served request is not in the list yet')
      return found
    }, { timeout: 1200 })
    const row = cell.closest('tr')
    if (!row) return
    const approve =
      within(row as HTMLElement)
        .queryAllByRole('button')
        .find((button) => /اعتماد|موافقة/.test(button.textContent ?? '')) ??
      within(row as HTMLElement).queryAllByRole('button')[0]
    if (!approve) return
    fireEvent.click(approve)

    // The wired approve captures the condition the evidence supports (PD-372). If a
    // dialog is the affordance, set it there; if the decision is immediate, the POST has
    // already gone out.
    const dialog = document.querySelector<HTMLElement>('.fixed.inset-0.z-50')
    if (dialog) {
      const select = dialog.querySelector('select') as HTMLSelectElement | null
      if (select) fireEvent.change(select, { target: { value: conditionKind ?? '' } })
      const confirm = within(dialog)
        .queryAllByRole('button')
        .find((button) => /اعتماد|تأكيد|حفظ/.test(button.textContent ?? ''))
      if (confirm) fireEvent.click(confirm)
    }
  } catch {
    // The case's own assertion is the red.
  }
}

// ── balances and requests from the wire (spec §5 P-5) ───────────────────────

describe('P-5 reads balances and requests from the wire', () => {
  it('calls GET /api/leave-balances?person=&as_of= and shows the served available days', async () => {
    serveP5()
    mount()
    await awaitBalances()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/leave-balances/).length,
        'P-5 sent nothing to GET /api/leave-balances — the balances are still `BALANCE_EMPLOYEES`',
      ).toBeGreaterThan(0),
    )
    const url = new URL(callsTo('GET', /^\/api\/leave-balances/)[0].url, 'http://p5.test')
    expect(url.pathname).toBe('/api/leave-balances')
    expect(url.searchParams.get('person'), 'the balances read names no person').toBeTruthy()
    expect(url.searchParams.get('as_of'), 'the balances read carries no as_of').toBeTruthy()

    await waitFor(() =>
      expect(
        screen.getAllByText(AVAILABLE_DAYS).length,
        'the served available balance «21.50» is not on screen — the balances are still the local computation',
      ).toBeGreaterThan(0),
    )
  })

  it('reads the requests through the requests route and shows the served request', async () => {
    serveP5()
    mount()
    await awaitBalances()

    await waitFor(
      () =>
        expect(
          callsTo('GET', /^\/api\/leave-requests/).length,
          'P-5 sent nothing to the requests route — the list is still `buildRequests()`',
        ).toBeGreaterThan(0),
      { timeout: 3000 },
    )
    await waitFor(() =>
      expect(
        screen.getAllByText(PERSON_NAME).length,
        'the served request\'s person is not on screen',
      ).toBeGreaterThan(0),
    )
    // The served `status: 'requested'` renders in the approved page's vocabulary.
    expect(screen.getAllByText('بانتظار الموافقة').length).toBeGreaterThan(0)
  })

  it('does not label a full-duration sick request as capped at the balance', async () => {
    serveP5()
    mount()
    await awaitBalances()

    // Sick leave keeps its full approved duration; its 0% excess is shown as unpaid days,
    // not dressed as a shortened request.
    const row = await waitFor(
      () => {
        const found = screen
          .queryAllByText(PERSON_NAME)
          .map((node) => node.closest('tr'))
          .find((candidate): candidate is HTMLTableRowElement => candidate !== null)
        if (!found) {
          throw new Error(
            'the served request row is not on screen — the list is still `buildRequests()`',
          )
        }
        return found
      },
      { timeout: 3000 },
    )
    expect(row.textContent).not.toContain('مسقوف عند الرصيد')
  })

  it('shows the approved unpaid sick-day count in Arabic on the request row', async () => {
    serveP5()
    const approvedRequest = {
      ...REQUEST,
      status: 'approved',
      unpaid_days: '6.00',
      entitlement_days_taken: '14.00',
      capped_at_balance: false,
    } as unknown as LeaveRequestRow
    serve('GET', /^\/api\/leave-requests(?:\?.*)?$/, {
      body: { rows: [approvedRequest], total_row_count: 1 },
    })
    mount()
    await awaitBalances()

    const row = await waitFor(() => {
      const found = screen.queryAllByText(PERSON_NAME)
        .map((node) => node.closest('tr'))
        .find((candidate): candidate is HTMLTableRowElement => candidate !== null)
      if (!found) throw new Error('the approved sick request row is not on screen')
      return found
    }, { timeout: 3000 })
    expect(row.textContent).toContain('6.00 يوم غير مدفوع')
    expect(row.textContent).toContain('0٪')
    expect(row.querySelector('[data-testid="p5-unpaid-days"]')).not.toBeNull()
  })

  it('searches the register with q= from the person picker (PD-423)', async () => {
    serveP5()
    mount()
    await awaitBalances()

    await pickPerson(PERSON_NAME)

    await waitFor(
      () =>
        expect(
          callsTo('GET', /^\/api\/persons\?q=/).length,
          'the person picker never sent a q= search to GET /api/persons',
        ).toBeGreaterThan(0),
      { timeout: 2000 },
    )
    const url = new URL(callsTo('GET', /^\/api\/persons\?q=/)[0].url, 'http://p5.test')
    expect(url.searchParams.get('q')).toBe(PERSON_NAME)
  })
})

describe('P-5 controlled leave correction', () => {
  it('shows recorded attendance and proposes retained sub-ranges with a reason and note', async () => {
    serveP5({ body: APPROVE_RESPONSE }, { request: { ...REQUEST, status: 'approved' } })
    mount()
    const open = await screen.findByTestId(TESTIDS.p5.correctionOpen(REQUEST_ID))
    fireEvent.click(open)

    expect(screen.queryByText('PD-698')).toBeNull()
    await waitFor(() => expect(screen.getByTestId(TESTIDS.p5.correctionAttendance).textContent).toContain('03/08/2026'))
    fireEvent.change(screen.getByTestId(TESTIDS.p5.correctionKind), { target: { value: 'replace' } })
    await waitFor(() => expect(screen.getAllByTestId(/^p5-correction-range-from-/).length).toBe(2))
    fireEvent.change(screen.getByTestId(TESTIDS.p5.correctionNote), { target: { value: 'عمل الموظف في يوم الحضور المثبت' } })
    fireEvent.click(screen.getByTestId(TESTIDS.p5.correctionSubmit))

    await waitFor(() => expect(callsTo('POST', new RegExp(`^/api/leave-requests/${REQUEST_ID}/corrections$`))).toHaveLength(1))
    const body = JSON.parse(String(callsTo('POST', new RegExp(`^/api/leave-requests/${REQUEST_ID}/corrections$`))[0].init.body)) as {
      kind: string; ranges: Array<{ from_date: string; to_date: string }>; reason_code_id: string; note: string
    }
    expect(body).toMatchObject({
      kind: 'replace', reason_code_id: '01LEAVECORRECTIONREASON00001', note: 'عمل الموظف في يوم الحضور المثبت',
      ranges: [
        { from_date: '2026-08-01', to_date: '2026-08-02' },
        { from_date: '2026-08-04', to_date: '2026-08-20' },
      ],
    })
  })

  it('shows the original correction history and lets an eligible second user decide it', async () => {
    const correction = {
      id: 'CORRECTION-1', legal_entity_id: 'TAJWAL', original_leave_request_id: REQUEST_ID,
      original_status: 'superseded', kind: 'replace', status: 'proposed',
      reason_code_id: '01LEAVECORRECTIONREASON00001', reason_name_ar: 'عمل الموظف خلال الإجازة',
      note: 'عمل الموظف في يوم الحضور المثبت', proposed_by: 'P05-HR-1', proposed_at: LEDGER,
      decided_by: null, decided_at: null, decision_note: null,
      ranges: [{ from_date: '2026-08-01', to_date: '2026-08-02' }, { from_date: '2026-08-04', to_date: '2026-08-20' }],
      replacement_request_ids: ['replacement-1', 'replacement-2'],
      later_tier_impacts: [{
        request_id: 'LATER-REQUEST', from_date: '2026-08-20', to_date: '2026-08-21',
        old_day_index_from: 15, old_day_index_to: 16, new_day_index_from: 14, new_day_index_to: 15,
        percentage_would_change: true,
      }],
      motivating_queue_items: [{
        review_queue_item_id: 'QUEUE-ITEM-1', date: '2026-08-03', kind: 'sick_leave_attendance_conflict', status: 'resolved',
      }],
    }
    serveP5({ body: APPROVE_RESPONSE }, {
      request: { ...REQUEST, status: 'superseded' }, correctionRows: [correction],
    })
    mount()

    expect(await screen.findByText('سجل تصحيحات الإجازات')).toBeTruthy()
    expect(screen.getByText('الإجازة المحتفظ بها: 01/08/2026–02/08/2026، 04/08/2026–20/08/2026')).toBeTruthy()
    const historyWarning = (await screen.findAllByTestId(TESTIDS.p5.correctionTierWarning))[0]!
    expect(historyWarning.textContent).toContain('15–16')
    expect(historyWarning.textContent).toContain('14–15')
    expect(historyWarning.textContent).toContain('قد تختلف نسبة الأجر')
    expect(screen.getByText(/03\/08\/2026/)).toBeTruthy()
    fireEvent.click(await screen.findByTestId(TESTIDS.p5.approveCorrection('CORRECTION-1')))
    await waitFor(() => expect(callsTo('POST', /^\/api\/leave-corrections\/CORRECTION-1\/approve$/)).toHaveLength(1))
  })

  it('lets the proposer withdraw a pending correction', async () => {
    const correction = {
      id: 'CORRECTION-1', legal_entity_id: 'TAJWAL', original_leave_request_id: REQUEST_ID,
      original_status: 'approved', kind: 'replace', status: 'proposed',
      reason_code_id: '01LEAVECORRECTIONREASON00001', reason_name_ar: 'عمل الموظف خلال الإجازة',
      note: 'عمل الموظف في يوم الحضور المثبت', proposed_by: 'P05-HR-2', proposed_at: LEDGER,
      decided_by: null, decided_at: null, decision_note: null,
      ranges: [{ from_date: '2026-08-01', to_date: '2026-08-02' }], replacement_request_ids: [],
      later_tier_impacts: [], motivating_queue_items: [],
    }
    serveP5({ body: APPROVE_RESPONSE }, { correctionRows: [correction] })
    mount()

    fireEvent.click(await screen.findByTestId('p5-withdraw-correction-CORRECTION-1'))
    await waitFor(() => expect(callsTo('POST', /^\/api\/leave-corrections\/CORRECTION-1\/withdraw$/)).toHaveLength(1))
  })

  it('loads pending corrections beyond page one before enabling the approved-row correction action', async () => {
    const laterCorrection = {
      id: 'CORRECTION-LATER', legal_entity_id: 'TAJWAL', original_leave_request_id: REQUEST_ID,
      original_status: 'approved', kind: 'replace', status: 'proposed',
      reason_code_id: '01LEAVECORRECTIONREASON00001', reason_name_ar: 'عمل الموظف خلال الإجازة',
      note: 'عمل الموظف في يوم الحضور المثبت', proposed_by: 'P05-HR-1', proposed_at: LEDGER,
      decided_by: null, decided_at: null, decision_note: null,
      ranges: [{ from_date: '2026-08-01', to_date: '2026-08-02' }], replacement_request_ids: [],
      later_tier_impacts: [], motivating_queue_items: [],
    }
    serveP5({ body: APPROVE_RESPONSE }, { request: { ...REQUEST, status: 'approved' } })
    serve('GET', /^\/api\/leave-corrections\?/, (url) => {
      const page = Number(new URL(url, 'http://localhost').searchParams.get('page') ?? '1')
      return { body: {
        rows: page === 1 ? [] : [laterCorrection], total_row_count: 101,
        totals: { proposed_count: 1, approved_count: 0 },
      } }
    })
    mount()

    await waitFor(() => expect(callsTo('GET', /\/api\/leave-corrections\?.*page=2/)).toHaveLength(1))
    expect(await screen.findByTestId(TESTIDS.p5.correctionOpen(REQUEST_ID)).then((button) => (button as HTMLButtonElement).disabled)).toBe(true)
  })

  it('shows the previewed later-request tier shift and percentage warning', async () => {
    serveP5({ body: APPROVE_RESPONSE }, {
      request: { ...REQUEST, status: 'approved' },
      preview: {
        later_tier_impacts: [{
          request_id: 'LATER-REQUEST', from_date: '2026-08-20', to_date: '2026-08-21',
          old_day_index_from: 15, old_day_index_to: 16, new_day_index_from: 14, new_day_index_to: 15,
          percentage_would_change: true,
        }],
      },
    })
    mount()
    fireEvent.click(await screen.findByTestId(TESTIDS.p5.correctionOpen(REQUEST_ID)))

    const previewWarning = (await screen.findAllByTestId(TESTIDS.p5.correctionTierWarning))[0]!
    expect(previewWarning.textContent).toContain('15–16')
    expect(previewWarning.textContent).toContain('14–15')
    expect(previewWarning.textContent).toContain('قد تختلف نسبة الأجر')
  })
})

// ── the approval and the per-day tier (spec §5 P-5; gate.md §3.4) ───────────

describe('P-5 approves a request and renders the per-day tier applied', () => {
  it('POSTs the decision with condition_kind + document_key and shows days 15–20 at 0 % with the reason', async () => {
    serveP5()
    mount()
    await awaitBalances()

    await approveServedRequest(null)

    await waitFor(
      () =>
        expect(
          callsTo('POST', new RegExp(`^/api/leave-requests/${REQUEST_ID}/approve$`)).length,
          'the approve control sent nothing to POST /api/leave-requests/{id}/approve',
        ).toBeGreaterThan(0),
      { timeout: 3000 },
    )

    const body = JSON.parse(
      String(callsTo('POST', new RegExp(`^/api/leave-requests/${REQUEST_ID}/approve$`))[0].init.body ?? '{}'),
    ) as Record<string, unknown>
    // `decideLeaveRequestSchema` (`leave.ts:156-161`): the approval STATES the condition
    // its evidence supports and the document that is that evidence.
    expect(body, 'the decision body carries no `condition_kind`').toHaveProperty('condition_kind')
    expect(body, 'the decision body carries no `document_key`').toHaveProperty('document_key')

    // gate §3.4: days 15–20 at 0 % — served in `tier_applied`, rendered with its reason.
    await waitFor(() =>
      expect(
        screen.getAllByText(DAY_15_REASON).length,
        'the 0 % tier\'s reason is not rendered — the per-day tier applied was dropped',
      ).toBeGreaterThan(0),
    )
  })

  it('surfaces a 422 for an evidence-requiring condition with no document, verbatim', async () => {
    serveP5({ status: 422, body: EVIDENCE_REQUIRED_422 })
    mount()
    await awaitBalances()

    await approveServedRequest('hospitalised')

    await waitFor(
      () =>
        expect(
          callsTo('POST', new RegExp(`^/api/leave-requests/${REQUEST_ID}/approve$`)).length,
          'the approve control sent nothing to the server',
        ).toBeGreaterThan(0),
      { timeout: 3000 },
    )

    // The negative control is reachable: the body names the evidence-requiring condition
    // with no document, which is exactly what the 422 refuses.
    const body = JSON.parse(
      String(callsTo('POST', new RegExp(`^/api/leave-requests/${REQUEST_ID}/approve$`))[0].init.body ?? '{}'),
    ) as Record<string, unknown>
    expect(body.condition_kind).toBe('hospitalised')
    expect(body.document_key ?? null).toBeNull()

    await waitFor(() =>
      expect(
        screen.getAllByText(EVIDENCE_REQUIRED_422.message_ar as string).length,
        'the 422 was swallowed — the operator is not told a document is required',
      ).toBeGreaterThan(0),
    )
  })

  it('shows the paid-leave attendance refusal, configured leave name and actionable dates', async () => {
    serveP5({ status: 409, body: SICK_ATTENDANCE_CONFLICT_409 })
    mount()
    await awaitBalances()
    await approveServedRequest(null)

    await waitFor(() => expect(callsTo('POST', new RegExp(`^/api/leave-requests/${REQUEST_ID}/approve$`))).toHaveLength(1))
    const approvalError = await screen.findByTestId('p5-approval-error')
    expect(approvalError.textContent).toContain(SICK_ATTENDANCE_CONFLICT_409.message_ar)
    expect(approvalError.textContent).toContain('إجازة سنوية')
    expect(approvalError.textContent).toContain('2026-05-12')
    expect(approvalError.textContent).toContain('2026-05-13')
    expect(approvalError.textContent).toContain('شبكة الدوام الشهرية')
    expect(approvalError.textContent).toContain('تصحيح إجازة معتمدة')
    expect(approvalError.textContent).toContain('موافقة مستخدم ثانٍ')
    expect(approvalError.textContent).not.toContain('المسؤول المخوّل')
    expect(approvalError.textContent).not.toMatch(/(?:T|P)-\d/)
  })
})
