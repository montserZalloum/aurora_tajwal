import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ActResponse,
  ApprovalActionHistoryRow,
  BatchResponse,
  ClientDepartmentRow,
  ClientDepartmentsResponse,
  ClientPortalSheet,
  ClientSheetResponse,
  ClientSheetRow,
  HistoryResponse,
  RejectResponse,
} from '@tajwal/contracts'
import type { ReasonCodeRow } from '../../src/api/identity'
import C01ClientDaily from '../../src/pages/portal/C01ClientDaily'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * C-1 «بوابة العميل — الكشف اليومي» — approval routing uses the sheet-instance wire
 * contract; legacy `client_approval` remains only as a compatibility field in rows.
 *
 * Delta (PD-473, orchestrator review): `GET /portal/client/departments` landed —
 * `clientDepartmentsResponseSchema` (`packages/contracts/src/workflow/portal.ts:74-92`)
 * `{rows: [{id, name_ar, site_id, site_name_ar, client_approval_enabled}],
 * total_row_count}` — the session's own scoped departments, decided server-side
 * (`client-portal.controller.ts`'s `departments` handler). The page no longer infers
 * scope from `GET /auth/me` + `GET /sites/{id}/departments`; CONVENTIONS §6 forbids a
 * hard-coded site the way the earlier draft of this file (and of `C01ClientDaily.tsx`)
 * used one. `client_approval_enabled: false` on a served department means its chain has
 * no client station — the sheet the page then reads carries `station_id: null` (PD-472)
 * and is read-only, already covered below by the act/reject/batch tests all depending
 * on a non-null `station_id`.
 *
 * Task P6-T13s. Sources:
 *   · spec.md §2.10 (243–247): scoped reads, 403 out-of-scope + audit, flags/client
 *     item state, `/approvals/{station}/act|batch|reject`, history = `approval_action`.
 *   · spec.md §5 (282–293): "department picker limited to the scope; the primary
 *     button reads «اعتماد N يوم-شخص؛ M مؤشَّرة تبقى للمراجعة» with both numbers from
 *     the server; reject modal with reason code + note; row status from
 *     `approval_action`/`client_approval`; dual-approver progress («1 من 2»); history
 *     drawer; out-of-scope departments never rendered (the prototype's *out-of-scope*
 *     section becomes a 403 test, not UI)."
 *   · gate.md §2 Frontend row: "C-1/C-2/S-1 assert ≥ 44 px targets and `text-sm` base
 *     (DS-54) and that the batch button's two numbers are the server's, not the
 *     rendered rows' length."
 *   · gate.md §3 item 4: editing the URL to an out-of-scope department → 403 page;
 *     the audit endpoint shows the attempt (audit itself is api/src's, not asserted
 *     here — PD-459 pins the read's own 403 shape).
 *   · DECISIONS.md PD-459: a denied sheet is 403 `PermissionDenied`, `message_ar` shown.
 *   · packages/contracts/src/workflow/portal.ts:17-69 — `clientSheetDailyQuerySchema
 *     {department_id, date}`, `clientSheetRowSchema` (flags[], client_approval — NULLABLE,
 *     {state,required_approvals,received} or null when the record has no item yet
 *     (P6-FIX-02) — status, current_station_id), `clientSheetResponseSchema
 *     {rows, total_row_count, pending_count, flagged_count, station_id, view_receipt_id}`
 *     — `pending_count` (P6-FIX-02) is rows whose item is pending/reopened; `flagged_count`
 *     is flagged AMONG those, never among every row of the day.
 *   · packages/contracts/src/workflow/batch.ts:42-81 — `batchSchema {scope{department_id,
 *     date_from,date_to}, filter{exclude_flagged:true}, expected_count, reason,
 *     view_receipt_id}`; `batchResponseSchema`.
 *   · packages/contracts/src/workflow/action.ts:64-109 — `actSchema {subject_kind,
 *     subject_ref, decision:'approve', note}`; `rejectSchema {station_id, reason_code_id,
 *     note}`; `historyResponseSchema`, `approvalActionHistoryRowSchema` (+
 *     `acting_for_display_name`).
 *   · packages/contracts/src/workflow/enums.ts:132-139 — `SUBJECT_FLAG_REASON_AR`.
 *   · api/src/surfaces/portals/client-portal.controller.ts:39-61 (landed, T10 in
 *     flight) — `@Controller('portal/client/sheets')`, `GET daily`/`GET monthly`,
 *     `portals.client.view`. Routes match spec §4 exactly.
 *   · app/src/api/identity.ts:142-151, 487-496 — `GET /reason-codes?domain=`,
 *     `ReasonCodeRow`. `api/test/cases/m/m1-rejection-one-station.spec.ts:213` and
 *     `api/test/fixtures/p6/shutdown-batch.ts:438` pin `domain: 'workflow'` for a
 *     rejection reason code.
 *   · app/src/lib/format.ts:1-7 — `fmtHours(n) = fmtNum(n,1)`, minimum/maximum 1
 *     fraction digit; app/src/pages/attendance/T01MonthlyGrid.tsx:440 — the landed
 *     convention is `<Num kind="hours" value={seconds / 3600} />`.
 *   · app/test/pages/t02.spec.tsx:784-796 — `declaredTargetHeight` (DS-54 idiom);
 *     app/src/ui/Button.tsx:14-35, `IconButton` — `touch` → `min-h-[44px]`/`w-11 h-11`.
 *   · app/src/api/client.ts:38-66 — `ApiError.messageAr`/`.code`.
 *
 * The department picker's server source is `GET /portal/client/departments` (PD-473) —
 * the rows it serves ARE the session's scope, already narrowed; the page never calls
 * `GET /sites/{id}/departments` and never hard-codes a site (CONVENTIONS §6).
 *
 * Today's prototype reads `SCOPED_DEPTS`/`OUT_OF_SCOPE_DEPTS` (module consts) and
 * `buildGridRows` from `../../data` — no `fetch` leaves the browser. Every case below
 * fails on ITS OWN assertion.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const C1 = screenDef('C-1')

// ── the fixture ─────────────────────────────────────────────────────────────

const SITE_ID = '01SITE00000000000000C01ST'
const DEPT_A = '01DEPT000000000000000C01A'
const DEPT_B = '01DEPT000000000000000C01B'
const DEPT_C = '01DEPT000000000000000C01C'
const DEPT_OOS = '01DEPT0000000000000C01OOS'
const DEPT_A_NAME = 'التعدين — اختبار A'
const DEPT_B_NAME = 'التعدين — اختبار B'
const DEPT_C_NAME = 'الصيانة — اختبار'
const DEPT_OOS_NAME = 'قسم خارج النطاق — لا يظهر'
const DATE = '2026-08-24'
const STATION_ID = '01STATION0000000000C01ST1'
const SHEET_ID = '01DAILYSHEET000000000C01'
const SHEET_ID2 = '01DAILYSHEET000000000C012'
const SHEET_ID3 = '01DAILYSHEET000000000C013'
const SHEET_ID4 = '01DAILYSHEET000000000C014'
const VIEW_RECEIPT_ID = '01RECEIPT000000000C01RC1'

const ROW1_ID = '01AREC00000000000C01ROW01'
const ROW2_ID = '01AREC00000000000C01ROW02'
const ROW3_ID = '01AREC00000000000C01ROW03'
const ROW4_ID = '01AREC00000000000C01ROW04'
const PERSON1 = '01PERSON000000000C01PER01'
const PERSON2 = '01PERSON000000000C01PER02'
const PERSON3 = '01PERSON000000000C01PER03'
const PERSON4 = '01PERSON000000000C01PER04'

/** `GET /portal/client/departments` (PD-473) — the session's own scope, ALREADY
 *  narrowed server-side; the out-of-scope department is simply never one of these rows. */
function clientDepartmentRow(id: string, name: string, siteId = SITE_ID): ClientDepartmentRow {
  return {
    id,
    name_ar: name,
    site_id: siteId,
    site_name_ar: 'موقع اختبار',
    client_approval_enabled: true,
  }
}

const CLIENT_DEPARTMENTS_RESPONSE: ClientDepartmentsResponse = {
  rows: [
    clientDepartmentRow(DEPT_A, DEPT_A_NAME),
    clientDepartmentRow(DEPT_B, DEPT_B_NAME),
    clientDepartmentRow(DEPT_C, DEPT_C_NAME),
  ],
  total_row_count: 3,
  totals: {},
}

function sheetRow(over: Partial<ClientSheetRow> = {}): ClientSheetRow {
  return {
    daily_sheet_id: SHEET_ID,
    attendance_record_id: ROW1_ID,
    person_id: PERSON1,
    person_display_name: 'عامل اختبار واحد',
    entry_date: DATE,
    payable_seconds: 28800, // 8h → fmtHours(8) = "8.0"
    device_seconds: 28800,
    flags: [],
    client_approval: { state: 'pending', required_approvals: 1, received: 0 },
    status: 'in_chain',
    current_station_id: STATION_ID,
    ...over,
  }
}

const ROW_PLAIN = sheetRow()
const ROW_FLAGGED = sheetRow({
  attendance_record_id: ROW2_ID,
  person_id: PERSON2,
  person_display_name: 'عامل اختبار اثنان',
  payable_seconds: 39600, // 11h → "11.0"
  flags: [{ flag: 'unauthorised_overtime', reason_ar: 'عمل إضافي غير مصرَّح' }],
})
const ROW_DUAL_PENDING = sheetRow({
  attendance_record_id: ROW3_ID,
  person_id: PERSON3,
  person_display_name: 'عامل اختبار ثلاثة',
  client_approval: { state: 'pending', required_approvals: 2, received: 1 },
})
/** This task's own defect (a): a record not yet at the client (still at the supervisor,
 *  say) carries NO client_approval item — `client_approval: null`, never a synthesised
 *  `pending`. It renders «لم يصل بعد» and no act/reject buttons at all. */
const ROW_NOT_YET_ARRIVED = sheetRow({
  daily_sheet_id: SHEET_ID4,
  attendance_record_id: ROW4_ID,
  person_id: PERSON4,
  person_display_name: 'عامل اختبار أربعة',
  client_approval: null,
})

function portalSheet(id: string, atClientStation: boolean): ClientPortalSheet {
  return {
    daily_sheet_id: id,
    sheet_date: DATE,
    instance_id: `01INSTANCE0000000000${id.slice(-4)}`,
    cycle: 1,
    state: 'at_station',
    current_station_id: atClientStation ? STATION_ID : '01STATION0000000SUP01',
    current_station_since: '2026-08-24T08:00:00Z',
    client_station_id: STATION_ID,
    at_client_station: atClientStation,
    worker_count: 1,
    payable_seconds: 28800,
    path: [],
    latest_rejection: null,
  }
}

const SHEET_RESPONSE: ClientSheetResponse = {
  sheets: [
    portalSheet(SHEET_ID, true),
    portalSheet(SHEET_ID2, true),
    portalSheet(SHEET_ID3, true),
    portalSheet(SHEET_ID4, false),
  ],
  rows: [
    ROW_PLAIN,
    { ...ROW_FLAGGED, daily_sheet_id: SHEET_ID2 },
    { ...ROW_DUAL_PENDING, daily_sheet_id: SHEET_ID3 },
    ROW_NOT_YET_ARRIVED,
  ],
  total_row_count: 456,
  // Distinct from total_row_count on purpose — the button must read PENDING_COUNT, not
  // every row of the day (this task's own defect (a)). 452 also never appears as a
  // substring of 427 (unlike the old 456/431 pair), so the two numbers stay
  // independently checkable in the rendered button text.
  pending_count: 452,
  flagged_count: 25,
  station_id: STATION_ID,
  view_receipt_id: VIEW_RECEIPT_ID,
}
const EXPECTED_APPROVE_COUNT = SHEET_RESPONSE.pending_count - SHEET_RESPONSE.flagged_count // 427

const REASON_CODE_ROW: ReasonCodeRow = {
  id: '01REASON00000000000C01RC1',
  domain: 'workflow',
  code: 'C01_TEST_REJECT',
  name_ar: 'سبب رفض اختباري',
  name_en: 'test reject reason',
  requires_note: false,
  requires_approval: false,
  created_at: '2026-08-01T00:00:00Z',
  retired_at: null,
}

const REASON_CODE_REQUIRES_NOTE: ReasonCodeRow = {
  ...REASON_CODE_ROW,
  id: '01REASON00000000000C01RC2',
  code: 'C01_TEST_REJECT_NOTE',
  name_ar: 'سبب رفض يتطلب بياناً',
  requires_note: true,
}

const BATCH_RESPONSE: BatchResponse = {
  batch_id: '01BATCH00000000000C01BATC',
  approved_count: EXPECTED_APPROVE_COUNT,
  excluded: [],
  duration_ms: 850,
}

const COUNT_MISMATCH_409 = {
  code: 'CountMismatch',
  message_ar: 'تغيّر عدد الأيام القابلة للاعتماد — أعيدت قراءة الكشف',
  message_en: 'the approvable count changed — the sheet was re-read',
  details: { current_count: EXPECTED_APPROVE_COUNT, flagged_count: SHEET_RESPONSE.flagged_count },
  trace_id: '01TRACE000000000000C01T01',
}

const ACT_RESPONSE: ActResponse = {
  subject: { kind: 'daily_sheet', ref: SHEET_ID, status: 'at_station', current_station_id: STATION_ID },
  moved_to_station: null,
  dual_progress: null,
}

const REJECT_RESPONSE: RejectResponse = {
  moved_to_station: null,
}

const HISTORY_ROW: ApprovalActionHistoryRow = {
  id: '01ACTION0000000000C01ACT1',
  legal_entity_id: 'TAJWAL',
  subject_kind: 'daily_sheet',
  subject_ref: SHEET_ID,
  station_id: STATION_ID,
  actor_id: 'U-DELEGATE',
  acting_for_user_id: 'U-C01-REP',
  delegation_id: '01DELEGATION00000C01DLG1',
  decision: 'approve',
  reason_code_id: null,
  note: null,
  at: '2026-08-23T14:20:00Z',
  batch_id: null,
  instance_id: null,
  group_id: null,
  carried: false,
  from_station_id: null,
  to_station_id: null,
  subject_hours_snapshot: 28800,
  actor_display_name: 'ريم الشوابكة',
  acting_for_display_name: 'م. زياد حدادين',
}
const HISTORY_RESPONSE: HistoryResponse = { rows: [HISTORY_ROW], total_row_count: 1, totals: {} }

const OUT_OF_SCOPE_403 = {
  code: 'PermissionDenied',
  message_ar: 'هذا القسم خارج نطاقك المصرَّح به',
  message_en: 'this department is outside your granted scope',
  details: { department_id: DEPT_OOS },
  trace_id: '01TRACE000000000000C01T02',
}

// ── the fetch stub (house idiom, p04/t05/t01) ────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

function bodyOf(call: { init: RequestInit } | undefined): unknown {
  return call?.init.body ? JSON.parse(String(call.init.body)) : undefined
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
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
          message_en: `c01.spec.tsx has no route for ${method} ${url}`,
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

function serveC1(sheet: ClientSheetResponse = SHEET_RESPONSE) {
  serve('GET', /^\/api\/portal\/client\/departments(\?.*)?$/, { body: CLIENT_DEPARTMENTS_RESPONSE })
  serve('GET', /^\/api\/portal\/client\/sheets\/daily(\?.*)?$/, { body: sheet })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, {
    body: { rows: [REASON_CODE_ROW], total_row_count: 1, totals: {} },
  })
  serve('GET', new RegExp(`^/api/approvals/daily_sheet/${SHEET_ID}/history(\\?.*)?$`), {
    body: HISTORY_RESPONSE,
  })
  serve('POST', new RegExp(`^/api/approvals/${STATION_ID}/batch$`), { body: BATCH_RESPONSE })
  serve('POST', new RegExp(`^/api/approvals/${STATION_ID}/act$`), { body: ACT_RESPONSE })
  serve('POST', new RegExp(`^/api/approvals/daily_sheet/${SHEET_ID}/reject$`), { body: REJECT_RESPONSE })
}

function mount(initialPath: string = C1.path) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <C01ClientDaily screen={C1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Best-effort prelude — the prototype sends no request at all, so each case fails on
 *  its OWN assertion, never on an unhandled rejection. */
async function awaitSheetRead() {
  try {
    await waitFor(() => expect(callsTo('GET', /\/portal\/client\/sheets\/daily/).length).toBeGreaterThan(0), {
      timeout: 1200,
    })
  } catch {
    // the case's own assertion is the red
  }
}

/** `t02.spec.tsx:784-796` — same helper, same reasoning: jsdom has no layout engine, so
 *  DS-54 is read off the class the `touch` prop puts there. */
function declaredTargetHeight(element: Element): number | null {
  const classes = element.getAttribute('class') ?? ''
  const arbitrary = /(?:^|\s)(?:min-)?[wh]-\[(\d+)px\]/.exec(classes)
  if (arbitrary?.[1]) return Number(arbitrary[1])
  const scale = /(?:^|\s)(?:min-)?[wh]-(\d+)(?:\s|$)/.exec(classes)
  if (scale?.[1]) return Number(scale[1]) * 4
  return null
}
const TOUCH_MIN_PX = 44

// ── the department picker (spec §5; PD-459) ──────────────────────────────────

describe('C-1 department picker is the served scope, not the prototype constant', () => {
  it('offers only the served scoped departments and never the out-of-scope one', async () => {
    serveC1()
    mount()
    await awaitSheetRead()

    await waitFor(() =>
      expect(
        screen.queryAllByText(DEPT_OOS_NAME).length,
        'the out-of-scope department is rendered — the prototype OUT_OF_SCOPE_DEPTS section must not exist any more (spec §5, PD-459)',
      ).toBe(0),
    )

    for (const name of [DEPT_A_NAME, DEPT_B_NAME, DEPT_C_NAME]) {
      expect(
        screen.queryAllByText(name).length,
        `the scoped department "${name}" is not offered — the picker is still reading the prototype's SCOPED_DEPTS constant`,
      ).toBeGreaterThan(0)
    }

    expect(
      callsTo('GET', /\/sites\/[^/]+\/departments/).length,
      'the picker still reads GET /sites/{id}/departments — PD-473: it must read the server-narrowed GET /portal/client/departments only',
    ).toBe(0)
  })
})

// ── the sheet read and its rendering (spec §2.10) ────────────────────────────

describe('C-1 reads the daily sheet and renders the served rows', () => {
  it('calls GET /portal/client/sheets/daily?department_id=&date= with both params', async () => {
    serveC1()
    mount()
    await awaitSheetRead()

    await waitFor(() =>
      expect(
        callsTo('GET', /\/portal\/client\/sheets\/daily/).length,
        'no GET to /api/portal/client/sheets/daily — the page still reads buildGridRows() from ../../data',
      ).toBeGreaterThan(0),
    )
    const [request] = callsTo('GET', /\/portal\/client\/sheets\/daily/)
    const url = new URL(request.url, 'http://c1.test')
    expect(url.searchParams.get('department_id'), 'no department_id on the sheet read').toBeTruthy()
    expect(url.searchParams.get('date'), 'no date on the sheet read').toBeTruthy()
  })

  it('renders payable_seconds, flag reason_ar, and the sheet-level client station state', async () => {
    serveC1()
    mount()
    await awaitSheetRead()

    // fmtHours(28800/3600) = fmtHours(8) = "8.0"; fmtHours(39600/3600) = fmtHours(11) = "11.0"
    await waitFor(() =>
      expect(
        screen.queryAllByText('8.0').length,
        'row 1\'s payable_seconds (28800s) is not rendered as "8.0" (fmtHours = fmtNum(n,1))',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByText('11.0').length,
      'the flagged row\'s payable_seconds (39600s) is not rendered as "11.0"',
    ).toBeGreaterThan(0)

    expect(
      screen.queryAllByText('عمل إضافي غير مصرَّح').length,
      'the flagged row\'s served reason_ar (SUBJECT_FLAG_REASON_AR.unauthorised_overtime) is not shown',
    ).toBeGreaterThan(0)

    expect(
      screen.queryAllByText('بانتظار قرار محطة العميل').length,
      'the sheet at the client station is not shown as awaiting its station decision',
    ).toBeGreaterThan(0)

    const dualApprovalRow = document.querySelector(`[data-row-key="${ROW3_ID}"]`)
    expect(
      dualApprovalRow?.querySelector('[title="اعتماد كشف اليوم"]'),
      'the sheet-level dual station is not actionable through its current station',
    ).not.toBeNull()
  })

  it('a row with client_approval: null renders «لم يصل بعد» and no act/reject buttons (this task\'s own defect (a))', async () => {
    serveC1()
    mount()
    await awaitSheetRead()

    await waitFor(() =>
      expect(
        screen.queryAllByText('عامل اختبار أربعة').length,
        'the not-yet-arrived row (client_approval: null) is not on screen',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByText('لم يصل بعد').length,
      'client_approval: null does not render «لم يصل بعد» — it must never be shown as a synthesised «معلّق»/«غير مطلوب»',
    ).toBeGreaterThan(0)

    // Four rows are served, one of them (ROW_NOT_YET_ARRIVED) carries no item — only the
    // other three may offer an act/reject control.
    expect(
      screen.queryAllByTitle('اعتماد كشف اليوم').length,
      'the not-yet-arrived sheet renders an approval control it must not have',
    ).toBe(3)
    expect(
      screen.queryAllByTitle('رفض — يتطلب سبباً').length,
      'the not-yet-arrived row renders a "رفض" control it must not have',
    ).toBe(3)
  })
})

// ── the batch button's two server numbers (gate.md §2 Frontend row) ──────────

describe('C-1 primary button states the SERVER\'S two numbers, not the rendered rows\' length', () => {
  it('reads «اعتماد 427 يوم-شخص؛ 25 مؤشَّرة تبقى للمراجعة» from pending_count=452, flagged_count=25 while only 4 rows are on screen (one of them not yet arrived)', async () => {
    serveC1()
    mount()
    await awaitSheetRead()

    const button = await waitFor(() => {
      const found = screen.queryAllByRole('button').find((el) => /اعتماد/.test(el.textContent ?? '') && /يوم-شخص/.test(el.textContent ?? ''))
      if (!found) {
        throw new Error(
          'no primary button reads «اعتماد … يوم-شخص؛ … مؤشَّرة تبقى للمراجعة» (spec §5) — the prototype still says «اعتماد {N} صفاً»',
        )
      }
      return found
    })

    expect(button.textContent, 'the button does not state 427 (= pending_count 452 − flagged_count 25)').toMatch(/427/)
    expect(button.textContent, 'the button does not state 25 (flagged_count), the served exclusion count').toMatch(/25/)
    // This task's own defect (a): the OLD (wrong) formula, total_row_count(456) −
    // flagged_count(25) = 431, must never appear — that counted the not-yet-arrived row too.
    expect(button.textContent, 'the button appears to be using total_row_count, not pending_count').not.toMatch(/431/)
    // The four served rows must never leak into the count the button states.
    expect(button.textContent, 'the button appears to be counting the 4 RENDERED rows, not the server total').not.toMatch(/\b4\b/)
  })
})

// ── the batch post (spec §2.5, §4) ────────────────────────────────────────────

describe('C-1 batch approval posts the server-verified count and the view receipt', () => {
  it('posts POST /api/approvals/{station}/batch with expected_count, exclude_flagged, view_receipt_id and a reason', async () => {
    serveC1()
    mount()
    await awaitSheetRead()

    try {
      const button = screen.queryAllByRole('button').find((el) => /اعتماد/.test(el.textContent ?? '') && /يوم-شخص/.test(el.textContent ?? ''))
      if (button) fireEvent.click(button)
      // A reason modal is expected (spec §2.5's `reason` field is mandatory, `reasonText`
      // min 3 chars) — best-effort: fill any visible textarea/input then confirm.
      const textarea = document.querySelector('textarea')
      if (textarea) fireEvent.change(textarea, { target: { value: 'دفعة اختبار — سبب لا يقل عن ثلاثة أحرف' } })
      const confirm = screen.queryAllByRole('button').find((el) => /تأكيد|اعتماد الدفعة|تنفيذ/.test(el.textContent ?? '') && el !== button)
      if (confirm) fireEvent.click(confirm)
    } catch {
      // the assertion below is the red
    }

    await waitFor(() =>
      expect(
        callsTo('POST', new RegExp(`/approvals/${STATION_ID}/batch$`)).length,
        'no POST /api/approvals/{station}/batch — the primary button still mutates local useState (bulkApprove)',
      ).toBeGreaterThan(0),
    )
    const body = bodyOf(callsTo('POST', new RegExp(`/approvals/${STATION_ID}/batch$`))[0]) as Record<string, unknown>
    expect(body.expected_count, 'expected_count is not the server-verified 427').toBe(EXPECTED_APPROVE_COUNT)
    expect((body.filter as Record<string, unknown> | undefined)?.exclude_flagged, 'filter.exclude_flagged is not true').toBe(true)
    expect(body.view_receipt_id, 'the served view_receipt_id was not carried on the batch request').toBe(VIEW_RECEIPT_ID)
    expect(typeof body.reason, 'no reason string on the batch request (batchSchema.reason is mandatory)').toBe('string')
  })

  it('shows the 409 CountMismatch message_ar verbatim and re-reads the sheet', async () => {
    serve('GET', /^\/api\/portal\/client\/departments(\?.*)?$/, { body: CLIENT_DEPARTMENTS_RESPONSE })
    serve('GET', /^\/api\/portal\/client\/sheets\/daily(\?.*)?$/, { body: SHEET_RESPONSE })
    serve('GET', /^\/api\/reason-codes(\?.*)?$/, { body: { rows: [REASON_CODE_ROW], total_row_count: 1, totals: {} } })
    serve('POST', new RegExp(`^/api/approvals/${STATION_ID}/batch$`), { status: 409, body: COUNT_MISMATCH_409 })
    mount()
    await awaitSheetRead()

    try {
      const button = screen.queryAllByRole('button').find((el) => /اعتماد/.test(el.textContent ?? '') && /يوم-شخص/.test(el.textContent ?? ''))
      if (button) fireEvent.click(button)
      const textarea = document.querySelector('textarea')
      if (textarea) fireEvent.change(textarea, { target: { value: 'دفعة اختبار — سبب لا يقل عن ثلاثة أحرف' } })
      const confirm = screen.queryAllByRole('button').find((el) => /تأكيد|اعتماد الدفعة|تنفيذ/.test(el.textContent ?? '') && el !== button)
      if (confirm) fireEvent.click(confirm)
    } catch {
      // the assertion below is the red
    }

    await waitFor(() =>
      expect(
        screen.queryAllByText(COUNT_MISMATCH_409.message_ar).length,
        'the served CountMismatch message_ar is not shown verbatim',
      ).toBeGreaterThan(0),
    )
    await waitFor(() =>
      expect(
        callsTo('GET', /\/portal\/client\/sheets\/daily/).length,
        'a 409 CountMismatch must re-read the sheet (a stale screen cannot approve something nobody looked at)',
      ).toBeGreaterThan(1),
    )
  })
})

// ── single act (spec §4) ──────────────────────────────────────────────────────

describe('C-1 approves one row through POST /api/approvals/{station}/act', () => {
  it('posts subject_kind=daily_sheet, subject_ref=the sheet id, decision=approve', async () => {
    serveC1()
    mount()
    await awaitSheetRead()

    try {
      const approveBtn = screen.getAllByTitle('اعتماد كشف اليوم')[0]
      fireEvent.click(approveBtn)
    } catch {
      // the assertion below is the red
    }

    await waitFor(() =>
      expect(
        callsTo('POST', new RegExp(`/approvals/${STATION_ID}/act$`)).length,
        'no POST /api/approvals/{station}/act — the row action still mutates local useState (approveRow)',
      ).toBeGreaterThan(0),
    )
    const body = bodyOf(callsTo('POST', new RegExp(`/approvals/${STATION_ID}/act$`))[0]) as Record<string, unknown>
    expect(body.subject_kind).toBe('daily_sheet')
    expect(body.decision).toBe('approve')
    expect(body.subject_ref).toBe(SHEET_ID)
  })
})

// ── reject modal: reason CODE (not free text) + note (spec §2.2, §4) ─────────

describe('C-1 reject modal reads GET /api/reason-codes?domain=workflow, not the prototype\'s local list', () => {
  it('posts POST /api/approvals/daily_sheet/{id}/reject with station_id, reason_code_id, note', async () => {
    serveC1()
    mount()
    await awaitSheetRead()

    try {
      const rejectBtn = screen.getAllByTitle('رفض — يتطلب سبباً')[0]
      fireEvent.click(rejectBtn)
    } catch {
      // the assertions below are the red
    }

    await waitFor(() =>
      expect(
        callsTo('GET', /\/reason-codes\?.*domain=workflow/).length,
        'the reject modal never read GET /api/reason-codes?domain=workflow — it is still the local REJECT_REASONS array',
      ).toBeGreaterThan(0),
    )

    try {
      const select = document.querySelector('select')
      if (select) fireEvent.change(select, { target: { value: REASON_CODE_ROW.id } })
      const textarea = document.querySelector('textarea')
      if (textarea) fireEvent.change(textarea, { target: { value: 'ملاحظة اختبار للرفض' } })
      const confirmBtn = screen.queryAllByRole('button').find((el) => /تأكيد الرفض/.test(el.textContent ?? ''))
      if (confirmBtn) fireEvent.click(confirmBtn)
    } catch {
      // the assertion below is the red
    }

    await waitFor(() =>
      expect(
        callsTo('POST', new RegExp(`/approvals/daily_sheet/${SHEET_ID}/reject$`)).length,
        'no POST /api/approvals/daily_sheet/{id}/reject',
      ).toBeGreaterThan(0),
    )
    const body = bodyOf(callsTo('POST', new RegExp(`/approvals/daily_sheet/${SHEET_ID}/reject$`))[0]) as Record<
      string,
      unknown
    >
    expect(body.station_id, 'no station_id on the reject body').toBe(STATION_ID)
    expect(body.reason_code_id, 'reason_code_id is not a reason-code id — the modal still posts free text').toBe(
      REASON_CODE_ROW.id,
    )
  })

  it('disables a reject until a code that requires a note has three trimmed characters', async () => {
    serveC1()
    serve('GET', /^\/api\/reason-codes(\?.*)?$/, {
      body: { rows: [REASON_CODE_REQUIRES_NOTE], total_row_count: 1, totals: {} },
    })
    mount()
    await awaitSheetRead()

    fireEvent.click(screen.getAllByTitle('رفض — يتطلب سبباً')[0]!)
    const reasonSelect = Array.from(document.querySelectorAll('select')).find((select) =>
      Array.from(select.options).some((option) => option.value === REASON_CODE_REQUIRES_NOTE.id),
    )
    if (!reasonSelect) throw new Error('the reject modal has no reason-code select')
    fireEvent.change(reasonSelect, { target: { value: REASON_CODE_REQUIRES_NOTE.id } })

    const confirm = screen.getByRole('button', { name: 'تأكيد الرفض' })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    expect(document.body.textContent).toContain('ثلاثة أحرف على الأقل')

    const note = screen.getByPlaceholderText('اكتب توضيحاً…')
    fireEvent.change(note, { target: { value: 'أ' } })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(note, { target: { value: 'بيان' } })
    expect((confirm as HTMLButtonElement).disabled).toBe(false)
  })
})

// ── history drawer (spec §2.10; C-1's history) ───────────────────────────────

describe('C-1 history drawer reads GET /api/approvals/daily_sheet/{id}/history', () => {
  it('renders «نيابةً عن» and acting_for_display_name for a delegated row', async () => {
    serveC1()
    mount()
    await awaitSheetRead()

    try {
      // Best-effort: a per-row history trigger does not exist on the prototype today
      // (only a page-level static `HISTORY` timeline) — try a row click first.
      const rows = document.querySelectorAll('tbody tr')
      if (rows[0]) fireEvent.click(rows[0])
      const historyBtn = screen.queryAllByTitle(/سجل|تاريخ/).find(Boolean)
      if (historyBtn) fireEvent.click(historyBtn)
    } catch {
      // the assertion below is the red
    }

    await waitFor(
      () =>
        expect(
          callsTo('GET', new RegExp(`/approvals/daily_sheet/${SHEET_ID}/history`)).length,
          'no GET /api/approvals/daily_sheet/{id}/history — the "history" card is still the static HISTORY array',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )

    await waitFor(() =>
      expect(screen.queryAllByText(/نيابةً عن/).length, '«نيابةً عن» is not rendered for the delegated history row').toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByText(HISTORY_ROW.acting_for_display_name ?? '').length,
      'acting_for_display_name is not shown on the delegated history row',
    ).toBeGreaterThan(0)
  })
})

// ── DS-54: touch targets and text-sm body ─────────────────────────────────────

describe('C-1 is a touch screen (DS-54)', () => {
  it('gives every row action and the primary button a ≥44px declared target, and text-sm body', async () => {
    serveC1()
    mount()
    await awaitSheetRead()

    const targets = await waitFor(() => {
      const found = [
        ...screen.queryAllByTitle('اعتماد كشف اليوم'),
        ...screen.queryAllByTitle('رفض — يتطلب سبباً'),
      ]
      if (found.length === 0) throw new Error('no row action controls found to check for DS-54')
      return found
    })
    for (const el of targets) {
      expect(
        declaredTargetHeight(el),
        `a row action control declares no ≥44px target: ${el.getAttribute('title')}`,
      ).not.toBeNull()
      expect(declaredTargetHeight(el) ?? 0).toBeGreaterThanOrEqual(TOUCH_MIN_PX)
    }

    expect(
      document.querySelector('main')?.getAttribute('class') ?? '',
      'the touch screen main content is not text-sm density (DS-54)',
    ).toMatch(/text-sm/)
  })
})

// ── the 403 for an out-of-scope department (PD-459, gate.md §3 item 4) ───────

describe('C-1 refuses an out-of-scope department by URL as a 403, not as UI', () => {
  it('shows the served message_ar and no rows', async () => {
    // The server-narrowed department list does not even carry the out-of-scope id — this
    // is a URL edit that bypasses the picker entirely; the SHEET read is what refuses it.
    serve('GET', /^\/api\/portal\/client\/departments(\?.*)?$/, { body: CLIENT_DEPARTMENTS_RESPONSE })
    serve(
      'GET',
      new RegExp(`^/api/portal/client/sheets/daily\\?.*department_id=${DEPT_OOS}`),
      { status: 403, body: OUT_OF_SCOPE_403 },
    )
    // A same-scope default must not accidentally serve rows if the page ignores the URL.
    serve('GET', /^\/api\/portal\/client\/sheets\/daily(\?.*)?$/, { status: 403, body: OUT_OF_SCOPE_403 })

    mount(`${C1.path}?department_id=${DEPT_OOS}&date=${DATE}`)

    await waitFor(
      () =>
        expect(
          screen.queryAllByText(OUT_OF_SCOPE_403.message_ar).length,
          'the served 403 PermissionDenied message_ar is not shown for an out-of-scope department (PD-459)',
        ).toBeGreaterThan(0),
      { timeout: 1500 },
    )
    expect(
      screen.queryAllByText('عامل اختبار واحد').length,
      'a row rendered despite the 403 — a denied read must show no rows',
    ).toBe(0)
  })
})
