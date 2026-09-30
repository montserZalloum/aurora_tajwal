import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BatchResponse,
  ClientDepartmentRow,
  ClientDepartmentsResponse,
  ClientPortalSheet,
  ClientSheetResponse,
  ClientSheetRow,
} from '@tajwal/contracts'
import type { ReasonCodeRow } from '../../src/api/identity'
import C02ClientMonthly from '../../src/pages/portal/C02ClientMonthly'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * C-2 «بوابة العميل — الكشف الشهري» — approval routing uses sheet instances; rows
 * are grouped by person for display, while actions and station state belong to sheets.
 *
 * Delta (PD-473, orchestrator review): `GET /portal/client/departments` landed — see
 * c01.spec.tsx's header for the full shape. C-2's picker reads it the same way c01's
 * does; the page never calls `GET /sites/{id}/departments` and never hard-codes a site.
 *
 * Task P6-T13s. Same wire as c01.spec.tsx (its header carries the full source list);
 * this file only restates what differs for the monthly view:
 *
 *   · spec.md §5: "**C-2**: the same on `…/monthly?department_id=&period=` with
 *     per-employee rows carrying the served row flags; the monthly batch posts with
 *     the period's scope `{department_id, date_from, date_to}` derived from the
 *     period; the two numbers are the server's."
 *   · packages/contracts/src/workflow/portal.ts:24-29 — `clientSheetMonthlyQuerySchema
 *     {department_id, period}`. The RESPONSE schema is the SAME
 *     `clientSheetResponseSchema` c01 uses (portal.ts:62-69) — one row per (person,
 *     entry_date), not one row per employee: `total_row_count`/`pending_count`/
 *     `flagged_count` are PERSON-DAY counts over the whole period (spec §2.5's "14,136
 *     person-days" is the same unit; `pending_count`/`flagged_count`, P6-FIX-02, are
 *     narrowed to rows whose item is pending/reopened — never every row of the period),
 *     and C-2's own "per-employee" grid is the CLIENT grouping the day-rows by
 *     `person_id`, exactly the way the prototype's `buildMonthRows` already groups
 *     `buildGridRows`'s day cells today — that grouping is presentational, the served
 *     rows are still per-day. A row's `client_approval` is NULLABLE (P6-FIX-02): null
 *     when the record has not reached the client station this visit.
 *   · packages/contracts/src/workflow/batch.ts:42-60 — `batchSchema.scope
 *     {department_id, date_from, date_to}`; for the monthly screen these are the
 *     period's first and last calendar day.
 *   · api/src/surfaces/portals/client-portal.controller.ts:54-61 (landed) —
 *     `@Get('monthly')`, `portals.client.view`.
 *
 * Today's prototype reads `buildGridRows`/`employeeByJobNo` from `../../data` and
 * mutates local `useState` — no `fetch` leaves the browser.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const C2 = screenDef('C-2')

// ── the fixture ─────────────────────────────────────────────────────────────

const SITE_ID = '01SITE00000000000000C02ST'
const DEPT_A = '01DEPT000000000000000C02A'
const DEPT_A_NAME = 'التعدين — اختبار شهري A'
// The page opens on the live Amman month (CONVENTIONS §6 — no pinned period), so this
// fixture pins the expected scope to the month at the test boundary.
const PERIOD = '2026-09'
const PERIOD_FROM = `${PERIOD}-01`
const PERIOD_TO = `${PERIOD}-30`
const STATION_ID = '01STATION0000000000C02ST1'
const VIEW_RECEIPT_ID = '01RECEIPT000000000C02RC1'
const SHEET_ID1 = '01DAILYSHEET000000000C021'
const SHEET_ID2 = '01DAILYSHEET000000000C022'
const SHEET_ID3 = '01DAILYSHEET000000000C023'
const SHEET_ID4 = '01DAILYSHEET000000000C024'

const PERSON1 = '01PERSON000000000C02PER01'
const PERSON1_NAME = 'عامل شهري اختبار واحد'
const PERSON2 = '01PERSON000000000C02PER02'
const PERSON2_NAME = 'عامل شهري اختبار اثنان'
const PERSON3 = '01PERSON000000000C02PER03'
const PERSON3_NAME = 'عامل شهري اختبار ثلاثة'

/** `GET /portal/client/departments` (PD-473) — the session's own scope, already
 *  narrowed server-side. */
function clientDepartmentRow(id: string, name: string, siteId = SITE_ID): ClientDepartmentRow {
  return {
    id,
    name_ar: name,
    site_id: siteId,
    site_name_ar: 'موقع اختبار شهري',
    client_approval_enabled: true,
  }
}

