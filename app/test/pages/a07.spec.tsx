import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ErrorEnvelope,
  LeaveTierRow,
  LeaveTypeResponse,
  LeaveTypeRow,
  LeaveTypesResponse,
} from '@tajwal/contracts'
import A07LeaveTypes from '../../src/pages/admin/A07LeaveTypes'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * A-7 «أنواع الإجازات» — the wired screen (`A07LeaveTypes.tsx`).
 *
 * `spec.md` («5. Frontend wiring», the A-7 row — the brief's «§6.5»):
 *
 *   > **A-7**: leave types table from `/leave-types`; tier editor as rows with
 *   > `condition_kind`, evidence flag, per-condition contiguity error rendered inline;
 *   > accrual window select; save posts and shows the completeness result for
 *   > `leave_policy`.
 *
 * The route table (`spec.md` §4) says the same in one line:
 *
 *   > `GET /leave-types` · `POST` · `PUT /leave-types/{id}` (tiers, window) | | A-7;
 *   > **completeness on save**
 *
 * `gate.md` §3 item 4: *"add a sick tier 4 (`medical_committee`, 29–42, 50 %) —
 * contiguity holds within the condition; add a gap (30–42) — inline error; save the
 * valid one…"*
 *
 * PINS.
 *   · `GET/PUT /leave-types` — spec.md §4 (route table).
 *   · `LeaveTypesResponse {rows, total_row_count}` — `packages/contracts/src/payroll/leave.ts:77`;
 *     `LeaveTypeResponse {leave_type, tiers, window_kind, contiguity_errors}` — `leave.ts:68`.
 *   · `LeaveTierRow` (`from_day`/`to_day`/`pay_percentage`/`condition_kind`/
 *     `condition_evidence_required`) — `packages/contracts/src/payroll/rows.ts:322-332`;
 *     `LeaveContiguityError {condition_kind, gap_from_day, gap_to_day, message_ar}` —
 *     `leave.ts:38-45`.
 *   · The 422 is `errors.ts`'s envelope (`ErrorEnvelope`, `errors.ts:13-19`) with
 *     `details.errors[]` — `api/src/money/payroll/leave/types.service.ts:114-143`.
 *   · Contiguity is asserted PER `condition_kind` — spec.md §1.4 (line 495), §2.7, and
 *     `leave.ts:16-18`.
 *   · PIN-NEEDED (see report): the tier EDITOR needs a single-type read, but §4's table
 *     and the landed `LeaveTypeController` expose `GET /leave-types` (rows only),
 *     `POST`, `PUT /leave-types/{id}` — no `GET /leave-types/{id}` and no tiers on the
 *     list. This file serves `GET /api/leave-types/{id}` → `LeaveTypeResponse` (the
 *     PUT sibling, same schema) and fails until that read exists.
 *
 * The approved page (PD-6) today reads `LEAVE_TYPES` from `app/src/data` and the
 * screen-local `TIERS_BY_CODE` / `CAP_DAYS`; `saveTiers()` only flashes a toast. No
 * request leaves the browser. Every assertion below fails on that state.
 *
 * `pnpm typecheck` compiles this file against today's tree (`A07LeaveTypes.tsx` exists;
 * `app/src/api/leave.ts` — the wiring lane's module — is NOT imported).
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A7 = screenDef('A-7')

// ── the fixture: two served types, the sick one carrying the statutory ladder ─

const ANNUAL_ID = '01LEAVETYPE0000000ANNUAL1'
const SICK_ID = '01LEAVETYPE0000000SICK01'
const ANNUAL_NAME = 'إجازة اختبارية (سنوية)'
const SICK_NAME = 'إجازة اختبارية (مرضية)'
const LEDGER = '2026-01-04T07:00:00.000Z'

const ANNUAL: LeaveTypeRow = {
  id: ANNUAL_ID,
  legal_entity_id: 'TAJWAL',
  kind: 'annual',
  name_ar: ANNUAL_NAME,
  annual_entitlement_days: '14.00',
  accrual_rule: 'monthly_pro_rata',
  carries_over: true,
  expires_with_contract_year: false,
  balance_cap_days: '45.00',
  requires_document: false,
  direct_grant: false,
  counts_toward_rest_week: true,
  archived_at: null,
  created_at: LEDGER,
}

const SICK: LeaveTypeRow = {
  id: SICK_ID,
  legal_entity_id: 'TAJWAL',
  kind: 'sick',
  name_ar: SICK_NAME,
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

function tier(
  sequence: number,
  fromDay: number,
  toDay: number,
  payPercentage: string,
  conditionKind: string,
  evidenceRequired: boolean,
): LeaveTierRow {
  return {
    leave_type_id: SICK_ID,
    legal_entity_id: 'TAJWAL',
    sequence,
    from_day: fromDay,
    to_day: toDay,
    pay_percentage: payPercentage,
    condition_kind: conditionKind,
    condition_evidence_required: evidenceRequired,
  }
}

const SICK_TIERS_BASE: LeaveTierRow[] = [
  tier(1, 1, 14, '100.00', 'none', false),
  tier(2, 15, 28, '100.00', 'hospitalised', true),
  tier(3, 15, 28, '50.00', 'medical_committee', true),
]

const TYPES_RESPONSE: LeaveTypesResponse = {
  rows: [ANNUAL, SICK],
  total_row_count: 2,
  totals: {},
}

function typeResponse(rows: LeaveTypeRow[] = [ANNUAL, SICK], tiers = SICK_TIERS_BASE): LeaveTypeResponse {
  return {
    leave_type: rows[1],
    tiers,
    window_kind: 'per_contract_year',
    contiguity_errors: [],
  }
}

/**
 * The 422 a save with a hole returns: `types.service.ts:114-143`'s envelope, verbatim.
 * `details.errors[]` is the per-`condition_kind` finding A-7 renders INLINE; the hole is
 * days 30–42 (gate.md §3.4's gap).
 */
const CONTIGUITY_422: ErrorEnvelope = {
  code: 'ValidationFailed',
  message_ar: 'شرائح الإجازة «SICK-T» غير متصلة — يوجد شرط لا تغطي شرائحه أيامه كاملة',
  message_en: 'leave tiers of SICK-T are not contiguous: medical_committee days 30–42',
  details: {
    condition_kind: 'medical_committee',
    gap_from_day: 30,
    gap_to_day: 42,
    errors: [
      {
        condition_kind: 'medical_committee',
        gap_from_day: 30,
        gap_to_day: 42,
        message_ar: 'الشرائح غير متصلة داخل الشرط «medical_committee» — الفجوة من اليوم 30 إلى 42',
        message_en: 'tiers are not contiguous within condition medical_committee: gap 30–42',
      },
    ],
    fields: [
      {
        path: 'tiers.medical_committee',
        code: 'not_contiguous',
        message_ar: 'فجوة أو تداخل في الشرائح',
        message_en: 'gap or overlap at days 30–42',
      },
    ],
  },
  trace_id: '01TRACE000000000A07CONT01',
}

// ── the fetch stub (PD-164 — no msw) ────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

function serve(method: string, path: RegExp, reply: Reply) {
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
          message_en: `a07.spec.tsx has no route for ${method} ${url}`,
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

function serveA7(put: Reply = { body: typeResponse() }, post: Reply = {
  body: { leave_type: { ...ANNUAL, id: '01LEAVETYPE0000000NEW0001', kind: 'other' }, tiers: [], window_kind: 'per_contract_year', contiguity_errors: [] },
}, types: LeaveTypesResponse = TYPES_RESPONSE) {
  // The fetch harness routes on pathname; the assertions below check the complete URL so
  // a screen that forgets the shared page contract cannot pass by matching the path only.
  serve('GET', /^\/api\/leave-types(?:\?.*)?$/, { body: types })
  serve('GET', new RegExp(`^/api/leave-types/${SICK_ID}$`), { body: typeResponse() })
  serve('GET', new RegExp(`^/api/leave-types/${ANNUAL_ID}$`), {
    body: { leave_type: ANNUAL, tiers: [], window_kind: 'per_contract_year', contiguity_errors: [] },
  })
  serve('PUT', new RegExp(`^/api/leave-types/${SICK_ID}$`), put)
  serve('PUT', new RegExp(`^/api/leave-types/${ANNUAL_ID}$`), put)
  serve('POST', /^\/api\/leave-types(?:\?.*)?$/, post)
}

function openCreateModal() {
  const button = screen.getByRole('button', { name: 'نوع إجازة جديد' })
  fireEvent.click(button)
  return document.querySelector('.fixed.inset-0.z-50 > div') as HTMLElement
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A7.path]}>
        <A07LeaveTypes screen={A7} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function bodyOf(call: { init: RequestInit } | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body ?? '{}')) as Record<string, unknown>
}

