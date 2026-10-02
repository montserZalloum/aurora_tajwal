import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BreakdownEntry,
  PersonListRow,
  RequiredHoursResponse,
  RosterHoursResponse,
  TransitionDayRow,
} from '@tajwal/contracts'
import { employeesBySite } from '@tajwal/seed-data'
import R07Matloub from '../../src/pages/roster/R07Matloub'
import { TESTIDS } from '../../src/testids'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R-7 «عرض المطلوب» against the real API (phase-2 spec §2.4 and §5, README §6).
 *
 * The screen is one idea, and it is the idea `PRD-INV-2` is named after: **المطلوب is
 * never stored, and this screen cannot write it.** It is a projection of the assignment
 * segments, the pattern days, the transition-day overrides, the holidays and the special
 * periods, recomputed on read (`projections/read.ts` refreshes inside its own transaction
 * and reads back on the same handle before it commits). The previous vendor's engagement
 * ended on the opposite decision — one Phosphate pattern ranges 168 to 204 across a single
 * year, and a stored number the roster moves underneath is wrong for as long as nobody
 * looks.
 *
 * The second idea is `PRD-INV-22`, and it is why there are TWO numbers side by side rather
 * than one:
 *
 *   **المطلوب** is what the roster demands OF THE EMPLOYEE. A public holiday demands
 *   nothing, so a PH day leaves it entirely.
 *   **`roster_hours`** is what the PATTERN demanded, public holidays included at the day's
 *   own hours, and `BR-6a`'s rest proration reads it and nothing else does.
 *
 * The PRD used one word for both. For Cementra's `M` in May 2026 they differ by forty
 * hours, and every one of those hours is either owed or not owed depending on which word
 * the reader had in mind. A screen that showed one of them under the other's label would
 * be the whole defect, restated in the UI — so this file asserts that the two are labelled
 * distinctly, that they come from two different endpoints, and that on a month with one
 * public holiday they differ by EXACTLY that day's pattern seconds and by nothing else.
 *
 * This file automates gate.md §3 check 8 in full — *"R-7: that employee's month shows
 * المطلوب and `roster_hours` side by side; the breakdown lists the override day as «يوم
 * انتقال» with 6 + 6; switching the face changes only special-period days; no edit control
 * exists"* — plus §5's R-7 bullet: `useRequiredHours()`, `useRosterHours()`, the breakdown
 * rendered through `<WhyThisNumber>` and the `face` switch.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * `SITES`, `PATTERNS`, `CYCLES`, `ASSIGNMENTS`, `HOLIDAYS_2026`, `SEED_PERIOD` and
 * `employeesBySite` from `src/data` and SYNTHESISES both numbers with `walkPattern()` — a
 * module-level `CYCLE_DAY_HOURS` map, an `i % 3` fallback pattern lookup and a 12-month
 * spread computed by walking the same invented cycle twelve times. Every assertion below
 * fails against that, and that is the point.
 *
 * Written red for the wiring lane (P2); made green by `app/src/api/rostering.ts` +
 * `R07Matloub.tsx`.
 *
 * Five choices worth stating once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. msw is not installed, and
 *   `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and the sixteen phase-1 page
 *   specs already share this pattern. One convention beats two. Each reply is built INSIDE
 *   the mock so every call gets a fresh `Response`: a body stream can be consumed once, and
 *   `useRequiredHours` and `useRosterHours` both fire on every month.
 *
 *   No `app/src/api/rostering.ts` is imported. That module does not exist yet — the wiring
 *   lane creates it — and importing it would break `pnpm typecheck`, which is part of the
 *   gate. A spec that cannot compile is not a red test, it is a broken build. So the PAGE
 *   is imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends, taken off the landed code.
 *   `RequiredHoursResponse`, `RosterHoursResponse`, `BreakdownEntry`, `TransitionDayRow`
 *   and `PersonListRow` are imported from `@tajwal/contracts` rather than retyped, and —
 *   this is the trap three phase-2 specs already fell into (PD-94) — **`GET /required-hours`,
 *   `GET /roster-hours` and `GET /transition-days` all answer in the LIST ENVELOPE**
 *   `{rows, total_row_count, totals}` (`projection.controller.ts`, `transition-day.controller.ts`,
 *   CONVENTIONS §4 / INV-9), not as a bare object. The numbers live at `rows[0].required.seconds`,
 *   not at `body.required.seconds`. The breakdown entries below are built to the rules
 *   migrations `0204_refresh_rostering_projection.sql` and `0207_transition_day_boundary_
 *   split.sql` actually apply: an OVERRIDE day carries `pattern_code: null` (the pattern
 *   code column is filled only from a covering segment) and — this is 0207, the fix P2 had
 *   to land after 0204 hard-coded it FALSE — `boundary_split: true` exactly when the flip
 *   stored TWO non-zero halves, read off `outgoing_seconds > 0 AND incoming_seconds > 0`
 *   and never off the rule name (`split_at_handover` on an edge handover is a whole
 *   transfer; `double_shift` is a split). A REST day and a `none` day carry
 *   `special_period: null` even inside a window, and a `public_holiday` day keeps its
 *   `roster_seconds` while its `required_seconds` is zero.
 *
 *   No case asks for a reason, an `Idempotency-Key` or a confirmation step, because **this
 *   screen sends nothing**. `projection.ts` in the contracts package has no write schema at
 *   all — "THERE IS NO WRITE SCHEMA IN THIS FILE, AND THAT IS THE POINT" — and
 *   `inv-02-no-write-path.spec.ts` refuses a mutating method on these three routes by
 *   reading the real Express router. A spec that asked R-7 for a save button would be
 *   asking the wiring lane to build the defect the invariant exists to prevent.
 *
 *   The dates are NOT computed from the clock, and that is deliberate here. On A-1 the
 *   dates were form input compared against `today()`; on R-7 every date is the SERVER's
 *   answer — the fixture is two months the corpus fixes: **June 2026**, the `G4` flip month
 *   (A1 → A2 effective Sunday 2026-06-14, `split_at_handover`, transition day 6 h + 6 h,
 *   June المطلوب 174 h against the 162 h a segment-only walk would report — gate §2a), and
 *   **March 2026**, whose first nineteen days Ramadan covers (`[2026-02-18, 2026-03-20)`,
 *   PD-64, the same window `gates/p2/required-hours-faces.spec.ts` seeds). The one
 *   clock-dependent thing — which month the screen opens on — is deliberately not asserted:
 *   §5 does not decide it, and the prototype takes it from `SEED_PERIOD` («آب 2026»),
 *   which is a fake-data constant a wired screen may not read. Every case below picks its
 *   own month through the month control instead, which is also the statement that the month
 *   control drives the SERVER.
 *
 * New surface this file names (the API's breakdown is per DATE and the prototype's detail
 * table is per SEGMENT, so these names are part of the specification the wiring lane builds
 * to):
 *
 *   The detail table becomes a DAY table. `BreakdownEntry` is one entry per employed date
 *   (`projection.ts`; ≤ 31 per row by spec §7) and carries no segment identity beyond
 *   `pattern_code` — a per-segment table cannot list «يوم انتقال» at all, which is what
 *   gate §3.8 asks for. The wiring lane may group the days by pattern; each day's own facts
 *   must be on screen, whether in a table or inside the `<WhyThisNumber>` trace (this file
 *   opens every trace before it reads, and does not care which of the two the lane chose).
 *   The three `day_kind`s read «عمل» / «راحة» / «عطلة رسمية»; an `override` day reads «يوم
 *   انتقال» (gate §3.8's own words) and shows its two halves under R-11's existing words
 *   «النمط الخارج» / «النمط الداخل»; a `source: none` day says NO ROSTER WAS FILED — «بلا
 *   إسناد» — which is a different fact from a rest day, and the file asserts the two do not
 *   read alike. The face switch is «الوجه», offering «الرواتب» and «الفوترة»; it may be a
 *   `Segmented` or a select, and the file accepts either.
 *
 * Deliberately not asserted: `employed_days`, `absence_reduction` / `absence_source` (zero
 * until phase 3 has absences, and no gate item walks them), `computed_at` and `inputs_hash`.
 * They are in every fixture body so a wiring that renders them is not rendering a guess.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const R7 = screenDef('R-7')

// ── the world ───────────────────────────────────────────────────────────────

const HOUR = 3600
/** A boundary Sunday. `A1` has 58 of them across the 403-day plan, and every one is a Sunday. */
const H6 = 6 * HOUR
const H8 = 8 * HOUR
/** Ramadan ×0.75 on a twelve-hour day — one of the two mappings the corpus confirms (س7). */
const H9 = 9 * HOUR
const H12 = 12 * HOUR
/** ×0.90 on twelve hours = 10.8 h, in seconds because 10.8 is not a binary float. */
const H10_8 = 38_880

type MonthChoice = { month: string; label: string }

/** The `G4` month: the mid-month flip, its transition day, and one public holiday. */
const JUNE: MonthChoice = { month: '06', label: 'حزيران' }
/** The Ramadan month: `[2026-02-18, 2026-03-20)` covers 1–19 March (PD-64). */
const MARCH: MonthChoice = { month: '03', label: 'آذار' }

type Person = { personId: string; contractId: string; name: string; jobNumber: string }

const AHMAD: Person = {
  personId: '01JPERSON00000000000AHM1',
  contractId: '01JEMPCONTRACT000000EC01',
  name: 'أحمد سالم الرواشدة',
  jobNumber: '10427',
}

const YOUSEF: Person = {
  personId: '01JPERSON00000000000YSF2',
  contractId: '01JEMPCONTRACT000000EC02',
  name: 'يوسف عبد الله المجالي',
  jobNumber: '10431',
}

const NADIA: Person = {
  personId: '01JPERSON00000000000NDA3',
  contractId: '01JEMPCONTRACT000000EC03',
  name: 'نادية حسن العموش',
  jobNumber: '10446',
}

const PEOPLE = [AHMAD, YOUSEF, NADIA]

/**
 * The prototype's own population for the site R-7 opens on. Nothing here was ever sent by
 * a server: `EMPLOYEES` is generated by a seeded RNG and its job numbers all sit in the
 * 80000 band, so a single one of them on screen means the screen is still reading
 * `packages/seed-data` — the fallback CONVENTIONS §6 says a wired screen DELETES rather
 * than comments out.
 */
const PROTOTYPE_JOB_NUMBERS = employeesBySite('JPMC').map((employee) => employee.jobNo)

// ── the breakdown, one entry per employed date ───────────────────────────────
//
// Built to migration 0204's own CASE arms, not to the prose: `pattern_code` and
// `boundary_split` are filled only from a covering SEGMENT (an override day has neither),
// `special_period` is nulled on a rest day and on a `none` day even when a window covers
// the date, and a `public_holiday` day keeps its roster seconds while its required seconds
// are zero — which is the entire difference between the two quantities.

type Day = Omit<BreakdownEntry, 'date'>

const work = (seconds: number, pattern: string): Day => ({
  source: 'segment',
  pattern_code: pattern,
  day_kind: 'work',
  required_seconds: seconds,
  roster_seconds: seconds,
  special_period: null,
  boundary_split: false,
})

const rest = (pattern: string): Day => ({
  source: 'segment',
  pattern_code: pattern,
  day_kind: 'rest',
  required_seconds: 0,
  roster_seconds: 0,
  special_period: null,
  boundary_split: false,
})

/** A PH day demands nothing of the man and everything of the pattern (PRD-INV-22). */
const holiday = (seconds: number, pattern: string): Day => ({
  ...work(seconds, pattern),
  day_kind: 'public_holiday',
  required_seconds: 0,
  roster_seconds: seconds,
})

/**
 * The half-day at a shift block's boundary — `FR-ROS-3a`, and always a Sunday, and only
 * ever on A1. The corpus fixes this: across the 403-day plan A1 and B1 have 58 six-hour
 * Sundays each and **A2 and B2 have 0** (gate §2, `b3-phosphate-403-day-plan.spec.ts`),
 * because the evening pattern's handover falls on the window's own edge and transfers the
 * day whole (`generator-handover-split.spec.ts`: 18:00–06:00 @ 18:00 ⇒ no split).
 */
const boundary = (seconds: number, pattern: string): Day => ({
  ...work(seconds, pattern),
  boundary_split: true,
})

/**
 * The flip's own day. `source: 'override'` means the walk read `transition_day_override`
 * FIRST and never reached the segment (spec §2.4) — which is why `pattern_code` is null
 * here and why the two halves' SIZES can only come from `GET /transition-days`.
 *
 * `boundary_split` is TRUE, and that is migration 0207 rather than 0204: 0204 hard-coded
 * the flag false on the override path, so the one day in a man's month that is genuinely
 * two crews' halves came back to R-4 and R-7 as an ordinary whole day. The rule is the two
 * halves the flip stored — `outgoing_seconds > 0 AND incoming_seconds > 0` — so this
 * helper takes them, and a caller passing a whole transfer (`0 + 43,200`) gets `false`.
 */
const transitionDay = (outgoing: number, incoming: number): Day => ({
  source: 'override',
  pattern_code: null,
  day_kind: 'work',
  required_seconds: outgoing + incoming,
  roster_seconds: outgoing + incoming,
  special_period: null,
  boundary_split: outgoing > 0 && incoming > 0,
})

/** No segment covered the date at all. A REAL ANSWER, and not a zero. */
const unrostered: Day = {
  source: 'none',
  pattern_code: null,
  day_kind: null,
  required_seconds: 0,
  roster_seconds: 0,
  special_period: null,
  boundary_split: false,
}

const RAMADAN_ID = '01JSPECIALPERIOD00RMD2026'
const RAMADAN_NAME = 'رمضان ٢٠٢٦'
/** NUMERIC(10,4) crossing the wire as text. It is never parsed on this side (INV-5). */
const RAMADAN_RATIO = '0.7500'
/** The row-level BILLING override, the pair `resolveFace()` consults before the contract. */
const BILLING_RATIO = '0.9000'

const adjusted = (
  seconds: number,
  pattern: string,
  face: 'payroll' | 'billing',
  value: string,
): Day => ({
  ...work(seconds, pattern),
  special_period: {
    id: RAMADAN_ID,
    name_ar: RAMADAN_NAME,
    adjust_kind: 'ratio',
    adjust_value: value,
    face,
  },
})

/** Lays consecutive dates over a run-length description of a month. */
function month(period: string, runs: readonly (readonly [number, Day])[]): BreakdownEntry[] {
  const out: BreakdownEntry[] = []
  for (const [count, day] of runs) {
    for (let i = 0; i < count; i++) {
      out.push({ ...day, date: `${period}-${String(out.length + 1).padStart(2, '0')}` })
    }
  }
  return out
}

const JUNE_PERIOD = '2026-06'
const MARCH_PERIOD = '2026-03'

/**
 * Ahmad's June: the `G4` case (gate §2, `g4-single-employee-midmonth-flip.spec.ts`).
 *
 * Thirteen twelve-hour days, one six-hour boundary Sunday on the OUTGOING A1 half of the
 * month (A2 has none — see `boundary()`), the flip's own transition day on Sunday
 * 2026-06-14, one public holiday on a work day, one date no segment covers, and thirteen
 * rest days — thirty entries for thirty days.
 */
const AHMAD_JUNE = month(JUNE_PERIOD, [
  [4, work(H12, 'A1')], // 01–04
  [1, holiday(H12, 'A1')], // 05 — the only PH of the month
  [1, work(H12, 'A1')], // 06
  [1, boundary(H6, 'A1')], // 07 — Sunday, A1's half-day at the block boundary
  [6, rest('A1')], // 08–13, the outgoing crew's off block
  [1, transitionDay(H6, H6)], // 14 — Sunday, 6 h A1 out + 6 h A2 in
  [6, work(H12, 'A2')], // 15–20
  [7, rest('A2')], // 21–27
  [2, work(H12, 'A2')], // 28–29
  [1, unrostered], // 30 — the segment closed and the next one starts in July
])

/**
 * 13 × 12 h + 6 h + 12 h = **174 h**. Gate §2a states this number twice: June's المطلوب is
 * 174 h WITH the override and 162 h without it, because confirm gives the 14th to the
 * incoming segment and A2 rests that day — a segment-only walk loses BOTH halves, not one.
 */
const AHMAD_JUNE_REQUIRED = 626_400
/** The same walk with the public holiday counted at the day's own hours: 174 + 12 = **186 h**. */
const AHMAD_JUNE_ROSTER = 669_600
/** The gap, and there is only one thing in it: 2026-06-05, one twelve-hour PH day. */
const AHMAD_JUNE_PH_GAP = H12

/** Twenty-one eight-hour days on a monthly pattern, no holiday inside them: the two coincide. */
const YOUSEF_JUNE = month(JUNE_PERIOD, [
  [21, work(H8, 'M')],
  [9, rest('M')],
])
const YOUSEF_JUNE_REQUIRED = 604_800 // 168 h

/** Twenty-six eight-hour days and one PH: 208 h demanded of the man, 216 h of the pattern. */
const NADIA_JUNE = month(JUNE_PERIOD, [
  [26, work(H8, 'KK')],
  [1, holiday(H8, 'KK')],
  [3, rest('KK')],
])
const NADIA_JUNE_REQUIRED = 748_800 // 208 h
const NADIA_JUNE_ROSTER = 777_600 // 216 h

/** What the three rows sum to — 550 h and 570 h, over three employees and no more. */
const JUNE_TOTAL_REQUIRED = 1_980_000
const JUNE_TOTAL_ROSTER = 2_052_000

/**
 * Ahmad's March, payroll face. Ramadan covers 1–19; ten of those days are work days and
 * each is reduced 12 h → 9 h. The rest days inside the window are NOT named by the window
 * (0204 nulls `special_period` on a rest day) because nothing was adjusted on them.
 */
const AHMAD_MARCH_PAYROLL = month(MARCH_PERIOD, [
  [5, adjusted(H9, 'A1', 'payroll', RAMADAN_RATIO)], // 01–05, inside
  [7, rest('A1')], // 06–12, inside but rest
  [5, adjusted(H9, 'A1', 'payroll', RAMADAN_RATIO)], // 13–17, inside
  [2, rest('A1')], // 18–19, the last two days of the window
  [6, work(H12, 'A1')], // 20–25, outside — `valid_to` is the first excluded day
  [6, rest('A1')], // 26–31
])

/** The same month on the billing face: the window's own `billing_*` pair, ×0.90 = 10.8 h. */
const AHMAD_MARCH_BILLING = month(MARCH_PERIOD, [
  [5, adjusted(H10_8, 'A1', 'billing', BILLING_RATIO)],
  [7, rest('A1')],
  [5, adjusted(H10_8, 'A1', 'billing', BILLING_RATIO)],
  [2, rest('A1')],
  [6, work(H12, 'A1')],
  [6, rest('A1')],
])

/** 10 × 9 h + 6 × 12 h = **162 h** — what the employee is credited. */
const AHMAD_MARCH_PAYROLL_REQUIRED = 583_200
/** 10 × 10.8 h + 6 × 12 h = **180 h** — what the client is billed. */
const AHMAD_MARCH_BILLING_REQUIRED = 648_000
/**
 * `roster_hours` takes the payroll walk and no face: Ramadan changed what the pattern
 * demanded of the man; his client's billing preference did not, and BR-6a's denominator may
 * not move with it (`read.ts`, and `required-hours-faces.spec.ts`'s last case).
 */
const AHMAD_MARCH_ROSTER = 583_200

/** The ten days the window adjusts — derived from the fixture, not counted off by hand. */
const WINDOW_DATES = AHMAD_MARCH_PAYROLL.filter((entry) => entry.special_period !== null).map(
  (entry) => entry.date,
)
const MARCH_DATES = AHMAD_MARCH_PAYROLL.map((entry) => entry.date)

const COMPUTED_AT = '2026-09-01 05:00:00+00'

type Projection = {
  person: Person
  required: number
  roster: number
  days: readonly BreakdownEntry[]
}

const JUNE_ROWS: readonly Projection[] = [
  { person: AHMAD, required: AHMAD_JUNE_REQUIRED, roster: AHMAD_JUNE_ROSTER, days: AHMAD_JUNE },
  { person: YOUSEF, required: YOUSEF_JUNE_REQUIRED, roster: YOUSEF_JUNE_REQUIRED, days: YOUSEF_JUNE },
  { person: NADIA, required: NADIA_JUNE_REQUIRED, roster: NADIA_JUNE_ROSTER, days: NADIA_JUNE },
]

const MARCH_PAYROLL_ROW: Projection = {
  person: AHMAD,
  required: AHMAD_MARCH_PAYROLL_REQUIRED,
  roster: AHMAD_MARCH_ROSTER,
  days: AHMAD_MARCH_PAYROLL,
}

const MARCH_BILLING_ROW: Projection = {
  person: AHMAD,
  required: AHMAD_MARCH_BILLING_REQUIRED,
  roster: AHMAD_MARCH_ROSTER,
  days: AHMAD_MARCH_BILLING,
}

/**
 * Keyed on the MONTH, not the whole period: which YEAR the wired screen asks for is its own
 * decision (see the header), and this fixture answers June and March whichever year they
 * are asked in. Every other month is an honest empty answer.
 */
function projectionsFor(period: string, face: 'payroll' | 'billing'): readonly Projection[] {
  const asked = period.slice(5, 7)
  if (asked === JUNE.month) return JUNE_ROWS
  if (asked === MARCH.month) return [face === 'billing' ? MARCH_BILLING_ROW : MARCH_PAYROLL_ROW]
  return []
}

/**
 * The flip's row, as `GET /transition-days` returns it (`TransitionDayRow`, R-11's shape).
 * The 6 + 6 lives HERE and nowhere else: the projection's own override entry carries no
 * halves and no pattern code, so a screen that never asks this endpoint cannot show what
 * gate §3.8 asks it to show.
 */
const JUNE_TRANSITION: TransitionDayRow = {
  id: '01JTRANSITIONDAY0000JUN1',
  employment_contract_id: AHMAD.contractId,
  person_id: AHMAD.personId,
  date: '2026-06-14',
  seconds: H12,
  day_kind: 'work',
  rule_applied: 'split_at_handover',
  outgoing_pattern_id: '01JPATTERN000000000000A1',
  outgoing_pattern_code: 'A1',
  incoming_pattern_id: '01JPATTERN000000000000A2',
  incoming_pattern_code: 'A2',
  outgoing_seconds: H6,
  incoming_seconds: H6,
  flip_event_id: '01JFLIPEVENT0000000JUN14',
  cutover_moment: '12:00',
  created_at: '2026-06-01T07:00:00.000Z',
}

/** `GET /persons` — stubbed, never asserted. See `serveSeededState()`. */
const PERSON_ROWS: PersonListRow[] = PEOPLE.map((person) => ({
  id: person.personId,
  master_job_number: person.jobNumber,
  name_ar: person.name,
  status: 'active',
  sites: ['JPMC'],
  attendance_types: ['شفتات'],
  tags: [],
  merged: false,
}))

/** The list envelope every list endpoint returns (CONVENTIONS §4, INV-9, `ListResponse`). */
const listOf = <T,>(rows: readonly T[]) => ({
  rows,
  // `read.ts` takes `responses.length` for all three endpoints: neither projection is
  // paged, so this fixture cannot make `total_row_count` differ from `rows.length` without
  // inventing an API. `totals` is `{}` there too — the column totals R-7 shows are the
  // browser's own sum over the full answer, which is the only reading of INV-9 available
  // while the envelope carries no totals.
  total_row_count: rows.length,
  totals: {},
})

/** `PermissionGuard`'s 403 (`platform/http/permission.guard.ts`), envelope verbatim. */
const PERMISSION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: rostering.projection.read',
  details: { required: ['rostering.projection.read'] },
  trace_id: '01JTRACE00000000000000403',
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }

type Recorded = {
  method: string
  path: string
  query: URLSearchParams
}

type Route = {
  method: string
  path: RegExp
  reply: Reply | ((req: Recorded) => Reply)
}

let routes: Route[] = []
let calls: Recorded[] = []
/** Trace markers already unfolded in this case — see `revealBreakdown()`. */
let unfolded = new Set<HTMLElement>()

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []
  unfolded = new Set()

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

      for (const route of routes) {
        if (route.method !== recorded.method || !route.path.test(recorded.path)) continue
        const { status = 200, body } =
          typeof route.reply === 'function' ? route.reply(recorded) : route.reply
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
        )
      }

      // Nothing in this file answers that request. Returned as an envelope rather than
      // thrown, so a screen reaching for an endpoint nobody planned says so out loud
      // instead of having the failure flattened into the client's NetworkError.
      return Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'NoRouteInSpec',
            message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
            message_en: `r07.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
            details: {},
            trace_id: '01JTRACE00000000000000501',
          }),
          { status: 501, headers: { 'content-type': 'application/json' } },
        ),
      )
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const REQUIRED_HOURS = /^\/api\/required-hours$/
const ROSTER_HOURS = /^\/api\/roster-hours$/
const TRANSITION_DAYS = /^\/api\/transition-days$/

