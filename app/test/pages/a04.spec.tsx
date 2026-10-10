import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ClientRow,
  CommercialContractRow,
  GradeRow,
  HourClass,
  JobTitleRow,
  PriceListItemDiffRow,
  PriceListItemRow,
  PriceListRow,
} from '@tajwal/contracts'
import A04PriceLists from '../../src/pages/admin/A04PriceLists'
import { TESTIDS } from '../../src/testids'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * A-4 «قوائم الأسعار» against the real API (spec §5, the A-4 bullet).
 *
 * Automates gate.md §3 check 9 in full — *"edit three price-list cells → the diff
 * modal lists exactly three changes; confirm; the active list is locked and clone
 * works"* — which is CONVENTIONS §4's «no bulk change without a preview» wearing a
 * screen. The rule the whole file exists to hold down: the matrix editor posts the
 * matrix to `?preview=true` FIRST, shows what moved, and **writes nothing** until a
 * human confirms; an ACTIVE list is not editable at all and clone is the way through
 * (DS-59). What is left for a human at the gate is confirming it against a running
 * server, not discovering whether it works.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `PRICE_LISTS`, `PRICE_ROWS`, `JOB_TITLES` and `HOUR_CLASSES`
 * constants — `buildMatrix()` in `A04PriceLists.tsx` *synthesises* a rate card for
 * every client it has no data for — so every assertion below fails, and that is the
 * point.
 *
 * Written red by the orchestrator; made green by the A-4 wiring task
 * (`app/src/api/org.ts` + `A04PriceLists.tsx`).
 *
 * Three deliberate choices worth stating once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md suggests msw; msw is
 *   not installed and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and the
 *   five p0 page specs already share a working fetch-stub pattern. One convention
 *   beats two.
 *
 *   No `app/src/api/org.ts` is imported. That module does not exist yet — the wiring
 *   lane creates it — and a spec that imports it would not compile, which is a broken
 *   build rather than a red test. The page is mounted and `fetch` is stubbed under it,
 *   so the lane is free to shape its own hooks as long as the requests are these.
 *
 *   Every mocked payload is the shape the server really sends, and the row types are
 *   imported from `@tajwal/contracts` so a fixture below cannot quietly invent a field
 *   the API does not have: `GET /price-lists` and `POST …/clone` are `PriceListRow`
 *   (snake_case, `valid_from`/`valid_to` as `::text` dates) from `PriceListController`,
 *   `GET /price-lists/{id}/items` is `ListResponse<PriceListItemRow>`, and the diff is
 *   `PriceListItemsDiffResponse` — declared at the bottom of `price-list.controller.ts`
 *   with the three named arrays BESIDE the flat `rows`, deliberately, because the
 *   counts are the sentence the modal leads with. A spec that passes against a shape
 *   the server never sends has proved nothing.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A4 = screenDef('A-4')

// ── the fixture: Cementra's rate card, this year's and next year's ──────────
//
// spec §6 seeds `PRICE_LISTS` + `PRICE_ROWS` into `price_list` + `price_list_item`,
// and the corpus only ever reconstructed ONE client's card — Cementra's. The other
// six lists are seeded EMPTY, which `api/db/seed/p1/price-lists.ts` argues for at
// length: phase 7 reports an unpriced bucket as a billing gap rather than pricing it
// at zero, and seeding invented rates would hide exactly that behind plausible
// numbers. The prototype does the opposite — `buildMatrix()` invents a card for every
// client — so an unpriced list has a case of its own below.

const CLIENT = '01CLIENT000000000000CEM01'
const CONTRACT = '01CONTRACT0000000000CEM01'

/** The 2026 card, in force and therefore immutable. */
const ACTIVE = '01PRICELIST00000000ACTIVE'
/** Next year's card: the clone of the active one, still a draft, still editable. */
const DRAFT = '01PRICELIST000000000DRAFT'
/** A list created and never priced — `POST /price-lists` and nothing after it. */
const BLANK = '01PRICELIST000000000BLANK'
/** What `POST /price-lists/{ACTIVE}/clone` hands back in the clone case. */
const CLONE = '01PRICELIST000000000CLONE'

const MECH = '01JOBTITLE0000000000MECH1'
const MECH_B = '01GRADE00000000000MECH_B1'
const GENERAL = '01JOBTITLE00000000GENERAL'
const GENERAL_D = '01GRADE000000000GENERAL_D'
const SUPERVISOR = '01JOBTITLE000000000SUPER1'
const SUPERVISOR_A = '01GRADE0000000000SUPER_A1'

const MECH_NAME = 'فني ميكانيك'
const MECH_GRADE_NAME = 'درجة ب'
const GENERAL_NAME = 'عامل عام'
const GENERAL_GRADE_NAME = 'درجة د'
const SUPERVISOR_NAME = 'مشرف موقع'
const SUPERVISOR_GRADE_NAME = 'درجة أ'

/** Both versions share one explicit series. */
const SERIES = 'SERIES-PL-CL-01'

function priceList(over: Partial<PriceListRow> & Pick<PriceListRow, 'id'>): PriceListRow {
  return {
    legal_entity_id: 'TAJWAL',
    commercial_contract_id: CONTRACT,
    series_id: over.series_id ?? SERIES,
    name_ar: 'أسعار سمنترا',
    valid_from: '2026-01-01',
    valid_to: null,
    status: 'draft',
    cloned_from_id: null,
    created_by: 'seed',
    // `PRICE_LIST_COLUMNS` selects `created_at::text`, so it arrives in Postgres's
    // own text form and not as an ISO instant. Nothing on A-4 renders it; it is here
    // because a fixture that quietly reshapes a column teaches the next reader wrong.
    created_at: '2026-01-04 08:12:00+00',
    ...over,
  }
}

const activeList = priceList({
  id: ACTIVE,
  valid_from: '2026-01-01',
  valid_to: '2026-12-31',
  status: 'active',
})

/**
 * The successor. Same `code`, later `valid_from`, `cloned_from_id` pointing back —
 * «the pair (code, valid_from) is what tells the two versions apart»
 * (`clonePriceListSchema`). A list that shows only names shows two identical rows.
 */
const draftList = priceList({
  id: DRAFT,
  valid_from: '2027-01-01',
  valid_to: null,
  status: 'draft',
  cloned_from_id: ACTIVE,
})

const blankList = priceList({
  id: BLANK,
  series_id: 'SERIES-PL-CL-99',
  valid_from: '2027-07-01',
  valid_to: null,
  status: 'draft',
})

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
function listOf<T>(rows: T[], totals: Record<string, unknown> = {}) {
  return { rows, total_row_count: rows.length, totals }
}

function item(
  priceListId: string,
  billingTitleId: string,
  gradeId: string,
  hourClass: HourClass,
  unitRate: string,
): PriceListItemRow {
  return {
    price_list_id: priceListId,
    billing_title_id: billingTitleId,
    grade_id: gradeId,
    hour_class: hourClass,
    // NUMERIC(18,4), handed back by `ITEM_COLUMNS` as `unit_rate::text` — four
    // decimals, always, and never a JS number (INV-5, CONVENTIONS §6).
    unit_rate: unitRate,
    uom: 'hour',
  }
}

/**
 * `GET /price-lists/{DRAFT}/items` — fifteen cells, three billing titles by five
 * hour classes. Five, not six: `non_labor` has no cell here, the same way the seed
 * maps only five of the prototype's seven pay classes onto the billing set. A cell
 * that does not exist is a billing gap phase 7 reports; it is not a zero.
 *
 * The rates are the seed's own arithmetic (`saleRate × HOUR_CLASSES[].mult`) at the
 * column's scale: فني ميكانيك sells at 3.400/hour, and 2.50 × that is 8.5000.
 */
const DRAFT_ITEMS: PriceListItemRow[] = [
  item(DRAFT, MECH, MECH_B, 'regular', '3.4000'),
  item(DRAFT, MECH, MECH_B, 'overtime', '4.2500'),
  item(DRAFT, MECH, MECH_B, 'rest_pay', '5.1000'),
  item(DRAFT, MECH, MECH_B, 'holiday_unworked', '6.8000'),
  item(DRAFT, MECH, MECH_B, 'overtime_holiday', '8.5000'),
  item(DRAFT, GENERAL, GENERAL_D, 'regular', '2.1000'),
  item(DRAFT, GENERAL, GENERAL_D, 'overtime', '2.6250'),
  item(DRAFT, GENERAL, GENERAL_D, 'rest_pay', '3.1500'),
  item(DRAFT, GENERAL, GENERAL_D, 'holiday_unworked', '4.2000'),
  item(DRAFT, GENERAL, GENERAL_D, 'overtime_holiday', '5.2500'),
  item(DRAFT, SUPERVISOR, SUPERVISOR_A, 'regular', '5.2000'),
  item(DRAFT, SUPERVISOR, SUPERVISOR_A, 'overtime', '6.5000'),
  item(DRAFT, SUPERVISOR, SUPERVISOR_A, 'rest_pay', '7.8000'),
  item(DRAFT, SUPERVISOR, SUPERVISOR_A, 'holiday_unworked', '10.4000'),
  item(DRAFT, SUPERVISOR, SUPERVISOR_A, 'overtime_holiday', '13.0000'),
]

