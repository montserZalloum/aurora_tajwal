import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AttendanceSegment,
  DepartmentRow,
  GridCell,
  GridColumnTotal,
  GridContractRow,
  GridPersonGroup,
  GridResponse,
  GridTotals,
  SiteRow,
} from '@tajwal/contracts'
import { manualEntrySchema, putRecordSegmentsSchema } from '@tajwal/contracts'
import T03WeeklySheet from '../../src/pages/attendance/T03WeeklySheet'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'
import { dayOfWeekAr } from '../../src/lib/format'
import type { ReasonCodeRow } from '../../src/api/identity'

/**
 * T-3 «كشف الدوام الأسبوعي للقسم» (`docs/screens.md:101`) — the WEEK grain of the
 * department sheet, prototype-only today (`T03WeeklySheet.tsx`, LANDED, owned by
 * **P3-T15** — `tasks.md:95`: "Wire T-2, T-3, T-8, T-9 (touch) + sign-off"). This task
 * (P3-T03b, wave 10) writes the file; T15 makes it green. `gate.md` §2 has no row of
 * its own for T-3 — it sits inside the collective `pages/t01…t14` line (`gate.md:75`,
 * corrected by PD-164 away from msw) — so this file is written from T-3's OWN row in
 * `screens.md`, not padded out with T-1's or T-2's territory.
 *
 * ## What T-3 owes that T-1 and T-2 do not (and what it does NOT re-litigate)
 *
 * `screens.md:101`: "نفس اليومي، بمدى أسبوع" — same as the daily sheet, over a week's
 * span. So the WEEK is the only thing this file may honestly claim: seven days across
 * instead of one or a month, contracts down (`grid.ts:299` — "A row is a CONTRACT, not
 * a person"), the day axis LTR inside the RTL page (`screens.md:31`), and — because a
 * week is still a slice of the same payload T-1 reads — INV-9's "filtering narrows
 * rows, never totals" (`grid.ts:97-98`) and INV-7's blank-vs-zero (`grid.ts:123-129`)
 * apply to it exactly as they do to T-1's grid. Three things are DELIBERATELY not
 * re-tested here:
 *
 *   The day axis already renders ascending left-to-right today, matching T-1's own
 *   documented "layout law" (`T01MonthlyGrid.tsx:27-30`: "`dir='ltr'` and physical DOM
 *   order — [totals][day 1..dim][name]"): `T03WeeklySheet.tsx:115` builds `weekDates`
 *   ascending, `:194-232` maps them in that order, `:247`'s `[totalCol, ...dayCols,
 *   nameCol]` matches T-1's own array, and `:326` wraps the table in `dir="ltr"`. This
 *   is ALREADY CORRECT and is not wiring-dependent (the axis is client navigation
 *   state, not server data) — asserting it here would be padding a passing check into
 *   a file whose job is to be red for the right reasons. A regression would surface in
 *   a visual review, not in this suite.
 *
 *   Suggested-fill-preloaded (`spec.md:464` — "T-2 / T-3: … suggested fill pre-loaded
 *   from the payload") is IDENTICAL wording for T-2 and T-3 and is not a week-specific
 *   behaviour; it belongs in `t02.spec.tsx`, also wave 10, and is not duplicated here.
 *
 *   INV-9's INVARIANT ITSELF (aggregates computed server-side over the full set) is
 *   `api/test/invariants/inv-09-grid-totals.spec.ts` (landed, wave 1) — that file
 *   proves the SERVER cannot narrow; this file proves the SCREEN renders what the
 *   server sent without re-narrowing it client-side.
 *
 * ## A found contradiction (reported, not fixed — CONVENTIONS §7 / ORCHESTRATION §3.1)
 *
 * NO Zod schema in `packages/contracts` models a WEEK-grain query. `gridQuerySchema`
 * (`grid.ts:90-101`) takes `period: periodString`, and `periodString` (`common.ts:27`)
 * is `^\d{4}-(0[1-9]|1[0-2])$` — a strict `yyyy-MM`, month only. The only other
 * candidate, `listDailySheetsQuerySchema` (`sync.ts:721-762`), DOES take a
 * `from_date`/`to_date` range, but its response (`DailySheetListRow`, `sync.ts:772`)
 * is one row per (department, DAY) with a `headcount` and an `actual` total — a
 * per-DAY aggregate, never a per-CONTRACT, per-DAY cell — so it cannot supply the
 * employee-by-day matrix T-3 renders today. Neither schema is a "week grid".
 *
 * This file therefore treats the wired T-3 as a narrower VIEW over T-1's own
 * `gridQuerySchema` / `GridResponse` (`grid.ts:74-239`, spec §2.12) — fetched for the
 * month(s) the requested week falls in and sliced to seven days — because that is
 * exactly what the LANDED PROTOTYPE already does over `buildGridRows`
 * (`T03WeeklySheet.tsx:68-96`, `:118-125`: `gridByMonth.get(ym(iso))` per month
 * needed). It is stated here as an ASSUMPTION and an open question for P3-T15's
 * brief, not invented as fact: nothing in `spec.md`, `gate.md` or the T03a rulings
 * settles it, and a per-week total (`screens.md`'s "the totals are weekly") has no
 * server field to come from under this reading — `GridResponse.totals` /
 * `column_totals` are MONTH-scoped. This file therefore asserts only the STRUCTURAL
 * property that field's own doc comment states (filtering narrows rows, never
 * totals), never an invented per-week total number.
 *
 * ## The fetch stub (PD-164 / A.6 — no msw, no shared support file)
 *
 * `vi.stubGlobal('fetch', …)`, built fresh per test, exactly as the 33 landed page
 * specs already do (`a09.spec.tsx:27-29`, `a12.spec.tsx:44-46`). The component is
 * imported directly; `app/src/api/attendance.ts` (or a hypothetical `sheets.ts`,
 * `tasks.md:95`) does not exist and is never imported (it would break
 * `pnpm typecheck` — `a08.spec.tsx:77-79`).
 *
 * Every stub payload is typed against the REAL contracts (`@tajwal/contracts`), never
 * against `spec.md` §4's prose (R-24 / PD-159) — there is in fact no §4 row for this
 * endpoint at all yet, which is one more reason to type against the schema rather
 * than a table that does not mention it.
 *
 * ## Money / Hours
 *
 * No arithmetic on an hours or money value is performed anywhere in this file. Every
 * `hours` / `totals.actual` value is a literal string, moved verbatim between the stub
 * response and the `expect(...).toBe(...)` that reads it back — the exact-string
 * discipline `grid.ts:50-56` and `Num.tsx:13,29` (`typeof value === 'string' ?
 * fmtMoneyString(value) : …`) both require.
 *
 * ## Wired-toolbar fixtures (P3-T15 — PD-286's pattern, fixture-only)
 *
 * `mount()` additionally serves the catalogue the wired toolbar reads, before `render`:
 * `GET /api/sites` (one `SiteRow`, id `SITE-JPMC`), `GET /api/sites/{id}/departments`
 * (one `DepartmentRow`, id `DEPT-JPMC-A`, name_ar «التعدين — شفت A» — the very pair
 * `gridResponse()`/`contractRow()` already stamp on every fixture row), and `GET
 * /api/reason-codes` (one `ReasonCodeRow` in `attendance_correction`, the cell editor's
 * reason domain — PD-286). T-3 is a one-department tablet sheet: it AUTO-SELECTS the
 * first site and its first department once the catalogue answers, so the grid request
 * leaves on mount and no `chooseOption` helper is needed (unlike t01's, whose toolbar
 * waits for a pick).
 */

