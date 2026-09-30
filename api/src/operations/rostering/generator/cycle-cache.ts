import { createHash } from 'node:crypto'
import type { Tx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import { addDays, applyHolidayCalendar, expandCycle, type GeneratedDay } from './cycle.js'
import { loadCycle, loadHolidayDates, loadShifts } from './yearly-plan.js'

/**
 * Cycle-backed assignments (migration 0735). The CYCLE is the source of truth for an
 * assignment to a generated pattern; `pattern_day` rows are its cache.
 *
 * Every assignment to a generated pattern is stored against the one continuous pattern of
 * its (cycle, crew offset) — `period_kind = 'cycle'` — and that pattern's days are filled
 * for the assignment's whole validity window, before and after the anchor alike, with the
 * generator's own maths (`expandCycle`'s positive modulo from `anchor_date`, then the
 * holiday calendar). Every reader keeps joining `pattern_assignment → pattern_day` by date;
 * the rows are simply always there, so a finite snapshot can no longer end or delay an
 * employee's roster.
 *
 * THE CACHE ONLY GROWS INTO GAPS. `fillCycleCache` inserts a date that has no row and never
 * rewrites one that has — a row copied from a historical snapshot, or converted by a holiday
 * since, stays exactly as it is. The one path that rewrites existing rows is
 * `refreshCycleCache`, after the cycle definition itself is edited.
 *
 * LOCKED MONTHS ARE NEVER TOUCHED (PD-628). A date inside a `closed` or close-`proposed`
 * `accounting_period` of any contract assigned to the pattern on that date is neither filled
 * nor refreshed — the same «locked» 0745's assignment governance holds a month to: a locked
 * month keeps the roster it closed (or was proposed) with, and changing it means withdrawing
 * the proposal first. A generated snapshot is also locked in a closed or proposed month of
 * any department in its scope, whether or not anybody is assigned to it.
 *
 * SNAPSHOTS FOLLOW THEIR CYCLE (PD-628). After a cycle edit, `refreshCycleCache` re-derives
 * every live snapshot generated from it (what R-3 shows) exactly like the continuous
 * pattern, so R-3 never shows a representation of the cycle the roster no longer follows.
 * A generated snapshot has no hand-edited days to lose (`putDays` refuses a generated
 * pattern); a personal snapshot (`person_id`) is left alone.
 *
 * OPEN-ENDED ASSIGNMENTS are filled up to a rolling horizon (`cacheHorizon`); the boot +
 * daily sweep (`cycle-cache-sweep.ts`) moves it forward, and the classification runner
 * fills its own month on demand, so no date anybody computes on is ever left uncached.
 */

/** How far ahead an open-ended assignment is materialised: the end of the month 24 months on. */
export const CACHE_HORIZON_MONTHS = 24

export function cacheHorizon(asOf: string = today()): string {
  const [y, m] = asOf.split('-').map(Number) as [number, number]
  const monthIndex = y * 12 + (m - 1) + CACHE_HORIZON_MONTHS + 1
  const firstOfFollowing = `${Math.floor(monthIndex / 12)}-${String((monthIndex % 12) + 1).padStart(2, '0')}-01`
  return addDays(firstOfFollowing, -1)
}

type Queryable = Pick<Tx, 'query'>

type PatternKindRow = {
  id: string
  period_kind: string
  generated_from_cycle_id: string | null
  crew_offset: number | null
  person_id: string | null
}

async function readPatternKind(queryable: Queryable, patternId: string): Promise<PatternKindRow | undefined> {
  const { rows } = await queryable.query<PatternKindRow>(
    `SELECT id, period_kind, generated_from_cycle_id, crew_offset, person_id FROM roster_pattern WHERE id = $1`,
    [patternId],
  )
  return rows[0]
}

/**
 * A cycle pattern's id is DERIVED from (cycle, crew offset) — the same formula migration
 * 0735's backfill uses — so a from-scratch re-seed reproduces it (PD-100) and the backfill
 * and the API can never mint two ids for one cache.
 */
export function cyclePatternId(cycleId: string, crewOffset: number): string {
  return `0735${createHash('md5').update(`${cycleId}:${crewOffset}`).digest('hex').slice(0, 22).toUpperCase()}`
}

/** The live cycle pattern of (cycle, crew offset), created on first use. */
export async function cyclePatternFor(tx: Tx, cycleId: string, crewOffset: number): Promise<string> {
  const find = async () =>
    (
      await tx.query<{ id: string }>(
        `SELECT id FROM roster_pattern
          WHERE generated_from_cycle_id = $1 AND crew_offset = $2
            AND period_kind = 'cycle' AND retired_at IS NULL`,
        [cycleId, crewOffset],
      )
    ).rows[0]?.id
  const existing = await find()
  if (existing) return existing

  const cycle = await loadCycle(tx, cycleId)
  // `ON CONFLICT DO NOTHING` against `roster_pattern_one_cycle_cache`: a concurrent writer
  // that created it first wins, and the re-read below finds its row.
  await tx.query(
    `INSERT INTO roster_pattern
       (id, legal_entity_id, scope_site_id, scope_department_id, code, name_ar, name_en,
        period_kind, period_start, period_end, generated_from_cycle_id, generator_version,
        crew_offset, created_by)
     SELECT $1, legal_entity_id, scope_site_id, scope_department_id,
            CASE WHEN $3::int = 0 THEN code ELSE code || '@' || $3::int END,
            name_ar || ' — مستمر',
            CASE WHEN name_en IS NULL THEN NULL ELSE name_en || ' — continuous' END,
            'cycle', anchor_date, anchor_date, id, 1, $3::int, 'generator'
       FROM cycle_definition WHERE id = $2
     ON CONFLICT DO NOTHING`,
    [cyclePatternId(cycle.id, crewOffset), cycle.id, crewOffset],
  )
  const created = await find()
  if (!created) throw new Error(`cycle pattern for ${cycleId}@${crewOffset} could not be created`)
  return created
}

/**
 * The pattern an assignment is STORED against: a generated pattern (any snapshot of a
 * cycle) resolves to its cycle pattern; an authored pattern, or a cycle pattern already,
 * is itself.
 */
export async function assignablePatternId(tx: Tx, patternId: string): Promise<string> {
  const pattern = await readPatternKind(tx, patternId)
  if (!pattern || pattern.generated_from_cycle_id === null || pattern.crew_offset === null) return patternId
  // A personal pattern (case B4) belongs to one person; the shared cycle pattern cannot carry that.
  if (pattern.period_kind === 'cycle' || pattern.person_id !== null) return patternId
  return cyclePatternFor(tx, pattern.generated_from_cycle_id, pattern.crew_offset)
}

/** A month whose roster may not move: closed, or proposed for close. */
const LOCKED_STATUSES = ['closed', 'proposed'] as const

type WritableOptions = {
  /** Only dates the pattern has no row for (a fill, never a rewrite). */
  onlyMissing: boolean

  /**
   * Also lock a date that already has a row in a locked month of any department in the
   * pattern's own scope (its department, or every department of its site when site-wide).
   * For generated snapshots, which usually have no assignment to lock them by.
   */
  lockScope: boolean
}

/**
 * The dates in `[from, to]` a write may touch on `patternId`: every date except those in a
 * locked accounting period of a contract assigned to the pattern on that date (and, with
 * `lockScope`, an existing day in a locked period of the pattern's scope).
 */
async function writableDates(tx: Tx, patternId: string, from: string, to: string, options: WritableOptions): Promise<string[]> {
  const { rows } = await tx.query<{ date: string }>(
    `SELECT to_char(d, 'YYYY-MM-DD') AS date
       FROM generate_series($2::date, $3::date, interval '1 day') AS d
      WHERE (NOT $4::boolean OR NOT EXISTS (
               SELECT 1 FROM pattern_day pd WHERE pd.roster_pattern_id = $1 AND pd.date = d::date))
        AND NOT EXISTS (
              SELECT 1
                FROM pattern_assignment pa
                JOIN employment_contract ec ON ec.id = pa.employment_contract_id
                JOIN accounting_period ap
                  ON ap.department_id = COALESCE(pa.department_id, ec.department_id)
                 AND trim(ap.year_month) = to_char(d, 'YYYY-MM')
                 AND ap.status = ANY($5::text[])
               WHERE pa.roster_pattern_id = $1
                 AND pa.valid_from <= d::date
                 AND (pa.valid_to IS NULL OR d::date < pa.valid_to))
        AND NOT ($6::boolean AND EXISTS (
              SELECT 1
                FROM roster_pattern rp
                JOIN department dep
                  ON dep.id = rp.scope_department_id
                  OR (rp.scope_department_id IS NULL AND dep.site_id = rp.scope_site_id)
                JOIN accounting_period ap
                  ON ap.department_id = dep.id
                 AND trim(ap.year_month) = to_char(d, 'YYYY-MM')
                 AND ap.status = ANY($5::text[])
                JOIN pattern_day pd ON pd.roster_pattern_id = rp.id AND pd.date = d::date
               WHERE rp.id = $1))
      ORDER BY d`,
    [patternId, from, to, options.onlyMissing, LOCKED_STATUSES, options.lockScope],
  )
  return rows.map((row) => row.date)
}

/**
 * The dates of `[from, to]` a REGENERATION of the existing snapshot `patternId` must not
 * rewrite — the complement of `writableDates` with the rewrite rules (closed or proposed,
 * by assignment or by scope). `generator/yearly-plan.ts` filters its upsert by it.
 */
export async function lockedDatesOf(tx: Tx, patternId: string, from: string, to: string): Promise<Set<string>> {
  const writable = new Set(
    await writableDates(tx, patternId, from, to, { onlyMissing: false, lockScope: true }),
  )
  const locked = new Set<string>()
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10)
    if (!writable.has(date)) locked.add(date)
  }
  return locked
}

