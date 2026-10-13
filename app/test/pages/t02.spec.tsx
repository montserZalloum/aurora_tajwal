import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildGridRows, daysInMonth, SITES } from '@tajwal/seed-data'
import { actSchema, dailySheetChangeEventSchema, listDailySheetsQuerySchema, manualEntrySchema, postAdjustmentSchema, signSheetSchema, unsignedSheetDaysQuerySchema } from '@tajwal/contracts'
import type {
  DailySheetApprovalResponse,
  DailySheetReadinessResponse,
  DepartmentRow,
  GridCell,
  GridColumnTotal,
  GridContractRow,
  GridPersonGroup,
  GridResponse,
  GridTotals,
  SiteRow,
  SuggestResponse,
} from '@tajwal/contracts'
import T02DailySheet from '../../src/pages/attendance/T02DailySheet'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import type { ReasonCodeRow } from '../../src/api/identity'
import { TESTIDS } from '../../src/testids'

/**
 * T-2 «كشف الدوام اليومي للقسم» — one department, one day, on a tablet in a supervisor's
 * hands (gate.md §3 item 6; docs/screens.md:100; tasks.md:95).
 *
 * ## What this file is really guarding, and why it is red
 *
 * `T02DailySheet.tsx` is a LANDED PROTOTYPE, unwired: `base` (T02DailySheet.tsx:189-199)
 * calls `buildGridRows()` straight from `packages/seed-data` — the CONVENTIONS §6 fallback
 * every unwired screen keeps until its wiring lane lands — and `confirmSignOff()`
 * (T02DailySheet.tsx:278-283) signs by flipping local state, never by asking a server.
 * P3-T15 (`tasks.md:95`) owns the wiring: `useDailySheet`, `useSignSheet`, and a new
 * `app/src/api/sheets.ts` that does not exist yet. Every assertion below is written against
 * that FUTURE wiring — the 200 and the real payload it will exchange with the server — so it
 * fails today for the prototype's actual reason (a fetch that is never made, a control that
 * is never rendered, a lock that is not conditioned on anything) and turns green untouched
 * the day P3-T15 lands. None of it asserts the prototype's current 404-free, request-free
 * behaviour as if that behaviour were the target.
 *
 * Four clauses, `gate.md`'s own list for this screen (§3 item 6 — "T-2 on a tablet width:
 * suggested fill pre-loaded; an out-of-roster row is violet and needs the supervisor's
 * positive acceptance; sign the sheet → DS-59 lock; T-9 prints with both signature blocks
 * (client pending)" — the T-9 clause is not this file's, see the boundary below):
 *
 *   1. SUGGESTED FILL IS PRE-LOADED, not merely available behind a button. Today the ONLY
 *      thing that turns a blank cell into a number is a manual click on «تحميل المقترح
 *      التلقائي» (`applySuggestedFill`, T02DailySheet.tsx:233-236, wired to the button at
 *      :440-442). spec.md:355 and :464 both say T-2 pre-loads it FROM THE PAYLOAD, on open.
 *   2. AN OUT-OF-ROSTER DAY IS VISUALLY DISTINCT (violet-50, spec.md:364) and PAYABLE ONLY ON
 *      A POSITIVE ACCEPTANCE (spec.md:355; `record.ts:533-548,549-552` — the `POST
 *      /attendance/{id}/accept-out-of-roster` this decision is for). Today
 *      `buildDisplayRow` (T02DailySheet.tsx:135-136) tints such a day `tone = 'warn'` — the
 *      same amber an orphan check-in punch gets (:139-140) — and shows its full seed-data
 *      hours immediately (T02DailySheet.tsx:113); nothing on the row asks anyone to accept
 *      anything.
 *   3. SIGNING IS AN ACT AGAINST THE SERVER, not a local flag. spec.md §4 gives it
 *      `POST /api/daily-sheets/{id}/sign` (`sync.ts:409-417`'s `signSheetSchema`); today
 *      `confirmSignOff()` never calls `fetch` at all.
 *   4. 44 PX TOUCH TARGETS (`tasks.md:95`, DS-54) — this one is largely already true of the
 *      prototype and is asserted as the regression guard it is, not invented as a gap.
 *
 * ## R-24 — the contract wins over spec §4's prose, and every path starts `/api`
 *
 * `POST /attendance/suggest?department=&date=` (`grid.ts:602-608`'s `suggestQuerySchema`,
 * `:611-642`'s `SuggestedFillRow`, `:649-666`'s `SuggestResponse`) and `POST
 * /attendance/{id}/accept-out-of-roster` (`record.ts:549-552`'s `acceptOutOfRosterSchema` —
 * `{reason_code_id, note}`, both nullable: "the decision IS the payload") are the two request
 * shapes this file relies on; `signSheetSchema` (`sync.ts:409-417` — `{signed_by, note}`) is
 * the third. None of them is invented here — see PD-159/R-24 (`DECISIONS.md:367`).
 *
 * PD-145 (`DECISIONS.md:338`) binds every spec to NAME a missing endpoint in its own header
 * rather than invent a shape a wiring lane must then guess at, and this file has one to name:
 * T-2's own per-employee daily-capture payload — what `useDailySheet` (spec.md §5,
 * `spec.md:464`'s own name for T-2/T-3's hook) would fetch — has NO declared response
 * contract anywhere in `packages/contracts`. `DailySheetListRow` (`sync.ts:772-789`) is the LIST screen's
 * summary-only shape (headcount and totals, no per-contract rows); `DailySheetPrintRow`
 * (`sync.ts:833-870`) is `t09`'s print-view row for a sheet already SIGNED — past the act
 * this file tests. Neither is a shape this file could mock as `useDailySheet`'s answer, so
 * **[superseded by P3-T15 — see «Wired-toolbar + grid fixtures» below: `mount()` now serves
 * `GET /api/attendance/grid` (the day is a slice of the department grid, as T-3's week is) and
 * `GET /api/daily-sheets`; nothing reads `base` any more. The paragraph is kept as the record of
 * why the capture payload had no contract of its own.]** this file mocks no sheet GET at all and every test below keeps reading `base` from
 * `buildGridRows()` (CONVENTIONS §6's fallback) the way the unwired prototype does; only the
 * suggest and sign requests are stubbed. P3-T15 must declare that response shape before a
 * `useDailySheet`-backed version of this file's suggest-fill test has anything to fetch from.
 *
 * ## msw / the fetch stub (PD-164, `DECISIONS.md:372`; §A.6 of the T03a handoff)
 *
 * `msw` is in no `package.json`. `fetch` is stubbed with `vi.stubGlobal`, exactly as the 33
 * landed page specs already do (`a09.spec.tsx`, `a12.spec.tsx`) — every reply is built INSIDE
 * the mock so a body stream is never reused across calls. `T02DailySheet.tsx` is imported
 * directly; `app/src/api/sheets.ts` is P3-T15's file and does not exist — importing it would
 * break `pnpm typecheck` (handoff §B.4).
 *
 * ## Golden numbers
 *
 * The out-of-roster fixture's DATE and JOB NUMBER are COMPUTED by calling `buildGridRows()`
 * from `@tajwal/seed-data` in this file, exactly the call `T02DailySheet.tsx:190` itself
 * makes — never hand-picked and re-typed. If the generator's seed ever changes what it
 * produces for this department, `findOutOfRosterDay()` below throws a named error instead of
 * silently asserting against a day that no longer exists (the trap PD-128 warns against for
 * the backend corpus applies here too, one layer up: the "corpus" a screen spec must not take
 * numbers from its own head is the shared dataset module, not the component under test). The
 * suggested-fill fixture's `employment_contract_id`/`person_id`/`name_ar` are COMPUTED the
 * same way, by `pickSuggestFillContract()` below — an earlier revision of this file typed
 * them as literals (`'CNT-T02-TEST-1'`, `'DEPT-JPMC-TEST'`) that matched no contract
 * `buildGridRows` ever produces for this department, so no future wiring that joins a
 * suggestion to a rendered row by `contractId` could ever have turned that test green. `t03a`
 * rework note, not a PD: caught by an Opus 5 critic re-running this file, not by any ruling.
 * `SUGGESTED_HOURS` ("10.75") stays a literal on purpose — a fixture value for the mocked
 * server response, not a business number, chosen only because no branch of the seed-data
 * generator (`packages/seed-data/src/attendance.ts:84-96`) ever produces a fractional
 * quarter-hour, so its appearance on screen can only be explained by the mocked request
 * actually being read.
 *
 * ## Wired-toolbar + grid fixtures (P3-T15 lane B — PD-286's pattern, fixture-only)
 *
 * `mount()` additionally serves, before `render`, every catalogue read the wired screen
 * fires on open: `GET /api/sites` (one `SiteRow`, id `JPMC`), `GET /api/sites/{id}/departments`
 * (one `DepartmentRow` per `JPMC.departments`, so the auto-selected first department IS
 * `DEPT` — its id is exported as `DEPARTMENT_ID`), `GET /api/attendance/grid` (computed
 * from the request's own `period` by `gridFromSeed()`, a converter defined below that maps
 * `buildGridRows()` — the same seed-data call this file already used for its "Golden
 * numbers" — onto the real `GridResponse` shape T-2 now reads instead of calling
 * `buildGridRows` itself), `GET /api/daily-sheets` (one open `DailySheetListRow`, id
 * `DS-T02-TEST-1`), and `GET /api/reason-codes` (one row in `attendance_correction`, the
 * cell editor's domain). None of this changes what any test below asserts — it only gives
 * the wired screen a server to read instead of the 501 `NoRouteInSpec` envelope every one
 * of these paths answered with before. Two places READ asynchronously because of it and
 * are marked so: the out-of-roster row lookup (the grid is now a network round trip after
 * the date change) and the touch-target test's cell count.
 *
 * ## The boundary — what this file does not re-prove
 *
 * `api/test/gates/p3/out-of-roster.spec.ts` (landed) owns the FLAG and the GATE in full: that
 * `out_of_roster` is trigger-set and never suppressed, that the whole day's payable seconds
 * are withheld until acceptance and released on it, and the roster-change drain. This file
 * asserts only the SCREEN's own affordance — that the day reads as distinct and that leaving
 * it alone is not how it gets accepted — and calls no accept endpoint itself. `t01.spec.tsx`
 * (this wave) owns T-1's own rendering of the identical violet-50 requirement; this file
 * checks T-2's rendering only. `t09.spec.tsx` (wave 11) owns the SIGNED sheet's print view and
 * its two signature blocks (`sync.ts:899-931`'s `DailySheetPrintView`) — this file stops at
 * the signing ACT and the lock it produces, never at what gets printed. `t03.spec.tsx` (this
 * wave) owns the weekly view. `t08.spec.tsx` (wave 11) owns the per-row adjustment write path
 * (`PUT /attendance/{id}`) that T-2's own «تعديل / إضافة ملاحظة» modal (BR-16) would use —
 * this file never opens that modal or asserts its request. Money does not appear on this
 * screen at all (T-2 shows hours, never JOD), so CONVENTIONS §6's money-as-strings rule has
 * no clause to test here.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const T2 = screenDef('T-2')

// ── the seed-data fixture (computed, not hand-picked — see "Golden numbers" above) ──────────

const JPMC = SITES.find((s) => s.id === 'JPMC')!
/** `T02DailySheet.tsx:26-27,164` — the screen's own default department. */
const DEPT = JPMC.departments[0]!
/** `T02DailySheet.tsx:165` — the screen's own default date. */
const DEFAULT_DATE = '2026-08-18'
const YEAR = 2026
const MONTH = 8

