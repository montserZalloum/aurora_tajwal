import { dayInputSchema, type DayInput, type RosterCover } from '@tajwal/contracts'
import type { Tx } from '../../platform/db/tx.js'
import { rosterDay, type RosterDay } from '../rostering/index.js'

/**
 * The phase-2/3 row-to-`DayInput` builder (P4-T04). `ClassificationSource.firstPass` is PURE
 * and never touches the database; this is the seam that reads the roster BEFORE the pure pass,
 * exactly as spec §2.2's `DayInput` is defined:
 *
 *   - actual seconds     `attendance_record.payable_seconds` — station D's stored result.
 *                        OD-6 defaults it to exact integer seconds; an explicit rounding
 *                        policy or recorded adjustment is already reflected in the row.
 *                        Carried on the row handed in; never re-derived here.
 *   - the roster cover   `transition_day_override` FIRST, else the dated assigned
 *                        `pattern_day` (§5.2.3) — resolved through the EXISTING day-grain
 *                        seam `rosterDay()` (`operations/rostering/projections/roster-day.ts`),
 *                        which is `rostering_projection_walk()` unrolled. Reusing it, rather
 *                        than writing a fourth override-first walk, is the point: the
 *                        precedence is a property of one SQL function and cannot drift here.
 *   - entry date + ISO weekday, and the optional manual/punch instants (spec §2.1, PD-12).
 *
 * THE COVER'S MEANING IS THE PHASE-2 CHECK, mirrored by the contract:
 *   - a WORK cover carries POSITIVE scheduled seconds;
 *   - a PUBLIC_HOLIDAY cover is a work day converted to PH and KEEPS those seconds (PD-66,
 *     PRD-INV-22, PD-349), so it is positive too — NOT the rest zero;
 *   - a REST cover is a real cover of ZERO seconds;
 *   - a date NO pattern day covers is `roster: null` (unassigned). `rostering_day()` reports
 *     that as `day_kind IS NULL` (either no segment at all, or a segment whose pattern has no
 *     row for the day) — an answer, not a zero, and never a rest cover.
 *
 * THE ASSEMBLED RESULT IS PARSED THROUGH THE LANDED `dayInputSchema`, not merely asserted:
 * an invalid `entryDate`/instant, a negative or fractional `standardDaySeconds`/`actualSeconds`,
 * or a malformed cover is refused at this boundary rather than leaking into `firstPass`. The
 * corrupted-roster check below stays first because it names the roster fault specifically.
 *
 * `standardDaySeconds` is the resolved BR-20 parameter, in SECONDS, handed in by the runner
 * (spec §2.5); this builder does not read the parameter's decimal-string form nor any
 * month-level stored total. Nothing here prices, rounds or reads `attendance_type`.
 */

/**
 * The phase-3 facts this builder needs. The instants are ALREADY RESOLVED BY THE CALLER from
 * the effective punch segments; this builder does NOT query the attendance row or its pairs —
 * it maps what it is handed. Omit both when the classified input represents no measured
 * attendance.
 */
export type AttendanceDayRow = {
  employmentContractId: string
  /** BR-5: the day the shift STARTED, Asia/Amman. */
  entryDate: string
  /** `attendance_record.payable_seconds`, computed at station D (exact by default). */
  payableSeconds: number
  /** Caller-resolved first effective segment in-time. */
  inAt?: string | Date | null
  /** Caller-resolved last effective segment out-time. */
  outAt?: string | Date | null
}

/** BR-20's resolved standard day (seconds) and the day's client-recognised PH flag. */
export type DayInputOptions = {
  standardDaySeconds: number | null
  /**
   * `client_holiday_recognition` already applied (FR-FRI-11). A `public_holiday` roster
   * cover normally carries its own recognition (spec §2.1/§2.2, PD-349); the daily-wage
   * contract-day exclusion below is the §4.4 exception. Setting this `true` may ADDITIONALLY
   * mark/promote a work/rest/unassigned day — the future `calendar` source promotes a day the
   * roster does not itself call a PH.
   */
  recognisedPublicHoliday?: boolean
  /** The resolved pay model for this contract-date is daily-wage; §4.4 excludes its PH overlay. */
  dailyWage?: boolean
}

