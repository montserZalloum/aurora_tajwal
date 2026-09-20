import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WORK_PACKAGE_STATUSES, updateWorkPackageSchema } from '@tajwal/contracts'
import type {
  ClientRow,
  CommercialContractRow,
  WorkPackageRow,
  WorkPackageStatus,
} from '@tajwal/contracts'
import A03WorkPackages from '../../src/pages/admin/A03WorkPackages'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * A-3 «حزم العمل وأوامر الشراء» against the real API (spec §4, §5).
 *
 * The screen exists because of FR-BIL-9, and FR-BIL-9 exists because of one fact
 * from the corpus: the shutdown ran **nine** work packages against numbers the
 * CLIENT issued, and one settlement spanned two client entities at once (OMCO 866 /
 * AMCO 66). Billing therefore keys on the PACKAGE, not on the site and not on the
 * commercial contract — migration 0101's own comment on `work_package` says so. So
 * the thing this screen has to get right is the set of keys a billing clerk matches
 * against the client's paperwork: the PO number, the contract, and the period the
 * package was valid over. Everything else on the page is decoration around those.
 *
 * The second thing it has to get right is subtler. `budget` is a real column; the
 * consumption against it is computed by phase 7 and **is not stored anywhere yet**
 * (the migration comment again, and spec §5's A-3 bullet: *"budget/consumed KPIs
 * read the `budget` column and zero consumption (phase 7 fills)"*). Until then the
 * screen has to show a zero that is honest about being a zero-shaped hole rather
 * than a measurement — because the day phase 7 lands, a package that really has
 * consumed nothing will render the identical glyph, and a reader who cannot tell
 * the two apart has been told something false about a client's money in both
 * directions at once.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `WORK_PACKAGES` / `CLIENTS` constants through `src/data`,
 * so every assertion below fails — that is the point. It is made green by P1-T12
 * (`app/src/api/org.ts` + `A03WorkPackages.tsx`), neither of which exists yet.
 *
 * Three deliberate choices, stated once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. `tasks.md` row T12 says msw;
 *   msw is not installed, and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx`
 *   and the five landed p0 page specs already share a working fetch-stub pattern.
 *   One convention beats two.
 *
 *   Every payload below is the shape the server really sends, copied from the landed
 *   code rather than invented: `WorkPackageRow` and `ClientRow` are imported from
 *   `@tajwal/contracts` so a drift in either breaks this file rather than silently
 *   letting it pass, the `{rows, total_row_count, totals}` envelope is
 *   `WorkPackageController.list`'s literal return, and the `PUT` body is checked with
 *   `updateWorkPackageSchema` — the same schema `zodBody()` validates the request
 *   with on the other side of the wire. A spec that mocks a tidier shape than the
 *   server sends is a client for an API that does not exist.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A3 = screenDef('A-3')

// ── the fixture ─────────────────────────────────────────────────────────────
//
// Ids are opaque strings in the style `a12.spec.tsx` already uses: they only have to
// be distinct and recognisable in a failure message, and — this matters here — they
// must NOT be the prototype's `CL-01` / `WP-CL-01-1`, so that an assertion cannot be
// satisfied by the module-level fixture the wiring is supposed to delete.
//
// Names, PO numbers and budgets are likewise chosen outside the prototype's ranges
// (`packages/seed-data/src/billing.ts` mints `PO-2026-1200`…`PO-2026-1244` and three
// fixed titles per client). A test that passes against `WORK_PACKAGES` has proved
// nothing, and with overlapping fixtures that is easy to do by accident.

const CEM = '01CLIENTCEM'
const JPMC = '01CLIENTJPMC'
const AMCO = '01CLIENTAMCO'

const CNT_CEM = '01CNTCEM'
const CNT_JPMC = '01CNTJPMC'

const WP_SHUTDOWN = '01WPSHUTDOWN'
const WP_MAINT = '01WPMAINT'
const WP_SETTLEMENT = '01WPSETTLEMENT'

const CEM_NAME = 'شركة مصانع الإسمنت — سمنترا'
const JPMC_NAME = 'شركة مناجم الفوسفات الأردنية'
const AMCO_NAME = 'AMCO للفنادق والمنتجعات'

/** `GET /api/clients` — `ClientController.list`'s rows, straight off the table. */
const CLIENT_ROWS: ClientRow[] = [
  {
    id: CEM,
    legal_entity_id: 'TAJWAL',
    code: 'CL-CEM',
    name_ar: CEM_NAME,
    name_en: 'Cementra Cement',
    tags: [],
    status: 'active',
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: JPMC,
    legal_entity_id: 'TAJWAL',
    code: 'CL-JPMC',
    name_ar: JPMC_NAME,
    name_en: 'JPMC',
    tags: [],
    status: 'active',
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: AMCO,
    legal_entity_id: 'TAJWAL',
    code: 'CL-AMCO',
    name_ar: AMCO_NAME,
    name_en: 'AMCO Hotels',
    tags: [],
    status: 'active',
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-01T00:00:00.000Z',
  },
]

/**
 * `GET /api/clients/{id}/commercial-contracts` — `ClientController.commercialContracts`.
 *
 * A work package row carries `commercial_contract_id` and nothing else about the
 * contract, so the CODE a billing clerk actually matches against («CNT-2026-011»)
 * has to come from here. There is no bare `GET /commercial-contracts`: a contract has
 * no meaning outside its client, and `CommercialContractController`'s own header says
 * so. The clients on this screen are counted in single digits, which is why §4 never
 * gave the list a `page`.
 */
function contractRow(over: Partial<CommercialContractRow> & { id: string; client_id: string; code: string }): CommercialContractRow {
  return {
    legal_entity_id: 'TAJWAL',
    valid_from: '2026-01-01',
    valid_to: null,
    price_list_id: null,
    invoice_template_id: null,
    holiday_recognition_policy_id: null,
    special_month_billing_face: 'value',
    billable_default: true,
    client_approval_enabled: false,
    external_reverify_days: 90,
    supersedes_commercial_contract_id: null,
    quotation_id: null,
    correction_policy: null,
    status: 'active',
    created_by: 'seed',
    created_at: '2026-01-01T00:00:00.000Z',
    ...over,
  }
}

const CONTRACTS_BY_CLIENT: Record<string, CommercialContractRow[]> = {
  [CEM]: [contractRow({ id: CNT_CEM, client_id: CEM, code: 'CNT-2026-011', valid_to: '2026-12-31' })],
  [JPMC]: [contractRow({ id: CNT_JPMC, client_id: JPMC, code: 'CNT-2025-204', valid_from: '2025-07-01', valid_to: '2027-06-30' })],
  [AMCO]: [],
}

/**
 * The Cementra shutdown package. `budget` is `NUMERIC(18,4)` and crosses the wire as
 * the decimal STRING "185000.0000" — the `NUMERIC` type-parser override in
 * `platform/db/pool.ts` is what keeps it one, and INV-5 does not stop at the network
 * boundary. Four declared places, and the screen renders four.
 */
const shutdown: WorkPackageRow = {
  id: WP_SHUTDOWN,
  legal_entity_id: 'TAJWAL',
  client_id: CEM,
  commercial_contract_id: CNT_CEM,
  po_number: 'PO-2026-4471',
  name: 'إيقاف مصنع سمنترا 2026 — أعمال الميكانيك',
  valid_from: '2026-03-01',
  valid_to: '2026-05-31',
  status: 'active',
  budget: '185000.0000',
  created_by: 'seed',
  created_at: '2026-02-10T08:00:00.000Z',
}

/** An open-ended package: `valid_to` is null and stays null until somebody closes it. */
const maintenance: WorkPackageRow = {
  id: WP_MAINT,
  legal_entity_id: 'TAJWAL',
  client_id: JPMC,
  commercial_contract_id: CNT_JPMC,
  po_number: 'PO-2026-4488',
  name: 'تشغيل وصيانة الشيدية — الدفعة الثانية',
  valid_from: '2025-07-01',
  valid_to: null,
  status: 'active',
  budget: '42750.5000',
  created_by: 'seed',
  created_at: '2025-06-20T08:00:00.000Z',
}

/**
 * The settlement the corpus's forensic note is about: it spanned two client entities
 * (OMCO 866 / AMCO 66), so it hangs off NO single commercial contract, the client
 * never issued a PO for it, and no budget was ever agreed. Three nullable columns,
 * all null on one row, on purpose — this is the row that catches a screen which
 * renders `null` as a blank cell or, worse, as a zero.
 */
const settlement: WorkPackageRow = {
  id: WP_SETTLEMENT,
  legal_entity_id: 'TAJWAL',
  client_id: AMCO,
  commercial_contract_id: null,
  po_number: null,
  name: 'تسوية إعاشة الإيقاف — OMCO / AMCO',
  valid_from: '2026-04-01',
  valid_to: '2026-06-30',
  status: 'completed',
  budget: null,
  created_by: 'seed',
  created_at: '2026-07-02T08:00:00.000Z',
}

const PACKAGES = [shutdown, maintenance, settlement]

const WORK_PACKAGE_TOTALS = {
  budget_total: '227750.5000',
  consumed_total: '0.0000',
  remaining_total: '227750.5000',
  by_client: {
    [CEM]: { count: 1, budget_total: '185000.0000', consumed_total: '0.0000' },
    [JPMC]: { count: 1, budget_total: '42750.5000', consumed_total: '0.0000' },
    [AMCO]: { count: 1, budget_total: '0.0000', consumed_total: '0.0000' },
  },
}

/**
 * The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`).
 * `WorkPackageController.list` computes totals over the full filtered set, so the KPI
 * tiles deliberately receive values that need not equal the rows in this page.
 */
