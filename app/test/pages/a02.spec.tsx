import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDepartmentSchema, createDepartmentSchema, createSiteSchema, updateDepartmentSchema } from '@tajwal/contracts'
import A02Sites from '../../src/pages/admin/A02Sites'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * A-2 «المواقع والأقسام» against the real API (spec §5, `useSites()` /
 * `useDepartments(siteId, asOf)`).
 *
 * Automates gate.md §3 check 8's first half in full — *"close a Cementra
 * department with a reason → «مغلق» badge, row retained"* — and the clauses of
 * §4 and §5 that hang off it: the close is SENSITIVE (§5.8) so the reason prompt
 * and the refusal without one are assertions, not manners; the department list is
 * a `{rows, total_row_count, totals}` envelope whose footer must state the
 * server's count (INV-9); and `headcount` is the server's count of live contracts,
 * computed in `department.service.ts` and never re-derived on screen.
 *
 * The whole screen turns on one fact: **a department is a DATED entity.** It is
 * never deleted (INV-10) — closing sets `closed_on` and KEEPS the row — and a
 * department that closes and comes back is a NEW row in the same explicit series. So the
 * as-of view must show one of that pair or the other and never both, and the two
 * rows must be told apart by their windows. Half the cases below are about that one sentence.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today
 * it reads `SITES` from `src/data` and the module-level `DEPARTMENTS` constant it
 * derives from it, so every assertion about API data below fails — that is the
 * point of writing it first.
 *
 * Written red for P1-T12's test half; made green by P1-T12 (`app/src/api/org.ts`
 * + `A02Sites.tsx`).
 *
 * Two deliberate choices, stated once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md's row for T12 says
 *   msw; msw is not installed, and `app/test/api-client.spec.ts`,
 *   `auth-boundary.spec.tsx` and the five p0 page specs already share a working
 *   fetch-stub pattern. One convention beats two.
 *
 *   Every mocked payload is the shape the server really sends, copied from the
 *   landed code rather than invented: `SiteRow` and `DepartmentRow` verbatim from
 *   `packages/contracts/src/org.ts`, the `{rows, total_row_count, totals}`
 *   envelope from `SiteController.list` / `SiteController.departments`, and the
 *   two 409/422 envelopes verbatim from `department.service.ts` and
 *   `org/support.ts`. Outgoing bodies are validated against the SAME Zod schemas
 *   the API validates with (`createDepartmentSchema`, `updateDepartmentSchema`,
 *   `closeDepartmentSchema`) rather than against a field list retyped here — a
 *   spec that invents a payload sends the wiring lane to write a client for an
 *   API that does not exist.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A2 = screenDef('A-2')

// ── the fixture: three sites, and Cementra's dated departments ───────────────
//
// spec §6 seeds `SITES` → `site` and each site's departments → `department`,
// with **two Cementra departments seeded closed to exercise the dated entity**.
// This file's Cementra is that site: four live departments and one closed
// predecessor sharing a code with a live successor.

const CEM = '01SITE00000000000000CEM1'
const JPMC = '01SITE0000000000000JPMC1'
const RSH = '01SITE00000000000000RSH1'

const PROD = '01DEPT0000000000000PROD1'
const MECH_OLD = '01DEPT0000000000000MECH1'
const MECH_NEW = '01DEPT0000000000000MECH2'
const WASH = '01DEPT0000000000000WASH1'
const LAB = '01DEPT00000000000000LAB1'

const WASH_PRICE_LIST = '01PRICELIST00000000WASH1'
const CEM_CONTRACT = '01CONTRACT000000000CEM01'
const CEM_PRICE_LIST = '01PRICELIST000000000CEM1'
const CEM_DRAFT_LIST = '01PRICELIST00000000DRAFT'
const CEM_OLD_LIST = '01PRICELIST0000000000OLD'

/**
 * The drawer's pricing toggle, in the words the screen wears: the department is outside
 * the client's base contract and bills against a list of the client's own (FR-BIL-9).
 * The old «يُسعّر بتجاوز سعر مستقل» read as a typed rate — there is no such column.
 */
const OUTSIDE_TOGGLE_LABEL = 'يُفوتر بقائمة أسعار خاصة بدلاً من قائمة العقد'

/**
 * `GET /api/clients/CL-01/commercial-contracts` and `GET /api/price-lists?contract=`:
 * the lists the override picker may offer are the ones under a version of the site's
 * client's chain (`price_list.commercial_contract_id`, 0102) — the same source A-1's
 * picker reads. Four lists: the one WASH already points at, one it could move to, and a
 * draft and a superseded one it must NOT be offered — neither can price work today.
 */
const CEM_CONTRACTS_ON_FILE = [{ id: CEM_CONTRACT, client_id: 'CL-01', series_id: 'SERIES-CEM', contract_number: 'CNT-CEM-01', valid_from: '2021-01-01', valid_to: null }]
const CEM_PRICE_LISTS_ON_FILE = [
  {
    id: WASH_PRICE_LIST, legal_entity_id: 'TAJWAL', commercial_contract_id: CEM_CONTRACT, series_id: 'SERIES-CEM-WASH', name_ar: 'أسعار قسم الغسيل',
    valid_from: '2023-09-01', valid_to: null, status: 'active', cloned_from_id: null, created_by: 'seed', created_at: '2023-09-01T00:00:00.000Z',
  },
  {
    id: CEM_PRICE_LIST, legal_entity_id: 'TAJWAL', commercial_contract_id: CEM_CONTRACT, series_id: 'SERIES-CEM-26', name_ar: 'أسعار سمنترا',
    valid_from: '2026-01-01', valid_to: null, status: 'active', cloned_from_id: null, created_by: 'seed', created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: CEM_DRAFT_LIST, legal_entity_id: 'TAJWAL', commercial_contract_id: CEM_CONTRACT, series_id: 'SERIES-CEM-27', name_ar: 'أسعار سمنترا الجديدة',
    valid_from: '2027-01-01', valid_to: null, status: 'draft', cloned_from_id: null, created_by: 'seed', created_at: '2026-09-01T00:00:00.000Z',
  },
  {
    id: CEM_OLD_LIST, legal_entity_id: 'TAJWAL', commercial_contract_id: CEM_CONTRACT, series_id: 'SERIES-CEM-25', name_ar: 'أسعار سمنترا القديمة',
    valid_from: '2025-01-01', valid_to: '2026-01-01', status: 'superseded', cloned_from_id: null, created_by: 'seed', created_at: '2025-01-01T00:00:00.000Z',
  },
]

/**
 * `GET /api/sites` rows, exactly as `SiteController.list` returns them — snake_case
 * straight off `SiteService.list`'s SELECT, which is `COLUMNS` in `site.service.ts`.
 *
 * `geo_lat` / `geo_lng` are decimal STRINGS and not JS numbers. `NUMERIC(9,6)` does
 * not survive a round trip through a float, and `org.ts` says why in as many words:
 * the coordinates are informational in this phase, but a coordinate that has already
 * lost a digit cannot be validated back into shape afterwards (INV-5). There is no
 * `headcount` and no department count on this row — see the note on case 2.
 */
type ApiSiteRow = {
  id: string
  legal_entity_id: string
  client_id: string
  code: string
  name_ar: string
  name_en: string | null
  geo_label: string | null
  geo_lat: string | null
  geo_lng: string | null
  timezone: string
  profile_id: string | null
  tone: string | null
  archived_at: string | null
  created_by: string | null
  created_at: string
}

const cementra: ApiSiteRow = {
  id: CEM,
  legal_entity_id: 'TAJWAL',
  client_id: 'CL-01',
  code: 'CEM',
  name_ar: 'سمنترا',
  name_en: 'Cementra',
  // Deliberately NOT the prototype's «الرشادية — الطفيلة». Two rows in `SITES`
  // carry that string; if it is still on screen after wiring, the page is still
  // reading the seed.
  geo_label: 'الرشادية — لواء بصيرا',
  geo_lat: '30.762000',
  geo_lng: '35.605000',
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: 'blue',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-01T00:00:00.000Z',
}

const phosphate: ApiSiteRow = {
  ...cementra,
  id: JPMC,
  client_id: 'CL-02',
  code: 'JPMC',
  name_ar: 'الفوسفات — الشيدية',
  name_en: 'JPMC Shadeeh',
  geo_label: 'الشيدية — معان',
  geo_lat: '30.199000',
  geo_lng: '35.929000',
  tone: 'emerald',
}

/**
 * A site the prototype has never heard of. `SITES` is a fixed list of eight; the
 * server's list is whatever `site` holds on the day, and a site opened last week
 * has to appear without an app deploy.
 */
const rashadiya: ApiSiteRow = {
  ...cementra,
  id: RSH,
  client_id: 'CL-01',
  code: 'RSH',
  name_ar: 'مصنع الرشادية — التوسعة',
  name_en: 'Rashadiya Expansion',
  geo_label: 'الرشادية — الطفيلة الشمالية',
  geo_lat: null,
  geo_lng: null,
  tone: 'cyan',
}

const SITES_ON_FILE = [cementra, phosphate, rashadiya]

// ── the session, the client picker and the profile picker (P1-T?, «موقع جديد») ────
//
// `A02Sites` now calls `useMe()`, `useClients()` and `useSiteProfiles()` too — the
// permission gate on «موقع جديد», the client picker and the (optional) profile
// picker on the new-site form. `serveSeededState()` answers all three so every
// existing test in this file keeps mounting the screen exactly as it did before,
// and the describe block below overrides `GET /api/auth/me` where a case needs a
// session without `org.site.create`.

/** Mirrors `MeResponse` (`app/src/api/auth.ts`) — a project_manager holds both
 *  `org.site.create` and everything the department flows already needed. */
const ME_PROJECT_MANAGER = {
  user: { id: '01USER0000000000000PM01', login: 'pm@tajwal.jo', display_name: 'مدير المشروع' },
  realm: 'staff',
  roles: ['project_manager'],
  permissions: [
    'org.site.create', 'org.site.read',
    'org.department.read', 'org.department.create', 'org.department.update',
  ],
  scopes: [],
  field_visibility: {},
}