function serveSeededState() {
  serve('GET', REQUIRED_HOURS, (req) => {
    const period = req.query.get('period') ?? ''
    // `face` has a Zod DEFAULT of `payroll` (`requiredHoursQuerySchema`), so a caller who
    // omits it gets the employee's number rather than an error or a client's.
    const face = req.query.get('face') === 'billing' ? 'billing' : 'payroll'
    const contract = req.query.get('contract')
    const person = req.query.get('person')
    const rows = projectionsFor(period, face)
      .filter((row) => !contract || row.person.contractId === contract)
      .filter((row) => !person || row.person.personId === person)
      .map(
        (row): RequiredHoursResponse => ({
          employment_contract_id: row.person.contractId,
          person_id: row.person.personId,
          person_name_ar: row.person.name,
          master_job_number: row.person.jobNumber,
          period,
          face,
          required: { seconds: row.required },
          employed_days: row.days.length,
          absence_reduction: { seconds: 0 },
          absence_source: 'NoAbsences',
          breakdown: row.days,
          computed_at: COMPUTED_AT,
          inputs_hash: `hash-${period}-${face}`,
        }),
      )
    return {
      body: {
        ...listOf(rows),
        totals: {
          required_seconds_total: rows.reduce((sum, row) => sum + row.required.seconds, 0),
          public_holiday_affected_count: rows.reduce(
            (sum, row) => sum + row.breakdown.filter((entry) => entry.day_kind === 'public_holiday').length,
            0,
          ),
        },
      },
    }
  })

  serve('GET', ROSTER_HOURS, (req) => {
    const period = req.query.get('period') ?? ''
    const contract = req.query.get('contract')
    const person = req.query.get('person')
    // Always the payroll walk: `rosterHoursQuerySchema` has no `face` at all.
    const rows = projectionsFor(period, 'payroll')
      .filter((row) => !contract || row.person.contractId === contract)
      .filter((row) => !person || row.person.personId === person)
      .map(
        (row): RosterHoursResponse => ({
          employment_contract_id: row.person.contractId,
          person_id: row.person.personId,
          person_name_ar: row.person.name,
          master_job_number: row.person.jobNumber,
          period,
          roster: { seconds: row.roster },
          employed_days: row.days.length,
          breakdown: row.days,
          computed_at: COMPUTED_AT,
          inputs_hash: `hash-${period}-roster`,
        }),
      )
    return {
      body: {
        ...listOf(rows),
        totals: { roster_seconds_total: rows.reduce((sum, row) => sum + row.roster.seconds, 0) },
      },
    }
  })

  serve('GET', TRANSITION_DAYS, (req) => {
    const period = req.query.get('period')
    const contract = req.query.get('contract')
    const inMonth = !period || period.slice(5, 7) === JUNE.month
    const rows = (inMonth ? [JUNE_TRANSITION] : []).filter(
      (row) => !contract || row.employment_contract_id === contract,
    )
    return { body: listOf(rows) }
  })

  // Both projection responses carry the row's `person_name_ar` and `master_job_number`, so
  // R-7 names a row from the row itself. It used to look names up in `GET /persons`, which
  // is capped at 500 rows, and every person past that cap showed «—». The stub stays for
  // the person picker; no case asserts on it.
  serve('GET', /^\/api\/persons$/, { body: listOf(PERSON_ROWS) })
}