const listOf = <T,>(rows: T[], totalRowCount = rows.length, totals: Record<string, unknown> = {}) => ({
  rows,
  total_row_count: totalRowCount,
  totals,
})

/** `permission.guard.ts`'s refusal, envelope and Arabic message verbatim. */
const PERMISSION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: org.work_package.update',
  details: { required: ['org.work_package.update'] },
  trace_id: '01TRACE00000000000000A03',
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
      const { status = 200, body } =
        typeof route.reply === 'function' ? route.reply(match, init) : route.reply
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
          message_en: `a03.spec.tsx has no route for ${method} ${url}`,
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

/**
 * The seeded starting state: the three packages, the three clients, and each client's
 * commercial contracts. `POST /api/work-packages` is registered too — not because
 * this screen creates packages, but so that a screen which POSTs where it should PUT
 * gets seen and named instead of disappearing into a 501.
 */
function serveSeededState(packages: WorkPackageRow[] = PACKAGES, totalRowCount?: number) {
  serve('GET', /^\/api\/work-packages(\?|$)/, { body: listOf(packages, totalRowCount, WORK_PACKAGE_TOTALS) })
  serve('GET', /^\/api\/clients(\?|$)/, { body: listOf(CLIENT_ROWS) })
  serve('GET', /^\/api\/clients\/([^/?]+)\/commercial-contracts(\?|$)/, (match) => ({
    body: listOf(CONTRACTS_BY_CLIENT[match[1] ?? ''] ?? []),
  }))
  serve('POST', /^\/api\/work-packages$/, { body: shutdown })
  serve('PUT', /^\/api\/work-packages\/([^/?]+)$/, (match, init) => {
    const sent = JSON.parse(String(init.body ?? '{}')) as Partial<WorkPackageRow>
    const before = packages.find((pkg) => pkg.id === match[1]) ?? shutdown
    return { body: { ...before, ...sent } }
  })
}