/**
 * Best-effort preludes: on today's page no request leaves the browser, so each `it()`
 * below must fail on ITS OWN assertion (the route, the tier row, the inline 422), not on
 * a shared setup helper.
 */
async function awaitTypes() {
  try {
    await waitFor(
      () =>
        expect(
          callsTo('GET', /^\/api\/leave-types\?page=1&limit=500$/).length,
          'A-7 sent no paged request to GET /api/leave-types — the table is still `LEAVE_TYPES` from app/src/data',
        ).toBeGreaterThan(0),
      { timeout: 1200 },
    )
  } catch {
    // The case's own assertion is the red.
  }
}

/** Select the served sick type in the left list (its row is the click target). */
async function selectSick() {
  try {
    const cell = await waitFor(() => {
      const found = screen.queryByText(SICK_NAME)
      if (!found) throw new Error('the served sick type is not in the table yet')
      return found
    }, { timeout: 1200 })
    const row = cell.closest('tr')
    if (row) {
      fireEvent.click(row)
      // The tier editor's single-type read (PIN-NEEDED: `GET /leave-types/{id}`).
      await waitFor(
        () =>
          expect(
            callsTo('GET', new RegExp(`^/api/leave-types/${SICK_ID}$`)).length,
          ).toBeGreaterThan(0),
        { timeout: 1200 },
      )
    }
  } catch {
    // The case's own assertion is the red.
  }
}

