import type { Buckets, ClassificationSourceParameters, DayInput } from '@tajwal/contracts'

/**
 * `roster_comparison` — spec §2.2's first pass, the ONLY source registered in this phase.
 *
 * The function is PURE: no DB, no clock, no rounding (spec §2.2; PD-697 leaves the default
 * exact at station D, while an explicit policy may already have rounded
 * `DayInput.actualSeconds` in `attendance_record.payable_seconds`).
 * The caller (`day-input.ts`) resolves the day's roster cover and the standard day before
 * handing them in; the `ClassificationSourceRegistry` (`sources/index.ts`) resolves the
 * winning parameter's `source` to THIS object, and the continuity guard runs on its output
 * before any persist.
 *
 * THE IDENTITY, branch for branch:
 *
 *   roster = null, standard day set     basic := MIN(A, std); overtime := MAX(A − std, 0)
 *   roster = null, no standard day      restDay := A                      (BR-20 not applied)
 *   roster.kind = public_holiday        holiday := A; phAllowance := A = 0 ? roster.seconds : 0
 *   roster.kind = rest                  restDay := A
 *   roster.kind = work                  basic := MIN(A, R); overtime := MAX(A − R, 0)
 *
 * `A = 0` on a work day is an ABSENCE and yields an all-zero row, not a missing one (INV-7:
 * the row's existence and `roster_day_kind` carry the meaning, never the numeric value). A
 * recognised public-holiday pattern day is a WORK day converted to PH and carries its
 * scheduled seconds (PRD-INV-22, PD-349), so a worked PH classifies the whole day `holiday`
 * and only an UNWORKED one carries the day's own pattern seconds as `phAllowance` — the
 * input to phase 5's `holiday_allowance`, never a slice of the day (it is deliberately
 * outside the continuity identity).
 *
 * ATTENDANCE TYPE IS NEVER READ (D7): `DayInput` has no such field at all, and the identity
 * is textually identical for شفتات and يوميات. Type semantics live in the resolved rules,
 * not here.
 *
 * `phAllowance` is the only bucket that does not participate in
 * `basic + overtime + restDay + holiday = A`; the continuity guard enforces that identity
 * and the database CHECK (`day_classification_continuity`, 0400) is the last line behind it.
 *
 * NO IMPORT OF THE BARREL (the classification/index -> sources/index -> classification/index
 * graph cycle, even type-only). The local structural shape below mirrors the barrel's public
 * `ClassificationSource`; the barrel's unchanged factory return type is the compatibility
 * check.
 */
type RosterComparisonSource = {
  readonly key: 'roster_comparison'
  firstPass(input: DayInput, params: ClassificationSourceParameters): Buckets
}

export const rosterComparisonSource: RosterComparisonSource = {
  key: 'roster_comparison',
  firstPass(input: DayInput, _params: ClassificationSourceParameters): Buckets {
    const actual = input.actualSeconds
    const roster = input.roster

    if (roster === null) {
      const standardDay = input.standardDaySeconds
      if (standardDay !== null) {
        return buckets({
          basic: Math.min(actual, standardDay),
          overtime: Math.max(actual - standardDay, 0),
        })
      }
      return buckets({ restDay: actual })
    }

    switch (roster.kind) {
      case 'public_holiday':
        return buckets({ holiday: actual, phAllowance: actual === 0 ? roster.seconds : 0 })
      case 'rest':
        return buckets({ restDay: actual })
      case 'work':
        return buckets({
          basic: Math.min(actual, roster.seconds),
          overtime: Math.max(actual - roster.seconds, 0),
        })
    }
  },
}

/** A full `Buckets`, zero-filled except the named slice(s) — the zero-hour row is a row. */
function buckets(overrides: Partial<Buckets>): Buckets {
  return { basic: 0, overtime: 0, restDay: 0, holiday: 0, phAllowance: 0, ...overrides }
}