const CLIENT_DEPARTMENTS_RESPONSE: ClientDepartmentsResponse = {
  rows: [clientDepartmentRow(DEPT_A, DEPT_A_NAME)],
  total_row_count: 1,
  totals: {},
}

function dayRow(sheetId: string, over: Partial<ClientSheetRow>): ClientSheetRow {
  return {
    daily_sheet_id: sheetId,
    attendance_record_id: `${over.person_id ?? PERSON1}-${over.entry_date ?? '2026-08-01'}`,
    person_id: PERSON1,
    person_display_name: PERSON1_NAME,
    entry_date: '2026-08-01',
    payable_seconds: 28800,
    device_seconds: 28800,
    flags: [],
    client_approval: { state: 'pending', required_approvals: 1, received: 0 },
    status: 'in_chain',
    current_station_id: STATION_ID,
    ...over,
  }
}

const ROWS: ClientSheetRow[] = [
  dayRow(SHEET_ID1, { person_id: PERSON1, person_display_name: PERSON1_NAME, entry_date: '2026-08-01' }),
  dayRow(SHEET_ID2, { person_id: PERSON1, person_display_name: PERSON1_NAME, entry_date: '2026-08-02' }),
  dayRow(SHEET_ID3, {
    person_id: PERSON2,
    person_display_name: PERSON2_NAME,
    entry_date: '2026-08-01',
    payable_seconds: 43200, // 12h — over_16h is not triggered, unauthorised_overtime is the flag pinned below
    flags: [{ flag: 'unauthorised_overtime', reason_ar: 'عمل إضافي غير مصرَّح' }],
  }),
  // This task's own defect (a): a record not yet at the client (still at the supervisor,
  // say) carries NO client_approval item — `client_approval: null`, never a synthesised
  // `pending`. It renders «لم يصل بعد» and no act/reject buttons at all.
  dayRow(SHEET_ID4, {
    person_id: PERSON3,
    person_display_name: PERSON3_NAME,
    entry_date: '2026-08-01',
    client_approval: null,
  }),
]

function portalSheet(id: string, atClientStation: boolean): ClientPortalSheet {
  return {
    daily_sheet_id: id,
    sheet_date: '2026-08-01',
    instance_id: `01INSTANCE0000000000${id.slice(-4)}`,
    cycle: 1,
    state: 'at_station',
    current_station_id: atClientStation ? STATION_ID : '01STATION0000000SUP01',
    current_station_since: '2026-08-01T08:00:00Z',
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
    portalSheet(SHEET_ID1, true),
    portalSheet(SHEET_ID2, true),
    portalSheet(SHEET_ID3, true),
    portalSheet(SHEET_ID4, false),
  ],
  rows: ROWS,
  total_row_count: 62, // a PERSON-DAY count over the whole period, not rows.length (4)
  // Distinct from total_row_count on purpose — the button must read PENDING_COUNT, not
  // every row of the period (this task's own defect (a)).
  pending_count: 59,
  flagged_count: 5,
  station_id: STATION_ID,
  view_receipt_id: VIEW_RECEIPT_ID,
}
// Batch approval counts unflagged sheets; the KPI remains the server-reported
// person-day total. Two fixture sheets at the client station are unflagged.
const EXPECTED_APPROVE_COUNT = 2

const REASON_CODE_ROW: ReasonCodeRow = {
  id: '01REASON00000000000C02RC1',
  domain: 'workflow',
  code: 'C02_TEST_REJECT',
  name_ar: 'سبب رفض اختباري شهري',
  name_en: 'test monthly reject reason',
  requires_note: false,
  requires_approval: false,
  created_at: '2026-08-01T00:00:00Z',
  retired_at: null,
}

const REASON_CODE_REQUIRES_NOTE: ReasonCodeRow = {
  ...REASON_CODE_ROW,
  id: '01REASON00000000000C02RC2',
  code: 'C02_TEST_REJECT_NOTE',
  name_ar: 'سبب رفض شهري يتطلب بياناً',
  requires_note: true,
}

const BATCH_RESPONSE: BatchResponse = {
  batch_id: '01BATCH00000000000C02BATC',
  approved_count: EXPECTED_APPROVE_COUNT,
  excluded: [],
  duration_ms: 640,
}

// ── the fetch stub (house idiom) ──────────────────────────────────────────────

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
          message_en: `c02.spec.tsx has no route for ${method} ${url}`,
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

