import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DepartmentRow,
  GridCell,
  GridColumnTotal,
  GridContractRow,
  GridPersonGroup,
  GridResponse,
  GridTotals,
  SiteRow,
} from '@tajwal/contracts'
import T03WeeklySheet from '../../src/pages/attendance/T03WeeklySheet'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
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
 * waits for a pick). No assertion, timeout, fixture value or title below changed.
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
    has_open_evidence: false,
  contract_exempt: false,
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
    suggested_hours: null,
    times_unknown: false,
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
  code: 'JPMC-A',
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
  code: 'RC-T03',
  name_ar: 'تصحيح قيد دوام',
  name_en: null,
  requires_note: false,
  requires_approval: false,
  created_at: '2026-01-04T07:00:00.000Z',
  retired_at: null,
}

// ── the fetch stub (PD-164 / A.6) ────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = { method: string; path: RegExp; reply: Reply | (() => Reply) }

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

function mount() {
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
        [Number(RECORDED_ZERO_DAY.slice(8, 10))]: { hours: '0.0', kind: 'عمل', source: 'آلي' },
      }),
    )
    const group = personGroup('P-BLANK-1', 'JPM-9600', NAME, [row])
    serve('GET', GRID_PATH, () => ({
      body: gridResponse({ groups: [group], totalPersonCount: 1, totalRowCount: 1, actualTotal: '0.0' }),
    }))
  }

  it('renders the exact server string for a day recorded at zero hours, never a client-rounded number', async () => {
    serveWeekWithOneRecordedZero()
    mount()
    await waitForGridRequest()

    // `hours` crosses the wire as a STRING, one decimal place (grid.ts:50-56), and
    // `Num`'s string branch passes it through UNPARSED (`Num.tsx:29`,
    // `fmtMoneyString`) — the exact discipline `a09.spec.tsx`'s "576.9230" test
    // applies to money applies here to hours. "0.0" is what a real recorded zero
    // looks like; "0" is a JS-number reformatting nothing in this payload asked for.
    expect(
      cellText(NAME, RECORDED_ZERO_DAY),
      'the recorded-zero cell does not show the server\'s exact "0.0"',
    ).toBe('0.0')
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