/** The 2026 card the draft was cloned from — lower rates, and locked. */
const ACTIVE_ITEMS: PriceListItemRow[] = [
  item(ACTIVE, MECH, MECH_B, 'regular', '3.2000'),
  item(ACTIVE, MECH, MECH_B, 'overtime', '4.0000'),
  item(ACTIVE, MECH, MECH_B, 'rest_pay', '4.8000'),
  item(ACTIVE, MECH, MECH_B, 'holiday_unworked', '6.4000'),
  item(ACTIVE, MECH, MECH_B, 'overtime_holiday', '8.0000'),
  item(ACTIVE, GENERAL, GENERAL_D, 'regular', '1.9500'),
  item(ACTIVE, GENERAL, GENERAL_D, 'overtime', '2.4375'),
  item(ACTIVE, GENERAL, GENERAL_D, 'rest_pay', '2.9250'),
  item(ACTIVE, GENERAL, GENERAL_D, 'holiday_unworked', '3.9000'),
  item(ACTIVE, GENERAL, GENERAL_D, 'overtime_holiday', '4.8750'),
  item(ACTIVE, SUPERVISOR, SUPERVISOR_A, 'regular', '4.9000'),
  item(ACTIVE, SUPERVISOR, SUPERVISOR_A, 'overtime', '6.1250'),
  item(ACTIVE, SUPERVISOR, SUPERVISOR_A, 'rest_pay', '7.3500'),
  item(ACTIVE, SUPERVISOR, SUPERVISOR_A, 'holiday_unworked', '9.8000'),
  item(ACTIVE, SUPERVISOR, SUPERVISOR_A, 'overtime_holiday', '12.2500'),
]

// The three cells gate.md §3.9 asks a human to edit, and their new rates.
const EDITS: Array<{ before: string; after: string; hourClass: HourClass; title: string; grade: string }> = [
  { before: '3.4000', after: '3.6000', hourClass: 'regular', title: MECH, grade: MECH_B },
  { before: '4.2500', after: '4.5000', hourClass: 'overtime', title: MECH, grade: MECH_B },
  { before: '2.1000', after: '2.2000', hourClass: 'regular', title: GENERAL, grade: GENERAL_D },
]

/** A rate the operator did not touch. It must not appear among the changes. */
const UNTOUCHED = '13.0000'

function diffRow(
  billingTitleId: string,
  gradeId: string | null,
  hourClass: HourClass,
  change: PriceListItemDiffRow['change'],
  before: string | null,
  after: string | null,
): PriceListItemDiffRow {
  return {
    billing_title_id: billingTitleId,
    grade_id: gradeId,
    hour_class: hourClass,
    change,
    unit_rate_before: before,
    unit_rate_after: after,
  }
}

/**
 * The wire shape of `PUT /price-lists/{id}/items` in BOTH modes, copied from
 * `PriceListItemsDiffResponse` (`price-list.controller.ts`). `rows` is
 * `[...added, ...changed, ...removed]`, `total_row_count` spans the whole submitted
 * matrix's CHANGES — not a page of them — and `totals.unchanged` is stated rather
 * than left for the client to compute from a subtraction.
 */
type ItemsDiffResponse = {
  price_list_id: string
  mode: 'preview' | 'apply'
  rows: PriceListItemDiffRow[]
  added: PriceListItemDiffRow[]
  changed: PriceListItemDiffRow[]
  removed: PriceListItemDiffRow[]
  total_row_count: number
  totals: { added: number; changed: number; removed: number; unchanged: number }
}

function diffOf(
  mode: 'preview' | 'apply',
  parts: { added?: PriceListItemDiffRow[]; changed?: PriceListItemDiffRow[]; removed?: PriceListItemDiffRow[]; unchanged: number },
): ItemsDiffResponse {
  const added = parts.added ?? []
  const changed = parts.changed ?? []
  const removed = parts.removed ?? []
  const rows = [...added, ...changed, ...removed]
  return {
    price_list_id: DRAFT,
    mode,
    rows,
    added,
    changed,
    removed,
    total_row_count: rows.length,
    totals: { added: added.length, changed: changed.length, removed: removed.length, unchanged: parts.unchanged },
  }
}

/** Three cells repriced, twelve left exactly as they were. gate.md §3.9's sentence. */
const THREE_CHANGES = {
  changed: EDITS.map((edit) => diffRow(edit.title, edit.grade, edit.hourClass, 'changed', edit.before, edit.after)),
  unchanged: DRAFT_ITEMS.length - EDITS.length,
}

/**
 * The other two kinds of change, which a `PUT` of the whole matrix expresses by what
 * it contains: a cell that was not there before is `added`, and a cell left OUT of
 * the payload is `removed` — and a removed cell is a bucket phase 7 will report as a
 * billing gap on next month's invoice.
 */
const MIXED_CHANGES = {
  added: [diffRow(SUPERVISOR, SUPERVISOR_A, 'non_labor', 'added', null, '15.0000')],
  changed: [diffRow(MECH, MECH_B, 'regular', 'changed', '3.4000', '3.6000')],
  removed: [diffRow(GENERAL, GENERAL_D, 'overtime_holiday', 'removed', '5.2500', null)],
  unchanged: 13,
}

/** `assertDraft()` in `price-list.service.ts`, envelope and Arabic message verbatim. */
const DATED_ROW_STARTED = {
  code: 'DatedRowStarted',
  message_ar: 'قائمة الأسعار هذه لم تعد مسودة، ولا يمكن تعديل بنودها',
  message_en: `price list ${DRAFT} is no longer a draft`,
  details: { price_list_id: DRAFT },
  trace_id: '01TRACE0000000000000000004',
}

// ── the label source ────────────────────────────────────────────────────────
//
// A `price_list_item` row carries IDS: `billing_title_id`, `grade_id`, `hour_class`.
// «المسمى الفوتري» is a name, and the API sends it from `GET /job-titles` +
// `GET /job-titles/{id}/grades` (spec §4, P1-T04's routes — the service has landed,
// the controller is that task's). They are stubbed here so the matrix is nameable;
// no case below asserts anything ABOUT them beyond the one clause that says a ULID is
// not a job title. The contract id is the same story: `GET /price-lists` REFUSES a
// bare call (422, `PriceListController.list`), so A-4 must have a contract in hand,
// and §4 gives it two ways to get one. Both are served; the assertion is only that
// the price-list request carried a contract, never which route found it.

const jobTitles: JobTitleRow[] = [
  { id: MECH, code: 'JT-03', name_ar: MECH_NAME, name_en: 'Mechanical technician', is_billing_title: true, archived_at: null, headcount: 34, grade_count: 1 },
  { id: GENERAL, code: 'JT-01', name_ar: GENERAL_NAME, name_en: 'General worker', is_billing_title: true, archived_at: null, headcount: 212, grade_count: 1 },
  { id: SUPERVISOR, code: 'JT-08', name_ar: SUPERVISOR_NAME, name_en: 'Site supervisor', is_billing_title: true, archived_at: null, headcount: 11, grade_count: 1 },
]

const grades: Record<string, GradeRow[]> = {
  [MECH]: [{ id: MECH_B, job_title_id: MECH, code: 'B', name_ar: MECH_GRADE_NAME, sort_order: 2, archived_at: null, headcount: 34 }],
  [GENERAL]: [{ id: GENERAL_D, job_title_id: GENERAL, code: 'D', name_ar: GENERAL_GRADE_NAME, sort_order: 4, archived_at: null, headcount: 212 }],
  [SUPERVISOR]: [{ id: SUPERVISOR_A, job_title_id: SUPERVISOR, code: 'A', name_ar: SUPERVISOR_GRADE_NAME, sort_order: 1, archived_at: null, headcount: 11 }],
}

const cementra: ClientRow = {
  id: CLIENT,
  legal_entity_id: 'TAJWAL',
  code: 'CL-01',
  name_ar: 'شركة مصانع الإسمنت — سمنترا',
  name_en: 'Cementra Cement',
  tags: [],
  status: 'active',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-01 00:00:00+00',
}

const cementraContract: CommercialContractRow = {
  id: CONTRACT,
  legal_entity_id: 'TAJWAL',
  client_id: CLIENT,
  series_id: 'SERIES-CNT-2026-011',
  contract_number: 'CNT-2026-011',
  valid_from: '2026-01-01',
  valid_to: '2026-12-31',
  price_list_id: ACTIVE,
  invoice_template_id: null,
  holiday_recognition_policy_id: null,
  special_month_billing_face: 'value',
  billable_default: true,
  external_reverify_days: 90,
  supersedes_commercial_contract_id: null,
  quotation_id: null,
  correction_policy: null,
  status: 'active',
  created_by: 'seed',
  created_at: '2026-01-01 00:00:00+00',
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = {
  method: string
  path: RegExp
  reply: Reply | ((match: RegExpExecArray, init: RequestInit) => Reply)
}

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

/** Later registrations win, so a test can override a default without unstubbing. */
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
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A response FACTORY, not a shared response: a body stream can be consumed
      // once, and a real `fetch` hands back a fresh object per call
      // (`app/test/api-client.spec.ts`). Two components reading the same query must
      // not make the second one look broken.
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }

    // Nothing in this file answers that request. Returned as an envelope rather than
    // thrown, so the failure shows up as an unhandled route in the message instead of
    // being flattened into the client's generic NetworkError.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `a04.spec.tsx has no route for ${method} ${url}`,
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