function mount(entry = A3.path) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <A03WorkPackages screen={A3} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

/** The whole page as one whitespace-normalised string, for the count phrasings. */
function pageText() {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ')
}

/**
 * The package table's row for a package, located by a fragment of its name or its PO
 * number. Rows are found by content rather than by index because the screen renders
 * TWO tables — the per-client budget summary above and the package list below — and
 * an index-based lookup silently starts reading the wrong one the moment a client
 * drops out of the summary.
 */
function packageRow(needle: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(needle))
  if (!row) {
    throw new Error(
      `A-3 shows no row containing «${needle}» — the package list is not reading ` +
        'GET /api/work-packages',
    )
  }
  return row
}

/**
 * The KPI tile carrying a given label. `.micro` is what distinguishes a KPI label
 * from a column header in this design system — `KpiCard` renders its label through it
 * and `DataTable` renders a header as bare text in a `th` — and both tables on this
 * screen have a «المستهلك» column, so matching on the text alone finds three things.
 */
function kpi(label: string): HTMLElement {
  const tile = screen
    .getAllByText(label)
    .map((el) => (el.classList.contains('micro') ? el.closest('.card') : null))
    .find((card): card is HTMLElement => card !== null)
  if (!tile) throw new Error(`A-3 has no KPI tile labelled «${label}»`)
  return tile
}

/**
 * Pick an option out of one of the toolbar's `ControlSelect`s by the label a user
 * reads, and fire the change with whatever VALUE that option carries. Selecting by
 * the visible label rather than by the id is what lets the assertion afterwards be
 * about the value that reached the server: today the client filter's options come
 * from the prototype's `CLIENTS` and carry `CL-02`, and the difference between that
 * and the id the API knows is exactly what the test is looking for.
 */
function chooseOption(label: string) {
  const option = screen
    .getAllByRole('option')
    .find((candidate) => (candidate.textContent ?? '').trim() === label) as HTMLOptionElement | undefined
  if (!option) throw new Error(`no toolbar filter offers «${label}»`)
  const select = option.closest('select')
  if (!select) throw new Error(`«${label}» is not inside a select`)
  fireEvent.change(select, { target: { value: option.value } })
}

/** Open a package's drawer. Selecting a row is how the approved layout inspects one. */
function openPackage(needle: string) {
  fireEvent.click(packageRow(needle))
}

// ── the list ────────────────────────────────────────────────────────────────