function serveC2(sheet: ClientSheetResponse = SHEET_RESPONSE, reasonRows: ReasonCodeRow[] = [REASON_CODE_ROW]) {
  serve('GET', /^\/api\/portal\/client\/departments(\?.*)?$/, { body: CLIENT_DEPARTMENTS_RESPONSE })
  serve('GET', /^\/api\/portal\/client\/sheets\/monthly(\?.*)?$/, { body: sheet })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, { body: { rows: reasonRows, total_row_count: reasonRows.length, totals: {} } })
  serve('POST', new RegExp(`^/api/approvals/${STATION_ID}/batch$`), { body: BATCH_RESPONSE })
  serve('POST', new RegExp(`^/api/approvals/daily_sheet/${ROWS[0]!.daily_sheet_id}/reject$`), {
    body: { moved_to_station: null },
  })
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[C2.path]}>
        <C02ClientMonthly screen={C2} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function awaitSheetRead() {
  try {
    await waitFor(() => expect(callsTo('GET', /\/portal\/client\/sheets\/monthly/).length).toBeGreaterThan(0), {
      timeout: 1200,
    })
  } catch {
    // the case's own assertion is the red
  }
}

function declaredTargetHeight(element: Element): number | null {
  const classes = element.getAttribute('class') ?? ''
  const arbitrary = /(?:^|\s)(?:min-)?[wh]-\[(\d+)px\]/.exec(classes)
  if (arbitrary?.[1]) return Number(arbitrary[1])
  const scale = /(?:^|\s)(?:min-)?[wh]-(\d+)(?:\s|$)/.exec(classes)
  if (scale?.[1]) return Number(scale[1]) * 4
  return null
}
const TOUCH_MIN_PX = 44

// ── the monthly sheet read (spec §2.10, §4) ───────────────────────────────────

