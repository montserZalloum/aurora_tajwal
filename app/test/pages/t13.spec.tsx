import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Hours, type MismatchResponse, type MismatchRollupRow, type MismatchRow, type SiteRow } from '@tajwal/contracts'
import T13RosterMismatch from '../../src/pages/attendance/T13RosterMismatch'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * T-13 «تعارض الروستر مع الدوام» — the three-way comparison (`T13RosterMismatch.tsx`, a
 * LANDED prototype, read in full — all 243 lines — before writing a line here). OWNER of the
 * wiring: **P3-T17** (`tasks.md`, wave 2, named in this task's own brief). This file
 * (P3-T03b, wave 12) is what T17 makes green.
 *
 * ## What is red, and why it is the sanctioned kind (category (c))
 *
 * `grep -n "fetch(" T13RosterMismatch.tsx` finds nothing — the component imports
 * `employeesBySite, ASSIGNMENTS, PATTERNS, yearlyPlanDays, siteById, SEED_PERIOD` from
 * `../../data` (`T13RosterMismatch.tsx:11-14`), which re-exports `@tajwal/seed-data`
 * (`app/src/data/index.ts:7`), and builds every row itself in `buildShiftRows` (`:43-68`) /
 * `buildMonthlyRows` (`:71-84`) from local `useState`. There is no concept anywhere in the
 * file of a server response, a query parameter, or the `mismatchQuerySchema` shape at all.
 * Every assertion below is written against the WIRED behaviour spec.md §2.17 (:410-412), §4
 * (:444) and §5 (:473) name (`GET /api/attendance/mismatch`, `useMismatch`,
 * `packages/contracts/src/attendance/grid.ts`'s `MismatchQuery`/`MismatchRow`/
 * `MismatchResponse`) — so every one of them fails today for the same root cause (the screen
 * never asks the server anything) and turns green the day `useMismatch`/
 * `T13RosterMismatch.tsx` are wired, with no edit to this file. The first `describe` block
 * confirms the component still mounts and renders without throwing against its own local
 * dataset — what makes this category (c) rather than a fixture failure.
 *
 * ## R-24 / PD-159 (`DECISIONS.md:367`) — the ruling this file exists to enforce
 *
 * `mismatchQuerySchema` (`grid.ts:684-700`, verified against this tree) is a
 * **`z.strictObject`** carrying `period, site?, department?, person?, contract?,
 * tolerance_seconds?, mismatch_only` — **no `scope`, no `tolerance`**. spec.md §4's own T-13
 * row (`spec.md:444`) already carries the correction inline (T03a landed it) — *"Take the
 * shape from `mismatchQuerySchema`… never from this row's earlier prose: it is a
 * `strictObject` with no `scope` and no `tolerance`, and `tolerance_seconds` is integer
 * SECONDS while T-13's slider is in hours."* A `strictObject` REFUSES an unknown key
 * outright, so a request built from spec §4's retired `?scope=&period=&tolerance=` prose (or
 * from spec §5's hook signature `useMismatch(scope, period, tolerance)`, `spec.md:473` — a
 * client-side function name, not a wire shape) is a request the server would reject. Two
 * things this file is red on, both cited straight to the schema's own comments:
 *
 *   `grid.ts:686` — *"the `scope` of the spec's query row, spelled out: any one narrows the
 *   set, none means all in scope"* — the four optional filters (site/department/person/
 *   contract) ARE the scope; there is no fifth `scope` field to send.
 *
 *   `grid.ts:691-695` — `tolerance_seconds` is **integer seconds**, while
 *   `T13RosterMismatch.tsx:105`'s slider (`useState(6)`) is **hours**. A screen that sends
 *   the slider's `6` straight through sends a tolerance 3,600× too small, and the mismatch
 *   list then shows everything. This file asserts the conversion, via `Hours` — never a bare
 *   `× 3600` in this test file either (ACTION SAFETY's own rule).
 *
 * A third, independently-found unit slip sits beside R-24's two: `T13RosterMismatch.tsx:102`
 * builds its month state key as `` `${SEED_PERIOD.year}-${SEED_PERIOD.month}` `` —
 * `SEED_PERIOD.month` is the plain number `8` (`packages/seed-data/src/core.ts:226`), so
 * that key is the STRING `"2026-8"`, not `"2026-08"`. `periodString`
 * (`packages/contracts/src/common.ts:26`) requires exactly two month digits
 * (`^\d{4}-(0[1-9]|1[0-2])$`), so a wiring lane that forwards the screen's own state key
 * unmodified sends a `period` the schema refuses. This file asserts the zero-padded form.
 *
 * ## PD-144 (`DECISIONS.md:337`) — T-14 does not exist, and nothing below assumes it does
 *
 * `gate.md:144`'s manual-walk item 12 names "T-13 and T-14" together; `gate.md:159` (§3a)
 * corrects it: *"T-14 does not exist in phase 3. There is no `T14RosterVsActual.tsx` and no
 * T-14 row in `screens.ts`; the screen is P3-T17's. Item 12's T-13 half stands on its own."*
 * Verified fresh against this tree while writing this file: `app/src/nav/screens.ts` has a
 * `T-13` row at `:113` and no `T-14` row anywhere; `app/src/pages/attendance/` holds no
 * `T14RosterVsActual.tsx`. This file therefore takes item 12's REFERENCE CASES (JPMC
 * rest-day shifts, Tadamon 260-vs-310) as its fixture's shape, exactly as this task's own
 * brief names them, and asserts nothing whatsoever about a department/employee roster-vs-
 * actual comparison — that is T-14's shape (`grid.ts:791-810`), not T-13's, and adding a
 * T-14 row to `screens.ts` now would break `screen-permissions.spec.ts:139` (drifted by one
 * line from `DECISIONS.md:337`'s own citation of `:140` — verified fresh here),
 * `auth-boundary.spec.tsx:124` and `render.test.tsx:28-35`'s "no module found for T-14".
 * None of those three files is touched or re-proved below.
 *
 * ## The reference cases, and why the fixture uses DIFFERENT numbers from the callout text
 *
 * `T13RosterMismatch.tsx:217-219` and `:220-222` already render two Callouts with the
 * PROTOTYPE'S OWN hardcoded reference numbers — a JPMC rest-day narrative and, verbatim,
 * *"روستر مصرَّح 260 ساعة مقابل 310 ساعة فعلية"*. Those two Callouts render **today**,
 * unconditionally, regardless of any API — so a fixture that reused the literal 260/310
 * would make several of the assertions below pass for the WRONG reason (the static prose,
 * not the mocked response). This file's `ROW_TAD` therefore keeps the reference case's
 * SHAPE (a monthly-fixed Tadamon contract, actual well beyond declared) at different
 * literal figures (232.1 declared vs 391.5 actual), the same technique `t12.spec.tsx` used
 * for its device counts ("deliberately 3, never 10 … and never 17").
 *
 * ## grid.ts:675-682 / grid.ts:742-747 — the shape a day-granularity prototype cannot hold
 *
 * `MismatchRow` is **one row per contract-month, always** — there is no day field on it at
 * all. The JPMC rest-day case is "preserved at month granularity" (`grid.ts:742-747`) in a
 * `rest_days_worked: readonly number[]` array on that ONE row, "because a contract-month row
 * cannot otherwise show it." `T13RosterMismatch.tsx:43-68`'s `buildShiftRows`, by contrast,
 * makes ONE `CmpRow` PER DAY for a shift worker (`granularity: 'يوم'`) — up to 31 per person
 * per month. This file asserts the wired table renders the JPMC reference contract as
 * exactly ONE row with its badge shown once, never exploded per day — a shape the
 * day-granularity prototype is structurally unable to produce, wired or not, until the data
 * source itself changes to `MismatchRow[]`.
 *
 * Separately, `grid.ts:675-682` ("BR-24's MARGIN … a MAPPING WITH AN INTENTIONAL GAP, not a
 * reconciliation") is why `roster_hours` and `declared_hours` are two independent fields.
 * `T13RosterMismatch.tsx:80`'s `buildMonthlyRows` hardcodes them EQUAL for every monthly
 * contract (`patternHours: declared, declaredHours: declared` — the same variable, twice).
 * `ROW_TAD` below gives them different values on purpose, which the prototype's monthly
 * builder cannot do even by accident.
 *
 * ## `T13RosterMismatch.tsx:114` — the verdict is `Math.abs(delta) > tolerance`, computed
 * ## on the CLIENT'S OWN slider value; the wired truth is the server's `beyond_tolerance`
 *
 * `grid.ts:740` — `beyond_tolerance: boolean … "computed server-side against the tolerance
 * below."` `ROW_EDGE` below has a real gap of only 0.5 h (far under the slider's own 6 h
 * default) yet is flagged `beyond_tolerance: true` — the server may resolve a stricter band
 * than whatever the slider currently shows (`grid.ts:692-694`: a request that omits
 * `tolerance_seconds` gets "the value the server resolves"; T-13 always names one, but the
 * server's OWN threshold for what a "mismatch" queue item means, `spec.md:389-396`'s FR-ATT-6
 * territory aside, is not obliged to equal the UI's current slider read-out either). No
 * client recomputation of `Math.abs(actual − declared) > slider` can ever reproduce this row
 * correctly; only reading `beyond_tolerance` off the response can.
 *
 * ## PD-164 / A.6 (`DECISIONS.md:372`) — no msw, no shared support file, the PAGE is imported
 *
 * `gate.md:75`'s "against msw with OpenAPI examples" is corrected at `gate.md:125` — msw is
 * in no `app/package.json` devDependency, so this file builds its own
 * `vi.stubGlobal('fetch', …)`, as `t12.spec.tsx` (wave 11) and every other landed page spec
 * already do. No `app/test/support/fetch.ts` is written. `T13RosterMismatch.tsx` is imported
 * directly; `app/src/api/attendance.ts` does not exist yet and importing it would break
 * `pnpm typecheck`.
 *
 * ## What this file does NOT assert — stated boundaries
 *
 *   Which UI affordance (if any) a mismatch row's `review_queue_item_id` becomes — a link,
 *   an icon, a drawer — is P3-T17's choice; `ROW_TAD`/`ROW_EDGE` carry a real id only so the
 *   fixture typechecks as a genuine `roster_mismatch`-raising row (`grid.ts:748`), and no
 *   assertion below touches it.
 *
 *   Selecting a site/department/person/contract filter interactively. The four selects'
 *   own future data source (today they are built from the prototype's OWN local rows,
 *   `T13RosterMismatch.tsx:109-110`) is a wiring-lane decision this file must not
 *   presuppose. This file only asserts that the initial, unfiltered request never carries a
 *   bare `scope` key — which the `strictObject` would refuse outright regardless of how the
 *   selects end up sourced.
 *
 *   The server-side detector that raises a `roster_mismatch` review-queue item
 *   (`spec.md:370-388`'s §2.13 territory) — that is backend work, out of this frontend-only
 *   task's scope, and no phase-3 gate spec owning it is re-proved here.
 *
 *   Any specific decimal precision for `roster_hours`/`declared_hours`/`actual_hours`
 *   beyond exact passthrough. `MismatchRow` is a bare TypeScript type, not a Zod schema —
 *   nothing in `grid.ts` fixes their scale the way `hoursString` (`enums.ts:476-477`) does
 *   for the T-1 grid. This file's own fixture values happen to follow that one-decimal
 *   convention, but no assertion below requires the wiring lane to match it exactly; each
 *   check reads back the SAME string this file put on the wire, not an invented format.
 *
 * ## Citations verified against this tree while writing this file
 *
 * Every line reference above and below was opened in this working tree today; none had
 * moved except the one `screen-permissions.spec.ts` line named above, which is called out
 * rather than silently corrected.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T13 = screenDef('T-13')

/** Decimal hours → whole seconds via the value type, never a bare `Number(x) * 3600`. */
const H = (hours: string) => Hours.fromDecimalHours(hours)

// ── the wired toolbar's catalogue (P3-T17, PD-286 — fixture-only edit, no assertion
// ── moved): the «الموقع» select reads `GET /api/sites` on mount, so `mount()` serves
// ── one `SiteRow`, exactly as t01.spec.tsx's own edit (a) does. The «القسم» select is
// ── lazy (useDepartments fires only once a site is picked) and no test picks one, so
// ── no departments route is served. ────────────────────────────────────────────────

const SITE_ROW: SiteRow = {
  id: 'JPMC',
  legal_entity_id: '01LEGALENTITY0000T13STUB1',
  client_id: '01CLIENT000000000T13STUB1',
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

// ── the fixture: three MismatchRow shapes, typed against the real contract (R-24), none of
// ── them reusing the prototype's own literal 260/310 (see the header's "reference cases") ──

/** PD-544: an untouched slider sends no band; each row carries its contract's resolved
 *  `grace_policy` band (24 h here), and the response-level echo is null. */
const RULE_BAND_SECONDS = 24 * 3600

/**
 * The JPMC rest-day reference case (gate.md item 12; `grid.ts:742-747`). One contract, one
 * row, three days worked on a pattern rest day preserved in `rest_days_worked` — a shape
 * `T13RosterMismatch.tsx`'s per-DAY `buildShiftRows` cannot produce even once wired to the
 * same data, because the array's existence is what lets a month collapse to one row at all.
 * `declared_hours` exceeds `roster_hours` (the client's roster covers the rest-day shifts
 * the internal pattern does not) while `actual_hours` sits close to `declared_hours` — the
 * callout's own logic (`T13RosterMismatch.tsx:218`): "كلا الجانبين صحيح" — so
 * `beyond_tolerance` is `false` here despite the roster/pattern gap, and no queue item was
 * raised for it.
 */
const ROW_JPMC: MismatchRow = {
  employment_contract_id: '01ECONTRACT0000000JPMC1',
  person_id: '01PERSON00000000000JPMC1',
  job_no: 'JPMC-771',
  name_ar: 'أنس القضاة',
  site_id: 'JPMC',
  department_id: null,
  department_name_ar: 'التعدين — شفت A',
  period: '2026-08',
  pattern_code: 'JPMC-ROT-A',
  pattern_label_ar: 'شفتات دوّارة',
  roster_hours: '186.0',
  declared_hours: '210.0',
  actual_hours: '208.5',
  deviation_vs_roster: { seconds: H('208.5').sub(H('186.0')).seconds },
  deviation_vs_declared: { seconds: H('208.5').sub(H('210.0')).seconds },
  beyond_tolerance: false,
  tolerance: { seconds: RULE_BAND_SECONDS },
  rest_days_worked: [5, 12, 19],
  review_queue_item_id: null,
}

/**
 * The Tadamon reference case (gate.md item 12), shaped like "260 vs 310" but at different
 * literal figures (see the header) — a monthly-fixed contract whose actual hours run well
 * past what the client declared. `roster_hours` (225.5) and `declared_hours` (232.1) are
 * DIFFERENT numbers on purpose: `T13RosterMismatch.tsx:80`'s `buildMonthlyRows` sets both
 * from the same local variable, so a row where they disagree cannot come from today's
 * prototype under any input.
 */
const ROW_TAD: MismatchRow = {
  employment_contract_id: '01ECONTRACT0000000TAD01',
  person_id: '01PERSON00000000000TAD01',
  job_no: 'TAD-014',
  name_ar: 'فراس الدلابيح',
  site_id: 'TAD',
  department_id: null,
  department_name_ar: null,
  period: '2026-08',
  pattern_code: 'TAD-MONTHLY',
  pattern_label_ar: 'شهري ثابت',
  roster_hours: '225.5',
  declared_hours: '232.1',
  actual_hours: '391.5',
  deviation_vs_roster: { seconds: H('391.5').sub(H('225.5')).seconds },
  deviation_vs_declared: { seconds: H('391.5').sub(H('232.1')).seconds },
  beyond_tolerance: true,
  tolerance: { seconds: RULE_BAND_SECONDS },
  rest_days_worked: [],
  review_queue_item_id: '01QUEUE00000000000TAD01',
}

/**
 * The edge case this file's "verdict is server-driven" claim needs (see the header):
 * `actual − declared` is a mere 0.5 h — far inside the slider's own 6 h default
 * (`T13RosterMismatch.tsx:105`) — yet the server flags `beyond_tolerance: true`. Only a
 * screen that reads this field, rather than recomputing `Math.abs(delta) > tolerance`
 * against its own slider state (`:114`), can ever render this row as a mismatch.
 */
const ROW_EDGE: MismatchRow = {
  employment_contract_id: '01ECONTRACT0000000EDGE1',
  person_id: '01PERSON00000000000EDGE1',
  job_no: 'CEM-EDGE-1',
  name_ar: 'عمر الطراونة',
  site_id: 'CEM',
  department_id: null,
  department_name_ar: 'الإنتاج',
  period: '2026-08',
  pattern_code: 'CEM-DAY',
  pattern_label_ar: 'نهاري ثابت',
  roster_hours: '180.0',
  declared_hours: '180.0',
  actual_hours: '180.5',
  deviation_vs_roster: { seconds: H('180.5').sub(H('180.0')).seconds },
  deviation_vs_declared: { seconds: H('180.5').sub(H('180.0')).seconds },
  beyond_tolerance: true,
  tolerance: { seconds: RULE_BAND_SECONDS },
  rest_days_worked: [],
  review_queue_item_id: '01QUEUE00000000000EDGE1',
}

const ALL_ROWS: readonly MismatchRow[] = [ROW_JPMC, ROW_TAD, ROW_EDGE]

/** One rollup row per site, each site holding exactly one of the three rows above — plain
 *  copies of that row's own figures rather than a re-derived sum, since row_count is 1. */
const ROLLUP: readonly MismatchRollupRow[] = [
  { site_id: 'JPMC', site_name_ar: 'الفوسفات — الشيدية', row_count: 1, roster_hours: ROW_JPMC.roster_hours, declared_hours: ROW_JPMC.declared_hours, actual_hours: ROW_JPMC.actual_hours, deviation_vs_roster: ROW_JPMC.deviation_vs_roster, deviation_vs_declared: ROW_JPMC.deviation_vs_declared, mismatch_count: 0 },
  { site_id: 'TAD', site_name_ar: 'التضامن', row_count: 1, roster_hours: ROW_TAD.roster_hours, declared_hours: ROW_TAD.declared_hours, actual_hours: ROW_TAD.actual_hours, deviation_vs_roster: ROW_TAD.deviation_vs_roster, deviation_vs_declared: ROW_TAD.deviation_vs_declared, mismatch_count: 1 },
  { site_id: 'CEM', site_name_ar: 'سمنترا', row_count: 1, roster_hours: ROW_EDGE.roster_hours, declared_hours: ROW_EDGE.declared_hours, actual_hours: ROW_EDGE.actual_hours, deviation_vs_roster: ROW_EDGE.deviation_vs_roster, deviation_vs_declared: ROW_EDGE.deviation_vs_declared, mismatch_count: 1 },
]

/**
 * The FULL-SCOPE totals (INV-9), summed with `Hours` — never a bare `+` over the three
 * strings — across ALL THREE rows regardless of which ones `mismatch_only` later narrows
 * `rows` down to (`grid.ts:698`: "narrows the rows, never the totals"). Named constants, not
 * inline literals, so the "never the totals" assertion below reads back the SAME number this
 * fixture put on the wire rather than a hand-typed one that could silently drift from it.
 */
const TOTAL_ACTUAL_HOURS_FULL_SCOPE = Hours.sum(ALL_ROWS.map((r) => H(r.actual_hours))).toDecimalHours().toString()
const TOTAL_MISMATCH_COUNT_FULL_SCOPE = ALL_ROWS.filter((r) => r.beyond_tolerance).length

/**
 * What a client that re-summed only the two rows `mismatch_only` leaves VISIBLE (TAD, EDGE)
 * would show instead of the true full-scope total above — the false-green this file's
 * "narrows the rows, never the totals" test exists to catch (mirrors `a09.spec.tsx`'s
 * "the footer is re-adding the visible rows instead of showing the server total").
 */
const NAIVE_RESUM_OF_THE_TWO_VISIBLE_ROWS = Hours.sum([H(ROW_TAD.actual_hours), H(ROW_EDGE.actual_hours)])
  .toDecimalHours()
  .toString()

/** The slider moved to 6 h — the value the old test sent as a unit trap (6 → 21,600 s). */
const SLIDER_HOURS = 6
const SLIDER_SECONDS = SLIDER_HOURS * 3600

function totalsOf(rows: readonly MismatchRow[]): MismatchResponse['totals'] {
  return {
    roster_hours: Hours.sum(rows.map((r) => H(r.roster_hours))).toDecimalHours().toString(),
    declared_hours: Hours.sum(rows.map((r) => H(r.declared_hours ?? '0'))).toDecimalHours().toString(),
    actual_hours: Hours.sum(rows.map((r) => H(r.actual_hours))).toDecimalHours().toString(),
    deviation_vs_roster: { seconds: Hours.sum(rows.map((r) => Hours.fromSeconds(r.deviation_vs_roster.seconds))).seconds },
    deviation_vs_declared: { seconds: Hours.sum(rows.map((r) => Hours.fromSeconds(r.deviation_vs_declared?.seconds ?? 0))).seconds },
    mismatch_count: TOTAL_MISMATCH_COUNT_FULL_SCOPE,
  }
}

/** `mismatch_only=false` (the default, `T13RosterMismatch.tsx:106`): all three rows returned. */
const DEFAULT_RESPONSE: MismatchResponse = {
  period: '2026-08',
  tolerance: null,
  rows: ALL_ROWS,
  total_row_count: ALL_ROWS.length,
  totals: totalsOf(ALL_ROWS),
  rollup: ROLLUP,
  trace_id: '01TRACE00000000000MISM01',
}

/**
 * `mismatch_only=true`: `rows` narrows to the two flagged contracts, but `totals` and
 * `rollup` are carried over UNCHANGED from `DEFAULT_RESPONSE` — the full scope, exactly as
 * `grid.ts:698`'s own comment requires. Built by spreading `DEFAULT_RESPONSE` rather than
 * retyping `totals`, so the two literally cannot drift apart by a copy-paste slip.
 */
const MISMATCH_ONLY_RESPONSE: MismatchResponse = {
  ...DEFAULT_RESPONSE,
  rows: [ROW_TAD, ROW_EDGE],
  total_row_count: 2,
}

// ── the fetch stub (PD-164 / A.6 — no msw, built in-file) ────────────────────────────

type Recorded = { method: string; path: string; query: URLSearchParams }

let calls: Recorded[] = []
let pagedRowsOverride: readonly MismatchRow[] | null = null

beforeEach(() => {
  // The screen opens on the business clock's month (MonthPicker); pin it to the seeded August so
  // the fixtures stay reachable whatever year the suite runs in. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-08-31T09:00:00Z'))
  calls = []
  pagedRowsOverride = null
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
      }
      calls.push(recorded)

      if (recorded.method === 'GET' && recorded.path === '/api/sites') {
        // PD-286 — the wired toolbar's «الموقع» select reads this on mount.
        return Promise.resolve(
          new Response(JSON.stringify({ rows: [SITE_ROW], total_row_count: 1, totals: {} }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        )
      }

      if (recorded.method === 'GET' && recorded.path === '/api/attendance/mismatch') {
        // A fresh Response per call, never a shared one — a body stream can be consumed once
        // (a09.spec.tsx's fetch stub states the same reason).
        const selected = recorded.query.get('mismatch_only') === 'true' ? MISMATCH_ONLY_RESPONSE : DEFAULT_RESPONSE
        const fullRows = pagedRowsOverride ?? selected.rows
        const page = Number(recorded.query.get('page') ?? '1')
        const limit = Number(recorded.query.get('limit') ?? '50')
        const body = {
          ...selected,
          rows: fullRows.slice((page - 1) * limit, page * limit),
          total_row_count: fullRows.length,
          totals: pagedRowsOverride ? totalsOf(fullRows) : selected.totals,
        }
        return Promise.resolve(
          new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }),
        )
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'NoRouteInSpec',
            message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
            message_en: `t13.spec.tsx has no route for ${recorded.method} ${url.pathname}${url.search}`,
          }),
          { status: 501, headers: { 'content-type': 'application/json' } },
        ),
      )
    }),
  )
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T13.path]}>
        <T13RosterMismatch screen={T13} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, path: string) {
  return calls.filter((c) => c.method === method && c.path === path)
}