/**
 * The first day this department has an unlocked `'خارج الروستر'` cell in August 2026, per
 * `packages/seed-data/src/attendance.ts:90`'s own generator — the exact call
 * `T02DailySheet.tsx:190` makes. "Unlocked" excludes the period-locked first ten days of the
 * month (`attendance.ts:98`'s `locked: d <= 10 && month === 8`) so the row's only reason to be
 * unactionable is the one this file is testing, not an unrelated period lock.
 */
function findOutOfRosterDay(): { date: string; jobNo: string } {
  const rows = buildGridRows('JPMC', DEPT, YEAR, MONTH)
  for (const row of rows) {
    for (const cell of row.days) {
      if (cell.kind === 'خارج الروستر' && !cell.locked) {
        return { date: cell.date, jobNo: row.jobNo }
      }
    }
  }
  throw new Error(
    `packages/seed-data no longer generates an unlocked 'خارج الروستر' day for ${DEPT} in ` +
      `${YEAR}-${MONTH} — t02.spec.tsx's out-of-roster fixture needs a different department`,
  )
}

/**
 * The first UNLOCKED August day that HOLDS a record, and the first that does not — the two arms
 * of the row editor (PD-673 R1/R8), which is decided by exactly that: a day with a record gets
 * R8's hours act, a day with none gets the clock sheet. Computed from the same `buildGridRows`
 * call the sheet renders from, for the same reason as `findOutOfRosterDay()` above: a hand-typed
 * day could name a cell the seed never produces, and the assertion would then be about nothing.
 */
function findRecordAndBlankDays(): { withRecord: { date: string; jobNo: string }; blank: { date: string; jobNo: string } } {
  const rows = buildGridRows('JPMC', DEPT, YEAR, MONTH)
  let withRecord: { date: string; jobNo: string } | null = null
  let blank: { date: string; jobNo: string } | null = null
  for (const row of rows) {
    for (const cell of row.days) {
      if (cell.locked) continue
      if (cell.hours === null) blank ??= { date: cell.date, jobNo: row.jobNo }
      else withRecord ??= { date: cell.date, jobNo: row.jobNo }
    }
  }
  if (!withRecord || !blank) {
    throw new Error(
      `packages/seed-data no longer generates both a recorded and a blank unlocked day for ${DEPT} ` +
        `in ${YEAR}-${MONTH} — t02.spec.tsx's row-editor fixtures need a different department`,
    )
  }
  return { withRecord, blank }
}

/**
 * A real contract from the same (department, year, month) the sheet itself renders —
 * computed the same way `findOutOfRosterDay()` above is (see "Golden numbers"), and for the
 * identical reason: `employment_contract_id` is the JOIN KEY the component uses once wired
 * (`T02DailySheet.tsx:194`'s `contractId`, `:506`'s `rowKey`), and a literal id belonging to
 * no row `base` ever builds can never be joined to a rendered input — the defect this
 * replaces (delta brief blocker #1; the literal it replaced was `'CNT-T02-TEST-1'`).
 */
function pickSuggestFillContract(): { contractId: string; jobNo: string; name: string } {
  const [row] = buildGridRows('JPMC', DEPT, YEAR, MONTH)
  if (!row) {
    throw new Error(
      `packages/seed-data produced no contract for ${DEPT} in ${YEAR}-${MONTH} — t02.spec.tsx's ` +
        'suggested-fill fixture needs a different department',
    )
  }
  return { contractId: row.contractId, jobNo: row.jobNo, name: row.name }
}

// ── the wired toolbar's catalogue (P3-T15 — PD-286's pattern; see the header note) ──────────
// Shaped from `SiteRow`/`DepartmentRow` (packages/contracts/src/org.ts) and `ReasonCodeRow`
// (src/api/identity.ts:142-152), the same fixture shapes `t03.spec.tsx` already uses.

const LEGAL_ENTITY_ID = '01LEGALENTITY00000T02STUB1'