/** `matrix.ts`: site_manager holds `org.site.read` (the route) but NOT
 *  `org.site.create` — the exact gap «موقع جديد» must not paper over. */
const ME_SITE_MANAGER = {
  ...ME_PROJECT_MANAGER,
  user: { id: '01USER0000000000000SM01', login: 'sm@tajwal.jo', display_name: 'مدير موقع' },
  roles: ['site_manager'],
  permissions: [
    'org.site.read',
    'org.department.read', 'org.department.create', 'org.department.update',
  ],
}

/** `matrix.ts`: payroll_accountant holds `rules.site_profile.apply` (and `.read`) — the
 *  role that may assign a profile to an existing site (E2E-R02-001). It does NOT hold
 *  `org.site.create`, which is exactly why the profile control is gated on the apply
 *  code rather than borrowed from the site-write code. */
const ME_PAYROLL_ACCOUNTANT = {
  ...ME_PROJECT_MANAGER,
  user: { id: '01USER0000000000000PA01', login: 'pa@tajwal.jo', display_name: 'محاسب الرواتب' },
  roles: ['payroll_accountant'],
  permissions: ['org.site.read', 'rules.site_profile.read', 'rules.site_profile.apply'],
}

/** `GET /api/clients` rows — `ClientController.list`'s envelope, `ClientRow` shape. */
type ApiClientRow = {
  id: string
  legal_entity_id: string
  code: string
  name_ar: string
  name_en: string | null
  tags: string[]
  status: string
  archived_at: string | null
  created_by: string | null
  created_at: string
}

/** `id` here matches `site.client_id` on the fixtures above (`cementra`/`phosphate`
 *  both point at `CL-01`/`CL-02`) — the picker's `value` is the id the sites already
 *  carry, not a second identifier this file would have to keep in sync by hand. */
const clientCementra: ApiClientRow = {
  id: 'CL-01',
  legal_entity_id: 'TAJWAL',
  code: 'CL-01',
  name_ar: 'شركة مصانع الإسمنت — سمنترا',
  name_en: 'Cementra Cement',
  tags: [],
  status: 'active',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-01T00:00:00.000Z',
}

const clientPhosphate: ApiClientRow = {
  ...clientCementra,
  id: 'CL-02',
  code: 'CL-02',
  name_ar: 'شركة مناجم الفوسفات الأردنية',
  name_en: 'JPMC',
}

const CLIENTS_ON_FILE = [clientCementra, clientPhosphate]

/** `GET /api/site-profiles` rows — `SiteProfileRow` shape (`app/src/api/site-profiles.ts`). */
type ApiSiteProfileRow = {
  id: string
  code: string
  name_ar: string
  description: string | null
  rule_set_id: string
  cloned_from_id: string | null
  created_at: string
}

const goldProfile: ApiSiteProfileRow = {
  id: 'SP-GOLD',
  code: 'GOLD',
  name_ar: 'المثلث الذهبي',
  description: null,
  rule_set_id: '01RULESET00000000GOLD1',
  cloned_from_id: null,
  created_at: '2026-01-01T00:00:00.000Z',
}

const SITE_PROFILES_ON_FILE = [goldProfile]

/**
 * `GET /api/sites/{id}/departments?as_of=` rows — `DepartmentRow` verbatim.
 *
 * `headcount` is the one field on this row that is not a column: it is
 * `count(*)` over `employment_contract` live as of the list's own `as_of`,
 * computed in `HEADCOUNT_SUBQUERY` and, per `kernel/org/index.ts`, never stored.
 * `price_list_override_id` is a REFERENCE to a price list, not a rate — there is
 * no JOD-per-hour column anywhere on `department`.
 */
type ApiDepartmentRow = {
  id: string
  legal_entity_id: string
  site_id: string
  series_id: string
  name_ar: string
  name_en: string | null
  opened_on: string
  closed_on: string | null
  outside_base_contract: boolean
  price_list_override_id: string | null
  cost_centre: string | null
  headcount: number
  created_by: string | null
  created_at: string
}

const dept = (over: Partial<ApiDepartmentRow> & { id: string; series_id: string; name_ar: string; opened_on: string }): ApiDepartmentRow => ({
  legal_entity_id: 'TAJWAL',
  site_id: CEM,
  name_en: null,
  closed_on: null,
  outside_base_contract: false,
  price_list_override_id: null,
  cost_centre: null,
  headcount: 0,
  created_by: 'seed',
  created_at: '2026-01-01T00:00:00.000Z',
  ...over,
})

const production = dept({
  id: PROD,
  series_id: 'SERIES-PROD',
  name_ar: 'الإنتاج',
  opened_on: '2021-03-01',
  cost_centre: 'CC-CEM-PROD',
  headcount: 62,
})

/**
 * The reopen pair, and the reason this screen exists. This department ran from
 * 2021 until June 2024, then returned in March 2025 in the same series.
 */
const mechanicalClosed = dept({
  id: MECH_OLD,
  series_id: 'SERIES-MECH',
  name_ar: 'الصيانة الميكانيكية',
  opened_on: '2021-03-01',
  closed_on: '2024-06-30',
  cost_centre: 'CC-CEM-MECH-A',
  headcount: 0,
})

const mechanicalLive = dept({
  id: MECH_NEW,
  series_id: 'SERIES-MECH',
  name_ar: 'الصيانة الميكانيكية',
  opened_on: '2025-03-01',
  cost_centre: 'CC-CEM-MECH-B',
  headcount: 24,
})

const washing = dept({
  id: WASH,
  series_id: 'SERIES-WASH',
  name_ar: 'الغسيل',
  opened_on: '2023-09-01',
  outside_base_contract: true,
  price_list_override_id: WASH_PRICE_LIST,
  // No cost centre on file. The column is nullable, and «CC-CEM-03» is a string
  // the prototype makes up from the row index.
  cost_centre: null,
  headcount: 9,
})

/** Open, staffed by nobody today. Zero and "not computed" are different answers. */
const laboratory = dept({
  id: LAB,
  series_id: 'SERIES-LAB',
  name_ar: 'المختبر',
  opened_on: '2022-01-01',
  cost_centre: 'CC-CEM-LAB',
  headcount: 0,
})

const LIVE_TODAY = [production, laboratory, mechanicalLive, washing]
const EVERY_ROW = [production, laboratory, mechanicalClosed, mechanicalLive, washing]

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: T[], totalRowCount = rows.length) => ({
  rows,
  total_row_count: totalRowCount,
  totals: {},
})

/**
 * `department.service.ts` guardrail: the close payload's reason is mandatory and
 * `reasonText` is `min(3)`, because — `common.ts`'s own words — "mandatory" has to
 * mean something more than a non-empty string or it becomes «تعديل». Envelope and
 * Arabic message verbatim.
 */
const REASON_REQUIRED = {
  code: 'ReasonRequired',
  message_ar: 'سبب إغلاق القسم إلزامي (§5.8)',
  message_en: `closing department ${PROD} is sensitive (§5.8) and requires a reason`,
  details: { department_id: PROD },
  trace_id: '01TRACE0000000000000000A02',
}

/** `department.service.ts`: closing a department that is already closed. 409. */
const ALREADY_CLOSED = {
  code: 'DatedRowStarted',
  message_ar: `القسم ${PROD} مغلق بالفعل منذ 2026-05-31`,
  message_en: `department ${PROD} is already closed (closed_on 2026-05-31)`,
  details: { department_id: PROD, closed_on: '2026-05-31' },
  trace_id: '01TRACE0000000000000000A03',
}

/** `org/support.ts` `withOverlapMapped`, the EXCLUDE violation the reopen hits. 409. */
const PERIOD_OVERLAPS = {
  code: 'DatedRowStarted',
  message_ar: 'الفترة الزمنية المطلوبة لـ department تتعارض مع سجل موجود',
  message_en: 'the requested period for department overlaps a row already on file',
  details: { overlapping_id: MECH_NEW },
  trace_id: '01TRACE0000000000000000A04',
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
      // (`app/test/api-client.spec.ts`). Two components reading the same query
      // must not make the second one look broken.
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }

    // Nothing in this file answers that request. Returned as an envelope rather
    // than thrown, so the failure shows up as an unhandled route in the message
    // instead of being flattened into the client's generic NetworkError.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `a02.spec.tsx has no route for ${method} ${url}`,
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
 * `SiteController.departments` passes `include_closed` through `boolParam`, which
 * accepts `true` and `1` and nothing else. A list asked WITHOUT it is the as-of
 * list: `opened_on <= as_of AND (closed_on IS NULL OR as_of < closed_on)`, so the
 * closed half of the `MECH` pair simply is not in it.
 */
const wantsClosed = (url: string) => /[?&]include_closed=(true|1)(&|$)/.test(url)

/**
 * The seeded starting state: three sites, Cementra selected, its departments on
 * file — plus the session, client and site-profile answers «موقع جديد» needs
 * (default: a project_manager, who holds `org.site.create`).
 */
function serveSeededState() {
  serve('GET', /^\/api\/sites(\?|$)/, { body: listOf(SITES_ON_FILE) })
  serve('GET', new RegExp(`^/api/sites/${CEM}/departments`), (match) => ({
    body: listOf(wantsClosed(match.input) ? EVERY_ROW : LIVE_TODAY),
  }))
  serve('GET', new RegExp(`^/api/sites/${JPMC}/departments`), { body: listOf([]) })
  serve('GET', new RegExp(`^/api/sites/${RSH}/departments`), { body: listOf([]) })
  serve('GET', /^\/api\/auth\/me$/, { body: ME_PROJECT_MANAGER })
  serve('GET', /^\/api\/clients(\?|$)/, { body: listOf(CLIENTS_ON_FILE) })
  serve('GET', /^\/api\/site-profiles(\?|$)/, { body: listOf(SITE_PROFILES_ON_FILE) })
  // Later registrations win: the generic empty answers go first, Cementra's own after.
  serve('GET', /^\/api\/clients\/[^/]+\/commercial-contracts(\?|$)/, { body: listOf([]) })
  serve('GET', /^\/api\/price-lists(\?|$)/, { body: listOf([]) })
  serve('GET', /^\/api\/clients\/CL-01\/commercial-contracts(\?|$)/, { body: listOf(CEM_CONTRACTS_ON_FILE) })
  serve('GET', new RegExp(`^/api/price-lists\\?contract=${CEM_CONTRACT}(&|$)`), { body: listOf(CEM_PRICE_LISTS_ON_FILE) })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A2.path]}>
        <A02Sites screen={A2} />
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