/** Everything A-4 needs to name what the price-list endpoints send it. */
function serveContext() {
  serve('GET', /^\/api\/clients(\?|$)/, { body: listOf([cementra]) })
  serve('GET', new RegExp(`^/api/clients/${CLIENT}/commercial-contracts`), {
    body: listOf([cementraContract]),
  })
  serve('GET', /^\/api\/commercial-contracts(\?|$)/, { body: listOf([cementraContract]) })
  serve('GET', /^\/api\/job-titles(\?|$)/, { body: listOf(jobTitles) })
  serve('GET', /^\/api\/job-titles\/([^/?]+)\/grades/, (match) => ({
    body: listOf(grades[match[1] ?? ''] ?? []),
  }))
}

/** The seeded starting state: Cementra's two versions plus one unpriced draft. */
function serveSeededState(lists: PriceListRow[] = [activeList, draftList, blankList]) {
  serveContext()
  serve('GET', /^\/api\/price-lists(\?|$)/, { body: listOf(lists) })
  serve('GET', new RegExp(`^/api/price-lists/${ACTIVE}$`), { body: activeList })
  serve('GET', new RegExp(`^/api/price-lists/${DRAFT}$`), { body: draftList })
  serve('GET', new RegExp(`^/api/price-lists/${BLANK}$`), { body: blankList })
  serve('GET', new RegExp(`^/api/price-lists/${ACTIVE}/items`), { body: listOf(ACTIVE_ITEMS) })
  serve('GET', new RegExp(`^/api/price-lists/${DRAFT}/items`), { body: listOf(DRAFT_ITEMS) })
  serve('GET', new RegExp(`^/api/price-lists/${BLANK}/items`), { body: listOf([]) })
}

/**
 * One route for the bulk write, branching on the flag rather than two routes that
 * differ only in a query string — because that IS the endpoint's design
 * (`PriceListController.replaceItems`): the same payload, posted twice, and the two
 * calls cannot differ in anything but `?preview=true`.
 */
function serveItemsWrite(preview: ItemsDiffResponse, apply: ItemsDiffResponse = { ...preview, mode: 'apply' }) {
  serve('PUT', new RegExp(`^/api/price-lists/${DRAFT}/items`), (match) => ({
    body: /[?&]preview=true/.test(match.input) ? preview : apply,
  }))
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A4.path]}>
        <A04PriceLists screen={A4} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

/** Every `GET` of the collection itself — the one §4 refuses without a contract. */
function collectionCalls() {
  return callsTo('GET', /^\/api\/price-lists(\?|$)/)
}

/** The bulk write in its two modes, told apart the way the server tells them apart. */
function previewCalls() {
  return callsTo('PUT', /\/items\?.*preview=true/)
}

function applyCalls() {
  return calls.filter(
    (call) => call.method === 'PUT' && /\/items(\?|$)/.test(call.url) && !/[?&]preview=true/.test(call.url),
  )
}

/**
 * A table located by one of its own column headers. The screen has two of them side
 * by side and a third inside the diff modal; naming the header is how a reader tells
 * which one a case is talking about, and it is the approved layout's own vocabulary
 * rather than a class name this file made up.
 */
function tableWith(header: RegExp): HTMLElement {
  const found = screen.getAllByRole('table').find((table) =>
    within(table)
      .queryAllByRole('columnheader')
      .some((cell) => header.test(cell.textContent ?? '')),
  )
  if (!found) throw new Error(`A-4 shows no table with a «${header.source}» column`)
  return found
}

const listsTable = () => tableWith(/قائمة الأسعار/)
const matrixTable = () => tableWith(/المسمى الفوتري/)

/**
 * The price-list row whose validity window starts on the given date. Both versions
 * of Cementra's card carry the SAME code, so the date is what tells them apart —
 * which is the point of the case that says so.
 */
function listRow(date: string): HTMLElement {
  const row = within(listsTable())
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(date))
  if (!row) {
    throw new Error(
      `A-4 shows no price list starting ${date} — the list is not reading GET /api/price-lists?contract=`,
    )
  }
  return row
}

/**
 * A rate cell, found by the rate it is showing. Every rate in this fixture is
 * distinct, so a cell is identifiable by its value alone — and the failure message
 * is the one worth reading when the matrix is still synthesising its own numbers.
 */
function rateCell(rate: string): HTMLInputElement {
  const [found] = screen.queryAllByDisplayValue(rate)
  if (!found) {
    throw new Error(
      `no cell on A-4 shows the rate ${rate} — the matrix is not reading GET /api/price-lists/{id}/items`,
    )
  }
  return found as HTMLInputElement
}

/** Every cell currently showing a four-decimal rate, whatever else is on the page. */
function rateCells(): HTMLInputElement[] {
  return screen.queryAllByDisplayValue(/^-?[\d,]+\.\d{4}$/) as HTMLInputElement[]
}

/**
 * The open dialog. `Modal` is a design-system primitive this task may not edit
 * (`app/AGENTS.md`) and `fixed inset-0 z-50` is ITS wrapper, not anything the wiring
 * lane writes — so keying on it leaves the lane free to shape what goes inside,
 * which is what every case below is actually about.
 */
function dialog(): HTMLElement {
  const found = document.querySelector<HTMLElement>('.fixed.inset-0.z-50')
  if (!found) throw new Error('no dialog is open on A-4')
  return found
}

function dialogIsOpen(): boolean {
  return document.querySelector('.fixed.inset-0.z-50') !== null
}

/**
 * The lines of the diff. A change line is a row carrying a rate; the header carries
 * none and the footer carries counts, so this counts exactly what the modal claims
 * moved. That the modal lists its changes as a table is a decision this file makes
 * on the lane's behalf: every list in this UI is a `DataTable`, and its footer is one
 * of the two primitives that declare a row count (INV-9).
 */
function diffLines(): HTMLElement[] {
  return within(dialog())
    .queryAllByRole('row')
    .filter((row) => /\d+\.\d{4}/.test(row.textContent ?? ''))
}

/** Select a price list and wait for ITS items — the lower card's whole purpose. */
async function select(date: string, id: string) {
  fireEvent.click(listRow(date))
  await waitFor(() =>
    expect(
      callsTo('GET', new RegExp(`^/api/price-lists/${id}/items`)).length,
      `selecting the list starting ${date} sent no GET /api/price-lists/${id}/items — ` +
        'the matrix is still reading the module-level fixture rather than the list it was told to show',
    ).toBeGreaterThan(0),
  )
}

/**
 * Whatever affordance sends the matrix for review. The prototype has no save control
 * at all — the matrix edits local state and stops — so the wiring lane adds one; this
 * clicks whichever of the plausible labels it chose and lets the assertion that
 * follows carry the message when it sent nothing.
 */
function reviewChanges() {
  const [control] = screen.queryAllByRole('button', { name: /معاينة|مراجعة|حفظ|تطبيق/ })
  if (control) fireEvent.click(control)
}

/** Confirm inside the diff modal — the human's "yes, save that". */
function confirmChanges() {
  if (!dialogIsOpen()) return
  const [confirm] = within(dialog()).queryAllByRole('button', { name: /تأكيد|اعتماد|حفظ|تطبيق/ })
  if (confirm) fireEvent.click(confirm)
}

function dismissDialog() {
  if (!dialogIsOpen()) return
  const [cancel] = within(dialog()).queryAllByRole('button', { name: /إلغاء|إغلاق|تراجع/ })
  if (cancel) fireEvent.click(cancel)
}

/** Type the three rates gate.md §3.9 asks a human to type. */
function editThreeCells() {
  for (const edit of EDITS) {
    fireEvent.change(rateCell(edit.before), { target: { value: edit.after } })
  }
}

function bodyText(): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ')
}

// ── the list of price lists (spec §4, INV-9) ────────────────────────────────