// ── the screen under test ────────────────────────────────────────────────────

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T3 = screenDef('T-3')

// ── the week (T03WeeklySheet.tsx:100's own default — Sunday, inside the seeded
//    SEED_PERIOD of آب 2026, PD-125) ──────────────────────────────────────

// UTC arithmetic, matching the wired `addDaysIso` (`app/src/lib/iso-date.ts:30-38`) — parsing
// `${iso}T00:00:00` is LOCAL midnight and `toISOString()` reads UTC back, so under
// TZ=Asia/Amman the week began a day early ('2026-08-16' → '2026-08-15') and drifted
// one day per step (orchestrator-sanctioned fixture fix; no assertion changed).
function addDays(iso: string, delta: number): string {
  const y = Number(iso.slice(0, 4))
  const m = Number(iso.slice(5, 7))
  const d = Number(iso.slice(8, 10))
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10)
}

const MONTH = '2026-08'
const DAYS_IN_MONTH = 31
const WEEK_START = '2026-08-16'
const WEEK_DATES = Array.from({ length: 7 }, (_, i) => addDays(WEEK_START, i))
// Two arbitrary, distinct days inside the week, used by the INV-7 tests below.
const [, NO_RECORD_DAY, RECORDED_ZERO_DAY] = WEEK_DATES

// ── the fixture: a dense month of `GridCell`s (grid.ts:315), mostly blank ────

/** Every field a real `GridCell` carries (grid.ts:119-239), defaulted to "no record". */
function blankCell(day: number): GridCell {
  return {
    segments: [],
    segment_count: 0,
    has_open_evidence: false, contract_exempt: false,
    day,
    date: `${MONTH}-${String(day).padStart(2, '0')}`,
    hours: null,
    kind: 'عمل',
    adjusted: false,
    corrected: false,
    source: null,
    crosses_midnight: false,
    locked: false,
    out_of_roster: false,
    out_of_roster_accepted_at: null,
    record_id: null,
    version: null,
      midnight_split: null,
    note: null,
  }
}

/** A DENSE 31-entry month (grid.ts:315 — "index 0 = day 1"), days overridden by number. */
function monthCells(overrides: Record<number, Partial<GridCell>> = {}): GridCell[] {
  return Array.from({ length: DAYS_IN_MONTH }, (_, i) => {
    const day = i + 1
    return { ...blankCell(day), ...(overrides[day] ?? {}) }
  })
}

function totalsOf(actual: string): GridTotals {
  // Six of seven are phase-4's and null until it lands (grid.ts:256-260) — never 0.
  return { actual, matloub: null, basic: null, ot_authorised: null, ot_unauthorised: null, rest: null, holiday: null }
}

function contractRow(id: string, jobTitleAr: string, cells: GridCell[]): GridContractRow {
  return {
    employment_contract_id: id,
    site_id: 'SITE-JPMC',
    department_id: 'DEPT-JPMC-A',
    department_name_ar: 'التعدين — شفت A',
    job_title_ar: jobTitleAr,
    attendance_type: 'شفتات',
    pattern_code: 'JPMC-A-12H',
    cells,
    totals: totalsOf('0.0'),
  }
}

/** `job_no` lives on the PERSON (grid.ts:379), not on a contract row — see below. */
function personGroup(personId: string, jobNo: string, nameAr: string, rows: GridContractRow[]): GridPersonGroup {
  return {
    person_id: personId,
    job_no: jobNo,
    name_ar: nameAr,
    site_id: 'SITE-JPMC',
    contract_count: rows.length,
    alerts: [],
    totals: totalsOf('0.0'),
    rows,
  }
}

function columnTotals(): GridColumnTotal[] {
  return Array.from({ length: DAYS_IN_MONTH }, (_, i) => ({
    day: i + 1,
    date: `${MONTH}-${String(i + 1).padStart(2, '0')}`,
    hours: '0.0',
    headcount: 0,
    locked: false,
  }))
}