/** The cycle's own days for `dates` (all inside `[dates[0], dates.at(-1)]`), holidays applied. */
async function cycleDays(tx: Tx, pattern: PatternKindRow, dates: readonly string[]): Promise<GeneratedDay[]> {
  const cycle = await loadCycle(tx, pattern.generated_from_cycle_id!)
  const shifts = await loadShifts(tx, cycle.shift_sequence)
  const from = dates[0]!
  const to = dates[dates.length - 1]!
  const holidays = await loadHolidayDates(tx, cycle.legal_entity_id, from, to)
  const wanted = new Set(dates)
  return applyHolidayCalendar(
    expandCycle({
      anchorDate: cycle.anchor_date,
      cycleLengthDays: cycle.cycle_length_days,
      sequence: cycle.shift_sequence,
      crewOffset: pattern.crew_offset!,
      shifts,
      from,
      to,
    }),
    holidays,
  ).filter((day) => wanted.has(day.date))
}

async function writeDays(tx: Tx, patternId: string, days: readonly GeneratedDay[], overwrite: boolean): Promise<number> {
  if (days.length === 0) return 0
  const conflict = overwrite
    ? `DO UPDATE SET day_kind = EXCLUDED.day_kind, seconds = EXCLUDED.seconds,
                     shift_type_id = EXCLUDED.shift_type_id, boundary_split = EXCLUDED.boundary_split,
                     boundary_role = EXCLUDED.boundary_role
        WHERE pattern_day.day_kind IS DISTINCT FROM EXCLUDED.day_kind
           OR pattern_day.seconds IS DISTINCT FROM EXCLUDED.seconds
           OR pattern_day.shift_type_id IS DISTINCT FROM EXCLUDED.shift_type_id
           OR pattern_day.boundary_split IS DISTINCT FROM EXCLUDED.boundary_split
           OR pattern_day.boundary_role IS DISTINCT FROM EXCLUDED.boundary_role`
    : 'DO NOTHING'
  const { rows } = await tx.query(
    `INSERT INTO pattern_day (roster_pattern_id, date, day_kind, seconds, shift_type_id, boundary_split, boundary_role)
     SELECT $1, d.date::date, d.day_kind, d.seconds::int, d.shift_type_id, d.boundary_split::boolean, d.boundary_role
       FROM jsonb_to_recordset($2::jsonb)
            AS d(date text, day_kind text, seconds int, shift_type_id text, boundary_split boolean, boundary_role text)
     ON CONFLICT (roster_pattern_id, date) ${conflict}
     RETURNING 1`,
    [patternId, JSON.stringify(days)],
  )
  await tx.query(
    `UPDATE roster_pattern
        SET period_start = LEAST(period_start, $2::date), period_end = GREATEST(period_end, $3::date)
      WHERE id = $1 AND (period_start > $2::date OR period_end < $3::date)`,
    [patternId, days[0]!.date, days[days.length - 1]!.date],
  )
  return rows.length
}