/**
 * The tier editor's own `<table>`: the only table whose header names «تسلسل» (the left
 * list is a `DataTable` whose columns include name and semantic kind.
 */
function tierRows(): HTMLElement[] {
  const table = [...document.querySelectorAll('table')].find((t) =>
    /تسلسل/.test(t.querySelector('thead')?.textContent ?? ''),
  )
  if (!table) throw new Error('the tier editor table is not on screen')
  return [...table.querySelectorAll('tbody tr')] as HTMLElement[]
}

// ── the leave-types read (spec §5 A-7) ──────────────────────────────────────

describe('A-7 renders the served leave types, not the prototype catalogue', () => {
  it('calls GET /api/leave-types and draws the served names', async () => {
    serveA7()
    mount()
    await awaitTypes()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/leave-types\?page=1&limit=500$/).length,
        'A-7 sent no paged request to GET /api/leave-types — the table is still `LEAVE_TYPES` from app/src/data',
      ).toBeGreaterThan(0),
    )
    expect(callsTo('GET', /^\/api\/leave-types\?page=1&limit=500$/)[0]?.url).toBe('/api/leave-types?page=1&limit=500')
    await waitFor(() =>
      expect(screen.getAllByText(ANNUAL_NAME).length, 'the served annual type is not drawn').toBeGreaterThan(0),
    )
    expect(screen.getAllByText(SICK_NAME).length).toBeGreaterThan(0)

    const nameCells = [...document.querySelectorAll('[data-col-key="name"]')]
    for (const prototypeOnly of ['إجازة سنوية', 'إجازة مرضية', 'إجازة بدون راتب']) {
      expect(
        nameCells.some((cell) => cell.textContent?.includes(prototypeOnly)),
        `«${prototypeOnly}» is still in A-7's NAME column — the seed fallback was not removed`,
      ).toBe(false)
    }
    const kindCells = [...document.querySelectorAll('[data-col-key="kind"]')]
    expect(kindCells.some((cell) => cell.textContent?.trim() === 'إجازة سنوية'), 'the annual kind is shown in its own column').toBe(true)
    expect(kindCells.some((cell) => cell.textContent?.trim() === 'إجازة مرضية'), 'the sick kind is shown in its own column').toBe(true)
  })
})

