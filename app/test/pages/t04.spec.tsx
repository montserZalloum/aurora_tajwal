import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPLOYEES, KIND_TINT, SOURCE_UNDERLINE } from '@tajwal/seed-data'
import { Hours, type AttendanceMonthSummary, type PersonMonthContractStrip, type PersonMonthDayCell, type PersonMonthResponse, type PersonMonthTotals, type PersonRow } from '@tajwal/contracts'
import { approvalDayPathQuerySchema, approvalDayPathResponseSchema, personMonthQuerySchema } from '@tajwal/contracts'
import T04EmployeeMonth from '../../src/pages/attendance/T04EmployeeMonth'
import { TESTIDS } from '../../src/testids'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * T-4 «شهر الموظف الواحد» wired to the real API (spec §2.8, §4:442, §5:465;
 * `docs/screens.md:102`; PRD §6.4.1). Owner of the wiring: **P3-T16** (`tasks.md:96`, wave 2 —
 * "Wire T-4, T-5, T-6", tests to green: `t04,t05,t06.spec.tsx`). This file is what it makes green.
 *
 * ## What is red, and why it is the sanctioned kind
 *
 * `T04EmployeeMonth.tsx` is a LANDED PROTOTYPE (CONVENTIONS.md:98) — read whole (401 lines)
 * before writing a line here. It makes **zero** network calls today: no `fetch`, no
 * `useQuery`, anywhere in the file; the shared `useNarrowViewport` hook's one `useEffect`
 * (`app/src/lib/useNarrowViewport.ts:9-16`) is
 * the touch/desktop breakpoint watcher, unrelated to data. The month is instead computed
 * locally — `employee = employeeByJobNo(jobNoInput)` (line 101) against `packages/seed-data`'s
 * fixed 240-employee pool, then `buildGridRows(employee.siteId, null, year, month)` (line 107)
 * — and when the typed job number matches no local employee the screen shows a dead end, the
 * "لا يوجد موظف بهذا الرقم الوظيفي" `EmptyState` (lines 170-176), with **no** attempt to ask a
 * server that might know a person the 240-row demo pool does not.
 *
 * Every assertion below is written against the WIRED behaviour: search for a job number that
 * exists only on the real backend, and the screen still finds the man, because `GET
 * /api/attendance/person-month` — not `packages/seed-data` — is what answers "who is this".
 * Today every one of them fails for the same root cause (the search never leaves the browser),
 * which is category (c) of the brief's three sanctioned reds: an assertion against behaviour
 * the landed component does not yet render, with the component itself importing and mounting
 * cleanly — confirmed below by every test reaching real DOM output (the toolbar, the "لا يوجد
 * موظف" guard) rather than throwing on import or on render.
 *
 * ## The three rules every screen spec in this phase follows (PD-164, `DECISIONS.md:372`)
 *
 * 1. **msw is in no `package.json`.** `gate.md:75`'s "against msw with OpenAPI examples" is
 *    corrected at `gate.md:125` (§2a) — every screen spec builds its own
 *    `vi.stubGlobal('fetch', …)` in-file, exactly as `a08.spec.tsx:72` / `r01.spec.tsx:112` /
 *    `a09.spec.tsx:286-344` state and do, and as `t01.spec.tsx` (same wave, same file day)
 *    also does. No `app/test/support/fetch.ts` is written.
 * 2. **The PAGE component is imported directly.** `app/src/api/attendance.ts` does not exist
 *    — P3-T16 creates it — and importing it would break `pnpm typecheck`, part of the gate.
 * 3. Every payload below is shaped from the Zod-inferred types in `@tajwal/contracts`
 *    (`packages/contracts/src/attendance/record.ts`), never from `spec.md` §4's prose table
 *    (ruling R-24, settled as PD-159, `DECISIONS.md:367`). §4's own row for this endpoint
 *    (`spec.md:442`) happens to agree with `personMonthQuerySchema` (`record.ts:905-908`,
 *    `{ person, period }`, no `strictObject` slip here — checked, not assumed) — but the
 *    row omits the `/api` prefix (as every survey-lane row does, PD-159) and says nothing
 *    about the RESPONSE shape, which is `PersonMonthResponse` (`record.ts:925-943`), never
 *    the prose's "per-contract strips + person-day totals + alerts". Every request below
 *    starts `/api` (CONVENTIONS.md:72).
 *
 * ## INV-7 and PD-153 — the reason this screen gets its own test, not a copy of t01's
 *
 * `inv-07.spec.ts` (landed, api-side) OWNS the invariant and the four count predicates —
 * this file cites it and does not re-derive or re-seed any of it. Its header (lines 25-56)
 * resolves the ambiguity `gate.md:40` leaves open: FOUR predicates exist, not one, in two
 * families —
 *
 *   ROWS (a recorded zero COUNTS):     `PersonMonthTotals.recorded_days` (record.ts:853),
 *                                      `PersonDayTotal.record_count` (record.ts:900)
 *   PRESENCE (a recorded zero does NOT count): `PersonDayTotal.claimant_contract_count`
 *                                      (record.ts:899)
 *
 * — and, separately, `payable_seconds = 0` has THREE meanings (`inv-07.spec.ts:57-72`,
 * PD-153, `DECISIONS.md:351`): (1) a recorded zero, captured and covered, nothing withheld;
 * (2) an UNACCEPTED out-of-roster zero — evidence exists, withheld by
 * `record.ts:636-653`'s `PayableOutOfRosterGate`, not an absence; (3) a `مقترح` zero — the
 * roster's own suggestion, nothing captured. `inv-07.spec.ts:591-636` already proves all of
 * this at the HTTP layer (`GET /api/attendance/person-month?person=&period=`, the exact same
 * route this screen calls) for meaning (1) against a hand-seeded database. **This file's job
 * is different and narrower: given a payload the server COULD send, does T-4 render the
 * distinctions on the pixel, or does it collapse three different problems into one visible
 * "0.0"?** Per the task brief: "a screen that renders «days worked» from the wrong one of
 * those is wrong in a way nobody notices until payroll."
 *
 * ## Boundary against the specs that have already landed
 *
 * `inv-07.spec.ts` owns the invariant and the four predicates — cited above, never re-proved
 * here (no `ownerPool`, no fixture helper, no database of any kind touched by this file).
 * `t01.spec.tsx` owns T-1, the DEPARTMENT grid (`GridResponse`, `GridCell`) — this file owns
 * T-4, ONE PERSON's month across contracts (`PersonMonthResponse`, `PersonMonthDayCell`), a
 * different contract type entirely (`record.ts:800-826` vs `grid.ts:119-239`) even though the
 * two screens share a visual vocabulary (`KIND_TINT`, `SOURCE_UNDERLINE`, both re-exported
 * from `@tajwal/seed-data` and identical to `ATTENDANCE_DAY_KINDS`/`SOURCE_FLAGS` in
 * `enums.ts:150-166`). T-4 has no editor: `T04EmployeeMonth.tsx` carries no F2 handler, no
 * `onPaste`, no keyboard-commit path (grepped before writing this file) — it is `screens.md:
 * 102`'s read-only "شرائط شهرية" plus a read-only drawer, so this file asserts no PUT, no
 * POST, no Idempotency-Key; T-1's paste/keyboard/edit mechanics
 * (`paste-diff-applies-nothing.spec.ts`, `t01.spec.tsx`'s own keyboard `describe`) are not
 * this screen's concern. `t07`'s review-queue rail and `queue-sla-per-kind.spec.ts`'s twenty
 * kinds are not touched — this screen's `alerts` field carries only the two person-day kinds
 * (`PersonDayAlertKind`, record.ts:720) and this file does not exercise them (out of the
 * brief's named scope: spec.md §2.8/§5, gate.md §2, `screens.md`'s T-4 row, INV-7).
 *
 * ## R-14 / PD-143 (`DECISIONS.md:336`) reaches T-4 too, by name
 *
 * PD-143 names T-4 explicitly: "T-1's cell lock and T-4 / T-13's cell lock currently mean
 * different things inside one package." The CELL lock is a signed `daily_sheet` (migration
 * `0305`) and **is** phase-3's; the COLUMN lock (`PersonMonthResponse.locked_days`,
 * record.ts:940) has **no** phase-3 source. This file's last `describe` sends
 * `locked_days: []` and renders one cell's OWN lock (`PersonMonthDayCell.locked`,
 * record.ts:823) from the payload — never claiming a server computes `locked_days`, per the
 * ruling's own words about t01. Unlike t01, this file has no adversarial hard-coded local
 * rule to disprove: the search below targets a job number `packages/seed-data` does not
 * recognise (verified against the built package below), so `buildGridRows`'s own
 * `locked: d <= 10 && month === 8` (`packages/seed-data/src/attendance.ts:98`) never runs for
 * it — there is nothing local to collide with.
 *
 * ## P3-T16 edit — the identity fixture PD-286 asks for (`DECISIONS.md:572`)
 *
 * `mount()` now serves `GET /persons?q=` (the PersonPicker T-4 chooses the person with;
 * formerly `GET /persons/by-job-number/{n}`) (a wired screen's identity lookup,
 * PD-286's shape — "a screen spec that drives such a picker serves those … routes from its
 * `mount()`"): `JOB_NO` answers a `PersonRow` carrying `id: PERSON_ID`,
 * `master_job_number: JOB_NO`, `name_ar: PERSON_NAME_AR`; every other job number answers a 404
 * envelope, so the wired screen's own `person → person-month` chain (T04EmployeeMonth.tsx)
 * has a real identity to resolve rather than hitting `NoRouteInSpec` (501). Fixture-only — no
 * assertion below moved.
 *
 * ## House style
 *
 * Follows `a09.spec.tsx` and `a12.spec.tsx` (read whole before writing a line here): a
 * `serve`/`calls`/`fetchMock` stub built in-file, payloads shaped from the real contracts, a
 * comment above every non-obvious assertion naming the file:line it comes from, and every
 * "0.0" cell paired with a NEIGHBOUR of a different meaning, so a test cannot pass by a
 * component that renders every zero — or every blank — alike. (`t01.spec.tsx`, the same
 * wave's sibling for T-1, independently arrived at the identical stub shape; its own line
 * numbers are cited twice below for the "illustrative sentinel" convention and, because that
 * file is being authored concurrently in this same wave, are more likely to have drifted by
 * the time this is read than anything cited above — verify them again before trusting them.)
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T4 = screenDef('T-4')

// ── identity: a job number the LOCAL 240-employee pool cannot answer, on purpose ──────
//
// `packages/seed-data/src/employees.ts:63-72` (`makeEmployees`) mints exactly 240 rows,
// jobNo = `String(80000 + i*7 + rand(0..4))` for i in [0,240) — verified against the BUILT
// package (not merely read): every jobNo therefore lies in [80000, 81673], and '90001' is
// outside that range on both ends by construction, not merely "probably absent". Any
// assertion below that depends on the server having answered, rather than on
// `packages/seed-data` happening to agree with this file's numbers, is anchored on this gap.

const JOB_NO = '90001'
if (EMPLOYEES.some((e) => e.jobNo === JOB_NO)) {
  // A guard against `packages/seed-data`'s generator changing under this file's feet — if
  // this ever throws, every test below needs a new JOB_NO, not a rewrite of its assertions.
  throw new Error(`fixture assumption broken: packages/seed-data now has a real employee ${JOB_NO}`)
}

const PERSON_ID = '01PERSON00000000T04STUB01'
const PERSON_NAME_AR = 'اختبار شهر الموظف الواحد'
const CONTRACT_ID = '01CONTRACT0000000T04STUB1'
const JOB_TITLE_AR = 'فني اختبار T-4'
const SITE_ID = '01SITE00000000000T04STUB1'
const SITE_NAME_AR = 'موقع الاختبار'
const DEPARTMENT_ID = '01DEPT0000000000T04STUB01'
const DEPARTMENT_NAME_AR = 'قسم الاختبار'
const CONTRACT_LABEL = `${JOB_TITLE_AR} · ${SITE_NAME_AR}`
const PERIOD = '2026-08' // SEED_PERIOD (`packages/seed-data/src/core.ts:226`) — آب 2026
const DAYS_IN_MONTH = 31

function dateOf(day: number): string {
  return `2026-08-${String(day).padStart(2, '0')}`
}

const EIGHT_HOURS = Hours.fromDecimalHours('8').seconds // 28_800 — via Hours, never bare arithmetic
const SIXTEEN_HOURS = Hours.fromDecimalHours('16').seconds // 57_600 — same rule, not EIGHT_HOURS * 2

// ── the day cells (`PersonMonthDayCell`, record.ts:800-826) ──────────────────────────
//
//   3  — no record at all (INV-7's blank; `record.ts:807`)
//   4  — meaning (1), the RECORDED zero: captured, roster-covered, nothing withheld
//   5  — meaning (2), the UNACCEPTED OUT-OF-ROSTER zero: device_seconds real, payable withheld
//   6  — meaning (3), the مقترح zero: the roster's own suggestion, nothing captured
//   27 — an ordinary 8h day whose record sits inside a SIGNED daily_sheet (R-14/PD-143)
//
// Days 4, 5 and 6 all render the same "0.0" text (`hoursString`, `enums.ts:476-478`, one
// decimal place) — that is the whole point: three different facts, one visible number,
// unless the cells around them carry something else to tell them apart.

const BASE_CELL: Omit<PersonMonthDayCell, 'day' | 'date'> = {
  // PD-673 R9/R6 — an ordinary day: not exempt, and no open `unpaired_punch`/`orphan_out`
  // for this person-day. `t04-segments.spec.tsx` is where a `true` is asserted.
  contract_exempt: false,
  has_open_evidence: false,
  segments: [],
  superseded_segments: [],
  attendance_record_id: null,
  payable_seconds: null,
  hours: null,
  day_kind: 'عمل',
  source: null,
  adjusted: false,
  corrected: false,
  crosses_midnight: false,
  out_of_roster: false,
  out_of_roster_accepted: false,
  times_unknown: false,
  locked: false,
  suggested_seconds: null,
  // G-21: the server's day fact; these specs are about hours and blanks, not attendance.
  attendance: {
    employment_contract_id: '',
    date: '',
    status: 'not_assessed',
    absence_rule_id: null,
    pending_reasons: [],
    lateness: null,
    lateness_not_assessed: null,
    leave_paid: null,
  },
}

const NO_ATTENDANCE: AttendanceMonthSummary = {
  present_days: 0,
  absent_days: 0,
  pending_days: 0,
  not_assessed_days: 0,
  late_days: 0,
  late_seconds: 0,
  lateness_not_assessed_days: 0,
  absent_dates: [],
  pending_dates: [],
}

const CELL_OVERRIDES: Record<number, Partial<PersonMonthDayCell>> = {
  4: {
    attendance_record_id: 'RECORD-DAY-4',
    payable_seconds: { seconds: 0 },
    hours: '0.0',
    day_kind: 'عمل',
    source: 'آلي',
  },
  5: {
    attendance_record_id: 'RECORD-DAY-5',
    payable_seconds: { seconds: 0 },
    hours: '0.0',
    day_kind: 'خارج الروستر',
    source: 'آلي', // the device captured real evidence — inv-07.spec.ts:502-505's own scenario
    out_of_roster: true,
    out_of_roster_accepted: false,
  },
  6: {
    attendance_record_id: 'RECORD-DAY-6',
    payable_seconds: { seconds: 0 },
    hours: '0.0',
    day_kind: 'عمل',
    source: 'مقترح',
    suggested_seconds: { seconds: EIGHT_HOURS }, // "kept even after the value was edited" (record.ts:824)
  },
  27: {
    attendance_record_id: 'RECORD-DAY-27',
    payable_seconds: { seconds: EIGHT_HOURS },
    hours: '8.0',
    day_kind: 'عمل',
    source: 'آلي',
    locked: true,
  },
}

const CELLS: readonly PersonMonthDayCell[] = Array.from({ length: DAYS_IN_MONTH }, (_, i) => ({
  ...BASE_CELL,
  day: i + 1,
  date: dateOf(i + 1),
  ...CELL_OVERRIDES[i + 1],
}))

/** `PersonMonthTotals` (record.ts:841-861). The five phase-4 columns stay `null` "until it
 *  lands — rendered as «—», NEVER as 0" (record.ts:831-834), exactly as `GridTotals`' own
 *  five columns do on T-1 (`grid.ts:256`, `t01.spec.tsx`'s own `PENDING_CLASSIFICATION`). */
function totalsFor(overrides: Partial<PersonMonthTotals> = {}): PersonMonthTotals {
  return {
    device: { seconds: SIXTEEN_HOURS },
    payable: { seconds: EIGHT_HOURS },
    required: null,
    basic: null,
    ot_authorised: null,
    ot_unauthorised: null,
    rest: null,
    holiday: null,
    recorded_days: 4,
    zero_days: 3,
    out_of_roster_days: 1,
    unaccepted_out_of_roster_days: 1,
    adjusted_days: 0,
    ...overrides,
  }
}

function buildRow(overrides: Partial<PersonMonthContractStrip> = {}): PersonMonthContractStrip {
  return {
    employment_contract_id: CONTRACT_ID,
    job_title_ar: JOB_TITLE_AR,
    department_id: DEPARTMENT_ID,
    classification_coverage: {
      status: 'none', records: 1, classified: 0, missing: 1, stale: 0, halted: 0,
      in_flight: null, in_flight_error: null, last_run_at: null,
    },
    department_name_ar: DEPARTMENT_NAME_AR,
    site_id: SITE_ID,
    site_name_ar: SITE_NAME_AR,
    attendance_type: 'شهري',
    employed_days: DAYS_IN_MONTH,
    cells: CELLS,
    totals: totalsFor(),
    attendance: NO_ATTENDANCE,
    ...overrides,
  }
}

/**
 * `PersonDayTotal[]` (record.ts:891-903) — the COMBINED person-level series T-4's bottom
 * strip renders. With exactly one contract this file's numbers agree with the strip's own
 * cells day for day (a second-contract scenario, and the >16h/>24h alert it would enable,
 * is `person-day-alerts.spec.ts`'s and PD-165's — out of this file's named scope).
 */
const PERSON_DAY_OVERRIDES: Record<number, Partial<{
  payable_seconds: { seconds: number } | null
  hours: string | null
  record_count: number
  claimant_contract_count: number
}>> = {
  4: { payable_seconds: { seconds: 0 }, hours: '0.0', record_count: 1, claimant_contract_count: 0 },
  5: { payable_seconds: { seconds: 0 }, hours: '0.0', record_count: 1, claimant_contract_count: 0 },
  6: { payable_seconds: { seconds: 0 }, hours: '0.0', record_count: 1, claimant_contract_count: 0 },
  27: { payable_seconds: { seconds: EIGHT_HOURS }, hours: '8.0', record_count: 1, claimant_contract_count: 1 },
}

const PERSON_DAYS = Array.from({ length: DAYS_IN_MONTH }, (_, i) => {
  const day = i + 1
  const o = PERSON_DAY_OVERRIDES[day]
  return {
    day,
    date: dateOf(day),
    payable_seconds: o?.payable_seconds ?? null,
    hours: o?.hours ?? null,
    claimant_contract_count: o?.claimant_contract_count ?? 0,
    record_count: o?.record_count ?? 0,
    alert: null,
  }
})

/**
 * Illustrative sentinel magnitudes for the ROOT `totals` (PD-153's four-counter test,
 * below) — deliberately NOT the small per-cell counts `totalsFor()` above uses, and
 * deliberately all `> 31`. T-4's own day-header row renders the bare numbers 1..31 as plain
 * text (`T04EmployeeMonth.tsx:232`, `<span>{day}</span>`), so a totals figure inside that
 * range risks a `getAllByText` match against a day-of-month label instead of the totals
 * figure this test is actually about — a false PASS today for the wrong reason. `> 31`
 * closes that off completely. Illustrative in exactly the sense `t01.spec.tsx:150-152`'s
 * `TOTAL_ROW_COUNT = 447` and `a09.spec.tsx:210`'s "three rows shown, six hundred and fifty
 * computed" are: chosen by this file, not a corpus number CONVENTIONS.md:88 would forbid
 * inventing.
 */
const RECORDED_DAYS_SENTINEL = 47
const ZERO_DAYS_SENTINEL = 42
const UNACCEPTED_OUT_OF_ROSTER_SENTINEL = 38

function buildResponse(overrides: Partial<PersonMonthResponse> = {}): PersonMonthResponse {
  return {
    person_id: PERSON_ID,
    person_name_ar: PERSON_NAME_AR,
    job_no: JOB_NO,
    period: PERIOD,
    days_in_month: DAYS_IN_MONTH,
    classification_coverage: {
      status: 'none', records: 1, classified: 0, missing: 1, stale: 0, halted: 0,
      in_flight: null, in_flight_error: null, last_run_at: null,
    },
    rows: [buildRow()],
    total_row_count: 1,
    totals: totalsFor(),
    attendance: NO_ATTENDANCE,
    person_days: PERSON_DAYS,
    alerts: [],
    locked_days: [], // R-14/PD-143 — no phase-3 source for the COLUMN lock; never non-empty here
    trace_id: '01TRACE0000000000T04STUB1',
    ...overrides,
  }
}

// ── the fetch stub (PD-164) — built in-file, no shared support file ──────────────────

type Reply = { status?: number; body: unknown }
/**
 * A reply may be a PROMISE, so a witness can hold a response open and read what the screen
 * renders while the read is still in flight. That is only observable this way for the
 * placeholder-data case below: an immediately-answered stub can never show the in-between.
 */
type RouteReply = Reply | Promise<Reply>
type Route = { method: string; path: RegExp; reply: RouteReply | ((match: RegExpExecArray, init: RequestInit) => RouteReply) }

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
let approvalDayPathReply: unknown = { sheet: null }

function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  // The screen opens on the business clock's month (MonthPicker); pin it to the seeded August so
  // the fixtures stay reachable whatever year the suite runs in. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-08-31T09:00:00Z'))
  routes = []
  calls = []
  approvalDayPathReply = { sheet: null }
  fetchMock = vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })

    for (const route of routes) {
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } = typeof route.reply === 'function' ? await route.reply(match, init) : await route.reply
      // A fresh Response per call (a09.spec.tsx:317-320) — a body stream is read once.
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    }

    return new Response(
      JSON.stringify({
        code: 'NoRouteInSpec',
        message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
        message_en: `t04.spec.tsx has no route for ${method} ${url}`,
      }),
      { status: 501, headers: { 'content-type': 'application/json' } },
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** PD-286's identity fixture — see the header's "P3-T16 edit" note. */
function personRow(overrides: Partial<PersonRow> = {}): PersonRow {
  return {
    id: PERSON_ID,
    legal_entity_id: 'TAJWAL',
    master_job_number: JOB_NO,
    name_ar: PERSON_NAME_AR,
    name_en: null,
    nationality_id: null,
    hire_date: '2020-01-01',
    gender: null,
    status: 'active',
    ss_enrolled: false,
    ss_enrolled_from: null,
    ss_number: null,
    fingerprint_exempt: false,
    primary_contract_id: null,
    phone: null,
    notes: null,
    merged_into_person_id: null,
    merged: false,
    archived_at: null,
    created_at: '2020-01-01T00:00:00+03:00',
    ...overrides,
  }
}

function mount(entry: string = T4.path) {
  // PD-286: the wired identity lookup, served BEFORE render — `serve` unshifts, so this
  // lands AHEAD of the person-month route a test registered before calling mount().
  // T-4 now picks the person through the shared PersonPicker (`GET /api/persons?q=`).
  serve('GET', /^\/api\/persons(\?.*)?$/, { body: { rows: [personRow()], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/auth\/me$/, { body: { user: { id: PERSON_ID, login: 't4-reader', display_name: PERSON_NAME_AR }, realm: 'staff', roles: [], permissions: ['workflow.approval.read'], scopes: [], field_visibility: {} } })
  serve('GET', /^\/api\/approvals\/day-path\?.*/, (match) => {
    approvalDayPathQuerySchema.parse(Object.fromEntries(new URL(match[0], 'http://t04.test').searchParams.entries()))
    return { body: approvalDayPathResponseSchema.parse(approvalDayPathReply) }
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <T04EmployeeMonth screen={T4} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

/** The toolbar's PersonPicker: type the query, then choose the server's match. */
async function searchFor(query: string) {
  const input = screen.getByPlaceholderText('اسم أو رقم وظيفي…')
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: query } })
  const option = await waitFor(
    () => within(screen.getByTestId(TESTIDS.t4.personSearch)).getByTestId(TESTIDS.t4.personSearchOption),
    { timeout: 1500 },
  )
  fireEvent.click(option)
}

/** The one contract strip, found by its human summary rather than its opaque row key. */
function queryContractStripEl(label = CONTRACT_LABEL): HTMLElement | null {
  const summary = screen.queryByText(label)
  return summary?.closest<HTMLElement>('[dir="ltr"]') ?? null
}

function contractStripEl(label = CONTRACT_LABEL): HTMLElement {
  const el = queryContractStripEl(label)
  if (!el) throw new Error(`no element renders contract summary ${label} — T-4 did not render this contract at all`)
  expect(screen.queryByText(CONTRACT_ID)).toBeNull()
  return el
}

/** The combined "الإجمالي الشخصي" strip (`T04EmployeeMonth.tsx:287-325`) — same mechanism,
 *  climbing from its own label instead of a contract id. */
function combinedStripEl(): HTMLElement {
  const label = screen.getByText('الإجمالي الشخصي')
  const el = label.closest<HTMLElement>('[dir="ltr"]')
  if (!el) throw new Error('the "الإجمالي الشخصي" label is not inside a dir="ltr" strip')
  return el
}

/**
 * The one day button for `day` inside a strip, found by its own `title`, not by position.
 * Every day button — per-contract (`T04EmployeeMonth.tsx:252-263`) and combined
 * (`:296-307`) alike — carries a title containing `… يوم {day}: …` (`:256`, `:300`); the
 * colon immediately after the number rules out day 1's marker matching day 11's, 12's, ….
 * Matching on this marker instead of indexing `querySelectorAll('button')` positionally
 * keeps the lookup correct even if the wiring lane adds a button inside a strip (a
 * row-collapse toggle, a totals drill-down) that would otherwise shift every later day's
 * index by one and turn INV-7's blank/zero pair into a silent off-by-one.
 */
function dayButtonEl(stripEl: HTMLElement, day: number): HTMLElement {
  const marker = `يوم ${day}:`
  const buttons = Array.from(stripEl.querySelectorAll<HTMLElement>('button'))
  const found = buttons.find((button) => button.title.includes(marker))
  if (!found) throw new Error(`no button inside this strip carries the day-${day} title marker "${marker}"`)
  return found
}

/** Mount, search for the server-only employee, and wait for the strip GET
 *  /api/attendance/person-month must produce. The one setup every test below needs. */
async function openMonth(): Promise<HTMLElement> {
  mount()
  await searchFor(JOB_NO)
  return waitFor(
    () => {
      const el = queryContractStripEl()
      if (!el) {
        throw new Error(
          `no element renders contract summary after searching "${JOB_NO}" — T-4 never asked ` +
            'the server for GET /api/attendance/person-month; it is still gated on ' +
            'employeeByJobNo(jobNoInput) (T04EmployeeMonth.tsx:101) finding a LOCAL row in ' +
            'packages/seed-data, so a job number the 240-row demo pool does not carry dead-ends ' +
            'on the "لا يوجد موظف بهذا الرقم الوظيفي" EmptyState (T04EmployeeMonth.tsx:170-176) ' +
            'with no request ever sent',
        )
      }
      return el
    },
    { timeout: 500 },
  )
}

// ── the month is read from the server, never derived from packages/seed-data ─────────

describe('T-4 reads GET /api/attendance/person-month — a job number the local demo pool does not have must still resolve', () => {
  it('sends person + period and renders the server\'s PersonMonthResponse in place of the "لا يوجد موظف" dead end', async () => {
    serve('GET', /^\/api\/attendance\/person-month/, { body: buildResponse() })
    mount()

    // Deliberately no synchronous assertion here. Today, before any wiring, this render IS
    // the "لا يوجد موظف بهذا الرقم الوظيفي" dead end (packages/seed-data has no such
    // employee) — but once P3-T16 wires the screen, the render immediately after this line is
    // React Query's PENDING state: the client has not yet heard from the server and so
    // cannot know the employee is missing. Pinning the dead-end text to this exact instant
    // would force the wired screen to keep showing it while loading — precisely the
    // slow-network fallback CONVENTIONS.md:95 orders deleted, not merely hidden once the
    // response arrives. The negative form of this check — that the dead end is GONE once the
    // server has answered — is asserted later in this test, after the awaits below.
    await searchFor(JOB_NO)

    const [call] = await waitFor(
      () => {
        const found = callsTo('GET', /^\/api\/attendance\/person-month/)
        if (found.length === 0) {
          throw new Error(
            'searching "90001" sent no GET /api/attendance/person-month — T04EmployeeMonth.tsx ' +
              'still resolves the employee from employeeByJobNo() (line 101) instead of asking the server',
          )
        }
        return found
      },
      { timeout: 500 },
    )

    const url = new URL(call.url, 'http://t04.test')
    // CONVENTIONS.md:72 — every path starts /api; personMonthQuerySchema (record.ts:905-908).
    expect(url.pathname).toBe('/api/attendance/person-month')
    expect(url.searchParams.get('period'), 'personMonthQuerySchema.period is the selected month').toBe(PERIOD)
    // Left as `toBeTruthy()` rather than an exact value on purpose: whether the wiring sends
    // the typed job number verbatim or a person id it resolved first is P3-T16's call, not
    // this file's to presume — only that the schema's required `person` field (an id,
    // record.ts:906, common.ts:72) is not sent empty.
    expect(url.searchParams.get('person'), 'personMonthQuerySchema.person is required').toBeTruthy()
    // Freedom over WHICH id is sent is intentional (see above) — but not over sending the
    // literal string "undefined" or "null", the most likely shape of a wiring bug that would
    // otherwise slip past a bare `toBeTruthy()`.
    expect(url.searchParams.get('person')).not.toMatch(/^(undefined|null)$/)

    await waitFor(() => contractStripEl(), { timeout: 500 })
    // The server's identity is on screen — not merely "some row appeared".
    expect(screen.getAllByText(PERSON_NAME_AR).length).toBeGreaterThan(0)
    expect(screen.getAllByText(JOB_TITLE_AR).length).toBeGreaterThan(0)
    // CONVENTIONS.md:95 — once wired, the local dead end is DELETED, not left as a fallback
    // a slow network would still show.
    expect(
      screen.queryByText('لا يوجد موظف بهذا الرقم الوظيفي'),
      'the "no such employee" guard is still gating the screen once the server has answered',
    ).toBeNull()
  })
})

describe('T-4 opens on a linked person and month (?person=&period=, e.g. from T-6)', () => {
  it('reads the linked person\'s month without a second lookup, and names the chip from the server', async () => {
    serve('GET', /^\/api\/attendance\/person-month/, { body: buildResponse() })
    mount(`${T4.path}?person=${PERSON_ID}&period=2026-07`)

    const [call] = await waitFor(() => {
      const found = callsTo('GET', /^\/api\/attendance\/person-month/)
      if (found.length === 0) throw new Error('a linked person sent no GET /api/attendance/person-month')
      return found
    })
    const url = new URL(call.url, 'http://t04.test')
    expect(url.searchParams.get('person')).toBe(PERSON_ID)
    expect(url.searchParams.get('period')).toBe('2026-07')

    await waitFor(() => expect(within(screen.getByTestId(TESTIDS.t4.personSearch)).getByText(new RegExp(PERSON_NAME_AR))).toBeTruthy())
    expect(screen.queryByText('اختر موظفاً')).toBeNull()
  })

  it('ignores a malformed ?period= and opens on the current month', async () => {
    vi.setSystemTime(new Date('2026-09-17T12:00:00Z'))
    serve('GET', /^\/api\/attendance\/person-month/, { body: buildResponse() })
    mount(`${T4.path}?person=${PERSON_ID}&period=2026-13`)
    const [call] = await waitFor(() => {
      const found = callsTo('GET', /^\/api\/attendance\/person-month/)
      if (found.length === 0) throw new Error('no person-month read')
      return found
    })
    expect(new URL(call.url, 'http://t04.test').searchParams.get('period')).toBe('2026-09')
  })
})

// ── INV-7 at the pixel level, on BOTH strips this screen draws ────────────────────────

describe('INV-7 at the pixel level (inv-07.spec.ts owns the invariant and the four predicates; this file owns the rendering)', () => {
  it('the per-contract strip: day 3 (no record) renders no value text; day 4 (a recorded zero) renders "0.0"', async () => {
    serve('GET', /^\/api\/attendance\/person-month/, { body: buildResponse() })
    const row = await openMonth()

    const blank = dayButtonEl(row, 3)
    const zero = dayButtonEl(row, 4)
    // PersonMonthDayCell.hours (record.ts:806-807): `null` is no record — INV-7 says the
    // cell renders nothing, never a blank-looking "0" and never the string "null".
    expect(blank.textContent, 'day 3 has hours === null — it must render no value text').toBe('')
    // record.ts:895/897 (PersonDayTotal's own restatement) and inv-07.spec.ts:618-625 (the
    // TITLE CLAUSE ITSELF, on this exact endpoint): a recorded zero is a ROW, so it renders
    // its own string.
    expect(zero.textContent, 'day 4 has hours === "0.0" (a real row) — it must render that string').toBe('0.0')
  })

  it('the combined person-day strip: a contract\'s recorded zero (day 4) is still a captured row and must not look like day 3\'s total absence', async () => {
    serve('GET', /^\/api\/attendance\/person-month/, { body: buildResponse() })
    await openMonth()
    const combined = combinedStripEl()

    const blank = dayButtonEl(combined, 3)
    const recordedZero = dayButtonEl(combined, 4)
    // PersonDayTotal.hours (record.ts:897) is `null` only when NO contract has a record that
    // day (record.ts:894). Day 3: zero contracts have a row. Day 4: one contract has a row,
    // whose value happens to be zero — record_count=1, not 0 (record.ts:900).
    //
    // The trap this test exists to catch: T04EmployeeMonth.tsx:310's CURRENT combined-row
    // rule — `{c.claimants > 0 ? fmtHours(c.hours) : ''}` — renders BLANK whenever nobody
    // claims a positive hour, and a recorded zero is, by definition, never a claim
    // (claimant_contract_count excludes it, record.ts:899). Ported to the server payload
    // unchanged, that rule renders day 3 AND day 4 identically blank — exactly the collapse
    // PD-153 exists to forbid ("a screen that renders «days worked» from the wrong one of
    // those is wrong in a way nobody notices until payroll"). So this assertion is not
    // satisfied by carrying today's `claimants > 0` gate over to `claimant_contract_count`;
    // it needs the combined cell to key off `record_count` (or `payable_seconds !== null`)
    // for whether to show a value at all, and off `claimant_contract_count`/the value itself
    // for what to show.
    expect(blank.textContent, 'day 3: zero contracts have a record — must render nothing').toBe('')
    expect(
      recordedZero.textContent,
      'day 4: one contract HAS a record (record_count=1) even though nobody claims it ' +
        '(claimant_contract_count=0) — rendering it exactly like day 3\'s total absence hides ' +
        'that a row exists at all',
    ).not.toBe('')
  })
})

// ── PD-153: three meanings of one visible "0.0" ───────────────────────────────────────

describe('payable_seconds = 0 has three meanings and none may collapse into an identical cell (PD-153, DECISIONS.md:351)', () => {
  it('day 4 (recorded zero), day 5 (unaccepted out-of-roster zero) and day 6 (مقترح zero) all show "0.0" but are pairwise distinguishable', async () => {
    serve('GET', /^\/api\/attendance\/person-month/, { body: buildResponse() })
    const row = await openMonth()

    const recordedZero = dayButtonEl(row, 4) // meaning (1)
    const outOfRosterZero = dayButtonEl(row, 5) // meaning (2)
    const suggestedZero = dayButtonEl(row, 6) // meaning (3)

    // First, the shared fact: none of the three is blank — all three are real rows.
    for (const [el, name] of [[recordedZero, 'day 4'], [outOfRosterZero, 'day 5'], [suggestedZero, 'day 6']] as const) {
      expect(el.textContent, `${name} is a real row (payable_seconds is an object, not null) — must not render blank`).toBe('0.0')
    }

    // Then, the distinction PD-153 is actually about. Reusing the SAME vocabulary
    // T04EmployeeMonth.tsx already imports for its (today, local-only) cells
    // (`KIND_TINT`/`SOURCE_UNDERLINE`, `T04EmployeeMonth.tsx:12-13`, both re-exported
    // unchanged from `@tajwal/seed-data` and identical in value to `enums.ts:150-166`):
    //
    //   day 5 is the ONLY one of the three with day_kind = 'خارج الروستر' — it alone should
    //   carry KIND_TINT['خارج الروستر'] ('bg-violet-200' since 27 Sep 2026; spec §2.10's "rendered violet").
    expect(outOfRosterZero.className, 'day 5 (out of roster) must carry the violet out-of-roster tint').toContain(
      KIND_TINT['خارج الروستر'],
    )
    expect(recordedZero.className, 'day 4 (day_kind عمل) must NOT carry the out-of-roster tint').not.toContain(
      KIND_TINT['خارج الروستر'],
    )
    expect(suggestedZero.className, 'day 6 (day_kind عمل) must NOT carry the out-of-roster tint').not.toContain(
      KIND_TINT['خارج الروستر'],
    )

    //   day 6 is the ONLY one with source = 'مقترح' — it alone should carry the dotted
    //   suggestion underline, distinct from days 4/5's solid 'آلي' underline.
    expect(suggestedZero.className, 'day 6 (source مقترح) must carry the suggested-source underline').toContain(
      SOURCE_UNDERLINE['مقترح'],
    )
    expect(recordedZero.className, 'day 4 (source آلي) must carry the device-source underline, not مقترح\'s').toContain(
      SOURCE_UNDERLINE['آلي'],
    )
    expect(recordedZero.className).not.toContain(SOURCE_UNDERLINE['مقترح'])
    expect(outOfRosterZero.className, 'day 5 (source آلي too) is told apart from day 4 by TINT, not by source').not.toContain(
      SOURCE_UNDERLINE['مقترح'],
    )

    // Finally, the property PD-153 actually asks for, stated directly rather than only
    // through the two vocabularies above: no two of the three cells may render identically,
    // or "distinguishable" has not actually been achieved.
    expect(recordedZero.className, 'day 4 and day 5 render identically — meanings (1) and (2) have collapsed').not.toBe(
      outOfRosterZero.className,
    )
    expect(recordedZero.className, 'day 4 and day 6 render identically — meanings (1) and (3) have collapsed').not.toBe(
      suggestedZero.className,
    )
    expect(outOfRosterZero.className, 'day 5 and day 6 render identically — meanings (2) and (3) have collapsed').not.toBe(
      suggestedZero.className,
    )
  })
})

// ── PD-153's totals: three separate numbers, not one number wearing three names ───────

describe('recorded_days, zero_days and unaccepted_out_of_roster_days are separate numbers (PD-153; record.ts:853/855/858)', () => {
  it('renders all three sentinel totals distinctly, none of them silently equal to another', async () => {
    serve('GET', /^\/api\/attendance\/person-month/, {
      body: buildResponse({
        totals: totalsFor({
          recorded_days: RECORDED_DAYS_SENTINEL,
          zero_days: ZERO_DAYS_SENTINEL,
          unaccepted_out_of_roster_days: UNACCEPTED_OUT_OF_ROSTER_SENTINEL,
        }),
      }),
    })
    await openMonth()

    // record.ts:853 — days with a record at all, INV-7's row-existence count.
    expect(
      screen.getAllByText(String(RECORDED_DAYS_SENTINEL)).length,
      'PersonMonthTotals.recorded_days is not rendered anywhere on T-4',
    ).toBeGreaterThan(0)
    // record.ts:855 — "reported SEPARATELY because they are not absences": a zero day is
    // still a subset of the recorded days above, not a different population.
    expect(
      screen.getAllByText(String(ZERO_DAYS_SENTINEL)).length,
      'PersonMonthTotals.zero_days is not rendered anywhere on T-4',
    ).toBeGreaterThan(0)
    // record.ts:858 — the supervisor's OUTSTANDING decisions, a third fact again: hours
    // withheld today, pending a positive accept (spec §2.10, §5.3.8(1)).
    expect(
      screen.getAllByText(String(UNACCEPTED_OUT_OF_ROSTER_SENTINEL)).length,
      'PersonMonthTotals.unaccepted_out_of_roster_days is not rendered anywhere on T-4',
    ).toBeGreaterThan(0)

    // The point of PD-153, made explicit: a screen that quietly renders one of these three
    // numbers under all three labels has not distinguished anything. Since the three
    // sentinels are chosen distinct, three non-empty and PAIRWISE DIFFERENT hits is what
    // "three separate numbers" requires; the three assertions above already establish
    // presence, and distinctness follows from the three literals never being equal to one
    // another by construction (47, 42, 38) — a component collapsing two of them onto the
    // same rendered figure would fail one of the three counts above outright, since that
    // figure would then be missing under its own distinct label.
  })
})

// ── R-14 / PD-143: the two locks are independent, and only the cell lock is phase-3's ──

describe('the cell lock has a phase-3 source (a signed daily_sheet); the column lock does not (R-14/PD-143, DECISIONS.md:336)', () => {
  it('the drawer shows «مقفل» for day 27 (its own record is locked) and not for day 4 (an ordinary recorded zero)', async () => {
    // locked_days: [] throughout (buildResponse's default) — this file never claims any
    // server computes the COLUMN lock; only PersonMonthDayCell.locked (record.ts:823), a
    // per-record fact, is exercised.
    serve('GET', /^\/api\/attendance\/person-month/, { body: buildResponse() })
    const row = await openMonth()

    fireEvent.click(dayButtonEl(row, 27))
    // T04EmployeeMonth.tsx:369 — `{cell.locked && <Field label="الحالة"><Badge>مقفل</Badge></Field>}`,
    // read from THIS contract's own cell inside the drawer, not from any column-wide state.
    await waitFor(() => expect(screen.getByText('مقفل')).toBeTruthy(), { timeout: 500 })

    fireEvent.click(dayButtonEl(row, 4))
    await waitFor(
      () => expect(screen.queryByText('مقفل'), 'day 4 is not locked — the drawer must not say it is').toBeNull(),
      { timeout: 500 },
    )
  })
})

// ── G-21: lateness and absence are the server's day facts, displayed verbatim ──

describe('G-21 — T-4 displays the server’s attendance facts and computes none of them', () => {
  it('shows the month’s absences and counted lateness, and the drawer names the resolved rule', async () => {
    // Deliberately inconsistent with any rule a screen could hard-code: 07:23 against 07:00
    // with a 20-minute grace counting beyond the grace is 3 minutes — only a screen that
    // DISPLAYS the server's number shows «3 د».
    const late = {
      ...BASE_CELL.attendance,
      employment_contract_id: CONTRACT_ID,
      date: dateOf(27),
      status: 'present' as const,
      lateness: {
        expected_start: '07:00',
        first_in_at: `${dateOf(27)}T04:23:00.000Z`,
        late_seconds: 23 * 60,
        counted_seconds: 3 * 60,
        within_grace: false,
        grace_minutes: 20,
        count_mode: 'beyond_grace' as const,
        lateness_rule_id: 'RULE-LATENESS',
        grace_rule_id: 'RULE-GRACE',
      },
    }
    const cells = CELLS.map((cell) => (cell.day === 27 ? { ...cell, attendance: late } : cell))
    const summary = {
      ...NO_ATTENDANCE,
      present_days: 1,
      absent_days: 2,
      late_days: 1,
      late_seconds: 3 * 60,
      absent_dates: [dateOf(3), dateOf(9)],
    }
    serve('GET', /^\/api\/attendance\/person-month/, {
      body: buildResponse({ rows: [buildRow({ cells, attendance: summary })], attendance: summary }),
    })
    const row = await openMonth()

    const totals = await screen.findByTestId(TESTIDS.t4.attendanceTotals)
    expect(totals.textContent).toContain('أيام غياب')
    expect(totals.textContent).toContain('3 د')
    expect(totals.textContent).toContain('03/08/2026')

    fireEvent.click(dayButtonEl(row, 27))
    const lateness = await screen.findByTestId(TESTIDS.t4.dayLateness)
    expect(lateness.textContent).toContain('3 د')
    expect(lateness.textContent).toContain('07:00')
    expect(lateness.textContent).toContain('07:23')
    expect(lateness.textContent).toContain('سماحية 20 د — يُحتسب ما بعد السماحية فقط')
  })
})

describe('repaired device evidence keeps its own source underline', () => {
  it('renders مصلح with a distinct style while the existing source styles remain available', async () => {
    const repairedCells = CELLS.map((cell) =>
      cell.day === 6 ? { ...cell, source: 'مصلح' as const } : cell,
    )
    serve('GET', /^\/api\/attendance\/person-month/, {
      body: buildResponse({ rows: [buildRow({ cells: repairedCells })] }),
    })
    const row = await openMonth()
    const repaired = dayButtonEl(row, 6)

    expect(repaired.className).toContain(SOURCE_UNDERLINE['مصلح'])
    expect(SOURCE_UNDERLINE['مصلح']).not.toBe(SOURCE_UNDERLINE['آلي'])
    expect(SOURCE_UNDERLINE['آلي']).toBe('border-b border-slate-300')
    expect(SOURCE_UNDERLINE['يدوي']).toBe('border-b border-dashed border-blue-500')
    expect(SOURCE_UNDERLINE['مقترح']).toBe('border-b border-dotted border-slate-400')
    expect(SOURCE_UNDERLINE['مرحّل']).toBe('border-b-[3px] border-double border-emerald-500')
  })
})

// ── the previous month stays on screen while the next one loads ─────────────────────────

/**
 * `usePersonMonth` reads with `placeholderData: keepPreviousData` (`api/attendance.ts`), which
 * is what THIS file replaces as the mechanism. T-4 used to keep the last answered month in its
 * OWN state for exactly this reason; the read now owns it, and one screen-local cache of the
 * same month is one too many.
 *
 * ## What would fail without it
 * An emptied strip for the length of the request, read as «this man worked no days that month»:
 * every figure on the screen is the SERVER's, so there is nothing to dim or re-zero from the
 * outgoing month. The two months here carry different `recorded_days` sentinels, so the
 * assertion reads the server's own number rather than the screen's willingness to keep some
 * pixels.
 */
describe('the outgoing month stays visible while the next month is still loading (placeholderData, no screen-local copy)', () => {
  const NEXT_PERIOD = '2026-09'
  const OUTGOING_SENTINEL = RECORDED_DAYS_SENTINEL
  const INCOMING_SENTINEL = 51

  it('keeps the previous month on screen while the new read is in flight, and swaps only when it answers', async () => {
    let release: (() => void) | undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    serve('GET', /^\/api\/attendance\/person-month/, async (match) => {
      // `match.input`, not `match[0]`: the route pattern stops at the path, so `match[0]` is
      // the PATH alone and its query string is empty. `personMonthQuerySchema.parse` then
      // validates the read exactly as every other witness in this file does.
      const query = personMonthQuerySchema.parse(
        Object.fromEntries(new URL(match.input, 'http://t04.test').searchParams.entries()),
      )
      if (query.period === NEXT_PERIOD) {
        await held // the new month is IN FLIGHT for the whole of the middle section below
        return { body: buildResponse({ period: NEXT_PERIOD, totals: totalsFor({ recorded_days: INCOMING_SENTINEL }) }) }
      }
      return { body: buildResponse({ totals: totalsFor({ recorded_days: OUTGOING_SENTINEL }) }) }
    })
    const row = await openMonth()
    expect(screen.getAllByText(String(OUTGOING_SENTINEL)).length, 'the outgoing month rendered').toBeGreaterThan(0)

    // The month picker: the request for the next month goes out …
    const select = document.querySelector<HTMLSelectElement>('[data-month-picker] select')
    if (!select) throw new Error('the toolbar carries no month picker, so T-4 cannot be asked for another month at all')
    fireEvent.change(select, { target: { value: NEXT_PERIOD } })
    await waitFor(() => {
      const reads = callsTo('GET', /^\/api\/attendance\/person-month/)
      if (reads.length < 2) throw new Error(`switching to ${NEXT_PERIOD} sent no second person-month read`)
      expect(new URL(reads[1].url, 'http://t04.test').searchParams.get('period')).toBe(NEXT_PERIOD)
    }, { timeout: 1000 })

    // … and while it is unanswered, the OUTGOING month is still the one on screen: its
    // server figure is still rendered and the new month's is nowhere yet.
    expect(
      screen.getAllByText(String(OUTGOING_SENTINEL)).length,
      'the outgoing month was emptied while the next one was still in flight — an empty strip ' +
        'reads as «he worked no days that month», and every figure here is the server\'s',
    ).toBeGreaterThan(0)
    expect(screen.queryByText(String(INCOMING_SENTINEL)), 'the incoming figure appeared before the server sent it').toBeNull()
    expect(dayButtonEl(row, 27).textContent, 'the outgoing strip is still navigable mid-flight').toBe('8.0')

    // Inside `act`, because the state update that swaps the month is React's and the test is
    // the one releasing the response — outside it the swap waits for the next act-wrapped
    // interaction, which is the next thing this test would otherwise be asserting.
    await act(async () => {
      release!()
    })
    await waitFor(
      () => {
        expect(
          screen.queryByText(String(OUTGOING_SENTINEL)),
          'the outgoing month is still shown after the new one answered',
        ).toBeNull()
        expect(screen.getAllByText(String(INCOMING_SENTINEL)).length).toBeGreaterThan(0)
      },
      { timeout: 1000 },
    )
  })
})

describe('T-4 day drawer approval context', () => {
  it('reads the selected department/date path and embeds it read-only', async () => {
    const stationId = '01STATION0000000000T04PATH1'
    const roleId = '01ROLE000000000000T04PATH1'
    const groupId = '01GROUP00000000000T04PATH1'
    const pathResponse = approvalDayPathResponseSchema.parse({
      sheet: {
        daily_sheet_id: '01SHEET00000000000T04PATH1',
        instance_id: '01INSTANCE00000000T04PATH1',
        cycle: 2,
        state: 'at_station',
        current_station_id: stationId,
        current_station_since: '2026-08-27T06:00:00.000Z',
        chain_stations: [{ station_id: stationId, role_id: roleId, role_name_ar: 'المشرف', station_kind: 'supervisor', required: true, allows_dual: false, sequence: 1, turnaround_sla_hours: 24 }],
        path: [{ ordinal: 1, station_id: stationId, station_kind: 'supervisor', role_id: roleId, group_id: groupId, required: true, entered_at: '2026-08-27T06:00:00.000Z', popped_at: null, carried: false, action_ids: [] }],
        change_events: [],
      },
    })
    approvalDayPathReply = pathResponse
    serve('GET', /^\/api\/attendance\/person-month/, { body: buildResponse() })
    const row = await openMonth()
    fireEvent.click(dayButtonEl(row, 27))

    await waitFor(() => expect(callsTo('GET', /^\/api\/approvals\/day-path\?/)).toHaveLength(1))
    const approvalReadUrl = new URL(callsTo('GET', /^\/api\/approvals\/day-path\?/)[0].url, 'http://t04.test')
    expect(approvalDayPathQuerySchema.parse(Object.fromEntries(approvalReadUrl.searchParams.entries()))).toEqual({ department_id: DEPARTMENT_ID, date: dateOf(27) })
    expect(await screen.findByTestId(TESTIDS.t4.approvalPath)).toBeTruthy()
    expect(screen.getByTestId(`${TESTIDS.t4.approvalPath}-timeline`).textContent).toContain('المشرف')
    expect(callsTo('GET', /^\/api\/approvals\/day-path\?/)).toHaveLength(1)
  })
})