/** The full `GridResponse` (grid.ts:386-410) a wired T-3 would fetch for August 2026. */
function gridResponse(opts: {
  groups: GridPersonGroup[]
  totalPersonCount: number
  totalRowCount: number
  actualTotal: string
}): GridResponse {
  return {
    department_id: 'DEPT-JPMC-A',
    department_name_ar: 'التعدين — شفت A',
    period: MONTH,
    classification_coverage: {
      status: 'complete', records: 1, classified: 1, missing: 0, stale: 0, halted: 0,
      in_flight: null, in_flight_error: null, last_run_at: null,
    },
    days_in_month: DAYS_IN_MONTH,
    locked_days: [], // column lock has no phase-3 source (PD-143) — asserted, not tested here.
    groups: opts.groups,
    column_totals: columnTotals(),
    total_row_count: opts.totalRowCount,
    total_person_count: opts.totalPersonCount,
    groups_with_alerts: 0,
    totals: totalsOf(opts.actualTotal),
    generated_at: '2026-08-22T06:00:00.000Z',
    trace_id: '01TRACE0000000000000000WK1',
  }
}

// ── the wired toolbar's catalogue (P3-T15 — PD-286's pattern; see the header note) ──
// Shaped from `SiteRow`/`DepartmentRow` (packages/contracts/src/org.ts) and
// `ReasonCodeRow` (src/api/identity.ts:142-152). The ids are the ones this file's own
// `gridResponse()`/`contractRow()` fixtures already carry, so the department the wired
// screen auto-selects IS the department the grid payload describes.

const LEGAL_ENTITY_ID = '01LEGALENTITY00000T03STUB1'