// ── reading the page ────────────────────────────────────────────────────────

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

/** Everything that is not a read. This screen must never produce one (PRD-INV-2). */
const mutations = () => calls.filter((call) => call.method !== 'GET')

const periodsAsked = (path: RegExp) =>
  callsTo('GET', path).map((call) => call.query.get('period') ?? '')

const bodyText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

const normalise = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim()

/**
 * The rendered form of a duration. Hours cross the wire as INTEGER SECONDS (`{seconds}`,
 * `Hours` in `money.ts`) and reach the eye through `<Num kind="hours">`, which is one
 * decimal place — so 43,200 s is «12.0» and 38,880 s is «10.8». Written out here rather
 * than imported from `src/lib/format` so the expectation is stated independently of the
 * formatter it is checking; the lookarounds keep «12» out of «2026-06-12» and out of
 * «112», and keep «174» from matching a «174.5» that would be a different number.
 */
function hoursShown(seconds: number): RegExp {
  const hours = seconds / HOUR
  const whole = Math.trunc(hours)
  const fraction = Math.round((hours - whole) * 10)
  const tail = fraction === 0 ? '(\\.0+)?' : `\\.${fraction}`
  return new RegExp(`(?<![\\d.,])${whole}${tail}(?![\\d.])`)
}

const occurrences = (text: string, pattern: RegExp) =>
  (text.match(new RegExp(pattern.source, 'g')) ?? []).length

