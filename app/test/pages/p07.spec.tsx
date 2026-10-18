import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import P07Settlements from '../../src/pages/payroll/P07Settlements'
import { currentPeriod, shiftPeriod } from '../../src/lib/business-date'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * P-7 «التسويات والفروقات» against the real API (phase-5 spec §6.5 «P-7»).
 *
 * The §6.5 line this file is written to: *"categories from the A-6 lookup; signed
 * amounts; target period; status; only `settlement_component` lines."* spec §4's row:
 * `POST /settlement-components` · `PUT /settlement-components/{id}` →
 * `{payslip_id, settlement_category_id, amount, target_period, reason}`; amount SIGNED;
 * no free-text category. spec §2.13: a `settlement_component` carries a category from
 * the A-6 «فئات المخالصة» lookup, a signed amount and a target period.
 *
 * Payloads, from the contracts:
 *   - the category list is `GET /api/lookups/settlement-categories`
 *     (`LOOKUP_KINDS`, `packages/contracts/src/lookups.ts:244-251`); a row is
 *     `settlementCategoryRowSchema` = `{code, name_ar, sign}` + lookup meta
 *     (`lookups.ts`, `SETTLEMENT_SIGNS = [1, -1]`): the category is an ID, never a
 *     free-text Arabic label (spec §2.13 «free-text amounts are rejected»).
 *   - the create body is `createSettlementComponentInputSchema` (`settlement.ts:52-58`);
 *     the edit body is `updateSettlementComponentInputSchema` (`settlement.ts:62-67`) —
 *     the same four fields MINUS `payslip_id`.
 *   - `amount` is `moneyString` (`common.ts:78`), so a deduction crosses the wire as
 *     `'-40.0000'`, never as the JS number `-40` (INV-5).
 *
 * Approved UI (PD-6): `P07Settlements.tsx` reads `SETTLEMENTS` from `../../data/payroll`
 * and its category list is the module-local `CATEGORIES` Arabic array; «حفظ كمسوّدة»
 * prepends to a local `useState`. Nothing reaches the network — every case is red.
 *
 * PIN-NEEDED: spec §4 names no read for the settlement-component LIST, and
 * `api/src/money/payroll/payroll-component.controller.ts` registers only POST and PUT.
 * This file therefore exercises the edit path from the CREATE response's id (the two
 * mutations are all §4 guarantees); the screen's row list read is owed by a later task.
 *
 * msw is not installed (PD-164): the stub is `vi.stubGlobal('fetch', …)` with a
 * `serve(method, path, reply)` table and a 501 `NoRouteInSpec` envelope.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const P7 = screenDef('P-7')

const COMPONENT_ID = '01SETTLE00000000000000001'
const TARGET_PERIOD = currentPeriod()
const REASON = 'تصحيح شهر سابق — فرق ساعات مرصود في كشف أغسطس'

/** Distinctive A-6 names, so a screen still rendering its local `CATEGORIES` cannot pass. */
const CAT_HOURS = { id: 'CAT-HOURS', name_ar: 'فئة-ساعات-مميزة', sign: 1, archived_at: null, usage_count: 0 }
const CAT_DEDUCT = { id: 'CAT-ADMIN', name_ar: 'فئة-خصم-مميزة', sign: -1, archived_at: null, usage_count: 0 }
const CAT_BONUS = { id: 'CAT-BONUS', name_ar: 'فئة-مكافأة-مميزة', sign: 1, archived_at: null, usage_count: 0 }

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }
let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
let fetchMock: ReturnType<typeof vi.fn>

function serve(method: string, path: RegExp, reply: Reply) {
  routes.unshift({ method, path, reply })
}