/**
 * Fills every date of `[from, to]` (inclusive) the cycle pattern has no row for. Returns the
 * number of days written; 0 for a pattern that is not a cycle pattern.
 */
export async function fillCycleCache(tx: Tx, patternId: string, from: string, to: string): Promise<number> {
  if (to < from) return 0
  const pattern = await readPatternKind(tx, patternId)
  if (!pattern || pattern.period_kind !== 'cycle') return 0
  const dates = await writableDates(tx, patternId, from, to, { onlyMissing: true, lockScope: false })
  if (dates.length === 0) return 0
  return writeDays(tx, patternId, await cycleDays(tx, pattern, dates), false)
}

type CoverageScope = {
  /** Only these contracts' assignments; all when omitted. */
  contractIds?: readonly string[]
  /** Only these patterns' assignments; all when omitted. */
  patternIds?: readonly string[]
  /** Clip every window to `[from, to]` (inclusive) — the classification runner's month. */
  from?: string
  to?: string
  /** Business date the rolling horizon is measured from (specs). */
  asOf?: string
}

/**
 * Fills the cycle cache over every matching assignment's validity window — `[valid_from,
 * valid_to)`, clipped to `[from, to]` when given; an open end with no `to` reaches `cacheHorizon`.
 * Returns the number of days written.
 */