function mount(entry: string = R7.path) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <R07Matloub screen={R7} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * The toolbar's own «الشهر» control — the select that offers the twelve Arabic month
 * names. Located by its options rather than by a label, so it is found whichever way the
 * wired screen associates the two.
 */
function monthSelect(): HTMLSelectElement {
  const found = Array.from(document.querySelectorAll<HTMLSelectElement>('select')).find(
    (select) =>
      Array.from(select.options).some((option) =>
        (option.textContent ?? '').includes(JUNE.label),
      ),
  )
  if (!found) throw new Error(`R-7 has no month control offering «${JUNE.label}»`)
  return found
}

/**
 * Pick a month on the toolbar. The option is located by its Arabic month name, whatever
 * value the wired screen puts behind it.
 */
function chooseMonth(choice: MonthChoice) {
  const select = monthSelect()
  const option = Array.from(select.options).find((candidate) =>
    (candidate.textContent ?? '').includes(choice.label),
  )
  if (!option) throw new Error(`R-7 has no month control offering «${choice.label}»`)
  fireEvent.change(select, { target: { value: option.value } })
}

/** Mount and ask the server for one month. */
async function openMonth(choice: MonthChoice) {
  mount()
  chooseMonth(choice)
  await waitFor(() =>
    expect(
      periodsAsked(REQUIRED_HOURS).some((period) => period.endsWith(`-${choice.month}`)),
      `R-7 never asked GET /api/required-hours?period=…-${choice.month} — it is still ` +
        'computing المطلوب from packages/seed-data with walkPattern()',
    ).toBe(true),
  )
}

/**
 * The population row carrying one employee, located the way a user points at one. The four
 * identifiers are accepted because §5 does not decide which of them R-7 shows beside the
 * numbers; what this file does decide is that the row is the SERVER's row.
 */
function employeeRow(who: Person): HTMLElement {
  const found = screen.queryAllByRole('row').find((row) => {
    const text = row.textContent ?? ''
    return (
      text.includes(who.name) ||
      text.includes(who.jobNumber) ||
      text.includes(who.contractId) ||
      text.includes(who.personId)
    )
  })
  if (!found) {
    throw new Error(
      `the population has no row for «${who.name}» (${who.jobNumber} / ${who.contractId}) — ` +
        'R-7 is not reading GET /api/required-hours',
    )
  }
  return found
}

/**
 * Unfold every `<WhyThisNumber>` on the page. §5 wires the breakdown "through
 * `<WhyThisNumber>`", whose steps live behind a marker button; a lane that renders the days
 * as a plain table instead loses nothing here, because this only opens what is closed.
 *
 * Each marker is clicked AT MOST ONCE per case, because the marker is a TOGGLE
 * (`setOpen((o) => !o)` in `ui/Trace.tsx`): a second call — the face cases make one, after
 * the switch — would close what the first opened and every day would read as absent. A
 * marker React remounts is a new node with its own closed state, so it is opened again.
 */
function revealBreakdown() {
  for (const button of Array.from(document.querySelectorAll<HTMLElement>('button[title]'))) {
    if (!/لماذا هذا الرقم/.test(button.getAttribute('title') ?? '')) continue
    if (unfolded.has(button)) continue
    unfolded.add(button)
    fireEvent.click(button)
  }
}

/** Open a month, select an employee, and unfold the trace. */
async function openEmployeeMonth(choice: MonthChoice, who: Person) {
  await openMonth(choice)
  await waitFor(() => expect(employeeRow(who)).toBeTruthy())
  fireEvent.click(employeeRow(who))
  revealBreakdown()
}

/** dd/MM/yyyy — what `fmtDate` gives every date in this system (DS-51). */
const displayed = (isoDate: string) => {
  const [year, mm, dd] = isoDate.split('-')
  return `${dd}/${mm}/${year}`
}

/**
 * The innermost row or list item that carries one date of the breakdown. A day may be a
 * `<tr>` of a day table or an `<li>` of the trace popover; both are accepted, and the ISO
 * form is accepted beside the displayed one so the locator does not decide a formatting
 * question the design system already decided.
 */
function dayRow(isoDate: string): HTMLElement | undefined {
  const wanted = displayed(isoDate)
  const candidates = Array.from(document.querySelectorAll<HTMLElement>('tr, li')).filter(
    (element) => {
      const text = element.textContent ?? ''
      return text.includes(wanted) || text.includes(isoDate)
    },
  )
  return candidates.find(
    (element) => !candidates.some((other) => other !== element && element.contains(other)),
  )
}

function requireDayRow(isoDate: string, why: string): HTMLElement {
  const row = dayRow(isoDate)
  if (!row) throw new Error(`the breakdown has no ${displayed(isoDate)} row — ${why}`)
  return row
}

const dayText = (isoDate: string) => normalise(dayRow(isoDate)?.textContent)

