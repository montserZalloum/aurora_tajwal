import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PAY_CYCLE_END_MODES,
  PAY_CYCLE_KINDS,
  type PayCycleHalf,
  type PayCycleRow,
} from '@tajwal/contracts'
import P09FreeDateCycle from '../../src/pages/payroll/P09FreeDateCycle'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * P-9 «دورة التواريخ الحرة» against the real API (phase-5 spec §6.5 «P-9»).
 *
 * The §6.5 line: *"cycle form (start, end mode, population from participants,
 * packages/POs, pay model rule, advance batch); halves table; the single settlement;
 * window-breach alerts."* spec §4: `POST /pay-cycles` · `PUT /pay-cycles/{id}` ·
 * `POST /pay-cycles/{id}/participants` · `POST /pay-cycles/{id}/close-by-decision` ·
 * `GET /pay-cycles/{id}/halves`. FR-PAY-16 / §2.14: a free-date cycle is first-class, its
 * end is `planned_editable | open_closed_by_decision`, and attendance outside the window
 * raises `cycle_window_breach` rather than being absorbed silently.
 *
 * Payloads, from the contracts:
 *   - `createPayCycleSchema` / `updatePayCycleSchema` (`cycle.ts:17-52`)
 *   - `addPayCycleParticipantSchema` (`cycle.ts:55-63`) — routing + `personal_daily_rate`
 *     + `rate_source_document_key` (the المباشرات memo, §1.1 BR-18)
 *   - `payCycleHalfSchema` / `payCycleHalvesResponseSchema` (`cycle.ts:75-88`)
 *   - `closePayCycleByDecisionSchema` (`cycle.ts:91-94`)
 *   - `cycle_window_breach` is a contract queue kind (`enums.ts:306-313`,
 *     `PAYROLL_QUEUE_KINDS`), listed through the review-queue read the app already uses.
 *
 * Approved UI (PD-6): `P09FreeDateCycle.tsx` renders module-local `CYCLE_START`,
 * `POPULATION`, `PACKAGES` and `ADVANCE_BATCH`; the end-mode `Segmented` flips local
 * state only. Nothing reaches the network — every case is red.
 *
 * msw is not installed (PD-164): `vi.stubGlobal('fetch', …)` + `serve(method, path, reply)`
 * with a 501 `NoRouteInSpec` envelope.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P9 = screenDef('P-9')

const CYCLE_ID = '01CYCLE0000000000000000A'
const WORK_PACKAGE = '01WPKG0000000000000000A'
const PERSON_ID = '01PERSON00000000000000A'
const CONTRACT_ID = '01CONTRACT0000000000A'
const PAY_MODEL_RULE_ID = '01RULE00000000000000FLAT'
const ADVANCE_WINDOW_ID = '01ADVWINDOW00000000000001'
const CYCLE_LABEL = 'دورة 13/04/2026–17/05/2026 · مفتوحة'

function cycle(over: Partial<PayCycleRow> = {}): PayCycleRow {
  return {
    id: CYCLE_ID,
    legal_entity_id: 'TAJWAL',
    kind: 'free_date',
    period_start: '2026-04-13',
    period_end: '2026-05-17',
    end_mode: 'planned_editable',
    status: 'open',
    opened_by: 'USER-1',
    closed_by: null,
    work_package_ids: [WORK_PACKAGE],
    pay_model_rule_id: PAY_MODEL_RULE_ID,
    advance_batch_id: null,
    declared_standard_day_hours: 12,
    closed_at: null,
    close_decided_by: null,
    created_at: '2026-04-13T06:00:00+03:00',
    ...over,
  }
}

/** The two monthly halves of the 13 Apr–17 May reference cycle (§2.14). */
const HALVES: PayCycleHalf[] = [
  {
    year_month: '2026-04',
    accounting_period_id: '01PERIOD-APR',
    payslip_ids: ['01SLIP-APR-A', '01SLIP-APR-B'],
    payslip_summaries: [
      { id: '01SLIP-APR-A', period_ref: '2026-04', person_name_ar: 'رامي عوض أبو زيد', master_job_number: '80017' },
      { id: '01SLIP-APR-B', period_ref: '2026-04', person_name_ar: 'ليان عوض', master_job_number: '80018' },
    ],
  },
  {
    year_month: '2026-05',
    accounting_period_id: '01PERIOD-MAY',
    payslip_ids: ['01SLIP-MAY-A'],
    payslip_summaries: [{ id: '01SLIP-MAY-A', period_ref: '2026-05', person_name_ar: 'رامي عوض أبو زيد', master_job_number: '80017' }],
  },
]

