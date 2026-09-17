import type { CorpusUnit } from './harness.js'

/**
 * `api/test/corpus/cover-hours.ts` — a DOCUMENTED WORKAROUND for an extractor defect in
 * the July unit fixtures (reported, not patched in the JSON).
 *
 * `seedPayrollMonthFixture`'s `hoursPerDay` is the pattern's per-WORK-DAY shift length
 * and `seedRosterCoverFixture` accepts only the seeded 8/12/16 shift types
 * (`api/test/fixtures/p2/index.ts:812`). The May extractors set `hours_per_day` to the
 * pattern's typical day (`golden.py:_typical_hours`); the July extractors set it to the
 * pattern's required MONTHLY hours instead:
 *
 *   07/tadamon    hours_per_day = 310 / 260 / 210   (`tools/corpus/units/07-tadamon.py:255`)
 *   07/phosphate  hours_per_day = 168 … 324          (`tools/corpus/units/07-phosphate.py:299`)
 *   07/jpmc-…     hours_per_day = 176 … 248          (`tools/corpus/units/07-jpmc-shadeeh.py:375`)
 *
 * A unit loaded straight from JSON therefore makes every `seedRosterCoverFixture` call
 * throw («hours must be one of 8, 12, 16»), and no July spec can reach its report.
 *
 * `withLegalCoverHours` returns a COPY of the unit whose `hours_per_day` is the modal
 * positive grid cell snapped UP to the nearest legal shift (a 10 h day becomes a 12 h
 * cover, so a 10 h record classifies as 10 basic + 0 OT rather than 8 + 2). The grid
 * itself (`secondsByDay` in `loadInputs`) is untouched, so the phase-4 classification
 * still reads the fixture's own seconds. The original unit is used for the diff/report.
 *
 * AMCO NO LONGER NEEDS THIS: `loadInputs` now derives a no-pattern unit's cover from its
 * own grid (`legalCoverHoursFor` — AMCO's modal 8 h day), so `07/amco-housekeeping` loads
 * through `loadInputs` directly. The other July units (whose `hours_per_day` is a monthly
 * figure) keep `withLegalCoverHours`.
 *
 * This is a fixture defect: the burn-down (T27) decides whether to fix the extractor.
 */
const LEGAL_COVER_HOURS = [8, 12, 16] as const

function modalGridHours(hoursByDay: Record<string, number>, fallback: number): number {
  const counts = new Map<number, number>()
  for (const seconds of Object.values(hoursByDay)) {
    if (seconds <= 0) continue
    const hours = Math.round(seconds / 3600)
    counts.set(hours, (counts.get(hours) ?? 0) + 1)
  }
  let best = fallback
  let bestCount = -1
  for (const [hours, count] of counts) {
    if (count > bestCount || (count === bestCount && hours > best)) {
      best = hours
      bestCount = count
    }
  }
  return best
}

function snapUp(hours: number): number {
  return LEGAL_COVER_HOURS.find((legal) => legal >= hours) ?? 16
}

/**
 * PD-408 ruling 5: the cover length for a grid — the declared per-day length when it is a
 * seeded shift type, else the modal positive grid cell snapped UP to a legal shift. A
 * no-pattern unit (AMCO) has no declared per-day length, so this is its grid's modal day.
 */
export function legalCoverHoursFor(hoursByDay: Record<string, number>, declared?: number): number {
  if (declared !== undefined && (LEGAL_COVER_HOURS as readonly number[]).includes(declared)) return declared
  return snapUp(modalGridHours(hoursByDay, 8))
}

/** A copy of the unit with a legal per-day cover length for every employee. */
export function withLegalCoverHours(unit: CorpusUnit): CorpusUnit {
  return {
    ...unit,
    inputs: {
      ...unit.inputs,
      employees: unit.inputs.employees.map((employee) => {
        const declared = employee.hours_per_day ?? 8
        if ((LEGAL_COVER_HOURS as readonly number[]).includes(declared)) return employee
        return { ...employee, hours_per_day: snapUp(modalGridHours(employee.hours_by_day, 8)) }
      }),
    },
  }
}
