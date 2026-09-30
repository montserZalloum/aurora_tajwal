import type { GenerateSummary } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import { inTransaction } from '../../../platform/db/tx.js'
import { UlidRowIds, type RowIdSource } from '../row-ids.js'
import type { ShiftWindow } from './boundary.js'
import { applyHolidayCalendar, expandCycle, type CycleSegmentInput, type GeneratedDay } from './cycle.js'
import { drainRefreshQueue } from '../projections/drain.js'
import { lockedDatesOf } from './cycle-cache.js'

/**
 * `POST /cycles/{id}/generate` — the DB orchestration around `generator/cycle.ts`'s pure
 * expansion: read the cycle and its shift types, expand one `roster_pattern` per crew
 * offset, upsert its `pattern_day` rows SET-ORIENTED (spec §7's < 3 s budget for the
 * 403-day, eight-crew plan rules out one INSERT per day), and return the summary R-2's
 * dialog is the point of the endpoint (CONVENTIONS §4).
 *
 * Idempotence (PD-61, gate.md's `generate-idempotent.spec.ts`) rests on two things:
 *
 *   - identity is `(legal_entity, site, department, code, period_kind, period_start)`
 *     (migration 0202's fix for PD-84) — regenerating the SAME request finds the SAME
 *     `roster_pattern` row rather than making a twin of it.
 *   - the `pattern_day` upsert is `ON CONFLICT ... DO UPDATE ... WHERE <a column actually
 *     differs>`, so a cell that did not change is not written and its `xmin` does not move
 *     — spec §2.1's «the pattern rows are COMPARED, not replaced», checked at the storage
 *     level and not merely at the values.
 *
 * A bumped `generator_version` cannot reuse the identity slot: `roster_pattern_identity_
 * live` is UNIQUE on that tuple `WHERE retired_at IS NULL`, so the OLD row is retired (its
 * `pattern_day` rows are never touched — "retired" is a fact about the `roster_pattern`
 * row alone) and a NEW row is inserted under the same identity. Nothing here ever deletes
 * a row (INV-10; there is no DELETE grant on either table to even attempt it with).
 */

/** Stamped on every pattern this generator produces. Bump it and the old plan is kept, not edited. */
export const GENERATOR_VERSION = 1

export type GeneratePatternsRequest = {
  cycleId: string
  from: string
  to: string
  periodKind: 'yearly_plan' | 'monthly_slice' | 'date_range'
  crewOffsets: readonly number[]
  patternCodes: readonly string[]
  /** Internal escape hatch for staging a version bump; the HTTP contract has no field for it. */
  generatorVersion?: number
  /**
   * Where new `roster_pattern` ids come from. Omitted everywhere except `pnpm db:seed`,
   * which passes a derived source so a from-scratch re-seed reproduces every id (PD-100).
   */
  ids?: RowIdSource
}

/**
 * What one crew offset of a generation did — `CycleService.generate` audits it (one event per
 * pattern that changed). Not part of the HTTP summary.
 */
export type GenerationRecord = {
  roster_pattern_id: string
  code: string
  crew_offset: number
  /** `create` = a new row (first generation, or the replacement of a version-bumped one). */
  mode: 'create' | 'regenerate'
  /** The row a version bump retired in favour of this one. */
  retired_pattern_id: string | null
  /** The pattern's recorded range before this call (regenerate only). */
  before: { period_start: string; period_end: string } | null
  days_written: number
  /** Dates of the requested range kept as they were because their month is locked. */
  locked_days_kept: number
  /** False when the call changed nothing on this pattern. */
  changed: boolean
}

export type CycleRow = {
  id: string
  legal_entity_id: string
  scope_site_id: string
  scope_department_id: string | null
  code: string
  name_ar: string
  cycle_length_days: number
  anchor_date: string
  shift_sequence: CycleSegmentInput[]
}

export async function loadCycle(tx: Tx, cycleId: string): Promise<CycleRow> {
  const { rows } = await tx.query<CycleRow>(
    `SELECT id, legal_entity_id, scope_site_id, scope_department_id, code, name_ar,
            cycle_length_days, anchor_date::text AS anchor_date, shift_sequence
       FROM cycle_definition
      WHERE id = $1`,
    [cycleId],
  )
  const cycle = rows[0]
  if (!cycle) throw new Error(`cycle_definition ${cycleId} does not exist`)
  return cycle
}

