import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import E04IdMapping from '../../src/pages/employee/E04IdMapping'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

/**
 * E-4 «ربط معرّفات البصمة» against the real API (spec §5, §4).
 *
 * Automates gate.md §3 check 4 in full — *"the five seeded sightings; map 7741 on
 * JPMC-DEV-02 to a person with validity from today → it disappears from open and
 * appears on the person's identifiers"* — plus the half of case A1 that is a SCREEN
 * rather than a schema: one man is 82308 internally, TB121 on the Attarat device and
 * BioTime 12 at the maintenance site, and every one of those numbers is meaningless
 * without the scope printed beside it. A badge is unique within `(kind, scope,
 * period)` and never globally (spec §1.2, migration 0103's own comment), so a screen
 * that shows «TB121» in a column of its own has shown a number that identifies
 * nobody. What is left for a human at the gate is confirming this against a running
 * server, not discovering whether it works.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `BASE_ROWS` / `CONFLICT_ROWS` / `ALL_ROWS` constants built
 * out of `EMPLOYEES × DEVICES`, and `UNRESOLVED_BADGES` from `packages/seed-data`, so
 * every assertion below fails — that is the point.
 *
 * Written red in P1's test half; made green by the wiring lane
 * (`app/src/api/identity.ts` + `app/src/api/onboarding.ts` + `E04IdMapping.tsx`).
 *
 * ## Deliberate choices, stated once
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. `tasks.md` suggests msw; msw is
 *   not installed, and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and the
 *   five p0 page specs already share a working fetch-stub pattern. One convention
 *   beats two. The reply is a FACTORY called per request, for the reason
 *   `api-client.spec.ts` gives: a body stream can be consumed once, so a mock that
 *   resolves one shared `Response` makes the second reader look broken.
 *
 *   Every payload is the shape the server really sends, copied from the landed code
 *   rather than invented. `GET /persons/{id}/identifiers` is a BARE ARRAY of
 *   `PersonIdentifierRow` (`PersonController.listIdentifiers` returns
 *   `PersonIdentifierRow[]`, not a `ListResponse`) — it is one man's chains, not a
 *   page. `GET /identity/unresolved-badges` IS the envelope
 *   (`UnresolvedBadgeController.list` → `{rows, total_row_count, totals}`) and it is
 *   PAGED at 50 (`PgUnresolvedBadgeService.PAGE_SIZE`), which is what gives INV-9
 *   teeth here. `first_seen_at` crosses the wire as a UTC ISO instant
 *   (`mapSighting`'s `toIso`), never as the `'2026-08-03 05:58'` string the prototype
 *   fixture carries.
 *
 *   Two endpoints outside E-4's own list are stubbed because the screen cannot render
 *   without them, and both already belong to phase 1: `GET /sites` (§5's `useSites()`,
 *   A-2's hook) because `person_identifier.scope_site_id` and
 *   `unresolved_badge_sighting.site_id` are OPAQUE ids on the wire — the seed derives
 *   them with `seedId('site', code)`, so «CEM» never appears in a response and the
 *   screen has to resolve the id to a name; and `GET /persons?q=` (§5's E-1 hook)
 *   because §5's E-4 bullet says the map action "opens the person picker (job-number
 *   search)" and that is the search. `GET /persons/{id}` is served for context and
 *   asserted nowhere.
 *
 * ## The vocabulary this spec pins
 *
 * The three human actions and the map form do not exist on the screen yet, so their
 * accessible names are part of the brief, not a discovery: the map control matches
 * `/إسناد|ربط|مطابقة/`, mark-foreign `/شركة أخرى|خارجي/`, dismiss `/استبعاد|تجاهل/`,
 * every confirmation `/تأكيد/`. A field is found by its label first and by its input
 * type second, so the wiring lane may lay the form out as it likes as long as the
 * fields are labelled — `getByLabelText` is how `a16.spec.tsx` already pins a form.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const E4 = screenDef('E-4')

// ── the fixture ─────────────────────────────────────────────────────────────
//
// Ids are opaque strings in the style `a12.spec.tsx` already uses: the real ones are
// 26-character hex digests from `seedId()`, so nothing may read meaning out of them
// and they only have to be distinct and recognisable in a failure message. That is
// itself load-bearing here — see `SITES` below.

const HUSSAM = {
  id: '01PERSONHUSSAM0000000001',
  master_job_number: '82308',
  name_ar: 'حسام الزغبي',
}

/**
 * Case A5, borrowed for the picker: two men whose `name_ar` is the identical string
 * «سامي العموش», distinct job numbers, distinct national ids. They exist in the seed
 * (`witness-persons.ts`, `a5_ammoush`) and they are the reason INV-8 forbids a
 * name-keyed join — the picker has to be usable in front of them.
 */
const SAMI_A = { id: '01PERSONSAMI000000000001', master_job_number: '41207', name_ar: 'سامي العموش' }
const SAMI_B = { id: '01PERSONSAMI000000000002', master_job_number: '41219', name_ar: 'سامي العموش' }

/**
 * `SiteRow` (`packages/contracts/src/org.ts`) as `SiteController.list` returns it.
 *
 * The ids are opaque and the CODES are «CEM», «JPMC» — which is the whole point of
 * serving this route: `site_id` on a sighting and `scope_site_id` on an identifier are
 * ids, and the screen has to turn one into «الفوسفات — الشيدية» through this list. The
 * prototype's `siteById()` takes a CODE and, for anything it does not recognise,
 * returns `SITES[0]` — سمنترا — for every row on the page. A wired screen that keeps
 * that call labels the whole queue سمنترا and looks entirely plausible.
 */
