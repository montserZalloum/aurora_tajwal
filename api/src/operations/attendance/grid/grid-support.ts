import { NotFoundException } from '@nestjs/common'
import { Dec, Hours, type AttendanceDayKind, type DayKind } from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { scoped } from '../../../kernel/iam/index.js'

/**
 * The handful of things `grid.service.ts`, `person-month.service.ts` and
 * `grid.controller.ts` share, copied rather than imported across a module boundary — the
 * same reason `queues/queue-support.ts` and `ingestion/import-support.ts` each carry their
 * own copy (CONVENTIONS §1: a module's boundary goes through its own `index.ts`, and there
 * is no shared `operations/attendance/support.ts` for this wave's lanes to fight over).
 * `scopedByLegalEntity` and `notFoundOn404` are copied from `queues/queue-support.ts:38,
 * :77-83` — the module's OWN copy, per PD-223's naming rule, so T11b/T11c copy THIS file
 * rather than reach into `queues/`.
 */

/** Every table this file reads carries `legal_entity_id` directly (CONVENTIONS §3); this
 *  is the mandatory scope predicate CONVENTIONS §4 requires on every operations query.
 *  `column` names the caller's own aliased column (`ec.legal_entity_id`, `ar.legal_entity_id`,
 *  or the bare column on an unaliased single-table read) — never interpolated data. */
export function scopedByLegalEntity<Q extends { text: string; values: unknown[] }>(
  query: Q,
  ctx: ScopeContext,
  column: string,
): Q {
  return scoped(query, ctx, { legal_entity: column }) as Q
}

/** `queue-support.ts`'s `notFoundOn404`, copied verbatim: the repository throws "… does
 *  not exist" for a row that is not there — which is also what a row OUTSIDE the caller's
 *  legal entity reads as, since every lookup here is scoped closed rather than filtered
 *  loosely (PD-223: a foreign reference answers exactly like a missing one, never a 403). */
export async function notFoundOn404<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

/**
 * `"2026-04"` → the half-open `[start, end)` range this module dates against
 * (CONVENTIONS §3), the day count, and the INCLUSIVE last day `rosterDays` wants (its own
 * range is `[from, to]`, not `[from, to)`). A second copy of
 * `rostering/declaration-support.ts`'s `periodBounds`, for the same reason the boolean
 * helper above is: production code does not cross a module boundary except through the
 * other module's own `index.ts`, and that file exports no such helper.
 */
export function periodBounds(period: string): {
  start: string
  end: string
  lastDay: string
  daysInMonth: number
} {
  const [yearPart, monthPart] = period.split('-')
  const year = Number(yearPart)
  const month = Number(monthPart)
  const start = `${period}-01`
  const nextMonth = month === 12 ? 1 : month + 1
  const nextYear = month === 12 ? year + 1 : year
  const end = `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01`
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lastDay = `${period}-${String(daysInMonth).padStart(2, '0')}`
  return { start, end, lastDay, daysInMonth }
}

/**
 * Hours are strings, ONE DECIMAL PLACE, ONLY at the edge (spec §4, `grid.ts`'s module
 * header) — derived through `Hours`, never with JS arithmetic on seconds (`lint:money`).
 * `null` in, `null` out: INV-7's blank, never a fabricated "0.0" for a day nobody
 * recorded.
 *
 * ROUNDED, explicitly, at the call site — `Hours.toDecimalHours()` (`money.ts:303-306`) is
 * an UNROUNDED quotient at 40-digit precision, so an explicitly configured
 * `nearest_quarter` payable renders "8.25" or a 41-digit
 * string, and `hoursString` (`enums.ts:476`, `^\d+(\.\d)?$`) accepts neither. OD-6's
 * no-rounding default does not change this display precision. `ROUND_HALF_UP`
 * (not the module-wide `Dec` default of `ROUND_DOWN`, `money.ts:38`) is deliberate and
 * scoped to THIS call site alone: a bare `.toFixed(1)`/the ambient default would haircut a
 * displayed 8.25 down to "8.2", a quarter-hour a customer can dispute, and this string is
 * DISPLAY-ONLY — it never re-enters arithmetic (every caller here reads `payable_seconds`
 * for that). `toDecimalPlaces` returns a VALUE, not a padded string, so a whole number
 * renders "8", never "8.0" (verified against `decimal.js` directly) — which is why
 * `DEPARTMENT_TOTAL_HOURS` in `inv-09-grid-totals.spec.ts:226-229` stays the literal "14"
 * this file must never grow a trailing zero on.
 *
 * Whether the WIRE FORM should instead be tightened to a MANDATORY one decimal place
 * (`grid.ts:61-64`'s own recorded debt, `^\d+\.\d$`) is an open orchestrator decision this
 * lane may not make (PD-190/PD-191) — it would move `inv-09`'s golden from "14" to "14.0".
 */
function roundedHours(seconds: number): string {
  return Hours.fromSeconds(seconds).toDecimalHours().toDecimalPlaces(1, Dec.ROUND_HALF_UP).toString()
}

export function hoursOrNull(seconds: number | null): string | null {
  if (seconds === null) return null
  return roundedHours(seconds)
}

/** The same conversion for a quantity that is always present (a total, never a blank). */
export function hoursOf(seconds: number): string {
  return roundedHours(seconds)
}

/** Sums a list of seconds, nullable-if-nothing-applies, the way `GridTotals.matloub` reads
 *  (`null` = no assignment segment at all over the whole set, never a declared zero) —
 *  rendered as the decimal-hours STRING `GridTotals` carries every quantity as. */
