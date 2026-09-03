import type { PatternRow } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import { inTransaction } from '../../../platform/db/tx.js'
import { UlidRowIds, type RowIdSource } from '../row-ids.js'
import type { GeneratedDay } from './cycle.js'

/**
 * `POST /patterns/{id}/slices` (spec §2.1: "monthly slices are cut from it; BOTH ARE
 * PATTERNS with BR-14 identity"). A yearly plan holds all 403 `pattern_day` rows; a
 * monthly slice is a SEPARATE `roster_pattern` row — `period_kind = 'monthly_slice'`,
 * `sliced_from_pattern_id` pointing back at the yearly plan — carrying a COPY of that
 * month's days, so "A1 in July" and "A1 in October" are different rows with different
 * المطلوب (PD-84: `period_kind` is part of the identity index precisely so a yearly plan
 * and its own January slice, which share `period_start`, can both be called A1).
 *
 * Idempotent and set-oriented for the same reasons `generator/yearly-plan.ts` is: cutting
 * the same month twice finds the slice already there and compares its days rather than
 * replacing them, and a year's worth of slices is one batched write per month, not one
 * `INSERT` per day (spec §7's < 1 s budget for a year of slices from one yearly plan).
 */

type YearlyPatternRow = {
  id: string
  legal_entity_id: string
  scope_site_id: string
  scope_department_id: string | null
  code: string
  name_ar: string
  name_en: string | null
  generated_from_cycle_id: string | null
  generator_version: number | null
  crew_offset: number | null
  person_id: string | null
}

async function loadYearlyPattern(tx: Tx, patternId: string): Promise<YearlyPatternRow> {
  const { rows } = await tx.query<YearlyPatternRow>(
    `SELECT id, legal_entity_id, scope_site_id, scope_department_id, code, name_ar, name_en,
            generated_from_cycle_id, generator_version, crew_offset, person_id
       FROM roster_pattern
      WHERE id = $1`,
    [patternId],
  )
  const row = rows[0]
  if (!row) throw new Error(`roster_pattern ${patternId} does not exist`)
  return row
}

/** The last calendar day of `yyyy-MM`, as a `yyyy-MM-dd` string — pure calendar math. */
function lastDayOfMonth(period: string): string {
  const [year, month] = period.split('-').map(Number)
  const y = year ?? 2026
  const m = month ?? 1
  // Day 0 of the FOLLOWING month is the last day of THIS one.
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${period}-${String(last).padStart(2, '0')}`
}

async function daysOfMonth(tx: Tx, yearlyId: string, from: string, to: string): Promise<GeneratedDay[]> {
  const { rows } = await tx.query<GeneratedDay>(
    `SELECT date::text AS date, day_kind, seconds, shift_type_id, boundary_split, boundary_role
       FROM pattern_day
      WHERE roster_pattern_id = $1 AND date >= $2::date AND date <= $3::date
      ORDER BY date`,
    [yearlyId, from, to],
  )
  return rows
}

async function findLiveSlice(tx: Tx, yearly: YearlyPatternRow, periodStart: string): Promise<string | undefined> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id
       FROM roster_pattern
      WHERE legal_entity_id = $1
        AND scope_site_id = $2
        AND COALESCE(scope_department_id, '') = COALESCE($3, '')
        AND code = $4
        AND period_kind = 'monthly_slice'
        AND period_start = $5::date
        AND retired_at IS NULL`,
    [yearly.legal_entity_id, yearly.scope_site_id, yearly.scope_department_id, yearly.code, periodStart],
  )
  return rows[0]?.id
}