type ApiSite = {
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

function site(code: string, nameAr: string, nameEn: string, tone: string): ApiSite {
  return {
    id: `01SITE${code}`,
    legal_entity_id: 'TAJWAL',
    client_id: `01CLIENT${code}`,
    code,
    name_ar: nameAr,
    name_en: nameEn,
    geo_label: null,
    geo_lat: null,
    geo_lng: null,
    timezone: 'Asia/Amman',
    profile_id: null,
    tone,
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-01T00:00:00.000Z',
  }
}

const CEM = site('CEM', 'سمنترا', 'Cementra', 'blue')
const JPMC = site('JPMC', 'الفوسفات — الشيدية', 'JPMC Shadeeh', 'emerald')
const GLD = site('GLD', 'المثلث الذهبي', 'Golden Triangle', 'amber')
const AMCO = site('AMCO', 'AMCO — الخدمات الفندقية', 'AMCO Housekeeping', 'orange')
const ATR = site('ATR', 'العطارات', 'Attarat', 'pink')
const SHD = site('SHD', 'الشت داون (حشد موسمي)', 'Shutdown Surge', 'red')
const TAD = site('TAD', 'التضامن', 'Tadamon', 'cyan')
const SITES = [CEM, JPMC, GLD, AMCO, ATR, SHD, TAD]

/** `PersonIdentifierRow` — `identifier.repository.ts`'s `mapIdentifierRow`, verbatim. */
type ApiIdentifier = {
  id: string
  person_id: string
  kind: 'internal_reference' | 'client_badge' | 'biotime_id' | 'statement_serial' | 'national_id'
  value: string
  scope_device_serial: string | null
  scope_site_id: string | null
  valid_from: string
  valid_to: string | null
  source: string | null
  created_at: string
}

const ATTARAT_DEVICE = 'ATR-DEV-01'
const CEM_DEVICE = 'CEM-DEV-01'

/**
 * A1's four parallel chains for one man, exactly as `witness-persons.ts` seeds them:
 * `client_badge TB121` scoped to the Attarat DEVICE, `biotime_id 12` scoped to the
 * maintenance SITE (سمنترا carries the corpus's maintenance departments), a
 * `statement_serial`, and the `internal_reference` that `POST /persons` writes in the
 * same transaction as the master job number.
 *
 * Plus a fifth row the seed does not have and the screen must not collapse: TB121 on a
 * DIFFERENT device, in a period that closed the day the Attarat chain opened. One row
 * per chain per PERIOD (`listIdentifiersFor`'s own comment) is what lets last year's
 * punches keep resolving to the man who was carrying the card then — and it is why
 * `PUT /identifiers/{id}` is validity-only.
 */
const CHAIN_INTERNAL: ApiIdentifier = {
  id: '01IDENT00000000000INTERNAL',
  person_id: HUSSAM.id,
  kind: 'internal_reference',
  value: '82308',
  scope_device_serial: null,
  scope_site_id: null,
  valid_from: '2026-05-01',
  valid_to: null,
  source: 'hr',
  created_at: '2026-05-01T07:00:00.000Z',
}

const CHAIN_BADGE_ATTARAT: ApiIdentifier = {
  id: '01IDENT0000000000BADGEATR',
  person_id: HUSSAM.id,
  kind: 'client_badge',
  value: 'TB121',
  scope_device_serial: ATTARAT_DEVICE,
  scope_site_id: null,
  valid_from: '2026-05-01',
  valid_to: null,
  source: 'import:attarat-2026-05',
  created_at: '2026-05-01T07:00:00.000Z',
}

const CHAIN_BADGE_CEMENTRA: ApiIdentifier = {
  id: '01IDENT0000000000BADGECEM',
  person_id: HUSSAM.id,
  kind: 'client_badge',
  value: 'TB121',
  scope_device_serial: CEM_DEVICE,
  scope_site_id: null,
  valid_from: '2024-01-01',
  valid_to: '2026-05-01',
  source: 'import:cementra-2024',
  created_at: '2024-01-01T07:00:00.000Z',
}

const CHAIN_BIOTIME: ApiIdentifier = {
  id: '01IDENT00000000000BIOTIME',
  person_id: HUSSAM.id,
  kind: 'biotime_id',
  value: '12',
  scope_device_serial: null,
  scope_site_id: CEM.id,
  valid_from: '2026-05-01',
  valid_to: null,
  source: 'biotime-export',
  created_at: '2026-05-01T07:00:00.000Z',
}

const CHAIN_STATEMENT: ApiIdentifier = {
  id: '01IDENT000000000STATEMENT',
  person_id: HUSSAM.id,
  kind: 'statement_serial',
  value: 'ST-82308',
  scope_device_serial: null,
  scope_site_id: null,
  valid_from: '2026-05-01',
  valid_to: null,
  source: 'statement:2026-05',
  created_at: '2026-05-01T07:00:00.000Z',
}

const CHAINS = [
  CHAIN_INTERNAL,
  CHAIN_BADGE_ATTARAT,
  CHAIN_BADGE_CEMENTRA,
  CHAIN_BIOTIME,
  CHAIN_STATEMENT,
]

/**
 * `UnresolvedBadgeSighting` — `unresolvedBadgeSightingSchema` and `mapSighting`.
 *
 * `first_seen_at` / `last_seen_at` are `z.iso.datetime({ offset: true })` and arrive as
 * the UTC instants `toIso()` produces from a `timestamptz`. The prototype's fixture
 * carries `'2026-08-03 05:58'`, an Amman wall clock with no zone at all; the two are
 * not the same string and only one of them is what the server sends.
 */
type ApiSighting = {
  id: string
  raw_badge: string
  device_serial: string
  site_id: string | null
  first_seen_at: string
  last_seen_at: string
  punch_count: number
  status: 'open' | 'mapped' | 'foreign_candidate' | 'dismissed'
  resolved_person_id: string | null
  resolved_by: string | null
  resolved_at: string | null
}

function sighting(
  raw: string,
  device: string,
  at: ApiSite,
  punches: number,
  seen: { first: string; last: string },
): ApiSighting {
  return {
    id: `01SIGHTING${raw}`,
    raw_badge: raw,
    device_serial: device,
    site_id: at.id,
    first_seen_at: seen.first,
    last_seen_at: seen.last,
    punch_count: punches,
    status: 'open',
    resolved_person_id: null,
    resolved_by: null,
    resolved_at: null,
  }
}

/** gate.md §3.4's «the five seeded sightings» — `UNRESOLVED_BADGES` as the API sends it. */
const S_7741 = sighting('7741', 'JPMC-DEV-02', JPMC, 41, {
  first: '2026-08-03T02:58:00.000Z',
  last: '2026-08-25T15:04:00.000Z',
})
const S_7802 = sighting('7802', CEM_DEVICE, CEM, 27, {
  first: '2026-08-11T03:12:00.000Z',
  last: '2026-08-25T11:31:00.000Z',
})
const S_9013 = sighting('9013', 'SHD-DEV-03', SHD, 16, {
  first: '2026-08-18T04:02:00.000Z',
  last: '2026-08-26T04:15:00.000Z',
})
const S_4408 = sighting('4408', 'AMCO-DEV-01', AMCO, 63, {
  first: '2026-08-01T02:44:00.000Z',
  last: '2026-08-24T19:09:00.000Z',
})
const S_6120 = sighting('6120', 'GLD-DEV-01', GLD, 22, {
  first: '2026-08-14T03:30:00.000Z',
  last: '2026-08-26T03:35:00.000Z',
})

/**
 * A sixth open sighting the prototype's fixture does not have. `UNRESOLVED_BADGES` in
 * `packages/seed-data` has exactly five rows, so a screen still reading it renders
 * five and this is the row that proves the queue came from the server — the same
 * device the module-level `CONFLICT_ROWS` invents its ambiguity on, on purpose.
 */
const S_8814 = sighting('8814', 'TAD-DEV-01', TAD, 5, {
  first: '2026-08-22T04:10:00.000Z',
  last: '2026-08-26T04:12:00.000Z',
})

/** `listSightingRows` orders by `punch_count DESC` — E-4's queue is worst-first. */
const OPEN_QUEUE = [S_4408, S_7741, S_7802, S_6120, S_9013, S_8814]

/** The list envelope every paged endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: T[], total = rows.length, totals: Record<string, unknown> = {}) => ({
  rows,
  total_row_count: total,
  totals,
})

const chainsList = (rows: typeof CHAINS = CHAINS, total = rows.length) =>
  listOf(rows, total, { live_count: rows.filter((row) => row.valid_to === null).length })

/** `PersonListRow` — E-1's row. No national id, no `_masked`: nothing here is sensitive. */
type ApiPersonListRow = {
  id: string
  master_job_number: string | null
  name_ar: string
  status: 'draft' | 'probation' | 'active' | 'suspended' | 'archived'
  sites: string[]
  attendance_types: string[]
  tags: string[]
  merged: boolean
}

function personRow(p: { id: string; master_job_number: string; name_ar: string }): ApiPersonListRow {
  return {
    id: p.id,
    master_job_number: p.master_job_number,
    name_ar: p.name_ar,
    status: 'active',
    sites: [JPMC.code],
    attendance_types: ['شفتات'],
    tags: [],
    merged: false,
  }
}

/** `PgUnresolvedBadgeService.map`'s refusal for a person nobody has approved (FR-EMP-8). */
const DRAFT_PERSON_REFUSAL = {
  code: 'ValidationFailed',
  message_ar: 'لا يمكن ربط بصمة بشخص مسودة أو مؤرشف',
  message_en: `person ${HUSSAM.id} is draft and cannot take a badge`,
  details: { person_id: HUSSAM.id, status: 'draft', sighting_id: S_7741.id },
  trace_id: '01TRACE0000000000000000031',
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
      // A response FACTORY, not a shared response: a body stream can be consumed once
      // and a real `fetch` hands back a fresh object per call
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
          message_en: `e04.spec.tsx has no route for ${method} ${url}`,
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

const IDENTIFIERS = (personId: string) => new RegExp(`^/api/persons/${personId}/identifiers`)
const PERSON_DETAIL = (personId: string) => new RegExp(`^/api/persons/${personId}$`)
const UNRESOLVED = /^\/api\/identity\/unresolved-badges(\?|$)/

/** The signed-in account's permissions. Unserved, `useMe()` has no data — an account that
 *  cannot open T-5, which is exactly HR's and data entry's position on E-4. */
function serveMe(permissions: string[]) {
  serve('GET', /^\/api\/auth\/me/, {
    body: {
      user: { id: '01USERE4', login: 'e4', display_name: 'E-4' },
      realm: 'staff',
      roles: [],
      permissions,
      scopes: [],
      field_visibility: {},
    },
  })
}

/**
 * `DeviceRow` (`packages/contracts/src/attendance/device.ts`) — A-15's registry, which the
 * pre-import dialog now picks «الجهاز» from (PD-527) instead of a typed serial. JPMC has TWO
 * devices so a JPMC man is never auto-picked; a retired device must never be offered.
 */
function device(serial: string, name: string, at: ApiSite, extra: { location?: string; retired_at?: string } = {}) {
  return {
    id: `01DEVICE${serial.replace(/-/g, '')}`,
    legal_entity_id: 'TAJWAL',
    serial,
    name,
    model: null,
    site_id: at.id,
    site_name_ar: at.name_ar,
    location: extra.location ?? null,
    badge_source: 'client_badge',
    connection: 'export_file',
    ip: null,
    poll_minutes: 15,
    has_credentials: false,
    enrolled_at: '2026-01-01T07:00:00.000Z',
    retired_at: extra.retired_at ?? null,
    notes: null,
    created_by: null,
    created_at: '2026-01-01T07:00:00.000Z',
  }
}
const DEVICES = [
  device(ATTARAT_DEVICE, 'بوابة العطارات', ATR, { location: 'البوابة الشمالية' }),
  device(CEM_DEVICE, 'ساعة سمنترا', CEM),
  device('JPMC-DEV-01', 'الشيدية — المدخل', JPMC),
  device('JPMC-DEV-02', 'الشيدية — المشغل', JPMC),
  device('OLD-DEV-09', 'جهاز مسحوب', ATR, { retired_at: '2026-06-01T07:00:00.000Z' }),
]
const DEVICE_LIST = /^\/api\/devices(\?|$)/
const DEVICE_BADGES = /^\/api\/devices\/badges(\?|$)/

/** `DeviceBadgeRow` — who holds a value on a serial (the dialog's overlap warning). */
function holder(person: { id: string; master_job_number: string; name_ar: string }, value: string, validFrom: string, validTo: string | null = null) {
  return {
    id: `01HOLDER${person.id.slice(-6)}${validFrom.replace(/-/g, '')}`,
    device_serial: ATTARAT_DEVICE,
    value,
    kind: 'client_badge',
    person_id: person.id,
    person_name_ar: person.name_ar,
    master_job_number: person.master_job_number,
    job_title_ar: null,
    valid_from: validFrom,
    valid_to: validTo,
    source: 'e4_manual_mapping',
    created_at: '2026-06-01T07:00:00.000Z',
  }
}

const REPROCESSED = { punches_resolved: 2, batches_reprocessed: ['01IMPORTBATCH0000000000001'], batches_pending: [] }
const PERSON_SEARCH = /^\/api\/persons(\?|$)/

/**
 * The seeded starting state: حسام's five chains, the open queue, the site catalogue.
 * Every test starts here and overrides what it is about.
 */
function serveSeededState() {
  serve('GET', /^\/api\/sites(\?|$)/, { body: listOf(SITES) })
  serve('GET', PERSON_SEARCH, { body: listOf([personRow(HUSSAM)]) })
  serve('GET', PERSON_DETAIL(HUSSAM.id), {
    body: {
      id: HUSSAM.id,
      legal_entity_id: 'TAJWAL',
      master_job_number: HUSSAM.master_job_number,
      name_ar: HUSSAM.name_ar,
      name_en: 'Hussam Al-Zoghby',
      nationality_id: '01NAT00JO',
      hire_date: '2019-03-01',
      gender: 'male',
      status: 'active',
      ss_enrolled: true,
      ss_number: 'SS-82308',
      fingerprint_exempt: false,
      primary_contract_id: null,
      phone: null,
      notes: null,
      merged_into_person_id: null,
      merged: false,
      archived_at: null,
      created_at: '2019-03-01T07:00:00.000Z',
    },
  })
  serve('GET', IDENTIFIERS(HUSSAM.id), { body: chainsList() })
  serve('GET', UNRESOLVED, { body: listOf(OPEN_QUEUE) })
  serve('GET', DEVICE_LIST, { body: listOf(DEVICES.filter((d) => d.retired_at === null)) })
  serve('GET', DEVICE_BADGES, { body: listOf([], 0, { live: 0, ended: 0, by_device_serial: {} }) })
  // `POST /persons/{id}/identifiers` — the pre-import mapping action. The manual cases
  // below override this response to inspect the exact body and the refusal state.
  serve('POST', IDENTIFIERS(HUSSAM.id), { body: CHAIN_BADGE_ATTARAT })
}

function mount(search = '') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`${E4.path}${search}`]}>
        <E04IdMapping screen={E4} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp, from = 0) {
  return calls.slice(from).filter((call) => call.method === method && pattern.test(call.url))
}

function paramsOf(url: string): URLSearchParams {
  return new URL(url, 'http://tajwal.test').searchParams
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function bodyOf(init: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
}

function pageText(): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ')
}

/**
 * Bring one man's chains on screen.
 *
 * The route carries him, the way `A-10` and `A-12` already carry `?set=` — E-1's row
 * click and E-2's identifiers card are what link here, and they have an id, not a
 * name. The toolbar's search box is driven with his JOB NUMBER as well, because if the
 * wiring lane resolves the person there instead it arrives at the same request, and
 * because a screen where the only way in is a hand-edited URL is not a screen.
 */
async function showChainsOf(person = HUSSAM, suffix = '') {
  mount(`?person=${person.id}${suffix}`)
  const [box] = screen.queryAllByRole('textbox')
  if (box) {
    fireEvent.change(box, { target: { value: person.master_job_number } })
    fireEvent.keyDown(box, { key: 'Enter', code: 'Enter' })
  }
  await waitFor(() =>
    expect(
      callsTo('GET', IDENTIFIERS(person.id)).length,
      `E-4 never asked for GET /api/persons/${person.id}/identifiers — the badge map is ` +
        'still built from EMPLOYEES × DEVICES at module load',
    ).toBeGreaterThan(0),
  )
}

/**
 * The screen carries two tables and they answer different questions, so every lookup
 * below says which one it means. The card titles are the approved layout's own
 * (PD-6: wired in place, never rewritten) and the KPI tile that repeats one of the
 * words is excluded by requiring a table inside.
 */
function tableCard(title: RegExp, hint: string): HTMLElement {
  const found = screen
    .queryAllByText(title)
    .map((node) => node.closest('.card'))
    .find((card): card is HTMLElement => !!card && !!card.querySelector('table'))
  if (!found) throw new Error(hint)
  return found
}