const BREACH_ROW = {
  id: 'RQ-BREACH-1',
  kind: 'cycle_window_breach' as const,
  overdue: false,
  due_at: '2026-09-01T06:00:00+03:00',
  subject_ref: { pay_cycle_id: CYCLE_ID },
  subject_key: CYCLE_ID,
  evidence: { note: 'حضور بتاريخ 2026-05-19 خارج نافذة الدورة 13/4–17/5' },
  site_name_ar: 'الشت داون',
  person_name_ar: 'رامي عوض أبو زيد',
  status: 'open',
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
          message_en: `p09.spec.tsx has no route for ${method} ${url}`,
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

function serveBase() {
  serve('GET', /^\/api\/pay-cycles\/advance-windows(?:\?.*)?$/, { body: { rows: [] } })
  serve('GET', /^\/api\/work-packages(\?.*)?$/, {
    body: {
      rows: [{ id: WORK_PACKAGE, client_id: 'C-1', po_number: 'PO-SHD-2026-01', name: 'حشد الشت داون', status: 'نشطة' }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/persons(\?.*)?$/, {
    body: {
      rows: [{ id: PERSON_ID, master_job_number: '80017', name_ar: 'رامي عوض أبو زيد', status: 'active', sites: ['SHD'], attendance_types: ['يوميات'], tags: [], merged: false }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', new RegExp(`^/api/persons/${PERSON_ID}/contracts(\\?.*)?$`), {
    body: {
      rows: [{
        id: CONTRACT_ID,
        legal_entity_id: 'TAJWAL',
        person_id: PERSON_ID,
        person_name_ar: 'رامي عوض أبو زيد',
        site_id: 'SHD',
        site_name_ar: 'الشت داون',
        department_id: 'DEP-SHD',
        department_name_ar: 'قسم التشغيل',
        work_package_id: WORK_PACKAGE,
        job_title_id: 'JOB-80017',
        job_title_ar: 'مهندس مشروع',
        grade_id: null,
        contract_type_id: null,
        attendance_type: 'يوميات',
        effective_from: '2026-04-13',
        effective_to: null,
        pay_rate_kind: 'daily',
        billing_title_id: null,
        overtime_eligible: true,
        is_primary: true,
        pay_model_override_id: null,
        device_work_code: null,
      }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/sites(\?.*)?$/, {
    body: { rows: [{ id: 'SHD', legal_entity_id: 'TAJWAL', client_id: 'C-1', code: 'SHD', name_ar: 'الشت داون' }], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P9.path]}>
        <P09FreeDateCycle screen={P9} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

function panel(): HTMLElement {
  return (document.querySelector('.fixed.inset-0.z-50') as HTMLElement | null) ?? document.body
}

function clickIf(regex: RegExp, root: ParentNode = document): boolean {
  const button = Array.from(root.querySelectorAll('button')).find((b) => regex.test(b.textContent ?? ''))
  if (!button) return false
  fireEvent.click(button)
  return true
}

describe('P-9 declares the cycle with POST /pay-cycles (spec §6.5 P-9)', () => {
  it('posts the kind, the start, the end mode and the work packages', async () => {
    expect(P9.permission, 'P-9 registry permission drifted').toBe('payroll.cycle.read')
    serveBase()
    serve('POST', /^\/api\/pay-cycles$/, { body: { cycle: cycle() } })
    mount()
    await settle()

    if (!clickIf(/دورة جديدة|إعلان الدورة|إنشاء الدورة|حفظ/)) {
      throw new Error('P-9 offers no control that creates or declares the cycle')
    }
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/pay-cycles$/).length === 0) {
        throw new Error(
          'no cycle was ever posted — `P09FreeDateCycle.tsx` renders module-local CYCLE_START/CYCLE_END_FIXED ' +
            'and its end-mode Segmented only flips local state',
        )
      }
    })
    const body = bodyOf(callsTo('POST', /^\/api\/pay-cycles$/)[0])
    expect(PAY_CYCLE_KINDS, 'PAY_CYCLE_KINDS moved').toContain(body.kind as string)
    expect(String(body.period_start), 'the cycle has no start date').toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(PAY_CYCLE_END_MODES, 'PAY_CYCLE_END_MODES moved').toContain(body.end_mode as string)
    expect(Array.isArray(body.work_package_ids), 'the cycle names no work packages').toBe(true)
    expect(
      Object.keys(body).every((key) =>
        ['kind', 'period_start', 'period_end', 'end_mode', 'pay_model_rule_id', 'advance_batch_id', 'declared_standard_day_hours', 'work_package_ids'].includes(key),
      ),
      `the create body carries a key 'createPayCycleSchema' does not declare: ${Object.keys(body).join(', ')}`,
    ).toBe(true)
  })

  it('selects an overlapping P-6 request window without accepting a free-text id', async () => {
    serveBase()
    serve('GET', /^\/api\/pay-cycles\/advance-windows(?:\?.*)?$/, {
      body: {
        rows: [{
          id: ADVANCE_WINDOW_ID,
          scope_ref: 'كلية العاملين',
          opens_at: '2026-04-01T00:00:00.000Z',
          closes_at: '2026-05-31T23:59:59.000Z',
        }],
      },
    })
    serve('POST', /^\/api\/pay-cycles$/, { body: { cycle: cycle({ advance_batch_id: ADVANCE_WINDOW_ID }) } })
    mount()
    await waitFor(() => expect(screen.getByTestId('p9-advance-batch').querySelectorAll('option')).toHaveLength(2))
    fireEvent.change(screen.getByTestId('p9-advance-batch'), { target: { value: ADVANCE_WINDOW_ID } })
    if (!clickIf(/دورة جديدة|إعلان الدورة|إنشاء الدورة|حفظ/)) throw new Error('P-9 offers no control that creates the cycle')
    await waitFor(() => expect(callsTo('POST', /^\/api\/pay-cycles$/)).toHaveLength(1))
    expect(bodyOf(callsTo('POST', /^\/api\/pay-cycles$/)[0]).advance_batch_id).toBe(ADVANCE_WINDOW_ID)
    expect(callsTo('GET', /^\/api\/pay-cycles\/advance-windows\?/)[0]?.url).toContain('period_start=2026-04-13')
  })
})

describe('P-9 edits the end, adds participants and closes by decision (spec §6.5 P-9)', () => {
  it('PUTs /pay-cycles/{id} for the editable end', async () => {
    serveBase()
    serve('POST', /^\/api\/pay-cycles$/, { body: { cycle: cycle() } })
    serve('PUT', /^\/api\/pay-cycles\/[^/]+$/, { body: { cycle: cycle({ period_end: '2026-05-20' }) } })
    mount()
    await settle()
    if (!clickIf(/دورة جديدة|إعلان الدورة|إنشاء الدورة|حفظ/)) throw new Error('P-9 offers no cycle control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/pay-cycles$/).length === 0) throw new Error('no cycle to edit')
    })

    const endInput = document.querySelector('input[type="date"]') as HTMLInputElement | null
    if (endInput) fireEvent.change(endInput, { target: { value: '2026-05-20' } })
    if (!clickIf(/حفظ|تحديث|حفظ التعديل/)) throw new Error('P-9 offers no save-end control')

    await waitFor(() => {
      if (callsTo('PUT', /^\/api\/pay-cycles\/[^/]+$/).length === 0) {
        throw new Error('the editable end never reached PUT /pay-cycles/{id}')
      }
    })
    const [call] = callsTo('PUT', /^\/api\/pay-cycles\/[^/]+$/)
    expect(call.url).toBe(`/api/pay-cycles/${CYCLE_ID}`)
    expect(bodyOf(call)).toHaveProperty('period_end')
  })

  it('POSTs /pay-cycles/{id}/participants with routing, personal daily rate and its memo key', async () => {
    serveBase()
    serve('POST', /^\/api\/pay-cycles$/, { body: { cycle: cycle() } })
    serve('POST', /^\/api\/pay-cycles\/[^/]+\/participants$/, {
      body: { rows: [{ pay_cycle_id: CYCLE_ID, employment_contract_id: CONTRACT_ID, person_id: PERSON_ID, work_package_id: WORK_PACKAGE, routing: 'على_راتبه', joined_at: '2026-04-13T06:00:00+03:00', left_at: null, personal_daily_rate: '20.0000', rate_source_document_key: 'DOC-MOB-1' }], total_row_count: 1 },
    })
    mount()
    await settle()
    if (!clickIf(/دورة جديدة|إعلان الدورة|إنشاء الدورة|حفظ/)) throw new Error('P-9 offers no cycle control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/pay-cycles$/).length === 0) throw new Error('no cycle to add participants to')
    })

    if (!clickIf(/مشارك|إضافة مشارك|إضافة/)) throw new Error('P-9 offers no participant control')
    const rate = within(panel()).queryAllByRole('spinbutton')[0]
    if (rate) fireEvent.change(rate, { target: { value: '20.0000' } })
    if (!clickIf(/إضافة|حفظ|تأكيد/)) throw new Error('the participant form offers no save control')

    await waitFor(() => {
      if (callsTo('POST', /\/participants$/).length === 0) {
        throw new Error('the participant never reached POST /pay-cycles/{id}/participants')
      }
    })
    const body = bodyOf(callsTo('POST', /\/participants$/)[0])
    expect(['direct', 'على_راتبه'], 'the routing is not the contract vocabulary').toContain(body.routing)
    expect(typeof body.personal_daily_rate, 'the personal daily rate is not a money string').toBe('string')
    expect(body, 'the participant carries no rate_source_document_key').toHaveProperty('rate_source_document_key')
  })

  it('POSTs /pay-cycles/{id}/close-by-decision for the open-closed end', async () => {
    serveBase()
    serve('POST', /^\/api\/pay-cycles$/, { body: { cycle: cycle({ end_mode: 'open_closed_by_decision', period_end: null }) } })
    serve('POST', /^\/api\/pay-cycles\/[^/]+\/close-by-decision$/, {
      body: { cycle: cycle({ end_mode: 'open_closed_by_decision', status: 'closed', closed_at: '2026-05-17T18:00:00+03:00' }) },
    })
    mount()
    await settle()
    if (!clickIf(/دورة جديدة|إعلان الدورة|إنشاء الدورة|حفظ/)) throw new Error('P-9 offers no cycle control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/pay-cycles$/).length === 0) throw new Error('no cycle to close')
    })
    if (!clickIf(/إغلاق بقرار|إغلاق|إنهاء الدورة/)) throw new Error('P-9 offers no close-by-decision control')

    await waitFor(() => {
      if (callsTo('POST', /\/close-by-decision$/).length === 0) {
        throw new Error('the open-closed end never reached POST /pay-cycles/{id}/close-by-decision')
      }
    })
    const body = bodyOf(callsTo('POST', /\/close-by-decision$/)[0])
    expect(typeof body.closed_at, 'the close-by-decision body carries no instant').toBe('string')
  })
})

describe('P-9 the halves, the single settlement and the window breach (spec §6.5 P-9)', () => {
  it('renders the halves table from GET /pay-cycles/{id}/halves', async () => {
    serveBase()
    serve('POST', /^\/api\/pay-cycles$/, { body: { cycle: cycle() } })
    serve('GET', /^\/api\/pay-cycles\/[^/]+\/halves$/, {
      body: { pay_cycle_id: CYCLE_ID, rows: HALVES, total_row_count: HALVES.length },
    })
    mount()
    await settle()
    if (!clickIf(/دورة جديدة|إعلان الدورة|إنشاء الدورة|حفظ/)) throw new Error('P-9 offers no cycle control')
    await waitFor(() => {
      if (callsTo('GET', /\/halves$/).length === 0) {
        throw new Error('the halves table never read GET /pay-cycles/{id}/halves — it renders the local APR_DAYS/MAY_DAYS constants')
      }
    })
    // The served halves' period refs and payslip summaries are what the table must show.
    await waitFor(() => expect(document.body.textContent ?? '', 'the April half is absent').toContain('2026-04'))
    expect(document.body.textContent ?? '', 'the served half payslip name is absent').toContain('رامي عوض أبو زيد · 80017 · 2026-04')
    expect(document.body.textContent).not.toContain('01SLIP-APR-A')
  })

  it('surfaces the cycle_window_breach alerts from the queue kind', async () => {
    serveBase()
    serve('GET', /^\/api\/review-queue(\?.*)?$/, {
      body: {
        rows: [BREACH_ROW],
        total_row_count: 1,
        totals: { open: 1, overdue: 0, deferred: 0, escalated: 0, blocks_close: 0, unassigned: 1 },
        kinds: [],
      },
    })
    serve('GET', /^\/api\/pay-cycles\/[^/]+$/, { body: { cycle: cycle() } })
    mount()
    await settle()

    const reads = callsTo('GET', /^\/api\/review-queue(\?.*)?$/)
    if (reads.length === 0) {
      throw new Error('no capacity read asked the queue for `cycle_window_breach` — P-9 shows no window-breach alert source')
    }
    expect(reads.some((c) => c.url.includes('cycle_window_breach')), 'the queue was read but not for the cycle_window_breach kind').toBe(true)
    await waitFor(() =>
      expect(document.body.textContent ?? '', 'the served breach note is absent').toMatch(/خارج نافذة الدورة/),
    )
  })

  it('states the cycle\'s single settlement (one settlement, not one per half)', async () => {
    serveBase()
    serve('POST', /^\/api\/pay-cycles$/, { body: { cycle: cycle() } })
    serve('GET', /^\/api\/pay-cycles\/[^/]+\/halves$/, {
      body: { pay_cycle_id: CYCLE_ID, rows: HALVES, total_row_count: HALVES.length },
    })
    mount()
    await settle()
    if (!clickIf(/دورة جديدة|إعلان الدورة|إنشاء الدورة|حفظ/)) throw new Error('P-9 offers no cycle control')
    await waitFor(() => {
      if (callsTo('GET', /\/halves$/).length === 0) throw new Error('the halves table never read the server')
    })
    // Two halves, ONE settlement (FR-PAY-16): the screen states «تسوية واحدة».
    expect(document.body.textContent ?? '', 'the single settlement is not stated').toMatch(/تسوية واحدة|تسوية ممتدة/)
  })
})

// ── the entity's cycle list and selection (PD-421) ──────────────────────────

describe('P-9 lists the entity\'s cycles and selects one (PD-421)', () => {
  it('renders the served cycle list and selecting a cycle reads its halves', async () => {
    serveBase()
    serve('GET', /^\/api\/pay-cycles(\?.*)?$/, { body: { rows: [cycle()], total_row_count: 1 } })
    serve('GET', /^\/api\/pay-cycles\/[^/]+\/halves$/, {
      body: { pay_cycle_id: CYCLE_ID, rows: HALVES, total_row_count: HALVES.length },
    })
    mount()
    await settle()

    // The list renders the served cycle (P-9 could not show a cycle it did not create).
    await waitFor(
      () => expect(document.body.textContent ?? '', 'the served cycle summary is not listed').toContain(CYCLE_LABEL),
      { timeout: 1200 },
    )
    expect(document.body.textContent).not.toContain(CYCLE_ID)

    // Selecting it makes it the active cycle; the halves read follows.
    const select = await waitFor(() => {
      const found = [...document.querySelectorAll('select')].find((candidate) =>
        [...candidate.options].some((option) => option.value === CYCLE_ID),
      )
      if (!found) throw new Error('the list offers no cycle selector yet')
      return found as HTMLSelectElement
    }, { timeout: 1200 })
    fireEvent.change(select, { target: { value: CYCLE_ID } })

    await waitFor(() => {
      if (callsTo('GET', /\/halves$/).length === 0) {
        throw new Error('selecting a cycle did not read GET /pay-cycles/{id}/halves')
      }
    })
    await waitFor(
      () =>
        expect(
          document.body.textContent ?? '',
          'the selected cycle\'s served April half is absent',
        ).toContain('رامي عوض أبو زيد · 80017 · 2026-04'),
      { timeout: 1200 },
    )
    expect(document.body.textContent).not.toContain('01SLIP-APR-A')
  })
})