describe('A-7 creates a complete leave type with its tier schedule', () => {
  it('offers a kind used only by an archived type', async () => {
    serveA7(undefined, undefined, {
      rows: [ANNUAL, { ...SICK, id: '01LEAVETYPE0000000ARCHIVED', archived_at: LEDGER }],
      total_row_count: 2,
      totals: {},
    })
    mount()
    await awaitTypes()
    openCreateModal()
    expect([...((screen.getByTestId('a7-create-kind') as HTMLSelectElement).options)].map((option) => option.value)).toEqual([
      'sick', 'bereavement', 'unpaid', 'other',
    ])
  })

  it('POSTs a single explicit 0% tier as part of the create request', async () => {
    serveA7()
    mount()
    await awaitTypes()
    openCreateModal()
    expect([...((screen.getByTestId('a7-create-kind') as HTMLSelectElement).options)].map((option) => option.value)).toEqual(['bereavement', 'unpaid', 'other'])

    fireEvent.change(screen.getByPlaceholderText('مثال: إجازة تفرغ رياضي'), { target: { value: 'إجازة بلا أجر' } })
    fireEvent.change(screen.getByTestId('a7-create-tier-percentage'), { target: { value: '0' } })
    const save = screen.getAllByRole('button', { name: 'حفظ' }).at(-1)!
    fireEvent.click(save)

    await waitFor(() => expect(callsTo('POST', /^\/api\/leave-types(?:\?.*)?$/)).toHaveLength(1))
    const body = bodyOf(callsTo('POST', /^\/api\/leave-types(?:\?.*)?$/)[0])
    expect(body.kind).toBe('other')
    expect(body.tiers).toEqual([
      expect.objectContaining({ sequence: 1, from_day: 1, to_day: null, pay_percentage: '0.00', condition_kind: 'none' }),
    ])
  })

  it('lets an administrator choose the first-year proration policy on an existing leave type', async () => {
    serveA7()
    mount()
    await awaitTypes()
    const annual = await waitFor(() => {
      const cell = [...document.querySelectorAll('[data-col-key="name"]')]
        .find((candidate) => candidate.textContent?.includes(ANNUAL_NAME))
      if (!cell) throw new Error('the served annual type row is not rendered yet')
      return cell.closest('tr')
    })
    expect(annual, 'the annual type row is served').not.toBeNull()
    fireEvent.click(annual!)
    await waitFor(() => expect(callsTo('GET', new RegExp(`^/api/leave-types/${ANNUAL_ID}$`))).toHaveLength(1))

    const accrual = screen.queryByTestId('a7-accrual-rule') as HTMLSelectElement | null
    expect(accrual, 'the settings editor exposes the per-type accrual policy').not.toBeNull()
    expect([...accrual!.options].map((option) => option.value)).toContain('annual_grant_prorated_first_year')
    expect(screen.getByTestId('a7-accrual-rule-hint').textContent).toContain('سنة الالتحاق')

    fireEvent.change(accrual!, { target: { value: 'annual_grant_prorated_first_year' } })
    fireEvent.click(screen.getByTestId('a7-save-tiers'))
    await waitFor(() => expect(callsTo('PUT', new RegExp(`^/api/leave-types/${ANNUAL_ID}$`))).toHaveLength(1))
    expect(bodyOf(callsTo('PUT', new RegExp(`^/api/leave-types/${ANNUAL_ID}$`))[0]).accrual_rule)
      .toBe('annual_grant_prorated_first_year')
  })

  it('keeps Save disabled after all create tier rows are removed', async () => {
    serveA7()
    mount()
    await awaitTypes()
    const dialog = openCreateModal()
    fireEvent.change(screen.getByPlaceholderText('مثال: إجازة تفرغ رياضي'), { target: { value: 'إجازة بدون شرائح' } })
    const save = within(dialog).getByRole('button', { name: 'حفظ' })

    const row = dialog.querySelector('tbody tr')
    expect(row, 'the create modal starts with its first tier row').not.toBeNull()
    fireEvent.click(row!.querySelector('button')!)

    expect((save as HTMLButtonElement).disabled).toBe(true)
    expect(callsTo('POST', /^\/api\/leave-types(?:\?.*)?$/)).toHaveLength(0)
  })

  it('shows create contiguity errors inside the modal and keeps it open', async () => {
    serveA7(undefined, { status: 422, body: CONTIGUITY_422 })
    mount()
    await awaitTypes()
    const dialog = openCreateModal()
    fireEvent.change(screen.getByPlaceholderText('مثال: إجازة تفرغ رياضي'), { target: { value: 'إجازة بشرائح متقطعة' } })
    fireEvent.change(screen.getByTestId('a7-create-tier-to'), { target: { value: '2' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }))

    expect(await within(dialog).findByText(CONTIGUITY_422.message_ar as string)).toBeTruthy()
    expect(dialog.isConnected).toBe(true)
  })
})