const chainsCard = () =>
  tableCard(
    /خريطة البطاقات/,
    'the badge-map card is gone from E-4 — the screen is approved UI and is wired in place',
  )

const queueCard = () =>
  tableCard(
    /بطاقات غير محلولة/,
    'the unresolved-badges card is gone from E-4 — the screen is approved UI and is wired in place',
  )

function rowsIn(card: HTMLElement): HTMLElement[] {
  return within(card).queryAllByRole('row')
}

/**
 * A chain row, located by the element whose own text IS the value — which is also how
 * DS-51 wants it rendered, as a `<Code>` of its own — and, because the same digits are
 * two different chains on two different devices, optionally by its scope. That the
 * caller has to pass a scope to name a row is the rule this screen exists to keep.
 */
function chainRow(value: string, scope?: string): HTMLElement {
  const hits = within(chainsCard())
    .queryAllByText(value)
    .map((node) => node.closest('tr'))
    .filter((row): row is HTMLTableRowElement => !!row)
  const found =
    scope === undefined ? hits : hits.filter((row) => (row.textContent ?? '').includes(scope))
  if (found.length === 0) {
    throw new Error(
      `E-4 shows no chain for «${value}»${scope ? ` scoped to ${scope}` : ''} — the ` +
        'identifier table is not reading GET /api/persons/{id}/identifiers',
    )
  }
  if (found.length > 1 && scope !== undefined) {
    throw new Error(`«${value}» scoped to ${scope} matches ${found.length} rows`)
  }
  return found[0]!
}

/** A queue row, located by the raw badge the device reported. */
function queueRow(badge: string): HTMLElement {
  const found = within(queueCard())
    .queryAllByText(badge)
    .map((node) => node.closest('tr'))
    .find((row): row is HTMLTableRowElement => !!row)
  if (!found) {
    throw new Error(
      `E-4 shows no unresolved sighting for badge ${badge} — the queue is not reading ` +
        'GET /api/identity/unresolved-badges',
    )
  }
  return found
}

/** The open dialog, whichever primitive was used: `Modal` and `Drawer` share the overlay. */
function dialog(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[role="dialog"], .fixed.inset-0.z-50')
  if (!el) throw new Error('no dialog is open')
  return el
}

/**
 * A form field, by its label first and its input type second. The label is the
 * contract (`a16.spec.tsx` pins its forms the same way); the type fallback is there so
 * a native date input, which has no `textbox` role, is still reachable.
 */
function field(scope: HTMLElement, label: RegExp, hint: string, type?: string): HTMLElement {
  const [byLabel] = within(scope).queryAllByLabelText(label)
  if (byLabel) return byLabel
  const [byPlaceholder] = within(scope).queryAllByPlaceholderText(label)
  if (byPlaceholder) return byPlaceholder
  if (type) {
    const [byType] = Array.from(scope.querySelectorAll<HTMLElement>(`input[type="${type}"]`))
    if (byType) return byType
  }
  throw new Error(hint)
}

/** A row-level action, by its accessible name — `IconButton` carries it on `title`. */
function actionOn(row: HTMLElement, name: RegExp, hint: string): HTMLElement {
  const [control] = within(row).queryAllByRole('button', { name })
  if (!control) throw new Error(hint)
  return control
}

function confirmDialog() {
  const [control] = within(dialog()).queryAllByRole('button', { name: /تأكيد/ })
  if (!control) throw new Error('the dialog offers no «تأكيد» — nothing can be submitted')
  fireEvent.click(control)
}

/** Type a job number into the picker's search box and let the server answer. */
function searchPicker(jobNumber: string) {
  const box = field(
    dialog(),
    /رقم وظيفي|بحث/,
    'the person picker offers no job-number search — spec §5 says the map action opens ' +
      'one, and a picker that lists «مرشحون من نفس الموقع» cannot find a man who was ' +
      'punching at a site he does not hold a contract at',
  )
  fireEvent.change(box, { target: { value: jobNumber } })
  fireEvent.keyDown(box, { key: 'Enter', code: 'Enter' })
}

/** Select a candidate out of whatever the picker renders him as. */
function chooseCandidate(person: { master_job_number: string }) {
  const [hit] = within(dialog()).queryAllByText(person.master_job_number)
  if (!hit) {
    throw new Error(
      `the picker never offered ${person.master_job_number} — it is not showing what ` +
        'GET /api/persons?q= returned',
    )
  }
  const option = hit.closest('label, tr, li, button, [role="option"], [role="radio"]')
  if (!option) {
    throw new Error(`${person.master_job_number} is on screen but nothing around it is selectable`)
  }
  const radio = option.querySelector('input[type="radio"], input[type="checkbox"]')
  fireEvent.click(radio ?? option)
}

/** Set the validity the human is choosing for the new chain. */
function setValidFrom(date: string) {
  const input = field(
    dialog(),
    /سريان من|من تاريخ|صالح من|الصلاحية/,
    'the map dialog offers no validity date — `mapBadgeSightingSchema` requires ' +
      '`valid_from`, and it is the human\'s choice, not the badge\'s first sighting',
    'date',
  )
  fireEvent.change(input, { target: { value: date } })
}

const MAP_ACTION = /إسناد|ربط|مطابقة/
const FOREIGN_ACTION = /شركة أخرى|خارجي/
const DISMISS_ACTION = /استبعاد|تجاهل/

function openAction(badge: string, name: RegExp, hint: string): HTMLElement {
  fireEvent.click(actionOn(queueRow(badge), name, hint))
  return dialog()
}

/** «الجهاز» is a registry select (PD-527): wait for `GET /devices` to fill it, then pick. */
async function pickDevice(modal: HTMLElement, serial: string) {
  const deviceScope = within(modal).queryByTestId(TESTIDS.e4.manualScopeDevice)
  if (deviceScope && !(deviceScope as HTMLInputElement).checked) fireEvent.click(deviceScope)
  const select = within(modal).getByLabelText('جهاز البطاقة') as HTMLSelectElement
  await waitFor(() => expect(Array.from(select.options).some((option) => option.value === serial)).toBe(true))
  fireEvent.change(select, { target: { value: serial } })
  expect(select.value).toBe(serial)
}

function openManualMapping(): HTMLElement {
  const button = screen.getByRole('button', { name: 'ربط بطاقة بموظف' })
  fireEvent.click(button)
  return dialog()
}

// ── the four parallel chains (case A1, as a screen) ─────────────────────────