/** The index of the column whose header matches, inside the table a row belongs to. */
function columnIndex(row: HTMLElement, header: RegExp): number {
  const table = row.closest('table')
  if (!table) throw new Error('that row is not inside a table')
  const index = Array.from(table.querySelectorAll('thead th')).findIndex((cell) =>
    header.test(normalise(cell.textContent)),
  )
  if (index < 0) throw new Error(`no column headed ${header} on this table`)
  return index
}

const cellText = (row: HTMLElement, index: number) =>
  normalise(Array.from(row.querySelectorAll('td'))[index]?.textContent)

/**
 * The value beside a `<Stat>`/`<KpiCard>` micro label — `.micro` is the documented Arabic
 * micro-label class (`app/AGENTS.md`) and the value is its next sibling.
 */
function tileValue(label: RegExp): string {
  const found = Array.from(document.querySelectorAll<HTMLElement>('.micro')).find((candidate) =>
    label.test(normalise(candidate.textContent)),
  )
  if (!found) throw new Error(`R-7 shows no ${label} tile`)
  return normalise(found.nextElementSibling?.textContent)
}

/** Switch the face. A `Segmented` renders buttons; a select renders options; both are fine. */
function switchFace(label: RegExp) {
  const [button] = screen.queryAllByRole('button', { name: label })
  if (button) {
    fireEvent.click(button)
    return
  }
  for (const select of Array.from(document.querySelectorAll<HTMLSelectElement>('select'))) {
    const option = Array.from(select.options).find((candidate) =>
      label.test(candidate.textContent ?? ''),
    )
    if (option) {
      fireEvent.change(select, { target: { value: option.value } })
      return
    }
  }
  throw new Error(
    `R-7 offers no ${label} face — §5 gives it a payroll/billing switch and gate §3.8 walks it`,
  )
}

/** Everything a user could plausibly press. */
const pressables = () =>
  Array.from(
    document.querySelectorAll<HTMLElement>('button, [class*="cursor-pointer"]'),
  ).filter((element) => !(element as HTMLButtonElement).disabled)

// ── the two numbers (GET /required-hours + GET /roster-hours) ────────────────

describe('المطلوب and roster_hours come from two endpoints, read out of the list envelope', () => {
  it('shows the month the SERVER computed, and nothing the prototype synthesised', async () => {
    serveSeededState()
    await openEmployeeMonth(JUNE, AHMAD)

    // PD-94, the mistake three phase-2 specs made before this one: the body of
    // `GET /required-hours` is `{rows, total_row_count, totals}` — `ProjectionController`
    // returns `ListResponse<RequiredHoursResponse>` — so the number is at
    // `rows[0].required.seconds`. A screen reading `body.required` gets `undefined`, and an
    // `undefined` that renders as an empty cell is a month with no المطلوب in it.
    const row = employeeRow(AHMAD)
    expect(
      row.textContent ?? '',
      'Ahmad’s month does not show 174.0 h — the 174 is the walk WITH the transition day (G4)',
    ).toMatch(hoursShown(AHMAD_JUNE_REQUIRED))
    expect(
      row.textContent ?? '',
      'and it does not show the 186.0 h the pattern demanded (PRD-INV-22)',
    ).toMatch(hoursShown(AHMAD_JUNE_ROSTER))

    // The fallback has to be gone, not quiet (CONVENTIONS §6). A screen that falls back on
    // `employeesBySite('JPMC')` shows a cohort nobody employs beside a cohort somebody
    // does, with nothing on the page to tell them apart.
    const page = bodyText()
    const leaked = PROTOTYPE_JOB_NUMBERS.filter((jobNo) => page.includes(jobNo))
    expect(
      leaked.slice(0, 3),
      'job numbers from packages/seed-data are on screen — R-7 is still reading the prototype cohort',
    ).toHaveLength(0)
  })

  it('never shows one quantity under the other’s label (PRD-INV-22)', async () => {
    serveSeededState()
    await openEmployeeMonth(JUNE, AHMAD)

    // The PRD used ONE WORD for two quantities and it cost the corpus forty hours on a
    // single Cementra month. The columns are the place that mistake would come back: the
    // header says which number the reader is holding, and there is no other clue on the
    // row. So the two are located by their headers and checked by column, not by "both
    // numbers appear somewhere in the row".
    const row = employeeRow(AHMAD)
    const required = columnIndex(row, /^المطلوب/)
    const roster = columnIndex(row, /roster_hours/)
    expect(required, 'المطلوب and roster_hours are the same column').not.toBe(roster)

    expect(
      cellText(row, required),
      'the المطلوب column is not showing what the roster demands of the EMPLOYEE (PH-exclusive)',
    ).toMatch(hoursShown(AHMAD_JUNE_REQUIRED))
    expect(
      cellText(row, roster),
      'the roster_hours column is not showing what the PATTERN demanded (PH-inclusive)',
    ).toMatch(hoursShown(AHMAD_JUNE_ROSTER))
    expect(
      cellText(row, required),
      'the two columns carry the same number — one of them is the other under a second label',
    ).not.toBe(cellText(row, roster))
  })

  it('counts and totals the population the server answered with, not the site’s roll', async () => {
    serveSeededState()
    await openMonth(JUNE)
    await waitFor(() => expect(employeeRow(NADIA)).toBeTruthy())

    const table = employeeRow(AHMAD).closest('table')
    expect(table, 'the population is not a table').toBeTruthy()
    expect(
      Array.from(table?.querySelectorAll('tbody tr') ?? []),
      'the population is not the three contracts the server returned for this month',
    ).toHaveLength(3)

    // INV-9: every total states the row count it was computed over. `read.ts` returns
    // `totals: {}` for both projections, so these column and tile sums are the browser's
    // own — over the FULL answer, which is what makes them honest here (neither projection
    // is paged and `total_row_count` is `rows.length`).
    expect(bodyText(), 'the totals do not say how many rows they were computed over').toMatch(
      /(محسوب عن|الإجمالي عن) 3 /,
    )
    expect(tileValue(/إجمالي المطلوب/), 'the المطلوب tile is not 174 + 168 + 208 = 550 h').toMatch(
      hoursShown(JUNE_TOTAL_REQUIRED),
    )
    expect(
      tileValue(/إجمالي roster_hours/),
      'the roster_hours tile is not 186 + 168 + 216 = 570 h',
    ).toMatch(hoursShown(JUNE_TOTAL_ROSTER))
  })

  it('sends the period as yyyy-MM, and asks again for the month the user picked', async () => {
    serveSeededState()
    await openMonth(JUNE)

    // `periodString` is `/^\d{4}-(0[1-9]|1[0-2])$/` (contracts/common.ts) and the query is
    // validated with the same Zod schema the API validates with, so `2026-6` is a 422
    // `ValidationFailed` and not a lenient parse.
    for (const period of periodsAsked(REQUIRED_HOURS)) {
      expect(period, 'the period did not go out as yyyy-MM').toMatch(/^\d{4}-(0[1-9]|1[0-2])$/)
    }

    chooseMonth(MARCH)
    await waitFor(() =>
      expect(
        periodsAsked(REQUIRED_HOURS).some((period) => period.endsWith(`-${MARCH.month}`)),
        'picking another month did not reach the server — the screen is recomputing locally',
      ).toBe(true),
    )
    await waitFor(() =>
      expect(
        employeeRow(AHMAD).textContent ?? '',
        'the month changed and المطلوب did not: 162 h in March against 174 h in June, one ' +
          'pattern, one man. A hard-coded number passes the June case and fails this one',
      ).toMatch(hoursShown(AHMAD_MARCH_PAYROLL_REQUIRED)),
    )
    expect(
      Array.from(employeeRow(AHMAD).closest('table')?.querySelectorAll('tbody tr') ?? []),
      'March has one projection row and June has three — the population follows the ANSWER, ' +
        'and the two contracts that begin in June are not employed in March at all',
    ).toHaveLength(1)

    // The prototype's month options are captioned «— 2 يوم عطلة رسمية» / «— بلا عطل رسمية»
    // from `HOLIDAYS_2026`. How many holidays a month carries is a fact the server holds:
    // stated in the picker BEFORE anyone asks, it is a fact invented by the browser.
    //
    // Asserted on the CONTROL and not on the page: «عطلة رسمية» is also the word the
    // breakdown gives a `public_holiday` day (the case below requires it there), and a
    // body-wide refusal would make one of this file's own requirements fail the other.
    expect(
      normalise(monthSelect().textContent),
      'the month picker still counts public holidays out of the seed calendar',
    ).not.toMatch(/عطلة رسمية|عطل رسمية/)

    // And the 12-month spread the approved layout draws has no endpoint behind it:
    // `/required-hours` answers ONE period per call. Twelve calls to paint a strip is a
    // recompute of a year per screen open (§7.1 budgets one month at < 2 s).
    expect(
      new Set(periodsAsked(REQUIRED_HOURS)).size,
      'R-7 asked for a year of months — the yearly strip has no endpoint and must not fetch one',
    ).toBeLessThanOrEqual(4)
  })

  it('asks for a face on المطلوب only, and never for a filter the API does not have', async () => {
    serveSeededState()
    await openMonth(JUNE)
    await waitFor(() =>
      expect(
        callsTo('GET', ROSTER_HOURS).length,
        'roster_hours was never asked for — the second number cannot be on screen',
      ).toBeGreaterThan(0),
    )

    for (const call of callsTo('GET', REQUIRED_HOURS)) {
      expect(
        [null, 'payroll', 'billing'],
        'المطلوب went out on a face the enum does not have',
      ).toContain(call.query.get('face'))
    }
    for (const call of callsTo('GET', ROSTER_HOURS)) {
      expect(
        call.query.get('face'),
        '`rosterHoursQuerySchema` has no `face`: BR-6a asks what the pattern demanded of the ' +
          'man, and a denominator that moved with a client’s billing preference would pay ' +
          'two men different rest pay for one identical roster',
      ).toBeNull()
    }
    for (const call of [...callsTo('GET', REQUIRED_HOURS), ...callsTo('GET', ROSTER_HOURS)]) {
      // Untouched, the population is the whole month: no filter goes out on either read.
      for (const key of ['client', 'site', 'department', 'person']) {
        expect(call.query.get(key), `a «${key}» filter went out before anyone chose one`).toBeNull()
      }
    }
  })

  it('narrows BOTH reads by the client and site the user picks, and clears them together', async () => {
    serve('GET', /^\/api\/clients$/, { body: listOf([{ id: 'CST-A', name_ar: 'عميل أ' }, { id: 'CST-B', name_ar: 'عميل ب' }]) })
    serve('GET', /^\/api\/sites$/, (req) => ({
      body: listOf(req.query.get('client') === 'CST-B' ? [{ id: 'STE-B', client_id: 'CST-B', name_ar: 'موقع ب' }] : []),
    }))
    serve('GET', /^\/api\/sites\/[^/]+\/departments$/, { body: listOf([]) })
    serveSeededState()
    await openMonth(JUNE)

    const lastQuery = (path: RegExp) => callsTo('GET', path).at(-1)?.query
    fireEvent.change(await screen.findByRole('combobox', { name: 'العميل' }), { target: { value: 'CST-B' } })
    await screen.findByRole('option', { name: 'موقع ب' })
    fireEvent.change(screen.getByRole('combobox', { name: 'الموقع' }), { target: { value: 'STE-B' } })

    for (const path of [REQUIRED_HOURS, ROSTER_HOURS]) {
      await waitFor(() => {
        expect(lastQuery(path)?.get('client'), 'the client never reached the projection read').toBe('CST-B')
        expect(lastQuery(path)?.get('site'), 'the site never reached the projection read').toBe('STE-B')
      })
    }

    fireEvent.click(screen.getByRole('button', { name: /مسح الفلاتر/ }))
    for (const path of [REQUIRED_HOURS, ROSTER_HOURS]) {
      await waitFor(() => {
        expect(lastQuery(path)?.get('client')).toBeNull()
        expect(lastQuery(path)?.get('site')).toBeNull()
      })
    }
  })
})