describe('the price-list list comes from GET /api/price-lists?contract=', () => {
  it('asks for one contract\'s lists and never for the bare collection', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        collectionCalls().length,
        'A-4 never asked for GET /api/price-lists — it is still reading the module-level PRICE_LISTS',
      ).toBeGreaterThan(0),
    )

    // `PriceListController.list` throws 422 `ValidationFailed` without `?contract=`,
    // deliberately: `price_list.commercial_contract_id` is NOT NULL, so "every price
    // list in the estate" is not a screen A-4 has, and a bare list would silently
    // cross client boundaries — one client's negotiated rates listed under another's.
    for (const call of collectionCalls()) {
      expect(
        call.url,
        'A-4 asked for every price list in the estate; the endpoint answers 422 and would be right to',
      ).toMatch(/[?&]contract=[^&]+/)
    }
  })

  it('renders the rows the server sent and states its total_row_count in the footer', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => listRow('01/01/2026'))
    // «سارية» is the prototype's word for an active list and «مسودة» for a draft;
    // whichever survives the wiring, the raw enum is not a word to show a billing
    // accountant. What must be true is that the row is the SERVER's row.
    expect(row.textContent, 'the active list name from the API is visible').toContain('أسعار سمنترا')
    expect(row.textContent, 'the active list does not show when its rates took effect').toContain('01/01/2026')
    expect(row.textContent).toContain('31/12/2026')

    // INV-9. Three lists were returned and the footer must say three — today the
    // prototype counts the seven it invented. A total that does not say what it
    // counted is how 42,368 JOD went missing behind a SUBTOTAL over a filtered
    // range (case L2).
    expect(
      bodyText(),
      'the price-list card states a count that is not the server\'s total_row_count',
    ).toMatch(/(محسوب عن|الإجمالي عن) 3/)
  })

  it('tells two versions in one series apart by their validity window', async () => {
    serveSeededState()
    mount()

    const current = await waitFor(() => listRow('01/01/2026'))
    const next = listRow('01/01/2027')

    expect(current.textContent).toContain('أسعار سمنترا')
    expect(next.textContent).toContain('أسعار سمنترا')
    expect(current).not.toBe(next)

    // `valid_to` is null until the successor supersedes it. `fmtDate(null)` prints
    // «Invalid Date» and a coerced null prints 01/01/1970; either tells a billing
    // accountant that next year's card expires on a day nobody chose.
    const shownDates = (next.textContent ?? '').match(/\d{2}\/\d{2}\/\d{4}/g) ?? []
    expect(shownDates.length).toBeGreaterThan(0)
    expect(shownDates.every((date) => date === '01/01/2027'), 'the row shows a fabricated date').toBe(true)
    expect(next.textContent).not.toMatch(/Invalid Date|1970|null/)
  })

  it('has no trace of the prototype fixture left in it', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))

    // `PRICE_LISTS` builds «قائمة أسعار <client>» for all seven clients and
    // `buildMatrix()` prices each of them. CONVENTIONS §6 is explicit that a wired
    // screen DELETES its fake-data fallback rather than commenting it out, and this
    // is why: a screen that falls back on the invented card when a request fails
    // shows a rate nobody negotiated, beside rates somebody did, with nothing to
    // tell them apart.
    expect(
      screen.queryAllByText(/قائمة أسعار (Cementra|JPMC|Golden|National|Tadamon|AMCO|Attarat)/),
      'the synthesised list names are still being rendered — the screen is reading PRICE_LISTS',
    ).toHaveLength(0)
    expect(screen.queryAllByText('شركة الغاز الوطنية')).toHaveLength(0)
    expect(() => listRow('15/02/2026'), 'the prototype had seven lists; the server sent three').toThrow()
  })
})

// ── the matrix (spec §4, `GET /price-lists/{id}/items`) ─────────────────────

describe('the matrix comes from GET /api/price-lists/{id}/items', () => {
  it('fetches the items of the list that was selected, and names its billing titles', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)

    // The rates on screen must be the DRAFT's, not the active card's — selecting a
    // row that leaves the matrix showing the previous version's numbers is the
    // failure that gets next year's uplift reviewed against this year's card.
    await waitFor(() => rateCell('3.4000'))
    expect(
      screen.queryAllByDisplayValue('3.2000'),
      'the matrix is still showing the active list\'s rates after the draft was selected',
    ).toHaveLength(0)

    // A `price_list_item` row carries `billing_title_id` and `grade_id` — ids. The
    // name comes from `GET /job-titles` (spec §4). A ULID in «المسمى الفوتري» is not
    // a billing title, and nobody can check a rate card against a contract with one.
    expect(screen.getAllByText(MECH_NAME).length).toBeGreaterThan(0)
    expect(screen.queryAllByText(new RegExp(MECH)), 'a raw id is being shown as the title').toHaveLength(0)
  })

  it('renders every rate as the exact four-decimal string the server sent', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)

    // Money is a string from the database to the pixel (INV-5, CONVENTIONS §6).
    // `unit_rate` is NUMERIC(18,4) and arrives as "3.4000"; a round trip through
    // `Number()` renders "3.4", and the prototype's own three-decimal `toFixed(3)`
    // turns "2.6250" into "2.625". Both look right. Neither is the rate the client
    // agreed to, and at 10,000 billed hours the second one is 250 JOD.
    const cell = await waitFor(() => rateCell('3.4000'))
    expect(screen.queryAllByDisplayValue('3.4'), 'the rate was reformatted as a float').toHaveLength(0)
    expect(screen.queryAllByDisplayValue('2.625')).toHaveLength(0)
    expect(screen.getAllByDisplayValue('2.6250').length).toBeGreaterThan(0)

    // Fifteen cells were sent and fifteen are shown: nothing invented for a cell the
    // server has no row for, nothing dropped from one it does.
    expect(rateCells(), 'the matrix is not showing exactly the cells the API sent').toHaveLength(
      DRAFT_ITEMS.length,
    )

    // DS-11 / DS-51: numbers stay monospace and LTR-isolated inside the Arabic page.
    // `.num` is what carries that, whether it lands on the input or the cell around it.
    expect(cell.closest('.num'), 'the rate is not rendering through .num').toBeTruthy()

    // INV-9 again, over the cells this time: fifteen is the server's count of the
    // whole matrix, and it is the number the card must state.
    expect(bodyText(), 'the matrix states no count, or states one the server did not send').toMatch(
      /(محسوب عن|الإجمالي عن) 15/,
    )
  })

  it('prices nothing it was not sent — an unpriced list is empty, not invented', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/07/2027', BLANK)

    // `buildMatrix()` synthesises a rate for every client from `saleRate × mult`, and
    // the seed loader argues at length against exactly that: the corpus reconstructed
    // ONE client's card, the other six lists are seeded empty, and phase 7 reports an
    // unpriced bucket as a billing gap rather than pricing it at zero. A screen that
    // fills the gap in with plausible numbers is a screen that invoices them.
    await waitFor(() =>
      expect(
        rateCells(),
        'A-4 invented a rate card for a list the server prices with nothing',
      ).toHaveLength(0),
    )
    expect(bodyText(), 'the empty matrix says nothing at all — an empty grid reads as a loading one').toMatch(
      /لا توجد/,
    )
  })

  it('shows the billing hour classes, and never the raw enum or a pay multiplier', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    const headers = within(matrixTable())
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent ?? '')
      .join(' | ')

    // `price_list_item.hour_class` is the closed BILLING set of six (`HOUR_CLASSES`
    // in the contracts). `HOUR_CLASSES` in `seed-data` is the prototype's PAY palette
    // of seven, and two of them — «إضافي ليلي» and «جمعة» — have no billing cell at
    // all: the seed loader refuses to map them because night overtime is a multiplier
    // on overtime and Friday is priced as rest pay, so folding either onto its
    // neighbour writes two rows into one cell and the second loses at random.
    expect(headers, 'the pay palette is still the column set — «إضافي ليلي» has no billing cell').not.toMatch(
      /إضافي ليلي|جمعة/,
    )
    // And the API's own keys are not words to show an Arabic-speaking accountant.
    expect(headers).not.toMatch(/regular|overtime|rest_pay|holiday_unworked|non_labor/)

    // «×1.25» is `HOUR_CLASSES[].mult` — a pay multiplier the billing API does not
    // send and does not have. Every cell of a rate card is independently negotiated;
    // printing a ratio over the columns tells a reader the cells are derived from one
    // another, which is the exact belief the GAS inversion below is there to break.
    expect(headers, 'a multiplier the API never sent is still printed over the columns').not.toMatch(/×\s*\d/)
  })

  it('reads a rising rate card as rising — the comparison is decimal, not lexicographic', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('5.2000'))

    // PRD-INV-16 / BR-3: an overtime rate BELOW basic is a real commercial term (the
    // National Gas card) and the screen warns without refusing. That check survives
    // wiring — but the rates it compares are now STRINGS, and `'13.0000' < '5.2000'`
    // is true. Every supervisor row in this fixture would raise a warning that says a
    // client is being under-billed on holiday overtime, on a card that rises the
    // whole way up. A false inversion is worse than none: it is the alarm people
    // learn to dismiss before the real one arrives.
    expect(
      screen.queryAllByText('تحذير انعكاس العلاوة'),
      'a rate card that rises the whole way up is being reported as inverted — the rates are being compared as text',
    ).toHaveLength(0)
    expect(screen.queryAllByText(/انعكاس$/)).toHaveLength(0)
  })
})

// ── the preview (CONVENTIONS §4, gate.md §3.9) ──────────────────────────────