const SITE_ROW: SiteRow = {
  id: 'JPMC',
  legal_entity_id: LEGAL_ENTITY_ID,
  client_id: '01CLIENT000000000T02STUB1',
  name_ar: JPMC.name,
  name_en: JPMC.nameEn,
  geo_label: JPMC.geo,
  geo_lat: String(JPMC.lat),
  geo_lng: String(JPMC.lng),
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: JPMC.tone,
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

/** One `DepartmentRow` per `JPMC.departments` name — index 0 is `DEPT`, this file's own
 *  default department, so the screen's auto-selected first department IS the one
 *  `gridFromSeed()` below describes. */
const DEPARTMENT_ROWS: DepartmentRow[] = JPMC.departments.map((name, i) => ({
  id: `DEPT-${i}`,
  legal_entity_id: LEGAL_ENTITY_ID,
  site_id: 'JPMC',
  series_id: `SERIES-JPMC-${i}`,
  name_ar: name,
  name_en: null,
  opened_on: '2026-01-01',
  closed_on: null,
  outside_base_contract: false,
  price_list_override_id: null,
  cost_centre: null,
  headcount: 1,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}))
/** The id of `DEPT` — what the wired grid/sheet requests carry as `department=`. */
const DEPARTMENT_ID = DEPARTMENT_ROWS[0]!.id

/** `domain` is the slug «تعديل دوام» maps to (`api/db/seed/catalog.ts:38`, PD-286). */
const REASON_CODE_ROW: ReasonCodeRow = {
  id: '01REASONCODE000000T02STUB1',
  domain: 'attendance_correction',
  system_key: null,
  name_ar: 'تصحيح قيد دوام',
  name_en: null,
  requires_note: false,
  requires_approval: false,
  created_at: '2026-01-04T07:00:00.000Z',
  retired_at: null,
}

/** `GET /api/daily-sheets` — one open sheet, so the sign-off button is never disabled and
 *  every «arm the sign, wait for the id» test below has an id to arm against. */
const DAILY_SHEET_ROW = {
  id: 'DS-T02-TEST-1',
  legal_entity_id: LEGAL_ENTITY_ID,
  site_id: 'JPMC',
  department_id: DEPARTMENT_ID,
  sheet_date: DEFAULT_DATE,
  template_id: null,
  status: 'open' as const,
  supervisor_signed_by: null,
  supervisor_signed_at: null,
  client_signed_by: null,
  client_signed_at: null,
  document_key: null,
  note: null,
  created_at: '2026-08-18T06:00:00.000Z',
  updated_at: '2026-08-18T06:00:00.000Z',
  department_name_ar: DEPT,
  site_name_ar: JPMC.name,
  headcount: 1,
  actual: { seconds: 0 },
  exception_count: 0,
  open_queue_item_count: 0,
  signed_offline: false,
}

const DAILY_SHEET_READINESS: DailySheetReadinessResponse = {
  department_id: DEPARTMENT_ID,
  date: DEFAULT_DATE,
  ready: true,
  blockers: [],
  checked_at: '2026-08-18T06:00:00.000Z',
}

const PREPARER_STATION_ID = '01STATION000000000000T2PREP'
const NEXT_STATION_ID = '01STATION000000000000T2NEXT'
const UNSTAFFED_CLIENT_STATION_ID = '01STATION00000000000T2CLIENT'
const PREPARER_ROLE_ID = '01ROLE000000000000000T2PREP'
const NEXT_ROLE_ID = '01ROLE000000000000000T2NEXT'

const DAILY_SHEET_APPROVAL: DailySheetApprovalResponse = {
  daily_sheet_id: DAILY_SHEET_ROW.id,
  change_events: [],
  legal_entity_id: LEGAL_ENTITY_ID,
  client_id: '01CLIENT000000000000T02STUB1',
  client_name_ar: 'عميل اختبار',
  site_id: 'JPMC',
  site_name_ar: JPMC.name,
  department_id: DEPARTMENT_ID,
  department_name_ar: DEPT,
  sheet_date: DEFAULT_DATE,
  sheet_status: 'open',
  instance_id: null,
  cycle: null,
  state: 'unsigned',
  chain_status: 'available',
  chain_id: '01CHAIN00000000000000T2TEST',
  chain_scope_kind: 'client',
  chain_name_ar: 'سلسلة اعتماد العميل',
  chain_scope_name_ar: 'العميل',
  unstaffed_client_station_ids: [],
  chain_stations: [
    { station_id: PREPARER_STATION_ID, role_id: PREPARER_ROLE_ID, role_name_ar: 'المُعِدّ', station_kind: 'preparer', required: true, allows_dual: false, sequence: 1, turnaround_sla_hours: null },
    { station_id: NEXT_STATION_ID, role_id: NEXT_ROLE_ID, role_name_ar: 'المشرف', station_kind: 'supervisor', required: true, allows_dual: false, sequence: 2, turnaround_sla_hours: 24 },
  ],
  current_station_id: null,
  action_station_id: null,
  current_station_since: null,
  can_edit_returned: false,
  submitted_by: null,
  submitted_by_name_ar: null,
  path: [],
  allowed_next: [],
  route_options: [{ from_station_id: PREPARER_STATION_ID, destinations: [{ station_id: NEXT_STATION_ID, eligible_for_carry_through: false }] }],
  dual_progress: null,
  latest_rejection: null,
  worker_count: 1,
  payable_seconds: 0,
  workers: [],
}

const RETURNED_GROUP_ID = '01GROUP0000000000000T2RET'
const returnedApprovalFixture: DailySheetApprovalResponse = {
  ...DAILY_SHEET_APPROVAL,
  sheet_status: 'supervisor_signed',
  instance_id: '01INSTANCE00000000000T2RET',
  cycle: 1,
  state: 'returned',
  current_station_id: NEXT_STATION_ID,
  action_station_id: PREPARER_STATION_ID,
  current_station_since: '2026-08-18T06:00:00.000Z',
  can_edit_returned: true,
  path: [
    { ordinal: 0, station_id: PREPARER_STATION_ID, station_kind: 'preparer', role_id: PREPARER_ROLE_ID, group_id: RETURNED_GROUP_ID, required: true, entered_at: '2026-08-18T06:00:00.000Z', popped_at: null, carried: false, action_ids: [] },
    { ordinal: 1, station_id: NEXT_STATION_ID, station_kind: 'supervisor', role_id: NEXT_ROLE_ID, group_id: RETURNED_GROUP_ID, required: true, entered_at: '2026-08-18T06:00:00.000Z', popped_at: null, carried: true, action_ids: [] },
  ],
  route_options: [{ from_station_id: PREPARER_STATION_ID, destinations: [{ station_id: NEXT_STATION_ID, eligible_for_carry_through: false }] }],
  latest_rejection: { reason_code_id: '01REASONCODE000000T2RET', reason_ar: 'استكمال ساعات العامل', note: 'يرجى مراجعة ساعات يوم العمل', at: '2026-08-18T05:00:00.000Z' },
}

const inPathApprovalFixture: DailySheetApprovalResponse = {
  ...returnedApprovalFixture,
  state: 'at_station',
  action_station_id: NEXT_STATION_ID,
  can_edit_returned: false,
  latest_rejection: null,
}

const returnedToStationApprovalFixture: DailySheetApprovalResponse = {
  ...returnedApprovalFixture,
  action_station_id: NEXT_STATION_ID,
  can_edit_returned: false,
}

const completedApprovalFixture: DailySheetApprovalResponse = {
  ...returnedApprovalFixture,
  state: 'completed',
  current_station_id: null,
  action_station_id: null,
  current_station_since: null,
  can_edit_returned: false,
  path: returnedApprovalFixture.path.map((entry) => ({ ...entry, popped_at: '2026-08-18T07:00:00.000Z' })),
  latest_rejection: null,
}

function completedChangeEvent() {
  const snapshot = (payableSeconds: number) => ({
    attendance_record_id: '01RECORD000000000000T2DIFF1', person_id: '01PERSON000000000000T2DIFF1', person_name_ar: 'العامل سامر',
    employment_contract_id: '01CONTRACT00000000000T2DIFF1', payable_seconds: payableSeconds, actual_seconds: payableSeconds,
    first_in_at: null, last_out_at: null, out_of_roster: false, out_of_roster_accepted_by: null, out_of_roster_accepted_at: null, day_kind: null,
    classification_source: null, roster_seconds: null, ph_allowance_seconds: null, standard_day_applied: null,
    qualifies_as_worked_day: null, basic_seconds: payableSeconds, overtime_seconds: 0, rest_day_seconds: 0,
    holiday_seconds: 0, authorised_overtime_seconds: 0, unauthorised_overtime_seconds: 0,
    midnight_split_applied: null, midnight_split_source: null, source_flag: 'manual',
  })
  return dailySheetChangeEventSchema.parse({
    event_type: 'change_reconciled', at: '2026-08-18T06:30:00.000Z', actor_id: null, actor_display_name: 'النظام',
    source: 'job', reason_code_id: null, reason_ar: 'تعديل ساعات العامل بعد الاعتماد',
    before_fingerprint: 'قبل', after_fingerprint: 'بعد',
    rows: [{ attendance_record_id: '01RECORD000000000000T2DIFF1', person_name_ar: 'العامل سامر', before: snapshot(28_800), after: snapshot(25_200) }],
  })
}

function invalidatedChangeEvent() {
  return dailySheetChangeEventSchema.parse({
    event_type: 'approval_invalidated', at: '2026-08-18T06:30:00.000Z', actor_id: null, actor_display_name: 'النظام',
    source: 'job', reason_code_id: null, reason_ar: 'بلا سلسلة اعتماد',
    before_fingerprint: 'قبل', after_fingerprint: null, rows: [],
  })
}

// ── the grid converter (P3-T15 — PD-286): buildGridRows' seed shape onto GridResponse ──────

function totalsOf(actual: string): GridTotals {
  // Six of seven are phase-4's and null until it lands (grid.ts:256-260) — never 0.
  return { actual, matloub: null, basic: null, ot_authorised: null, ot_unauthorised: null, rest: null, holiday: null }
}

/**
 * Maps `buildGridRows('JPMC', dept, year, month)` (`@tajwal/seed-data`'s `GridRow`) onto a
 * `GridResponse` (`packages/contracts/src/attendance/grid.ts`) — the shape the wired T-2
 * now reads via `GET /api/attendance/grid` instead of calling `buildGridRows` itself
 * (P3-T15 lane B). `.toFixed(1)` below, on a cell's `hours` and on a row's own `actual`, is
 * the ONE sanctioned display rounding in this file: this function plays the SERVER's part
 * (grid.ts:50-56 — «hours are strings with 1 dp», a server obligation), not the screen's —
 * nowhere in `T02DailySheet.tsx` itself does an hours value get parsed back into a number.
 */
/**
 * PD-673 R1 / §16 — the ONE switch that turns a cell into a two-period day, for the split-shift
 * guard. A supervisor's own two segments (R1's `supervisor_typed`), because the case under test is
 * the one where the inline fast path is most tempting: two stored periods, an existing record,
 * and nothing locked. Reset in `beforeEach` alongside the other per-test state.
 */
let splitDayOnFirstRow = false
const SPLIT_MORNING = { in_at: `${DEFAULT_DATE}T08:00:00+03:00`, out_at: `${DEFAULT_DATE}T12:00:00+03:00` }
const SPLIT_AFTERNOON = { in_at: `${DEFAULT_DATE}T14:00:00+03:00`, out_at: `${DEFAULT_DATE}T18:00:00+03:00` }

function gridFromSeed(dept: string, year: number, month: number): GridResponse {
  const rows = buildGridRows('JPMC', dept, year, month)
  const dim = daysInMonth(year, month)

  const groups = new Map<string, { jobNo: string; name: string; rows: GridContractRow[] }>()
  const firstRowRef = { done: false }
  for (const row of rows) {
    let splitPlaced = false
    const cells: GridCell[] = row.days.map((d) => {
      // The split lands on the FIRST row's copy of the sheet's own day only, and `splitPlaced`
      // keeps it there: a guard that only fired on one row would pass while another still
      // collapsed.
      // T-2 is a DAILY sheet: it renders `cells[day - 1]`, so the split has to land on the one
      // day on screen. Putting it on "the first unlocked day" would leave it on a column the
      // sheet never shows, and the assertion would pass against nothing.
      const isSplit = splitDayOnFirstRow && firstRowRef.done === false && !splitPlaced && !d.locked && d.date === DEFAULT_DATE
      if (isSplit) splitPlaced = true
      const segments = isSplit
        ? [
            { ...SPLIT_MORNING, pair_id: `PAIR-${row.contractId}-1`, origin: 'supervisor_typed' as const, crosses_midnight: false },
            { ...SPLIT_AFTERNOON, pair_id: `PAIR-${row.contractId}-2`, origin: 'supervisor_typed' as const, crosses_midnight: false },
          ]
        : []
      return {
      segments,
      segment_count: segments.length,
      has_open_evidence: false, contract_exempt: false,
      day: d.day,
      date: d.date,
      hours: d.hours === null ? null : d.hours.toFixed(1),
      kind: d.kind,
      adjusted: d.adjusted,
      corrected: false,
      source: d.hours === null ? null : d.source,
      crosses_midnight: d.crossesMidnight,
      locked: d.locked,
      out_of_roster: d.kind === 'خارج الروستر',
      out_of_roster_accepted_at: null,
      record_id: d.hours === null ? null : `REC-${row.contractId}-${d.day}`,
      version: d.hours === null ? null : 1,
      suggested_hours: null,
      midnight_split: null,
      note: null,
    }})
    if (splitDayOnFirstRow && splitPlaced) firstRowRef.done = true
    const contractRow: GridContractRow = {
      employment_contract_id: row.contractId,
      site_id: row.siteId,
      department_id: DEPARTMENT_ID,
      department_name_ar: dept,
      job_title_ar: row.jobTitle,
      attendance_type: row.attendanceType as GridContractRow['attendance_type'],
      pattern_code: null,
      cells,
      totals: totalsOf(row.actual.toFixed(1)),
    }
    const existing = groups.get(row.jobNo)
    if (existing) existing.rows.push(contractRow)
    else groups.set(row.jobNo, { jobNo: row.jobNo, name: row.name, rows: [contractRow] })
  }

  const personGroups: GridPersonGroup[] = Array.from(groups.values()).map((g) => ({
    person_id: `PERSON-${g.jobNo}`,
    job_no: g.jobNo,
    name_ar: g.name,
    site_id: 'JPMC',
    contract_count: g.rows.length,
    alerts: [],
    totals: totalsOf(g.rows.reduce((sum, r) => sum + Number(r.totals.actual), 0).toFixed(1)),
    rows: g.rows,
  }))

  const columnTotals: GridColumnTotal[] = Array.from({ length: dim }, (_, i) => ({
    day: i + 1,
    date: `${year}-${String(month).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`,
    hours: '0.0',
    headcount: 0,
    locked: false,
  }))

  return {
    department_id: DEPARTMENT_ID,
    department_name_ar: dept,
    period: `${year}-${String(month).padStart(2, '0')}`,
    classification_coverage: {
      status: 'complete', records: 1, classified: 1, missing: 0, stale: 0, halted: 0,
      in_flight: null, in_flight_error: null, last_run_at: null,
    },
    days_in_month: dim,
    locked_days: [],
    groups: personGroups,
    column_totals: columnTotals,
    total_row_count: personGroups.reduce((sum, g) => sum + g.rows.length, 0),
    total_person_count: personGroups.length,
    groups_with_alerts: 0,
    totals: totalsOf(rows.reduce((sum, r) => sum + r.actual, 0).toFixed(1)),
    generated_at: '2026-08-18T06:00:00.000Z',
    trace_id: '01TRACE0000000000000T02GR1',
  }
}

// ── the fetch stub (PD-164 / §A.6 — no msw, built here, matching a09/a12) ───────────────────

type Reply = { status?: number; body: unknown }
type Route = {
  method: string
  path: RegExp
  reply: Reply | ((match: RegExpExecArray, init: RequestInit) => Reply)
}

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []
let contractValidationFailures: Array<{ method: string; url: string }> = []
let fetchMock: ReturnType<typeof vi.fn>
let approvalReply: DailySheetApprovalResponse = DAILY_SHEET_APPROVAL
let readinessReply: DailySheetReadinessResponse = DAILY_SHEET_READINESS
let permissionsReply: string[] = []

/** The A-14 deep link for the fixture's department, which names its client too. */
function deepLinkToDepartment(): string {
  return `/admin/approval-chains?client=${DAILY_SHEET_APPROVAL.client_id}&department=${DEPARTMENT_ID}`
}
let unsignedDaysCount = 1
let dailySheetRowsReply: Array<typeof DAILY_SHEET_ROW> = [DAILY_SHEET_ROW]
let prepareMissingSheetOnT2Read = false

/** Later registrations win, so one test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

beforeEach(() => {
  // G-12: the screen opens on the business clock. Pin it inside the seeded August so the
  // fixtures below keep their opening day/month. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-08-18T09:00:00+03:00'))
  routes = []
  calls = []
  splitDayOnFirstRow = false
  contractValidationFailures = []
  approvalReply = DAILY_SHEET_APPROVAL
  readinessReply = DAILY_SHEET_READINESS
  permissionsReply = []
  unsignedDaysCount = 1
  dailySheetRowsReply = [DAILY_SHEET_ROW]
  prepareMissingSheetOnT2Read = false
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })

    const parsedUrl = new URL(url, 'http://t02.test')
    const query = Object.fromEntries(parsedUrl.searchParams.entries())
    let requestBody: unknown
    if (init.body) {
      try { requestBody = JSON.parse(String(init.body)) } catch { requestBody = init.body }
    }
    const validList = method === 'GET' && parsedUrl.pathname === '/api/daily-sheets'
      ? listDailySheetsQuerySchema.safeParse(query).success
      : method === 'GET' && parsedUrl.pathname === '/api/daily-sheets/unsigned-days'
        ? unsignedSheetDaysQuerySchema.safeParse(query).success
        : true
    const validMutation = method === 'POST' && /^\/api\/daily-sheets\/[^/]+\/sign$/.test(parsedUrl.pathname)
      ? signSheetSchema.safeParse(requestBody).success
      : method === 'POST' && /^\/api\/approvals\/[^/]+\/act$/.test(parsedUrl.pathname)
        ? actSchema.safeParse(requestBody).success
      : true
    if (!validList || !validMutation) {
      contractValidationFailures.push({ method, url })
      return Promise.resolve(new Response(JSON.stringify({ code: 'ContractValidationFailed', message_ar: 'صيغة الطلب غير صالحة', message_en: 'contract validation failed' }), { status: 422, headers: { 'content-type': 'application/json' } }))
    }

    for (const route of routes) {
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A response FACTORY, not a shared Response object — a body stream can be consumed
      // once (`app/test/api-client.spec.ts`), and this file's suggest route is meant to be
      // read on every render, not only the first.
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    // Nothing in this test answers that request — surfaced as an envelope in the failure
    // message rather than thrown, exactly as a09.spec.tsx's fallback does.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `t02.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mount() {
  // PD-286 (see the header note) — the wired toolbar's + T-2's own catalogue, served
  // BEFORE render: the site/department pickers read GET /api/sites and
  // /api/sites/{id}/departments, the sheet reads GET /api/attendance/grid (computed from
  // the request's own `period`, via `gridFromSeed`) and GET /api/daily-sheets, and the cell
  // editor's reason picker reads GET /api/reason-codes. `serve` unshifts, so these land
  // AHEAD of any route a test registered before calling `mount()` — none of them overlaps
  // a POST path.
  serve('GET', /^\/api\/sites(?:\?.*)?$/, { body: { rows: [SITE_ROW], total_row_count: 1, totals: {} } })
  serve('GET', /^\/api\/auth\/me$/, { body: { user: { id: '01USER0000000000000T2TEST', login: 't2-test', display_name: 'مستخدم الاختبار' }, realm: 'staff', roles: [], permissions: permissionsReply, scopes: [], field_visibility: {} } })
  serve('GET', /^\/api\/sites\/[^/]+\/departments(?:\?.*)?$/, {
    body: { rows: DEPARTMENT_ROWS, total_row_count: DEPARTMENT_ROWS.length, totals: {} },
  })
  serve('GET', /^\/api\/attendance\/grid(\?|$)/, (match) => {
    const url = new URL(match.input, 'http://t02.test')
    const period = url.searchParams.get('period') ?? `${YEAR}-${String(MONTH).padStart(2, '0')}`
    const [y, m] = period.split('-').map(Number)
    return { body: gridFromSeed(DEPT, y, m) }
  })
  serve('GET', /^\/api\/daily-sheets(\?|$)/, (match) => {
    const query = new URL(match.input, 'http://t02.test').searchParams
    const isT2DepartmentDay = query.get('department') === DEPARTMENT_ID
      && query.get('date') === DEFAULT_DATE
      && query.get('site') === 'JPMC'
      && query.get('page') === '1'
      && query.get('limit') === '50'
    if (prepareMissingSheetOnT2Read && isT2DepartmentDay) {
      prepareMissingSheetOnT2Read = false
      dailySheetRowsReply = [DAILY_SHEET_ROW]
    }
    const rows = dailySheetRowsReply.map((row) => approvalReply.sheet_status === 'open'
      ? row
      : { ...row, status: approvalReply.sheet_status })
    const statusCounts = { open: 0, supervisor_signed: 0, client_signed: 0, locked: 0 }
    for (const row of rows) {
      switch (row.status) {
        case 'open': statusCounts.open += 1; break
        case 'supervisor_signed': statusCounts.supervisor_signed += 1; break
        case 'client_signed': statusCounts.client_signed += 1; break
        case 'locked': statusCounts.locked += 1; break
      }
    }
    return {
      body: {
        rows,
        total_row_count: rows.length,
        totals: {
          by_status: statusCounts,
          headcount: rows.reduce((total, row) => total + row.headcount, 0),
          actual: { seconds: rows.reduce((total, row) => total + row.actual.seconds, 0) },
          exception_count: rows.reduce((total, row) => total + row.exception_count, 0),
        },
      },
    }
  })
  serve('GET', /^\/api\/daily-sheets\/readiness(?:\?.*)?$/, () => ({ body: readinessReply }))
  serve('GET', /^\/api\/daily-sheets\/[^/]+\/approval$/, { body: approvalReply })
  serve('GET', /^\/api\/daily-sheets\/unsigned-days(?:\?.*)?$/, {
    body: { department_id: DEPARTMENT_ID, date_from: '2026-08-12', date_to: DEFAULT_DATE, count: unsignedDaysCount },
  })
  serve('POST', /^\/api\/approvals\/[^/]+\/act$/, {
    body: { subject: { kind: 'daily_sheet', ref: DAILY_SHEET_ROW.id, status: 'in_chain', current_station_id: NEXT_STATION_ID }, moved_to_station: null, dual_progress: null },
  })
  serve('GET', /^\/api\/reason-codes/, { body: { rows: [REASON_CODE_ROW], total_row_count: 1, totals: {} } })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[T2.path]}>
        <T02DailySheet screen={T2} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** The one row that mentions a job number — `Code` (`ui/Num.tsx:52-54`) renders it verbatim. */
function rowFor(jobNo: string): HTMLElement {
  const matches = Array.from(document.querySelectorAll('tbody tr')).filter((tr) =>
    (tr.textContent ?? '').includes(jobNo),
  )
  if (matches.length !== 1) {
    throw new Error(`expected exactly one sheet row for job #${jobNo}, found ${matches.length}`)
  }
  return matches[0] as HTMLElement
}

// ── 1. suggested fill (spec.md §2.10 line 355, §5 line 464) ─────────────────────────────────

describe('T-2 pre-loads the suggested fill from the server, not from a manual click', () => {
  it('prepares a missing attendance day through T-2’s ordinary list request and enables sign/send for its preparer', async () => {
    permissionsReply = ['attendance.attendance_record.manage', 'workflow.approval.act']
    dailySheetRowsReply = []
    prepareMissingSheetOnT2Read = true
    mount()

    const [listCall] = await waitFor(() => {
      const found = callsTo('GET', /^\/api\/daily-sheets\?/) 
      if (found.length === 0) throw new Error('T-2 did not request its daily-sheet list on screen open')
      return found
    })
    const query = new URL(listCall!.url, 'http://t02.test').searchParams
    expect([...query.keys()].sort()).toEqual(['date', 'department', 'limit', 'page', 'site'])
    expect(query.get('department')).toBe(DEPARTMENT_ID)
    expect(query.get('date')).toBe(DEFAULT_DATE)
    expect(query.get('site')).toBe('JPMC')
    expect(query.get('page')).toBe('1')
    expect(query.get('limit')).toBe('50')

    await waitFor(() => expect(dailySheetRowsReply).toHaveLength(1))
    const status = await screen.findByTestId(TESTIDS.t2.status)
    expect(status.textContent).toContain('مفتوح')
    const sendButton = screen.getByTestId(TESTIDS.t2.signOff) as HTMLButtonElement
    await waitFor(() => expect(sendButton.disabled).toBe(false))
  })

  it('asks POST /api/attendance/suggest for the sheet\'s own date on open, and renders its answer without anyone touching «تحميل المقترح التلقائي»', async () => {
    const SUGGESTED_HOURS = '10.75'
    // PD-673 R1: the proposal is a PAIR OF CLOCKS, not a number of hours. 06:15 → 17:00 is
    // 10.75 h, so the same day that used to arrive as «10.75» now arrives as two times the
    // supervisor can read, accept with one Enter, and correct without re-typing a decimal.
    const SUGGESTED_IN = '06:15'
    const SUGGESTED_OUT = '17:00'
    // Computed, not hand-picked — see "Golden numbers" and `pickSuggestFillContract()`
    // above. `department_id` is `DEPT`, the same real Arabic department name this file
    // already binds itself at its own top (delta brief blocker #1).
    const { contractId, jobNo, name } = pickSuggestFillContract()
    const body: SuggestResponse = {
      department_id: DEPT,
      date: DEFAULT_DATE,
      rows: [
        {
          segments: [
            {
              in_at: `${DEFAULT_DATE}T${SUGGESTED_IN}:00+03:00`,
              out_at: `${DEFAULT_DATE}T${SUGGESTED_OUT}:00+03:00`,
              crosses_midnight: false,
            },
          ],
          reason: null,
          employment_contract_id: contractId,
          person_id: `PERSON-${jobNo}`,
          name_ar: name,
          suggested_seconds: { seconds: 38_700 },
          suggested_hours: SUGGESTED_HOURS,
          kind: 'عمل',
          pattern_code: 'شفت-أ',
          source: 'segment',
          record_id: null,
        },
      ],
      total_row_count: 1,
      totals: { suggested_seconds: { seconds: 38_700 }, with_suggestion: 1, without_suggestion: 0 },
    }
    serve('POST', /^\/api\/attendance\/suggest(\?|$)/, { body })

    mount()

    // The request itself must fire unprompted — nobody has clicked anything yet. Waiting
    // rather than asserting synchronously because the real hook will resolve asynchronously;
    // today it never resolves at all, and this throw is what the timeout reports instead of
    // a bare "expected length > 0".
    const [suggestCall] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/attendance\/suggest/)
      if (posts.length === 0) {
        throw new Error(
          'T-2 never asked for the suggested fill on open (POST /api/attendance/suggest, ' +
            'spec.md §4 / grid.ts:602-608) — the only thing that fills a blank cell today is ' +
            'a manual click on «تحميل المقترح التلقائي» (T02DailySheet.tsx:233-236,440-442)',
        )
      }
      return posts
    })
    expect(
      suggestCall?.url,
      `the suggest request did not carry the sheet's own date (2026-08-18): ${suggestCall?.url}`,
    ).toContain(`date=${DEFAULT_DATE}`)

    // Available on request is not pre-loaded: the clocks have to already be ON SCREEN. Since
    // PD-673 the proposal arrives as SEGMENTS, so the proof is the two `type="time"` clocks
    // carrying the roster's own pair — not a decimal in a number box.
    const clocks = await waitFor(() => {
      const rows = screen.queryAllByTestId(TESTIDS.t2.segmentIn)
      if (rows.length === 0) {
        throw new Error(
          `the server's suggested ${SUGGESTED_IN}–${SUGGESTED_OUT} never reached a clock — ` +
            'spec.md:355 says T-2 pre-loads it "from the payload", not merely offers it behind a button',
        )
      }
      return rows
    })
    const inClock = clocks.find((el) => (el as HTMLInputElement).value === SUGGESTED_IN)
    expect(inClock, 'the prefilled IN clock is not the roster proposal own time').toBeTruthy()
    const outs = screen.queryAllByTestId(TESTIDS.t2.segmentOut)
    expect(
      outs.some((el) => (el as HTMLInputElement).value === SUGGESTED_OUT),
      'the prefilled OUT clock is not the roster proposal own time',
    ).toBe(true)
  })
})

