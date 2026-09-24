import type { VarianceQuery, VarianceRow } from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import type { Tx } from '../../platform/db/tx.js'
import {
  ASSIGNMENT_SCOPE_COLUMNS,
  DECLARATION_SCOPE_COLUMNS,
  dutyHours,
  periodBounds,
} from './declaration-support.js'
import type { ListResult } from './index.js'

/**
 * `GET /roster-variance` (BR-24, FR-ROS-8, FR-ROS-9; spec §2.7). Kept apart from
 * `declaration.service.ts` because it reads TWO tables neither the declaration nor the
 * pattern module otherwise touches together — `client_roster_declaration` for what the
 * client bought and `pattern_assignment` + `pattern_day` for what payroll actually
 * staffed — and folding the walk into the service file would bury the one thing this
 * file exists to keep visible: THE TWO SIDES NEVER FEED EACH OTHER.
 *
 * `declared_heads` / `declared_seconds` come from the declaration rows alone.
 * `employed_heads` / `roster_seconds` come from the dated assignment segments alone,
 * summed the same way `roster_hours` will (`roster_seconds` is PH-INCLUSIVE — spec §1.5,
 * PRD-INV-22 — because `pattern_day_rest_is_empty` already makes a rest day's `seconds`
 * zero, so summing every covered day's `seconds` IS the walk, with no `day_kind` filter
 * needed). Mapping a declared code onto a pattern (`declaration.service.ts#setMapping`)
 * touches `client_roster_declaration.mapped_pattern_id` and nothing this file reads for
 * the totals — the gap is the margin, not a discrepancy this report may close (BR-24).
 *
 * There is no `priced` field here and there never will be in this file: pricing and the
 * coverage-commitment report are phase 7 (`B-4`, third meeting §4.5).
 */

type Queryable = Pick<Tx, 'query'>

type DeclaredDbRow = {
  department_id: string
  declared_shift_code: string
  duty_string: string | null
  declared_headcount: number
  mapped_pattern_id: string | null
}

type EmployedDbRow = {
  department_id: string
  employed_heads: string
  roster_seconds: string
}

type DeclaredAggregate = { heads: number; seconds: number; unmapped: string[] }
type EmployedAggregate = { heads: number; seconds: number }

const EMPTY_DECLARED: DeclaredAggregate = { heads: 0, seconds: 0, unmapped: [] }
const EMPTY_EMPLOYED: EmployedAggregate = { heads: 0, seconds: 0 }

/**
 * The org scope a variance read is narrowed to, applied to BOTH sides alike. A department
 * belongs to exactly one site and a site to exactly one client (migration 0101), so the
 * client and site filters are a predicate on `department_id` and nothing else — the two
 * sides share it, and neither can be narrowed while the other still reads the whole estate.
 */
function orgScopeConditions(column: string, query: VarianceQuery, values: unknown[]): string[] {
  const conditions: string[] = []
  if (query.department !== undefined) {
    values.push(query.department)
    conditions.push(`${column} = $${values.length}`)
  }
  if (query.site !== undefined) {
    values.push(query.site)
    conditions.push(`${column} IN (SELECT d.id FROM department d WHERE d.site_id = $${values.length})`)
  }
  if (query.client !== undefined) {
    values.push(query.client)
    conditions.push(
      `${column} IN (SELECT d.id FROM department d JOIN site s ON s.id = d.site_id WHERE s.client_id = $${values.length})`,
    )
  }
  return conditions
}

/** The client's own side: declared heads, declared seconds and the codes nobody mapped. */
async function declaredAggregatesByDepartment(
  queryable: Queryable,
  ctx: ScopeContext,
  query: VarianceQuery,
  days: number,
): Promise<Map<string, DeclaredAggregate>> {
  const values: unknown[] = [query.period]
  const conditions: string[] = ['cd.period = $1', ...orgScopeConditions('cd.department_id', query, values)]
  if (query.contract !== undefined) {
    values.push(query.contract)
    conditions.push(`cd.commercial_contract_id = $${values.length}`)
  }

  const base = {
    text: `SELECT cd.department_id, cd.declared_shift_code, cd.duty_string,
                  cd.declared_headcount, cd.mapped_pattern_id
             FROM client_roster_declaration cd
            WHERE ${conditions.join(' AND ')}`,
    values,
  }
  const scopedQuery = scoped(base, ctx, DECLARATION_SCOPE_COLUMNS)
  const { rows } = await queryable.query<DeclaredDbRow>(scopedQuery.text, scopedQuery.values)

  const byDepartment = new Map<string, DeclaredAggregate>()
  for (const row of rows) {
    const aggregate = byDepartment.get(row.department_id) ?? { heads: 0, seconds: 0, unmapped: [] }
    aggregate.heads += row.declared_headcount
    aggregate.seconds += row.declared_headcount * dutyHours(row.duty_string) * 3600 * days
    if (row.mapped_pattern_id === null) aggregate.unmapped.push(row.declared_shift_code)
    byDepartment.set(row.department_id, aggregate)
  }
  for (const aggregate of byDepartment.values()) aggregate.unmapped.sort()
  return byDepartment
}

/**
 * Payroll's own side: employed heads (contracts with a segment in the period — never a
 * count of the segments themselves) and roster seconds (Σ of `pattern_day.seconds` over
 * every date each segment actually covered, joined day by day so a date covered by NO
 * segment contributes nothing and a date split across two segments is never double-paid).
 */