/**
 * Builds the `DayInput` for one (contract, entry-date). The caller (P4-T09's runner) has
 * already read the attendance row and resolved its instants; the roster cover is resolved here
 * through `rosterDay()` on the caller's transaction when one is open, the pool otherwise — so
 * a runner inside its own write transaction sees its own uncommitted roster, exactly as
 * `rosterDay()` documents.
 *
 * BATCHED RUNNER (P4-T13). The multi-record runner preloads the whole run's roster in ONE
 * set-oriented `rosterDays()` call and hands each record its exact `RosterDay` through
 * `preloadedRoster`. `undefined` means "not preloaded — query it" (the synchronous
 * single-record path); a `RosterDay` or `null` is the authoritative preloaded answer,
 * including the null "no pattern day covers this date" case. The mapping below is
 * unchanged either way, so a run and a single reclassify produce the SAME `DayInput`.
 */
export async function buildDayInput(
  row: AttendanceDayRow,
  options: DayInputOptions,
  tx?: Tx,
  preloadedRoster?: RosterDay | null,
): Promise<DayInput> {
  if (!Number.isSafeInteger(row.payableSeconds) || row.payableSeconds < 0) {
    throw new Error(
      `day-input: payable_seconds ${row.payableSeconds} is not a non-negative integer — ` +
        `actual seconds must be integer seconds from station D (CONVENTIONS §3, PD-697); ` +
        `classification never rounds or re-derives them`,
    )
  }

  const day =
    preloadedRoster !== undefined
      ? preloadedRoster
      : await rosterDay(row.employmentContractId, row.entryDate, 'payroll', tx)
  const rawRoster = rosterCoverOf(day, row.entryDate)
  // PH overlays are stored on shared patterns, which can also serve shift contracts. Resolve
  // the exclusion on this contract-day so a daily-wage worker keeps the underlying work hours
  // without changing the pattern-day shared by shift crews.
  const roster =
    options.dailyWage === true && rawRoster?.kind === 'public_holiday'
      ? { ...rawRoster, kind: 'work' as const }
      : rawRoster
  const inAt = instantOf(row.inAt)
  const outAt = instantOf(row.outAt)

  // A `public_holiday` cover is ALREADY recognised-PH evidence for THIS contract (spec
  // §2.1/§2.2, PD-349): it forces the flag true and cannot be demoted. An explicit `true`
  // may additionally mark/promote a work/rest/unassigned day for phase 7's calendar source.
  const recognisedPublicHoliday =
    options.dailyWage !== true &&
    (rawRoster?.kind === 'public_holiday' || options.recognisedPublicHoliday === true)

  return dayInputSchema.parse({
    actualSeconds: row.payableSeconds,
    roster,
    standardDaySeconds: options.standardDaySeconds,
    entryDate: row.entryDate,
    weekday: isoWeekday(row.entryDate),
    ...(inAt === undefined ? {} : { inAt }),
    ...(outAt === undefined ? {} : { outAt }),
    calendarFlags: { recognisedPublicHoliday },
  })
}

/**
 * Maps the day-grain roster row to the `DayInput` cover, preserving the phase-2 split. A
 * non-rest cover with non-positive seconds is a corrupted read (the `pattern_day` CHECK
 * forbids it), so it is refused by name before the schema parse rather than handed to the
 * identity; `dayInputSchema` then enforces the same split on the assembled result.
 */
function rosterCoverOf(day: RosterDay | null, entryDate: string): RosterCover | null {
  if (day === null || day.day_kind === null) return null
  if (day.day_kind === 'rest') return { kind: 'rest', seconds: 0 }
  if (day.roster_seconds <= 0) {
    throw new Error(
      `day-input: roster day ${entryDate} is '${day.day_kind}' with ` +
        `${day.roster_seconds} scheduled seconds — a work or public-holiday cover carries ` +
        `positive seconds (0200 pattern_day_rest_is_empty; PRD-INV-22, PD-349)`,
    )
  }
  return { kind: day.day_kind, seconds: day.roster_seconds }
}

/** `undefined` when the row carries no instant — the totals-only shape (spec §2.1). */
function instantOf(value: string | Date | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined
  return value instanceof Date ? value.toISOString() : value
}

/** ISO weekday, 1 = Monday … 7 = Sunday (the rostering convention, `cycle.ts`). */
function isoWeekday(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day === 0 ? 7 : day
}