function bodyOf(init: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
}

/**
 * Let the page stop moving before asserting that NOTHING was sent.
 *
 * `await waitFor(() => expect(callsTo(…)).toHaveLength(0))` reads like it waits and
 * does not: `waitFor` resolves on its FIRST successful poll, and an empty request log
 * is successful immediately — including in the instant before the mutation it was
 * meant to catch has run. Every negative assertion in this file is made after this,
 * and a deliberately-broken harness was used to confirm each one still fails when the
 * refusal is removed.
 */
async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

/** The whole page as one normalised string, for the count phrasings that span elements. */
function pageText(): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ')
}

/** A row of either table, located by a string it must contain. */
function rowWith(needle: string): HTMLElement {
  const found = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(needle))
  if (!found) throw new Error(`no row on A-2 contains «${needle}» — the table is not reading the API`)
  return found
}

function rowsWith(needle: string): HTMLElement[] {
  return screen.getAllByRole('row').filter((row) => (row.textContent ?? '').includes(needle))
}

/**
 * Select a site and wait for its departments to be asked for. Clicking a site row
 * is how the approved layout switches the right-hand pane; the helper keeps that
 * mechanic out of the tests so they read as statements about behaviour.
 */
async function selectSite(name: string, id: string) {
  fireEvent.click(rowWith(name))
  await waitFor(() =>
    expect(
      callsTo('GET', new RegExp(`^/api/sites/${id}/departments`)).length,
      `selecting «${name}» sent no GET /api/sites/${id}/departments — the department ` +
        'pane is still slicing the module-level DEPARTMENTS constant by site id',
    ).toBeGreaterThan(0),
  )
}

/** The «الكل | مفتوحة | مغلقة» segment. The badges «مفتوح»/«مغلق» are spans, not buttons. */
function chooseDeptFilter(label: 'الكل' | 'مفتوحة' | 'مغلقة') {
  fireEvent.click(screen.getByRole('button', { name: label }))
}

/** Open a department's inspector. */
function openDept(code: string) {
  fireEvent.click(rowWith(code))
}

/**
 * The toolbar search box is a plain `<input>` and therefore also `role=textbox`.
 * Everything else with that role belongs to whatever dialogue is open, which is
 * what the reason prompt and the new-department form are made of.
 */
const SEARCH_PLACEHOLDER = 'اسم الموقع، الموقع الجغرافي…'
function dialogueTextboxes(): HTMLElement[] {
  const search = screen.queryByPlaceholderText(SEARCH_PLACEHOLDER)
  return screen.queryAllByRole('textbox').filter((el) => el !== search)
}

function dateInputs(): HTMLInputElement[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>('input[type="date"]'))
}

/**
 * The open Modal/Drawer surface. Neither primitive sets `role="dialog"`
 * (`src/ui/Modal.tsx`), so the overlay is what identifies it; scoping the new-site
 * form's field lookups to it matters because the page's own «العميل» `Stat` label
 * sits right outside it, under the same word.
 */
function openDialog(): HTMLElement {
  const dialog = document.querySelector<HTMLElement>('.fixed.inset-0.z-50')
  if (!dialog) throw new Error('no form is open — the action did not open one')
  return dialog
}

/** The input/select of the `<Field>` whose label matches, scoped to `root`. */
function fieldControl(label: RegExp, root: HTMLElement = document.body): HTMLElement {
  const found = Array.from(root.querySelectorAll('label')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (!found) throw new Error(`no field labelled ${label} in this form`)
  const inner = found.querySelector<HTMLElement>('input, select, textarea')
  if (inner) return inner
  const control = found.parentElement?.querySelector<HTMLElement>('input, select, textarea')
  if (!control) throw new Error(`the field labelled ${label} has no control in it`)
  return control
}

/**
 * The red per-field line `<Field error>` renders beneath a control (DS-33), or
 * `null` if none is showing. Targeted by class rather than by text, because the
 * client picker's placeholder option («اختر العميل») and its own required-field
 * error carry the identical Arabic sentence — a plain `getByText` cannot tell them
 * apart, and this does not need to.
 */
function fieldErrorText(control: HTMLElement): string | null {
  let node: HTMLElement | null = control.parentElement
  while (node && !node.querySelector('label')) node = node.parentElement
  const span = node?.querySelector<HTMLElement>('.text-red-600')
  return span ? span.textContent : null
}

/** The control that starts a close. gate.md §3.8 needs one; the prototype has none. */
function closeControl(): HTMLElement {
  const [control] = screen.queryAllByRole('button', { name: /إغلاق/ })
  if (!control) {
    throw new Error(
      'A-2 offers no way to close a department — gate.md §3 check 8 asks a human to ' +
        'close a Cementra department with a reason, and there is nothing to click',
    )
  }
  return control
}

/**
 * Walk the approved confirmation step of a sensitive action (§5.8, PD-44): fill
 * whatever reason field is offered, set whatever closing date is offered, confirm.
 * The tests below assert what reaches the server rather than the shape of the
 * dialogue — but «confirm» has to be findable, so it is a button whose label says
 * «تأكيد».
 */
function confirmClose(args: { reason?: string; closedOn?: string } = {}) {
  for (const field of dialogueTextboxes()) {
    fireEvent.change(field, { target: { value: args.reason ?? '' } })
  }
  if (args.closedOn) {
    for (const field of dateInputs()) fireEvent.change(field, { target: { value: args.closedOn } })
  }
  const [confirm] = screen.queryAllByRole('button', { name: /تأكيد/ })
  if (confirm) fireEvent.click(confirm)
}

// ── the site list (spec §5, `useSites()`) ───────────────────────────────────

describe('the site list comes from GET /api/sites', () => {
  it('renders the sites on file with the code and place name the server sent', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/sites(\?|$)/).length,
        'A-2 never asked for GET /api/sites — it is still reading SITES from src/data',
      ).toBeGreaterThan(0),
    )

    const row = await waitFor(() => rowWith('سمنترا'))
    // `code` and `geo_label` are separate columns on `site`; the prototype packs the
    // English name and the id into one sub-label and reads `geo` from the seed.
    expect(within(row).getByText('CEM')).toBeTruthy()
    expect(
      row.textContent,
      'the place name is the prototype\'s, not the `geo_label` the server sent',
    ).toContain('الرشادية — لواء بصيرا')

    // A site the prototype's fixed list of eight has never heard of. If it is not
    // on screen, the page is still rendering `SITES` however many rows arrive.
    expect(screen.getByText('مصنع الرشادية — التوسعة')).toBeTruthy()

    // `geo_lat`/`geo_lng` are `NUMERIC(9,6)` and cross the wire as strings for the
    // same reason money does (INV-5, `org.ts`'s own note): `Number("30.199000")`
    // renders "30.199", which looks right, and is a coordinate that has quietly
    // lost the precision the column was declared with. A-2's row in screens.md asks
    // for «geo» and the human-readable `geo_label` above is what satisfies it, so
    // this rides along as a guard rather than as a second demand: if a coordinate
    // IS shown it may not be shown as a float.
    for (const mangled of ['30.199', '35.929', '30.762', '35.605']) {
      expect(
        screen.queryAllByText(mangled),
        `a coordinate was reformatted as a float (${mangled}) — it must render as the string the API sent`,
      ).toHaveLength(0)
    }
  })

  it('has no trace of the eight prototype sites left in it', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))

    // CONVENTIONS §6 is explicit that a wired screen DELETES its fake-data fallback
    // rather than commenting it out, and this is why: five of `SITES`' eight rows
    // do not exist in the database this page is now talking to. A screen that falls
    // back on the seed shows a client «التضامن» that nobody has a contract with,
    // next to one that is real, with nothing to tell them apart.
    for (const ghost of [
      'التضامن',
      'الشت داون (حشد موسمي)',
      'المثلث الذهبي',
      'مشروع الغاز',
      'العطارات',
      'AMCO — الخدمات الفندقية',
    ]) {
      expect(
        screen.queryAllByText(ghost),
        `«${ghost}» is still on screen — the site list is reading SITES from src/data`,
      ).toHaveLength(0)
    }

    // `SiteRow` carries no headcount and no department count: 148, 212 and 456 are
    // numbers the seed file made up. A workforce figure on a site row has to come
    // from live contracts or not be shown at all — see the note in the report.
    for (const invented of ['148', '212', '456']) {
      expect(
        screen.queryAllByText(invented),
        `the site rows still show the seed's headcount ${invented}; the API sends none`,
      ).toHaveLength(0)
    }
  })
})

// ── the departments of the selected site (spec §5, `useDepartments(siteId, asOf)`) ──