describe('the matrix editor previews before it saves', () => {
  beforeEach(() => {
    serveSeededState()
    serveItemsWrite(diffOf('preview', THREE_CHANGES), diffOf('apply', THREE_CHANGES))
  })

  it('sends the edits to ?preview=true and saves nothing until a human confirms', async () => {
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    editThreeCells()
    reviewChanges()

    // «No bulk change without a preview» (CONVENTIONS §4). The flag is a query
    // parameter and not a body field precisely so it cannot be forgotten: a mode
    // field inside the body has a default, and the default of a forgotten field is a
    // bulk write nobody previewed.
    const [preview] = await waitFor(() => {
      const sent = previewCalls()
      if (sent.length === 0) {
        throw new Error(
          'editing three cells sent no PUT /api/price-lists/{id}/items?preview=true — the matrix is still editing local state',
        )
      }
      return sent
    })
    expect(preview?.url).toMatch(new RegExp(`^/api/price-lists/${DRAFT}/items\\?.*preview=true`))
    expect(headerOf(preview?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // Nothing has been written. Not after the preview, and not after the operator
    // reads it and backs out — which is the whole reason the preview exists.
    expect(applyCalls(), 'the matrix was saved before anyone was shown what changed').toHaveLength(0)
    dismissDialog()
    expect(applyCalls(), 'dismissing the diff saved the matrix anyway').toHaveLength(0)
  })

  it('sends the WHOLE matrix, as an array of strings, not the three cells that moved', async () => {
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    editThreeCells()
    reviewChanges()

    const [preview] = await waitFor(() => {
      const sent = previewCalls()
      if (sent.length === 0) throw new Error('nothing was sent for preview')
      return sent
    })

    // `priceListItemsSchema` is `z.array(priceListItemSchema)` — the body is the bare
    // array, and «a PUT is a FULL REPLACEMENT, not a patch» (org.ts). A client that
    // posts only the three cells it touched is telling the server the other twelve
    // are gone: the preview would report twelve `removed`, and applied, twelve cells
    // would be archived and next month's invoice would carry twelve billing gaps.
    const body: unknown = JSON.parse(String(preview?.init.body ?? 'null'))
    expect(Array.isArray(body), 'the bulk body is not the bare array the schema takes').toBe(true)
    const items = body as PriceListItemRow[]
    expect(items, 'the preview carried only the edited cells; a PUT of the matrix must carry all of it').toHaveLength(
      DRAFT_ITEMS.length,
    )

    // Every rate is a string at the scale it arrived at — the twelve untouched ones
    // spelled exactly as the server spelled them, and the three new ones as typed.
    // `positiveMoneyString` would take "3.6" and the server compares as MONEY, so a
    // trimmed zero is not a diff; a `Number()` round trip on 2.6250, however, is a
    // rate change that never happened, on a row nobody edited.
    for (const sentItem of items) {
      expect(typeof sentItem.unit_rate, `unit_rate for ${sentItem.hour_class} is not a string`).toBe('string')
    }
    const rateOf = (titleId: string, hourClass: HourClass) =>
      items.find((row) => row.billing_title_id === titleId && row.hour_class === hourClass)?.unit_rate
    expect(rateOf(MECH, 'regular'), 'the edited rate did not reach the payload').toBe('3.6000')
    expect(rateOf(GENERAL, 'regular')).toBe('2.2000')
    expect(rateOf(GENERAL, 'overtime'), 'an untouched rate was rewritten on its way out').toBe('2.6250')
    expect(rateOf(SUPERVISOR, 'overtime_holiday')).toBe(UNTOUCHED)

    // Each cell is addressed the way the composite key addresses it. `uom` travels
    // with it because the schema defaults it to 'hour' and a default that the client
    // relies on is a field the server picks, not the contract.
    const first = items[0]
    expect(Object.keys(first ?? {}).toSorted()).toEqual(
      ['billing_title_id', 'grade_id', 'hour_class', 'unit_rate', 'uom'].toSorted(),
    )
  })

  it('lists exactly the three changes, with both rates on each of them', async () => {
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    editThreeCells()
    reviewChanges()

    // gate.md §3.9, the sentence itself: three cells edited, three changes listed.
    await waitFor(() => expect(dialogIsOpen(), 'the preview came back and no diff was shown').toBe(true))
    await waitFor(() =>
      expect(
        diffLines().length,
        'the diff modal does not list exactly the three changes the server reported',
      ).toBe(3),
    )

    const shown = dialog().textContent ?? ''
    for (const edit of EDITS) {
      // Both rates, because "the rest-day rate changed" is not a fact anybody can
      // approve. `unit_rate_before` is what the client is being billed today.
      expect(shown, `the diff does not show what ${edit.hourClass} used to be`).toContain(edit.before)
      expect(shown, `the diff does not show what ${edit.hourClass} becomes`).toContain(edit.after)
    }
    // And nothing else. A modal that lists the whole matrix has not told anyone what
    // changed; it has asked them to find out.
    expect(shown, 'a rate nobody edited is being listed as a change').not.toContain(UNTOUCHED)
  })

  it('states the server\'s counts — three changed and twelve untouched', async () => {
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    editThreeCells()
    reviewChanges()
    await waitFor(() => expect(dialogIsOpen()).toBe(true))

    const shown = (dialog().textContent ?? '').replace(/\s+/g, ' ')
    // INV-9 inside the modal: `total_row_count` spans the whole submitted matrix's
    // changes, not a page of them, and the modal is an aggregate like any other.
    expect(shown, 'the diff modal declares no row count').toMatch(/(محسوب عن|الإجمالي عن) 3/)
    // `totals.unchanged` is sent — the controller says so in as many words: the cells
    // that did not move are stated rather than left to be inferred from a difference
    // the client would have to compute itself. Twelve rates held is half of what an
    // operator is confirming; a modal that shows only movement invites the belief
    // that everything moved.
    expect(shown, 'the modal does not say how many cells the change leaves alone').toMatch(/12/)
  })

  it('shows an added and a removed cell as such, not folded into the changed count', async () => {
    serveItemsWrite(diffOf('preview', MIXED_CHANGES), diffOf('apply', MIXED_CHANGES))
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    editThreeCells()
    reviewChanges()
    await waitFor(() => expect(dialogIsOpen()).toBe(true))

    // Three arrays come back and all three are consequential. An `added` cell starts
    // billing a bucket that was never billed; a `removed` cell stops billing one that
    // was, and phase 7 reports it as a gap on the invoice rather than pricing it at
    // zero. A modal that renders `changed` and drops the other two shows a smaller
    // change than the one about to be saved.
    await waitFor(() =>
      expect(diffLines().length, 'the diff modal is not listing all three kinds of change').toBe(3),
    )
    const shown = dialog().textContent ?? ''
    expect(shown, 'the added cell is not on screen').toContain('15.0000')
    expect(shown, 'the removed cell is not on screen — its rate is what stops being billed').toContain('5.2500')
    expect(shown).toContain('3.6000')
  })

  it('applies the same matrix without the flag, under a different Idempotency-Key', async () => {
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    editThreeCells()
    reviewChanges()
    await waitFor(() => expect(dialogIsOpen()).toBe(true))
    confirmChanges()

    const [apply] = await waitFor(() => {
      const sent = applyCalls()
      if (sent.length === 0) throw new Error('confirming the diff saved nothing')
      return sent
    })
    const [preview] = previewCalls()

    // The same payload, twice — «once to see the diff and once to save it, and the
    // two calls cannot differ in anything but the flag» (the controller's own note).
    expect(apply?.init.body, 'the confirmed write is not the matrix that was previewed').toBe(preview?.init.body)
    expect(apply?.url).not.toMatch(/preview=true/)

    // And the keys must differ. `idempotency_key` is keyed on (key, actor) alone —
    // not on the method or the path — so replaying the preview's key on the apply
    // returns the STORED preview response: the operator sees the same three changes,
    // the screen says it saved, and nothing was written. The client mints a fresh
    // ULID per request for exactly this reason; passing a fixed key here would be the
    // one mistake that leaves no trace.
    const previewKey = headerOf(preview?.init ?? {}, 'Idempotency-Key')
    const applyKey = headerOf(apply?.init ?? {}, 'Idempotency-Key')
    expect(applyKey, 'the apply carries no Idempotency-Key').toBeTruthy()
    expect(applyKey, 'the apply reuses the preview\'s key — the server would replay the preview and save nothing').not.toBe(
      previewKey,
    )
  })

  it('shows the API\'s Arabic refusal when the list activates under the operator', async () => {
    // The list was a draft when the page loaded and the guardrail is on the server:
    // `replaceItems` re-reads the status `FOR UPDATE` inside the transaction. This is
    // the case the UI cannot pre-empt — whatever it knew was true when it loaded.
    serveSeededState()
    serve('PUT', new RegExp(`^/api/price-lists/${DRAFT}/items`), (match) =>
      /[?&]preview=true/.test(match.input)
        ? { body: diffOf('preview', THREE_CHANGES) }
        : { status: 409, body: DATED_ROW_STARTED },
    )

    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    editThreeCells()
    reviewChanges()
    await waitFor(() => expect(dialogIsOpen()).toBe(true))
    confirmChanges()

    await waitFor(() =>
      expect(
        screen.getAllByText(DATED_ROW_STARTED.message_ar).length,
        'the 409 came back and the operator was not told what it said',
      ).toBeGreaterThan(0),
    )

    // The refusal replaces nothing. Losing the matrix to an error page means losing
    // fifteen rates an operator has just been editing, and the three edits with them.
    expect(rateCell('3.6000')).toBeTruthy()
    expect(rateCells().length).toBe(DRAFT_ITEMS.length)
  })
})

// ── an active list is locked, and clone is the way through (DS-59) ──────────

describe('an active price list is locked, not scolded', () => {
  it('disables every rate cell and shows «مقفل»', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2026', ACTIVE)

    // «An ACTIVE price list is immutable — changing a rate means clone» (org.ts), and
    // the server holds that line with a 409. DS-59 says the SCREEN's job is to make
    // it legible before anyone types: disabled fields and a «مقفل» badge, never an
    // error after the fact. A rate a client agreed to and has been invoiced against
    // is not a field to leave open and refuse.
    const cells = await waitFor(() => {
      const found = rateCells()
      if (found.length === 0) throw new Error('the active list shows no rates from GET /price-lists/{id}/items')
      return found
    })
    expect(cells).toHaveLength(ACTIVE_ITEMS.length)
    for (const cell of cells) {
      expect(cell.disabled, `the rate ${cell.value} on an active list is editable`).toBe(true)
    }
    expect((await screen.findAllByText('مقفل')).length).toBeGreaterThan(0)
  })

  it('changes nothing and says nothing when an edit is attempted anyway', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2026', ACTIVE)
    const cell = await waitFor(() => rateCell('3.2000'))

    const before = bodyText()
    // jsdom dispatches events at a disabled control that a browser would swallow, so
    // this is the pessimistic version of the click a real operator cannot make.
    fireEvent.change(cell, { target: { value: '9.9999' } })
    fireEvent.blur(cell)
    reviewChanges()

    // DS-59's second half. Not a toast, not a red field, not a callout that appears
    // on contact: the page is exactly as it was, because the lock was already legible.
    expect(bodyText(), 'attempting an edit on a locked list produced a message').toBe(before)
    expect(screen.queryAllByRole('alert'), 'the locked list scolded the operator').toHaveLength(0)
    expect(applyCalls(), 'a locked list sent a write').toHaveLength(0)
    expect(previewCalls(), 'a locked list sent a write').toHaveLength(0)
    expect(cell.value, 'the locked cell took the edit').toBe('3.2000')
  })

  it('clones to a new draft at the requested valid_from, and not by creating a bare list', async () => {
    serveSeededState()
    const cloned = priceList({
      id: CLONE,
      valid_from: '2028-01-01',
      valid_to: null,
      status: 'draft',
      cloned_from_id: ACTIVE,
      created_by: '01USER0000000000000000001',
    })
    let cloneMade = false
    serve('GET', /^\/api\/price-lists(\?|$)/, () => ({
      body: listOf(cloneMade ? [activeList, draftList, blankList, cloned] : [activeList, draftList, blankList]),
    }))
    serve('POST', new RegExp(`^/api/price-lists/${ACTIVE}/clone$`), () => {
      cloneMade = true
      return { status: 201, body: cloned }
    })
    serve('GET', new RegExp(`^/api/price-lists/${CLONE}/items`), { body: listOf(ACTIVE_ITEMS) })

    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2026', ACTIVE)

    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /نسخ/ })))
    const dateField = document.querySelector<HTMLInputElement>('input[type="date"]')
    if (dateField) fireEvent.change(dateField, { target: { value: '2028-01-01' } })
    const [create] = within(dialog()).queryAllByRole('button', { name: /إنشاء|نسخ|تأكيد/ })
    if (create) fireEvent.click(create)

    const [clone] = await waitFor(() => {
      const posts = callsTo('POST', /\/clone$/)
      if (posts.length === 0) throw new Error('the clone control sent nothing')
      return posts
    })
    expect(clone?.url).toBe(`/api/price-lists/${ACTIVE}/clone`)

    // `clonePriceListSchema` takes `{valid_from, code?}` and the service copies every
    // item across. `POST /price-lists` opens an EMPTY list — same words on the button,
    // and phase 7 would report every bucket on it as a billing gap. The distinction
    // is invisible on screen until the first invoice.
    const body = JSON.parse(String(clone?.init.body ?? '{}')) as { valid_from?: string }
    expect(body.valid_from, 'the clone carries no valid_from — the pair (code, valid_from) is what separates the versions').toBe(
      '2028-01-01',
    )
    expect(callsTo('POST', /^\/api\/price-lists$/), 'the clone was made as a new, empty list').toHaveLength(0)
    // A double-click on a slow connection must not produce two cards to reconcile.
    expect(headerOf(clone?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })

  it('shows the clone the server made, from the list rather than from local state', async () => {
    serveSeededState()
    const cloned = priceList({
      id: CLONE,
      valid_from: '2028-01-01',
      valid_to: null,
      status: 'draft',
      cloned_from_id: ACTIVE,
    })
    let cloneMade = false
    serve('GET', /^\/api\/price-lists(\?|$)/, () => ({
      body: listOf(cloneMade ? [activeList, draftList, blankList, cloned] : [activeList, draftList, blankList]),
    }))
    serve('POST', new RegExp(`^/api/price-lists/${ACTIVE}/clone$`), () => {
      cloneMade = true
      return { status: 201, body: cloned }
    })
    serve('GET', new RegExp(`^/api/price-lists/${CLONE}/items`), { body: listOf(ACTIVE_ITEMS) })

    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2026', ACTIVE)

    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /نسخ/ })))
    const dateField = document.querySelector<HTMLInputElement>('input[type="date"]')
    if (dateField) fireEvent.change(dateField, { target: { value: '2028-01-01' } })
    const [create] = within(dialog()).queryAllByRole('button', { name: /إنشاء|نسخ|تأكيد/ })
    if (create) fireEvent.click(create)

    // The list is the source of truth, so the mutation invalidates it rather than
    // splicing its own response into local state — otherwise the card on screen and
    // the card on the server drift the moment anybody else clones the same list, and
    // `PL-COPY-1` (the prototype's invented id) is not an id the API has ever heard of.
    const row = await waitFor(() => listRow('01/01/2028'))
    expect(row.textContent, 'the clone on screen is not the row the server sent back').toContain('أسعار سمنترا')
    expect(screen.queryAllByText(/PL-COPY/), 'the clone was invented client-side').toHaveLength(0)
    expect(
      callsTo('GET', /^\/api\/price-lists(\?|$)/).length,
      'the list was not re-read after the clone',
    ).toBeGreaterThan(1)
  })
})