export function sumNullableSeconds(values: ReadonlyArray<number | null>): string | null {
  const sum = sumNullableSecondsObject(values)
  return sum ? hoursOf(sum.seconds) : null
}

/** The same "nullable if nothing applies" sum, for `PersonMonthTotals.required` — which
 *  carries a `SecondsObject`, not a rendered string (only `GridTotals` renders hours as
 *  strings; every other duration in this package crosses the wire as `{ seconds }`,
 *  CONVENTIONS §3). */
export function sumNullableSecondsObject(
  values: ReadonlyArray<number | null>,
): { seconds: number } | null {
  const present = values.filter((value): value is number => value !== null)
  if (present.length === 0) return null
  return { seconds: present.reduce((total, value) => total + value, 0) }
}

const FRIDAY = 5

/** Whether a business date (`yyyy-MM-dd`) is a Friday. Not a timezone conversion — the
 *  date is already an Asia/Amman civil date (CONVENTIONS §3, `rostering_day()`'s own
 *  output) — so reading its day of week needs no pass through `platform/time.ts`. */
function isFriday(date: string): boolean {
  return new Date(`${date}T00:00:00Z`).getUTCDay() === FRIDAY
}

/**
 * `GridCell.kind` / `PersonMonthDayCell.day_kind` — grid.ts's own doc block is exact
 * about the two inputs phase 3 has: "phase 4's `day_classification` owns it from the
 * moment it lands; phase 3 derives it from the ROSTER DAY and THE RECORD'S OWN
 * `out_of_roster`" (`grid.ts:138-140`) — not from whether a record exists at all.
 *
 * `غياب` (absence) is therefore NEVER derived here, on purpose, and this is a deviation
 * worth stating rather than an oversight: a blank cell on a rostered work day could as
 * easily be "nobody has typed it in yet" as "he did not come", and phase 3 has no signal —
 * no leave table, no closed-period sweep — that tells the two apart (the same absence of a
 * source PD-153 records for `ot_unauthorised`). Building absence from "no record on a
 * `عمل` day" was tried and reverted: `seedRosterCoverFixture`'s default cover (no
 * `restWeekdays`) rosters EVERY day of the period as `work`, so on any fixture seeding
 * fewer than a full month of records — this module's own inv-09 scenario included — it
 * would flag every unrecorded day of the month as an exception, which is not what
 * `exceptions_only` names and not what that test's own scenario expects.
 *
 * `rosterDayKind === null` is `RosterDay.source === 'none'` — no assignment segment and
 * no transition-day override covers the date AT ALL, a different fact from a
 * `rest`/`public_holiday` day the roster DOES answer for, so it gets its own tint
 * (`خارج الروستر`) rather than falling in beside `راحة`. A record captured on a day the
 * roster does not cover reads the same way (`recordOutOfRoster`), since `out_of_roster`
 * is `true` on both a `source = 'none'` day and a non-`work` day the roster covers.
 *
 * `إجازة معتمدة` (approved leave) never appears either: phase 3 has no leave table.
 */
export function deriveDayKind(
  rosterDayKind: DayKind | null,
  recordOutOfRoster: boolean,
  date: string,
): AttendanceDayKind {
  if (rosterDayKind === null || recordOutOfRoster) return 'خارج الروستر'
  if (rosterDayKind === 'public_holiday') return 'عطلة رسمية'
  if (rosterDayKind === 'rest') return isFriday(date) ? 'جمعة' : 'راحة'
  return 'عمل'
}

/** `0305_daily_sheet_sync.sql:40-42`'s closed vocabulary. */
export type DailySheetStatus = 'open' | 'supervisor_signed' | 'client_signed' | 'locked'

/**
 * DS-59, PD-143 — the ONLY cell lock phase 3 has: a signed `daily_sheet`, keyed
 * `(department_id, sheet_date)` (`0305:59`'s own UNIQUE constraint — no `site_id` needed in
 * the join, since a department carries exactly one site). `undefined` (no sheet row at all
 * for that department-day) and `'open'` both read as unlocked; `supervisor_signed`,
 * `client_signed` and `locked` all lock the cell — PD-143 draws no line between them, and
 * `0305:66-69`'s own CHECK ties every non-`open` status to a supervisor's signature already
 * being on file. This supersedes the two clauses `grid.ts:172-179` and `record.ts:822` used
 * to carry ("closed period, phase 5" / "record left `captured`") — PD-244 overturns both;
 * `GridResponse.locked_days` and `GridColumnTotal.locked` are the OTHER limb PD-143 rules on:
 * phase 3 had no source for them; since E2E-015 a closed `accounting_period` locks the whole
 * month's columns (`closed-month-days.ts`), while a signed sheet still locks only its cell.
 */
export function isLockedStatus(status: DailySheetStatus | undefined): boolean {
  return status !== undefined && status !== 'open'
}

/** One edit-lock rule shared by the attendance grid and paste. */
export function isSheetCellLockedForEdit(
  status: DailySheetStatus | undefined,
  returnedInternal: boolean,
): boolean {
  if (status === undefined) return false
  if (status === 'locked') return true
  return isLockedStatus(status) && !returnedInternal
}

/** SQL half of the same returned-internal grant rule; callers use alias ds. */
export const RETURNED_INTERNAL_EDIT_EXISTS_SQL = `EXISTS (
  SELECT 1
    FROM approval_instance ai
    JOIN approval_station station
      ON station.id = ai.current_station_id
     AND station.legal_entity_id = ai.legal_entity_id
   WHERE ai.daily_sheet_id = ds.id
     AND ai.legal_entity_id = ds.legal_entity_id
     AND ai.state = 'returned'
     AND station.station_kind <> 'client_rep'
     AND station.is_external = false
)`