describe('the department pane follows the selected site', () => {
  it('asks the server for the site the user picked, not for a hard-coded first one', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))

    // The prototype opens on `SITES[0]` and re-slices a module constant when the
    // selection changes. Each site's departments are a separate request, because
    // `department` is listed under its site — «a department has no meaning outside
    // the site it belongs to» (`department.controller.ts`).
    await selectSite('الفوسفات — الشيدية', JPMC)

    // JPMC has no departments on file. The empty state is the server's answer, not
    // a filter that matched nothing in a local array.
    await waitFor(() =>
      expect(
        screen.queryAllByText('الإنتاج'),
        'Cementra\'s departments are still on screen after switching to الشيدية',
      ).toHaveLength(0),
    )
  })

  it('renders department names and periods on the rows the server sent', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)

    const row = await waitFor(() => rowWith('الغسيل'))
    expect(row.textContent).not.toContain('WASH')
    // `fmtDate` — dd/MM/yyyy, the footer and report convention.
    expect(row.textContent, 'the opening date is not the server\'s `opened_on`').toContain('01/09/2023')

    // `cost_centre` is nullable and this row has none. «CC-CEM-03» is a string the
    // prototype builds out of the site id and the row's index — a cost centre a
    // billing accountant could search their ledger for and never find.
    expect(row.textContent).not.toContain('CC-CEM-')
    expect(row.textContent, 'a null cost centre is being printed as the word null').not.toContain('null')

    // And the prototype's own department list for Cementra is gone: «الصيانة
    // الكهربائية» and «الخدمات المساندة» exist only in `SITES`.
    expect(screen.queryAllByText('الصيانة الكهربائية')).toHaveLength(0)
    expect(screen.queryAllByText('الخدمات المساندة')).toHaveLength(0)
  })

  it('states the row count the server computed, not the number of rows it drew', async () => {
    // INV-9. The endpoint does not paginate today — `SiteController` returns
    // `rows.length` for both lists — so in production the two numbers agree and a
    // footer that counts what it drew looks correct. The assertion is here because
    // INV-9 is about WHICH number is on screen: `pageOf` already lives in
    // `platform/http/pagination.ts` and `SiteProfileController` already uses it,
    // and the day it reaches this route a re-counting footer starts under-reporting
    // without changing. That is how a `SUBTOTAL` over a filtered range hid 42,368
    // JOD (case L2).
    serve('GET', /^\/api\/sites(\?|$)/, { body: listOf(SITES_ON_FILE, 12) })
    serve('GET', new RegExp(`^/api/sites/${CEM}/departments`), (match) => ({
      body: listOf(wantsClosed(match.input) ? EVERY_ROW : LIVE_TODAY, 11),
    }))
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    await waitFor(() => rowWith('الإنتاج'))

    // Both count phrasings in the design system — `RowCount`'s «محسوب عن N …» and
    // `DataTable`'s footer «الإجمالي عن N …» — are primitives this task may not
    // edit, so one of them must be fed the server's number.
    const text = pageText()
    expect(text, 'the site list states a count that is not the server\'s total_row_count').toMatch(
      /(محسوب عن|الإجمالي عن) 12 موقع/,
    )
    expect(text, 'the department list states a count that is not the server\'s total_row_count').toMatch(
      /(محسوب عن|الإجمالي عن) 11 قسم/,
    )
  })

  it('shows the headcount the server counted, never one the page worked out', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)

    // spec §5: «headcount = live contracts». It is `count(*)` over
    // `employment_contract` as of the list's own date, computed in
    // `HEADCOUNT_SUBQUERY` and never stored — so it is also never derivable in the
    // browser, which has no contracts. The prototype divides the site's seed
    // headcount by the number of departments and jitters it by the row index; the
    // number that produces is plausible, stable, and about nobody.
    const row = await waitFor(() => rowWith('الإنتاج'))
    const count = within(row).getByText('62')
    // DS-11 / DS-51: numbers stay monospace and LTR-isolated inside the Arabic
    // page. `.num` is what carries that, whether it lands on the span or on the
    // numeric cell around it.
    expect(count.closest('.num'), 'the headcount is not rendering through .num').toBeTruthy()

    expect(within(rowWith('الغسيل')).getByText('9')).toBeTruthy()
    // By cost centre, not by code: `MECH` names two dated rows and the headcount
    // that belongs to the live one is not the headcount of its closed predecessor.
    // On this screen a code is not an identity — that is the whole point of it.
    expect(within(rowWith('CC-CEM-MECH-B')).getByText('24')).toBeTruthy()
  })

  it('shows a department with no live contracts as zero, not as a dash', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)

    // «المختبر» is open and staffed by nobody today. Zero is an answer the server
    // computed; «—» is what this page prints when it has nothing, and the two are
    // read differently by whoever is deciding whether to roster it. The same
    // distinction `A-9` draws between a skipped rule kind and a zero delta.
    const row = await waitFor(() => rowWith('المختبر'))
    expect(
      within(row).getByText('0'),
      'a department with no live contracts is not showing a headcount of zero',
    ).toBeTruthy()
  })
})

// ── a department is a dated entity (spec §1, `org.ts`, `department.service.ts`) ──

describe('a department that closed and came back', () => {
  it('is one row or the other in the as-of view, never both', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    chooseDeptFilter('مفتوحة')

    // `MECH` ran 2021-03-01 → 2024-06-30 and reopened 2025-03-01 under the same
    // code. Two rows, one code. The as-of list — `opened_on <= as_of AND (closed_on
    // IS NULL OR as_of < closed_on)` — returns exactly one of them, and a screen
    // that keeps the other one from a previous fetch, or matches rows by code and
    // merges them, tells a roster clerk that the same department is both open and
    // closed on the same day.
    await waitFor(() => {
      const mech = rowsWith('الصيانة الميكانيكية')
      expect(
        mech.length,
        `the open view shows ${mech.length} rows for code MECH; the server sent one`,
      ).toBe(1)
    })
    expect(rowsWith('الصيانة الميكانيكية')[0]?.textContent).toContain('01/03/2025')
    expect(
      pageText(),
      'the closed predecessor\'s window is on screen in the open view',
    ).not.toContain('30/06/2024')
  })

  it('is two distinguishable rows when the whole history is asked for', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    chooseDeptFilter('الكل')

    // The closed rows are on the SERVER's side of the line: the as-of list never
    // contained them, so a page that filters an already-fetched array locally shows
    // nothing here. And when both arrive they must stay two rows — same code, same
    // Arabic name, different windows and different cost centres. Rows are keyed by
    // `id`, which is the only thing that tells this pair apart.
    await waitFor(() => {
      const mech = rowsWith('الصيانة الميكانيكية')
      expect(
        mech.length,
        'the full history shows one MECH row; the two dated rows have been folded together by their code',
      ).toBe(2)
    })
    const [first, second] = rowsWith('الصيانة الميكانيكية')
    const both = `${first?.textContent ?? ''}|${second?.textContent ?? ''}`
    expect(both).toContain('01/03/2021')
    expect(both).toContain('30/06/2024')
    expect(both).toContain('01/03/2025')
    expect(both, 'the two windows are not distinguishable by cost centre either').toContain('CC-CEM-MECH-A')
    expect(both).toContain('CC-CEM-MECH-B')
  })

  it('wears the «مغلق» badge on the row that is closed, and only on that one', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    chooseDeptFilter('الكل')

    // gate.md §3 check 8, the badge half. The word is the gate's: «مغلق». Note that
    // «مغلقة» — the segment's own label — is a different string, so an exact match
    // here is not the same thing as the filter being on screen.
    const closed = await waitFor(() => {
      const found = rowsWith('الصيانة الميكانيكية').find((row) => (row.textContent ?? '').includes('30/06/2024'))
      if (!found) throw new Error('the closed department row is not on screen')
      return found
    })
    expect(
      within(closed).getByText('مغلق', { exact: true }),
      'the closed department carries no «مغلق» badge',
    ).toBeTruthy()

    const live = rowsWith('الصيانة الميكانيكية').find((row) => (row.textContent ?? '').includes('01/03/2025'))
    expect(
      within(live as HTMLElement).queryAllByText('مغلق', { exact: true }),
      'the live successor is badged closed as well — the badge is keyed on the code, not on `closed_on`',
    ).toHaveLength(0)
  })
})

// ── closing a department (gate.md §3.8 · §5.8 sensitive · PD-44) ─────────────