// ── 2. out-of-roster: distinct, and not accepted by being left alone (spec.md §2.10 line 355, §2.12 line 364) ──

describe('T-2 marks an out-of-roster day distinctly and does not accept it by default', () => {
  it('tints the row violet-50 — the vocabulary DataTable\'s own tone map does not have yet', async () => {
    const { date, jobNo } = findOutOfRosterDay()
    mount()
    fireEvent.change(screen.getByDisplayValue(DEFAULT_DATE), { target: { value: date } })

    // The row now comes from the wired grid (P3-T15) — GET /api/attendance/grid resolves
    // asynchronously, so the row for this date is not necessarily on screen the instant
    // the date input's onChange fires.
    const row = await waitFor(() => rowFor(jobNo))
    // `DataTable.tsx:38`'s `rowTone` type and `:54-60`'s `TONE` map are closed over five
    // members (`ok · warn · danger · muted · info`) applied at `:111` — none of them is
    // violet. `T02DailySheet.tsx:135-136` puts an out-of-roster day in `'warn'`, the SAME
    // amber an orphan check-in punch gets (`:139-140`), which is exactly the "not visually
    // distinct" spec.md:364 forbids.
    expect(
      row.className,
      `the out-of-roster row for #${jobNo} on ${date} is not violet-50 — it is rendered with ` +
        'the same tone as any other exception (DataTable.tsx:54-60 has no violet member)',
    ).toMatch(/violet/)
    // Negative control (orchestrator, P3-T15 kill pass): a component that tints EVERY row
    // violet passed the assertion above. Some other row of the same sheet — one whose day
    // is not out-of-roster — must not carry the tint.
    const others = Array.from(document.querySelectorAll('tbody tr')).filter((tr) => tr !== row)
    expect(others.length, 'the sheet has only the out-of-roster row — no negative control possible').toBeGreaterThan(0)
    expect(
      others.some((tr) => !/violet/.test(tr.className)),
      'every row is violet — the tint is not tied to the out-of-roster day',
    ).toBe(true)
  })

  it('offers a positive acceptance control on the row — it is not accepted by being left alone', async () => {
    const { date, jobNo } = findOutOfRosterDay()
    mount()
    fireEvent.change(screen.getByDisplayValue(DEFAULT_DATE), { target: { value: date } })

    // See the previous test — the row is a network round trip away, not synchronous.
    const row = await waitFor(() => rowFor(jobNo))
    // Read but not (yet) asserted on: gate.md §3 item 6 also asks that the day's hours be
    // WITHHELD until accepted, not merely flagged. This file stops at "a control exists"
    // rather than asserting a specific withheld representation (0? disabled? a separate
    // pending total?) — none of gate.md, spec.md:355 or `record.ts:533-548` names the shape,
    // and inventing one here risks the same un-greenable-assertion trap blocker #1 of the
    // delta rework was caught on. `out-of-roster.spec.ts` (landed) is where the withholding
    // itself — the flag and the payable-seconds gate — is actually proven; see the boundary
    // note in this file's header.
    const hoursShown = row.querySelector('input[type="number"]')?.getAttribute('value') ?? '?'
    // Narrowed to a NAMED control (delta brief non-blocking note #1): an unlabelled
    // `queryByRole('checkbox')` would match ANY checkbox T-15 puts on the row — a bulk-select
    // or an unrelated exceptions checkbox — and turn this green with no acceptance affordance
    // actually wired. `a12.spec.tsx:358-363`'s `ackControl` accepts the same bare checkbox
    // for ITS screen (with its own doc comment saying why one control is enough there); T-2's
    // row already carries an unrelated edit button and may gain more, so this file does not
    // borrow that precedent and names the checkbox instead.
    const acceptControl =
      within(row).queryByRole('button', { name: /قبول|اعتماد الاستثناء/ }) ??
      within(row).queryByRole('checkbox', { name: /قبول|اعتماد/ })
    if (!acceptControl) {
      throw new Error(
        `T-2 offers no NAMED positive-acceptance control on the out-of-roster row for #${jobNo} — ` +
          `its hours already read "${hoursShown}" and its only action is the generic ` +
          '«تعديل / إضافة ملاحظة» edit button (T02DailySheet.tsx:379-391). spec.md:355 and ' +
          "record.ts:533-548's own words — \"it is a POSITIVE decision, not a default\" — " +
          'both forbid a day that becomes payable by being left alone',
      )
    }
  })
})