// ── the gap between them is the public holidays (PRD-INV-22) ────────────────

describe('the difference between the two numbers is the public holidays and nothing else', () => {
  it('differs by exactly the PH day’s pattern seconds on a month with one', async () => {
    serveSeededState()
    await openEmployeeMonth(JUNE, AHMAD)

    // 186 − 174 = 12 h, and there is exactly one thing in that gap: 2026-06-05, a
    // twelve-hour work day the holiday calendar took out of المطلوب and left inside
    // `roster_hours`. This is `inv-22.spec.ts`'s own claim, on the screen a human reads it
    // from: «differ by exactly the PH day's pattern seconds».
    expect(
      AHMAD_JUNE_ROSTER - AHMAD_JUNE_REQUIRED,
      'the fixture itself must be the one-holiday month this case is about',
    ).toBe(AHMAD_JUNE_PH_GAP)

    const row = employeeRow(AHMAD)
    const difference = columnIndex(row, /الفرق/)
    expect(
      cellText(row, difference),
      'the difference column is not the twelve hours of 2026-06-05 — a gap that is not the ' +
        'holidays is a gap nobody can explain',
    ).toMatch(hoursShown(AHMAD_JUNE_PH_GAP))
    expect(
      normalise(row.textContent),
      'the row does not say the gap is a public holiday, so the reader is left to guess',
    ).toMatch(/عطلة|عطل/)

    // Nadia is on an eight-hour pattern and her gap is eight hours, not twelve: the gap is
    // the DAY's own hours, never a constant.
    expect(
      normalise(employeeRow(NADIA).textContent),
      'the second employee’s PH gap is not her own day’s hours (216 − 208 = 8 h)',
    ).toMatch(hoursShown(NADIA_JUNE_ROSTER - NADIA_JUNE_REQUIRED))
  })

  it('shows them EQUAL on a month with no holiday, and says that is a result and not an error', async () => {
    serveSeededState()
    await openEmployeeMonth(MARCH, AHMAD)

    // The paired control. March has no public holiday, so المطلوب and `roster_hours` are
    // both 162 h — and a screen that derives the difference from anything other than the
    // two numbers (a holiday count of its own, a hard-coded gap) shows a difference here
    // where there is none. Two numbers being equal is a fact about the month, and the
    // approved layout already has the callout that says so.
    const row = employeeRow(AHMAD)
    expect(cellText(row, columnIndex(row, /^المطلوب/))).toMatch(
      hoursShown(AHMAD_MARCH_PAYROLL_REQUIRED),
    )
    expect(
      cellText(row, columnIndex(row, /roster_hours/)),
      'roster_hours moved in a month with no public holiday in it',
    ).toMatch(hoursShown(AHMAD_MARCH_ROSTER))
    expect(
      bodyText(),
      'the screen does not say why the two numbers coincide this month',
    ).toMatch(/لا فرق بين الرقمين|نتيجة، لا خطأ/)
  })
})

// ── the breakdown, one entry per employed date ───────────────────────────────