describe('closing a department', () => {
  /** After the close, the row exists with a `closed_on` — and only in the full list. */
  function serveCloseable() {
    let closedOn: string | null = null
    serve('GET', /^\/api\/sites(\?|$)/, { body: listOf(SITES_ON_FILE) })
    serve('GET', new RegExp(`^/api/sites/${CEM}/departments`), (match) => {
      const closedProduction = { ...production, closed_on: closedOn }
      if (wantsClosed(match.input)) {
        return { body: listOf([closedProduction, laboratory, mechanicalClosed, mechanicalLive, washing]) }
      }
      // The as-of list drops a department closed in the past, exactly as
      // `PgDepartmentService.list` does. Keeping the closed row in front of the
      // user after they close it is therefore something the SCREEN has to do.
      return { body: listOf(closedOn ? LIVE_TODAY.filter((d) => d.id !== PROD) : LIVE_TODAY) }
    })
    serve('POST', new RegExp(`^/api/departments/${PROD}/close$`), (_match, init) => {
      const body = bodyOf(init) as { closed_on?: string }
      closedOn = body.closed_on ?? '2026-05-31'
      return { body: { ...production, closed_on: closedOn } }
    })
  }

  async function openProduction() {
    serveCloseable()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    await waitFor(() => rowWith('الإنتاج'))
    openDept('PROD')
  }

  it('asks for a reason instead of closing on one click', async () => {
    await openProduction()
    fireEvent.click(closeControl())

    // §5.8 and PD-44: closing is sensitive. `department.controller.ts` says the
    // reason «lands in the audit event with the actor», which is the whole point —
    // the answer to "why did Cementra stop having a production department in May?"
    // is written at the moment somebody knows it, or it is never written.
    await waitFor(() =>
      expect(
        dialogueTextboxes().length,
        'the close control fired with no reason prompt at all',
      ).toBeGreaterThan(0),
    )
    await settle()
    expect(
      callsTo('POST', /\/close$/),
      'the close was sent before anybody was asked why',
    ).toHaveLength(0)
  })

  it('sends nothing when the reason is left blank', async () => {
    await openProduction()
    fireEvent.click(closeControl())
    await waitFor(() => expect(dialogueTextboxes().length).toBeGreaterThan(0))

    // The server would refuse this too — `PgDepartmentService.close` throws
    // `ReasonRequired` before it reaches the repository — so the route is wired to
    // answer 422 here. Nothing should reach it.
    serve('POST', new RegExp(`^/api/departments/${PROD}/close$`), { status: 422, body: REASON_REQUIRED })
    confirmClose({ reason: '', closedOn: '2026-05-31' })

    // That guardrail holds regardless. But a form that posts a blank reason and
    // reports the 422 back has walked the user through a decision it could have
    // refused itself, and the audit trail is one round trip away from holding an
    // empty string where the explanation belongs.
    await settle()
    expect(
      callsTo('POST', /\/close$/),
      'a close with no reason at all reached the server',
    ).toHaveLength(0)
  })

  it('refuses a reason too short to be one', async () => {
    await openProduction()
    fireEvent.click(closeControl())
    await waitFor(() => expect(dialogueTextboxes().length).toBeGreaterThan(0))

    confirmClose({ reason: 'x', closedOn: '2026-05-31' })

    // `reasonText` is `min(3)` and `common.ts` says why in as many words:
    // "mandatory" has to mean something more than a non-empty string, or it becomes
    // «تعديل». The form is bound to that same schema (CONVENTIONS §6), so this
    // costs the wiring lane nothing beyond using it.
    await settle()
    expect(
      callsTo('POST', /\/close$/),
      'a one-character reason reached the server',
    ).toHaveLength(0)
  })

  it('posts {closed_on, reason} with an Idempotency-Key when the reason is given', async () => {
    await openProduction()
    fireEvent.click(closeControl())
    await waitFor(() => expect(dialogueTextboxes().length).toBeGreaterThan(0))

    confirmClose({ reason: 'انتهاء عقد التشغيل مع العميل', closedOn: '2026-05-31' })

    const [close] = await waitFor(() => {
      const posts = callsTo('POST', /\/close$/)
      if (posts.length === 0) throw new Error('the confirmed close sent nothing')
      return posts
    })
    expect(close?.url).toBe(`/api/departments/${PROD}/close`)

    // Validated against the schema the API validates with, not against a field list
    // retyped here — `closeDepartmentSchema` is `{closed_on: yyyy-MM-dd, reason:
    // 3…1000}` and nothing else.
    const parsed = closeDepartmentSchema.safeParse(bodyOf(close?.init ?? {}))
    expect(
      parsed.success,
      `the close body does not satisfy closeDepartmentSchema: ${JSON.stringify(
        parsed.success ? [] : parsed.error.issues,
      )}`,
    ).toBe(true)

    // A double-click on a slow connection must not close the department twice —
    // the second one comes back 409 `DatedRowStarted` and shows the user a failure
    // for something that worked (CONVENTIONS §4).
    expect(headerOf(close?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })

  it('shows the 409 DepartmentHasDependents message verbatim (PD-626)', async () => {
    await openProduction()
    const refusal = {
      code: 'DepartmentHasDependents',
      message_ar: 'لا يمكن إغلاق القسم «الإنتاج» بتاريخ 2026-05-31: ما زال مرتبطاً به 3 عقد عمل ساري',
      message_en: `department ${PROD} cannot close on 2026-05-31`,
      details: { department_id: PROD, closed_on: '2026-05-31', contracts: 3, assignments: 0, attendance: 0 },
      trace_id: '01TRACE0000000000000000626',
    }
    serve('POST', new RegExp(`^/api/departments/${PROD}/close$`), { status: 409, body: refusal })
    fireEvent.click(closeControl())
    await waitFor(() => expect(dialogueTextboxes().length).toBeGreaterThan(0))
    confirmClose({ reason: 'انتهاء عقد التشغيل مع العميل', closedOn: '2026-05-31' })

    await waitFor(() =>
      expect(
        screen.getAllByText(refusal.message_ar).length,
        'the server’s dependents refusal was swallowed',
      ).toBeGreaterThan(0),
    )
  })

  it('keeps the row afterwards, badged «مغلق»', async () => {
    await openProduction()
    fireEvent.click(closeControl())
    await waitFor(() => expect(dialogueTextboxes().length).toBeGreaterThan(0))
    confirmClose({ reason: 'انتهاء عقد التشغيل مع العميل', closedOn: '2026-05-31' })
    await waitFor(() => expect(callsTo('POST', /\/close$/).length).toBeGreaterThan(0))

    // gate.md §3 check 8, in full: «close a Cementra department with a reason →
    // «مغلق» badge, row retained». INV-10 — nothing is deleted — is the reason the
    // row is still there, and `department.service.ts` spells out the consequence:
    // «nothing that pointed at the department stops resolving». Rostering needs the
    // department that was live on the day, not the one that is live now.
    //
    // The as-of list this page opened on no longer contains the row (it closed in
    // the past), so retaining it is something the SCREEN does — by asking for the
    // closed rows once the user has closed one, rather than by watching a row they
    // just acted on vanish.
    const row = await waitFor(() => rowWith('الإنتاج'))
    expect(row.textContent, 'the closed department does not show its closing date').toContain('31/05/2026')
    expect(
      within(row).getByText('مغلق', { exact: true }),
      'the row survived the close but is not badged «مغلق»',
    ).toBeTruthy()
  })

  it('shows the API\'s Arabic message when the server refuses, without losing the list', async () => {
    await openProduction()
    serve('POST', new RegExp(`^/api/departments/${PROD}/close$`), { status: 409, body: ALREADY_CLOSED })

    fireEvent.click(closeControl())
    await waitFor(() => expect(dialogueTextboxes().length).toBeGreaterThan(0))
    confirmClose({ reason: 'انتهاء عقد التشغيل مع العميل', closedOn: '2026-05-31' })

    // Somebody else closed it between this page loading and this click. That is the
    // case the UI cannot pre-empt: whatever it knew was true when it fetched.
    await waitFor(() =>
      expect(
        screen.getAllByText(ALREADY_CLOSED.message_ar).length,
        'the 409 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )

    // The refusal replaces nothing. Losing the list to an error page means losing
    // the site the reader had selected and the way back to it.
    expect(rowWith('سمنترا')).toBeTruthy()
    expect(rowWith('الغسيل')).toBeTruthy()
  })
})

// ── DS-59: a closed department is a locked record ───────────────────────────

describe('a closed department', () => {
  it('cannot be closed again or edited from the drawer', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    chooseDeptFilter('الكل')

    const closed = await waitFor(() => {
      const found = rowsWith('الصيانة الميكانيكية').find((row) => (row.textContent ?? '').includes('30/06/2024'))
      if (!found) throw new Error('the closed department row is not on screen')
      return found
    })
    fireEvent.click(closed)

    // The inspector has to say, up front, which record this is: the window that
    // closed in June 2024, not the successor that has been live since March 2025.
    // Two rows, one code — the dates are the only thing that tells the reader which
    // one they opened.
    expect(pageText(), 'the inspector does not state the closed window it belongs to').toContain('30/06/2024')

    // DS-59: a locked record shows disabled fields and a badge, never an error
    // message on an attempted edit. The server would answer 409 `DatedRowStarted`
    // for a second close, and would ACCEPT a `PUT` that rewrote a period people
    // have already been rostered and paid against — so the refusal has to be
    // visible before the click, not discovered after it.
    //
    // Both loops are written as «every control that is offered is dead» rather than
    // «a control exists and is dead»: a screen that offers no close and no save on
    // a closed record satisfies DS-59 just as well as one that greys them out, and
    // the assertion that actually bites either way is the empty request log below.
    for (const control of screen.queryAllByRole('button', { name: /إغلاق/ })) {
      expect(
        (control as HTMLButtonElement).disabled,
        'a department that is already closed can be closed again from the UI',
      ).toBe(true)
    }
    for (const save of screen.queryAllByRole('button', { name: /حفظ/ })) {
      expect(
        (save as HTMLButtonElement).disabled,
        'the closed department\'s inspector still offers a live save',
      ).toBe(true)
    }

    // And the attempt itself changes nothing. The toggle is tried too, because
    // `outside_base_contract` on a closed department is the field somebody reaches
    // for when they are reconciling an old invoice, and rewriting it silently
    // rewrites how a period that is already billed would price.
    const track = screen.queryByText(OUTSIDE_TOGGLE_LABEL)?.closest('label')?.querySelector('span')
    if (track) fireEvent.click(track)
    for (const save of screen.queryAllByRole('button', { name: /حفظ/ })) fireEvent.click(save)

    await settle()
    expect(
      callsTo('PUT', /\/api\/departments\//),
      'the closed department\'s inspector saved an edit',
    ).toHaveLength(0)
    expect(
      callsTo('POST', /\/close$/),
      'a department that is already closed was closed a second time',
    ).toHaveLength(0)
  })
})

// ── opening a department (POST /api/departments) ────────────────────────────

describe('opening a department', () => {
  function serveCreate() {
    serveSeededState()
    serve('POST', /^\/api\/departments$/, (_match, init) => ({
      body: { ...dept({ id: '01DEPT00000000000NEW1', series_id: 'SERIES-NEW1', name_ar: 'قسم جديد', opened_on: '2026-07-01' }), ...bodyOf(init) },
    }))
  }

  /**
   * Fill the new-department form. Every text field gets the same ASCII value,
   * which satisfies `nameAr`'s min(1) and `cost_centre`'s max(60)
   * at once — the point of the exercise is what the request carries, not which box
   * holds which word.
   */
  function fillNewDepartment() {
    fireEvent.click(screen.getByRole('button', { name: /قسم جديد/ }))
    for (const field of dialogueTextboxes()) {
      fireEvent.change(field, { target: { value: 'WASH2' } })
    }
    for (const field of dateInputs()) {
      fireEvent.change(field, { target: { value: '2026-07-01' } })
    }
    fireEvent.click(screen.getByRole('button', { name: /حفظ القسم/ }))
  }

  it('posts the payload the API validates with, for the site on screen', async () => {
    serveCreate()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    await waitFor(() => rowWith('الإنتاج'))
    fillNewDepartment()

    const [create] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/departments$/)
      if (posts.length === 0) throw new Error('«حفظ القسم» sent nothing — the modal is still pushing onto local state')
      return posts
    })
    const body = bodyOf(create?.init ?? {})
    const parsed = createDepartmentSchema.safeParse(body)
    expect(
      parsed.success,
      `the create body does not satisfy createDepartmentSchema: ${JSON.stringify(
        parsed.success ? [] : parsed.error.issues,
      )}`,
    ).toBe(true)

    // `code` is a required column with a `CHECK`-shaped regex and no default; the
    // prototype's form has no field for it at all. A department created without one
    // cannot reopen later, because reopening IS «the same `(site_id, code)` with a
    // later `opened_on`».
    expect(body['site_id'], 'the new department was not attached to the selected site').toBe(CEM)
    expect(headerOf(create?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })

  it('never posts a headcount — that is the server\'s count, not a form field', async () => {
    serveCreate()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    await waitFor(() => rowWith('الإنتاج'))
    fillNewDepartment()

    const [create] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/departments$/)
      if (posts.length === 0) throw new Error('«حفظ القسم» sent nothing')
      return posts
    })

    // CONVENTIONS §4: no write path to a projection. `headcount` is `count(*)` over
    // live contracts and has no column behind it, so the prototype's «القوى العاملة
    // المتوقعة» box writes a number the server has nowhere to put — and every
    // reader of that screen afterwards has two headcounts that disagree, one of
    // which is a guess somebody typed in a modal.
    expect(
      Object.keys(bodyOf(create?.init ?? {})),
      'the create body carries a headcount; it is a projection, not a field',
    ).not.toContain('headcount')
  })

  it('treats the price override as a price-list reference, never as a typed rate', async () => {
    serveCreate()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    await waitFor(() => rowWith('الإنتاج'))
    fillNewDepartment()

    const [create] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/departments$/)
      if (posts.length === 0) throw new Error('«حفظ القسم» sent nothing')
      return posts
    })

    // `department.price_list_override_id` points at a `price_list`. There is no
    // JOD-per-hour column on `department` and there never was: FR-BIL-9 says work
    // outside the base contract bills against a work package at a list the client
    // agreed to, and A-4 owns those lists and locks them once active. The
    // prototype's «سعر التجاوز (د.أ/ساعة)» number box is a rate nobody agreed to,
    // stored nowhere, invisible to billing.
    const override = bodyOf(create?.init ?? {})['price_list_override_id']
    expect(
      override === null || typeof override === 'string',
      `price_list_override_id came out as ${typeof override} — it is a reference to a price list, not a rate`,
    ).toBe(true)

    // And nothing on the page fabricates the money the prototype used to show.
    expect(screen.queryAllByText(/^\d+\.\d{3}$/)).toHaveLength(0)
  })

  it('shows the overlap refusal inline when the code is reopened over a live window', async () => {
    serveSeededState()
    serve('POST', /^\/api\/departments$/, { status: 409, body: PERIOD_OVERLAPS })
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    await waitFor(() => rowWith('الإنتاج'))
    fillNewDepartment()

    // A department that comes back is an explicit create in the previous row's
    // series. The database refuses a window that overlaps one already on file,
    // which stops the same department being live twice on the same day. The refusal is
    // a 409 the user has to be able to act on: it names the row in `details.overlapping_id`, and the form has to
    // stay open with what they typed still in it.
    await waitFor(() =>
      expect(
        screen.getAllByText(PERIOD_OVERLAPS.message_ar).length,
        'the overlap 409 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByRole('button', { name: /حفظ القسم/ }).length,
      'the form closed on the refusal, taking what the user typed with it',
    ).toBeGreaterThan(0)
  })
})