export async function loadShifts(tx: Tx, sequence: readonly CycleSegmentInput[]): Promise<Map<string, ShiftWindow>> {
  const ids = [...new Set(sequence.map((segment) => segment.shift_type_id).filter((id): id is string => id !== null))]
  if (ids.length === 0) return new Map()
  const { rows } = await tx.query<
    { id: string; window_start: string; window_end: string; handover_moment: string | null; nominal_seconds: number }
  >(
    `SELECT id, window_start::text AS window_start, window_end::text AS window_end,
            handover_moment::text AS handover_moment, nominal_seconds
       FROM shift_type
      WHERE id = ANY($1::text[])`,
    [ids],
  )
  const shifts = new Map<string, ShiftWindow>()
  for (const row of rows) {
    shifts.set(row.id, {
      window_start: row.window_start,
      window_end: row.window_end,
      handover_moment: row.handover_moment,
      nominal_seconds: row.nominal_seconds,
    })
  }
  for (const id of ids) {
    if (!shifts.has(id)) throw new Error(`shift_type ${id} referenced by the cycle does not exist`)
  }
  return shifts
}

/**
 * spec §2.1's last pseudocode line, and the DB half `cycle.ts#applyHolidayCalendar` (the
 * pure half) needs: every non-archived holiday date in `[from, to]` for `legalEntityId`,
 * ONE query for the whole range regardless of how many crew offsets are being generated in
 * this call — never per day, never per crew.
 *
 * `archived_at IS NULL` is the whole of "archived holidays must not convert anything"
 * (`INV-10`, `holiday.service.ts#archive`): an archived row simply is not in the set.
 */
export async function loadHolidayDates(tx: Tx, legalEntityId: string, from: string, to: string): Promise<Set<string>> {
  const { rows } = await tx.query<{ date: string }>(
    `SELECT to_char(h.date, 'YYYY-MM-DD') AS date
       FROM holiday h
       JOIN holiday_calendar hc ON hc.id = h.calendar_id
      WHERE hc.legal_entity_id = $1
        AND h.archived_at IS NULL
        AND h.date BETWEEN $2::date AND $3::date`,
    [legalEntityId, from, to],
  )
  return new Set(rows.map((row) => row.date))
}

type ExistingPattern = { id: string; generator_version: number | null; period_start: string; period_end: string }

async function findLivePattern(
  tx: Tx,
  cycle: CycleRow,
  code: string,
  periodKind: string,
  periodStart: string,
): Promise<ExistingPattern | undefined> {
  const { rows } = await tx.query<ExistingPattern>(
    `SELECT id, generator_version, period_start::text AS period_start, period_end::text AS period_end
       FROM roster_pattern
      WHERE legal_entity_id = $1
        AND scope_site_id = $2
        AND COALESCE(scope_department_id, '') = COALESCE($3, '')
        AND code = $4
        AND period_kind = $5
        AND period_start = $6::date
        AND retired_at IS NULL`,
    [cycle.legal_entity_id, cycle.scope_site_id, cycle.scope_department_id, code, periodKind, periodStart],
  )
  return rows[0]
}

/**
 * Inserts a fresh `roster_pattern` row — a plain create, or the replacement for a row this
 * same call just retired under a bumped `generator_version`.
 */
async function insertPattern(
  tx: Tx,
  cycle: CycleRow,
  args: { code: string; periodKind: string; periodStart: string; periodEnd: string; crewOffset: number; generatorVersion: number },
  ids: RowIdSource,
): Promise<string> {
  // The key is the pattern's own BR-14 identity plus the generator version that produced
  // it — the same tuple `findLivePattern` looks it up by, extended by the one column a
  // bumped version retires the old row over. A derived source therefore reproduces the id
  // a from-scratch re-seed had before (PD-100); `UlidRowIds` ignores it.
  const id = ids.newId(
    'roster_pattern',
    [
      cycle.legal_entity_id,
      cycle.scope_site_id,
      cycle.scope_department_id ?? '',
      args.code,
      args.periodKind,
      args.periodStart,
      String(args.generatorVersion),
    ].join(':'),
  )
  await tx.query(
    `INSERT INTO roster_pattern
       (id, legal_entity_id, scope_site_id, scope_department_id, code, name_ar,
        period_kind, period_start, period_end, generated_from_cycle_id, generator_version,
        crew_offset, created_by, last_generated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, $11, $12, 'generator', now())`,
    [
      id,
      cycle.legal_entity_id,
      cycle.scope_site_id,
      cycle.scope_department_id,
      args.code,
      `${cycle.name_ar} — ${args.code}`,
      args.periodKind,
      args.periodStart,
      args.periodEnd,
      cycle.id,
      args.generatorVersion,
      args.crewOffset,
    ],
  )
  return id
}