describe('the breakdown is the trace of المطلوب, day by day', () => {
  it('gives the holiday zero toward المطلوب and its full hours toward roster_hours', async () => {
    serveSeededState()
    await openEmployeeMonth(JUNE, AHMAD)

    const day = requireDayRow('2026-06-05', 'the breakdown is one entry per employed date')
    const text = normalise(day.textContent)
    expect(text, 'the holiday day is not named as one').toMatch(/عطلة رسمية/)
    expect(
      text,
      'the holiday day does not carry the twelve hours the pattern demanded — `roster_seconds` ' +
        'keeps them, and BR-6a’s proration reads that number',
    ).toMatch(hoursShown(H12))
    expect(
      text,
      'the holiday day does not show the zero it contributes to المطلوب: a PH day demands ' +
        'nothing of the employee, and the two facts sit on ONE row so the reader can see ' +
        'the whole difference in one place',
    ).toMatch(hoursShown(0))
  })

  it('names the flip’s day «يوم انتقال» and shows its 6 + 6 from GET /transition-days', async () => {
    serveSeededState()
    await openEmployeeMonth(JUNE, AHMAD)

    // gate §3.8, verbatim: «the breakdown lists the override day as يوم انتقال with 6 + 6».
    // The halves are not in the projection: migration 0204 fills `pattern_code` only from a
    // covering segment, so an override entry carries `source: 'override'`, its twelve hours,
    // and — since 0207 — a `boundary_split` that says the day IS two crews' halves without
    // ever saying WHICH two or how big. `outgoing_seconds`, `incoming_seconds` and the two
    // pattern codes live on `transition_day_override`, which is R-11's endpoint — so R-7
    // must ask it too.
    //
    // `app/test/r07-has-no-mutations.spec.ts` records the opposite reading in its header
    // («`useTransitionDays` is deliberately NOT required of this screen») and asserts
    // nothing either way: it requires `useRequiredHours` and `useRosterHours` and refuses
    // only WRITE hooks, so a wiring that satisfies this case satisfies that file too. The
    // disagreement is real and it is about gate §3.8's «6 + 6», which `boundary_split`
    // alone cannot render — spec §5's R-7 wiring row is what needs correcting.
    await waitFor(() =>
      expect(
        callsTo('GET', TRANSITION_DAYS).length,
        'R-7 never asked GET /api/transition-days — the 6 + 6 exists nowhere else',
      ).toBeGreaterThan(0),
    )

    const day = requireDayRow('2026-06-14', 'the flip’s own day is inside the month')
    const text = normalise(day.textContent)
    expect(text, 'the transition day is not named as one').toMatch(/يوم انتقال|انتقال/)
    expect(
      text,
      'the transition day does not name the pattern going out and the pattern coming in',
    ).toMatch(/A1/)
    expect(text).toMatch(/A2/)
    expect(
      occurrences(text, hoursShown(H6)),
      'the day does not show its two six-hour halves. The outgoing 6 h is the whole reason ' +
        'this row is stored: without it `split_at_handover` silently drops it, and the ' +
        'employee works a day nobody counts (PRD §5.2.2 v1.1, PD-71)',
    ).toBeGreaterThanOrEqual(2)
    expect(
      text,
      'and the day does not total the twelve hours the two halves add up to',
    ).toMatch(hoursShown(H12))
  })

  it('names an approved coverage-exception day «استثناء تغطية», never «يوم انتقال»', async () => {
    // 0745: `coverage_exception` outranks the flip's override in the walk. A 24-hour cover
    // on the 15th and its compensating rest on the 16th are a redistribution of the
    // roster's own hours, and must not read as a flip's transition day.
    const saved = [AHMAD_JUNE[14]!, AHMAD_JUNE[15]!]
    AHMAD_JUNE[14] = { ...saved[0], source: 'coverage_exception', pattern_code: null, day_kind: 'work', required_seconds: 2 * H12, roster_seconds: 2 * H12, boundary_split: false }
    AHMAD_JUNE[15] = { ...saved[1], source: 'coverage_exception', pattern_code: null, day_kind: 'rest', required_seconds: 0, roster_seconds: 0, boundary_split: false }
    try {
      serveSeededState()
      await openEmployeeMonth(JUNE, AHMAD)
      const cover = requireDayRow('2026-06-15', 'the cover day is in the breakdown')
      expect(normalise(cover.textContent)).toMatch(/استثناء تغطية/)
      expect(normalise(cover.textContent)).not.toMatch(/يوم انتقال/)
      expect(normalise(cover.textContent)).toMatch(hoursShown(2 * H12))
      expect(dayText('2026-06-16')).toMatch(/استثناء تغطية/)
      expect(dayText('2026-06-14'), 'the flip’s own day is still a transition day').toMatch(/يوم انتقال/)
    } finally {
      AHMAD_JUNE[14] = saved[0]
      AHMAD_JUNE[15] = saved[1]
    }
  })

  it('says a day nobody rostered was not rostered — which is not the same as zero hours', async () => {
    serveSeededState()
    await openEmployeeMonth(JUNE, AHMAD)

    // `source: 'none'` means NO SEGMENT COVERED THE DATE — «a real answer and not a zero»
    // (`projection.ts`). A rest day is a decision: the pattern gave the man the day off. An
    // unrostered day is a gap: nobody said what he was supposed to do. Both contribute zero
    // hours, and rendering them the same way turns a missing assignment into a normal
    // Friday — which is how a man is left off a roster for a month and nobody notices.
    const unassigned = requireDayRow('2026-06-30', 'the last day of the month is in the breakdown')
    const restDay = requireDayRow('2026-06-08', 'the off block is in the breakdown too')

    expect(
      normalise(unassigned.textContent),
      'the unrostered day does not say no roster was filed for it',
    ).toMatch(/بلا إسناد|لا إسناد|لم يُسنَد|لم يُقدَّم روستر|لا يوجد روستر|غير مُسنَد/)
    expect(
      normalise(unassigned.textContent),
      'the unrostered day is being shown as a rest day — nobody granted that rest',
    ).not.toMatch(/راحة/)
    expect(normalise(restDay.textContent), 'the rest day is not named as one').toMatch(/راحة/)

    const withoutDate = (row: HTMLElement, isoDate: string) =>
      normalise(row.textContent).split(displayed(isoDate)).join('').trim()
    expect(
      withoutDate(unassigned, '2026-06-30'),
      'the two days read identically — a gap in the roster and a granted rest are different facts',
    ).not.toBe(withoutDate(restDay, '2026-06-08'))
  })

  it('names the special-period window on the days it covers, at the scale the server sent', async () => {
    serveSeededState()
    await openEmployeeMonth(MARCH, AHMAD)

    const covered = requireDayRow('2026-03-02', 'Ramadan covers the first nineteen days of March')
    const text = normalise(covered.textContent)
    expect(text, 'the covered day does not name the window that reduced it').toContain(RAMADAN_NAME)
    expect(
      text,
      'the covered day does not show the nine hours the ×0.75 produced (12 → 9, س7)',
    ).toMatch(hoursShown(H9))
    // INV-5 does not stop at the network boundary. `adjust_value` is a NUMERIC(10,4) that
    // crosses the wire as the text «0.7500»; `Number("0.7500")` on the client is the same
    // float hazard it is on the server and it is worse here, because nobody is looking.
    expect(
      text,
      'the ratio is not the string the server sent — a parsed «0.75» is a number this system ' +
        'never produced',
    ).toContain(RAMADAN_RATIO)

    const outside = requireDayRow('2026-03-20', '`valid_to` is the first EXCLUDED day (PD-64)')
    expect(
      normalise(outside.textContent),
      'the 20th of March is outside a half-open [2026-02-18, 2026-03-20) window and must be a ' +
        'full twelve-hour day, with no window named on it',
    ).toMatch(hoursShown(H12))
    expect(normalise(outside.textContent)).not.toContain(RAMADAN_NAME)
  })
})

// ── the two faces (FR-ROS-5a(c), PD-62) ─────────────────────────────────────

describe('the face switch asks the server for the other face', () => {
  it('re-asks with face=billing rather than adjusting the number in the browser', async () => {
    serveSeededState()
    await openEmployeeMonth(MARCH, AHMAD)

    switchFace(/الفوترة/)

    await waitFor(() =>
      expect(
        callsTo('GET', REQUIRED_HOURS).some((call) => call.query.get('face') === 'billing'),
        'the face switch never reached the server. The billing face is not a display option: ' +
          'it resolves through the window’s own billing pair and then the contract’s ' +
          '`special_period_billing_face` (PD-62), and the browser holds neither',
      ).toBe(true),
    )
    await waitFor(() =>
      expect(
        employeeRow(AHMAD).textContent ?? '',
        'المطلوب did not become the 180 h the client is billed — 10 days × 10.8 h + 6 × 12 h',
      ).toMatch(hoursShown(AHMAD_MARCH_BILLING_REQUIRED)),
    )
  })

  it('changes the days a window covers and no others (gate §3.8)', async () => {
    serveSeededState()
    await openEmployeeMonth(MARCH, AHMAD)

    const before = new Map(MARCH_DATES.map((date) => [date, dayText(date)]))
    switchFace(/الفوترة/)
    await waitFor(() =>
      expect(
        callsTo('GET', REQUIRED_HOURS).some((call) => call.query.get('face') === 'billing'),
      ).toBe(true),
    )
    await waitFor(() => expect(dayText('2026-03-02')).not.toBe(before.get('2026-03-02')))
    revealBreakdown()

    // «switching the face changes only special-period days». The ten days the window
    // adjusts move from 9 h to 10.8 h; the two faces agree on every other day of March,
    // including the rest days INSIDE the window — nothing was adjusted on those, so 0204
    // names no window on them and there is nothing for the face to resolve.
    const changed = MARCH_DATES.filter((date) => dayText(date) !== before.get(date))
    expect(
      changed,
      'the face moved days the window does not cover, or moved none of them. FR-ROS-5a(d) ' +
        'prices the gap between the two faces in phase 7, and a gap that includes days no ' +
        'window touched is a gap nobody can defend to a client',
    ).toEqual(WINDOW_DATES)
    expect(
      dayText('2026-03-02'),
      'the covered day is not the ×0.90 the billing face resolved (10.8 h)',
    ).toMatch(hoursShown(H10_8))
    expect(
      dayText('2026-03-02'),
      'and it does not name the value it was resolved at — a total that changes for a reason ' +
        'the trace does not contain is a number nobody can check',
    ).toContain(BILLING_RATIO)
  })

  it('leaves roster_hours where it was — it has no face to switch', async () => {
    serveSeededState()
    await openEmployeeMonth(MARCH, AHMAD)

    switchFace(/الفوترة/)
    await waitFor(() =>
      expect(
        callsTo('GET', REQUIRED_HOURS).some((call) => call.query.get('face') === 'billing'),
      ).toBe(true),
    )

    await waitFor(() =>
      expect(
        employeeRow(AHMAD).textContent ?? '',
        'المطلوب did not follow the face',
      ).toMatch(hoursShown(AHMAD_MARCH_BILLING_REQUIRED)),
    )
    const row = employeeRow(AHMAD)
    expect(
      cellText(row, columnIndex(row, /roster_hours/)),
      'roster_hours followed the billing face. Ramadan changed what the pattern demanded of ' +
        'the man; his client’s billing preference did not',
    ).toMatch(hoursShown(AHMAD_MARCH_ROSTER))
    for (const call of callsTo('GET', ROSTER_HOURS)) {
      expect(call.query.get('face'), 'a face was sent to an endpoint that has none').toBeNull()
    }
  })
})