async function insertSlice(
  tx: Tx,
  yearly: YearlyPatternRow,
  periodStart: string,
  periodEnd: string,
  ids: RowIdSource,
): Promise<string> {
  // The key is the slice's own BR-14 identity — the tuple `findLiveSlice` looks it up by —
  // so a derived source reproduces the id a from-scratch re-seed had before (PD-100).
  const id = ids.newId(
    'roster_pattern',
    [
      yearly.legal_entity_id,
      yearly.scope_site_id,
      yearly.scope_department_id ?? '',
      yearly.code,
      'monthly_slice',
      periodStart,
    ].join(':'),
  )
  await tx.query(
    `INSERT INTO roster_pattern
       (id, legal_entity_id, scope_site_id, scope_department_id, code, name_ar, name_en,
        period_kind, period_start, period_end, generated_from_cycle_id, generator_version,
        crew_offset, sliced_from_pattern_id, person_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'monthly_slice', $8::date, $9::date, $10, $11, $12, $13, $14, 'generator')`,
    [
      id,
      yearly.legal_entity_id,
      yearly.scope_site_id,
      yearly.scope_department_id,
      yearly.code,
      yearly.name_ar,
      yearly.name_en,
      periodStart,
      periodEnd,
      yearly.generated_from_cycle_id,
      yearly.generator_version,
      yearly.crew_offset,
      yearly.id,
      yearly.person_id,
    ],
  )
  return id
}

/** Same shape as `generator/yearly-plan.ts`'s own upsert — set-oriented, comparison not replacement. */
async function upsertDays(tx: Tx, rosterPatternId: string, days: readonly GeneratedDay[]): Promise<void> {
  if (days.length === 0) return
  await tx.query(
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
         OR pattern_day.boundary_role IS DISTINCT FROM EXCLUDED.boundary_role`,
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
}

async function readSliceRow(tx: Tx, id: string): Promise<PatternRow> {
  const { rows } = await tx.query<PatternRow & { period_seconds: string | number }>(
    `SELECT p.id, p.legal_entity_id, p.scope_site_id, p.scope_department_id, p.code,
            p.name_ar, p.name_en, p.period_kind,
            p.period_start::text AS period_start, p.period_end::text AS period_end,
            p.generated_from_cycle_id, p.generator_version, p.crew_offset,
            p.sliced_from_pattern_id, p.authored, p.person_id, p.dedup_of_pattern_id,
            p.retired_at::text AS retired_at, p.created_by, p.created_at::text AS created_at,
            COALESCE(sum(d.seconds), 0)::int AS period_seconds,
            count(*) FILTER (WHERE d.day_kind = 'work')::int AS work_days,
            count(*) FILTER (WHERE d.day_kind = 'rest')::int AS rest_days,
            count(*) FILTER (WHERE d.boundary_split)::int AS boundary_split_days
       FROM roster_pattern p
       LEFT JOIN pattern_day d ON d.roster_pattern_id = p.id
      WHERE p.id = $1
      GROUP BY p.id`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`roster_pattern ${id} does not exist`)
  return { ...row, period_seconds: Number(row.period_seconds) }
}

/** `index.ts`'s `sliceYearlyPlan` and `pattern-slice.controller.ts` both call this. */
export async function sliceYearlyPlanFromPattern(request: {
  patternId: string
  months: readonly string[]
  /**
   * Where new slice ids come from. Omitted everywhere except `pnpm db:seed`, which passes a
   * derived source so a from-scratch re-seed reproduces every id (PD-100).
   */
  ids?: RowIdSource
}): Promise<PatternRow[]> {
  return inTransaction(async (tx) => {
    const ids = request.ids ?? UlidRowIds
    const yearly = await loadYearlyPattern(tx, request.patternId)
    const results: PatternRow[] = []

    for (const month of request.months) {
      const periodStart = `${month}-01`
      const periodEnd = lastDayOfMonth(month)
      const days = await daysOfMonth(tx, yearly.id, periodStart, periodEnd)

      let sliceId = await findLiveSlice(tx, yearly, periodStart)
      sliceId ??= await insertSlice(tx, yearly, periodStart, periodEnd, ids)

      await upsertDays(tx, sliceId, days)
      results.push(await readSliceRow(tx, sliceId))
    }

    return results
  })
}