// ── a contract's FIRST list: POST /price-lists, the row adder, activation ───
//
// Clone covers every list but one: the first. A contract with no list has nothing to
// clone from, and until these three landed the screen had no way to make one, no way to
// put a (title × grade) row on an empty matrix, and no way to turn a draft into the
// list that bills. The rules the cases hold down: the create is `POST /price-lists` with
// the contract in the body and `status: 'draft'`; an added row is LOCAL until its rates
// go through the same preview → confirm cycle as every other cell; activation is a
// full-body `PUT /price-lists/{id}` with only the status moved, refused on screen while
// unsaved edits exist, and never offered on a list that is already active.

const NEW_LIST = '01PRICELIST0000000000NEW1'

function createControl(): HTMLElement {
  return screen.getByRole('button', { name: /^قائمة جديدة$/ })
}

function activateControl(): HTMLElement | undefined {
  return screen.queryAllByRole('button', { name: /اعتماد/ })[0]
}

function addRowControl(): HTMLElement | undefined {
  return screen.queryAllByRole('button', { name: /إضافة صف/ })[0]
}

/** Every editable rate cell in the matrix — the added row's cells are empty strings. */
function matrixInputs(): HTMLInputElement[] {
  return within(matrixTable()).queryAllByRole('textbox') as HTMLInputElement[]
}

describe('switching the client drops the previous client\'s matrix', () => {
  // The hooks keep the previous key's rows while the next key loads. A client whose
  // contract has no price list disables the items query, and a disabled query keeps
  // that placeholder for good: the previous client's card stayed on screen, under the
  // new client's name, with a live «مراجعة التغييرات» button over it.
  const OTHER = '01CLIENT000000000000OTH01'
  const OTHER_CONTRACT = '01CONTRACT0000000000OTH01'
  const BARE = '01CLIENT000000000000BAR01'

  function serveThreeClients() {
    serveSeededState()
    serve('GET', /^\/api\/clients(\?|$)/, {
      body: listOf([
        cementra,
        { ...cementra, id: OTHER, code: 'CL-02', name_ar: 'عميل بلا قوائم أسعار' },
        { ...cementra, id: BARE, code: 'CL-03', name_ar: 'عميل بلا عقود' },
      ]),
    })
    serve('GET', new RegExp(`^/api/clients/${OTHER}/commercial-contracts`), {
      body: listOf([{ ...cementraContract, id: OTHER_CONTRACT, client_id: OTHER, contract_number: 'CNT-2026-099' }]),
    })
    serve('GET', new RegExp(`^/api/clients/${BARE}/commercial-contracts`), { body: listOf([]) })
    serve('GET', new RegExp(`^/api/price-lists\\?.*contract=${OTHER_CONTRACT}`), { body: listOf([]) })
  }

  const clientSelect = () => screen.getAllByRole('combobox')[0] as HTMLSelectElement

  it.each([
    ['a contract with no price list', OTHER],
    ['no contract at all', BARE],
  ])('shows no rates and no lists for a client with %s', async (_, clientId) => {
    serveThreeClients()
    mount()
    await waitFor(() => rateCell('3.2000'))

    fireEvent.change(clientSelect(), { target: { value: clientId } })

    await waitFor(() => expect(bodyText()).toMatch(/لا توجد قوائم أسعار لهذا العقد/))
    expect(rateCells(), 'the previous client\'s rates are still on screen').toHaveLength(0)
    expect(bodyText()).not.toMatch(/SERIES-PL/)
    expect(bodyText(), 'a client with nothing to load is shown as loading forever').not.toMatch(/جارٍ التحميل/)
  })
})