describe('C-2 reads the monthly sheet, not buildGridRows()', () => {
  it('calls GET /portal/client/sheets/monthly?department_id=&period=', async () => {
    serveC2()
    mount()
    await awaitSheetRead()

    await waitFor(() =>
      expect(
        callsTo('GET', /\/portal\/client\/sheets\/monthly/).length,
        'no GET to /api/portal/client/sheets/monthly — the page still reads buildGridRows()/employeeByJobNo from ../../data',
      ).toBeGreaterThan(0),
    )
    const [request] = callsTo('GET', /\/portal\/client\/sheets\/monthly/)
    const url = new URL(request.url, 'http://c2.test')
    expect(url.searchParams.get('department_id'), 'no department_id on the monthly read').toBeTruthy()
    expect(url.searchParams.get('period'), 'no period on the monthly read').toBeTruthy()

    expect(
      callsTo('GET', /\/sites\/[^/]+\/departments/).length,
      'the picker still reads GET /sites/{id}/departments — PD-473: it must read the server-narrowed GET /portal/client/departments only',
    ).toBe(0)
  })

  it('opens on the Amman month at a UTC month boundary', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-31T22:30:00Z'))
    serveC2()
    mount()
    await awaitSheetRead()

    await waitFor(() => expect(callsTo('GET', /\/portal\/client\/sheets\/monthly/).length).toBeGreaterThan(0))
    const url = new URL(callsTo('GET', /\/portal\/client\/sheets\/monthly/)[0].url, 'http://c2.test')
    expect(url.searchParams.get('period')).toBe('2026-09')
  })

  it('renders the served person and the served row flag, not the seed-data roster', async () => {
    serveC2()
    mount()
    await awaitSheetRead()

    await waitFor(() =>
      expect(
        screen.queryAllByText(PERSON2_NAME).length,
        'the served person_display_name (PERSON2) is not on screen',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByText('عمل إضافي غير مصرَّح').length,
      'the served row flag reason_ar is not shown for the flagged employee',
    ).toBeGreaterThan(0)
  })

  it('a row with client_approval: null renders «لم يصل بعد» and no act/reject buttons for that employee (this task\'s own defect (a))', async () => {
    serveC2()
    mount()
    await awaitSheetRead()

    await waitFor(() =>
      expect(
        screen.queryAllByText(PERSON3_NAME).length,
        'the not-yet-arrived employee (client_approval: null) is not on screen',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByText(/لم يصل بعد/).length,
      'client_approval: null does not render «لم يصل بعد» — it must never be shown as a synthesised «معلّق»/«غير مطلوب»',
    ).toBeGreaterThan(0)

    // Three employees are on screen (PERSON1, PERSON2, PERSON3); only PERSON3's earliest
    // day row carries no item, so only two act/reject controls may render.
    expect(
      screen.queryAllByTitle('اعتماد كشف اليوم').length,
      'the not-yet-arrived sheet renders an approval control it must not have',
    ).toBe(2)
    expect(
      screen.queryAllByTitle('رفض — يتطلب سبباً').length,
      'the not-yet-arrived employee renders a "رفض" control it must not have',
    ).toBe(2)
  })

  it('disables a reject until a selected requires_note code has three trimmed characters', async () => {
    serveC2(SHEET_RESPONSE, [REASON_CODE_REQUIRES_NOTE])
    mount()
    await awaitSheetRead()

    fireEvent.click(screen.getAllByTitle('رفض — يتطلب سبباً')[0]!)
    const reasonSelect = Array.from(document.querySelectorAll('select')).find((select) =>
      Array.from(select.options).some((option) => option.value === REASON_CODE_REQUIRES_NOTE.id),
    )
    if (!reasonSelect) throw new Error('the monthly reject modal has no reason-code select')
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

// ── the batch button's two server numbers ─────────────────────────────────────

describe('C-2 primary button states the server\'s two person-day numbers', () => {
  it('reads 54 and 5 from pending_count=59, flagged_count=5 while only 3 employees are served', async () => {
    serveC2()
    mount()
    await awaitSheetRead()

    const button = await waitFor(() => {
      const found = screen
        .queryAllByRole('button')
        .find((el) => /اعتماد/.test(el.textContent ?? '') && /مؤشَّر/.test(el.textContent ?? ''))
      if (!found) {
        throw new Error('no primary button states the approve/flagged counts (spec §5) — the prototype still counts rendered rows locally')
      }
      return found
    })
    expect(button.textContent, 'the button does not state 54 (= pending_count 59 − flagged_count 5)').toMatch(/54/)
    expect(button.textContent, 'the button does not state 5 (flagged_count)').toMatch(/\b5\b/)
    // This task's own defect (a): the OLD (wrong) formula, total_row_count(62) −
    // flagged_count(5) = 57, must never appear.
    expect(button.textContent, 'the button appears to be using total_row_count, not pending_count').not.toMatch(/57/)
  })
})

// ── the monthly batch post: period-derived date range (spec §5) ──────────────

describe('C-2 batch posts the period\'s date range, not a single day', () => {
  it('posts scope.date_from/date_to spanning the whole period and the server-verified expected_count', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-31T22:30:00Z'))
    serveC2()
    mount()
    await awaitSheetRead()

    try {
      const button = screen
        .queryAllByRole('button')
        .find((el) => /اعتماد/.test(el.textContent ?? '') && /مؤشَّر/.test(el.textContent ?? ''))
      if (button) fireEvent.click(button)
      const textarea = document.querySelector('textarea')
      if (textarea) fireEvent.change(textarea, { target: { value: 'دفعة شهرية اختبار — سبب صالح' } })
      const confirm = screen
        .queryAllByRole('button')
        .find((el) => /تأكيد|اعتماد الدفعة|تنفيذ/.test(el.textContent ?? '') && el !== button)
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
    const body = bodyOf(callsTo('POST', new RegExp(`/approvals/${STATION_ID}/batch$`))[0]) as {
      scope?: { department_id?: string; date_from?: string; date_to?: string }
      expected_count?: number
      filter?: { exclude_flagged?: boolean }
    }
    expect(body.scope?.department_id, 'scope.department_id is missing on the monthly batch').toBeTruthy()
    expect(body.scope?.date_from, `scope.date_from is not the period's first day (${PERIOD_FROM})`).toBe(PERIOD_FROM)
    expect(body.scope?.date_to, `scope.date_to is not the period's last day (${PERIOD_TO})`).toBe(PERIOD_TO)
    expect(body.expected_count, 'expected_count is not the server-verified 54').toBe(EXPECTED_APPROVE_COUNT)
    expect(body.filter?.exclude_flagged, 'filter.exclude_flagged is not true').toBe(true)
  })
})

// ── DS-54 ──────────────────────────────────────────────────────────────────

describe('C-2 is a touch screen (DS-54)', () => {
  it('gives every row action a ≥44px declared target and text-sm body', async () => {
    serveC2()
    mount()
    await awaitSheetRead()

    const targets = await waitFor(() => {
      const found = screen.queryAllByTitle(/اعتماد|رفض/)
      if (found.length === 0) throw new Error('no row action controls found to check for DS-54')
      return found
    })
    for (const el of targets) {
      expect(declaredTargetHeight(el), `a row action control declares no ≥44px target: ${el.getAttribute('title')}`).not.toBeNull()
      expect(declaredTargetHeight(el) ?? 0).toBeGreaterThanOrEqual(TOUCH_MIN_PX)
    }

    expect(
      document.querySelector('main')?.getAttribute('class') ?? '',
      'the touch screen main content is not text-sm density (DS-54)',
    ).toMatch(/text-sm/)
  })
})