describe('the package list comes from GET /api/work-packages', () => {
  it('asks the server for the packages instead of reading the module-level WORK_PACKAGES', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/work-packages(\?|$)/).length,
        'A-3 never asked for GET /api/work-packages — it is still reading src/data',
      ).toBeGreaterThan(0),
    )
  })

  it('renders the package the server sent — its name, its client and its PO number', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    // The row carries `client_id`, not a client name: the name is resolved through
    // `GET /api/clients`. A billing clerk matches a package against the client's own
    // paperwork, and «01CLIENTCEM» is not a thing anybody's paperwork says.
    expect(within(row).getByText(CEM_NAME)).toBeTruthy()
    expect(
      row.textContent,
      'the raw client id is on screen — the client name was never resolved',
    ).not.toContain(CEM)

    // DS-11 / DS-51: a PO number is a Latin code inside an Arabic page, so it renders
    // monospace and LTR-isolated through `<Code>`/`.num`. Left to the page's own
    // direction, `PO-2026-4471` reorders on screen and stops matching the paper.
    const po = within(row).getByText('PO-2026-4471')
    expect(po.closest('.num'), 'the PO number is not rendering through .num').toBeTruthy()
  })

  it('has no trace of the prototype fixture left in it', async () => {
    serveSeededState()
    mount()
    await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    // `WP-CL-01-1`, `PO-2026-1200` and the three repeated titles exist only in
    // `packages/seed-data/src/billing.ts`, which mints twenty-one packages — three per
    // client — regardless of what the server holds. CONVENTIONS §6 is explicit that a
    // wired screen DELETES its fake-data fallback rather than commenting it out, and
    // this is why: a screen that falls back on the fixture when a request fails shows
    // twenty-one packages with budgets and PO numbers that were never agreed with
    // anybody, next to three that were, with nothing to tell them apart.
    expect(
      screen.queryAllByText(/^WP-CL-\d\d-\d$/),
      'the prototype package ids are still being rendered',
    ).toHaveLength(0)
    expect(screen.queryAllByText('أعمال تشغيل وصيانة')).toHaveLength(0)
    expect(screen.queryAllByText('حزمة الشت داون السنوي')).toHaveLength(0)
    expect(screen.queryAllByText('خدمات مساندة وإعاشة')).toHaveLength(0)
    expect(
      screen.queryAllByText(/^PO-2026-12\d\d$/),
      'the prototype PO numbers are still being rendered',
    ).toHaveLength(0)
  })

  it('states the period from valid_from/valid_to, and shows an open package as open', async () => {
    serveSeededState()
    mount()

    const closed = await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))
    // `valid_from` and `valid_to` are `DATE` columns the service casts to text
    // (`valid_from::text`), and the pair is the half-open range `[from, to)` every
    // dated table in 0101 carries. The row states both ends because a PO is agreed
    // FOR a period, and «which month is this package still good for» is the question
    // the column exists to answer.
    expect(closed.textContent).toContain('01/03/2026')
    expect(closed.textContent).toContain('31/05/2026')

    const open = packageRow('تشغيل وصيانة الشيدية')
    expect(open.textContent).toContain('01/07/2025')
    // `valid_to` is null — the package has no agreed end. `fmtDate` throws on null,
    // so a screen that hands it straight through takes the page down; one that coerces
    // it prints 01/01/1970 or today's date, and a client is told their open-ended
    // package expired. An open window says it is open, the way A-9's «مدى السريان»
    // column already does, and shows no second date at all.
    expect(
      (open.textContent ?? '').match(/\d{2}\/\d{2}\/\d{4}/g) ?? [],
      'an open-ended package is showing a second date the server never sent',
    ).toHaveLength(1)
    expect(within(open).getByText('مستمر')).toBeTruthy()
  })

  it('renders every status the API can send as Arabic, and never leaks the raw enum', async () => {
    // `work_package.status` is `CHECK (status IN ('active', 'completed', 'suspended'))`
    // and all three reach this list. The screen's vocabulary is «نشطة | مكتملة |
    // معلّقة» — three words the corpus's own sheets use — and none of the three English
    // ones should ever be shown to a billing clerk.
    serveSeededState([
      shutdown,
      { ...maintenance, status: 'suspended' },
      settlement,
    ])
    mount()

    await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    for (const raw of WORK_PACKAGE_STATUSES) {
      expect(
        screen.queryAllByText(new RegExp(raw)),
        `«${raw}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }
    expect(within(packageRow('إيقاف مصنع سمنترا 2026')).getByText('نشطة')).toBeTruthy()
    expect(within(packageRow('تشغيل وصيانة الشيدية')).getByText('معلّقة')).toBeTruthy()
    expect(within(packageRow('تسوية إعاشة الإيقاف')).getByText('مكتملة')).toBeTruthy()
  })
})

// ── the billing keys (FR-BIL-9) ─────────────────────────────────────────────

describe('the billing keys', () => {
  it('says a package carries no client PO rather than leaving the cell blank', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => packageRow('تسوية إعاشة الإيقاف'))

    // `po_number` is nullable, and this row is why: the OMCO/AMCO settlement was
    // never raised against a PO the client issued. A blank cell in the column a clerk
    // reads to find the PO is indistinguishable from a rendering failure — the clerk
    // goes looking for the number, does not find it, and assumes the screen is broken
    // rather than that there is none. An absent billing key has to be stated.
    const cells = within(row).getAllByRole('cell')
    const poCell = cells.find((cell) => /بدون|لا يوجد|غير|—/.test(cell.textContent ?? ''))
    expect(
      poCell,
      'the package with no PO number renders an empty cell instead of saying it has none',
    ).toBeTruthy()
  })

  it('names the commercial contract by its code, not by its id', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    // The list row carries `commercial_contract_id` and nothing else about the
    // contract, so the code has to be resolved through `GET /clients/{id}/
    // commercial-contracts` (spec §4 — there is no bare `GET /commercial-contracts`,
    // and `CommercialContractController`'s header explains why). «CNT-2026-011» is
    // what the client's paperwork says; the ULID is what the database says, and only
    // one of those two is on the invoice.
    expect(within(row).getByText('CNT-2026-011')).toBeTruthy()
    expect(row.textContent, 'the raw contract id is on screen').not.toContain(CNT_CEM)
  })

  it('says so when a package hangs off no single commercial contract', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => packageRow('تسوية إعاشة الإيقاف'))

    // `commercial_contract_id` is nullable because of this exact settlement — the
    // Zod schema's own comment says so: *"the shutdown's settlement spanned two client
    // entities (OMCO 866 / AMCO 66), so a package does not always hang off exactly one
    // commercial contract"*. The screen must not invent a contract for it, must not
    // borrow the client's other one, and must not leave the cell silent.
    expect(
      screen.queryAllByText('CNT-2026-011').length,
      'a package with no contract has been given the client\'s other contract',
    ).toBeLessThan(2)
    expect(
      /بدون عقد|خارج العقد|لا يوجد عقد|—/.test(row.textContent ?? ''),
      'the package that belongs to no commercial contract says nothing about that',
    ).toBe(true)
  })
})