/**
 * The set-oriented upsert. One statement per pattern regardless of range length — a
 * 403-day plan is one INSERT, not 403 — and the `WHERE` clause on the `DO UPDATE` is what
 * makes an unchanged cell invisible to `xmin`: Postgres skips the update (and the
 * `RETURNING` row) entirely when every compared column already matches.
 *
 * Returns how many rows were actually inserted or meaningfully updated — the count
 * `unchanged` is built from.
 */
async function upsertPatternDays(tx: Tx, rosterPatternId: string, days: readonly GeneratedDay[]): Promise<number> {
  if (days.length === 0) return 0
  const { rows } = await tx.query(
    `INSERT INTO pattern_day (roster_pattern_id, date, day_kind, seconds, shift_type_id, boundary_split, boundary_role)
     SELECT $1, d.date::date, d.day_kind, d.seconds::int, d.shift_type_id, d.boundary_split::boolean, d.boundary_role
       FROM jsonb_to_recordset($2::jsonb)
            AS d(date text, day_kind text, seconds int, shift_type_id text, boundary_split boolean, boundary_role text)
     ON CONFLICT (roster_pattern_id, date) DO UPDATE
        SET day_kind = EXCLUDED.day_kind,
            seconds = EXCLUDED.seconds,
            shift_type_id = EXCLUDED.shift_type_id,
            boundary_split = EXCLUDED.boundary_split,
            boundary_role = EXCLUDED.boundary_role
      WHERE pattern_day.day_kind IS DISTINCT FROM EXCLUDED.day_kind
         OR pattern_day.seconds IS DISTINCT FROM EXCLUDED.seconds
         OR pattern_day.shift_type_id IS DISTINCT FROM EXCLUDED.shift_type_id
         OR pattern_day.boundary_split IS DISTINCT FROM EXCLUDED.boundary_split
         OR pattern_day.boundary_role IS DISTINCT FROM EXCLUDED.boundary_role
     RETURNING 1`,
    [
      rosterPatternId,
      JSON.stringify(
        days.map((day) => ({
          date: day.date,
          day_kind: day.day_kind,
          seconds: day.seconds,
          shift_type_id: day.shift_type_id,
          boundary_split: day.boundary_split,
          boundary_role: day.boundary_role,
        })),
      ),
    ],
  )
  return rows.length
}

type Summary = GenerateSummary['patterns'][number]