async function waitForMismatchFetch(atLeast = 1) {
  await waitFor(() =>
    expect(
      callsTo('GET', '/api/attendance/mismatch').length,
      'no GET /api/attendance/mismatch was ever sent — T13RosterMismatch.tsx still builds ' +
        'ROWS_BY_MONTH from packages/seed-data (T13RosterMismatch.tsx:86-97) instead of the ' +
        'wired endpoint',
    ).toBeGreaterThanOrEqual(atLeast),
  )
}

/**
 * The main three-way comparison `<Card title="المقارنة الثلاثية …">` (`:227-236`), which
 * renders BEFORE the per-site rollup `<Card title="ملخص حسب الموقع">` (`:238-240`) in
 * JSX/DOM order — so index 0 is always the comparison table, never the rollup. Mirrors
 * `t12.spec.tsx`'s identical "first `<table>` in DOM order" reasoning for the same class of
 * ambiguity.
 */
function mainTable(): HTMLElement {
  const table = document.querySelectorAll('table')[0]
  if (!table) throw new Error('no <table> rendered for the comparison table')
  return table as HTMLElement
}

/** Every row in the main table whose text mentions this job number — plural, so a caller
 *  can assert there is exactly ONE rather than merely that there is at least one. */
/** PD-243: `job_no` is `string | null` on the wire; a fixture row this helper looks up must carry one. */
function rowsFor(jobNo: string | null): HTMLElement[] {
  if (jobNo === null) throw new Error('rowsFor: the fixture row has no job_no to look up by')
  return within(mainTable())
    .getAllByRole('row')
    .filter((r) => (r.textContent ?? '').includes(jobNo))
}