// ── budget ──────────────────────────────────────────────────────────────────

describe('budget', () => {
  it('renders the budget at the scale the server declared', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    // `budget` is `NUMERIC(18,4)` and arrives as the string "185000.0000". Passed to
    // `<Num>` as a string it goes through `fmtMoneyString`, which groups the integer
    // part TEXTUALLY and passes the fraction through at whatever scale the server
    // declared. Passed through `Number()` first it becomes `fmtMoney`'s three places —
    // "185,000.000" — or, as the prototype does today with `dp={0}`, "185,000". Both
    // look right. Neither is the number that was agreed, because the scale is the
    // server's statement of how exact the figure is (INV-5, CONVENTIONS §6).
    const amount = within(row).getByText('185,000.0000')
    expect(amount.closest('.num'), 'the budget is not rendering through .num').toBeTruthy()
    expect(screen.queryAllByText('185,000.000'), 'the budget was reformatted as a float').toHaveLength(0)
    expect(screen.queryAllByText('185,000'), 'the budget lost its declared scale').toHaveLength(0)
  })

  it('totals the budget over the packages the server returned, at that same scale', async () => {
    // Only one row is visible, while the envelope's totals describe the full filtered
    // set. The tile must read `totals`, not add the page-local 185,000.0000.
    serveSeededState([shutdown], 3)
    mount()

    await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    // 185,000.0000 + 42,750.5000, with the third package contributing nothing because
    // no budget was agreed for it. The full-set `totals` block is the source of truth;
    // adding only the visible row would be wrong. `Number()` plus `fmtMoney`'s default
    // three places lands on "227,750.500" and the prototype's `dp={0}` rounds it to
    // "227,751", which is a JOD the customer never budgeted.
    const tile = kpi('إجمالي الميزانية')
    expect(within(tile).getByText('227,750.5000')).toBeTruthy()
    expect(screen.queryAllByText('227,750.500')).toHaveLength(0)
    expect(screen.queryAllByText('227,751')).toHaveLength(0)
  })

  it('shows a package with no agreed budget as having none, not as zero', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => packageRow('تسوية إعاشة الإيقاف'))

    // `budget` is null on the settlement: no ceiling was ever agreed. "0.0000" says
    // the opposite — that a ceiling of nothing was agreed — and on a screen whose
    // whole point is comparing consumption against a ceiling, that turns an
    // unbudgeted package into one that is over budget the moment phase 7 costs it.
    //
    // The row does show one "0.0000": the consumption, which really is zero (see the
    // next block). Exactly one, though — the second would be the budget.
    expect(
      within(row).queryAllByText('0.0000'),
      'the package with no agreed budget is rendering its budget as zero',
    ).toHaveLength(1)
    expect(
      /بلا سقف|غير محدد|لا يوجد|بدون ميزانية|—/.test(row.textContent ?? ''),
      'the package with no agreed budget says nothing about not having one',
    ).toBe(true)

    // And it is not counted among the packages that overran: nothing can overrun a
    // ceiling that was never set, and a false overrun on a client's PO is a phone call.
    expect(within(kpi('حزم تجاوزت الميزانية')).getByText('0')).toBeTruthy()
  })
})