/** `days` with every date NOT in `written` replaced by the row the pattern already holds for it. */
async function withStoredDays(
  tx: Tx,
  rosterPatternId: string,
  days: readonly GeneratedDay[],
  written: readonly GeneratedDay[],
): Promise<GeneratedDay[]> {
  const fresh = new Set(written.map((day) => day.date))
  const kept = days.filter((day) => !fresh.has(day.date)).map((day) => day.date)
  const { rows } = await tx.query<GeneratedDay>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, day_kind, seconds, shift_type_id, boundary_split, boundary_role
       FROM pattern_day
      WHERE roster_pattern_id = $1 AND to_char(date, 'YYYY-MM-DD') = ANY($2::text[])`,
    [rosterPatternId, kept],
  )
  const stored = new Map(rows.map((row) => [row.date, row]))
  return days.map((day) => (fresh.has(day.date) ? day : stored.get(day.date) ?? day))
}

/**
 * The summary is an account of the days that were just written, computed from the SAME
 * in-memory vector the upsert above wrote — not a second query that happens to sit beside
 * it, which is what `b3-phosphate-403-day-plan.spec.ts` checks by comparing the summary
 * against the rows read back independently.
 */
function summarize(rosterPatternId: string, code: string, crewOffset: number, days: readonly GeneratedDay[]): Omit<Summary, 'mode'> {
  const months = new Map<string, { required_seconds: number; roster_seconds: number }>()
  let workDays = 0
  let restDays = 0
  let boundarySplitDays = 0
  let totalSeconds = 0

  for (const day of days) {
    const period = day.date.slice(0, 7)
    const bucket = months.get(period) ?? { required_seconds: 0, roster_seconds: 0 }
    if (day.day_kind === 'work') {
      workDays += 1
      bucket.required_seconds += day.seconds
      bucket.roster_seconds += day.seconds
    } else if (day.day_kind === 'public_holiday') {
      bucket.roster_seconds += day.seconds
    } else {
      restDays += 1
    }
    months.set(period, bucket)
    if (day.boundary_split) boundarySplitDays += 1
    totalSeconds += day.seconds
  }

  return {
    roster_pattern_id: rosterPatternId,
    code,
    crew_offset: crewOffset,
    months: [...months.entries()]
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([period, totals]) => ({ period, ...totals })),
    work_days: workDays,
    rest_days: restDays,
    boundary_split_days: boundarySplitDays,
    total_seconds: totalSeconds,
  }
}

/** `generateFromCycle` (`operations/rostering/index.ts`) and `CycleService.generate` both call this. */
export async function generatePatternsFromCycle(
  request: GeneratePatternsRequest,
): Promise<GenerateSummary & { records: GenerationRecord[] }> {
  return inTransaction(async (tx) => {
    const ids = request.ids ?? UlidRowIds
    const cycle = await loadCycle(tx, request.cycleId)
    const shifts = await loadShifts(tx, cycle.shift_sequence)
    const generatorVersion = request.generatorVersion ?? GENERATOR_VERSION
    // One query for the whole range, shared by every crew offset below — not per day, not
    // per crew (spec §2.1's last pseudocode line; PD-66).
    const holidayDates = await loadHolidayDates(tx, cycle.legal_entity_id, request.from, request.to)

    let unchanged = true
    // True the moment ANY crew this call writes reuses an EXISTING pattern id — the only
    // shape that can possibly have a live `pattern_assignment` pointing at it yet, and
    // therefore the only shape whose `pattern_day` upsert below could enqueue anything
    // `rostering_enqueue_from_pattern_day` (0201) would find a contract for. A pattern this
    // call just `insertPattern()`-ed (a fresh id, `created = true` below — first-ever
    // generation OR the fresh row a generator_version bump replaces its retired
    // predecessor with) cannot be assigned to anybody: nothing could have referenced an id
    // that did not exist before this transaction. Tracked so the drain after the loop is
    // skipped when it is PROVABLY a no-op rather than merely usually one.
    //
    // RE-MEASURED after migration 0205 gave the queue a `consumed_at` status column
    // (`drainRefreshQueue`'s own header has the full story): with it, a drain no longer
    // re-reads rows it already served, so an UNCONDITIONAL call here was tried again on the
    // theory that the cause of the original 32,605 ms failure — an ~11,400-row backlog
    // re-read on every drain, forever — was gone. It measured 4,151 ms against this test's
    // 3,000 ms budget, still over: `consumed_at` bounds the cost of that backlog to being
    // paid ONCE, and this generator test is the FIRST call in `pnpm -C api perf` to reach
    // any `drainRefreshQueue` call site after the 456-contract cohort fixture seeds it (the
    // recompute case ahead of it in the same perf file calls `refreshRosteringProjection`
    // directly and never touches the queue), so it is the one that pays the one-time toll.
    // The guard below stays for that reason — kept on a
    // measurement taken after the fix, not before it — and can be dropped once something
    // in the ordinary request flow (not this file) has already drained that backlog before
    // this path runs, or once a smaller fallback window in `rostering_enqueue_from_
    // assignment` (a migration, out of scope here) stops one 456-row open-ended seed from
    // producing 25 months of queue rows per contract in the first place.
    let mayHaveDirtiedLiveAssignments = false
    const patterns: Summary[] = []
    const records: GenerationRecord[] = []

    for (const [index, crewOffset] of request.crewOffsets.entries()) {
      const code = request.patternCodes[index]
      if (code === undefined) throw new Error('pattern_codes must have one entry per crew_offsets entry')

      let days = applyHolidayCalendar(
        expandCycle({
          anchorDate: cycle.anchor_date,
          cycleLengthDays: cycle.cycle_length_days,
          sequence: cycle.shift_sequence,
          crewOffset,
          shifts,
          from: request.from,
          to: request.to,
        }),
        holidayDates,
      )

      const existing = await findLivePattern(tx, cycle, code, request.periodKind, request.from)

      let patternId: string
      let created = false
      let written = days
      let lockedDays = 0
      if (existing && existing.generator_version === generatorVersion) {
        patternId = existing.id
        mayHaveDirtiedLiveAssignments = true
        // PD-628: a regeneration never rewrites a locked (closed / close-proposed) month's day.
        const locked = await lockedDatesOf(tx, patternId, request.from, request.to)
        if (locked.size > 0) {
          lockedDays = locked.size
          written = days.filter((day) => !locked.has(day.date))
        }
      } else {
        if (existing) {
          // A bumped generator_version cannot share the live identity slot (migration
          // 0202's unique index). The superseded row is RETIRED, never rewritten or
          // deleted — its pattern_day rows are not touched by this call at all.
          await tx.query('UPDATE roster_pattern SET retired_at = now() WHERE id = $1', [existing.id])
        }
        patternId = await insertPattern(
          tx,
          cycle,
          {
            code,
            periodKind: request.periodKind,
            periodStart: request.from,
            periodEnd: request.to,
            crewOffset,
            generatorVersion,
          },
          ids,
        )
        created = true
      }

      const touchedDays = await upsertPatternDays(tx, patternId, written)
      // A longer range under the same identity (same code, type and start) extends the
      // snapshot's recorded end; a shorter one keeps it — its later days stay (INV-10: nothing
      // is deleted), so the recorded range still covers every day the pattern has.
      const extended =
        !created && existing !== undefined && request.to > existing.period_end
          ? (await tx.query('UPDATE roster_pattern SET period_end = $2::date WHERE id = $1', [patternId, request.to])).rowCount ?? 0
          : 0
      const changed = created || touchedDays > 0 || extended > 0
      if (changed) unchanged = false
      if (changed && !created) {
        await tx.query('UPDATE roster_pattern SET last_generated_at = now() WHERE id = $1', [patternId])
      }
      records.push({
        roster_pattern_id: patternId,
        code,
        crew_offset: crewOffset,
        mode: created ? 'create' : 'regenerate',
        retired_pattern_id: created && existing ? existing.id : null,
        before: created || !existing ? null : { period_start: existing.period_start, period_end: existing.period_end },
        days_written: touchedDays,
        locked_days_kept: lockedDays,
        changed,
      })

      // The summary accounts for the range as it now stands: a locked date reads the day it kept.
      if (lockedDays > 0) days = await withStoredDays(tx, patternId, days, written)

      patterns.push({ ...summarize(patternId, code, crewOffset, days), mode: created ? 'create' : 'regenerate' })
    }

    // spec §2.1's own pseudocode applies the holiday calendar as it generates, so a
    // regeneration of a pattern that already has live assignments dirties `pattern_day`
    // for those contracts' months exactly like a hand-edited holiday does (0201's
    // `rostering_enqueue_from_pattern_day`) — drain on this same tx before returning, but
    // only when this call could actually have caused that (see the flag's own comment
    // above, and its re-measurement note). `drainRefreshQueue` reads and refreshes every
    // OUTSTANDING pair, not only this call's own (see its header) — correct, because a
    // re-dirtied pair the queue already knew about must still be caught — but that also
    // means calling it after a purely first-generation run (every `pnpm db:seed`
    // invocation; this file's own perf gate) would still pay, once, to recompute whatever
    // backlog is sitting outstanding in the table for no reason connected to this call.
    if (mayHaveDirtiedLiveAssignments) await drainRefreshQueue(tx)

    return { cycle_id: request.cycleId, generator_version: generatorVersion, patterns, unchanged, records }
  })
}