// ── editing a department (PUT /api/departments/{id}) ─────────────────────────

describe('editing a department', () => {
  it('sends the whole department, because a PUT is a replacement and not a patch', async () => {
    serveSeededState()
    serve('PUT', new RegExp(`^/api/departments/${PROD}$`), (_match, init) => ({
      body: { ...production, ...bodyOf(init) },
    }))
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    await waitFor(() => rowWith('الإنتاج'))
    openDept('PROD')

    // The `Toggle` primitive puts its click handler on the track span inside the
    // label; this reaches it. If the wiring lane replaces the control, this is the
    // one line in the file to follow it.
    const toggle = await waitFor(() => {
      const label = screen.getByText(OUTSIDE_TOGGLE_LABEL).closest('label')
      const track = label?.querySelector('span')
      if (!track) throw new Error('the «خارج العقد الأساسي» toggle is not in the drawer')
      return track
    })
    fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('button', { name: /حفظ التغييرات/ }))

    const [update] = await waitFor(() => {
      const puts = callsTo('PUT', new RegExp(`^/api/departments/${PROD}$`))
      if (puts.length === 0) throw new Error('«حفظ التغييرات» sent nothing — the drawer is still writing to local overrides state')
      return puts
    })
    const body = bodyOf(update?.init ?? {})
    const parsed = updateDepartmentSchema.safeParse(body)
    expect(
      parsed.success,
      `the update body does not satisfy updateDepartmentSchema: ${JSON.stringify(
        parsed.success ? [] : parsed.error.issues,
      )}`,
    ).toBe(true)

    // `org.ts`: «A `PUT` is a FULL REPLACEMENT, not a patch», and the reason is
    // spelled out there — a partial body's defaults overwrite what the sender
    // simply did not mention. A drawer that posts `{outside_base_contract: true}`
    // alone hands `opened_on` to a schema default and moves the day a department
    // opened, which is the one date every roster and every invoice line before it
    // is anchored to.
    expect(body).not.toHaveProperty('code')
    expect(body['name_ar'], 'the PUT dropped the name').toBe('الإنتاج')
    expect(body['opened_on'], 'the PUT dropped the opening date — a default would move it').toBe('2021-03-01')
    expect(body['cost_centre']).toBe('CC-CEM-PROD')
    expect(body['outside_base_contract'], 'the edit the user actually made did not reach the server').toBe(true)

    // No `closed_on` in `createDepartmentSchema` on purpose: a department is opened
    // by this payload and CLOSED by `closeDepartmentSchema`, which is sensitive and
    // carries a reason. An edit form that can set a closing date is a way to close
    // a department with no reason attached and no audit event that says who.
    expect(
      Object.keys(body),
      'the update body carries closed_on — closing is its own endpoint, with a reason',
    ).not.toContain('closed_on')

    expect(headerOf(update?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })

  it('offers the override as a dropdown of the client\'s price lists, by code, and sends the chosen list\'s id', async () => {
    serveSeededState()
    serve('PUT', new RegExp(`^/api/departments/${WASH}$`), (_match, init) => ({
      body: { ...washing, ...bodyOf(init) },
    }))
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    await waitFor(() => rowWith('الغسيل'))

    // The table names the list WASH bills against by its code, not the ULID.
    await waitFor(() => expect(within(rowWith('الغسيل')).getByText('أسعار قسم الغسيل')).toBeTruthy())

    openDept('الغسيل')
    // `price_list_override_id` is a REFERENCE to a price list. A free-text box for a
    // ULID is a way to point a department at a list of another client, or at nothing;
    // the picker offers the client's own lists (GET /price-lists?contract= per version
    // of its chain) and nothing else.
    const picker = await waitFor(() => screen.getByRole('combobox', { name: 'قائمة الأسعار الخاصة' }) as HTMLSelectElement)
    expect(picker.value, 'the drawer opened on a blank pointer — WASH already bills against a list').toBe(WASH_PRICE_LIST)
    await waitFor(() => expect(Array.from(picker.options).map((o) => o.value)).toContain(CEM_PRICE_LIST))
    expect(Array.from(picker.options).map((o) => o.textContent ?? '').join(' ')).toContain('أسعار سمنترا')
    // Only a list that can price work today: a draft has no agreed rates yet and a
    // superseded list belongs to a period that ended.
    const offered = Array.from(picker.options).map((o) => o.value)
    expect(offered, 'a DRAFT price list is offered as a department override').not.toContain(CEM_DRAFT_LIST)
    expect(offered, 'a SUPERSEDED price list is offered as a department override').not.toContain(CEM_OLD_LIST)
    expect(
      screen.queryAllByRole('textbox').some((el) => (el as HTMLInputElement).value === WASH_PRICE_LIST),
      'the price-list pointer is still a free-text box',
    ).toBe(false)

    fireEvent.change(picker, { target: { value: CEM_PRICE_LIST } })
    fireEvent.click(screen.getByRole('button', { name: /حفظ التغييرات/ }))

    const [update] = await waitFor(() => {
      const puts = callsTo('PUT', new RegExp(`^/api/departments/${WASH}$`))
      if (puts.length === 0) throw new Error('«حفظ التغييرات» sent nothing')
      return puts
    })
    const body = bodyOf(update?.init ?? {})
    expect(body['outside_base_contract']).toBe(true)
    expect(body['price_list_override_id'], 'the code went out where the id belongs').toBe(CEM_PRICE_LIST)

    // A save that succeeded closes the drawer, the way a close does — a drawer left
    // open on the old values invites a second, identical save.
    await waitFor(() =>
      expect(
        screen.queryByRole('combobox', { name: 'قائمة الأسعار الخاصة' }),
        'the drawer is still open after the server accepted the edit',
      ).toBeNull(),
    )
    expect(screen.getByText(/تم حفظ تغييرات القسم/)).toBeTruthy()
  })
})

// ── creating a site (POST /api/sites, org.site.create) ───────────────────────

const NEW_SITE = '01SITE00000000000000NEW1'

/** The row `POST /api/sites` hands back, echoing whatever the request carried
 *  (`{...newSiteRow, ...bodyOf(init)}`) — `ApiSiteRow` verbatim, `id` fixed so the
 *  stateful tests can pre-register its `GET .../departments` route. */
const newSiteRow: ApiSiteRow = {
  ...cementra,
  id: NEW_SITE,
  client_id: 'CL-01',
  code: 'NUR',
  name_ar: 'موقع النور',
  name_en: null,
  geo_label: null,
  geo_lat: null,
  geo_lng: null,
  tone: null,
  profile_id: null,
}

const SITE_CODE_EXISTS = {
  code: 'SiteCodeExists',
  message_ar: 'رمز الموقع «NUR» مستخدم من قبل لموقع آخر',
  message_en: 'site code NUR is already used by another site',
  details: { code: 'NUR' },
  trace_id: '01TRACE0000000000000000A05',
}

const SITE_PERMISSION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'you do not have permission for this action',
  details: {},
  trace_id: '01TRACE0000000000000000A06',
}