// ── read-only by construction (PRD-INV-2) ───────────────────────────────────

describe('nothing on this screen writes', () => {
  it('offers no control that could post, and posts nothing when everything is pressed', async () => {
    serveSeededState()
    await openEmployeeMonth(JUNE, AHMAD)

    // PRD-INV-2's first and load-bearing mechanism is that NO WRITE PATH EXISTS: no PUT, no
    // POST, no PATCH, no DELETE under `/required-hours`, `/roster-hours` or
    // `/transition-days`, and `inv-02-no-write-path.spec.ts` reads the real Express router
    // to prove it. The screen is the other half of that: a field that looks editable and is
    // not is worse than an absent one, and a stored المطلوب is exactly how the previous
    // vendor's engagement ended.
    expect(
      screen.queryAllByRole('button', {
        name: /حفظ|تعديل|إضافة|إنشاء|جديد|حذف|أرشفة|اعتماد|تأكيد|إرسال|تصحيح/,
      }),
      'R-7 offers a control that writes — this projection has no write path to write to',
    ).toHaveLength(0)

    for (const element of pressables()) fireEvent.click(element)

    expect(
      mutations().map((call) => `${call.method} ${call.path}`),
      'R-7 sent something that is not a read',
    ).toHaveLength(0)
    expect(
      bodyText(),
      'the screen no longer says the number is derived and never stored (FR-ROS-3b)',
    ).toMatch(/مشتق|غير مخزَّن|للقراءة فقط/)
  })

  it('shows the API’s Arabic refusal when the read is denied, with no fixture behind it', async () => {
    serveSeededState()
    serve('GET', REQUIRED_HOURS, { status: 403, body: PERMISSION_DENIED })
    mount()
    chooseMonth(JUNE)

    // The permission the API actually guards these routes with is
    // `rostering.projection.read` (`projection.controller.ts`) — the sidebar's own entry for
    // R-7 says `rostering.matloub.read`, which appears nowhere in `api/`. Either way the
    // sidebar is not the security boundary: a screen reached by a bookmark must say what
    // the server said, and falling back to the seed cohort here would show a whole site's
    // hours to a role the matrix denies.
    await waitFor(() =>
      expect(
        screen.getAllByText(PERMISSION_DENIED.message_ar).length,
        'the read was refused and the user was not told what the server said',
      ).toBeGreaterThan(0),
    )
    const page = bodyText()
    expect(
      PROTOTYPE_JOB_NUMBERS.filter((jobNo) => page.includes(jobNo)).slice(0, 3),
      'a refusal was answered with the prototype’s own population',
    ).toHaveLength(0)
  })

  it('says a month with no projection rows is empty, instead of showing a site’s worth', async () => {
    serveSeededState()
    serve('GET', REQUIRED_HOURS, { body: listOf([]) })
    serve('GET', ROSTER_HOURS, { body: listOf([]) })
    mount()
    chooseMonth(JUNE)

    // A period before the first assignment segment — or a department nobody is assigned to
    // yet — is an empty answer, and it is the first screen of a fresh install. A demo
    // population rendered over it invites somebody to read a المطلوب for a month that has
    // no roster in it at all.
    await waitFor(() =>
      expect(
        periodsAsked(REQUIRED_HOURS).some((period) => period.endsWith(`-${JUNE.month}`)),
      ).toBe(true),
    )
    await waitFor(() => {
      const page = bodyText()
      expect(
        PROTOTYPE_JOB_NUMBERS.filter((jobNo) => page.includes(jobNo)).slice(0, 3),
        'the server returned no rows and the screen showed the seed cohort anyway',
      ).toHaveLength(0)
    })
    expect(bodyText(), 'and it does not say the month is empty').toMatch(
      /لا توجد|لا يوجد|لا توجد بيانات/,
    )
  })
})

// ── the row click is the way into «تفصيل الأيام» ────────────────────────────

describe('clicking a contract row opens that row’s day breakdown', () => {
  it('switches «تفصيل الأيام» to the clicked contract, with its own days, and brings it into view', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      serveSeededState()
      await openMonth(JUNE)
      await waitFor(() => expect(employeeRow(NADIA)).toBeTruthy())

      // R-7's population is hundreds of contracts on a real month and the breakdown card
      // sits under all of them — a click whose only visible effect is a highlighted row is
      // the defect this case pins.
      fireEvent.click(employeeRow(NADIA))

      const detail = await screen.findByTestId(TESTIDS.r7.dayDetail)
      await waitFor(() =>
        expect(normalise(detail.textContent), 'the breakdown did not switch to the clicked row').toContain(
          `تفصيل الأيام — ${NADIA.name}`,
        ),
      )
      expect(scrollIntoView, 'the breakdown was left off-screen under the population').toHaveBeenCalled()

      // Nadia's own month: thirty days on KK, 27 June the holiday at her eight hours — not
      // Ahmad's A1/A2 twelve-hour days.
      const days = Array.from(detail.querySelectorAll('tbody tr'))
      expect(days, 'the breakdown is not one row per day of the clicked contract').toHaveLength(30)
      const holiday = days.find((row) => (row.textContent ?? '').includes(displayed('2026-06-27')))
      expect(normalise(holiday?.textContent)).toMatch(/عطلة رسمية/)
      expect(normalise(holiday?.textContent)).toMatch(hoursShown(H8))
      expect(normalise(detail.textContent), 'the breakdown still shows the first row’s pattern').not.toMatch(/A1|A2/)
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('shows the same days as grid cards when «بطاقات» is picked, and back as rows on «جدول»', async () => {
    serveSeededState()
    await openEmployeeMonth(JUNE, AHMAD)
    await waitFor(() => expect(callsTo('GET', TRANSITION_DAYS).length).toBeGreaterThan(0))

    const detail = await screen.findByTestId(TESTIDS.r7.dayDetail)
    const rowCount = detail.querySelectorAll('tbody tr').length
    expect(rowCount).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: /بطاقات/ }))
    const cards = await screen.findAllByTestId(TESTIDS.r7.dayCard)
    expect(cards, 'the card view is not one card per day of the month').toHaveLength(rowCount)
    expect(detail.querySelector('tbody'), 'the table is still shown beside the cards').toBeNull()

    // The flip's day carries the same «يوم انتقال» and 6 + 6 = 12 as its table row.
    const flip = await waitFor(() => {
      const card = cards.find((c) => /يوم انتقال/.test(normalise(c.textContent)) && /A2/.test(normalise(c.textContent)))
      expect(card).toBeTruthy()
      return card!
    })
    expect(normalise(flip.textContent)).toMatch(hoursShown(H12))

    fireEvent.click(screen.getByRole('button', { name: /جدول/ }))
    expect(detail.querySelectorAll('tbody tr')).toHaveLength(rowCount)
    expect(screen.queryAllByTestId(TESTIDS.r7.dayCard)).toHaveLength(0)
  })
})

describe('R-5 links here with the employee, month and contract it was looking at', () => {
  it('opens on the linked month, filtered to the linked person, with that contract’s days open', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    try {
      serveSeededState()
      serve('GET', new RegExp(`^/api/persons/${NADIA.personId}$`), {
        body: { id: NADIA.personId, name_ar: NADIA.name, master_job_number: NADIA.jobNumber },
      })
      const query = new URLSearchParams({ person: NADIA.personId, contract: NADIA.contractId, period: JUNE_PERIOD })
      mount(`${R7.path}?${query.toString()}`)

      const detail = await screen.findByTestId(TESTIDS.r7.dayDetail)
      await waitFor(() =>
        expect(normalise(detail.textContent), 'the linked contract’s days are not the ones open').toContain(
          `تفصيل الأيام — ${NADIA.name}`,
        ),
      )
      // Filtered from the first read: a population read first would fetch the whole month for nothing.
      const asked = callsTo('GET', REQUIRED_HOURS)
      expect(asked.length).toBeGreaterThan(0)
      for (const call of asked) {
        expect(call.query.get('period'), 'the linked month was not the one asked').toBe(JUNE_PERIOD)
        expect(call.query.get('person'), 'the linked person did not filter the read').toBe(NADIA.personId)
      }
      expect(callsTo('GET', new RegExp(`^/api/persons/${NADIA.personId}$`)), 'the picker has no name for the linked person').toHaveLength(1)
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('ignores a malformed month and opens on the business clock’s', async () => {
    serveSeededState()
    mount(`${R7.path}?period=2026-6`)
    await waitFor(() => expect(periodsAsked(REQUIRED_HOURS).length).toBeGreaterThan(0))
    expect(periodsAsked(REQUIRED_HOURS)).not.toContain('2026-6')
  })
})