export async function ensureCycleCoverage(tx: Tx, scope: CoverageScope = {}): Promise<number> {
  const horizon = cacheHorizon(scope.asOf)
  const { rows } = await tx.query<{ roster_pattern_id: string; first_day: string; last_day: string }>(
    `SELECT pa.roster_pattern_id,
            to_char(min(GREATEST(pa.valid_from, COALESCE($3::date, pa.valid_from))), 'YYYY-MM-DD') AS first_day,
            to_char(max(LEAST(COALESCE(pa.valid_to - 1, COALESCE($4::date, $5::date)), COALESCE($4::date, 'infinity'::date))), 'YYYY-MM-DD') AS last_day
       FROM pattern_assignment pa
       JOIN roster_pattern rp ON rp.id = pa.roster_pattern_id AND rp.period_kind = 'cycle'
      WHERE ($1::text[] IS NULL OR pa.employment_contract_id = ANY($1::text[]))
        AND ($2::text[] IS NULL OR pa.roster_pattern_id = ANY($2::text[]))
        AND ($3::date IS NULL OR pa.valid_to IS NULL OR pa.valid_to > $3::date)
        AND ($4::date IS NULL OR pa.valid_from <= $4::date)
      GROUP BY pa.roster_pattern_id`,
    [scope.contractIds ?? null, scope.patternIds ?? null, scope.from ?? null, scope.to ?? null, horizon],
  )
  let written = 0
  for (const row of rows) written += await fillCycleCache(tx, row.roster_pattern_id, row.first_day, row.last_day)
  return written
}

/** One pattern a cycle edit re-derived — what `CycleService.update` audits. */
export type CycleSyncResult = {
  roster_pattern_id: string
  code: string
  crew_offset: number | null
  period_kind: string
  /** The re-derived window: the pattern's own `[period_start, period_end]`. */
  from: string
  to: string
  days_changed: number
  /** Dates of the window kept as they were because their month is locked. */
  locked_days_kept: number
}

/**
 * After `cycle_definition` is edited: every unlocked day of the cycle's live patterns is
 * re-derived from the NEW definition — the continuous roster cache (`period_kind = 'cycle'`)
 * AND every shared generated snapshot R-3 shows — so neither disagrees with its source.
 * Locked months (closed or proposed) keep what they had. Returns one entry per pattern
 * whose days actually changed.
 */
export async function refreshCycleCache(tx: Tx, cycleId: string): Promise<CycleSyncResult[]> {
  const { rows } = await tx.query<PatternKindRow & { code: string; period_start: string; period_end: string }>(
    `SELECT id, code, period_kind, generated_from_cycle_id, crew_offset, person_id,
            period_start::text AS period_start, period_end::text AS period_end
       FROM roster_pattern
      WHERE generated_from_cycle_id = $1 AND retired_at IS NULL AND person_id IS NULL
        AND crew_offset IS NOT NULL
      ORDER BY period_kind = 'cycle' DESC, code, period_start, id`,
    [cycleId],
  )
  const results: CycleSyncResult[] = []
  for (const pattern of rows) {
    const snapshot = pattern.period_kind !== 'cycle'
    const dates = await writableDates(tx, pattern.id, pattern.period_start, pattern.period_end, {
      onlyMissing: false,
      lockScope: snapshot,
    })
    if (dates.length === 0) continue
    const changed = await writeDays(tx, pattern.id, await cycleDays(tx, pattern, dates), true)
    if (changed === 0) continue
    results.push({
      roster_pattern_id: pattern.id,
      code: pattern.code,
      crew_offset: pattern.crew_offset,
      period_kind: pattern.period_kind,
      from: pattern.period_start,
      to: pattern.period_end,
      days_changed: changed,
      locked_days_kept: daysBetween(pattern.period_start, pattern.period_end) - dates.length,
    })
  }
  return results
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
}