function servePayrollPeriods(periods = [TARGET_PERIOD], earliest = periods[0] ?? null) {
  serve('GET', /^\/api\/payroll\/periods(\?.*)?$/, {
    body: {
      rows: periods.map((year_month) => ({
        accounting_period_id: null,
        department_id: 'DEPT-TEST',
        year_month,
        status: 'open',
        blocking: [],
        target_day: null,
        days_late: 0,
        alert: false,
        payment_run_status: null,
      })),
      total_row_count: periods.length,
      totals: {},
      earliest_year_month: earliest,
    },
  })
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
          message_en: `p07.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  servePayrollPeriods()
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

function serveCategories(categories = [CAT_HOURS, CAT_DEDUCT, CAT_BONUS]) {
  serve('GET', /^\/api\/lookups\/settlement-categories(\?.*)?$/, {
    body: { rows: categories, total_row_count: categories.length, totals: {} },
  })
  // The person picker the modal needs; §6.5 does not name it, so it is served from the
  // E-1 list envelope the rest of the app already uses (PD-94).
  serve('GET', /^\/api\/persons(\?.*)?$/, {
    body: {
      rows: [{ id: '01PERSON0000000000000042', master_job_number: '1021', name_ar: 'أحمد الرياحي', status: 'active', sites: ['JPMC'], attendance_types: ['شهري'], tags: [], merged: false }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/reason-codes(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[P7.path]}>
        <P07Settlements screen={P7} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function modal(): HTMLElement {
  return (document.querySelector('.fixed.inset-0.z-50') as HTMLElement | null) ?? document.body
}

function clickIf(regex: RegExp): boolean {
  const button = screen.queryAllByRole('button').find((b) => regex.test(b.textContent ?? ''))
  if (!button) return false
  fireEvent.click(button)
  return true
}

/** The category `<select>` inside the open «تسوية جديدة» modal. */
function categorySelect(): HTMLSelectElement {
  const select = within(modal())
    .queryAllByRole('combobox')
    .find((el) => /فئة|الفئة/.test((el.previousElementSibling?.textContent ?? '') + (el.parentElement?.textContent ?? '')))
  if (!select) throw new Error('P-7 exposes no category control in the settlement form')
  return select as HTMLSelectElement
}

async function openNewForm(): Promise<void> {
  if (!clickIf(/تسوية جديدة/)) throw new Error('P-7 offers no «تسوية جديدة» control')
  await waitFor(() => {
    if (!within(modal()).queryAllByRole('spinbutton').length) {
      throw new Error('the settlement form did not open')
    }
  })
}

/**
 * PD-423: the person control is a server-backed picker, not a `<select>` over the first
 * page. Type the name (≥2 characters), wait for `/persons?q=…`, then pick the option.
 */
async function pickPersonInModal(name: string) {
  const input = within(modal()).getByPlaceholderText('اسم أو رقم وظيفي…')
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: name } })
  // Wait for the debounced server search before picking — otherwise the first-page row
  // (still rendered while the debounce is pending) would be chosen and no q= would fire.
  await waitFor(
    () => expect(callsTo('GET', /^\/api\/persons\?q=/).length).toBeGreaterThan(0),
    { timeout: 2000 },
  )
  const option = await waitFor(() => within(modal()).getAllByTestId('person-picker-option')[0], {
    timeout: 2000,
  })
  fireEvent.click(option)
}

describe('P-7 categories come from the A-6 lookup, never the local array (spec §6.5 P-7)', () => {
  it('fills the category control with the SERVED lookup rows and posts their id', async () => {    expect(P7.permission, 'P-7 registry permission drifted').toBe('payroll.settlement_component.write')
    serveCategories()
    mount()
    await openNewForm()

    await waitFor(() => {
      if (callsTo('GET', /^\/api\/lookups\/settlement-categories(\?.*)?$/).length === 0) {
        throw new Error(
          'the category control never read GET /api/lookups/settlement-categories — it still renders the ' +
            'module-local `CATEGORIES` Arabic array',
        )
      }
    })
    const select = await waitFor(() => {
      const found = categorySelect()
      const values = Array.from(found.options).map((o) => o.value)
      if (!values.includes(CAT_HOURS.id)) throw new Error('the served lookup ids are not the option values yet')
      return found
    })
    const labels = Array.from(select.options).map((o) => o.textContent ?? '')
    expect(labels.some((l) => l.includes(CAT_HOURS.name_ar)), 'the served category name_ar is not an option label').toBe(true)
    // The local Arabic literals are gone: a category is an A-6 row id, not free text.
    expect(labels.join(' '), 'the local `CATEGORIES` labels are still offered').not.toContain('نقل داخلي')
  })

  it('searches the register with q= from the settlement form (PD-423)', async () => {
    serveCategories()
    mount()
    await openNewForm()

    await pickPersonInModal('أحمد الرياحي')

    await waitFor(
      () =>
        expect(
          callsTo('GET', /^\/api\/persons\?q=/).length,
          'the person picker never sent a q= search to GET /api/persons',
        ).toBeGreaterThan(0),
      { timeout: 2000 },
    )
  })
})

describe('P-7 shows and links carried transmitted differences', () => {
  it('shows open, acknowledged, and linked states and offers an acknowledged prior difference for a new proposal', async () => {
    const differenceBase = {
      legal_entity_id: 'TAJWAL',
      accounting_period_id: '01PERIOD00000000000000001',
      pay_cycle_id: null,
      person_id: '01PERSON0000000000000042',
      person_name_ar: 'أحمد الرياحي',
      period_ref: '2026-01',
      old_settlement_id: '01SETTLEMENT00000000000001',
      transmitted_file_id: '01PAYFILE0000000000000001',
      old_net: '100.0000',
      new_payroll_run_id: '01PAYRUN000000000000000001',
      new_payslip_ids: ['01PAYSLIP0000000000000001'],
      new_net: '110.0000',
      already_carried_amount: '0.0000',
      signed_delta: '10.0000',
      source_event_ids: ['01INPUTEVENT00000000000001'],
      created_at: '2026-10-18T10:00:00Z',
      acknowledged_by: null,
      acknowledged_at: null,
      reason_code_id: null,
      note: null,
      superseded_by: null,
      superseded_at: null,
      settlement_component_id: null,
    }
    serve('GET', /^\/api\/persons(\?.*)?$/, {
      body: { rows: [{ id: differenceBase.person_id, master_job_number: '1021', name_ar: differenceBase.person_name_ar, status: 'active', sites: [], attendance_types: [], tags: [], merged: false }], total_row_count: 1, totals: {} },
    })
    serveCategories()
    serve('GET', /^\/api\/settlement-components(\?.*)?$/, { body: { rows: [], total_row_count: 0, totals: {} } })
    serve('GET', /^\/api\/payroll\/transmitted-differences(\?.*)?$/, {
      body: {
        rows: [
          { ...differenceBase, id: '01DIFFERENCEOPEN0000000001', status: 'open', carry_status: 'open' },
          { ...differenceBase, id: '01DIFFERENCEACK00000000001', status: 'acknowledged', carry_status: 'acknowledged' },
          { ...differenceBase, id: '01DIFFERENCELINK0000000001', status: 'acknowledged', carry_status: 'linked', settlement_component_id: '01COMPONENT0000000000001' },
          { ...differenceBase, id: '01DIFFERENCESUPERSEDED001', status: 'superseded', carry_status: 'superseded', superseded_by: '01USER0000000000000000001', superseded_at: '2026-10-18T10:05:00Z' },
        ],
      },
    })
    mount()
    await waitFor(() => expect(screen.getAllByTestId(TESTIDS.p7.transmittedDifference)).toHaveLength(4))
    const rows = screen.getAllByTestId(TESTIDS.p7.transmittedDifference)
    expect(rows[0]?.textContent).toContain('بانتظار الإقرار')
    expect(rows[1]?.textContent).toContain('مُقرّ، بانتظار الربط بفروقات')
    expect(rows[2]?.textContent).toContain('مرتبط ببند فروقات لاحق')
    expect(rows[3]?.textContent).toContain('استُبدل بفرق أحدث')

    await openNewForm()
    const carriedSelect = await waitFor(() => screen.getByTestId(TESTIDS.p7.transmittedDifferenceSelect) as HTMLSelectElement)
    expect(Array.from(carriedSelect.options).map((option) => option.value)).toContain('01DIFFERENCEACK00000000001')
    expect(Array.from(carriedSelect.options).map((option) => option.value)).not.toContain('01DIFFERENCEOPEN0000000001')
    fireEvent.change(carriedSelect, { target: { value: '01DIFFERENCEACK00000000001' } })
    expect((screen.getByTestId(TESTIDS.p7.amount) as HTMLInputElement).value).toBe('10.0000')
  })
})

describe('P-7 can target a payroll month with no existing settlement components', () => {
  it('requests the next month so post-close corrections can target a later open period', async () => {
    const next = shiftPeriod(TARGET_PERIOD, 1)
    servePayrollPeriods([TARGET_PERIOD, next])
    serveCategories()
    mount()
    await openNewForm()
    await waitFor(() => expect(callsTo('GET', new RegExp(`/api/payroll/periods\\?.*to=${next}`)).length).toBeGreaterThan(0))
  })
  it('offers a prior month from the payroll period matrix in the new component form', async () => {
    servePayrollPeriods([TARGET_PERIOD], '2026-07')
    serve('GET', /^\/api\/payroll\/periods\?from=2026-07&to=/, {
      body: {
        rows: [TARGET_PERIOD, '2026-07'].map((year_month) => ({
          accounting_period_id: null,
          department_id: 'DEPT-TEST',
          year_month,
          status: 'open',
          blocking: [],
          target_day: null,
          days_late: 0,
          alert: false,
          payment_run_status: null,
        })),
        total_row_count: 2,
        totals: {},
        earliest_year_month: '2026-07',
      },
    })
    serveCategories()
    mount()
    await openNewForm()

    const target = await waitFor(() => {
      const select = within(modal()).getAllByRole('combobox').map((element) => element as HTMLSelectElement)
        .find((candidate) => Array.from(candidate.options).some((option) => option.value === TARGET_PERIOD))
      if (!select) throw new Error('P-7 has not rendered its target period select yet')
      if (!Array.from(select.options).some((option) => option.value === '2026-07')) {
        throw new Error('P-7 has not loaded the July payroll period option yet')
      }
      return select
    })
    fireEvent.change(target, { target: { value: '2026-07' } })
    expect(target.value).toBe('2026-07')
    expect(callsTo('GET', /^\/api\/payroll\/periods\?from=2026-07&to=/).length).toBeGreaterThan(0)
  })
})

describe('P-7 writes signed, typed settlement components (spec §6.5 P-7; spec §2.13)', () => {
  it('offers approval with a required reason for a pending general adjustment', async () => {
    serveCategories()
    serve('GET', /^\/api\/settlement-components(\?.*)?$/, { body: {
      rows: [{ id: COMPONENT_ID, person_id: '01PERSON0000000000000042', settlement_category_id: CAT_DEDUCT.id, amount: '0.0000', period_ref: TARGET_PERIOD, line_type: 'settlement_component', payable: false, adjustment_status: 'pending', adjustment_request: { amount: '-102.0000', settlement_category_id: CAT_DEDUCT.id, target_period: TARGET_PERIOD, reason: REASON }, adjustment_reason: REASON }],
      total_row_count: 1, totals: { positive_count: 0, negative_count: 1 },
    } })
    serve('POST', /^\/api\/settlement-components\/[^/]+\/approve$/, { body: { id: COMPONENT_ID } })
    mount()
    const approve = await screen.findByTestId(`p7-approve-${COMPONENT_ID}`)
    fireEvent.click(approve)
    expect((screen.getByTestId('p7-decision-submit') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByTestId('p7-decision-reason'), { target: { value: 'اعتماد خصم لمرة واحدة' } })
    fireEvent.click(screen.getByTestId('p7-decision-submit'))
    await waitFor(() => expect(callsTo('POST', /\/approve$/)).toHaveLength(1))
    expect(bodyOf(callsTo('POST', /\/approve$/)[0])).toEqual({ reason: 'اعتماد خصم لمرة واحدة' })
  })
  it('POSTs /settlement-components with the category id, the signed amount, the target period and a reason', async () => {
    serveCategories()
    serve('POST', /^\/api\/settlement-components$/, { body: { id: COMPONENT_ID } })
    mount()
    await openNewForm()
    await waitFor(() => categorySelect())

    // Choose the DEDUCTION category (sign −1) and the deduction sign of the amount.
    fireEvent.change(categorySelect(), { target: { value: CAT_DEDUCT.id } })
    const amount = within(modal()).getAllByRole('spinbutton')[0]
    fireEvent.change(amount, { target: { value: '40' } })
    if (!clickIf(/خصم|−|-/)) throw new Error('the form exposes no deduction-sign control')
    const textboxes = within(modal()).queryAllByRole('textbox')
    fireEvent.change(textboxes[textboxes.length - 1], { target: { value: REASON } })
    if (!clickIf(/حفظ كمسوّدة|حفظ|إرسال/)) throw new Error('the settlement form offers no save control')

    await waitFor(() => {
      if (callsTo('POST', /^\/api\/settlement-components$/).length === 0) {
        throw new Error('the settlement never left the browser — `submitNew()` prepends to a local `rows` useState')
      }
    })
    const body = bodyOf(callsTo('POST', /^\/api\/settlement-components$/)[0])
    expect(body.settlement_category_id, 'the body carries no A-6 category id').toBe(CAT_DEDUCT.id)
    expect(body.amount, 'the amount is not the SIGNED 4-dp money string').toBe('-40.0000')
    expect(typeof body.amount, 'the amount crossed the wire as a JS number, not a string').toBe('string')
    expect(body.target_period, 'the target period is not the served period').toBe(TARGET_PERIOD)
    expect(String(body.reason ?? '').length, 'the reason is missing or too short').toBeGreaterThanOrEqual(3)
    expect(typeof body.payslip_id, 'the component names no payslip').toBe('string')
    expect(
      Object.keys(body).sort(),
      'the create body is not `createSettlementComponentInputSchema`',
    ).toEqual(['amount', 'payslip_id', 'reason', 'settlement_category_id', 'target_period'])
  })

  it('edits the created component with PUT /settlement-components/{id} and no payslip_id', async () => {
    serveCategories()
    serve('POST', /^\/api\/settlement-components$/, { body: { id: COMPONENT_ID } })
    serve('PUT', /^\/api\/settlement-components\/[^/]+$/, { body: { id: COMPONENT_ID } })
    mount()
    await openNewForm()
    await waitFor(() => categorySelect())
    fireEvent.change(categorySelect(), { target: { value: CAT_BONUS.id } })
    const amount = within(modal()).getAllByRole('spinbutton')[0]
    fireEvent.change(amount, { target: { value: '50' } })
    const textboxes = within(modal()).queryAllByRole('textbox')
    fireEvent.change(textboxes[textboxes.length - 1], { target: { value: REASON } })
    if (!clickIf(/حفظ كمسوّدة|حفظ|إرسال/)) throw new Error('the settlement form offers no save control')
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/settlement-components$/).length === 0) throw new Error('no create to edit')
    })

    if (!clickIf(/تعديل|تحرير/)) throw new Error('P-7 offers no edit action on a component line')
    const editAmount = within(modal()).getAllByRole('spinbutton')[0]
    fireEvent.change(editAmount, { target: { value: '55' } })
    if (!clickIf(/حفظ|تحديث|تأكيد/)) throw new Error('the edit form offers no save control')

    await waitFor(() => {
      if (callsTo('PUT', /^\/api\/settlement-components\/[^/]+$/).length === 0) {
        throw new Error('the edit never reached PUT /settlement-components/{id} — `advance()` only flips local status')
      }
    })
    const [call] = callsTo('PUT', /^\/api\/settlement-components\/[^/]+$/)
    expect(call.url).toBe(`/api/settlement-components/${COMPONENT_ID}`)
    expect(Object.keys(bodyOf(call)).sort(), 'the edit body is not `updateSettlementComponentInputSchema`').toEqual([
      'amount',
      'reason',
      'settlement_category_id',
      'target_period',
    ])
  })
})
