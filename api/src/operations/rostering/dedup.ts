import { DOMAIN_ERROR_CODES, DomainError, type DuplicateCandidate } from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { PATTERN_SCOPE_COLUMNS, monthWindow } from './pattern-support.js'

/**
 * FR-ROS-9 — the duplicate finder, spec §2.7.
 *
 * Two patterns in the SAME scope and period whose `pattern_day` rows are identical CELL
 * FOR CELL (`M ≡ MHD4`, `MHD1 ≡ MHD12` in the Maint May 2026 corpus). THE FINDER PROPOSES,
 * IT NEVER MERGES: nothing here writes anything, and `PatternService.markDuplicateOf`
 * (`pattern.service.ts`) is a separate, single-column write a human triggers afterwards.
 *
 * Comparison is over the DAY ROWS, never the monthly total: `MHD7` and `MHD13` both demand
 * 176 h in May and disagree about which two days a man stands on site (one date each,
 * `verification-analysis.md` §11) — a finder that matched on the total would list them as
 * a pair and send one of the two men to work his rest day.
 */

type CandidatePattern = { id: string; code: string; name_ar: string; period_start: string }
type StoredDay = {
  roster_pattern_id: string
  date: string
  day_kind: string
  seconds: number
  shift_type_id: string | null
  boundary_split: boolean
  boundary_role: string | null
}

/** Compare all stored day semantics: equal hours can describe different work windows. */
function daySignature(days: readonly StoredDay[]): string {
  return JSON.stringify(days.map((day) => [
    day.date, day.day_kind, day.seconds, day.shift_type_id, day.boundary_split, day.boundary_role,
  ]))
}

export async function findDuplicateCandidates(
  ctx: ScopeContext,
  query: { site?: string; period: string },
): Promise<DuplicateCandidate[]> {
  if (!query.period) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'يجب تحديد الفترة عند البحث عن الأنماط المكررة',
      messageEn: 'GET /patterns/duplicates requires `period`',
      details: {},
    })
  }
  const { start, end } = monthWindow(query.period)

  // The pool the finder walks: every pattern whose period_start…period_end (inclusive)
  // overlaps the queried month — the same rule `PatternService.list` lists by, so R-3's
  // drawer can only propose pairs R-3's table shows. The pool is a pre-filter only: the
  // signature below carries every day's DATE, so two patterns pair only when they cover
  // the same dates. `site` narrows like the list's own filter; the MANDATORY predicate is
  // `scoped()`'s legal_entity clause, exactly as every other operations read applies it.
  const patternsQuery = scoped(
    {
      text: `SELECT rp.id, rp.code, rp.name_ar, rp.period_start::text AS period_start
               FROM roster_pattern rp
              WHERE rp.period_start < $2::date AND rp.period_end >= $1::date
                AND rp.retired_at IS NULL
                AND ($3::text IS NULL OR rp.scope_site_id = $3)`,
      values: [start, end, query.site ?? null],
    },
    ctx,
    PATTERN_SCOPE_COLUMNS,
  )
  const { rows: patterns } = await appPool().query<CandidatePattern>(patternsQuery.text, patternsQuery.values)
  // Fewer than two candidates: nothing can be a duplicate OF anything.
  if (patterns.length < 2) return []

  const ids = patterns.map((pattern) => pattern.id)
  const { rows: dayRows } = await appPool().query<StoredDay>(
    `SELECT roster_pattern_id, date::text AS date, day_kind, seconds,
            shift_type_id, boundary_split, boundary_role
       FROM pattern_day
      WHERE roster_pattern_id = ANY($1::text[])
      ORDER BY roster_pattern_id, date`,
    [ids],
  )
  const daysByPattern = new Map<string, StoredDay[]>()
  for (const row of dayRows) {
    const days = daysByPattern.get(row.roster_pattern_id) ?? []
    days.push(row)
    daysByPattern.set(row.roster_pattern_id, days)
  }
  const signatureByPattern = new Map(
    [...daysByPattern.entries()].map(([id, days]) => [id, daySignature(days)]),
  )

  // `assignment_count` — what a merge would have to rewrite, per the row's OWN pattern id.
  const { rows: assignmentRows } = await appPool().query<{ roster_pattern_id: string; count: number }>(
    `SELECT roster_pattern_id, count(*)::int AS count
       FROM pattern_assignment
      WHERE roster_pattern_id = ANY($1::text[])
      GROUP BY roster_pattern_id`,
    [ids],
  )
  const assignmentCountOf = new Map(assignmentRows.map((row) => [row.roster_pattern_id, row.count]))
  const codeOf = new Map(patterns.map((pattern) => [pattern.id, pattern.code]))
  const patternOf = new Map(patterns.map((pattern) => [pattern.id, pattern]))

  const results: DuplicateCandidate[] = []
  for (let i = 0; i < patterns.length; i += 1) {
    for (let j = i + 1; j < patterns.length; j += 1) {
      const left = patterns[i]!
      const right = patterns[j]!
      const leftDays = daysByPattern.get(left.id) ?? []
      const rightDays = daysByPattern.get(right.id) ?? []
      // An empty pattern is not evidence of a duplicate of another empty pattern.
      if (leftDays.length === 0 || rightDays.length === 0) continue
      if (signatureByPattern.get(left.id) !== signatureByPattern.get(right.id)) continue

      // Direction is a presentation choice (FR-ROS-9 leaves it to the finder): the
      // lexicographically later id — created after, per `fixtureId`'s own ordering — is
      // reported as the duplicate OF the earlier one.
      const [duplicate, original] = left.id < right.id ? [right, left] : [left, right]
      results.push({
        roster_pattern_id: duplicate.id,
        code: codeOf.get(duplicate.id) ?? '',
        pattern_name_ar: patternOf.get(duplicate.id)?.name_ar ?? '',
        duplicate_of_pattern_id: original.id,
        duplicate_of_code: codeOf.get(original.id) ?? '',
        duplicate_of_pattern_name_ar: patternOf.get(original.id)?.name_ar ?? '',
        period_start: duplicate.period_start,
        day_count: daysByPattern.get(duplicate.id)?.length ?? 0,
        assignment_count: assignmentCountOf.get(duplicate.id) ?? 0,
      })
    }
  }
  return results.toSorted(
    (a, b) =>
      a.roster_pattern_id.localeCompare(b.roster_pattern_id) ||
      a.duplicate_of_pattern_id.localeCompare(b.duplicate_of_pattern_id),
  )
}