// ── consumption, which phase 7 fills ────────────────────────────────────────

describe('consumption is not computed until phase 7', () => {
  it('renders the consumption as a real zero, everywhere it appears', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    // Migration 0101's comment on `work_package`: *"consumption is computed by phase 7
    // and is not stored here"*, and spec §5's A-3 bullet says the KPIs read the budget
    // column and a zero consumption until then. So the number is zero — and it is a
    // NUMBER, rendered at the same declared scale as the budget beside it, not a dash
    // and not an empty cell. A screen that blanks the column has removed the row's
    // second half, and the reader cannot compare what was spent against what was
    // agreed even to conclude that nothing has been spent yet.
    const zero = within(row).getByText('0.0000')
    expect(zero.closest('.num'), 'the consumption is not rendering through .num').toBeTruthy()

    const tile = kpi('المستهلك')
    expect(
      within(tile).getByText('0.0000'),
      'the consumed KPI is not showing a zero at the scale the budget was sent at',
    ).toBeTruthy()
    expect(
      /^\s*(—|–|-|لا يوجد|غير متاح|N\/A)\s*$/.test(
        within(tile).getByText('0.0000').textContent ?? '',
      ),
      'the consumed KPI is a placeholder rather than a number',
    ).toBe(false)
  })

  it('says on the tile that the zero is a phase-7 placeholder, not a measurement', async () => {
    serveSeededState()
    mount()
    await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    const tile = kpi('المستهلك')

    // This is the whole reason the previous case is not enough. Phase 7 will one day
    // compute a consumption of exactly zero for a package nobody has worked on yet,
    // and it will render the identical "0.0000". Today's zero means "nobody has
    // measured this"; that one will mean "measured, and nothing was spent". They are
    // opposite answers to the question a client asks on the phone, and the only thing
    // that separates them on screen is a sentence saying which one this is.
    //
    // Naming the phase is the house convention for exactly this, and every sibling
    // screen in spec §5 already does it: E-6's sections carry the phase-5 note, A-18's
    // delegations tab a phase-6 callout, A-1's holiday-recognition face a phase hint.
    expect(
      within(tile).getByText(/(?:المرحلة|مرحلة|phase)\s*7/i),
      'the consumed tile shows a zero with nothing to say it has not been computed yet',
    ).toBeTruthy()

    // And the hint belongs to THIS tile. A sentence about phase 7 floating elsewhere
    // on the page — in a footer, in a callout above the table — is not an explanation
    // of the number the reader is looking at; a09's disabled-activate case makes the
    // same point through `aria-describedby`, for the same reason.
    expect(
      within(kpi('إجمالي الميزانية')).queryAllByText(/(?:المرحلة|مرحلة|phase)\s*7/i),
      'the phase hint is on the budget tile, which IS computed',
    ).toHaveLength(0)
  })
})

// ── INV-9 ───────────────────────────────────────────────────────────────────

describe('the count the page states', () => {
  it('states the row count the server computed, not the number of rows it received', async () => {
    // Nine rows in the filtered set, three of them in front of the reader. The
    // divergence is deliberate and it is the only way to tell the two readings apart:
    // a screen that counts the array it happened to receive passes every fixture where
    // the two agree, and is wrong the first time this endpoint pages the way
    // `GET /persons` already does (spec §4, `page=`). `total_row_count` is the
    // server's own count over the whole filtered set — CONVENTIONS §4 puts it in the
    // envelope for precisely this — and FR-BIL-9's nine packages are the number a
    // billing clerk reconciles against.
    //
    // `DataTable`'s own footer prints `rows.length` and is a primitive this task may
    // not edit, so the server's number reaches the reader through `RowCount` («محسوب
    // عن N …») or a card footer. Either phrasing satisfies INV-9; neither number
    // being on the page does not.
    serveSeededState(PACKAGES, 9)
    mount()

    await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    expect(
      pageText(),
      'the page states no count from the envelope — a total that does not say what it ' +
        'counted is how 42,368 JOD went missing behind a SUBTOTAL over a filtered range',
    ).toMatch(/(محسوب عن|الإجمالي عن)\s*9\b/)
  })
})