describe("one man's identifier chains come from GET /api/persons/{id}/identifiers", () => {
  it('asks the API for the chains of the person the screen was opened on', async () => {
    serveSeededState()
    await showChainsOf()

    // `listIdentifiersFor` is scoped through the owning person's `legal_entity_id`, so
    // this request is also the only thing that keeps a supervisor at one site from
    // reading another site's badge map. A screen that filters a full in-memory table
    // instead has already loaded what it is not allowed to show.
    const [request] = callsTo('GET', IDENTIFIERS(HUSSAM.id))
    expect(request?.url).toBe(`/api/persons/${HUSSAM.id}/identifiers?page=1&limit=500`)
  })

  it('does not read the person file when opened by route id without a dialog', async () => {
    serveSeededState()
    mount(`?person=${HUSSAM.id}`)

    await waitFor(() =>
      expect(callsTo('GET', IDENTIFIERS(HUSSAM.id)).length).toBeGreaterThan(0),
    )
    expect(callsTo('GET', PERSON_DETAIL(HUSSAM.id)).length).toBe(0)
  })

  it('shows one row per chain per period — four kinds, and TB121 twice', async () => {
    serveSeededState()
    await showChainsOf()

    // A1: 82308 internally, TB121 on the Attarat device, BioTime 12 at the maintenance
    // site, and a statement serial. Four numbers for one man, none of them derivable
    // from another — that is what "four parallel chains" means and why there is a
    // mapping table at all.
    await waitFor(() => chainRow('82308'))
    expect(chainRow('ST-82308')).toBeTruthy()
    expect(chainRow('12', CEM.name_ar)).toBeTruthy()

    // And the same badge digits are TWO rows, because they are two periods on two
    // devices. Collapsing them to one row per kind — the obvious tidy-up — is what
    // makes last January's punches resolve to whoever holds the card today.
    expect(chainRow('TB121', ATTARAT_DEVICE)).toBeTruthy()
    expect(chainRow('TB121', CEM_DEVICE)).toBeTruthy()

    // The kind is a column the reader has to be able to read. `client_badge` and
    // `biotime_id` are column names in a Postgres table, not Arabic.
    for (const kind of ['internal_reference', 'client_badge', 'biotime_id', 'statement_serial']) {
      expect(
        screen.queryAllByText(new RegExp(kind)),
        `«${kind}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }
  })

  it('names the scope beside every value, and invents none where there is none', async () => {
    serveSeededState()
    await showChainsOf()

    // A badge number is unique within `(kind, scope, period)` and never globally
    // (0103's own comment on `person_identifier_one_live_owner`). «TB121» with no
    // device beside it is a string that identifies nobody, and «12» with no site
    // beside it is a BioTime enrolment number in a space that overlaps job numbers.
    const attarat = await waitFor(() => chainRow('TB121', ATTARAT_DEVICE))
    expect(attarat.textContent).toContain(ATTARAT_DEVICE)

    // `scope_site_id` is an OPAQUE id on the wire — the seed derives it with
    // `seedId('site', 'CEM')` — so the screen has to resolve it through GET /api/sites
    // to say anything at all. Printing the id is printing a hash at a payroll clerk.
    const biotime = chainRow('12', CEM.name_ar)
    expect(biotime.textContent).not.toContain(CEM.id)

    // The internal reference is scoped to nothing: it is the man's number everywhere,
    // which is exactly what `internal_reference` means. Filling that cell with the
    // site he happens to work at today changes what the number claims.
    const internal = chainRow('82308')
    expect(
      internal.textContent,
      'the company-wide chain has been given a device scope it does not have',
    ).not.toContain(ATTARAT_DEVICE)
    expect(internal.textContent).not.toContain(CEM_DEVICE)
    expect(internal.textContent ?? '').not.toMatch(/null|undefined/)
  })

  it('renders each chain\'s validity period, and says «مستمر» rather than leaving it blank', async () => {
    serveSeededState()
    await showChainsOf()

    // The closed period states when it closed. `[from, to)` is half-open, so the row
    // that ends 2026-05-01 and the row that starts 2026-05-01 do not overlap for a
    // single day — and a screen that hides the closed row cannot show that.
    const closed = await waitFor(() => chainRow('TB121', CEM_DEVICE))
    expect(closed.textContent).toContain('01/01/2024')
    expect(closed.textContent).toContain('01/05/2026')

    // `valid_to: null` is open-ended, not missing. An empty cell reads as data nobody
    // entered; «مستمر» is the answer to «until when does this badge resolve to him».
    const live = chainRow('TB121', ATTARAT_DEVICE)
    expect(within(live).getByText('مستمر')).toBeTruthy()
  })

  it('reads existing mappings as employee → value → type → scope → validity', async () => {
    serveSeededState()
    await showChainsOf()

    const row = await waitFor(() => chainRow('TB121', ATTARAT_DEVICE))
    expect(row.textContent).toContain(HUSSAM.name_ar)
    expect(row.textContent).toContain(HUSSAM.master_job_number)
    expect(row.textContent).toContain('بطاقة دخول تابعة للعميل')
    expect(row.textContent).toContain(ATTARAT_DEVICE)
    expect(row.textContent).toContain('01/05/2026')
    expect(row.textContent).toContain('مستمر')
  })

  it('renders every identifier value as the exact Latin string the server sent', async () => {
    serveSeededState()
    await showChainsOf()

    // DS-11 / DS-51: a badge, a job number and a BioTime id are all monospace and
    // LTR-isolated inside the Arabic page. `.num` is what carries that, whether it
    // lands on the `<Code>` span or on the numeric cell around it.
    const [badge] = await waitFor(() => {
      const found = screen.getAllByText('TB121')
      if (found.length === 0) throw new Error('TB121 is not on screen')
      return found
    })
    expect(badge?.closest('.num'), 'the badge value is not rendering through .num').toBeTruthy()

    // `value` is TEXT in the schema and a string on the wire, for every kind. BioTime
    // ids run 8–68 and a screen that treats «12» as a number renders it through a
    // formatter that will one day produce «12.00» — or worse, sorts a badge series
    // numerically and loses the leading zero the client's card printer put there.
    const [biotime] = screen.getAllByText('12')
    expect(biotime?.closest('.num')).toBeTruthy()
    expect(screen.queryAllByText('12.00')).toHaveLength(0)
  })

  it('renders a masked value exactly as sent, and keeps the row readable around it', async () => {
    // PD-26: a masked field is the literal `'•••'`, never `null` — a null still tells
    // the client the field exists and lets it branch on the absence.
    //
    // Field visibility on identifier VALUES is not landed (`mapIdentifierRow` passes
    // `value` straight through today), so this is an assertion about the CLIENT: the
    // value column renders the string it was given and has no second source for that
    // datum. The second source is the thing to be afraid of here — the prototype has
    // `EMPLOYEES` in module scope, and a wired screen that kept the fallback would
    // print the raw national id next to the server's «•••» and call it a fallback.
    serveSeededState()
    serve('GET', IDENTIFIERS(HUSSAM.id), {
      body: chainsList([...CHAINS, { ...CHAIN_STATEMENT, id: '01IDENT000000000NATIONALID', kind: 'national_id', value: '•••' }]),
    })
    await showChainsOf()

    const masked = await waitFor(() => chainRow('•••'))
    expect(within(masked).getByText('•••')).toBeTruthy()

    // A masked value must not blank the rest of the row: the reader still has to know
    // WHICH chain he is not allowed to see, and from when.
    expect(masked.textContent).toContain('01/05/2026')

    // Jordanian national ids in this system are ten digits beginning 97
    // (`packages/seed-data`). Not one of them was sent to this page.
    expect(pageText(), 'a ten-digit national id is on screen and nothing sent one').not.toMatch(
      /\b97\d{8}\b/,
    )
  })

  it('has no trace of the prototype fixture left in it', async () => {
    serveSeededState()
    await showChainsOf()

    // `CONFLICT_BADGE` 3050 on `CEM-DEV-01` is a screen-local demonstration: two
    // module-level rows invented in `E04IdMapping.tsx` to show what an overlapping
    // validity looks like. Once the screen is wired, an ambiguity is a fact the server
    // reports (`resolve()` → `ambiguous_badge`, §2.1) about real rows — and a
    // hardcoded one sitting beside it is a permanent red alert about nobody, which is
    // how a real one stops being read.
    expect(
      screen.queryAllByText('3050'),
      'the prototype\'s invented conflict pair is still on screen — the screen is reading ALL_ROWS',
    ).toHaveLength(0)

    // CONVENTIONS §6: a wired screen DELETES its fake-data fallback rather than
    // commenting it out. `buildBadgeRows()` walks all 240 seeded employees and their
    // badges; the server sent five rows for one man, plus a header and a footer.
    expect(
      rowsIn(chainsCard()).length,
      'the badge map is still rendering the whole seeded population',
    ).toBeLessThan(12)
  })

  it('finds a man by NAME from the toolbar, and makes the human choose between namesakes', async () => {
    // Case A5 again: a name finds people but is not a key (INV-8). Two «سامي العموش»
    // come back; neither is picked for the operator, each is offered with its job
    // number, and the chains asked for are the chosen man's — by id.
    serveSeededState()
    serve('GET', PERSON_SEARCH, { body: listOf([personRow(SAMI_A), personRow(SAMI_B)]) })
    serve('GET', IDENTIFIERS(SAMI_B.id), { body: chainsList([]) })
    mount()

    const box = screen.getByLabelText('بحث برقم وظيفي أو اسم')
    fireEvent.change(box, { target: { value: 'سامي' } })
    fireEvent.keyDown(box, { key: 'Enter', code: 'Enter' })

    const choice = await waitFor(() => screen.getByLabelText('اختيار الموظف من نتائج البحث'))
    expect(paramsOf(callsTo('GET', PERSON_SEARCH).at(-1)?.url ?? '').get('q')).toBe('سامي')
    expect(within(choice).getByText(`${SAMI_A.name_ar} — ${SAMI_A.master_job_number}`)).toBeTruthy()
    expect(within(choice).getByText(`${SAMI_B.name_ar} — ${SAMI_B.master_job_number}`)).toBeTruthy()
    expect(callsTo('GET', IDENTIFIERS(SAMI_A.id))).toHaveLength(0)
    expect(callsTo('GET', IDENTIFIERS(SAMI_B.id))).toHaveLength(0)

    fireEvent.change(choice, { target: { value: SAMI_B.id } })
    await waitFor(() => expect(callsTo('GET', IDENTIFIERS(SAMI_B.id)).length).toBeGreaterThan(0))
    expect(callsTo('GET', IDENTIFIERS(SAMI_A.id))).toHaveLength(0)
  })
})

// ── the unresolved queue (gate.md §3.4, INV-9) ──────────────────────────────

describe('the unresolved-badge queue comes from GET /api/identity/unresolved-badges', () => {
  it('asks for the OPEN queue and renders what came back, site names included', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', UNRESOLVED).length,
        'E-4 never asked for GET /api/identity/unresolved-badges — it is still reading ' +
          'UNRESOLVED_BADGES from packages/seed-data',
      ).toBeGreaterThan(0),
    )

    // Only an open sighting can be acted on; a resolved one is a record, not a queue
    // item (`PgUnresolvedBadgeService.assertOpen`). A queue that asks for everything
    // and filters in the browser shows a page of March's dismissals and a footer count
    // that means something else again.
    const [first] = callsTo('GET', UNRESOLVED)
    expect(
      paramsOf(first?.url ?? '').get('status'),
      'the queue did not ask the server for the open sightings',
    ).toBe('open')

    // The sixth row is the tell: `UNRESOLVED_BADGES` has exactly five.
    const row = await waitFor(() => queueRow('8814'))
    expect(row.textContent).toContain('TAD-DEV-01')

    // `site_id` is an opaque id and `siteById()` — the prototype's own helper —
    // answers `SITES[0]` for anything it does not recognise. A wired screen that kept
    // that call labels every sighting سمنترا, which is a plausible-looking lie about
    // where a man was standing.
    const jpmc = queueRow('7741')
    expect(jpmc.textContent).toContain(JPMC.name_ar)
    expect(jpmc.textContent, 'the site name is the siteById() fallback, not this row\'s site').not.toContain(
      CEM.name_ar,
    )
  })

  it('states the size of the whole queue, not the size of the page (INV-9)', async () => {
    // The endpoint pages at 50 (`PgUnresolvedBadgeService.PAGE_SIZE`) and counts over
    // the whole filtered set (`listSightingRows`: "INV-9: over the whole filtered set,
    // never the page"). Sixty-three badges are waiting; fifty are on screen.
    const page = Array.from({ length: 50 }, (_, i) =>
      sighting(String(9000 + i), 'JPMC-DEV-01', JPMC, 50 - i, {
        first: '2026-08-02T03:00:00.000Z',
        last: '2026-08-26T03:00:00.000Z',
      }),
    )
    serveSeededState()
    serve('GET', UNRESOLVED, { body: listOf(page, 63) })
    mount()

    await waitFor(() => queueRow('9000'))

    // Both count phrasings in the design system — `RowCount`'s «محسوب عن N …» and
    // `DataTable`'s footer «الإجمالي عن N …» — are primitives this task may not edit,
    // so one of them must be fed the server's number. A total that does not say what
    // it counted is how 42,368 JOD went missing behind a SUBTOTAL over a filtered
    // range (case L2); here it is how thirteen men keep punching into nothing while
    // the screen says the queue is handled.
    expect(pageText(), 'the queue states a count that is not the server\'s total_row_count').toMatch(
      /(محسوب عن|الإجمالي عن) 63/,
    )
    expect(pageText()).not.toMatch(/(محسوب عن|الإجمالي عن) 50/)

    // The KPI tile is the number anybody actually reads. It counts the queue.
    const tile = screen.getAllByText('بطاقات غير محلولة')[0]?.closest('.card')
    expect(tile, 'the unresolved-badges KPI tile is gone').toBeTruthy()
    expect(within(tile as HTMLElement).getByText('63')).toBeTruthy()
  })

  it('keeps the order the server sent — worst first', async () => {
    serveSeededState()
    mount()

    await waitFor(() => queueRow('4408'))

    // `ORDER BY punch_count DESC` is a decision the server makes over the whole set:
    // the badge with sixty-three punches behind it is the one costing somebody money
    // right now. Re-sorting in the browser sorts the PAGE, so on a queue of 63 the
    // worst offender can be re-sorted off the top of a list he is not even on.
    const expected = ['4408', '7741', '7802', '6120', '9013', '8814']
    const order = rowsIn(queueCard())
      .map((row) =>
        expected.find((badge) =>
          Array.from(row.querySelectorAll('td')).some(
            (cell) => (cell.textContent ?? '').trim() === badge,
          ),
        ),
      )
      .filter((badge): badge is string => !!badge)
    expect(order, 'the queue is not in the order the server sent').toEqual(expected)
  })

  it('filters by site through the server, as site_id', async () => {
    serveSeededState()
    mount()
    await waitFor(() => queueRow('7741'))

    const before = calls.length
    const [siteSelect] = screen.getAllByRole('combobox')
    // Picked the way an operator picks it — by the site's name — so the test says
    // nothing about how the option is keyed and everything about what is sent.
    const option = within(siteSelect!).getByRole('option', {
      name: JPMC.name_ar,
    }) as HTMLOptionElement
    fireEvent.change(siteSelect!, { target: { value: option.value } })

    // spec §4's table writes the parameter `?site=`; the landed contract is
    // `site_id` (`unresolvedBadgeListQuerySchema`, and `UnresolvedBadgeController.list`
    // reads `query['site_id']`). The difference is not cosmetic: an unrecognised
    // parameter is dropped silently, so `?site=JPMC` returns the WHOLE queue and the
    // screen renders it under a filter chip that says الفوسفات.
    const [filtered] = await waitFor(() => {
      const requests = callsTo('GET', UNRESOLVED, before)
      if (requests.length === 0) throw new Error('changing the site filter re-asked nothing')
      return requests
    })
    const params = paramsOf(filtered?.url ?? '')
    expect(
      params.get('site_id'),
      'the site filter was not sent as site_id, or was sent as the site CODE — the ' +
        'server compares it to `unresolved_badge_sighting.site_id`, an opaque id',
    ).toBe(JPMC.id)
    expect(params.get('site'), 'the filter was sent as `site`, which the API ignores').toBeNull()
  })

  it('renders the sighting timestamps as dates, not the raw wire instant', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => queueRow('7741'))

    // `first_seen_at` is a UTC ISO instant (`mapSighting`'s `toIso`), and business
    // dates are computed in Asia/Amman (CONVENTIONS §3). The prototype's fixture is an
    // Amman wall clock with no zone at all, so the screen has never had to convert
    // one — and printing the wire string puts «2026-08-03T02:58:00.000Z» in front of a
    // clerk, an hour that is not the hour the man punched.
    expect(row.textContent, 'the raw ISO instant is being rendered').not.toMatch(/\d{4}-\d{2}-\d{2}T/)
    expect(row.textContent).toMatch(/\d{2}\/\d{2}\/2026/)
  })

  it('focuses the requested badge on its requested device, highlights it, and can clear the focus', async () => {
    const sameBadgeOnAnotherDevice = {
      ...S_7741,
      id: '01SIGHTING7741OTHERDEVICE',
      device_serial: CEM_DEVICE,
      site_id: CEM.id,
    }
    serveSeededState()
    serve('GET', UNRESOLVED, () => ({ body: listOf([S_7741, sameBadgeOnAnotherDevice]) }))
    mount(`?badge=${S_7741.raw_badge}&device=${S_7741.device_serial}`)

    const row = await waitFor(() => queueRow(S_7741.raw_badge))
    expect(row.textContent).toContain(S_7741.device_serial)
    expect(row.textContent).not.toContain(CEM_DEVICE)
    expect(row.className).toContain('bg-amber')
    expect(screen.getByText(/تم التركيز على البطاقة/)).toBeTruthy()

    const focusedRequest = callsTo('GET', UNRESOLVED).find((call) => {
      const params = paramsOf(call.url)
      return params.get('status') === 'all'
    })
    expect(paramsOf(focusedRequest?.url ?? '').get('raw_badge')).toBe(S_7741.raw_badge)
    expect(paramsOf(focusedRequest?.url ?? '').get('device_serial')).toBe(S_7741.device_serial)
    expect(rowsIn(queueCard()).filter((candidate) => (candidate.textContent ?? '').includes('7741'))).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'عرض الطابور كاملاً' }))
    await waitFor(() => {
      const requests = callsTo('GET', UNRESOLVED)
      const cleared = requests.find((call) => paramsOf(call.url).get('status') === 'open' && !paramsOf(call.url).get('raw_badge'))
      if (!cleared) throw new Error('clearing the badge focus did not reload the open queue')
      expect(rowsIn(queueCard()).filter((candidate) => (candidate.textContent ?? '').includes('7741'))).toHaveLength(2)
    })
  })

  it('explains when the focused sighting is missing instead of leaving an empty queue unexplained', async () => {
    serveSeededState()
    serve('GET', UNRESOLVED, { body: listOf([]) })
    mount('?badge=NOT-THERE&device=JPMC-DEV-02')

    await waitFor(() =>
      expect(screen.getByText('لا توجد بطاقة غير محلولة بهذا الرقم على هذا الجهاز.')).toBeTruthy(),
    )
  })
})

// ── mapping a badge to a person (gate.md §3.4) ──────────────────────────────

describe('mapping an unresolved badge to a person', () => {
  const OPEN_MAP_HINT =
    'the queue row offers no map action — gate.md §3.4 walks «map 7741 on JPMC-DEV-02 to a person»'

  it('searches for the person by JOB NUMBER', async () => {
    serveSeededState()
    mount()
    await waitFor(() => queueRow('7741'))

    const before = calls.length
    openAction('7741', MAP_ACTION, OPEN_MAP_HINT)
    searchPicker(HUSSAM.master_job_number)

    // The job number is the key a human has in his hand: it is on the memo, on the
    // gate list and on the man's own card. The name is not a key (INV-8) — the
    // prototype's picker offers «مرشحون من نفس الموقع», the first five employees whose
    // seeded site matches, which is not a search at all and cannot find the man whose
    // badge was read at a site he does not hold a contract at (case A4).
    const [search] = await waitFor(() => {
      const requests = callsTo('GET', PERSON_SEARCH, before)
      if (requests.length === 0) throw new Error('the picker searched nothing')
      return requests
    })
    expect(paramsOf(search?.url ?? '').get('q')).toBe(HUSSAM.master_job_number)
  })

  it('tells two men with the identical name apart, and posts the id', async () => {
    // Case A5: «سامي العموش» twice, distinct job numbers, distinct national ids. The
    // second row was invisible to the previous vendor's totals and الدوام read the
    // wrong man's hours off it.
    serveSeededState()
    serve('GET', PERSON_SEARCH, { body: listOf([personRow(SAMI_A), personRow(SAMI_B)]) })
    serve('POST', new RegExp(`^/api/identity/unresolved-badges/${S_7741.id}/map$`), {
      body: { ...S_7741, status: 'mapped', resolved_person_id: SAMI_B.id },
    })
    mount()
    await waitFor(() => queueRow('7741'))

    openAction('7741', MAP_ACTION, OPEN_MAP_HINT)
    searchPicker('412')
    await waitFor(() => within(dialog()).getAllByText(SAMI_A.master_job_number))

    // Both are offered, and each is distinguishable — a picker that shows two
    // identical lines makes the operator guess, and the guess is silent.
    expect(within(dialog()).getAllByText(SAMI_A.name_ar).length).toBeGreaterThan(1)
    expect(within(dialog()).getAllByText(SAMI_B.master_job_number).length).toBeGreaterThan(0)

    chooseCandidate(SAMI_B)
    setValidFrom('2026-09-03')
    confirmDialog()

    const [posted] = await waitFor(() => {
      const requests = callsTo('POST', /\/map$/)
      if (requests.length === 0) throw new Error('confirming the map sent nothing')
      return requests
    })
    // The id, never the job number and never the name. `mapBadgeSightingSchema` takes
    // `person_id`, and the whole of INV-8 is that the join is on the id.
    const body = bodyOf(posted?.init ?? {})
    expect(body['person_id'], 'the map posted something other than the chosen person\'s id').toBe(
      SAMI_B.id,
    )
    expect(body['person_id']).not.toBe(SAMI_B.master_job_number)
    expect(JSON.stringify(body)).not.toContain(SAMI_B.name_ar)
  })

  it('defaults to a site-wide mapping and posts the scope with an Idempotency-Key', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/identity/unresolved-badges/${S_7741.id}/map$`), {
      body: { ...S_7741, status: 'mapped', resolved_person_id: HUSSAM.id },
    })
    mount()
    await waitFor(() => queueRow('7741'))

    openAction('7741', MAP_ACTION, OPEN_MAP_HINT)
    expect((within(dialog()).getByTestId(TESTIDS.e4.mapScopeSite) as HTMLInputElement).checked).toBe(true)
    searchPicker(HUSSAM.master_job_number)
    await waitFor(() => within(dialog()).getAllByText(HUSSAM.master_job_number))
    chooseCandidate(HUSSAM)
    setValidFrom('2026-09-03')
    confirmDialog()

    const [posted] = await waitFor(() => {
      const requests = callsTo('POST', /\/map$/)
      if (requests.length === 0) throw new Error('confirming the map sent nothing')
      return requests
    })
    // The badge is identified by the SIGHTING, not by its digits: the same digits are
    // a different sighting on a different device, and that is the case the whole
    // scoping design exists for.
    expect(posted?.url).toBe(`/api/identity/unresolved-badges/${S_7741.id}/map`)
    // A double-click on a slow connection must not open two chains for one man on one
    // device — which is exactly the live-duplicate the 0103 exclusion constraint would
    // then refuse, leaving a 409 the operator cannot explain.
    expect(headerOf(posted?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
    expect(Object.keys(bodyOf(posted?.init ?? {})).sort()).toEqual(['person_id', 'scope', 'valid_from'])
    expect(bodyOf(posted?.init ?? {}).scope).toBe('site')
  })

  it('lets the operator deliberately choose the device-only exception', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/identity/unresolved-badges/${S_7741.id}/map$`), {
      body: { ...S_7741, status: 'mapped', resolved_person_id: HUSSAM.id },
    })
    mount()
    await waitFor(() => queueRow('7741'))
    openAction('7741', MAP_ACTION, OPEN_MAP_HINT)
    fireEvent.click(within(dialog()).getByTestId(TESTIDS.e4.mapScopeDevice))
    searchPicker(HUSSAM.master_job_number)
    await waitFor(() => within(dialog()).getAllByText(HUSSAM.master_job_number))
    chooseCandidate(HUSSAM)
    setValidFrom('2026-09-03')
    confirmDialog()

    const [posted] = await waitFor(() => {
      const requests = callsTo('POST', /\/map$/)
      if (requests.length === 0) throw new Error('confirming the map sent nothing')
      return requests
    })
    expect(bodyOf(posted?.init ?? {}).scope).toBe('device')
  })

  it('carries the validity the human chose, never the badge\'s first sighting', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/identity/unresolved-badges/${S_7741.id}/map$`), {
      body: { ...S_7741, status: 'mapped', resolved_person_id: HUSSAM.id },
    })
    mount()
    await waitFor(() => queueRow('7741'))

    openAction('7741', MAP_ACTION, OPEN_MAP_HINT)
    searchPicker(HUSSAM.master_job_number)
    await waitFor(() => within(dialog()).getAllByText(HUSSAM.master_job_number))
    chooseCandidate(HUSSAM)
    setValidFrom('2026-09-03')
    confirmDialog()

    const [posted] = await waitFor(() => {
      const requests = callsTo('POST', /\/map$/)
      if (requests.length === 0) throw new Error('confirming the map sent nothing')
      return requests
    })
    const body = bodyOf(posted?.init ?? {})
    // `mapBadgeSightingSchema`'s own comment, and `gates/p1/identity-resolution.spec.ts`:
    // a badge handed over last Tuesday must not silently claim the punches of the man
    // who carried it before. Back-dating the chain to `first_seen_at` is a one-line
    // convenience that pays 41 punches to the wrong man.
    expect(body['valid_from'], 'the map carried a date the human never chose').toBe('2026-09-03')
    expect(body['valid_from']).not.toBe('2026-08-03')
    expect(String(body['valid_from'])).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('drops the badge out of the open queue and shows it on the man\'s chains', async () => {
    // gate.md §3.4, end to end: "map 7741 on JPMC-DEV-02 to a person with validity from
    // today → it disappears from open and appears on the person's identifiers".
    let mapped = false
    const NEW_CHAIN: ApiIdentifier = {
      id: '01IDENT00000000000MAPPED01',
      person_id: HUSSAM.id,
      kind: 'client_badge',
      value: '7741',
      scope_device_serial: null,
      scope_site_id: JPMC.id,
      valid_from: '2026-09-03',
      valid_to: null,
      source: 'unresolved_badge_map',
      created_at: '2026-09-03T07:00:00.000Z',
    }

    serveSeededState()
    serve('GET', UNRESOLVED, () => ({
      body: listOf(mapped ? OPEN_QUEUE.filter((row) => row.id !== S_7741.id) : OPEN_QUEUE),
    }))
    serve('GET', IDENTIFIERS(HUSSAM.id), () => ({ body: mapped ? chainsList([...CHAINS, NEW_CHAIN]) : chainsList() }))
    serve('POST', new RegExp(`^/api/identity/unresolved-badges/${S_7741.id}/map$`), () => {
      mapped = true
      return { body: { ...S_7741, status: 'mapped', resolved_person_id: HUSSAM.id, reprocess: REPROCESSED } }
    })

    await showChainsOf()
    await waitFor(() => queueRow('7741'))

    openAction('7741', MAP_ACTION, OPEN_MAP_HINT)
    searchPicker(HUSSAM.master_job_number)
    await waitFor(() => within(dialog()).getAllByText(HUSSAM.master_job_number))
    chooseCandidate(HUSSAM)
    setValidFrom('2026-09-03')
    confirmDialog()

    // Both lists are re-read from the server rather than patched in place. The queue
    // is shared — two clerks work it at once — and a row spliced out of local state is
    // a row the other clerk is still about to map to somebody else.
    await waitFor(() =>
      expect(
        () => queueRow('7741'),
        'the mapped badge is still in the open queue',
      ).toThrow(),
    )
    const chain = await waitFor(() => chainRow('7741', JPMC.name_ar))
    // Scoped to the SIGHTING's site by default, from the
    // date that was chosen, and it says so on the row.
    expect(chain.textContent).toContain('03/09/2026')
    expect(within(chain).getByText('مستمر')).toBeTruthy()
    // The server re-resolved the badge's quarantined punches the moment the mapping
    // committed: the operator is told so, and is never sent to T-5 (which HR cannot open).
    expect(screen.getByText('رُبطت البطاقة 7741')).toBeTruthy()
    expect(screen.getByText(/نُسبت 2 بصمة محجوزة لهذا الموظف تلقائياً/)).toBeTruthy()
    expect(screen.getByText(/لا حاجة لإعادة تشغيل أي دفعة/)).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'وحدة استيراد البصمة' })).toBeNull()
  })

  it.each([
    ['cannot open T-5', [], null],
    ['can open T-5', ['attendance.import.run'], '/attendance/import'],
  ] as const)('a batch the server could not reprocess is named — and an account that %s is told what to do', async (_label, permissions, href) => {
    serveSeededState()
    serveMe([...permissions])
    serve('POST', new RegExp(`^/api/identity/unresolved-badges/${S_7741.id}/map$`), {
      body: {
        ...S_7741,
        status: 'mapped',
        resolved_person_id: HUSSAM.id,
        reprocess: { punches_resolved: 0, batches_reprocessed: [], batches_pending: ['01IMPORTBUSY00000000000001'] },
      },
    })
    await showChainsOf()
    await waitFor(() => queueRow('7741'))
    if (href) await waitFor(() => expect(callsTo('GET', /\/api\/auth\/me/).length).toBeGreaterThan(0))

    openAction('7741', MAP_ACTION, OPEN_MAP_HINT)
    searchPicker(HUSSAM.master_job_number)
    await waitFor(() => within(dialog()).getAllByText(HUSSAM.master_job_number))
    chooseCandidate(HUSSAM)
    setValidFrom('2026-09-03')
    confirmDialog()

    await waitFor(() => expect(screen.getByText(/دفعة واحدة لم/)).toBeTruthy())
    if (href) {
      await waitFor(() => expect(screen.getByRole('link', { name: 'وحدة استيراد البصمة' }).getAttribute('href')).toBe(href))
    } else {
      expect(screen.getByText(/اطلب من مدير الموقع إعادة تشغيلها/)).toBeTruthy()
      expect(screen.queryByRole('link', { name: 'وحدة استيراد البصمة' })).toBeNull()
    }
  })

  it('keeps the badge in the queue and shows the API\'s message when the map is refused', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/identity/unresolved-badges/${S_7741.id}/map$`), {
      status: 422,
      body: DRAFT_PERSON_REFUSAL,
    })
    mount()
    await waitFor(() => queueRow('7741'))

    openAction('7741', MAP_ACTION, OPEN_MAP_HINT)
    searchPicker(HUSSAM.master_job_number)
    await waitFor(() => within(dialog()).getAllByText(HUSSAM.master_job_number))
    chooseCandidate(HUSSAM)
    setValidFrom('2026-09-03')
    confirmDialog()

    // FR-EMP-8: a draft person has not been approved by anybody, and giving him a
    // badge would be the machine deciding a quarantined punch belongs to a man nobody
    // has accepted. The screen cannot pre-empt this — the picker's row said `active`
    // when the page loaded — so what it owes the operator is the server's own words.
    await waitFor(() =>
      expect(
        screen.getAllByText(DRAFT_PERSON_REFUSAL.message_ar).length,
        'the 422 came back and the operator was not told what it said',
      ).toBeGreaterThan(0),
    )

    // The evidence survives the refusal. A sighting that vanishes optimistically is 41
    // punches nobody will ever look at again.
    expect(queueRow('7741')).toBeTruthy()
    expect(screen.queryByText('رُبطت البطاقة 7741'), 'a refused map sends nobody to rerun anything').toBeNull()
  })
})

// ── pre-import mapping (Part B) ────────────────────────────────────────────

describe('adding a mapping before an import', () => {
  it('defaults to site-wide and posts the selected site with the badge mapping', async () => {
    serveSeededState()
    serve('POST', IDENTIFIERS(HUSSAM.id), () => ({
      body: {
        ...CHAIN_BADGE_ATTARAT,
        scope_device_serial: null,
        scope_site_id: CEM.id,
        value: 'PRE-IMPORT-SITE-7741',
        valid_from: '2026-09-23',
        reprocess: { punches_resolved: 0, batches_reprocessed: [], batches_pending: [] },
      },
    }))
    await showChainsOf()

    const modal = openManualMapping()
    fireEvent.change(within(modal).getByLabelText('قيمة البطاقة أو معرّف البصمة'), { target: { value: 'PRE-IMPORT-SITE-7741' } })
    expect((within(modal).getByTestId(TESTIDS.e4.manualScopeSite) as HTMLInputElement).checked).toBe(true)
    fireEvent.change(within(modal).getByLabelText('موقع بطاقة العميل'), { target: { value: CEM.id } })
    fireEvent.change(within(modal).getByLabelText('سريان من للربط الجديد'), { target: { value: '2026-09-23' } })
    fireEvent.click(within(modal).getByRole('button', { name: 'حفظ الربط' }))

    const [posted] = await waitFor(() => {
      const requests = callsTo('POST', IDENTIFIERS(HUSSAM.id))
      if (requests.length === 0) throw new Error('the site-wide pre-import mapping sent no POST')
      return requests
    })
    expect(bodyOf(posted?.init ?? {})).toEqual({
      kind: 'client_badge',
      value: 'PRE-IMPORT-SITE-7741',
      scope_device_serial: null,
      scope_site_id: CEM.id,
      valid_from: '2026-09-23',
      valid_to: null,
      source: 'e4_manual_mapping',
    })
  })

  it('posts an explicitly chosen device-only exception to the existing identifier route', async () => {
    serveSeededState()
    serve('POST', IDENTIFIERS(HUSSAM.id), () => ({
      body: {
        ...CHAIN_BADGE_ATTARAT,
        value: 'PRE-IMPORT-7741',
        valid_from: '2026-09-23',
        reprocess: { punches_resolved: 0, batches_reprocessed: [], batches_pending: [] },
      },
    }))
    await showChainsOf()

    const modal = openManualMapping()
    const value = within(modal).getByLabelText('قيمة البطاقة أو معرّف البصمة')
    fireEvent.change(value, { target: { value: 'PRE-IMPORT-7741' } })
    await pickDevice(modal, ATTARAT_DEVICE)
    fireEvent.change(within(modal).getByLabelText('سريان من للربط الجديد'), { target: { value: '2026-09-23' } })

    const kind = within(modal).getByLabelText('نوع المعرّف') as HTMLSelectElement
    const labels = Array.from(kind.options).map((option) => option.textContent ?? '')
    expect(labels).toEqual(['بطاقة دخول — افتراضيًا على مستوى الموقع', 'معرّف ساعة البصمة على مستوى موقع'])
    expect(labels.join(' ')).not.toMatch(/الرقم الوظيفي الموحد|internal_reference/)

    fireEvent.click(within(modal).getByRole('button', { name: 'حفظ الربط' }))
    const [posted] = await waitFor(() => {
      const requests = callsTo('POST', IDENTIFIERS(HUSSAM.id))
      if (requests.length === 0) throw new Error('the pre-import mapping sent no POST')
      return requests
    })
    expect(posted?.url).toBe(`/api/persons/${HUSSAM.id}/identifiers`)
    expect(headerOf(posted?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
    expect(bodyOf(posted?.init ?? {})).toEqual({
      kind: 'client_badge',
      value: 'PRE-IMPORT-7741',
      scope_device_serial: ATTARAT_DEVICE,
      scope_site_id: null,
      valid_from: '2026-09-23',
      valid_to: null,
      source: 'e4_manual_mapping',
    })
  })

  it('shows success guidance, refreshes the queue, and switches the chain view to the chosen employee', async () => {
    const mapping: ApiIdentifier = {
      ...CHAIN_BADGE_ATTARAT,
      id: '01IDENTPREIMPORTSAMI000001',
      person_id: SAMI_B.id,
      value: 'PRE-IMPORT-SAMI',
    }
    serveSeededState()
    serve('GET', PERSON_SEARCH, { body: listOf([personRow(SAMI_B)]) })
    serve('GET', IDENTIFIERS(SAMI_B.id), { body: chainsList([mapping]) })
    serve('POST', IDENTIFIERS(SAMI_B.id), { body: { ...mapping, reprocess: REPROCESSED } })
    // A site manager who came from T-5 (`returnTo`) can open it, so the way back is offered.
    serveMe(['attendance.import.run'])
    mount(`?returnTo=%2Fattendance%2Fimport%3Fbatch%3D01IMPORTRETURN01`)
    await waitFor(() => expect(callsTo('GET', /\/api\/auth\/me/).length).toBeGreaterThan(0))

    const modal = openManualMapping()
    const employeeSearch = within(modal).getByLabelText('بحث موظف بالاسم أو الرقم الوظيفي')
    fireEvent.change(employeeSearch, { target: { value: SAMI_B.master_job_number } })
    fireEvent.keyDown(employeeSearch, { key: 'Enter', code: 'Enter' })
    await waitFor(() => within(dialog()).getByText(SAMI_B.master_job_number))
    chooseCandidate(SAMI_B)
    fireEvent.change(within(modal).getByLabelText('قيمة البطاقة أو معرّف البصمة'), { target: { value: mapping.value } })
    await pickDevice(modal, ATTARAT_DEVICE)
    fireEvent.change(within(modal).getByLabelText('سريان من للربط الجديد'), { target: { value: '2026-09-23' } })

    const before = calls.length
    fireEvent.click(within(modal).getByRole('button', { name: 'حفظ الربط' }))

    await waitFor(() =>
      expect(screen.getByText(`رُبط المعرّف ${mapping.value} بالموظف ${SAMI_B.name_ar}`)).toBeTruthy(),
    )
    expect(screen.getByText(/أي استيراد لاحق على الجهاز ATR-DEV-01 سيُحل مباشرة لهذا الموظف/)).toBeTruthy()
    expect(screen.getByText(/نُسبت 2 بصمة محجوزة لهذا الموظف تلقائياً/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'العودة إلى الدفعة' }).getAttribute('href')).toBe('/attendance/import?batch=01IMPORTRETURN01')
    await waitFor(() =>
      expect(callsTo('GET', IDENTIFIERS(SAMI_B.id)).length).toBeGreaterThan(0),
    )
    await waitFor(() => expect(chainRow(mapping.value, ATTARAT_DEVICE).textContent).toContain(SAMI_B.name_ar))
    await waitFor(() =>
      expect(callsTo('GET', UNRESOLVED, before).length).toBeGreaterThan(0),
    )
  })

  it('shows a server conflict in the open dialog and never offers the job-number kind', async () => {
    serveSeededState()
    serve('POST', IDENTIFIERS(HUSSAM.id), {
      status: 409,
      body: {
        code: 'IdentifierConflict',
        message_ar: 'البطاقة مرتبطة بموظف آخر ضمن نفس الجهاز والفترة.',
        message_en: 'the badge is already assigned',
        details: { reason: 'overlapping_owner' },
      },
    })
    await showChainsOf()

    const modal = openManualMapping()
    fireEvent.change(within(modal).getByLabelText('قيمة البطاقة أو معرّف البصمة'), { target: { value: 'DUP-7741' } })
    await pickDevice(modal, ATTARAT_DEVICE)
    fireEvent.change(within(modal).getByLabelText('سريان من للربط الجديد'), { target: { value: '2026-09-23' } })
    fireEvent.click(within(modal).getByRole('button', { name: 'حفظ الربط' }))

    await waitFor(() => expect(screen.getAllByText('البطاقة مرتبطة بموظف آخر ضمن نفس الجهاز والفترة.').length).toBeGreaterThan(0))
    expect(dialog()).toBeTruthy()
    expect(within(dialog()).getByDisplayValue('DUP-7741')).toBeTruthy()
  })

  it.each([
    ['//evil', '%2F%2Fevil'],
    ['https://evil.example', 'https%3A%2F%2Fevil.example'],
  ])('ignores a malicious returnTo value (%s)', async (_label, encoded) => {
    serveSeededState()
    serveMe(['attendance.import.run'])
    // `reprocess: null` — the pass never ran, so the batch link is offered to this account.
    serve('POST', IDENTIFIERS(HUSSAM.id), () => ({ body: { ...CHAIN_BADGE_ATTARAT, value: 'SAFE-RETURN-TEST', reprocess: null } }))
    await showChainsOf(HUSSAM, `&returnTo=${encoded}`)
    await waitFor(() => expect(callsTo('GET', /\/api\/auth\/me/).length).toBeGreaterThan(0))

    const modal = openManualMapping()
    fireEvent.change(within(modal).getByLabelText('قيمة البطاقة أو معرّف البصمة'), { target: { value: 'SAFE-RETURN-TEST' } })
    await pickDevice(modal, ATTARAT_DEVICE)
    fireEvent.change(within(modal).getByLabelText('سريان من للربط الجديد'), { target: { value: '2026-09-23' } })
    fireEvent.click(within(modal).getByRole('button', { name: 'حفظ الربط' }))

    await waitFor(() => expect(screen.getByText('رُبط المعرّف SAFE-RETURN-TEST بالموظف حسام الزغبي')).toBeTruthy())
    expect(screen.getByRole('link', { name: 'وحدة استيراد البصمة' }).getAttribute('href')).toBe('/attendance/import')
    expect(screen.queryByRole('link', { name: 'العودة إلى الدفعة' })).toBeNull()
  })
})

// ── «الجهاز» comes from the registry, not the keyboard (PD-527) ─────────────

describe('the pre-import dialog picks the device from the registry (PD-527)', () => {
  /** Open the dialog for SAMI_B, whose live contracts are at the given sites (ids, as `search.ts` sends them). */
  async function openFor(sites: string[]) {
    serve('GET', PERSON_SEARCH, { body: listOf([{ ...personRow(SAMI_B), sites }]) })
    serve('GET', IDENTIFIERS(SAMI_B.id), { body: chainsList([]) })
    mount()
    const modal = openManualMapping()
    const employeeSearch = within(modal).getByLabelText('بحث موظف بالاسم أو الرقم الوظيفي')
    fireEvent.change(employeeSearch, { target: { value: SAMI_B.master_job_number } })
    fireEvent.keyDown(employeeSearch, { key: 'Enter', code: 'Enter' })
    await waitFor(() => within(dialog()).getByText(SAMI_B.master_job_number))
    chooseCandidate(SAMI_B)
    fireEvent.click(within(dialog()).getByTestId(TESTIDS.e4.manualScopeDevice))
    return modal
  }

  function deviceSelect(): HTMLSelectElement {
    return within(dialog()).getByLabelText('جهاز البطاقة') as HTMLSelectElement
  }

  it("offers the registry's active devices, the employee's own sites first, and never a retired one", async () => {
    serveSeededState()
    await openFor([ATR.id, CEM.id])
    await waitFor(() => expect(deviceSelect().options.length).toBeGreaterThan(1))

    const select = deviceSelect()
    expect(select.tagName).toBe('SELECT')
    const groups = Array.from(select.querySelectorAll('optgroup')).map((group) => [
      group.label,
      Array.from(group.querySelectorAll('option')).map((option) => option.value),
    ])
    expect(groups).toEqual([
      ['أجهزة مواقع الموظف', [ATTARAT_DEVICE, CEM_DEVICE]],
      [`أجهزة أخرى — ${JPMC.name_ar}`, ['JPMC-DEV-01', 'JPMC-DEV-02']],
    ])
    expect(select.textContent).toContain('بوابة العطارات · ATR-DEV-01 — البوابة الشمالية')
    expect(select.textContent).not.toContain('OLD-DEV-09')
    // Two devices at his sites: nothing is chosen for him.
    expect(select.value).toBe('')
    expect((within(dialog()).getByRole('button', { name: 'حفظ الربط' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("picks the only device at the employee's site, and the operator can still change it", async () => {
    serveSeededState()
    serve('POST', IDENTIFIERS(SAMI_B.id), () => ({ body: { ...CHAIN_BADGE_ATTARAT, person_id: SAMI_B.id, value: 'AUTO-1', reprocess: null } }))
    const modal = await openFor([ATR.id])
    await waitFor(() => expect(deviceSelect().value).toBe(ATTARAT_DEVICE))
    expect(pageText()).toContain('اختير تلقائياً: الجهاز الوحيد في موقع الموظف')

    fireEvent.change(deviceSelect(), { target: { value: CEM_DEVICE } })
    expect(deviceSelect().value).toBe(CEM_DEVICE)
    expect(pageText()).not.toContain('اختير تلقائياً')

    fireEvent.change(within(modal).getByLabelText('قيمة البطاقة أو معرّف البصمة'), { target: { value: 'AUTO-1' } })
    fireEvent.change(within(modal).getByLabelText('سريان من للربط الجديد'), { target: { value: '2026-09-23' } })
    fireEvent.click(within(modal).getByRole('button', { name: 'حفظ الربط' }))
    const [posted] = await waitFor(() => {
      const requests = callsTo('POST', IDENTIFIERS(SAMI_B.id))
      if (requests.length === 0) throw new Error('no POST')
      return requests
    })
    expect(bodyOf(posted!.init).scope_device_serial).toBe(CEM_DEVICE)
  })

  it('falls back to typing the serial when the registry cannot be read', async () => {
    serveSeededState()
    serve('GET', DEVICE_LIST, { status: 403, body: { code: 'Forbidden', message_ar: 'غير مسموح', message_en: 'forbidden' } })
    await showChainsOf()
    const modal = openManualMapping()
    fireEvent.click(within(modal).getByTestId(TESTIDS.e4.manualScopeDevice))
    await waitFor(() => expect(within(modal).getByLabelText('جهاز البطاقة').tagName).toBe('INPUT'))
    expect(pageText()).toContain('تعذّر تحميل قائمة الأجهزة')
    fireEvent.change(within(modal).getByLabelText('جهاز البطاقة'), { target: { value: ATTARAT_DEVICE } })
    fireEvent.change(within(modal).getByLabelText('قيمة البطاقة أو معرّف البصمة'), { target: { value: 'TYPED-1' } })
    fireEvent.click(within(modal).getByRole('button', { name: 'حفظ الربط' }))
    await waitFor(() => expect(callsTo('POST', IDENTIFIERS(HUSSAM.id)).length).toBe(1))
    expect(bodyOf(callsTo('POST', IDENTIFIERS(HUSSAM.id))[0]!.init).scope_device_serial).toBe(ATTARAT_DEVICE)
  })

  it('names who already holds the badge on that device, blocks the save, and leads to his chain', async () => {
    serveSeededState()
    serve('GET', DEVICE_BADGES, { body: listOf([holder(SAMI_A, 'HELD-77', '2026-06-01')], 1, { live: 1, ended: 0, by_device_serial: {} }) })
    serve('GET', IDENTIFIERS(SAMI_A.id), { body: chainsList([]) })
    await showChainsOf()
    const modal = openManualMapping()
    fireEvent.click(within(modal).getByTestId(TESTIDS.e4.manualScopeDevice))
    await waitFor(() => expect(deviceSelect().options.length).toBeGreaterThan(1))
    fireEvent.change(deviceSelect(), { target: { value: ATTARAT_DEVICE } })
    fireEvent.change(within(modal).getByLabelText('قيمة البطاقة أو معرّف البصمة'), { target: { value: ' HELD-77 ' } })
    fireEvent.change(within(modal).getByLabelText('سريان من للربط الجديد'), { target: { value: '2026-09-23' } })

    await waitFor(() => expect(pageText()).toContain('البطاقة مربوطة بموظف آخر'))
    expect(pageText()).toContain(`مربوطة بـ «${SAMI_A.name_ar}» (${SAMI_A.master_job_number}) على هذا الجهاز منذ`)
    // Asked the exact value on the exact serial — trimmed, as the POST would send it.
    const asked = callsTo('GET', DEVICE_BADGES).map((call) => paramsOf(call.url))
    expect(asked.some((q) => q.get('device') === ATTARAT_DEVICE && q.get('value') === 'HELD-77')).toBe(true)
    expect((within(modal).getByRole('button', { name: 'حفظ الربط' }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(within(modal).getByRole('button', { name: `عرض ربط «${SAMI_A.name_ar}» لإنهائه` }))
    await waitFor(() => expect(callsTo('GET', IDENTIFIERS(SAMI_A.id)).length).toBeGreaterThan(0))
    expect(document.querySelector('[role="dialog"], .fixed.inset-0.z-50')).toBeNull()
    expect(callsTo('POST', IDENTIFIERS(HUSSAM.id))).toEqual([])
  })

  it('says the mapping already exists when the holder is the same employee', async () => {
    serveSeededState()
    serve('GET', DEVICE_BADGES, { body: listOf([holder(HUSSAM, 'TB121', '2026-05-01')], 1, { live: 1, ended: 0, by_device_serial: {} }) })
    await showChainsOf()
    const modal = openManualMapping()
    fireEvent.click(within(modal).getByTestId(TESTIDS.e4.manualScopeDevice))
    await waitFor(() => expect(deviceSelect().options.length).toBeGreaterThan(1))
    fireEvent.change(deviceSelect(), { target: { value: ATTARAT_DEVICE } })
    fireEvent.change(within(modal).getByLabelText('قيمة البطاقة أو معرّف البصمة'), { target: { value: 'TB121' } })
    await waitFor(() => expect(pageText()).toContain('الربط موجود أصلاً'))
    expect(pageText()).not.toContain('البطاقة مربوطة بموظف آخر')
    expect((within(modal).getByRole('button', { name: 'حفظ الربط' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("stays quiet when the holder's period ended before the new one starts ([) ranges, like the 409)", async () => {
    serveSeededState()
    // Ended ON 2026-09-23: `[2026-06-01, 2026-09-23)` and `[2026-09-23, ∞)` do not overlap.
    serve('GET', DEVICE_BADGES, { body: listOf([holder(SAMI_A, 'HANDED-1', '2026-06-01', '2026-09-23')], 1, { live: 0, ended: 1, by_device_serial: {} }) })
    await showChainsOf()
    const modal = openManualMapping()
    fireEvent.click(within(modal).getByTestId(TESTIDS.e4.manualScopeDevice))
    await waitFor(() => expect(deviceSelect().options.length).toBeGreaterThan(1))
    fireEvent.change(deviceSelect(), { target: { value: ATTARAT_DEVICE } })
    fireEvent.change(within(modal).getByLabelText('قيمة البطاقة أو معرّف البصمة'), { target: { value: 'HANDED-1' } })
    fireEvent.change(within(modal).getByLabelText('سريان من للربط الجديد'), { target: { value: '2026-09-23' } })
    await waitFor(() => expect(callsTo('GET', DEVICE_BADGES).some((call) => paramsOf(call.url).get('value') === 'HANDED-1')).toBe(true))
    await waitFor(() => expect((within(modal).getByRole('button', { name: 'حفظ الربط' }) as HTMLButtonElement).disabled).toBe(false))
    expect(pageText()).not.toContain('البطاقة مربوطة بموظف آخر')

    // One day earlier and the periods overlap — the same row now blocks.
    fireEvent.change(within(modal).getByLabelText('سريان من للربط الجديد'), { target: { value: '2026-09-22' } })
    await waitFor(() => expect(pageText()).toContain('البطاقة مربوطة بموظف آخر'))
  })
})

// ── the other two ways a sighting ends ──────────────────────────────────────

describe('mark-foreign and dismiss', () => {
  it('marks a badge foreign with a note, and re-reads the queue', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/identity/unresolved-badges/${S_4408.id}/mark-foreign$`), {
      body: { ...S_4408, status: 'foreign_candidate' },
    })
    mount()
    await waitFor(() => queueRow('4408'))

    const before = calls.length
    openAction(
      '4408',
      FOREIGN_ACTION,
      'the queue offers no way to say a badge belongs to another company — §4 has ' +
        'POST …/mark-foreign for exactly the badge that comes back every morning',
    )
    const note = field(dialog(), /ملاحظة|سبب/, 'the mark-foreign dialog offers no note field')
    fireEvent.change(note, { target: { value: 'بطاقة مقاول الصيانة — تُقرأ على بوابتنا' } })
    confirmDialog()

    const [posted] = await waitFor(() => {
      const requests = callsTo('POST', /\/mark-foreign$/)
      if (requests.length === 0) throw new Error('mark-foreign sent nothing')
      return requests
    })
    expect(posted?.url).toBe(`/api/identity/unresolved-badges/${S_4408.id}/mark-foreign`)
    expect(headerOf(posted?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
    // `markForeignBadgeSightingSchema` is `{ note }` and nothing else: no
    // `resolved_person_id`, because this badge belongs to somebody else's payroll and
    // that column is for the man we decided it was.
    expect(Object.keys(bodyOf(posted?.init ?? {}))).toEqual(['note'])

    // The row is not deleted — it becomes `foreign_candidate` and keeps counting,
    // because the same badge will be back tomorrow and the count of how often is what
    // gets a device moved. The screen therefore re-asks rather than splicing.
    await waitFor(() =>
      expect(
        callsTo('GET', UNRESOLVED, before).length,
        'the queue was not re-read after the write',
      ).toBeGreaterThan(0),
    )
  })

  it('refuses to dismiss a sighting without a reason, before anything is sent', async () => {
    serveSeededState()
    mount()
    await waitFor(() => queueRow('7741'))

    openAction(
      '7741',
      DISMISS_ACTION,
      'the queue offers no dismiss action — §4 has POST …/dismiss, the one action that ' +
        'ends the evidence',
    )
    const reason = field(
      dialog(),
      /السبب|سبب/,
      'the dismiss dialog asks for no reason — PD-44 makes it mandatory on this action',
    )
    const [confirm] = within(dialog()).queryAllByRole('button', { name: /تأكيد/ })
    expect(confirm, 'the dismiss dialog offers no confirmation').toBeTruthy()

    // PD-44: dismissal is the one action here that ends the evidence, so the reason is
    // mandatory — «تم» on a badge that punched forty times is the kind of record that
    // is questioned a year later with nobody left to ask. Stated on the surface before
    // the attempt (DS-59's principle, and `a16.spec.tsx`'s membership form): a disabled
    // submit that says what is missing, not a 422 toast after the fact.
    expect(
      (confirm as HTMLButtonElement).disabled,
      'a sighting can be dismissed from the UI with no reason at all',
    ).toBe(true)
    fireEvent.click(confirm!)
    await waitFor(() =>
      expect(
        callsTo('POST', /\/dismiss$/),
        'a dismissal with no reason was sent to the server',
      ).toHaveLength(0),
    )

    // Three spaces satisfy `reasonText`'s `min(3)` and mean nothing. `requireReason`
    // trims FIRST and refuses them, precisely so «mandatory» means more than a
    // non-empty string; the dialog has to hold the same line or it teaches the
    // operator that a space is an answer.
    fireEvent.change(reason, { target: { value: '   ' } })
    expect(
      (confirm as HTMLButtonElement).disabled,
      'three spaces were accepted as the reason a badge was written off',
    ).toBe(true)
    fireEvent.click(confirm!)
    await waitFor(() => expect(callsTo('POST', /\/dismiss$/)).toHaveLength(0))
  })

  it('sends the reason the operator wrote, with an Idempotency-Key', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/identity/unresolved-badges/${S_9013.id}/dismiss$`), {
      body: { ...S_9013, status: 'dismissed' },
    })
    mount()
    await waitFor(() => queueRow('9013'))

    openAction('9013', DISMISS_ACTION, 'the queue offers no dismiss action')
    const reason = field(dialog(), /السبب|سبب/, 'the dismiss dialog offers no reason field')
    fireEvent.change(reason, { target: { value: 'بصمات اختبار من فنّي التركيب — لا تعود لأحد' } })
    confirmDialog()

    const [posted] = await waitFor(() => {
      const requests = callsTo('POST', /\/dismiss$/)
      if (requests.length === 0) throw new Error('dismissing sent nothing')
      return requests
    })
    const body = bodyOf(posted?.init ?? {})
    // `dismissBadgeSightingSchema` is `{ reason }` — and the reason is what the audit
    // event carries (`auditAs(..., reason)`). An empty string sent to satisfy the
    // schema puts a blank line where the answer to «why were these sixteen punches
    // written off?» is supposed to be.
    expect(typeof body['reason']).toBe('string')
    expect(String(body['reason']).trim().length).toBeGreaterThan(2)
    expect(headerOf(posted?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })
})

// ── correcting a chain's validity (PUT /identifiers/{id}) ───────────────────

describe('correcting a chain', () => {
  it('sends the validity and nothing else', async () => {
    serveSeededState()
    serve('PUT', new RegExp(`^/api/identifiers/${CHAIN_BADGE_ATTARAT.id}$`), {
      body: { ...CHAIN_BADGE_ATTARAT, valid_to: '2026-09-30' },
    })
    await showChainsOf()

    const row = await waitFor(() => chainRow('TB121', ATTARAT_DEVICE))
    fireEvent.click(
      actionOn(
        row,
        /تعديل|الصلاحية|إنهاء/,
        'the chain row offers no way to correct its validity — §4 has PUT /identifiers/{id} ' +
          'for exactly that, and a badge handed back is a period that has to be closed',
      ),
    )
    fireEvent.change(
      field(dialog(), /سريان حتى|حتى تاريخ|صالح حتى|إلى تاريخ/, 'no closing date field', 'date'),
      { target: { value: '2026-09-30' } },
    )
    confirmDialog()

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/identifiers\//)
      if (requests.length === 0) throw new Error('the correction sent nothing')
      return requests
    })
    expect(put?.url).toBe(`/api/identifiers/${CHAIN_BADGE_ATTARAT.id}`)
    expect(headerOf(put?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // VALIDITY ONLY — `updateIdentifierValiditySchema` and the controller's own
    // header. `kind`, `value` and `scope` are never edited in place, because doing so
    // rewrites the history of every punch already resolved through this row.
    // Reassigning a badge is closing this period and opening a new one, and that is
    // what makes the previous holder's 07-31 → 08-01 night shift keep resolving to
    // him. Zod strips the extra keys silently, so a screen that sends them gets a 200
    // and an operator who believes he changed the badge number.
    const body = bodyOf(put?.init ?? {})
    expect(Object.keys(body).sort()).toEqual(['valid_from', 'valid_to'])
    expect(body['valid_from'], 'the opening bound was not sent as the server has it').toBe(
      CHAIN_BADGE_ATTARAT.valid_from,
    )
    expect(body['valid_to']).toBe('2026-09-30')
  })

  const openValidityOf = async () => {
    const row = await waitFor(() => chainRow('TB121', ATTARAT_DEVICE))
    fireEvent.click(actionOn(row, /تعديل|الصلاحية/, 'the chain row offers no validity action'))
    return dialog()
  }

  it('names whose chain is being corrected, from the search that found him', async () => {
    serveSeededState()
    await showChainsOf()
    const before = calls.length

    const modal = await openValidityOf()
    const owner = within(modal).getByText('الموظف').parentElement!
    expect(owner.textContent).toContain(HUSSAM.name_ar)
    expect(owner.textContent).toContain(HUSSAM.master_job_number)
    // The search row already carried the name — no audited GET /persons/{id} for it.
    expect(callsTo('GET', new RegExp(`^/api/persons/${HUSSAM.id}$`), before)).toHaveLength(0)
  })

  it('reads the name once when the man was opened from the route', async () => {
    serveSeededState()
    mount(`?person=${HUSSAM.id}`)
    const modal = await openValidityOf()

    await waitFor(() =>
      expect(within(modal).getByText('الموظف').parentElement!.textContent).toContain(HUSSAM.name_ar),
    )
    expect(callsTo('GET', new RegExp(`^/api/persons/${HUSSAM.id}$`))).toHaveLength(1)
  })
})