describe('creating a site', () => {
  /** The non-stateful case: the create succeeds, but `GET /api/sites` still answers
   *  with the ORIGINAL three — enough for the payload/re-read/flash assertions,
   *  which do not depend on the new row coming back in the list. */
  function serveSiteCreate() {
    serveSeededState()
    serve('GET', new RegExp(`^/api/sites/${NEW_SITE}/departments`), { body: listOf([]) })
    serve('POST', /^\/api\/sites$/, (_match, init) => ({ body: { ...newSiteRow, ...bodyOf(init) } }))
  }

  /** The stateful case (case 6/8): the created row joins what `GET /api/sites`
   *  answers with afterwards, the way `serveCloseable()` does for a closed
   *  department above — needed to assert the new site is selected and visible. */
  function serveSiteCreateStateful() {
    serveSeededState()
    let extra: ApiSiteRow[] = []
    serve('GET', /^\/api\/sites(\?|$)/, () => ({ body: listOf([...SITES_ON_FILE, ...extra]) }))
    serve('GET', new RegExp(`^/api/sites/${NEW_SITE}/departments`), { body: listOf([]) })
    serve('POST', /^\/api\/sites$/, (_match, init) => {
      const row = { ...newSiteRow, ...bodyOf(init), id: NEW_SITE }
      extra = [row]
      return { body: row }
    })
  }

  async function openNewSiteForm(): Promise<HTMLElement> {
    await waitFor(() =>
      expect(
        screen.queryAllByRole('button', { name: /موقع جديد/ }).length,
        'the authorized session never grew a «موقع جديد» button to click',
      ).toBeGreaterThan(0),
    )
    fireEvent.click(screen.getByRole('button', { name: /موقع جديد/ }))
    return openDialog()
  }

  function fillNewSite(form: HTMLElement, fields: {
    clientId?: string; code?: string; nameAr?: string; nameEn?: string
    geoLabel?: string; lat?: string; lng?: string
  }) {
    if (fields.clientId !== undefined) {
      fireEvent.change(fieldControl(/^العميل/, form), { target: { value: fields.clientId } })
    }
    if (fields.code !== undefined) {
      fireEvent.change(fieldControl(/رمز الموقع/, form), { target: { value: fields.code } })
    }
    if (fields.nameAr !== undefined) {
      fireEvent.change(fieldControl(/اسم الموقع بالعربية/, form), { target: { value: fields.nameAr } })
    }
    if (fields.nameEn !== undefined) {
      fireEvent.change(fieldControl(/الاسم بالإنجليزية/, form), { target: { value: fields.nameEn } })
    }
    if (fields.geoLabel !== undefined) {
      fireEvent.change(fieldControl(/اسم المكان/, form), { target: { value: fields.geoLabel } })
    }
    if (fields.lat !== undefined) {
      fireEvent.change(fieldControl(/خط العرض/, form), { target: { value: fields.lat } })
    }
    if (fields.lng !== undefined) {
      fireEvent.change(fieldControl(/خط الطول/, form), { target: { value: fields.lng } })
    }
  }

  it('1. an authorized session (org.site.create) sees «موقع جديد»', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await waitFor(() =>
      expect(
        screen.queryAllByRole('button', { name: /موقع جديد/ }).length,
        'a session holding org.site.create does not see «موقع جديد» — the button is gated on the wrong permission, or on none at all',
      ).toBeGreaterThan(0),
    )
  })

  it('2. a session without org.site.create does not render «موقع جديد», and still sees the site list and «قسم جديد»', async () => {
    serveSeededState()
    serve('GET', /^\/api\/auth\/me$/, { body: ME_SITE_MANAGER })
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/auth\/me$/).length,
        'A-2 never asked for GET /api/auth/me — the button cannot be reading a permission it never fetched',
      ).toBeGreaterThan(0),
    )
    await settle()
    expect(
      screen.queryAllByRole('button', { name: /موقع جديد/ }),
      'a session without org.site.create still sees «موقع جديد» — a button that always answers 403 is not a button',
    ).toHaveLength(0)
    expect(rowWith('سمنترا'), 'the site list disappeared for a session without org.site.create').toBeTruthy()
    expect(
      screen.getByRole('button', { name: /قسم جديد/ }),
      '«قسم جديد» must stay unconditional — this task narrows only the new SITE button',
    ).toBeTruthy()
  })

  it('3. blocks submit on required fields and shows the Arabic field errors, one refusal at a time', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    const form = await openNewSiteForm()
    // The picker defaults to the SELECTED site's client (§4 of the brief — it is the
    // empty-estate case, «create client → create site → select site → قسم جديد»,
    // that needs no site selected yet). Cementra is already selected on mount here,
    // so its client is pre-filled; clearing it is what makes «nothing filled» true.
    fillNewSite(form, { clientId: '' })

    fireEvent.click(within(form).getByRole('button', { name: /حفظ الموقع/ }))
    await settle()
    expect(
      callsTo('POST', /^\/api\/sites$/),
      'an entirely empty new-site form reached POST /api/sites',
    ).toHaveLength(0)
    expect(
      fieldErrorText(fieldControl(/^العميل/, form)),
      'no client was chosen and the client field shows no error',
    ).toBe('اختر العميل')
    expect(
      fieldErrorText(fieldControl(/رمز الموقع/, form)),
      'the code was left blank and the code field shows no error',
    ).toBe('الرمز مطلوب: حروف وأرقام لاتينية، نقطة، شرطة أو شرطة سفلية (حتى 40 حرفاً)')
    expect(
      fieldErrorText(fieldControl(/اسم الموقع بالعربية/, form)),
      'the Arabic name was left blank and the name field shows no error',
    ).toBe('اسم الموقع بالعربية مطلوب')

    fillNewSite(form, { code: 'bad code' })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ الموقع/ }))
    await settle()
    expect(
      callsTo('POST', /^\/api\/sites$/),
      'a code containing a space reached POST /api/sites',
    ).toHaveLength(0)
    expect(
      fieldErrorText(fieldControl(/رمز الموقع/, form)),
      'a code with a space in it shows no field error',
    ).toBe('الرمز مطلوب: حروف وأرقام لاتينية، نقطة، شرطة أو شرطة سفلية (حتى 40 حرفاً)')

    fillNewSite(form, { clientId: 'CL-01', code: 'NUR', nameAr: 'موقع النور', lat: '31.953900' })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ الموقع/ }))
    await settle()
    expect(
      callsTo('POST', /^\/api\/sites$/),
      'a latitude with no longitude reached POST /api/sites',
    ).toHaveLength(0)
    expect(
      fieldErrorText(fieldControl(/خط الطول/, form)),
      'latitude without longitude shows no pair-rule error',
    ).toBe('خط العرض وخط الطول يُدخلان معاً أو يُتركان معاً')
  })

  it('4. sends exactly the payload createSiteSchema validates, timezone and profile defaulted by the contract', async () => {
    serveSiteCreate()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    const form = await openNewSiteForm()
    fillNewSite(form, {
      clientId: 'CL-01', code: 'NUR', nameAr: 'موقع النور', nameEn: 'Nour Site',
      geoLabel: 'النور — معان', lat: '31.953900', lng: '35.910600',
    })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ الموقع/ }))

    const [create] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/sites$/)
      if (posts.length === 0) throw new Error('«حفظ الموقع» sent nothing — the modal is still pushing onto local state')
      return posts
    })
    expect(callsTo('POST', /^\/api\/sites$/), 'more than one POST /api/sites went out for one click').toHaveLength(1)

    const body = bodyOf(create?.init ?? {})
    const parsed = createSiteSchema.safeParse(body)
    expect(
      parsed.success,
      `the create body does not satisfy createSiteSchema: ${JSON.stringify(parsed.success ? [] : parsed.error.issues)}`,
    ).toBe(true)
    expect(body['client_id']).toBe('CL-01')
    expect(body['code']).toBe('NUR')
    expect(body['name_ar']).toBe('موقع النور')
    expect(body['name_en']).toBe('Nour Site')
    expect(body['geo_label']).toBe('النور — معان')
    expect(body['geo_lat']).toBe('31.953900')
    expect(body['geo_lng']).toBe('35.910600')
    expect(body['timezone'], 'timezone must come from the contract default, never a hard-coded Asia/Amman in the page').toBe('Asia/Amman')
    expect(body['profile_id'], 'no profile was chosen — profile_id must be null, not undefined or an empty string').toBeNull()
    expect(headerOf(create?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })

  it('5. re-reads GET /api/sites, closes the dialog and shows the confirmation flash after a 2xx', async () => {
    serveSiteCreate()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    const readsBefore = callsTo('GET', /^\/api\/sites(\?|$)/).length
    const form = await openNewSiteForm()
    fillNewSite(form, { clientId: 'CL-01', code: 'NUR', nameAr: 'موقع النور' })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ الموقع/ }))

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/sites(\?|$)/).length,
        'the site list was not re-read after the site was created',
      ).toBeGreaterThan(readsBefore),
    )
    await waitFor(() =>
      expect(
        document.querySelector('.fixed.inset-0.z-50'),
        'the new-site dialog is still open after a successful create',
      ).toBeNull(),
    )
    await waitFor(() =>
      expect(
        screen.getAllByText(/تم إنشاء الموقع/).length,
        'no «تم إنشاء الموقع» confirmation appeared after the site was created',
      ).toBeGreaterThan(0),
    )
  })

  it('6. selects the new site immediately and enables «قسم جديد» for it', async () => {
    serveSiteCreateStateful()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    const form = await openNewSiteForm()
    fillNewSite(form, { clientId: 'CL-01', code: 'NUR', nameAr: 'موقع النور' })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ الموقع/ }))

    await waitFor(() =>
      expect(pageText(), 'the newly created site is not shown as the current selection').toContain('موقع النور'),
    )
    const openDeptBtn = screen.getByRole('button', { name: /قسم جديد/ }) as HTMLButtonElement
    expect(
      openDeptBtn.disabled,
      '«قسم جديد» stayed disabled after the new site was selected — no site is selected as far as the page knows',
    ).toBe(false)

    fireEvent.click(openDeptBtn)
    const deptForm = openDialog()
    expect(
      deptForm.textContent,
      'the «قسم جديد» modal did not open scoped to the site that was just created',
    ).toContain('موقع النور')
  })

  it('7a. shows the server\'s duplicate-code refusal and keeps the dialog open', async () => {
    serveSeededState()
    serve('POST', /^\/api\/sites$/, { status: 409, body: SITE_CODE_EXISTS })
    mount()
    await waitFor(() => rowWith('سمنترا'))
    const form = await openNewSiteForm()
    fillNewSite(form, { clientId: 'CL-01', code: 'NUR', nameAr: 'موقع النور' })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ الموقع/ }))

    await waitFor(() =>
      expect(
        screen.getAllByText(SITE_CODE_EXISTS.message_ar).length,
        'the 409 SiteCodeExists came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByRole('button', { name: /حفظ الموقع/ }).length,
      'the dialog closed on the refusal, taking what the user typed with it',
    ).toBeGreaterThan(0)
    expect(
      fieldErrorText(fieldControl(/رمز الموقع/, openDialog())),
      'SiteCodeExists did not also land on the code field',
    ).toBe(SITE_CODE_EXISTS.message_ar)
  })

  it('7b. shows the server\'s 403 PermissionDenied envelope', async () => {
    serveSeededState()
    serve('POST', /^\/api\/sites$/, { status: 403, body: SITE_PERMISSION_DENIED })
    mount()
    await waitFor(() => rowWith('سمنترا'))
    const form = await openNewSiteForm()
    fillNewSite(form, { clientId: 'CL-01', code: 'NUR', nameAr: 'موقع النور' })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ الموقع/ }))

    await waitFor(() =>
      expect(
        screen.getAllByText(SITE_PERMISSION_DENIED.message_ar).length,
        'the 403 PermissionDenied came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )
  })

  it('8. leaves «قسم جديد» working, and opening it on a freshly created site posts the right site_id', async () => {
    serveSiteCreateStateful()
    serve('POST', /^\/api\/departments$/, (_match, init) => ({
      body: { ...dept({ id: '01DEPT00000000000NEW2', series_id: 'SERIES-NEW2', name_ar: 'قسم جديد', opened_on: '2026-07-01' }), ...bodyOf(init) },
    }))
    mount()
    await waitFor(() => rowWith('سمنترا'))
    const siteForm = await openNewSiteForm()
    fillNewSite(siteForm, { clientId: 'CL-01', code: 'NUR', nameAr: 'موقع النور' })
    fireEvent.click(within(siteForm).getByRole('button', { name: /حفظ الموقع/ }))
    await waitFor(() => expect(pageText()).toContain('موقع النور'))

    fireEvent.click(screen.getByRole('button', { name: /قسم جديد/ }))
    for (const field of dialogueTextboxes()) fireEvent.change(field, { target: { value: 'WASH2' } })
    for (const field of dateInputs()) fireEvent.change(field, { target: { value: '2026-07-01' } })
    fireEvent.click(screen.getByRole('button', { name: /حفظ القسم/ }))

    const [create] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/departments$/)
      if (posts.length === 0) throw new Error('«حفظ القسم» sent nothing for the site that was just created')
      return posts
    })
    expect(
      bodyOf(create?.init ?? {})['site_id'],
      'the department was posted against some other site, not the one just created',
    ).toBe(NEW_SITE)
  })

  it('reopens a closed department by id and asks for its new opening date', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    chooseDeptFilter('الكل')
    const closedRow = await waitFor(() => {
      const row = rowsWith('الصيانة الميكانيكية').find((item) => (item.textContent ?? '').includes('30/06/2024'))
      if (!row) throw new Error('closed department row did not render')
      return row
    })
    fireEvent.click(closedRow)
    fireEvent.click(screen.getByTestId(TESTIDS.a2.departmentReopen))
    const date = screen.getByTestId(TESTIDS.a2.departmentReopenDate)
    fireEvent.change(date, { target: { value: '2026-07-01' } })
    fireEvent.click(screen.getByTestId(TESTIDS.a2.departmentReopenSave))

    const [create] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/departments$/)
      if (!posts.length) throw new Error('explicit reopen did not post a new department row')
      return posts
    })
    expect(bodyOf(create?.init ?? {})).toMatchObject({
      site_id: CEM,
      reopens_department_id: MECH_OLD,
      opened_on: '2026-07-01',
    })
    expect(bodyOf(create?.init ?? {})).not.toHaveProperty('code')
  })

  it('clears a failed create error when opening the reopen dialog', async () => {
    serveSeededState()
    serve('POST', /^\/api\/departments$/, {
      status: 409,
      body: { code: 'DatedRowStarted', message_ar: 'رسالة خطأ قديمة', message_en: 'stale create error' },
    })
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    fireEvent.click(screen.getByRole('button', { name: /قسم جديد/ }))
    fireEvent.change(screen.getByTestId(TESTIDS.a2.departmentName), { target: { value: 'قسم مؤقت' } })
    fireEvent.change(screen.getByTestId(TESTIDS.a2.departmentOpenDate), { target: { value: '2026-07-01' } })
    fireEvent.click(screen.getByRole('button', { name: /حفظ القسم/ }))
    await waitFor(() => expect(pageText()).toContain('رسالة خطأ قديمة'))
    fireEvent.click(screen.getByTestId(TESTIDS.a2.cancel))

    chooseDeptFilter('الكل')
    const closedRow = await waitFor(() => {
      const row = rowsWith('الصيانة الميكانيكية').find((item) => (item.textContent ?? '').includes('30/06/2024'))
      if (!row) throw new Error('closed department row did not render')
      return row
    })
    fireEvent.click(closedRow)
    fireEvent.click(screen.getByTestId(TESTIDS.a2.departmentReopen))
    expect(pageText()).not.toContain('رسالة خطأ قديمة')
  })
})