describe('the page window stays in the server query', () => {
  it('shows the pager and requests page 2 without blanking the table', async () => {
    serveSeededState(PACKAGES, 120)
    mount()

    await waitFor(() => expect(pageText()).toContain('صفحة 1 من 3'))
    expect(pageText()).toContain('عرض 1–50 من أصل 120')

    fireEvent.click(screen.getByRole('button', { name: /التالي/ }))
    await waitFor(() =>
      expect(callsTo('GET', /[?&]page=2(?:&|$)/).length).toBeGreaterThan(0),
    )
    expect(pageText()).toContain('إيقاف مصنع سمنترا 2026')
  })

  it('keeps a deep-linked page through the initial search debounce', async () => {
    serveSeededState(PACKAGES, 120)
    mount(`${A3.path}?page=2&limit=50`)

    await waitFor(() => expect(pageText()).toContain('صفحة 2 من 3'))
    await new Promise((resolve) => window.setTimeout(resolve, 350))

    const workPackageCalls = callsTo('GET', /^\/api\/work-packages(\?|$)/)
    expect(workPackageCalls.length).toBeGreaterThan(0)
    expect(workPackageCalls.every((call) => /[?&]page=2(?:&|$)/.test(call.url))).toBe(true)
  })

  it('resets to page 1 when typing a server search', async () => {
    serveSeededState(PACKAGES, 120)
    mount(`${A3.path}?page=2&limit=50`)

    await waitFor(() => expect(pageText()).toContain('صفحة 2 من 3'))
    fireEvent.change(screen.getByPlaceholderText('اسم الحزمة، رقم أمر الشراء…'), {
      target: { value: 'سمنترا' },
    })

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/work-packages(\?|$)/).some((call) =>
          /[?&]q=/.test(call.url) && /[?&]page=1(?:&|$)/.test(call.url),
        ),
      ).toBe(true),
    )
  })

  it('resets to page 1 when a server filter changes', async () => {
    serveSeededState(PACKAGES, 120)
    mount(`${A3.path}?page=2&limit=50`)

    await waitFor(() => expect(pageText()).toContain('صفحة 2 من 3'))
    chooseOption(JPMC_NAME)

    await waitFor(() =>
      expect(callsTo('GET', /[?&]client=01CLIENTJPMC(?:&|$)/).some((call) => /[?&]page=1(?:&|$)/.test(call.url))).toBe(true),
    )
  })
})

// ── the filters are the endpoint's filters ──────────────────────────────────

describe('the toolbar filters are the endpoint\'s filters', () => {
  it('sends the chosen client to the server as ?client=', async () => {
    serveSeededState()
    mount()
    await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    chooseOption(JPMC_NAME)

    // `GET /work-packages?client=` is in spec §4 and `WorkPackageService.list` turns it
    // into a `WHERE client_id = $1`. Filtering the received array instead leaves
    // `total_row_count` describing a set the reader is no longer looking at (INV-9),
    // and it applies the filter on the wrong side of the data scope: the predicate
    // that decides which clients this user may see lives in the repository, not here.
    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`[?&]client=${JPMC}(&|$)`)).length,
        'choosing a client filtered the page instead of asking the server',
      ).toBeGreaterThan(0),
    )
  })

  it('sends the status filter as the API\'s enum, never the Arabic label', async () => {
    serveSeededState()
    mount()
    await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    chooseOption('مكتملة')

    // The screen's vocabulary is Arabic and the wire's is the closed set from
    // `WORK_PACKAGE_STATUSES`. `?status=مكتملة` reaches `status = $1` against a column
    // whose CHECK constraint has never heard of it, matches nothing, and the screen
    // renders an empty list that looks exactly like a client with no completed
    // packages — a wrong answer that is indistinguishable from a right one.
    await waitFor(() =>
      expect(
        callsTo('GET', /[?&]status=completed(&|$)/).length,
        'the status filter did not reach the server as the API\'s enum value',
      ).toBeGreaterThan(0),
    )
    expect(
      callsTo('GET', /status=%D9%85%D9%83%D8%AA%D9%85%D9%84%D8%A9|status=مكتملة/),
      'the Arabic label was sent on the wire as the status',
    ).toHaveLength(0)
  })
})

// ── updating a package ──────────────────────────────────────────────────────

