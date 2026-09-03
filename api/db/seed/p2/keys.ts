import { seedId } from '../ids.js'
import type { RowIdSource } from '../../../src/operations/rostering/row-ids.js'

/**
 * The derivation rules every phase-2 loader shares — `p1/keys.ts` one phase on, and for
 * the same reason its header gives: **the KEY is written once**. Two loaders deriving
 * «the A1 yearly plan's id» from two different strings would produce two patterns and no
 * error anywhere; the failure surfaces months later as a `pattern_assignment` pointing at
 * a roster nobody can find.
 *
 * Phase 2 needs one thing phase 1 did not. Spec §6 has the eight yearly plans come from
 * THE GENERATOR and the second assignment segments from THE FLIP SERVICE, and both mint
 * `ulid()` — so `seedRowIds` below hands those two write paths a derived source through
 * the `RowIdSource` seam (PD-100, `operations/rostering/row-ids.ts`). The keys it derives
 * from are the same business identities the tables already constrain, so the generator's
 * own lookup and this file cannot disagree about which row is which.
 *
 * Nothing in this directory may call `ulid()`, `crypto.randomUUID()`, `Math.random()` or
 * `Date.now()`, and nothing may read an id back out of a `RETURNING` clause.
 * `gates/p2/seed-idempotent.spec.ts`'s third case empties the database and re-seeds it
 * from scratch precisely to catch that.
 */

// ------------------------------------------------------------------ the seam

/**
 * The seed's `RowIdSource`. `kind` is the table; `key` is the row's own identity, built by
 * the write path itself (`row-ids.ts` documents which tuple each one uses).
 *
 * It is a pure function of its arguments — no counter, no order dependence — because a
 * counter-based source is reproducible only while nothing reorders the seed, and the
 * loaders below are meant to be reorderable.
 */
export const seedRowIds: RowIdSource = {
  name: 'SeedRowIds',
  newId(kind: string, key: string): string {
    return seedId(kind, key)
  },
}

// -------------------------------------------------------- rostering reference rows

export const shiftTypeId = (code: string, site: string | null): string =>
  seedId('shift_type', `${site ?? '*'}:${code}`)

/** A cycle is scoped to a site and optionally a department (0200's `cycle_definition`). */
export const cycleId = (site: string, code: string): string => seedId('cycle_definition', `${site}:${code}`)

/**
 * An AUTHORED pattern's id. Generated patterns and monthly slices do NOT come through
 * here — the generator mints them through `seedRowIds` off their own BR-14 identity, which
 * is what makes the seeded plan reproducible without this file knowing the generator's
 * internals. `patternIdOfGenerated` below is how a later loader finds one again.
 */
export const authoredPatternId = (site: string, department: string | null, code: string, periodStart: string): string =>
  seedId('roster_pattern', `authored:${site}:${department ?? ''}:${code}:${periodStart}`)

/**
 * The id the GENERATOR will have derived for a generated pattern — the same key
 * `insertPattern` builds (`generator/yearly-plan.ts`), so a loader that needs to point at
 * A1's yearly plan can compute its id rather than querying for it.
 *
 * Keep this in step with `insertPattern`. It is duplicated on purpose and not exported
 * from the generator: the generator's key is an implementation detail of a write path, and
 * a seed that imported it would silently follow a change made for another reason. If the
 * two ever disagree, `seed-phosphate-plan-matches-fixture.spec.ts` fails on the first
 * assertion it makes, which is the outcome worth having.
 */
export const generatedPatternId = (args: {
  legalEntityId: string
  site: string
  department: string | null
  code: string
  periodKind: 'yearly_plan' | 'monthly_slice' | 'date_range'
  periodStart: string
  generatorVersion: number
}): string =>
  seedId(
    'roster_pattern',
    [
      args.legalEntityId,
      args.site,
      args.department ?? '',
      args.code,
      args.periodKind,
      args.periodStart,
      String(args.generatorVersion),
    ].join(':'),
  )

/** A monthly slice's id, as `insertSlice` derives it — no `generator_version` in the key. */
export const slicePatternId = (args: {
  legalEntityId: string
  site: string
  department: string | null
  code: string
  periodStart: string
}): string =>
  seedId(
    'roster_pattern',
    [args.legalEntityId, args.site, args.department ?? '', args.code, 'monthly_slice', args.periodStart].join(':'),
  )

// ------------------------------------------------------------------- the calendar

export const holidayCalendarId = (year: number): string => seedId('holiday_calendar', String(year))
/** One row per DAY (0200): a block of four is four rows sharing a `block_id`. */
export const holidayId = (date: string): string => seedId('holiday', date)
export const holidayBlockId = (name: string): string => seedId('holiday_block', name)
export const specialPeriodId = (key: string): string => seedId('special_period_adjustment', key)

// ------------------------------------------------- assignments, flips, declarations

/** The FIRST segment, written directly. The flip service derives the second one's id. */
export const assignmentId = (contractId: string, validFrom: string): string =>
  seedId('pattern_assignment', `${contractId}:${validFrom}`)

export const declarationId = (contractId: string, department: string, period: string, code: string): string =>
  seedId('client_roster_declaration', `${contractId}:${department}:${period}:${code}`)

// ----------------------------------------------------------- shared constants

/** The actor every seeded row is attributed to (PD-28: `'seed'` is a reserved actor). */
export const SEED_ACTOR = 'seed'

/** The Phosphate corpus range — the 403 dated columns of the `Roster` sheet. */
export const PLAN_FROM = '2026-01-01'
export const PLAN_TO = '2027-02-07'

/** PD-58: the cycle's phase. The first Sunday of the range, and every block turns over on one. */
export const PHOSPHATE_ANCHOR = '2026-01-04'
/** PD-59: ISO weekday of every Phosphate block boundary. */
export const PHOSPHATE_BOUNDARY_DAY = 7

/** Ramadan 2026, half-open (PD-64): 18 February through 19 March inclusive. */
export const RAMADAN_FROM = '2026-02-18'
export const RAMADAN_TO = '2026-03-20'

/** س7's two confirmed mappings: 12 h → 9 h and 8 h → 6 h, both this ratio. */
export const CONFIRMED_RATIO = '0.7500'

/** Spec §6: the ~30 % second segment, created through the flip service. */
export const FLIP_SEGMENT_START = '2026-06-16'