// ── the tier editor (spec §5 A-7: rows with condition_kind + evidence flag) ──

describe('A-7 edits the served tiers per condition_kind with their evidence flag', () => {
  it('draws one row per served tier, each with its condition_kind and evidence flag', async () => {
    serveA7()
    mount()
    await awaitTypes()
    await selectSick()

    // The base ladder is contiguous within each condition (tiers 2 and 3 BOTH cover
    // 15–28 and differ only by condition — spec.md §1.4 line 495).
    await waitFor(() =>
      expect(
        tierRows().length,
        'the tier editor does not draw the served ladder — it is still `TIERS_BY_CODE`',
      ).toBe(SICK_TIERS_BASE.length),
    )

    const rows = tierRows()
    const conditionValues = rows
      .map((row) => row.querySelector('select') as HTMLSelectElement | null)
      .map((select) => select?.value)
    expect(conditionValues).toContain('hospitalised')
    expect(conditionValues).toContain('medical_committee')

    // The evidence flag rides the row: the two conditional tiers require it.
    const hospitalised = rows.find(
      (row) => (row.querySelector('select') as HTMLSelectElement | null)?.value === 'hospitalised',
    )!
    const committee = rows.find(
      (row) =>
        (row.querySelector('select') as HTMLSelectElement | null)?.value === 'medical_committee',
    )!
    expect((hospitalised.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true)
    expect((committee.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true)
  })

  it('POSTs the edited ladder and the accrual window on save (tiers + window)', async () => {
    serveA7()
    mount()
    await awaitTypes()
    await selectSick()

    // Add the fourth tier and set it to the gate's own row: 29–42, 50 %,
    // `medical_committee`, evidence required (gate.md §3.4). It extends the
    // `medical_committee` condition without breaking its contiguity (15–42).
    const add = await waitFor(() => {
      const found = screen
        .queryAllByRole('button')
        .find((button) => /إضافة شريحة/.test(button.textContent ?? ''))
      if (!found) throw new Error('the tier editor offers no «إضافة شريحة» control')
      return found as HTMLButtonElement
    })
    fireEvent.click(add)

    const row = await waitFor(() => {
      const rows = tierRows()
      const last = rows[rows.length - 1]
      if (!last || last.querySelectorAll('input').length < 3) {
        throw new Error('the added tier row has no editable cells')
      }
      return last
    })
    const numeric = [...row.querySelectorAll('input[type="number"]')] as HTMLInputElement[]
    fireEvent.change(numeric[0], { target: { value: '29' } })
    fireEvent.change(numeric[1], { target: { value: '42' } })
    fireEvent.change(numeric[2], { target: { value: '50' } })
    const condition = row.querySelector('select') as HTMLSelectElement
    fireEvent.change(condition, { target: { value: 'medical_committee' } })
    const evidence = row.querySelector('input[type="checkbox"]') as HTMLInputElement
    if (!evidence.checked) fireEvent.click(evidence)

    const save = screen
      .queryAllByRole('button')
      .find((button) => /حفظ الجدول/.test(button.textContent ?? '')) as HTMLButtonElement
    fireEvent.click(save)

    await waitFor(
      () =>
        expect(
          callsTo('PUT', new RegExp(`^/api/leave-types/${SICK_ID}$`)).length,
          'the save sent nothing to PUT /api/leave-types/{id} — it still only flashes a local toast',
        ).toBeGreaterThan(0),
      { timeout: 3000 },
    )

    const body = bodyOf(callsTo('PUT', new RegExp(`^/api/leave-types/${SICK_ID}$`))[0])
    // `updateLeaveTypeSchema` (`leave.ts:65`) carries the full ladder and the window.
    expect(Array.isArray(body.tiers), 'the save body carries no `tiers`').toBe(true)
    expect(
      typeof body.window_kind,
      'the save body carries no `window_kind`',
    ).toBe('string')
    expect(Object.hasOwn(body, 'kind'), 'the immutable kind is omitted from PUT').toBe(false)
    expect(screen.getByTestId('a7-kind').textContent?.trim()).toBe('إجازة مرضية')
    expect(screen.getByTestId('a7-kind').tagName).toBe('SPAN')

    const tiers = body.tiers as Array<Record<string, unknown>>
    const added = tiers.find((t) => t.from_day === 29)
    expect(added, 'the added 29–42 tier is not in the save body').toBeTruthy()
    expect(added?.to_day).toBe(42)
    expect(added?.condition_kind).toBe('medical_committee')
    expect(
      String(added?.pay_percentage),
      'the tier percentage is not the decimal string the schema requires (INV-5)',
    ).toMatch(/^50(\.0+)?$/)

    // The completeness result: the server accepted it, so the screen shows no inline
    // contiguity error and confirms the save (spec §4: «completeness on save»).
    await waitFor(() =>
      expect(
        screen.queryByText(CONTIGUITY_422.message_ar as string),
        'a contiguous ladder still shows the contiguity error',
      ).toBeNull(),
    )
    expect(
      screen.getAllByText(/تم حفظ|تم الحفظ|حُفظ|اكتمل/).length,
      'a successful save shows no confirmation of the completeness result',
    ).toBeGreaterThan(0)
  })
})

// ── the inline 422 (spec §5 A-7; gate.md §3.4) ──────────────────────────────

describe('A-7 renders a per-condition contiguity gap INLINE from details.errors[]', () => {
  it('shows the 422 errors[].message_ar and the gap days, and swallows nothing', async () => {
    serveA7({ status: 422, body: CONTIGUITY_422 })
    mount()
    await awaitTypes()
    await selectSick()

    const save = screen
      .queryAllByRole('button')
      .find((button) => /حفظ الجدول/.test(button.textContent ?? '')) as HTMLButtonElement
    fireEvent.click(save)

    await waitFor(
      () =>
        expect(
          callsTo('PUT', new RegExp(`^/api/leave-types/${SICK_ID}$`)).length,
          'the save sent nothing to PUT /api/leave-types/{id}',
        ).toBeGreaterThan(0),
      { timeout: 3000 },
    )

    // `types.service.ts:116-122` builds one finding PER condition and puts them in
    // `details.errors[]`; A-7 renders them inline, so the operator sees WHICH condition
    // and WHICH days — never only a generic top-line.
    const perError = (CONTIGUITY_422.details as { errors: Array<{ message_ar: string }> }).errors[0]
      .message_ar
    await waitFor(() =>
      expect(
        screen.getAllByText(perError).length,
        'the per-condition `details.errors[].message_ar` is not rendered inline — the refusal was swallowed',
      ).toBeGreaterThan(0),
    )
    // The gap's own bounds (30 → 42) are on screen, not just the condition name.
    const text = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(text(), 'the gap start day is not shown').toMatch(/30/)
    expect(text(), 'the gap end day is not shown').toMatch(/42/)
  })
})