const SITE_ROW: SiteRow = {
  id: 'SITE-JPMC',
  legal_entity_id: LEGAL_ENTITY_ID,
  client_id: '01CLIENT000000000T03STUB1',
  code: 'JPMC',
  name_ar: 'الفوسفات — الشيدية',
  name_en: null,
  geo_label: null,
  geo_lat: null,
  geo_lng: null,
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: 'emerald',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const DEPARTMENT_ROW: DepartmentRow = {
  id: 'DEPT-JPMC-A',
  legal_entity_id: LEGAL_ENTITY_ID,
  site_id: 'SITE-JPMC',
  series_id: 'SERIES-JPMC-A',
  name_ar: 'التعدين — شفت A',
  name_en: null,
  opened_on: '2026-01-01',
  closed_on: null,
  outside_base_contract: false,
  price_list_override_id: null,
  cost_centre: null,
  headcount: 1,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

/** `domain` is the slug «تعديل دوام» maps to (`api/db/seed/catalog.ts:38`, PD-286). */
const REASON_CODE_ROW: ReasonCodeRow = {
  id: '01REASONCODE000000T03STUB1',
  domain: 'attendance_correction',
  system_key: null,
  name_ar: 'تصحيح قيد دوام',
  name_en: null,
  requires_note: false,
  requires_approval: false,
  created_at: '2026-01-04T07:00:00.000Z',
  retired_at: null,
}

// ── the session (`GET /api/auth/me`) — the «راجع البصمة» permission gate ─────
//
// T-6 is `attendance.punch.manage` (`nav/screens.ts:132`) and that one code guards all three
// punch routes (`punches.controller.ts:29,41,62`), so the link into T-6 is offered only to a
// caller who holds it (`matrix.ts`: `site_supervisor`/`site_manager`/`project_manager` do,
// `department_head` does not — `WORKFLOWS.md:706`). Mirrors `MeResponse`
// (`app/src/api/auth.ts`); the stubbed route is the shell's own bootstrap, never a new one.

const ME_PUNCH_MANAGER = {
  user: { id: '01USER000000000000T03PM1', login: 'pm@tajwal.jo', display_name: 'مدير المشروع' },
  realm: 'staff',
  roles: ['project_manager'],
  // matrix.ts: project_manager holds `attendance.punch.manage` — T-6 is open to them.
  permissions: ['attendance.punch.manage'],
  scopes: [],
  field_visibility: {},
}

/** matrix.ts: `department_head` is DENIED `attendance.punch.manage` — the gap the link must
 *  not paper over: a supervisor who reads a week would only be refused at T-6's route. */
const ME_WITHOUT_PUNCH_MANAGE = {
  ...ME_PUNCH_MANAGER,
  user: { id: '01USER000000000000T03DH1', login: 'dh@tajwal.jo', display_name: 'رئيس القسم' },
  roles: ['department_head'],
  permissions: [],
}

const ME_PATH = /^\/api\/auth\/me$/

// ── the fetch stub (PD-164 / A.6) ────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | (() => Reply) }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
/**
 * Every mutating body this file REFUSES to accept. PD-673 R1: the stub answers 422 to a body
 * the contracts schema rejects, exactly as the server would, so a T-3 write that sends a
 * `seconds` arm beside its `segments` (or drops `expected_version`) fails the test instead of
 * passing through an unvalidated stub.
 */
let contractValidationFailures: Array<{ method: string; url: string; issues: string[] }> = []

/** The schema the SERVER runs on each write this file serves, by method + path. */
function writeSchemaFor(method: string, pathname: string): typeof putRecordSegmentsSchema | typeof manualEntrySchema | null {
  if (method === 'POST' && pathname === '/api/attendance/manual') return manualEntrySchema
  if (method === 'PUT' && /^\/api\/attendance\/[^/]+\/segments$/.test(pathname)) return putRecordSegmentsSchema
  return null
}

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  routes = []
  calls = []
  contractValidationFailures = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })

    // PD-673 R1 — validate every mutating body against the CONTRACT, before routing. A body
    // the server would refuse is refused here too (422), and recorded for the assertion that
    // no T-3 write was malformed.
    const pathname = new URL(url, 'http://t03.test').pathname
    const schema = writeSchemaFor(method, pathname)
    if (schema) {
      let parsedBody: unknown
      try { parsedBody = JSON.parse(String(init.body)) } catch { parsedBody = init.body }
      const result = schema.safeParse(parsedBody)
      if (!result.success) {
        const issues = result.error.issues.map((issue) => issue.message)
        contractValidationFailures.push({ method, url, issues })
        return Promise.resolve(
          new Response(
            JSON.stringify({ code: 'ContractViolation', message_ar: 'طلب غير مطابق للعقد', message_en: 'body failed its schema', issues }),
            { status: 422, headers: { 'content-type': 'application/json' } },
          ),
        )
      }
    }

    for (const route of routes) {
      if (route.method !== method || !route.path.test(url)) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply() : route.reply
      // A response FACTORY, not a shared response — a body stream can be consumed
      // once (`app/test/api-client.spec.ts`).
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    // Nothing in this file answers that request — returned as an envelope, not
    // thrown, so an unhandled route shows up in the failure message.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t03.spec.tsx has no route for ${method} ${url}`,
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

const GRID_PATH = /^\/api\/attendance\/grid(\?|$)/

/**
 * Every assertion below is gated on the wired GET actually happening — exactly like
 * `a09.spec.tsx`'s `waitFor(() => callsTo(...))`. Today it never does (the component
 * reads `packages/seed-data` and never calls `fetch`), so this is where every test in
 * this file is red: at the network boundary, before its own more specific claim is
 * even reached. That is the sanctioned shape (brief: "assertions against wired
 * behaviour the prototype does not have"), not a weaker one.
 */
async function waitForGridRequest(): Promise<void> {
  await waitFor(() =>
    expect(
      callsTo('GET', GRID_PATH).length,
      'T-3 never asked for GET /api/attendance/grid — it is still building its rows ' +
        'from packages/seed-data (T03WeeklySheet.tsx:68-96, buildWeekRows over buildGridRows)',
    ).toBeGreaterThan(0),
  )
}

function mount(me: typeof ME_PUNCH_MANAGER = ME_PUNCH_MANAGER) {
  // PD-286 (see the header note) — the wired toolbar's catalogue, served BEFORE render:
  // the site/department pickers read GET /api/sites and /api/sites/{id}/departments, and
  // the cell editor's reason picker reads GET /api/reason-codes. `serve` unshifts, so
  // these land AHEAD of the routes a test registered before calling mount() — none of
  // them overlaps GRID_PATH.
  serve('GET', /^\/api\/sites(?:\?.*)?$/, { body: { rows: [SITE_ROW], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/sites\/[^/]+\/departments(?:\?.*)?$/, {
    body: { rows: [DEPARTMENT_ROW], total_row_count: 1, totals: {} },
  })
  serve('GET', /^\/api\/reason-codes/, { body: { rows: [REASON_CODE_ROW], total_row_count: 1, totals: {} } })
  // The session the «راجع البصمة» gate reads. Served LAST so it answers ahead of anything a
  // test registered before calling mount(); `/api/auth/me` overlaps none of the routes above,
  // so this only decides WHICH caller T-3 sees — the default may open T-6, a test may not.
  serve('GET', ME_PATH, { body: me })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T3.path]}>
        <T03WeeklySheet screen={T3} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── locating one day's cell in one row, by content rather than position ─────
//
// `dayOfWeekAr` is the same function the component renders its header with
// (`T03WeeklySheet.tsx:198`), so a header naming Tuesday cannot collide with any
// other column in a seven-day week, whatever the exact date sub-label ends up
// formatted as once wired.

function dayColumnIndex(iso: string): number {
  const label = dayOfWeekAr(iso)
  const headers = Array.from(document.querySelectorAll('thead th'))
  const idx = headers.findIndex((h) => (h.textContent ?? '').includes(label))
  if (idx === -1) {
    throw new Error(`no column header names ${label} (${iso}) — the week's day axis is not on screen`)
  }
  return idx
}

function rowFor(marker: string): HTMLElement {
  const row = Array.from(document.querySelectorAll('tbody tr')).find((r) => (r.textContent ?? '').includes(marker))
  if (!row) {
    throw new Error(
      `no row contains "${marker}" — T-3 is still reading packages/seed-data, not the stubbed GET /api/attendance/grid`,
    )
  }
  return row as HTMLElement
}

function cellText(marker: string, iso: string): string {
  const cells = rowFor(marker).querySelectorAll('td')
  return (cells[dayColumnIndex(iso)]?.textContent ?? '').trim()
}

// ── grain — seven days of the department grid, contracts down ───────────────

describe('grain — the week is a slice of the department grid (spec.md §2.12), not the local seed-data week', () => {
  it('asks the server for the department grid for the week\'s own month', async () => {
    serve('GET', GRID_PATH, () => ({
      body: gridResponse({ groups: [], totalPersonCount: 0, totalRowCount: 0, actualTotal: '0.0' }),
    }))
    mount()
    await waitForGridRequest()

    // `gridQuerySchema` (grid.ts:90-92) is `strictObject({ department, period, … })` —
    // both required. `period` is `yyyy-MM` (common.ts:27), so a week spanning 16–22
    // August asks for "2026-08", never a from/to range (T-3 has no such contract —
    // see the header note).
    const [call] = callsTo('GET', GRID_PATH)
    const url = new URL(call!.url, 'http://localhost')
    expect(url.searchParams.get('period'), 'the grid request does not carry period=2026-08 for the week on screen').toBe(
      MONTH,
    )
    expect(url.searchParams.has('department'), 'the grid request carries no department — gridQuerySchema requires one').toBe(
      true,
    )
  })

  it('renders one row per CONTRACT — a person holding two contracts gets two rows, never one merged under a badge', async () => {
    // grid.ts:299: "A row is a CONTRACT, not a person." The landed prototype instead
    // merges a multi-contract person into ONE `WeekRow` and marks it with a «عقد
    // متزامن» badge (T03WeeklySheet.tsx:92, :240) — which is exactly the kind of
    // client-side re-derivation `GridResponse` exists to delete (grid.ts:16-24).
    const dual = personGroup('P-DUAL-1', 'JPM-7000', 'خالد أبو غزالة الثاني', [
      contractRow('CT-DUAL-A', 'عامل تعدين — شفت A', monthCells()),
      contractRow('CT-DUAL-B', 'مشغّل حفّار — شفت B', monthCells()),
    ])
    serve('GET', GRID_PATH, () => ({
      body: gridResponse({ groups: [dual], totalPersonCount: 1, totalRowCount: 2, actualTotal: '0.0' }),
    }))
    mount()
    await waitForGridRequest()

    const rowsForKhaled = Array.from(document.querySelectorAll('tbody tr')).filter((r) =>
      (r.textContent ?? '').includes('خالد أبو غزالة الثاني'),
    )
    expect(
      rowsForKhaled.length,
      'خالد has two contracts and must render as two rows, not one row with a badge',
    ).toBe(2)
    expect(document.body.textContent ?? '').toContain('عامل تعدين — شفت A')
    expect(document.body.textContent ?? '').toContain('مشغّل حفّار — شفت B')
  })
})

// ── INV-9 — the department's totals are the server's ────────────────────────

describe("INV-9 — the department's totals are the server's, and the exceptions filter narrows rows, never totals", () => {
  it('states the payload\'s own headcount and week-hours total, unmoved by "exceptions only"', async () => {
    // Deliberately far from the ONE stub row rendered below — a screen that fell back
    // to counting/summing its own rendered rows would show 1 and "8.0", never these.
    const STUB_PERSON_COUNT = 214
    const STUB_ACTUAL = '301.5000'
    const one = personGroup('P-STUB-1', 'JPM-9500', 'موظف عيّنة الإجمالي', [
      contractRow('CT-STUB-1', 'عامل تعدين', monthCells({ [Number(WEEK_START.slice(8, 10))]: { hours: '12.0' } })),
    ])
    serve('GET', GRID_PATH, () => ({
      body: gridResponse({ groups: [one], totalPersonCount: STUB_PERSON_COUNT, totalRowCount: STUB_PERSON_COUNT, actualTotal: STUB_ACTUAL }),
    }))
    mount()
    await waitForGridRequest()

    // grid.ts:97-98: "Filtering narrows the ROWS; it never narrows the totals, which
    // stay over the full department (INV-9)." Before the filter, the payload's own
    // 214 / 301.5000 must be on screen — not a locally-derived 1 / 12.0.
    const before = document.body.textContent ?? ''
    expect(before, "the screen is not showing the server's total_person_count (214)").toContain('214')
    expect(before, "the screen is not showing the server's totals.actual (301.5000) verbatim").toContain(
      STUB_ACTUAL,
    )

    // Toggling «عرض الاستثناءات فقط» narrows which CONTRACTS are drawn; INV-9 forbids
    // it from narrowing what the totals STATE. `T03WeeklySheet.tsx:330`'s current
    // `<DataTable rows={visibleRows} … footer />` feeds the FILTERED array into
    // `totalCol.total` (`:187`) — the exact re-narrowing INV-9 forbids.
    fireEvent.click(screen.getByRole('checkbox', { name: /عرض الاستثناءات فقط/ }))

    // PD-153: the toggle must RE-ASK the server with exceptions_only=true — a toggle
    // that only narrowed the rendered rows client-side would pass the two assertions
    // below without ever sending it.
    await waitFor(
      () =>
        expect(
          callsTo('GET', GRID_PATH).some(
            (call) => new URL(call.url, 'http://localhost').searchParams.get('exceptions_only') === 'true',
          ),
          'toggling «عرض الاستثناءات فقط» must re-ask the server with exceptions_only=true (PD-153)',
        ).toBe(true),
      { timeout: 500 },
    )

    const after = document.body.textContent ?? ''
    expect(after, 'the headcount changed when the exceptions-only filter was toggled').toContain('214')
    expect(after, 'the week-hours total changed when the exceptions-only filter was toggled').toContain(STUB_ACTUAL)
  })
})

// ── INV-7 — blank is not zero, pixel for pixel, across the week ─────────────

describe('INV-7 — a blank day and a recorded zero are not the same pixel, across the week (grid.ts:123-129)', () => {
  const NAME = 'موظف عيّنة الفراغ'

  function serveWeekWithOneRecordedZero() {
    const row = contractRow(
      'CT-BLANK-1',
      'عامل تعدين',
      monthCells({
        [Number(NO_RECORD_DAY.slice(8, 10))]: { hours: null, source: null },
        [Number(RECORDED_ZERO_DAY.slice(8, 10))]: {
          hours: '0.0', kind: 'عمل', source: 'آلي', record_id: 'ATT-RECORDED-ZERO', version: 1,
          segment_count: 1,
          segments: [{
            pair_id: 'PAIR-RECORDED-ZERO',
            in_at: `${RECORDED_ZERO_DAY}T08:00:00+03:00`,
            out_at: `${RECORDED_ZERO_DAY}T08:01:00+03:00`,
            origin: 'device', crosses_midnight: false,
          }],
        },
      }),
    )
    const group = personGroup('P-BLANK-1', 'JPM-9600', NAME, [row])
    serve('GET', GRID_PATH, () => ({
      body: gridResponse({ groups: [group], totalPersonCount: 1, totalRowCount: 1, actualTotal: '0.0' }),
    }))
  }

  it('renders the exact server zero beside the segment-backed attendance, never a client-rounded number', async () => {
    serveWeekWithOneRecordedZero()
    mount()
    await waitForGridRequest()

    // `hours` crosses the wire as a STRING, one decimal place (grid.ts:50-56), and
    // `Num`'s string branch passes it through UNPARSED (`Num.tsx:29`,
    // `fmtMoneyString`) — the exact discipline `a09.spec.tsx`'s "576.9230" test
    // applies to money applies here to hours. A zero-payable row still has real attendance
    // clocks; "0" is a JS-number reformatting nothing in this payload asked for.
    expect(
      cellText(NAME, RECORDED_ZERO_DAY),
      'the recorded-zero cell does not show the server\'s exact "0.0"',
    ).toBe('08:00–08:010.0')
  })

  it('renders no digit at all for a day the server says has no record', async () => {
    serveWeekWithOneRecordedZero()
    mount()
    await waitForGridRequest()

    // grid.ts:123-129: "`null` is NO RECORD AT ALL … The grid renders nothing for
    // `null`." Not a "0", and not the prototype's own invented "—" placeholder for
    // "hasn't loaded the suggestion yet" (`T03WeeklySheet.tsx:83-84, :224-225`) —
    // once the payload is authoritative there is no such intermediate state; a day
    // is either a record or it is not.
    expect(
      /\d/.test(cellText(NAME, NO_RECORD_DAY)),
      'the no-record cell shows a digit — null is being rendered as a value',
    ).toBe(false)
  })
})

// ── PD-673 R1 — the week cell's WRITE: the segments the week SHOWS are the ones it SAVES ─

/**
 * PD-673 R1 / study §14, §20, WS-E — T-3 CORRECTS A DAY'S SEGMENTS.
 *
 * The week cell already SHOWS the day's IN–OUT (asserted by the orchestrator's own render
 * work and, for the pair itself, below). What this block proves is the WRITE that follows it,
 * because a week a supervisor can only read is a report, not a sheet:
 *
 *   1. a tap opens the SHARED sheet (`AttendanceSegmentSheet`), seeded with the day itself —
 *      never a locally-drawn editor that could drift from T-2's;
 *   2. the save sends `segments` and NOT a `seconds` body — `manualEntrySchema` refuses a day
 *      stated twice (`record.ts:381-402`), and hours are the SERVER's figure (INV-5);
 *   3. a day that ALREADY has a record goes through `PUT /attendance/{id}/segments` carrying
 *      `expected_version` from `GridCell.version` (§2.15), never the hours endpoint;
 *   4. an exempt contract-day opens NOTHING (R9) and a device day opens NO typing field (R7).
 *
 * Every write below is validated by the stub against the SAME schema the server runs and
 * answered 422 otherwise, so a malformed body fails loudly instead of passing silently.
 */

// The shared sheet's per-row ids, declared locally in `T03WeeklySheet.tsx` because
// `testids.ts` is not this lane's file. Mirrored here verbatim: a rename on one side must
// fail the spec, not silently pass it.
const T3_SEG = {
  in: (index: number) => `t3-seg-in-${index}`,
  out: (index: number) => `t3-seg-out-${index}`,
} as const
const T3_DEVICE_LINK = 't3-device-link'

const SEGMENTS_DAY = WEEK_DATES[1] // a day with a record and a typed segment
const BLANK_DAY = WEEK_DATES[2] // no record at all — a manual entry
const EXEMPT_DAY = WEEK_DATES[3] // a fixed-pay exempt contract-day
const DEVICE_DAY = WEEK_DATES[4] // a device's own evidence

const RECORD_ID = 'REC-T3-SEGMENTS-1'
const CELL_VERSION = 4

/** One `AttendanceSegment` — the wire shape the grid cell carries (`segment.ts:82-88`). */
function segmentOf(pairId: string, inAt: string, outAt: string, origin: AttendanceSegment['origin']): AttendanceSegment {
  return { pair_id: pairId, in_at: inAt, out_at: outAt, origin, crosses_midnight: false }
}

const MANUAL_PATH = /^\/api\/attendance\/manual$/
const PUT_SEGMENTS_PATH = /^\/api\/attendance\/[^/]+\/segments$/
const PUT_RECORD_PATH = /^\/api\/attendance\/[^/]+$/

/** The write result the two endpoints answer with; the screen reads none of its fields. */
const WRITE_REPLY = { body: { record: null, adjustment: null, payable: null, trace_id: '01TRACE0000000000000000T03' } }

function dayOf(iso: string): number {
  return Number(iso.slice(8, 10))
}

/**
 * ONE day's cell on the fixture row. A week holds several IN–OUT cells (a typed day and a
 * device day both show one), so the cell is found by its COLUMN and never by `getByTestId`
 * alone — a test that picked «the first one» would pass against the wrong day.
 */
function cellIn(iso: string): HTMLElement {
  return rowFor(SEGMENTS_NAME).querySelectorAll('td')[dayColumnIndex(iso)]!
}

/** One contract whose week carries a typed day, a blank day, an exempt day and a device day. */
function serveWeekWithSegments() {
  const row = contractRow(
    'CT-SEG-1',
    'عامل تعدين',
    monthCells({
      [dayOf(SEGMENTS_DAY)]: {
        record_id: RECORD_ID,
        version: CELL_VERSION,
        hours: '8.0',
        source: 'يدوي',
        segments: [segmentOf('PAIR-1', `${SEGMENTS_DAY}T08:00:00+03:00`, `${SEGMENTS_DAY}T16:00:00+03:00`, 'supervisor_typed')],
        segment_count: 1,
      },
      [dayOf(DEVICE_DAY)]: {
        record_id: 'REC-T3-DEVICE-1',
        version: 1,
        hours: '9.5',
        source: 'آلي',
        segments: [segmentOf('PAIR-DEV-1', `${DEVICE_DAY}T06:00:00+03:00`, `${DEVICE_DAY}T15:30:00+03:00`, 'device')],
        segment_count: 1,
        // The week T-2/T-3 point at T-6 for: the device's punch is still unreconciled against
        // the approved day, so this is the cell whose «راجع البصمة» door matters.
        has_open_evidence: true,
      },
      [dayOf(EXEMPT_DAY)]: { contract_exempt: true },
    }),
  )
  const group = personGroup('P-SEG-1', 'JPM-9700', 'موظف عيّنة الأوقات', [row])
  serve('GET', GRID_PATH, () => ({
    body: gridResponse({ groups: [group], totalPersonCount: 1, totalRowCount: 1, actualTotal: '17.5' }),
  }))
  serve('POST', MANUAL_PATH, WRITE_REPLY)
  serve('PUT', PUT_SEGMENTS_PATH, WRITE_REPLY)
}

const SEGMENTS_NAME = 'موظف عيّنة الأوقات'

describe('PD-673 R1 — tapping a week cell corrects the day\'s SEGMENTS', () => {
  it('shows the day as IN–OUT and opens the shared clock sheet seeded with that day\'s own segments', async () => {
    serveWeekWithSegments()
    mount()
    await waitForGridRequest()

    // §20: the week cell answers «WHEN was he here?». The pair is read straight off the
    // stored instant's Amman clock (`ammanClockOf`) — no conversion, no `Intl`.
    const cell = await waitFor(() => {
      const found = cellIn(SEGMENTS_DAY).querySelector(`[data-testid="${TESTIDS.t3.segmentCell}"]`)
      if (!found) throw new Error(`the ${SEGMENTS_DAY} cell shows no IN–OUT pair on screen`)
      return found
    })
    expect(
      cell.textContent,
      'the week cell does not show the day\'s IN–OUT pair',
    ).toBe('08:00–16:00')

    fireEvent.click(cell)

    // The tap opens T-2's OWN sheet (`TESTIDS.t3.segmentSheet`), on the day's own clocks —
    // a locally-drawn editor would let T-3 and T-2 answer «what does this day look like?»
    // two different ways (segment-rows.ts's whole reason for existing).
    await screen.findByTestId(TESTIDS.t3.segmentSheet)
    expect(
      (screen.getByTestId(T3_SEG.in(0)) as HTMLInputElement).value,
      'the sheet opened empty on a day that already holds an 08:00–16:00 segment',
    ).toBe('08:00')
    expect((screen.getByTestId(T3_SEG.out(0)) as HTMLInputElement).value).toBe('16:00')
  })

  it('writes a blank day as `segments` — never a `seconds` body — through POST /attendance/manual', async () => {
    serveWeekWithSegments()
    mount()
    await waitForGridRequest()

    fireEvent.click(cellIn(BLANK_DAY).querySelector('button')!)
    await screen.findByTestId(TESTIDS.t3.segmentSheet)

    fireEvent.change(screen.getByTestId(T3_SEG.in(0)), { target: { value: '07:30' } })
    fireEvent.change(screen.getByTestId(T3_SEG.out(0)), { target: { value: '15:30' } })
    fireEvent.change(screen.getByTestId(TESTIDS.t3.reason), { target: { value: REASON_CODE_ROW.id } })
    fireEvent.click(screen.getByTestId(TESTIDS.dialog.confirm))

    const [call] = await waitFor(() => {
      const posts = callsTo('POST', MANUAL_PATH)
      if (posts.length === 0) throw new Error('saving a blank day sent no POST /api/attendance/manual')
      return posts
    })
    const wire = JSON.parse(String(call!.init.body)) as Record<string, unknown>
    const body = manualEntrySchema.parse(wire)

    // R1/§14: the wire shape is CLOCKS on the segment list, and it is the ONLY statement of
    // the day — `manualEntrySchema` refuses `seconds` beside `segments` (`record.ts:394-402`),
    // and no client may divide by 3600 to invent the hours (INV-5: the server sends them).
    expect(body.segments).toEqual([{ in_at: '07:30', out_at: '15:30' }])
    // Read on the WIRE, not on the parsed body: `seconds` is no longer a member of the schema,
    // so a parsed-body read could only ever be `undefined` — the assertion that matters is that
    // the request that left the browser never carried the key in the first place.
    expect(Object.hasOwn(wire, 'seconds'), 'the manual entry sent a `seconds` body beside its `segments`').toBe(false)
    expect(body).not.toHaveProperty('to_seconds')
    expect(body.contract_id).toBe('CT-SEG-1')
    // `entry_date` is the CELL's own date — never re-derived from the week it was clicked in.
    expect(body.entry_date).toBe(BLANK_DAY)
    expect(body.reason_code_id).toBe(REASON_CODE_ROW.id)
    expect(contractValidationFailures, 'T-3 sent a body its own contract schema refuses').toEqual([])
  })

  it('PUTs the whole segment set on a day that already has a record, carrying the cell\'s expected_version', async () => {
    serveWeekWithSegments()
    mount()
    await waitForGridRequest()

    fireEvent.click(cellIn(SEGMENTS_DAY).querySelector('button')!)
    await screen.findByTestId(TESTIDS.t3.segmentSheet)

    fireEvent.change(screen.getByTestId(T3_SEG.out(0)), { target: { value: '17:00' } })
    fireEvent.change(screen.getByTestId(TESTIDS.t3.reason), { target: { value: REASON_CODE_ROW.id } })
    fireEvent.click(screen.getByTestId(TESTIDS.dialog.confirm))

    const [call] = await waitFor(() => {
      const puts = callsTo('PUT', PUT_SEGMENTS_PATH)
      if (puts.length === 0) {
        throw new Error(
          'a day that already has a record was saved with no PUT /api/attendance/{id}/segments — ' +
            'a second record for the same contract-day is refused by the UNIQUE key',
        )
      }
      return puts
    })
    expect(new URL(call!.url, 'http://t03.test').pathname).toBe(`/api/attendance/${RECORD_ID}/segments`)

    const body = putRecordSegmentsSchema.parse(JSON.parse(String(call!.init.body)))
    // §14: `segments` REPLACES, so a correction is the whole set in ONE call — and the reason
    // is not nullable here: superseding a standing record's own segments asks WHO.
    expect(body.segments).toEqual([{ in_at: '08:00', out_at: '17:00' }])
    expect(body.reason_code_id).toBe(REASON_CODE_ROW.id)
    // §2.15 / PD-288: the version the CELL carried, never defaulted — an edit with no version
    // is last-writer-wins on money-bearing data, the one outcome §2.15 names and forbids.
    expect(body.expected_version).toBe(CELL_VERSION)

    // The hours endpoint is NOT how a day's clocks change any more (study P6/D3): a
    // `to_seconds` correction would restate the day in decimal hours the server never typed.
    expect(
      callsTo('PUT', PUT_RECORD_PATH),
      'T-3 sent a to_seconds adjustment instead of /segments',
    ).toHaveLength(0)
    expect(contractValidationFailures, 'T-3 sent a body its own contract schema refuses').toEqual([])
  })

  it('opens NOTHING on an exempt contract-day — no clocks, no editor', async () => {
    serveWeekWithSegments()
    mount()
    await waitForGridRequest()

    // R9: an exempt day has no attendance to correct. Offering it a clock pair would be asking
    // for a claim the contract cannot make, so the cell is a fact and its tap is inert.
    const exempt = await screen.findByTestId(TESTIDS.t3.exemptCell)
    fireEvent.click(exempt)

    expect(screen.queryByTestId(TESTIDS.t3.segmentSheet), 'an exempt day opened the clock sheet').toBeNull()
    expect(screen.queryByTestId(TESTIDS.t3.reason), 'an exempt day opened the hours editor').toBeNull()
    // NOTHING opens — not even a read-only note: a supervisor must not be sent to T-6 to repair
    // a day that never had attendance. Every dialog in this file closes through `dialog-cancel`.
    expect(screen.queryByTestId(TESTIDS.dialog.cancel), 'an exempt day opened any dialog at all').toBeNull()
    expect(callsTo('POST', MANUAL_PATH), 'an exempt day wrote a manual entry').toHaveLength(0)
  })

  it('offers a device day no typing field — a read-only note pointing at T-6', async () => {
    serveWeekWithSegments()
    mount()
    await waitForGridRequest()

    // The device cell is the second IN–OUT pair on the row; it is picked by its COLUMN so the
    // typed day's cell cannot be mistaken for it.
    const deviceCell = await waitFor(() => {
      const found = cellIn(DEVICE_DAY).querySelector(`[data-testid="${TESTIDS.t3.segmentCell}"]`)
      if (!found) throw new Error(`the ${DEVICE_DAY} device day shows no IN–OUT on screen`)
      return found
    })
    fireEvent.click(deviceCell)

    // R7: a device day is EVIDENCE. The repair happens on T-6, where the punch is visible —
    // and §15 resolves a half-device (mixed) day there too, never by typing over a punch.
    expect(screen.queryByTestId(TESTIDS.t3.segmentSheet), 'a device day opened the clock sheet').toBeNull()
    expect(screen.queryByTestId(T3_SEG.in(0)), 'a device day offered a clock input').toBeNull()
    const link = await screen.findByTestId(T3_DEVICE_LINK)
    expect(link.textContent).toContain('راجع البصمة')
    expect(link.getAttribute('href')).toBe('/attendance/punch-inspector')
    expect(callsTo('POST', MANUAL_PATH), 'a device day wrote a manual entry').toHaveLength(0)
  })
})

// ── who may be sent to T-6 (`attendance.punch.manage`) ──────────────────────
//
// §20's T-3 row is "same as T-2, weekly", and T-2 hands `SegmentCell` the T-6 route only for
// a day it may offer. T-3 states the same rule on its own note: «راجع البصمة» is a door to a
// screen that is `attendance.punch.manage` (`nav/screens.ts:132`) and whose three punch
// routes carry that guard (`punches.controller.ts:29,41,62`). A caller without it must not
// be shown a control whose only outcome is a refusal — and must not trigger a punch query
// that would 403. Read from the shell's own `GET /auth/me`, the read every other attendance
// screen uses (T-5, T-6, T-7, T-8); no new endpoint, no new permission string.

describe('PD-673 R7 — «راجع البصمة» is offered only to a caller with `attendance.punch.manage`', () => {
  /** Open the read-only note on the device day, the same way the test above does. */
  async function openDeviceNote(): Promise<void> {
    const deviceCell = await waitFor(() => {
      const found = cellIn(DEVICE_DAY).querySelector(`[data-testid="${TESTIDS.t3.segmentCell}"]`)
      if (!found) throw new Error(`the ${DEVICE_DAY} device day shows no IN–OUT on screen`)
      return found
    })
    fireEvent.click(deviceCell)
    // The note is a dialog; its cancel button is how every dialog in this file is recognised.
    await screen.findByTestId(TESTIDS.dialog.cancel)
  }

  it('shows the link to a caller who HOLDS `attendance.punch.manage`, on a day with open evidence', async () => {
    serveWeekWithSegments()
    mount(ME_PUNCH_MANAGER)
    await waitForGridRequest()

    // The gate reads a REAL permission: a control that works without ever asking who the
    // caller is would also work for someone T-6 refuses.
    await waitFor(() =>
      expect(
        callsTo('GET', ME_PATH).length,
        'T-3 never asked for GET /api/auth/me — the link cannot be reading a permission it never fetched',
      ).toBeGreaterThan(0),
    )

    await openDeviceNote()

    // `findByTestId` WAITS: the link may only appear once the session has answered, so this
    // passing is itself the proof that the permission decides it.
    const link = await screen.findByTestId(T3_DEVICE_LINK)
    expect(link.textContent).toContain('راجع البصمة')
    expect(link.getAttribute('href')).toBe('/attendance/punch-inspector')
  })

  it('hides the link from a caller WITHOUT it — the note still reads, the door does not open', async () => {
    serveWeekWithSegments()
    mount(ME_WITHOUT_PUNCH_MANAGE)
    await waitForGridRequest()

    await waitFor(() =>
      expect(
        callsTo('GET', ME_PATH).length,
        'T-3 never asked for GET /api/auth/me — the link cannot be hiding itself on a permission it never fetched',
      ).toBeGreaterThan(0),
    )

    await openDeviceNote()

    // R7 still stands for this caller: the clocks are evidence and are shown read-only. What
    // is withheld is the way to T-6 — a screen this caller may not open, so a link here would
    // only ever end in a refusal.
    expect(
      screen.queryByTestId(T3_DEVICE_LINK),
      'a caller without attendance.punch.manage was offered the T-6 door',
    ).toBeNull()
    expect(
      screen.queryByText('أوقات البصمة — لا تُكتب من هنا'),
      'the device day\'s own read-only note disappeared with the link — R7 shows the evidence to everyone',
    ).not.toBeNull()

    // And nothing was asked for on the way: a punch query fired for this caller would 403.
    expect(
      callsTo('GET', /^\/api\/punches(\?|$)/),
      'T-3 fired a punch query for a caller who may not read punches',
    ).toHaveLength(0)
  })
})