/**
 * E2E-R02-001: a site that already exists could not be given a profile — the create
 * form had a picker, the edit path had none, so Run 02 left ATR's `profile_id` null.
 * The control now lives on the selected site's own card and uses the SAME
 * `POST /site-profiles/{id}/apply` A-11 uses: it copies the profile's rules onto a
 * draft and points `site.profile_id` at the profile, with a reason.
 */
describe('assigning a profile to an existing site', () => {
  function serveProfileApply() {
    serveSeededState()
    serve('GET', /^\/api\/auth\/me$/, { body: ME_PAYROLL_ACCOUNTANT })
    serve('POST', /^\/api\/site-profiles\/[^/]+\/apply$/, (_match, init) => ({
      body: {
        rule_set_id: '01RULESET00000000APPLY',
        site_id: bodyOf(init)['site_id'],
        retargeted_rule_count: 26,
      },
    }))
  }

  it('offers «تغيير البروفايل» on the selected site only to a holder of rules.site_profile.apply', async () => {
    serveSeededState()
    serve('GET', /^\/api\/auth\/me$/, { body: ME_PROJECT_MANAGER })
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await settle()

    expect(
      screen.queryAllByRole('button', { name: /تغيير البروفايل/ }).length,
      'a project_manager does not hold rules.site_profile.apply and must not see the control',
    ).toBe(0)
  })

  it('posts the apply with the selected site and a reason, then re-reads the sites', async () => {
    serveProfileApply()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    fireEvent.click(screen.getByTestId(TESTIDS.a2.changeProfile))
    const dialog = openDialog()

    fireEvent.change(within(dialog).getByTestId(TESTIDS.a2.profileSelect), { target: { value: 'SP-GOLD' } })
    // The preview names the current and the incoming profile before anything is sent.
    expect(within(dialog).getAllByText('المثلث الذهبي').length).toBeGreaterThan(0)
    fireEvent.change(within(dialog).getByTestId(TESTIDS.a2.profileReason), {
      target: { value: 'تطبيق نموذج المثلث الذهبي على موقع سمنترا' },
    })
    fireEvent.click(within(dialog).getByTestId(TESTIDS.a2.confirmProfile))

    const [apply] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/site-profiles\/[^/]+\/apply$/)
      if (posts.length === 0) throw new Error('«إسناد البروفايل» sent nothing')
      return posts
    })
    expect(apply?.url).toContain('/api/site-profiles/SP-GOLD/apply')
    expect(bodyOf(apply?.init ?? {})).toMatchObject({
      site_id: CEM,
      reason: 'تطبيق نموذج المثلث الذهبي على موقع سمنترا',
    })
    expect(headerOf(apply?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // Server truth: the sites list moved, so it is re-read.
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/sites(\?|$)/).length).toBeGreaterThan(1),
    )
  })

  it('will not confirm without a chosen profile and a reason', async () => {
    serveProfileApply()
    mount()
    await waitFor(() => rowWith('سمنترا'))
    await selectSite('سمنترا', CEM)
    fireEvent.click(screen.getByTestId(TESTIDS.a2.changeProfile))
    const dialog = openDialog()

    expect((within(dialog).getByTestId(TESTIDS.a2.confirmProfile) as HTMLButtonElement).disabled).toBe(true)
  })
})