describe('a contract\'s first list is created with POST /api/price-lists', () => {
  it('offers a series whose rows are outside the current price-list page', async () => {
    const remoteSeries = priceList({
      id: '01PRICELIST000000REMOTE01',
      series_id: 'SERIES-REMOTE-PAGE',
      name_ar: 'قائمة من صفحة أخرى',
      valid_from: '2025-01-01',
      valid_to: '2025-12-31',
      status: 'superseded',
    })
    serveContext()
    serve('GET', /^\/api\/price-lists\?/, (match) => ({
      body: listOf(match.input.includes('limit=500')
        ? [activeList, draftList, blankList, remoteSeries]
        : [activeList, draftList, blankList]),
    }))
    serve('GET', new RegExp(`^/api/price-lists/${ACTIVE}/items`), { body: listOf(ACTIVE_ITEMS) })
    serve('GET', new RegExp(`^/api/price-lists/${DRAFT}/items`), { body: listOf(DRAFT_ITEMS) })
    serve('GET', new RegExp(`^/api/price-lists/${BLANK}/items`), { body: listOf([]) })

    mount()
    await waitFor(() => listRow('01/01/2026'))
    fireEvent.click(createControl())
    const select = within(dialog()).getByTestId(TESTIDS.a4.seriesSource) as HTMLSelectElement
    expect(Array.from(select.options).some((option) => option.value === remoteSeries.series_id)).toBe(true)
  })

  it('posts the contract, series and period as a draft, then shows the row the server made', async () => {
    serveSeededState()
    const created = priceList({
      id: NEW_LIST,
      series_id: SERIES,
      name_ar: 'أسعار موقع عمّان',
      valid_from: '2028-01-01',
      valid_to: null,
      status: 'draft',
      created_by: '01USER0000000000000000001',
    })
    let made = false
    serve('GET', /^\/api\/price-lists(\?|$)/, () => ({
      body: listOf(made ? [activeList, draftList, blankList, created] : [activeList, draftList, blankList]),
    }))
    serve('POST', /^\/api\/price-lists$/, () => {
      made = true
      return { status: 201, body: created }
    })
    serve('GET', new RegExp(`^/api/price-lists/${NEW_LIST}/items`), { body: listOf([]) })

    mount()
    await waitFor(() => listRow('01/01/2026'))

    fireEvent.click(createControl())
    fireEvent.change(within(dialog()).getByPlaceholderText(/أسعار موقع/), { target: { value: 'أسعار موقع عمّان' } })
    const seriesSelect = within(dialog()).getByTestId(TESTIDS.a4.seriesSource) as HTMLSelectElement
    if (seriesSelect) fireEvent.change(seriesSelect, { target: { value: SERIES } })
    const [validFrom] = dialog().querySelectorAll<HTMLInputElement>('input[type="date"]')
    if (validFrom) fireEvent.change(validFrom, { target: { value: '2028-01-01' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: /إنشاء/ }))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/price-lists$/)
      if (posts.length === 0) throw new Error('the create control sent no POST /api/price-lists')
      return posts
    })
    // `createPriceListSchema`: the contract is in the BODY, not the query, and the list
    // opens as a draft — `status` is defaulted by the schema, stated here so a server
    // that ever changes the default cannot make the first click an activation.
    expect(JSON.parse(String(post?.init.body ?? '{}'))).toEqual({
      commercial_contract_id: CONTRACT,
      series_id: SERIES,
      name_ar: 'أسعار موقع عمّان',
      valid_from: '2028-01-01',
      valid_to: null,
      status: 'draft',
    })
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
    expect(callsTo('POST', /\/clone$/), 'the create was made as a clone').toHaveLength(0)

    // The list is re-read and the new row is the server's, then selected — an empty
    // matrix under it, because nothing was priced.
    const row = await waitFor(() => listRow('01/01/2028'))
    expect(row.textContent).toContain('أسعار موقع عمّان')
    await waitFor(() =>
      expect(callsTo('GET', new RegExp(`^/api/price-lists/${NEW_LIST}/items`)).length).toBeGreaterThan(0),
    )
    expect(rateCells()).toHaveLength(0)
  })

  it('requires a list name on screen and sends nothing', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))

    fireEvent.click(createControl())
    const [validFrom] = dialog().querySelectorAll<HTMLInputElement>('input[type="date"]')
    if (validFrom) fireEvent.change(validFrom, { target: { value: '2028-01-01' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: /إنشاء/ }))

    expect(callsTo('POST', /^\/api\/price-lists$/), 'an unnamed list was posted').toHaveLength(0)
    expect(dialogIsOpen()).toBe(true)
    expect(dialog().textContent).toMatch(/راجع الاسم وتاريخ السريان/)
  })
})