async function employedAggregatesByDepartment(
  queryable: Queryable,
  ctx: ScopeContext,
  query: VarianceQuery,
  bounds: { start: string; end: string },
): Promise<Map<string, EmployedAggregate>> {
  const values: unknown[] = [bounds.start, bounds.end]
  const conditions: string[] = [
    'pa.department_id IS NOT NULL',
    ...orgScopeConditions('pa.department_id', query, values),
  ]

  const base = {
    text: `WITH days AS (
             SELECT generate_series($1::date, $2::date - INTERVAL '1 day', INTERVAL '1 day')::date AS d
           )
           SELECT pa.department_id,
                  count(DISTINCT pa.employment_contract_id)::text AS employed_heads,
                  COALESCE(sum(pd.seconds), 0)::text AS roster_seconds
             FROM pattern_assignment pa
             JOIN days ON days.d >= pa.valid_from AND (pa.valid_to IS NULL OR days.d < pa.valid_to)
             JOIN pattern_day pd ON pd.roster_pattern_id = pa.roster_pattern_id AND pd.date = days.d
            WHERE ${conditions.join(' AND ')}`,
    values,
  }
  const scopedQuery = scoped(base, ctx, ASSIGNMENT_SCOPE_COLUMNS)
  const { rows } = await queryable.query<EmployedDbRow>(
    `${scopedQuery.text} GROUP BY pa.department_id`,
    scopedQuery.values,
  )

  const byDepartment = new Map<string, EmployedAggregate>()
  for (const row of rows) {
    byDepartment.set(row.department_id, {
      heads: Number(row.employed_heads),
      seconds: Number(row.roster_seconds),
    })
  }
  return byDepartment
}

type DepartmentLabel = { name_ar: string; site_id: string; site_name_ar: string }

/** Each department's name and its site's, so two same-named departments stay two rows a reader can tell apart. */
async function departmentLabels(
  queryable: Queryable,
  departmentIds: readonly string[],
): Promise<Map<string, DepartmentLabel>> {
  if (departmentIds.length === 0) return new Map()
  const { rows } = await queryable.query<{ id: string } & DepartmentLabel>(
    `SELECT d.id, d.name_ar, s.id AS site_id, s.name_ar AS site_name_ar
       FROM department d JOIN site s ON s.id = d.site_id
      WHERE d.id = ANY($1)`,
    [departmentIds],
  )
  return new Map(rows.map(({ id, ...label }) => [id, label]))
}

/**
 * Heads and seconds only — declared, employed, the gap of each, and the codes still
 * unmapped — per department for the period. A department appears only when it has
 * something to say on EITHER side: neither declared nor employed is not a variance,
 * it is silence, and printing a zero row for every department in the estate would bury
 * the ones that are.
 *
 * Returns the FULL filtered set, unpaginated — `DeclarationService.variance()`'s own
 * signature carries no page parameters, so pagination is the controller's display
 * concern, applied to `rows` after `total_row_count` and `totals` are already computed
 * over the whole set (CONVENTIONS §4, INV-9).
 */
export async function readVariance(
  ctx: ScopeContext,
  query: VarianceQuery,
): Promise<ListResult<VarianceRow>> {
  const bounds = periodBounds(query.period)
  const pool = appPool()
  const [declared, employed] = await Promise.all([
    declaredAggregatesByDepartment(pool, ctx, query, bounds.days),
    employedAggregatesByDepartment(pool, ctx, query, bounds),
  ])

  const departmentIds = [...new Set([...declared.keys(), ...employed.keys()])].toSorted()
  const labels = await departmentLabels(pool, departmentIds)

  const rows: VarianceRow[] = departmentIds.map((departmentId) => {
    const declaredSide = declared.get(departmentId) ?? EMPTY_DECLARED
    const employedSide = employed.get(departmentId) ?? EMPTY_EMPLOYED
    const label = labels.get(departmentId)
    return {
      department_id: departmentId,
      department_name_ar: label?.name_ar ?? '',
      site_id: label?.site_id ?? '',
      site_name_ar: label?.site_name_ar ?? '',
      period: query.period,
      declared_heads: declaredSide.heads,
      employed_heads: employedSide.heads,
      declared_seconds: declaredSide.seconds,
      roster_seconds: employedSide.seconds,
      head_gap: declaredSide.heads - employedSide.heads,
      seconds_gap: declaredSide.seconds - employedSide.seconds,
      unmapped_codes: declaredSide.unmapped,
    }
  })

  const totals = rows.reduce<Record<string, number>>(
    (acc, row) => {
      acc['declared_heads'] = (acc['declared_heads'] ?? 0) + row.declared_heads
      acc['employed_heads'] = (acc['employed_heads'] ?? 0) + row.employed_heads
      acc['declared_seconds'] = (acc['declared_seconds'] ?? 0) + row.declared_seconds
      acc['roster_seconds'] = (acc['roster_seconds'] ?? 0) + row.roster_seconds
      acc['head_gap'] = (acc['head_gap'] ?? 0) + row.head_gap
      acc['seconds_gap'] = (acc['seconds_gap'] ?? 0) + row.seconds_gap
      return acc
    },
    {
      declared_heads: 0,
      employed_heads: 0,
      declared_seconds: 0,
      roster_seconds: 0,
      head_gap: 0,
      seconds_gap: 0,
    },
  )

  return { rows, total_row_count: rows.length, totals }
}
