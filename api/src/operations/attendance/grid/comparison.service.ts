import { ulid } from 'ulid'
import {
  DEFAULT_MISMATCH_TOLERANCE_SECONDS,
  type AttendanceType,
  type MismatchQuery,
  type MismatchResponse,
  type MismatchRollupRow,
  type MismatchRow,
  type RosterVsActualDay,
  type RosterVsActualQuery,
  type RosterVsActualResponse,
  type RosterVsActualRow,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { pageOf } from '../../../platform/http/pagination.js'
import { appPool } from '../../../platform/db/pool.js'
import { rosterDays, type RosterDay } from '../../rostering/index.js'
import type { GridService } from '../index.js'
import {
  deriveDayKind,
  hoursOf,
  hoursOrNull,
  periodBounds,
  scopedByLegalEntity,
} from './grid-support.js'
import { resolveMismatchTolerances } from './mismatch-tolerance.js'

/**
 * P3-T30 — the two comparison reads of spec §2.17 behind ONE service
 * (`grid/comparison.controller.ts`): `GET /attendance/mismatch` (T-13, the three-way
 * contract-month comparison) and `GET /attendance/roster-vs-actual` (T-14, roster vs
 * actual per day, at the department and the employee level). Composed into
 * `grid.factories.ts` exactly the way T11b composed the write surface
 * (`manual-entry.service.ts`'s `createManualEntryService()`) — `grid.service.ts`'s own
 * lanes are never edited, its two `owedBy` throws simply stopped being called.
 *
 * BOTH READS DRAW ON THE SAME SOURCES, each read once per request:
 *
 *   1. THE SCOPED CONTRACT POPULATION — `grid.service.ts:163-180`'s own predicate
 *      (`effective_from < period end AND (effective_to IS NULL OR effective_to > period
 *      start)`) on `ec.legal_entity_id`, WITHOUT the department filter unless the request
 *      names one; `site`/`department`/`person`/`contract` are equality predicates.
 *      Scoped INNER, ordered OUTER (`ORDER BY p.name_ar, ec.id`, as `contractsQuery`):
 *      `scoped()` appends its predicate at the literal end of the text and its
 *      `\bwhere\b` test also matches `FILTER (WHERE …)`, so no scoped query in this file
 *      carries its own trailing ORDER BY / GROUP BY — the population count wraps a
 *      scoped plain SELECT instead (PD-310; tasks.md P3-T26 F4).
 *   2. THE ROSTER — ONE `rosterDays(contractIds, start, lastDay, 'payroll')` per request
 *      (PD-118 — nobody writes a fourth copy of the walk). Month `roster_hours` is Σ
 *      `roster_seconds`, PH-inclusive; a T-14 day's `roster_hours` is the day's own
 *      `roster_seconds`, `0` when the contract has no row; `pattern_code` is the first
 *      non-null one of the contract's rows.
 *   3. THE ACTUALS — `attendance_record.payable_seconds` (never `device_seconds`; the
 *      c8 truth hierarchy), scoped, one row per contract-day. `device_seconds` feeds only
 *      `rest_days_worked`'s «a record with positive hours exists».
 *   4. THE DECLARATIONS (T-13 only, PD-313) — `variance.ts`'s own formula over
 *      `client_roster_declaration` (`declared_headcount × dutyHours(duty_string) × 3600 ×
 *      days in period`, scoped on `cd.legal_entity_id`), apportioned EVENLY — integer,
 *      truncated — over the DEPARTMENT's contracts employed in the period, never over the
 *      request's filtered set. `dutyHours` is copied from
 *      `rostering/declaration-support.ts:63-68`: the rostering barrel exports no such
 *      helper and production code crosses no module boundary except through a barrel
 *      (`grid-support.ts`'s `periodBounds` precedent). The divisor is the same
 *      effective-range population predicate as the row set's, restricted to the
 *      department — PD-313's parenthetical («the same population `variance.ts` counts as
 *      `employed_heads`») is settled by the fixture's P6: a contract with NO pattern
 *      assignment still counts as a head (`comparison.ts`'s `DEPARTMENT_A_CONTRACTS = 3`,
 *      review A), which the assignment-based count would miss and which can never divide
 *      by zero here — a row's contract is always counted in its own department.
 *   5. THE OPEN QUEUE ITEMS (PD-312) — one scoped read of the `roster_mismatch` items
 *      whose `subject_ref` is `{employment_contract_id, period}`, `status <> 'resolved'`
 *      (PD-155: an unresolved item, of whatever status, occupies the slot). THE ROUTE
 *      WRITES NOTHING — the detector that raises the item is P3-T33's, not this lane's.
 *
 * THE BAND on T-13 is `query.tolerance_seconds` when the slider names one, echoed as
 * `tolerance: { seconds }`; when it names none, each row is judged against its own contract's
 * `grace_policy.roster_mismatch_tolerance_hours` (PD-544, `mismatch-tolerance.ts`), echoed per
 * row as `row.tolerance` with the response's `tolerance` null. T-14 ALWAYS applies the per-day
 * constant (PD-311 — T-14 has no slider); «beyond» is `|deviation| > tolerance`, STRICTLY — a band equal
 * to the gap does not flag it. T-13's `beyond_tolerance` is true when EITHER the roster
 * gap or the declared gap (when declared is not null) exceeds the band.
 *
 * INV-7 runs through both payloads: a missing record is a BLANK — T-14's `actual_hours`
 * and `deviation` are `null`, never `"0"` and never a fabricated −8 h — while a recorded
 * zero is `"0"`. INV-9 likewise: `mismatch_only` / `deviations_only` narrow `rows` and
 * nothing else; `total_row_count`, `totals`, `rollup` and `column_totals` stay over the
 * full scoped set. BR-24: the pattern-vs-declared gap is the MARGIN, not a finding, so
 * there is deliberately no third deviation field. Hours cross the wire only through
 * `grid-support.ts`'s `hoursOf`/`hoursOrNull` (PD-226); every sum below is integer
 * seconds.
 *
 * `pattern_name_ar` is resolved beside the code by the day-grain roster read. The code is
 * retained for operator search, while the name is the human-facing label.
 */

/** The one contract row shape both reads build on — `site_name_ar` feeds T-13's rollup,
 *  `attendance_type` T-14's row, the rest both. */
type ComparisonContractRow = {
  employment_contract_id: string
  person_id: string
  site_id: string
  site_name_ar: string
  department_id: string | null
  department_name_ar: string | null
  attendance_type: AttendanceType
  name_ar: string
  job_no: string | null
  /** PD-544: the contract-grain targeting facts `grace_policy` resolves the band on. */
  job_title_id: string | null
  grade_id: string | null
  contract_type_id: string | null
}

type ComparisonFilters = {
  site?: string | undefined
  department?: string | undefined
  person?: string | undefined
  contract?: string | undefined
}

type ActualDbRow = {
  employment_contract_id: string
  entry_date: string
  device_seconds: number
  payable_seconds: number
  out_of_roster: boolean
}

/**
 * The scoped population both routes share. `start`/`end` are the half-open bounds of
 * `periodBounds`; the four filters are equality predicates applied only when named.
 * Scoped INNER (`scopedByLegalEntity` appends the entity predicate at the literal end),
 * ordered OUTER — see the header.
 */
async function fetchContracts(
  ctx: ScopeContext,
  filters: ComparisonFilters,
  start: string,
  end: string,
): Promise<ComparisonContractRow[]> {
  const values: unknown[] = [start, end]
  const conditions = ['ec.effective_from < $2', '(ec.effective_to IS NULL OR ec.effective_to > $1)']
  const equality = (column: string, value: string | undefined): void => {
    if (value === undefined) return
    values.push(value)
    conditions.push(`${column} = $${values.length}`)
  }
  equality('ec.site_id', filters.site)
  equality('ec.department_id', filters.department)
  equality('ec.person_id', filters.person)
  equality('ec.id', filters.contract)

  const inner = scopedByLegalEntity(
    {
      text: `
        SELECT ec.id AS employment_contract_id, ec.person_id, ec.site_id, ec.department_id,
               ec.attendance_type, p.name_ar, p.master_job_number AS job_no,
               ec.job_title_id, ec.grade_id, ec.contract_type_id,
               d.name_ar AS department_name_ar, s.name_ar AS site_name_ar
          FROM employment_contract ec
          JOIN person p ON p.id = ec.person_id
          LEFT JOIN department d ON d.id = ec.department_id
          JOIN site s ON s.id = ec.site_id
         WHERE ${conditions.join('\n           AND ')}
      `,
      values,
    },
    ctx,
    'ec.legal_entity_id',
  )
  const ordered = {
    text: `SELECT * FROM (${inner.text}) contracts ORDER BY name_ar, employment_contract_id`,
    values: inner.values,
  }
  const { rows } = await appPool().query<ComparisonContractRow>(ordered.text, ordered.values)
  return rows
}

/** The actuals, scoped — `grid.service.ts`'s `fetchRecords` cut to the four columns the
 *  comparisons read. No ORDER BY of its own, so it scopes directly. */
async function fetchActuals(
  ctx: ScopeContext,
  contractIds: readonly string[],
  start: string,
  lastDay: string,
): Promise<ActualDbRow[]> {
  if (contractIds.length === 0) return []
  const query = scopedByLegalEntity(
    {
      text: `
        SELECT ar.employment_contract_id, ar.entry_date::text AS entry_date,
               ar.device_seconds, ar.payable_seconds, ar.out_of_roster
          FROM attendance_record ar
         WHERE ar.employment_contract_id = ANY($1) AND ar.entry_date BETWEEN $2 AND $3
      `,
      values: [[...contractIds], start, lastDay],
    },
    ctx,
    'ar.legal_entity_id',
  )
  const { rows } = await appPool().query<ActualDbRow>(query.text, query.values)
  return rows
}

/**
 * `rostering/declaration-support.ts:63-68`'s `dutyHours`, copied across the module
 * boundary (the header says why). `"12*2"` → 12: the hours are the first number and the
 * shift count is coverage, never a multiplier on one head's own day (BR-24); `null` or an
 * unparseable string contributes zero.
 */
function dutyHours(dutyString: string | null): number {
  if (!dutyString) return 0
  const match = /^(\d{1,2}(?:\.\d)?)\*\d{1,2}$/.exec(dutyString)
  if (!match?.[1]) return 0
  return Number(match[1])
}

/** PD-313's numerator — `variance.ts`'s `declaredAggregatesByDepartment` cut to seconds:
 *  Σ `declared_headcount × dutyHours × 3600 × days in period` per department, scoped.
 *  PRESENCE of a row is what counts: a declaration of zero heads is a declared zero, not
 *  a missing declaration (`Map.has`, never a non-zero test). */
async function fetchDeclaredSecondsByDepartment(
  ctx: ScopeContext,
  period: string,
  daysInMonth: number,
  departmentIds: readonly string[],
): Promise<Map<string, number>> {
  const byDepartment = new Map<string, number>()
  // Bounded to the departments the fetched contracts actually name (review C): a
  // department nothing on the page belongs to has nothing to apportion here.
  if (departmentIds.length === 0) return byDepartment
  const query = scopedByLegalEntity(
    {
      text: `
        SELECT cd.department_id, cd.duty_string, cd.declared_headcount
          FROM client_roster_declaration cd
         WHERE cd.period = $1 AND cd.department_id = ANY($2)
      `,
      values: [period, [...departmentIds]],
    },
    ctx,
    'cd.legal_entity_id',
  )
  const { rows } = await appPool().query<{
    department_id: string
    duty_string: string | null
    declared_headcount: number
  }>(query.text, query.values)
  for (const row of rows) {
    byDepartment.set(
      row.department_id,
      (byDepartment.get(row.department_id) ?? 0) +
        row.declared_headcount * dutyHours(row.duty_string) * 3600 * daysInMonth,
    )
  }
  return byDepartment
}

/** PD-313's divisor — the DEPARTMENT's contracts employed in the period (the row
 *  population's own predicate, restricted to a named department), never the request's
 *  filtered set. Scoped INNER, grouped OUTER — `scoped()` may not meet a trailing
 *  GROUP BY (PD-310). */
async function fetchDepartmentContractCounts(
  ctx: ScopeContext,
  start: string,
  end: string,
  departmentIds: readonly string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  // Bounded to the departments the fetched contracts actually name (review C), same as
  // the declarations read above.
  if (departmentIds.length === 0) return counts
  const inner = scopedByLegalEntity(
    {
      text: `
        SELECT ec.department_id
          FROM employment_contract ec
         WHERE ec.department_id = ANY($3)
           AND ec.effective_from < $2
           AND (ec.effective_to IS NULL OR ec.effective_to > $1)
      `,
      values: [start, end, [...departmentIds]],
    },
    ctx,
    'ec.legal_entity_id',
  )
  const grouped = {
    text: `SELECT department_id, COUNT(*)::int AS contract_count
             FROM (${inner.text}) population
            GROUP BY department_id`,
    values: inner.values,
  }
  const { rows } = await appPool().query<{ department_id: string; contract_count: number }>(
    grouped.text,
    grouped.values,
  )
  return new Map(rows.map((row) => [row.department_id, row.contract_count]))
}

/** PD-312 — the OPEN (`status <> 'resolved'`) `roster_mismatch` item per
 *  `{employment_contract_id, period}`, in the caller's entity. The partial UNIQUE
 *  (`review_queue_item_one_open_per_subject`) makes the map one-deep by construction. */
async function fetchOpenMismatchItems(
  ctx: ScopeContext,
  period: string,
  contractIds: readonly string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  if (contractIds.length === 0) return map
  const query = scopedByLegalEntity(
    {
      text: `
        SELECT rqi.id, rqi.subject_ref ->> 'employment_contract_id' AS employment_contract_id
          FROM review_queue_item rqi
         WHERE rqi.kind = 'roster_mismatch'
           AND rqi.status <> 'resolved'
           AND rqi.subject_ref ->> 'period' = $1
           AND rqi.subject_ref ->> 'employment_contract_id' = ANY($2)
      `,
      values: [period, [...contractIds]],
    },
    ctx,
    'rqi.legal_entity_id',
  )
  const { rows } = await appPool().query<{ id: string; employment_contract_id: string }>(
    query.text,
    query.values,
  )
  for (const row of rows) map.set(row.employment_contract_id, row.id)
  return map
}

/**
 * The one error this service throws ON PURPOSE: T-14's `?person=` names ONE addressed
 * subject that is not there — or not the caller's, which reads the same (PD-223). A
 * dedicated CLASS, never the «… does not exist» message-match `grid-support.ts`'s
 * `notFoundOn404` makes: a wrapper that pattern-matches `error.message` would also catch
 * a Postgres schema fault (a mistyped column raises «column ar.device_secondz does not
 * exist») and answer 404 with the SQL text in `message_en` (review B reproduced exactly
 * that). The controller catches THIS class and only this class, as `NotFoundException`;
 * every other failure propagates as the 500 it is. The message keeps the
 * repository-style «… does not exist» shape `person-month.service.ts:50` established.
 */
export class ComparisonSubjectNotFound extends Error {}

/** T-14's ONE addressed subject (PD-223): a person outside the caller's legal entity
 *  reads exactly like a person that does not exist. */
async function assertPersonExists(ctx: ScopeContext, personId: string): Promise<void> {
  const query = scopedByLegalEntity(
    { text: 'SELECT id FROM person WHERE id = $1', values: [personId] },
    ctx,
    'legal_entity_id',
  )
  const { rows } = await appPool().query<{ id: string }>(query.text, query.values)
  if (rows.length === 0) throw new ComparisonSubjectNotFound(`person ${personId} does not exist`)
}

function groupRosterByContract(rows: readonly RosterDay[]): Map<string, Map<string, RosterDay>> {
  const map = new Map<string, Map<string, RosterDay>>()
  for (const row of rows) {
    let byDate = map.get(row.employment_contract_id)
    if (!byDate) {
      byDate = new Map()
      map.set(row.employment_contract_id, byDate)
    }
    byDate.set(row.date, row)
  }
  return map
}

function groupActualsByContract(rows: readonly ActualDbRow[]): Map<string, Map<string, ActualDbRow>> {
  const map = new Map<string, Map<string, ActualDbRow>>()
  for (const row of rows) {
    let byDate = map.get(row.employment_contract_id)
    if (!byDate) {
      byDate = new Map()
      map.set(row.employment_contract_id, byDate)
    }
    byDate.set(row.entry_date, row)
  }
  return map
}

function dateOf(period: string, day: number): string {
  return `${period}-${String(day).padStart(2, '0')}`
}

/** The first non-null `pattern_code` of the contract's roster rows, else null. */
function patternCodeOf(rosterByDate: Map<string, RosterDay> | undefined): string | null {
  for (const rosterDay of rosterByDate?.values() ?? []) {
    if (rosterDay.pattern_code !== null) return rosterDay.pattern_code
  }
  return null
}

function patternNameOf(rosterByDate: Map<string, RosterDay> | undefined): string | null {
  for (const rosterDay of rosterByDate?.values() ?? []) {
    if (rosterDay.pattern_code !== null) return rosterDay.pattern_name_ar
  }
  return null
}

/* ─────────────────────────────────────────────── T-13 · the three-way mismatch */

/** One computed row and its integer seconds, so `rollup`/`totals` never re-parse the
 *  rendered hour strings to sum them (the subtraction-of-two-decimal-strings class
 *  `MismatchRollupRow`'s own doc bans). Exported for P3-T33's detector job, which raises
 *  its queue items off this same computation (`computeMismatchRows` below). */
export type ComputedMismatchRow = {
  row: MismatchRow
  siteNameAr: string
  rosterSeconds: number
  declaredSeconds: number | null
  actualSeconds: number
}

type MismatchSums = {
  rosterSeconds: number
  declaredSeconds: number | null
  actualSeconds: number
  deviationVsRosterSeconds: number
  deviationVsDeclaredSeconds: number | null
  mismatchCount: number
}

/** The rollup/totals aggregation, ONE rule for both grains: roster and actual sum
 *  everything; declared and its deviation sum only rows with a declaration and are
 *  `null` when none has one (INV-7 at aggregate grain, PD-313's tail). */
function sumMismatchRows(entries: readonly ComputedMismatchRow[]): MismatchSums {
  let rosterSeconds = 0
  let actualSeconds = 0
  let declaredSeconds = 0
  let declaredActualSeconds = 0
  let anyDeclared = false
  let mismatchCount = 0
  for (const entry of entries) {
    rosterSeconds += entry.rosterSeconds
    actualSeconds += entry.actualSeconds
    if (entry.declaredSeconds !== null) {
      anyDeclared = true
      declaredSeconds += entry.declaredSeconds
      declaredActualSeconds += entry.actualSeconds
    }
    if (entry.row.beyond_tolerance) mismatchCount += 1
  }
  return {
    rosterSeconds,
    declaredSeconds: anyDeclared ? declaredSeconds : null,
    actualSeconds,
    deviationVsRosterSeconds: actualSeconds - rosterSeconds,
    deviationVsDeclaredSeconds: anyDeclared ? declaredActualSeconds - declaredSeconds : null,
    mismatchCount,
  }
}

function mismatchTotals(sums: MismatchSums): MismatchResponse['totals'] {
  return {
    roster_hours: hoursOf(sums.rosterSeconds),
    declared_hours: hoursOrNull(sums.declaredSeconds),
    actual_hours: hoursOf(sums.actualSeconds),
    deviation_vs_roster: { seconds: sums.deviationVsRosterSeconds },
    deviation_vs_declared:
      sums.deviationVsDeclaredSeconds === null ? null : { seconds: sums.deviationVsDeclaredSeconds },
    mismatch_count: sums.mismatchCount,
  }
}

/**
 * The ONE integer-seconds contract-month walk T-13's GET and P3-T33's detector job share
 * (PD-337 — never a second roster/actual/declaration computation): the scoped population,
 * the roster, the actuals, the declarations and the open-item join, reduced to one
 * `ComputedMismatchRow` per contract at the caller's band. `row` is already the T-13 wire
 * row; the filters narrow the population, `mismatch_only` narrowing, rollup, totals and
 * the trace id are the GET's alone (below). The detector calls this with no filters and NO
 * band (PD-312: never a request's slider), so every row is judged against its own resolved
 * `grace_policy` band (PD-544); a named `toleranceSeconds` replaces it for every row.
 */
export async function computeMismatchRows(
  ctx: ScopeContext,
  period: string,
  filters: ComparisonFilters,
  toleranceSeconds?: number,
): Promise<ComputedMismatchRow[]> {
  const { start, end, lastDay, daysInMonth } = periodBounds(period)

  const contracts = await fetchContracts(ctx, filters, start, end)
  const contractIds = contracts.map((contract) => contract.employment_contract_id)
  // The two department reads are bounded to the departments the page actually shows
  // (review C) — never a whole-entity scan for a one-department request.
  const departmentIds = [
    ...new Set(
      contracts
        .map((contract) => contract.department_id)
        .filter((departmentId): departmentId is string => departmentId !== null),
    ),
  ]

  const [roster, actuals, declaredByDepartment, departmentCounts, openItems, resolvedBands] = await Promise.all([
    rosterDays(contractIds, start, lastDay, 'payroll'),
    fetchActuals(ctx, contractIds, start, lastDay),
    fetchDeclaredSecondsByDepartment(ctx, period, daysInMonth, departmentIds),
    fetchDepartmentContractCounts(ctx, start, end, departmentIds),
    fetchOpenMismatchItems(ctx, period, contractIds),
    toleranceSeconds === undefined
      ? resolveMismatchTolerances(ctx.principal.legalEntityId, contracts, lastDay)
      : Promise.resolve(null),
  ])
  const rosterByContract = groupRosterByContract(roster)
  const actualsByContract = groupActualsByContract(actuals)

  return contracts.map((contract) => {
    const contractId = contract.employment_contract_id
    const rosterByDate = rosterByContract.get(contractId)
    const actualsByDate = actualsByContract.get(contractId)

    let rosterSeconds = 0
    const restDaysWorked: number[] = []
    // `rosterDays` answers ORDER BY employment_contract_id, date, so the map iterates
    // date-ascending and the JPMC list comes out ascending by construction.
    for (const rosterDay of rosterByDate?.values() ?? []) {
      rosterSeconds += rosterDay.roster_seconds
      if (rosterDay.day_kind !== 'rest') continue
      const record = actualsByDate?.get(rosterDay.date)
      if (record && (record.payable_seconds > 0 || record.device_seconds > 0)) {
        restDaysWorked.push(Number(rosterDay.date.slice(8, 10)))
      }
    }
    let actualSeconds = 0
    for (const record of actualsByDate?.values() ?? []) actualSeconds += record.payable_seconds

    // PD-313: null when the contract has no department or the department declared
    // nothing; otherwise the department's declared seconds over the DEPARTMENT's own
    // population, truncated to integer seconds. The divisor is never zero here — the
    // row's contract is itself in its department's count (the header says why).
    const departmentDeclared =
      contract.department_id === null ? undefined : declaredByDepartment.get(contract.department_id)
    const declaredSeconds =
      departmentDeclared === undefined || contract.department_id === null
        ? null
        : Math.trunc(departmentDeclared / (departmentCounts.get(contract.department_id) ?? 1))

    const deviationVsRosterSeconds = actualSeconds - rosterSeconds
    const deviationVsDeclaredSeconds =
      declaredSeconds === null ? null : actualSeconds - declaredSeconds
    // PD-311, STRICTLY: a band equal to the gap does not flag it. EITHER gap beyond flags.
    // The resolver answered for every fetched contract, so the map always holds the id.
    const bandSeconds = toleranceSeconds ?? resolvedBands?.get(contractId) ?? 0
    const beyondTolerance =
      Math.abs(deviationVsRosterSeconds) > bandSeconds ||
      (deviationVsDeclaredSeconds !== null && Math.abs(deviationVsDeclaredSeconds) > bandSeconds)

    return {
      row: {
        employment_contract_id: contractId,
        person_id: contract.person_id,
        job_no: contract.job_no,
        name_ar: contract.name_ar,
        site_id: contract.site_id,
        department_id: contract.department_id,
        department_name_ar: contract.department_name_ar,
        period,
        pattern_code: patternCodeOf(rosterByDate),
        pattern_name_ar: patternNameOf(rosterByDate),
        pattern_label_ar: patternNameOf(rosterByDate),
        roster_hours: hoursOf(rosterSeconds),
        declared_hours: hoursOrNull(declaredSeconds),
        actual_hours: hoursOf(actualSeconds),
        deviation_vs_roster: { seconds: deviationVsRosterSeconds },
        deviation_vs_declared:
          deviationVsDeclaredSeconds === null ? null : { seconds: deviationVsDeclaredSeconds },
        beyond_tolerance: beyondTolerance,
        tolerance: { seconds: bandSeconds },
        rest_days_worked: restDaysWorked,
        review_queue_item_id: openItems.get(contractId) ?? null,
      },
      siteNameAr: contract.site_name_ar,
      rosterSeconds,
      declaredSeconds,
      actualSeconds,
    }
  })
}

async function mismatch(ctx: ScopeContext, query: MismatchQuery): Promise<MismatchResponse> {
  // PD-311/PD-544: the request's band when the slider names one; otherwise each row's own
  // resolved `grace_policy` band, and the response-level echo is null.
  const toleranceSeconds = query.tolerance_seconds
  const computed = (await computeMismatchRows(ctx, query.period, query, toleranceSeconds)).toSorted(
    (a, b) =>
      a.row.name_ar.localeCompare(b.row.name_ar) ||
      a.row.employment_contract_id.localeCompare(b.row.employment_contract_id),
  )

  const bySite = new Map<string, { siteNameAr: string; entries: ComputedMismatchRow[] }>()
  for (const entry of computed) {
    let group = bySite.get(entry.row.site_id)
    if (!group) {
      group = { siteNameAr: entry.siteNameAr, entries: [] }
      bySite.set(entry.row.site_id, group)
    }
    group.entries.push(entry)
  }
  const rollup: MismatchRollupRow[] = [...bySite.entries()]
    .map(([siteId, group]) => {
      const sums = sumMismatchRows(group.entries)
      return {
        site_id: siteId,
        site_name_ar: group.siteNameAr,
        row_count: group.entries.length,
        roster_hours: hoursOf(sums.rosterSeconds),
        declared_hours: hoursOrNull(sums.declaredSeconds),
        actual_hours: hoursOf(sums.actualSeconds),
        deviation_vs_roster: { seconds: sums.deviationVsRosterSeconds },
        deviation_vs_declared:
          sums.deviationVsDeclaredSeconds === null ? null : { seconds: sums.deviationVsDeclaredSeconds },
        mismatch_count: sums.mismatchCount,
      }
    })
    .toSorted((a, b) => a.site_name_ar.localeCompare(b.site_name_ar) || a.site_id.localeCompare(b.site_id))

  // INV-9: `mismatch_only` narrows `rows` and nothing else.
  const rows = query.mismatch_only ? computed.filter((entry) => entry.row.beyond_tolerance) : computed
  const page = pageOf(query)
  return {
    period: query.period,
    tolerance: toleranceSeconds === undefined ? null : { seconds: toleranceSeconds },
    rows: rows.slice(page.offset, page.offset + page.limit).map((entry) => entry.row),
    total_row_count: computed.length,
    totals: mismatchTotals(sumMismatchRows(computed)),
    rollup,
    trace_id: ulid(),
  }
}

/* ──────────────────────────────────── T-14 · roster vs actual, both levels */

/** One built row and its integer seconds — the same «never re-parse the strings» rule
 *  as T-13's `ComputedMismatchRow`. */
type BuiltComparisonRow = {
  row: RosterVsActualRow
  rosterSeconds: number
  actualSeconds: number
}

async function rosterVsActual(
  ctx: ScopeContext,
  query: RosterVsActualQuery,
): Promise<RosterVsActualResponse> {
  const { start, end, lastDay, daysInMonth } = periodBounds(query.period)
  // PD-311: T-14 has no slider — the band is ALWAYS the constant, echoed as `tolerance`.
  const toleranceSeconds = DEFAULT_MISMATCH_TOLERANCE_SECONDS
  const level = query.department !== undefined ? ('department' as const) : ('person' as const)
  // The person is ONE addressed subject — unknown or foreign answers 404 through
  // `notFoundOn404` at the controller; the department is a list filter and never 404s.
  if (query.person !== undefined) await assertPersonExists(ctx, query.person)

  const contracts = await fetchContracts(
    ctx,
    { department: query.department, person: query.person },
    start,
    end,
  )
  const contractIds = contracts.map((contract) => contract.employment_contract_id)
  const [roster, actuals] = await Promise.all([
    rosterDays(contractIds, start, lastDay, 'payroll'),
    fetchActuals(ctx, contractIds, start, lastDay),
  ])
  const rosterByContract = groupRosterByContract(roster)
  const actualsByContract = groupActualsByContract(actuals)

  const built: BuiltComparisonRow[] = contracts.map((contract) => {
    const contractId = contract.employment_contract_id
    const rosterByDate = rosterByContract.get(contractId)
    const actualsByDate = actualsByContract.get(contractId)

    // Dense, one per day of the month, index 0 = day 1 — T-1's own guarantee.
    const days: RosterVsActualDay[] = []
    let rowRosterSeconds = 0
    let rowActualSeconds = 0
    let flaggedDays = 0
    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = dateOf(query.period, day)
      const rosterDay = rosterByDate?.get(date)
      const record = actualsByDate?.get(date)
      const rosterSeconds = rosterDay?.roster_seconds ?? 0
      // INV-7: no record is a BLANK — `actual_hours`/`deviation` null, never −8 h.
      const deviationSeconds = record ? record.payable_seconds - rosterSeconds : null
      // PD-311, STRICTLY beyond the constant band; a day with no record is never flagged.
      const flagged = deviationSeconds !== null && Math.abs(deviationSeconds) > toleranceSeconds
      if (flagged) flaggedDays += 1
      rowRosterSeconds += rosterSeconds
      if (record) rowActualSeconds += record.payable_seconds
      days.push({
        day,
        date,
        roster_hours: hoursOf(rosterSeconds),
        actual_hours: hoursOrNull(record?.payable_seconds ?? null),
        deviation: deviationSeconds === null ? null : { seconds: deviationSeconds },
        kind: deriveDayKind(rosterDay?.day_kind ?? null, record?.out_of_roster ?? false, date),
        deviation_flagged: flagged,
      })
    }

    return {
      row: {
        employment_contract_id: contractId,
        person_id: contract.person_id,
        job_no: contract.job_no,
        name_ar: contract.name_ar,
        site_id: contract.site_id,
        department_id: contract.department_id,
        department_name_ar: contract.department_name_ar,
        attendance_type: contract.attendance_type,
        pattern_code: patternCodeOf(rosterByDate),
        pattern_name_ar: patternNameOf(rosterByDate),
        days,
        totals: {
          roster_hours: hoursOf(rowRosterSeconds),
          actual_hours: hoursOf(rowActualSeconds),
          deviation: { seconds: rowActualSeconds - rowRosterSeconds },
          flagged_days: flaggedDays,
        },
      },
      rosterSeconds: rowRosterSeconds,
      actualSeconds: rowActualSeconds,
    }
  })

  // Column totals: per day, across EVERY contract in scope (INV-9 — `deviations_only`
  // never moves them). `headcount` counts MEN, not contracts — a `Set` of `person_id`,
  // T-1's own footer rule (`grid.service.ts:279-290`; `grid.ts`'s «Men present that day»):
  // one man legally holding two contracts in one department (`0103_identity.sql:175-177`)
  // is ONE head when both contracts carry a non-zero record, and a recorded zero is not
  // a head at all.
  const columnTotals: RosterVsActualResponse['column_totals'][number][] = []
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = dateOf(query.period, day)
    let rosterSeconds = 0
    let actualSeconds = 0
    const men = new Set<string>()
    for (const contract of contracts) {
      const contractId = contract.employment_contract_id
      rosterSeconds += rosterByContract.get(contractId)?.get(date)?.roster_seconds ?? 0
      const record = actualsByContract.get(contractId)?.get(date)
      if (!record) continue
      actualSeconds += record.payable_seconds
      if (record.payable_seconds !== 0) men.add(contract.person_id)
    }
    columnTotals.push({
      day,
      date,
      roster_hours: hoursOf(rosterSeconds),
      actual_hours: hoursOf(actualSeconds),
      deviation: { seconds: actualSeconds - rosterSeconds },
      headcount: men.size,
    })
  }

  let totalRosterSeconds = 0
  let totalActualSeconds = 0
  let totalFlaggedDays = 0
  for (const entry of built) {
    totalRosterSeconds += entry.rosterSeconds
    totalActualSeconds += entry.actualSeconds
    totalFlaggedDays += entry.row.totals.flagged_days
  }

  // INV-9: `deviations_only` narrows `rows` and nothing else.
  const rows = query.deviations_only
    ? built.filter((entry) => entry.row.totals.flagged_days > 0)
    : built
  return {
    level,
    department_id: query.department ?? null,
    person_id: query.person ?? null,
    period: query.period,
    days_in_month: daysInMonth,
    tolerance: { seconds: toleranceSeconds },
    rows: rows.map((entry) => entry.row),
    total_row_count: built.length,
    totals: {
      roster_hours: hoursOf(totalRosterSeconds),
      actual_hours: hoursOf(totalActualSeconds),
      deviation: { seconds: totalActualSeconds - totalRosterSeconds },
      flagged_days: totalFlaggedDays,
    },
    column_totals: columnTotals,
    trace_id: ulid(),
  }
}

/** `manual-entry.service.ts`'s composition shape, for `grid.factories.ts`. */
export function createComparisonService(): Pick<GridService, 'mismatch' | 'rosterVsActual'> {
  return { mismatch, rosterVsActual }
}