// ── 3. signing is a server act (spec.md §4 line 453; sync.ts:409-417; DS-59; PD-143) ────────

describe('T-2 signs through the server, not a local flag', () => {
  /**
   * PD-291 (owner's ruling, P3-T15): the sign button is DISABLED until the day's sheet row
   * has arrived from `GET /api/daily-sheets` — so the helper waits for it to become enabled
   * (the file's own 500 ms style) before tapping. A tap on a disabled button is not a sign.
   */
  async function openSignOffAndConfirm() {
    const signButton = await waitFor(
      () => {
        const button = screen.getByTestId(TESTIDS.t2.signOff) as HTMLButtonElement
        if (button.disabled) throw new Error("the sign button is still disabled — the day's sheet row has not arrived (PD-291)")
        return button
      },
      { timeout: 500 },
    )
    fireEvent.click(signButton)
    const confirm = await screen.findByTestId(TESTIDS.t2.confirmSignOff)
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(confirm)
  }

  it('shows readiness blockers with direct links and disables sign with the blocker reason', async () => {
    readinessReply = {
      ...DAILY_SHEET_READINESS,
      ready: false,
      blockers: [{
        kind: 'unpaired_punch',
        employee: {
          id: '01PERSON000000000000T2BLOCK',
          employment_contract_id: '01CONTRACT00000000000T2BLOCK',
          display_name: 'عامل يحتاج مراجعة',
          employee_number: '90077',
        },
        day: DEFAULT_DATE,
        description: 'تنتظر بصمة العامل العثور على الزوج.',
        resolution: { label: 'فتح بند المراجعة', href: '/attendance/queues?item=01QUEUE000000000000T2BLOCK' },
        review_queue_item_id: '01QUEUE000000000000T2BLOCK',
      }],
    }
    mount()

    const panel = await screen.findByTestId(TESTIDS.t2.readinessPanel)
    const blocker = await within(panel).findByTestId(TESTIDS.t2.readinessBlocker)
    expect(blocker.textContent).toContain('عامل يحتاج مراجعة')
    expect(blocker.textContent).toContain('تنتظر بصمة العامل العثور على الزوج.')
    const link = within(panel).getByTestId(TESTIDS.t2.readinessLink)
    expect(link.getAttribute('href')).toBe('/attendance/queues?item=01QUEUE000000000000T2BLOCK')
    expect(panel.textContent).not.toContain('01PERSON000000000000T2BLOCK')
    expect(panel.textContent).not.toContain('01CONTRACT00000000000T2BLOCK')

    const sign = screen.getByTestId(TESTIDS.t2.signOff) as HTMLButtonElement
    await waitFor(() => expect(sign.disabled).toBe(true))
    expect(sign.getAttribute('title')).toContain('التوقيع متوقف')
    expect(callsTo('GET', /^\/api\/daily-sheets\/readiness(?:\?|$)/).length).toBeGreaterThan(0)
    expect(callsTo('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/)).toHaveLength(0)
  })

  it('posts to POST /api/daily-sheets/{id}/sign with an Idempotency-Key', async () => {
    mount()
    await openSignOffAndConfirm()

    const [signCall] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/)
      if (posts.length === 0) {
        throw new Error(
          'T-2 signs by flipping local state — no POST /api/daily-sheets/{id}/sign was sent ' +
            '(spec.md §4; sync.ts:409-417\'s signSheetSchema). confirmSignOff() ' +
            '(T02DailySheet.tsx:278-283) only calls setSigned(true) locally',
        )
      }
      return posts
    })
    // CONVENTIONS §4 — every mutating endpoint carries one; a double-tap on a flaky tablet
    // connection in a plant must not sign the sheet twice.
    expect(
      headerOf(signCall?.init ?? {}, 'Idempotency-Key'),
      'the sign request carries no Idempotency-Key',
    ).toBeTruthy()
    const body = signSheetSchema.parse(JSON.parse(String(signCall?.init.body)))
    expect(body.route, 'T-2 did not send the destination route selected from the served approval chain').toEqual([NEXT_STATION_ID])
    expect(contractValidationFailures, 'a T-2 list query or sign body failed its contract schema in the API stub').toEqual([])
  })

  it('shows the DS-59 lock only once the server confirms the signature — never before, and never merely on the click', async () => {
    // The sign endpoint returns the strict DailySheetRow contract. List-only projection
    // fields on DAILY_SHEET_ROW would make the client reject the 200 before onSuccess.
    serve('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/, {
      status: 200,
      body: {
        id: DAILY_SHEET_ROW.id,
        legal_entity_id: DAILY_SHEET_ROW.legal_entity_id,
        site_id: DAILY_SHEET_ROW.site_id,
        department_id: DAILY_SHEET_ROW.department_id,
        sheet_date: DAILY_SHEET_ROW.sheet_date,
        template_id: DAILY_SHEET_ROW.template_id,
        status: DAILY_SHEET_ROW.status,
        supervisor_signed_by: DAILY_SHEET_ROW.supervisor_signed_by,
        supervisor_signed_at: DAILY_SHEET_ROW.supervisor_signed_at,
        client_signed_by: DAILY_SHEET_ROW.client_signed_by,
        client_signed_at: DAILY_SHEET_ROW.client_signed_at,
        document_key: DAILY_SHEET_ROW.document_key,
        note: DAILY_SHEET_ROW.note,
        created_at: DAILY_SHEET_ROW.created_at,
        updated_at: DAILY_SHEET_ROW.updated_at,
      },
    })
    mount()

    // The POSITIVE control gate.md §3 item 6 asks for and the delta rework's blocker #2
    // found missing: before anyone has signed anything, the sheet must not already read as
    // locked. Already true of the prototype today (`signed` defaults to `false`) and
    // asserted here as the regression guard it is, not invented as a gap.
    expect(
      screen.queryAllByText('مقفل'),
      'the sheet reads as locked before anyone has signed it',
    ).toHaveLength(0)

    await openSignOffAndConfirm()

    // The badge must be provably tied to a REQUEST landing, not to the click alone — the
    // prototype's `confirmSignOff()` (T02DailySheet.tsx:278-283) already flips `signed` to
    // `true` synchronously on click, with NO fetch at all, so a bare "does the badge
    // eventually appear" check would pass TODAY for exactly the wrong reason (the local
    // flip, not the mocked 200 below). Requiring the POST first is what makes this test's
    // own red the missing-fetch one — the same call `posts to POST ... Idempotency-Key`
    // above already proves is missing — rather than a false green on the current prototype.
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/).length === 0) {
        throw new Error(
          'T-2 never sent the sign request at all — confirmSignOff() ' +
            '(T02DailySheet.tsx:278-283) flips `signed` locally with no fetch, so the badge ' +
            'below cannot yet be attributed to the (mocked) 200 this test configured',
        )
      }
    })

    // DS-59 / PD-143 (DECISIONS.md:336) — only now, with the request proven sent, does the
    // badge appearing mean the mocked 200 above was actually read.
    await waitFor(() => {
      if (screen.queryAllByText('مقفل').length === 0) {
        throw new Error(
          'no مقفل badge appeared after the (mocked) 200 the server sent back for the ' +
            'signature — T-2 signs by flipping local state, never by reading a server ' +
            'response (T02DailySheet.tsx:278-283)',
        )
      }
    })
  })

  it('does not show the DS-59 lock when the server refuses the signature', async () => {
    // The server's refusal — a second station already signed the same sheet. The stub is
    // configured for completeness (once wired, this is the shape it must read); the
    // assertion below fails today regardless of what it answers, because nothing reads it.
    serve('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/, {
      status: 409,
      body: {
        code: 'DailySheetAlreadySigned',
        message_ar: 'هذا الكشف موقَّع مسبقاً من محطة أخرى',
        message_en: 'this daily sheet was already signed from another station',
        details: {},
        trace_id: '01TRACE0000000000000000099',
      },
    })
    mount()
    await openSignOffAndConfirm()

    // Wait for the (mocked) refusal to actually have been SENT before checking the badge
    // is absent — a synchronous check right after the click (the shape this test had
    // before the delta rework) passes just as well on a request that simply has not
    // resolved yet as it does on a 409 correctly read, which is blocker #2's "passes for
    // the wrong reason" failure mode. Today this throws — no request is ever sent at all.
    await waitFor(() => {
      if (callsTo('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/).length === 0) {
        throw new Error(
          'T-2 never sent the sign request at all, so the mocked 409 above was never even ' +
            'reachable (confirmSignOff(), T02DailySheet.tsx:278-283, calls no fetch)',
        )
      }
    })

    // DS-59 / PD-143 (DECISIONS.md:336) — the cell lock IS a signed daily_sheet, so a sheet
    // the server refused to sign must not read as locked.
    expect(
      screen.queryAllByText('مقفل'),
      'the sheet reads as locked even though the (mocked) sign request was refused with 409',
    ).toHaveLength(0)
  })

  it('shows the missing-chain pointer before signing, then the served Arabic refusal and permitted A-14 link', async () => {
    approvalReply = { ...DAILY_SHEET_APPROVAL, chain_status: 'missing', chain_id: null, chain_stations: [], allowed_next: [], route_options: [] }
    permissionsReply = ['workflow.approval_chain.read']
    serve('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/, {
      status: 409,
      body: { code: 'ApprovalChainMissing', message_ar: 'لا توجد سلسلة اعتماد سارية لهذا العميل', message_en: 'approval chain missing', details: {}, trace_id: '01TRACE0000000000000T2ERR' },
    })
    mount()

    await screen.findByTestId(TESTIDS.t2.chainMissing)
    const pointer = screen.getByRole('link', { name: 'إعداد سلسلة الاعتماد' })
    expect(pointer.getAttribute('href')).toBe(deepLinkToDepartment())
    expect(pointer.className).toContain('min-h-[44px]')
    expect(callsTo('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/)).toHaveLength(0)

    fireEvent.click(screen.getByTestId(TESTIDS.t2.signOff))
    const confirm = await screen.findByTestId(TESTIDS.t2.confirmSignOff)
    expect((confirm as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(confirm)
    await screen.findByText('لا توجد سلسلة اعتماد سارية لهذا العميل', {}, { timeout: 500 })
    await waitFor(() => expect(callsTo('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/)).toHaveLength(1))
    expect(screen.getAllByRole('link', { name: 'إعداد سلسلة الاعتماد' })).toHaveLength(2)
  })

  it('warns about an unstaffed client station on the page and send dialog without disabling send', async () => {
    approvalReply = {
      ...DAILY_SHEET_APPROVAL,
      chain_stations: [
        ...DAILY_SHEET_APPROVAL.chain_stations,
        {
          station_id: UNSTAFFED_CLIENT_STATION_ID,
          role_id: '01ROLE0000000000000T2CLIENT',
          role_name_ar: 'ممثل العميل',
          station_kind: 'client_rep',
          required: true,
          allows_dual: false,
          sequence: 3,
          turnaround_sla_hours: 24,
        },
      ],
      unstaffed_client_station_ids: [UNSTAFFED_CLIENT_STATION_ID],
    }
    mount()

    const pageWarning = await screen.findByTestId(TESTIDS.t2.unstaffedClientStationWarning)
    expect(pageWarning.textContent).toContain('ممثل العميل')
    const send = await waitFor(() => {
      const button = screen.getByTestId(TESTIDS.t2.signOff) as HTMLButtonElement
      if (button.disabled) throw new Error('the warning disabled sending')
      return button
    })
    fireEvent.click(send)

    const dialogWarning = await screen.findByTestId(TESTIDS.t2.signUnstaffedClientStationWarning)
    expect(dialogWarning.textContent).toContain('ممثل العميل')
    expect((screen.getByTestId(TESTIDS.t2.confirmSignOff) as HTMLButtonElement).disabled).toBe(false)
  })

  it('shows the unstaffed-station warning inside the send dialog without disabling its confirmation', async () => {
    approvalReply = {
      ...DAILY_SHEET_APPROVAL,
      chain_stations: [
        ...DAILY_SHEET_APPROVAL.chain_stations,
        {
          station_id: UNSTAFFED_CLIENT_STATION_ID,
          role_id: '01ROLE0000000000000T2CLIENT',
          role_name_ar: 'ممثل العميل',
          station_kind: 'client_rep',
          required: true,
          allows_dual: false,
          sequence: 3,
          turnaround_sla_hours: 24,
        },
      ],
      unstaffed_client_station_ids: [UNSTAFFED_CLIENT_STATION_ID],
    }
    mount()

    await screen.findByTestId(TESTIDS.t2.approvalPath)
    fireEvent.click(await screen.findByTestId(TESTIDS.t2.signOff))
    const warning = await screen.findByTestId(TESTIDS.t2.signUnstaffedClientStationWarning)
    expect(warning.textContent).toContain('ممثل العميل')
    expect((screen.getByTestId(TESTIDS.t2.confirmSignOff) as HTMLButtonElement).disabled).toBe(false)
  })

  it('hides the chain setup link when the caller lacks chain-read permission', async () => {
    approvalReply = { ...DAILY_SHEET_APPROVAL, chain_status: 'missing', chain_id: null, chain_stations: [], allowed_next: [], route_options: [] }
    mount()
    await screen.findByTestId(TESTIDS.t2.chainMissing)
    expect(screen.queryByRole('link', { name: 'إعداد سلسلة الاعتماد' })).toBeNull()
  })

  it('shows the in-path callout while an approval waits at a station', async () => {
    approvalReply = inPathApprovalFixture
    mount()

    expect(await screen.findByText('الكشف في مسار الاعتماد')).toBeTruthy()
    expect(screen.getByText('أُرسل الكشف إلى محطة الاعتماد؛ يمكن متابعة حالته من مساره أدناه.')).toBeTruthy()
    expect(screen.queryByTestId(TESTIDS.t2.completedApproval)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t2.unstaffedClientStationWarning)).toBeNull()
  })

  it('identifies a returned sheet at an earlier approval station', async () => {
    approvalReply = returnedToStationApprovalFixture
    mount()

    expect(await screen.findByText('أُعيد الكشف إلى محطة سابقة')).toBeTruthy()
    expect(screen.getByText('أعادته محطة اعتماد إلى محطة سابقة لاستكمال المراجعة. يمكن متابعة موقعه الحالي من المسار أدناه.')).toBeTruthy()
    expect(screen.queryByText('الكشف في مسار الاعتماد')).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t2.completedApproval)).toBeNull()
  })

  it('shows a completed approval as completed and keeps the sheet locked', async () => {
    approvalReply = completedApprovalFixture
    mount()

    const completedCallout = await screen.findByTestId(TESTIDS.t2.completedApproval)
    expect(completedCallout.textContent).toContain('اكتمل اعتماد الكشف')
    expect(completedCallout.textContent).toContain('اعتمد العميل كشف الدوام نهائياً. بيانات الحضور نهائية وغير قابلة للتعديل.')
    expect(completedCallout.className).toContain('bg-emerald-50')
    expect(screen.queryByText('الكشف في مسار الاعتماد')).toBeNull()
    expect(screen.getByTestId(TESTIDS.t2.status).textContent).toBe('مقفل')
    const row = screen.getAllByTestId(TESTIDS.t2.row)[0]!
    expect((within(row).getByTestId(TESTIDS.t2.edit) as HTMLButtonElement).disabled).toBe(true)
  })

  it('does not describe a locked sheet without an active approval instance as in path', async () => {
    approvalReply = { ...completedApprovalFixture, state: 'no_chain', chain_status: 'available' }
    mount()

    expect(await screen.findByText('لا يوجد مسار اعتماد نشط لهذا الكشف')).toBeTruthy()
    expect(screen.queryByText('الكشف في مسار الاعتماد')).toBeNull()
  })

  it('unlocks an editable returned preparer group by action_station_id, pins its reason, and resubmits through that station', async () => {
    approvalReply = returnedApprovalFixture
    mount()

    const signOff = await waitFor(() => {
      const button = screen.getByTestId(TESTIDS.t2.signOff) as HTMLButtonElement
      if (button.disabled) throw new Error('the returned sheet is not yet available for resubmission')
      return button
    })
    expect(signOff.textContent).toContain('إعادة الإرسال')
    expect(screen.getByTestId(TESTIDS.t2.approvalPath)).toBeTruthy()
    expect(screen.getByText('استكمال ساعات العامل')).toBeTruthy()
    expect(screen.getByText('يرجى مراجعة ساعات يوم العمل')).toBeTruthy()
    expect(screen.queryByText(/طلب استرجاع رسمي/)).toBeNull()
    const correctionPathCopy = 'يمكن للمُعِدّ إجراء التصحيح المسموح به ما دام الكشف مُعاداً داخلياً. بعد اعتماد العميل النهائي يصبح الحضور نهائياً ولا يمكن تعديله.'
    expect(screen.getByText(correctionPathCopy)).toBeTruthy()
    const row = screen.getAllByTestId(TESTIDS.t2.row)[0]!
    expect((within(row).getByTestId(TESTIDS.t2.edit) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(signOff)
    expect(screen.getAllByText(correctionPathCopy)).toHaveLength(1)
    const route = screen.getByTestId(TESTIDS.t2.route)
    const destination = within(route).getByRole('combobox', { name: 'الوجهة التالية' })
    expect(destination.className).toContain('min-h-[44px]')
    expect((screen.getByTestId(TESTIDS.t2.confirmSignOff) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByTestId(TESTIDS.t2.confirmSignOff))

    await waitFor(() => expect(callsTo('POST', /^\/api\/approvals\/[^/]+\/act$/)).toHaveLength(1))
    const call = callsTo('POST', /^\/api\/approvals\/[^/]+\/act$/)[0]!
    expect(new URL(call.url, 'http://t02.test').pathname).toBe(`/api/approvals/${PREPARER_STATION_ID}/act`)
    expect(actSchema.parse(JSON.parse(String(call.init.body)))).toEqual({
      subject_kind: 'daily_sheet', subject_ref: DAILY_SHEET_ROW.id, decision: 'approve', route: [NEXT_STATION_ID], note: null,
    })
  })

  it('keeps cells locked at a non-returned station even before final completion', async () => {
    approvalReply = inPathApprovalFixture
    mount()

    expect(await screen.findByText('الكشف في مسار الاعتماد')).toBeTruthy()
    const row = screen.getAllByTestId(TESTIDS.t2.row)[0]!
    expect((within(row).getByTestId(TESTIDS.t2.edit) as HTMLButtonElement).disabled).toBe(true)
  })

  it('unlocks a permitted returned HR cell and resubmits from HR through the existing approval act', async () => {
    approvalReply = {
      ...returnedApprovalFixture,
      current_station_id: NEXT_STATION_ID,
      action_station_id: NEXT_STATION_ID,
      chain_stations: [
        ...DAILY_SHEET_APPROVAL.chain_stations.slice(0, 1),
        { ...DAILY_SHEET_APPROVAL.chain_stations[1]!, station_kind: 'hr', role_name_ar: 'الموارد البشرية' },
        { ...DAILY_SHEET_APPROVAL.chain_stations[1]!, station_id: UNSTAFFED_CLIENT_STATION_ID, station_kind: 'client_rep', sequence: 3, role_name_ar: 'ممثل العميل' },
      ],
      route_options: [{ from_station_id: NEXT_STATION_ID, destinations: [{ station_id: UNSTAFFED_CLIENT_STATION_ID, eligible_for_carry_through: false }] }],
    }
    splitDayOnFirstRow = true
    mount()

    await screen.findByTestId(TESTIDS.t2.approvalPath)
    expect(screen.getByTestId(TESTIDS.t2.status).textContent).not.toBe('مقفل')
    const row = screen.getAllByTestId(TESTIDS.t2.row)[0]!
    expect((within(row).getByTestId(TESTIDS.t2.edit) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(within(row).getByTestId(TESTIDS.t2.segmentEdit))
    expect(await screen.findByTestId(TESTIDS.t2.segmentSheet)).toBeTruthy()
    fireEvent.click(within(screen.getByTestId(TESTIDS.t2.segmentSheet)).getAllByTestId(TESTIDS.dialog.cancel)[0]!)
    fireEvent.click(screen.getByTestId(TESTIDS.t2.signOff))
    expect(screen.getByTestId(TESTIDS.t2.confirmSignOff).textContent).toBe('إعادة الإرسال')
    fireEvent.click(screen.getByTestId(TESTIDS.t2.confirmSignOff))

    await waitFor(() => expect(callsTo('POST', /^\/api\/approvals\/[^/]+\/act$/)).toHaveLength(1))
    const call = callsTo('POST', /^\/api\/approvals\/[^/]+\/act$/)[0]!
    expect(new URL(call.url, 'http://t02.test').pathname).toBe(`/api/approvals/${NEXT_STATION_ID}/act`)
    expect(actSchema.parse(JSON.parse(String(call.init.body)))).toEqual({
      subject_kind: 'daily_sheet', subject_ref: DAILY_SHEET_ROW.id, decision: 'approve', route: [UNSTAFFED_CLIENT_STATION_ID], note: null,
    })
    expect(callsTo('POST', /^\/api\/daily-sheets\/[^/]+\/sign$/)).toHaveLength(0)
  })

  it('keeps an external returned station locked when the server denies returned editing', async () => {
    approvalReply = {
      ...returnedToStationApprovalFixture,
      chain_stations: DAILY_SHEET_APPROVAL.chain_stations.map((station) => station.station_id === NEXT_STATION_ID
        ? { ...station, station_kind: 'client_rep' } : station),
    }
    mount()

    await screen.findByTestId(TESTIDS.t2.approvalPath)
    expect(screen.getByTestId(TESTIDS.t2.status).textContent).toBe('مقفل')
    expect(screen.queryByTestId(TESTIDS.t2.signOff)).toBeNull()
    expect((within(screen.getAllByTestId(TESTIDS.t2.row)[0]!).getByTestId(TESTIDS.t2.edit) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByTestId(TESTIDS.t2.segmentEdit)).toBeNull()
  })

  it('labels the server unsigned-days count with the seven-day window and Arabic agreement', async () => {
    unsignedDaysCount = 3
    const { container } = mount()
    const indicator = await within(container).findByTestId(TESTIDS.t2.unsignedDays)
    expect(indicator.textContent).toContain('آخر ٧ أيام: ٣ أيام بلا كشف موقَّع.')
    const request = calls.find((call) => call.method === 'GET' && call.url.includes('/daily-sheets/unsigned-days'))
    expect(new URL(request!.url, 'http://t02.test').searchParams.get('days')).toBe('7')
  })
})

// ── 4. touch targets — regression guard, not a gap (tasks.md:95; DS-54) ─────────────────────

/**
 * The declared height, read from the class list rather than computed layout — jsdom has no
 * layout engine. `Button touch` renders `min-h-[44px]` (`ui/Button.tsx:29`); the approved-
 * hours input carries the same class directly (`T02DailySheet.tsx:341`). Same helper shape as
 * `r06.spec.tsx`'s and `e07.spec.tsx`'s `declaredTargetHeight`.
 */
function declaredTargetHeight(element: Element): number | null {
  const classes = element.getAttribute('class') ?? ''
  const arbitrary = /(?:^|\s)(?:min-)?h-\[(\d+)px\]/.exec(classes)
  if (arbitrary?.[1]) return Number(arbitrary[1])
  const scale = /(?:^|\s)(?:min-)?h-(\d+)(?:\s|$)/.exec(classes)
  if (scale?.[1]) return Number(scale[1]) * 4 // tailwind's 4px scale: h-11 is 44px
  return null
}
const TOUCH_MIN_PX = 44

describe('touch targets survive the wiring (gate.md §3 item 6; tasks.md:95; DS-54)', () => {
  it('keeps the sign-off action and every editable clock pair at ≥44px', async () => {
    const { container } = mount()

    const signOff = screen.getByTestId(TESTIDS.t2.signOff)
    expect(
      declaredTargetHeight(signOff),
      'the primary sign-off action declares no ≥44px target',
    ).toBeGreaterThanOrEqual(TOUCH_MIN_PX)

    // The wired grid (P3-T15) resolves asynchronously — the cells are not on screen the
    // instant `mount()` returns.
    // Since PD-673 the primary touch target is the IN/OUT CLOCK PAIR, not a decimal box, so
    // the DS-54 gate follows the clocks. `type="time"` and not `type="number"`: the assertion
    // is that the control the supervisor actually taps is the one that got the 44 px.
    const clocks = await waitFor(() => {
      const found = Array.from(container.querySelectorAll('input[type="time"]'))
      if (found.length === 0) throw new Error('the sheet rendered no editable clock pairs to check')
      return found
    })
    for (const input of clocks) {
      expect(
        declaredTargetHeight(input),
        'an editable clock declares no ≥44px target — a supervisor is tapping this, not clicking it',
      ).toBeGreaterThanOrEqual(TOUCH_MIN_PX)
    }
  })
})

function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed))
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
    data,
  }
}

describe('G-12: the sheet opens on today or on the last day chosen — never a fixed seed day', () => {
  const dateField = () => {
    const el = document.querySelector<HTMLInputElement>('input[type="date"]')
    if (!el) throw new Error('no date input on the page')
    return el
  }

  it('opens on the business today (Asia/Amman), not on the browser host\'s UTC day', () => {
    vi.setSystemTime(new Date('2026-09-17T23:30:00Z')) // already 18 Sep in Amman
    vi.stubGlobal('localStorage', memoryStorage())
    mount()
    expect(dateField().value).toBe('2026-09-18')
  })

  it('reopens on the last day chosen, and remembers a new choice', () => {
    const storage = memoryStorage({ 'tajwal.t2.date': '2026-08-05' })
    vi.stubGlobal('localStorage', storage)
    mount()
    expect(dateField().value).toBe('2026-08-05')
    fireEvent.change(dateField(), { target: { value: '2026-08-06' } })
    expect(storage.data.get('tajwal.t2.date')).toBe('2026-08-06')
  })
})

describe('T-2 displays the completed-approval reconciliation diff on the restarted cycle', () => {
  it('shows the cycle, system actor, and before/after worker hours', async () => {
    approvalReply = { ...returnedApprovalFixture, cycle: 2, change_events: [completedChangeEvent()] }
    permissionsReply = ['workflow.approval.read']
    mount()

    const changes = await screen.findByTestId(TESTIDS.t2.changes)
    expect(changes.textContent).toContain('تغيّر بعد اكتمال الاعتماد')
    expect(changes.textContent).toContain('الدورة ٢')
    expect(changes.textContent).toContain('النظام')
    expect(changes.textContent).toContain('السبب: تعديل ساعات العامل بعد الاعتماد')
    expect(changes.textContent).toContain('العامل سامر: ٨٫٠ ← ٧٫٠ ساعة')
    expect(screen.getByTestId(TESTIDS.t2.approvalPath)).toBeTruthy()
  })

  it('shows an invalidated approval marker and the permitted A-14 pointer', async () => {
    approvalReply = {
      ...DAILY_SHEET_APPROVAL,
      state: 'no_chain',
      chain_status: 'missing',
      chain_id: null,
      chain_stations: [],
      change_events: [invalidatedChangeEvent()],
    }
    permissionsReply = ['workflow.approval.read', 'workflow.approval_chain.read']
    mount()

    const changes = await screen.findByTestId(TESTIDS.t2.changes)
    expect(changes.textContent).toContain('بلا سلسلة اعتماد')
    expect(screen.getByRole('link', { name: 'إعداد سلسلة الاعتماد' }).getAttribute('href')).toBe(deepLinkToDepartment())
  })
})

// ── split shifts: a two-period day is never the inline fast path (PD-673 R1, §16/D7) ──────────

describe('T-2 never collapses a split day through the inline fast path', () => {
  it('shows both periods read-only, and Enter opens the sheet instead of writing one pair', async () => {
    // THE DATA LOSS. A day holding two periods rendered its FIRST pair into the two inline
    // clocks, so the afternoon was invisible; the next Enter sent a one-segment body that
    // REPLACES the day's set (`putRecordSegmentsSchema` replaces, never appends) and two
    // periods silently became one. Nothing is written until the sheet is saved.
    splitDayOnFirstRow = true
    const writes: string[] = []
    serve('POST', /^\/api\/attendance\/manual(?:\?|$)/, (match) => {
      writes.push(`POST ${match.input}`)
      return { status: 422, body: { error: { code: 'x', message_en: 'x', message_ar: 'x' } } }
    })
    serve('PUT', /^\/api\/attendance\/[^/]+\/segments(?:\?|$)/, (match) => {
      writes.push(`PUT ${match.input}`)
      return { status: 422, body: { error: { code: 'x', message_en: 'x', message_ar: 'x' } } }
    })
    mount()

    const strip = await waitFor(() => {
      const found = screen.queryAllByTestId(TESTIDS.t2.segmentSplitOpen)
      if (found.length === 0) {
        throw new Error(
          'the two-period row never rendered its read-only period strip — a day with two ' +
            'periods must not fall through to the one-pair inline editor',
        )
      }
      return found[0]!
    })

    // BOTH periods are on screen. A two-clock form could only ever speak for the first one.
    expect(
      strip.textContent,
      'the row shows only one of the two periods — the supervisor cannot see what he would be ' +
        'about to overwrite',
    ).toContain('08:00')
    expect(strip.textContent, 'the afternoon period is not on the row').toContain('14:00')
    expect(strip.textContent, 'the afternoon period is not on the row').toContain('18:00')
    expect(
      within(strip.closest('[data-row-key]') as HTMLElement).queryByTestId(TESTIDS.t2.segmentIn),
      'a split day still renders the inline IN clock — that form carries one pair, and taking it ' +
        'on a two-period day is the collapse this test exists to prevent',
    ).toBeNull()

    const before = writes.length
    fireEvent.keyDown(strip, { key: 'Enter' })

    // Enter OPENS the sheet, carrying every period…
    const sheet = await screen.findByTestId(TESTIDS.t2.segmentSheet)
    const sheetIns = within(sheet).getAllByTestId(TESTIDS.t2.segmentIn)
    expect(
      sheetIns.length,
      'the sheet did not open with both periods — a split the server holds must arrive here in ' +
        'full, or saving it writes back a shorter day',
    ).toBe(2)
    expect((sheetIns[0] as HTMLInputElement).value).toBe('08:00')
    expect((sheetIns[1] as HTMLInputElement).value).toBe('14:00')

    // …and nothing was written on the way: a day the supervisor has not confirmed leaves the
    // server exactly as it was.
    expect(
      writes.length,
      `opening the sheet wrote ${writes.length - before} request(s) (${writes.join(', ')}) — the ` +
        'fast path filed the capture before the supervisor ever confirmed the second period',
    ).toBe(before)
  })
})

// ── the row editor: segments on a day without a record, R8's adjustment on one with it ──────

/**
 * PD-673 R1/R8 on the row's ONE edit act. The hours dialog used to carry `PUT /attendance/{id}`
 * with `to_seconds` + `kind: 'correction'`, and on a day with no record it carried
 * `POST /attendance/manual { seconds }` — two ways of stating a whole day in decimal hours, which
 * R1/R3 retired, and neither of which the contracts accept any more. What remains is R8's
 * `POST /attendance/{id}/adjustments` on a day that HAS a record, and the clock sheet on a day
 * that has none.
 */
describe("T-2's row editor states a day as times, or as an R8 adjustment — never as hours alone", () => {
  it('posts a recorded day as an R8 adjustment with the supervisor\'s kind, and never to the retired endpoint', async () => {
    const { withRecord } = findRecordAndBlankDays()
    const adjustments: string[] = []
    // The dialog's OWN picker domain (`audit.ts:37` — a strict `{ id, name_ar, requires_note }`
    // projection, not the full reason-code row), so the dialog renders its options.
    serve('GET', /^\/api\/attendance\/correction-reasons(\?|$)/, { body: { rows: [{ id: REASON_CODE_ROW.id, name_ar: REASON_CODE_ROW.name_ar, requires_note: false }] } })
    serve('POST', /^\/api\/attendance\/[^/]+\/adjustments(?:\?|$)/, (match) => {
      adjustments.push(match.input)
      return { body: { record_id: 'REC-T02', version: 2, payable_seconds: { seconds: 27_000 } } }
    })
    mount()
    fireEvent.change(screen.getByDisplayValue(DEFAULT_DATE), { target: { value: withRecord.date } })

    const row = await waitFor(() => rowFor(withRecord.jobNo))
    fireEvent.click(within(row).getByTestId(TESTIDS.t2.edit))
    const dialog = await screen.findByTestId(TESTIDS.t2.editDialog)
    // The kind is asked for in words, because the server checks the figures against it.
    const kind = within(dialog).getByTestId(TESTIDS.t2.editKind) as HTMLSelectElement
    expect([...kind.options].map((option) => option.value)).toEqual(['discretion', 'approved_reduction'])

    // A value the row cannot already hold, so the dirty check is not what refuses the first save.
    const hoursInput = within(dialog).getByTestId(TESTIDS.t2.editHours) as HTMLInputElement
    const typed = hoursInput.value === '7.25' ? '7.5' : '7.25'
    const typedSeconds = typed === '7.25' ? 26_100 : 27_000
    fireEvent.change(hoursInput, { target: { value: typed } })
    fireEvent.change(within(dialog).getByTestId(TESTIDS.t2.editReason), { target: { value: REASON_CODE_ROW.id } })
    // BR-16 / `postAdjustmentSchema`'s superRefine (record.ts:651-659): a raise with no note is
    // refused HERE, and no request is made.
    fireEvent.click(within(dialog).getByTestId(TESTIDS.t2.save))
    expect(adjustments).toEqual([])
    expect(within(dialog).getByText('الإضافة تحتاج ملاحظة توضّح سببها قبل الحفظ')).toBeTruthy()

    fireEvent.change(within(dialog).getByTestId(TESTIDS.t2.editNote), { target: { value: 'ساعة غياب لم تُسجَّل على الجهاز' } })
    fireEvent.click(within(dialog).getByTestId(TESTIDS.t2.save))

    await waitFor(() => expect(adjustments).toHaveLength(1))
    // The call itself, not the last one on the wire: a successful adjustment invalidates the grids
    // (api/attendance.ts), so a GET follows it out.
    const [adjustment] = callsTo('POST', /^\/api\/attendance\/[^/]+\/adjustments(?:\?|$)/)
    const body = JSON.parse(String(adjustment!.init.body)) as Record<string, unknown>
    expect(postAdjustmentSchema.parse(body)).toEqual({
      kind: 'discretion',
      // The payable TARGET in the package's own `{ seconds }` shape — never a float.
      to_seconds: { seconds: typedSeconds },
      reason_code_id: REASON_CODE_ROW.id,
      note: 'ساعة غياب لم تُسجَّل على الجهاز',
      override_id: null,
      expected_version: 1,
    })
    // And the two retired bodies are gone from this screen for good.
    expect(callsTo('PUT', /^\/api\/attendance\/[^/]+(?:\?|$)/)).toHaveLength(0)
    expect(callsTo('POST', /^\/api\/attendance\/manual(?:\?|$)/)).toHaveLength(0)
  })

  it('opens the clock sheet — not a hours box — on a day that has no record, and saves it as segments', async () => {
    const { blank } = findRecordAndBlankDays()
    // The dialog's OWN picker domain (`audit.ts:37` — a strict `{ id, name_ar, requires_note }`
    // projection, not the full reason-code row), so the dialog renders its options.
    serve('GET', /^\/api\/attendance\/correction-reasons(\?|$)/, { body: { rows: [{ id: REASON_CODE_ROW.id, name_ar: REASON_CODE_ROW.name_ar, requires_note: false }] } })
    serve('POST', /^\/api\/attendance\/manual(?:\?|$)/, { body: { record_id: 'REC-T02', version: 1, payable_seconds: { seconds: 28_800 } } })
    mount()
    fireEvent.change(screen.getByDisplayValue(DEFAULT_DATE), { target: { value: blank.date } })

    const row = await waitFor(() => rowFor(blank.jobNo))
    fireEvent.click(within(row).getByTestId(TESTIDS.t2.edit))
    // R1: a day with no record has no hours to restate. The honest editor is the clock pair, the
    // same sheet the segment cell opens — never a `seconds` body.
    const sheet = await screen.findByTestId(TESTIDS.t2.segmentSheet)
    expect(screen.queryByTestId(TESTIDS.t2.editHours)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t2.editDialog)).toBeNull()

    fireEvent.change(screen.getByTestId(TESTIDS.t2.manualReason), { target: { value: REASON_CODE_ROW.id } })
    fireEvent.change(within(sheet).getByTestId(TESTIDS.t2.segmentIn), { target: { value: '07:30' } })
    fireEvent.change(within(sheet).getByTestId(TESTIDS.t2.segmentOut), { target: { value: '15:30' } })
    fireEvent.click(screen.getByTestId(TESTIDS.t2.segmentSave))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/attendance\/manual(?:\?|$)/)
      if (posts.length === 0) throw new Error('the blank day was saved with no POST /api/attendance/manual')
      return posts
    })
    const wire = JSON.parse(String(post!.init.body)) as Record<string, unknown>
    expect(manualEntrySchema.parse(wire).segments).toEqual([{ in_at: '07:30', out_at: '15:30' }])
    expect(Object.hasOwn(wire, 'seconds'), 'the manual entry stated the day in hours alone').toBe(false)
  })
})