describe('a draft matrix grows rows through the (title × grade) adder', () => {
  it('offers «كل الدرجات» first, adds it once, and sends a null grade cell', async () => {
    serveSeededState()
    let previewBody: unknown = null
    serve('PUT', new RegExp(`^/api/price-lists/${BLANK}/items`), (match, init) => {
      previewBody = JSON.parse(String(init.body ?? 'null'))
      const added = diffRow(MECH, null, 'regular', 'added', null, '3.5000')
      const body = { ...diffOf('preview', { added: [added], unchanged: 0 }), price_list_id: BLANK }
      return { body: /[?&]preview=true/.test(match.input) ? body : { ...body, mode: 'apply' } }
    })

    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/07/2027', BLANK)
    await waitFor(() => expect(bodyText()).toMatch(/لا توجد بنود/))
    fireEvent.change(screen.getByLabelText('المسمى الفوتري للصف الجديد'), { target: { value: MECH } })

    const gradeSelect = screen.getByTestId('a4-grade') as HTMLSelectElement
    expect(gradeSelect.options[0]?.textContent).toBe('كل الدرجات')
    fireEvent.change(gradeSelect, { target: { value: '' } })
    fireEvent.click(addRowControl()!)
    await waitFor(() => expect(matrixInputs()).toHaveLength(6))
    expect(matrixTable().textContent).toContain('كل الدرجات')

    fireEvent.change(gradeSelect, { target: { value: '' } })
    expect((addRowControl() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(matrixInputs()[0]!, { target: { value: '3.5000' } })
    reviewChanges()
    await waitFor(() => expect(previewCalls().length).toBeGreaterThan(0))
    expect(previewBody).toEqual([
      { billing_title_id: MECH, grade_id: null, hour_class: 'regular', unit_rate: '3.5000', uom: 'hour' },
    ])
  })

  it('adds a row of empty cells, and the typed rate reaches the preview as one item', async () => {
    serveSeededState()
    let previewBody: unknown = null
    serve('PUT', new RegExp(`^/api/price-lists/${BLANK}/items`), (match, init) => {
      previewBody = JSON.parse(String(init.body ?? 'null'))
      const added = diffRow(MECH, MECH_B, 'regular', 'added', null, '3.5000')
      const body = { ...diffOf('preview', { added: [added], unchanged: 0 }), price_list_id: BLANK }
      return { body: /[?&]preview=true/.test(match.input) ? body : { ...body, mode: 'apply' } }
    })

    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/07/2027', BLANK)
    await waitFor(() => expect(bodyText()).toMatch(/لا توجد بنود/))

    // The adder names titles, never ids, and offers only BILLING titles.
    const titleSelect = screen.getByLabelText('المسمى الفوتري للصف الجديد') as HTMLSelectElement
    expect(within(titleSelect).getByText(MECH_NAME)).toBeTruthy()
    fireEvent.change(titleSelect, { target: { value: MECH } })

    // Grades are read per title (`GET /job-titles/{id}/grades`), so the grade list
    // fills after the title is chosen.
    const gradeSelect = screen.getByLabelText('درجة الصف الجديد') as HTMLSelectElement
    await waitFor(() => expect(within(gradeSelect).queryAllByRole('option', { name: new RegExp(MECH_GRADE_NAME) }).length).toBeGreaterThan(0))
    fireEvent.change(gradeSelect, { target: { value: MECH_B } })
    fireEvent.click(addRowControl()!)

    // One row, six cells — one per billing hour class — and every one of them empty:
    // an added row is an axis entry, not six invented rates.
    const inputs = await waitFor(() => {
      const found = matrixInputs()
      if (found.length === 0) throw new Error('adding a row put nothing on the matrix')
      return found
    })
    expect(inputs).toHaveLength(6)
    for (const input of inputs) expect(input.value).toBe('')
    expect(rateCells(), 'the added row came with rates nobody typed').toHaveLength(0)
    expect(screen.getAllByText(MECH_NAME).length).toBeGreaterThan(0)

    // The same row cannot be added twice.
    fireEvent.change(gradeSelect, { target: { value: MECH_B } })
    expect((addRowControl() as HTMLButtonElement).disabled, 'the adder offers a row the matrix already has').toBe(true)

    // Type one rate and review: the payload is that one cell and nothing else — no
    // empty cells posted as zero, no cell for the five classes left blank.
    fireEvent.change(inputs[0]!, { target: { value: '3.5000' } })
    reviewChanges()
    await waitFor(() => expect(previewCalls().length).toBeGreaterThan(0))
    expect(previewBody).toEqual([
      { billing_title_id: MECH, grade_id: MECH_B, hour_class: 'regular', unit_rate: '3.5000', uom: 'hour' },
    ])
    await waitFor(() => expect(dialogIsOpen()).toBe(true))
    expect(dialog().textContent).toContain('3.5000')
  })

  it('folds Arabic digits typed into a cell to Western, and sends the folded rate', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    const cell = await waitFor(() => rateCell('3.4000'))

    // An Arabic keyboard: ٣٫٦ is 3.6 with the Arabic decimal separator. The field
    // settles to Western digits as the operator types (DS-51), and the preview carries
    // the folded string — the server's `positiveMoneyString` never meets a ٣.
    fireEvent.change(cell, { target: { value: '٣٫٦٠٠٠' } })
    expect(cell.value).toBe('3.6000')

    // A number field by hand: letters, a sign and a second point never become state.
    fireEvent.change(cell, { target: { value: '3a.6-0.00' } })
    expect(cell.value).toBe('3.6000')

    reviewChanges()
    await waitFor(() => expect(previewCalls().length).toBeGreaterThan(0))
    const raw = String(previewCalls()[0]?.init.body ?? 'null')
    const items = JSON.parse(raw) as PriceListItemRow[]
    expect(items.map((item) => item.unit_rate)).toContain('3.6000')
    expect(raw).not.toMatch(/[\u0660-\u0669\u066B]/)
  })

  it('says every cell is JOD per hour, above the matrix', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    expect(bodyText()).toMatch(/بالدينار الأردني لكل ساعة/)
    expect(rateCell('3.4000').getAttribute('aria-label')).toMatch(/دينار لكل ساعة/)
  })

  it('sends nothing for an added row with no rate typed, and says why', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/07/2027', BLANK)
    await waitFor(() => expect(bodyText()).toMatch(/لا توجد بنود/))

    fireEvent.change(screen.getByLabelText('المسمى الفوتري للصف الجديد'), { target: { value: MECH } })
    const gradeSelect = screen.getByLabelText('درجة الصف الجديد')
    await waitFor(() => expect(within(gradeSelect).queryAllByRole('option', { name: new RegExp(MECH_GRADE_NAME) }).length).toBeGreaterThan(0))
    fireEvent.change(gradeSelect, { target: { value: MECH_B } })
    fireEvent.click(addRowControl()!)
    await waitFor(() => expect(matrixInputs()).toHaveLength(6))

    reviewChanges()
    // `priceListItemsSchema` is `.min(1)`: an empty matrix is not a preview to send.
    expect(previewCalls()).toHaveLength(0)
    expect(bodyText()).toMatch(/سعراً واحداً على الأقل/)
  })

  it('is not offered on an active list', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2026', ACTIVE)
    await waitFor(() => rateCell('3.2000'))

    expect(addRowControl(), 'a locked list offers to grow').toBeUndefined()
    expect(screen.queryAllByLabelText('المسمى الفوتري للصف الجديد')).toHaveLength(0)
  })

  it('drops the added rows when another list is selected', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/07/2027', BLANK)
    await waitFor(() => expect(bodyText()).toMatch(/لا توجد بنود/))

    fireEvent.change(screen.getByLabelText('المسمى الفوتري للصف الجديد'), { target: { value: MECH } })
    const gradeSelect = screen.getByLabelText('درجة الصف الجديد')
    await waitFor(() => expect(within(gradeSelect).queryAllByRole('option', { name: new RegExp(MECH_GRADE_NAME) }).length).toBeGreaterThan(0))
    fireEvent.change(gradeSelect, { target: { value: MECH_B } })
    fireEvent.click(addRowControl()!)
    await waitFor(() => expect(matrixInputs()).toHaveLength(6))

    // A row added to the blank list must not appear on the draft's matrix — fifteen
    // server rows of six cells each, not three plus somebody else's axis.
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))
    expect(matrixInputs()).toHaveLength(3 * 6)
  })
})

describe('a draft is activated with PUT /api/price-lists/{id}', () => {
  it('puts the header back with status active, and re-reads the list', async () => {
    serveSeededState()
    let activated = false
    serve('GET', /^\/api\/price-lists(\?|$)/, () => ({
      body: listOf(activated ? [activeList, { ...draftList, status: 'active' }, blankList] : [activeList, draftList, blankList]),
    }))
    serve('PUT', new RegExp(`^/api/price-lists/${DRAFT}$`), () => {
      activated = true
      return { body: { ...draftList, status: 'active' } }
    })

    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    fireEvent.click(activateControl()!)
    await waitFor(() => expect(dialogIsOpen()).toBe(true))
    // The modal says what the click does: the list locks. INV-15's word.
    expect(dialog().textContent).toMatch(/مقفلة|لا تعديل/)
    fireEvent.click(within(dialog()).getByRole('button', { name: /تأكيد الاعتماد/ }))

    const [put] = await waitFor(() => {
      const puts = callsTo('PUT', new RegExp(`^/api/price-lists/${DRAFT}$`))
      if (puts.length === 0) throw new Error('confirming the activation sent no PUT /api/price-lists/{id}')
      return puts
    })
    // The owner contract and series are fixed at creation; activation updates only the
    // editable header and status.
    expect(JSON.parse(String(put?.init.body ?? '{}'))).toEqual({
      name_ar: 'أسعار سمنترا',
      valid_from: '2027-01-01',
      valid_to: null,
      status: 'active',
    })
    expect(headerOf(put?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // Re-read, not spliced: the row on screen is the server's, and it is now locked.
    await waitFor(() => expect(dialogIsOpen()).toBe(false))
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/price-lists(\?|$)/).length, 'the list was not re-read after activation').toBeGreaterThan(1),
    )
    await waitFor(() => {
      for (const cell of rateCells()) expect(cell.disabled).toBe(true)
    })
  })

  it('will not activate over unsaved edits', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    fireEvent.change(rateCell('3.4000'), { target: { value: '3.6000' } })
    fireEvent.click(activateControl()!)
    await waitFor(() => expect(dialogIsOpen()).toBe(true))

    // Activation locks what the SERVER holds. A rate typed and not confirmed is not on
    // the server, and a list activated under it locks the old rate with the new one
    // still on screen — the operator would read an uplift that never happened.
    const confirm = within(dialog()).getByRole('button', { name: /تأكيد الاعتماد/ }) as HTMLButtonElement
    expect(confirm.disabled, 'activation is offered over an unsaved edit').toBe(true)
    expect(dialog().textContent).toMatch(/غير محفوظة/)
    fireEvent.click(confirm)
    expect(callsTo('PUT', new RegExp(`^/api/price-lists/${DRAFT}$`))).toHaveLength(0)
  })

  it('shows the API\'s Arabic refusal when the list was activated under the operator', async () => {
    serveSeededState()
    serve('PUT', new RegExp(`^/api/price-lists/${DRAFT}$`), {
      status: 409,
      body: { ...DATED_ROW_STARTED, message_ar: 'قائمة الأسعار هذه لم تعد مسودة، ولا يمكن تعديلها' },
    })

    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2027', DRAFT)
    await waitFor(() => rateCell('3.4000'))

    fireEvent.click(activateControl()!)
    await waitFor(() => expect(dialogIsOpen()).toBe(true))
    fireEvent.click(within(dialog()).getByRole('button', { name: /تأكيد الاعتماد/ }))

    await waitFor(() =>
      expect(screen.getAllByText('قائمة الأسعار هذه لم تعد مسودة، ولا يمكن تعديلها').length).toBeGreaterThan(0),
    )
    expect(dialogIsOpen(), 'the refusal closed the modal as if it had succeeded').toBe(true)
  })

  it('is not offered on a list that is already active', async () => {
    serveSeededState()
    mount()
    await waitFor(() => listRow('01/01/2026'))
    await select('01/01/2026', ACTIVE)
    await waitFor(() => rateCell('3.2000'))

    expect(activateControl(), 'an active list offers to be activated again').toBeUndefined()
  })
})