describe('updating a package', () => {
  it('sends the change as PUT /api/work-packages/{id} with an Idempotency-Key', async () => {
    serveSeededState()
    mount()
    await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    openPackage('إيقاف مصنع سمنترا 2026')
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /تحديث الحالة/ })))

    const [update] = await waitFor(() => {
      const puts = callsTo('PUT', /^\/api\/work-packages\//)
      if (puts.length === 0) {
        throw new Error(
          'the status control changed nothing on the server — it is still a local ' +
            'useState (CONVENTIONS §6 replaces exactly this with a mutation)',
        )
      }
      return puts
    })
    expect(update?.url).toBe(`/api/work-packages/${WP_SHUTDOWN}`)
    // CONVENTIONS §4: every mutating endpoint carries one. A double-click on a slow
    // connection must not walk the status two steps down the cycle.
    expect(headerOf(update?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // And it is an update, not a creation. `POST /api/work-packages` is served in this
    // file so that a screen which posts here is caught and named — a second package
    // carrying the same client PO number is a second invoice line for work that was
    // done once.
    expect(
      callsTo('POST', /^\/api\/work-packages$/),
      'the status change created a new package instead of updating this one',
    ).toHaveLength(0)
  })

  it('replaces the whole package, keeping the PO number, the budget and the dates', async () => {
    serveSeededState()
    mount()
    await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    openPackage('إيقاف مصنع سمنترا 2026')
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /تحديث الحالة/ })))

    const [update] = await waitFor(() => {
      const puts = callsTo('PUT', /^\/api\/work-packages\//)
      if (puts.length === 0) throw new Error('the status control sent nothing')
      return puts
    })

    // `updateWorkPackageSchema` IS `createWorkPackageSchema` — the note at the top of
    // `packages/contracts/src/org.ts` says a `PUT` here is a full-body replacement, and
    // `WorkPackageRepository.update` writes every column unconditionally. So a screen
    // that sends `{status}` alone does not patch the status: it blanks `po_number`,
    // `name`, `budget` and both dates, which on this screen means unbilling nine
    // packages by pressing a button labelled «تحديث الحالة».
    //
    // Checked with the schema the API validates the request with, rather than with a
    // hand-written key list, so this assertion cannot drift away from the endpoint.
    const body = JSON.parse(String(update?.init.body ?? '{}')) as Record<string, unknown>
    const parsed = updateWorkPackageSchema.safeParse(body)
    expect(
      parsed.success,
      `the PUT body is not a valid work package payload: ${JSON.stringify(parsed.error?.issues ?? [])}`,
    ).toBe(true)

    expect(body['po_number'], 'the PUT dropped the client PO number').toBe('PO-2026-4471')
    expect(body['commercial_contract_id']).toBe(CNT_CEM)
    expect(body['client_id']).toBe(CEM)
    expect(body['name']).toBe(shutdown.name)
    expect(body['valid_from']).toBe('2026-03-01')
    expect(body['valid_to']).toBe('2026-05-31')

    // The budget goes back exactly as it arrived. `Number("185000.0000")` and back
    // again is `185000`, which the API happily stores — and the four places the
    // customer agreed the figure to are gone from the database, not just from a render.
    expect(typeof body['budget'], 'the budget was sent as a JS number').toBe('string')
    expect(body['budget']).toBe('185000.0000')

    // And the one thing that was meant to change, did.
    expect(WORK_PACKAGE_STATUSES).toContain(body['status'] as WorkPackageStatus)
    expect(body['status'], 'the request changed nothing').not.toBe('active')
  })

  it('shows the API\'s refusal without pretending the change landed', async () => {
    serveSeededState()
    // A reader holds `org.work_package.read` — that is what the screen's registry row
    // requires — and the update needs `org.work_package.update`. The button is on
    // their screen and the server is the boundary, exactly as spec §5 intends.
    serve('PUT', /^\/api\/work-packages\//, { status: 403, body: PERMISSION_DENIED })

    mount()
    await waitFor(() => packageRow('إيقاف مصنع سمنترا 2026'))

    openPackage('إيقاف مصنع سمنترا 2026')
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /تحديث الحالة/ })))

    await waitFor(() =>
      expect(
        screen.getAllByText(PERMISSION_DENIED.message_ar).length,
        'the 403 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )

    // The status on screen is still the server's. The prototype flips it locally and
    // shows a green «تم تحديث حالة …» flash; kept after a refusal, that is a screen
    // telling a clerk a package is suspended while the server still bills it as active
    // — and the flash is the confirmation they will remember, not the error.
    expect(within(packageRow('إيقاف مصنع سمنترا 2026')).getByText('نشطة')).toBeTruthy()
    expect(
      screen.queryAllByText(/تم تحديث حالة/),
      'the screen confirmed a change the server refused',
    ).toHaveLength(0)
  })
})

// ── when the list cannot be loaded ──────────────────────────────────────────

describe('when the list cannot be loaded', () => {
  it('says the request failed instead of claiming there are no packages', async () => {
    serveSeededState()
    // A bodyless 500 — a proxy, a crashed handler, a scope-context bug. The client
    // turns it into `ApiError` with an empty Arabic message (`api/../client.ts`), so
    // there is nothing to echo and the screen has to say something of its own. That is
    // the harder case and the honest one to specify.
    serve('GET', /^\/api\/work-packages(\?|$)/, { status: 500, body: null })

    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/work-packages(\?|$)/).length,
        'A-3 never asked for the packages at all, so there was no failure to report — ' +
          'it is still reading src/data',
      ).toBeGreaterThan(0),
    )

    // «لا توجد حزم مطابقة» is a factual claim about the client's packages, and after a
    // failed request the screen is not in a position to make it. An error dressed as
    // emptiness is how a clerk concludes a client has no open packages and stops
    // invoicing them — the failure mode this whole screen exists to prevent, arriving
    // through the loading state instead of through the data.
    await waitFor(() =>
      expect(
        pageText(),
        'the list failed and the screen says nothing about it',
      ).toMatch(/تعذّر|فشل|خطأ|إعادة المحاولة/),
    )
    expect(
      screen.queryAllByText(/لا توجد حزم/),
      'a failed request is being rendered as "no packages match"',
    ).toHaveLength(0)
  })
})