function rowFor(jobNo: string | null): HTMLElement {
  const [row] = rowsFor(jobNo)
  if (!row) {
    throw new Error(
      `no row in the main comparison table renders job_no ${jobNo} — is GET /api/attendance/mismatch wired yet?`,
    )
  }
  return row
}

// ═══════════════════════════════════════════════════════════════════════════
// category (c)'s precondition: the prototype mounts cleanly, against its own data
// ═══════════════════════════════════════════════════════════════════════════

describe('the landed prototype mounts cleanly against its own local dataset', () => {
  it('renders the toolbar and both comparison tables without throwing', () => {
    mount()
    expect(screen.getByText('حد التسامح')).toBeTruthy()
    expect(screen.getByText('المقارنة الثلاثية — النمط × الروستر المصرَّح × الفعلي')).toBeTruthy()
    expect(screen.getByText('ملخص حسب الموقع')).toBeTruthy()
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// spec.md §2.17 / §4:444 / §5:473 — T-13 must ask the server, not build rows locally
// ═══════════════════════════════════════════════════════════════════════════

describe('T-13 asks the server for the three-way mismatch on mount (useMismatch)', () => {
  it('sends GET /api/attendance/mismatch', async () => {
    mount()
    await waitForMismatchFetch()
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// R-24 / PD-159 — the query is mismatchQuerySchema's strictObject, never spec §4's
// retired "scope=&tolerance=" shape, and the period is zero-padded
// ═══════════════════════════════════════════════════════════════════════════

describe('the request shape is mismatchQuerySchema, never spec §4\'s retired prose (grid.ts:684-700, PD-159)', () => {
  // Each `it` below wraps its OWN real assertion in `waitFor`, rather than gating on a
  // separate "did the request happen" check first — t12.spec.tsx's own stated reason
  // applies verbatim: it gives THIS failure its own on-topic message today (nothing has
  // been sent) and still lets the same condition settle asynchronously once wired, at
  // which point a WRONG shape reports specifically, rather than "no call yet" swallowing it.
  it('never sends a bare `scope` or `tolerance` key, and the slider\'s hours cross the wire as integer `tolerance_seconds`', async () => {
    mount()
    await waitFor(() => {
      const [call] = callsTo('GET', '/api/attendance/mismatch')
      expect(call, 'no GET /api/attendance/mismatch has been sent').toBeTruthy()

      // grid.ts:686 — the four filters ARE the scope; there is no fifth `scope` field.
      expect(
        call!.query.has('scope'),
        'the request carries a `scope` key — mismatchQuerySchema is a strictObject with no ' +
          'such field and would refuse this request outright (grid.ts:684-687)',
      ).toBe(false)
      // grid.ts:696 names the field `tolerance_seconds`, never bare `tolerance`.
      expect(
        call!.query.has('tolerance'),
        'the request carries a bare `tolerance` key instead of `tolerance_seconds` ' +
          '(grid.ts:691-696)',
      ).toBe(false)

      // PD-544: untouched, the screen names NO band — the server judges each row against
      // its contract's own `grace_policy` band, the one the detector raises items against.
      expect(
        call!.query.has('tolerance_seconds'),
        'an untouched slider sent `tolerance_seconds` — the rule band per contract (PD-544) ' +
          'is only applied when the request names none',
      ).toBe(false)
    })

    // The unit correction itself: the slider's 6 hours must become 21,600 seconds, never
    // the bare `6` (a 3,600× error every row would silently pass).
    fireEvent.change(screen.getByLabelText('حد التسامح بالساعات'), { target: { value: String(SLIDER_HOURS) } })
    await waitFor(() => {
      const moved = callsTo('GET', '/api/attendance/mismatch').at(-1)
      expect(
        moved!.query.get('tolerance_seconds'),
        `tolerance_seconds is "${moved!.query.get('tolerance_seconds')}" — the slider's ${SLIDER_HOURS} hours ` +
          `must cross the wire as ${SLIDER_SECONDS} integer seconds (grid.ts:691-696)`,
      ).toBe(String(SLIDER_SECONDS))
    })
  })

  it('says the band comes from the rule while the slider is untouched, and offers the way back once moved', async () => {
    mount()
    await waitForMismatchFetch()
    expect(await screen.findByText('حسب القاعدة')).toBeTruthy()
    expect(screen.getByText(/حسب قاعدة سياسة السماحية/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('حد التسامح بالساعات'), { target: { value: String(SLIDER_HOURS) } })
    fireEvent.click(await screen.findByText('العودة إلى القاعدة'))
    await waitFor(() => expect(callsTo('GET', '/api/attendance/mismatch').at(-1)!.query.has('tolerance_seconds')).toBe(false))
  })

  it('sends the period zero-padded ("2026-08"), never the screen\'s own un-padded state key ("2026-8")', async () => {
    mount()
    await waitFor(() => {
      const [call] = callsTo('GET', '/api/attendance/mismatch')
      expect(call, 'no GET /api/attendance/mismatch has been sent').toBeTruthy()

      // T13RosterMismatch.tsx:102 builds `monthKey` as `${year}-${month}` with
      // SEED_PERIOD.month a plain number (8) — "2026-8", which periodString
      // (common.ts:26, `^\d{4}-(0[1-9]|1[0-2])$`) refuses.
      expect(
        call!.query.get('period'),
        `period is "${call!.query.get('period')}" — periodString requires two month digits; ` +
          'the screen\'s own local state key ("2026-8") is not a valid period',
      ).toBe('2026-08')
    })
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// grid.ts:742-747 — one row per CONTRACT-MONTH, never one per day worked
// ═══════════════════════════════════════════════════════════════════════════

describe('the JPMC reference contract is ONE row, not one per rest day worked (grid.ts:742-747)', () => {
  it('renders exactly one row for the contract, despite three rest days worked in the month', async () => {
    mount()
    await waitFor(() => {
      const rows = rowsFor(ROW_JPMC.job_no)
      expect(
        rows.length,
        `${rows.length} rows render for ${ROW_JPMC.job_no} — a MismatchRow carries no day ` +
          'field at all (grid.ts:703-750), so the wired table can only ever hold one row per ' +
          'contract-month, never one per rest day worked',
      ).toBe(1)
    })
  })

  it('shows «عمل بيوم راحة» once for that contract, never once per rest day in `rest_days_worked`', async () => {
    expect(ROW_JPMC.rest_days_worked.length, 'this fixture worked three rest days').toBe(3)
    mount()
    await waitFor(() => {
      const badges = within(rowFor(ROW_JPMC.job_no)).getAllByText('عمل بيوم راحة')
      expect(
        badges.length,
        'the badge renders more than once for a single contract-month row — ' +
          '`rest_days_worked` is one array on one row (grid.ts:742-747), not three rows',
      ).toBe(1)
    })
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// grid.ts:675-682 (BR-24's margin) — pattern and declared hours are independent numbers
// ═══════════════════════════════════════════════════════════════════════════

describe('the pattern-demanded hours and the client-declared hours are independent (BR-24, grid.ts:675-682)', () => {
  it('renders two DIFFERENT figures for the Tadamon-shaped monthly contract, never the prototype\'s forced equality (T13RosterMismatch.tsx:80)', async () => {
    expect(ROW_TAD.roster_hours).not.toBe(ROW_TAD.declared_hours)
    mount()
    await waitFor(() => {
      const row = rowFor(ROW_TAD.job_no)
      expect(
        row.textContent,
        `the row is missing the pattern-demanded figure "${ROW_TAD.roster_hours}"`,
      ).toContain(ROW_TAD.roster_hours)
      expect(
        row.textContent,
        `the row is missing the client-declared figure "${ROW_TAD.declared_hours}"`,
      ).toContain(ROW_TAD.declared_hours)
    })
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// grid.ts:740 — the verdict is the server's `beyond_tolerance`, never a client recompute
// against the slider's own current value (T13RosterMismatch.tsx:114)
// ═══════════════════════════════════════════════════════════════════════════

describe('the mismatch verdict is the server\'s `beyond_tolerance`, never `Math.abs(delta) > slider tolerance` recomputed on the client', () => {
  it('flags the edge-case row «تعارض» even though its own gap (0.5 h) is far under the slider\'s 6 h default', async () => {
    mount()
    await waitFor(() => {
      const row = rowFor(ROW_EDGE.job_no)
      expect(
        within(row).queryByText('تعارض'),
        'the row does not read «تعارض» — a client recompute of Math.abs(0.5) > 6 would say ' +
          '«متوافق», which is what T13RosterMismatch.tsx:114 computes today; only reading ' +
          'the response\'s own `beyond_tolerance: true` (grid.ts:740) gets this row right',
      ).toBeTruthy()
      expect(within(row).queryByText('متوافق')).toBeNull()
    })
  })

  it('the «تعارضات عند الحد الحالي» KPI states the server\'s totals.mismatch_count, not a recount that a naive slider-based filter would give', async () => {
    mount()

    // A client that recomputed mismatches as Math.abs(delta) > the 6 h slider default would
    // count only ROW_TAD (its 159.4 h gap) and miss ROW_EDGE (0.5 h, but server-flagged) —
    // landing on 1, not the true 2. Asserted against the named constant this fixture itself
    // put on the wire, never a hand-typed "2".
    await waitFor(() => {
      const value = screen.getByText('تعارضات عند الحد الحالي').nextElementSibling
      expect(
        value?.textContent,
        `the KPI reads "${value?.textContent}" — the server's totals.mismatch_count is ` +
          `${TOTAL_MISMATCH_COUNT_FULL_SCOPE}; a naive per-row Math.abs(delta) > 6h recount ` +
          'would land on 1 by missing the edge-case row',
      ).toBe(String(TOTAL_MISMATCH_COUNT_FULL_SCOPE))
    })
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// grid.ts:698 / INV-9 — «التعارضات فقط» narrows the ROWS the server returns, never the
// TOTALS; it is a real query param, never an in-browser filter of an already-fetched list
// ═══════════════════════════════════════════════════════════════════════════

describe('«التعارضات فقط» is a real query parameter that narrows rows without narrowing totals (grid.ts:698, INV-9)', () => {
  it('checking the box sends a SECOND request with mismatch_only=true', async () => {
    mount()
    await waitForMismatchFetch()

    fireEvent.click(screen.getByLabelText('التعارضات فقط'))

    await waitForMismatchFetch(2)
    const [, second] = callsTo('GET', '/api/attendance/mismatch')
    expect(
      second?.query.get('mismatch_only'),
      'checking «التعارضات فقط» sent no request with mismatch_only=true — the screen is ' +
        'still narrowing its own already-fetched local array (T13RosterMismatch.tsx:117-120) ' +
        'rather than asking the server',
    ).toBe('true')
  })

  it('shows the server\'s full-scope actual-hours total, never a re-sum of only the now-visible rows', async () => {
    mount()
    await waitForMismatchFetch()
    fireEvent.click(screen.getByLabelText('التعارضات فقط'))
    await waitForMismatchFetch(2)

    // Once mismatch_only=true narrows `rows` to [ROW_TAD, ROW_EDGE], the DataTable's own
    // per-column `total` callback (DataTable.tsx:27-28) re-sums whatever rows it is GIVEN —
    // exactly the false green PD-153 / a09.spec.tsx's dry-run report both name: a footer
    // that looks plausible and is wrong by exactly the rows mismatch_only hid from view.
    await waitFor(() => {
      const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
      expect(
        text,
        `the page shows "${NAIVE_RESUM_OF_THE_TWO_VISIBLE_ROWS}" instead of the server's ` +
          `full-scope total "${TOTAL_ACTUAL_HOURS_FULL_SCOPE}" — the footer is re-adding ` +
          'only the two rows mismatch_only left visible, dropping ROW_JPMC\'s hours entirely',
      ).toContain(TOTAL_ACTUAL_HOURS_FULL_SCOPE)
      expect(text).not.toContain(NAIVE_RESUM_OF_THE_TWO_VISIBLE_ROWS)
    })
  })
})

describe('T-13 mismatch list pagination (§8)', () => {
  it('uses the exact page window and resets when the server mismatch filter changes', async () => {
    pagedRowsOverride = Array.from({ length: 51 }, (_, index) => ({
      ...ROW_JPMC,
      employment_contract_id: `01ECONTRACT0000000P${String(index + 1).padStart(3, '0')}`,
      person_id: `01PERSON00000000000P${String(index + 1).padStart(3, '0')}`,
      id: `MISMATCH-PAGE-${index + 1}`,
      job_no: `MISMATCH-PAGE-${index + 1}`,
    }))
    mount()

    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 1 من 2'))
    const firstCall = callsTo('GET', '/api/attendance/mismatch')[0]
    expect(firstCall?.query.get('page')).toBe('1')
    expect(firstCall?.query.get('limit')).toBe('50')
    expect(firstCall?.query.get('period')).toBe('2026-08')

    fireEvent.click(screen.getByRole('button', { name: 'الصفحة التالية' }))
    await waitFor(() => expect(document.body.textContent ?? '').toContain('صفحة 2 من 2'))
    const secondCall = callsTo('GET', '/api/attendance/mismatch').find((call) => call.query.get('page') === '2')
    expect(secondCall?.query.get('limit')).toBe('50')

    fireEvent.click(screen.getByLabelText('التعارضات فقط'))
    await waitFor(() => {
      const filteredCall = callsTo('GET', '/api/attendance/mismatch').filter((call) => call.query.get('mismatch_only') === 'true').at(-1)
      expect(filteredCall?.query.get('page')).toBe('1')
      expect(filteredCall?.query.get('limit')).toBe('50')
    })
  })
})