describe('T-2 names the chain that governs the sheet (PD-720 §2)', () => {
  beforeEach(() => {
    permissionsReply = ['workflow.approval_chain.read']
  })
  afterEach(() => {
    cleanup()
  })

  it('shows the department chain on one muted line with its level', async () => {
    approvalReply = { ...DAILY_SHEET_APPROVAL, chain_scope_kind: 'department', chain_name_ar: 'سلسلة قسم الصيانة', chain_scope_name_ar: 'قسم الصيانة' }
    mount()
    const line = await screen.findByTestId(TESTIDS.t2.chainLine)
    expect(line.textContent).toBe('سلسلة الاعتماد: سلسلة قسم الصيانة — خاصة بالقسم')
  })

  it('shows a site chain and the client chain by their levels', async () => {
    approvalReply = { ...DAILY_SHEET_APPROVAL, chain_scope_kind: 'site', chain_name_ar: 'سلسلة الموقع', chain_scope_name_ar: 'الموقع' }
    mount()
    expect((await screen.findByTestId(TESTIDS.t2.chainLine)).textContent).toBe('سلسلة الاعتماد: سلسلة الموقع — خاصة بالموقع')
    cleanup()
    approvalReply = { ...DAILY_SHEET_APPROVAL, chain_scope_kind: 'client', chain_name_ar: 'سلسلة اعتماد العميل', chain_scope_name_ar: 'العميل' }
    mount()
    expect((await screen.findByTestId(TESTIDS.t2.chainLine)).textContent).toBe('سلسلة الاعتماد: سلسلة اعتماد العميل — سلسلة العميل')
  })

  it('blocks an invalid effective chain with its own callout and never falls back to a line for it', async () => {
    approvalReply = {
      ...DAILY_SHEET_APPROVAL,
      chain_status: 'invalid',
      chain_id: null,
      chain_scope_kind: 'department',
      chain_name_ar: 'سلسلة قسم الصيانة',
      chain_scope_name_ar: 'قسم الصيانة',
      chain_stations: [],
      allowed_next: [],
      route_options: [],
    }
    mount()
    const callout = await screen.findByTestId(TESTIDS.t2.chainInvalid)
    expect(callout.textContent).toContain('سلسلة الاعتماد المطبّقة على هذا القسم غير صالحة')
    expect(within(callout).getByRole('link', { name: 'فتح السلسلة' }).getAttribute('href')).toBe(deepLinkToDepartment())
    expect(screen.queryByTestId(TESTIDS.t2.chainMissing)).toBeNull()
    expect(screen.queryByTestId(TESTIDS.t2.chainLine)).toBeNull()
  })
})
