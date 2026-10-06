import { ulid } from 'ulid'
import type { AttendanceSegment } from '@tajwal/contracts'
import {
  type AcceptOutOfRosterInput,
  type AdjustRecordInput,
  type AttendanceType,
  type AttendanceWriteResult,
  type GridCell,
  type GridColumnTotal,
  type GridContractRow,
  type GridMidnightSplit,
  type GridPersonAlert,
  type GridPersonGroup,
  type GridQuery,
  type GridResponse,
  type GridTotals,
  type ManualEntryInput,
  type PersonMonthQuery,
  type PersonMonthResponse,
  type RosterDayKind,
  type SourceFlag,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { toBusinessDate } from '../../../platform/time.js'
import { rosterDays, type RosterDay } from '../../rostering/index.js'
import type { GridService } from '../index.js'
import { owedBy } from '../not-implemented.js'
import {
  deriveDayKind,
  hoursOf,
  isSheetCellLockedForEdit,
  periodBounds,
  RETURNED_INTERNAL_EDIT_EXISTS_SQL,
  scopedByLegalEntity,
  sumNullableSeconds,
  type DailySheetStatus,
} from './grid-support.js'
import { readAttendanceClassificationCoverage } from './classification-coverage-reader.js'
import { closedMonthDays } from './closed-month-days.js'
import { fetchPersonDayAlertsForPeople, personMonth } from './person-month.service.js'
import {
  effectiveSegmentPredicateForDay,
  loadEffectiveSegments,
  loadOpenEvidence,
  segmentKey,
} from '../segments/effective-segments.js'
import {
  fixedPayExemptVerdicts,
  type FixedPayExemptVerdict,
} from '../facts/fixed-pay-exempt.js'

/**
 * `PgGridService` — §2.12 and §4's `GET /attendance/grid` (P3-T11a). `personMonth` is
 * `./person-month.service.js`'s own function, wired in here rather than duplicated
 * (`GridService` is one interface, `grid.factories.ts` returns one object). The
 * comparison pair left with P3-T30 to `./comparison.service.js`, composed in the factory
 * the way T11b composed the writes — so this class implements `GridService` minus the
 * `mismatch`/`rosterVsActual` keys. The three write methods stay owed: `manualEntry`/
 * `adjust`/`acceptOutOfRoster` to P3-T11b (the write half, which needs `PayableService`,
 * PD-214) — also overridden by the factory's composed object.
 */
export class PgGridService implements Omit<GridService, 'mismatch' | 'rosterVsActual'> {
  async grid(ctx: ScopeContext, query: GridQuery): Promise<GridResponse> {
    return await buildGridResponse(ctx, query)
  }

  async personMonth(ctx: ScopeContext, query: PersonMonthQuery): Promise<PersonMonthResponse> {
    return await personMonth(ctx, query)
  }

  async manualEntry(_input: ManualEntryInput, _ctx: WriteContext): Promise<AttendanceWriteResult> {
    return owedBy('GridService.manualEntry', 'P3-T11b')
  }

  async adjust(
    _recordId: string,
    _input: AdjustRecordInput,
    _ctx: WriteContext,
  ): Promise<AttendanceWriteResult> {
    return owedBy('GridService.adjust', 'P3-T11b')
  }

  async acceptOutOfRoster(
    _recordId: string,
    _input: AcceptOutOfRosterInput,
    _ctx: WriteContext,
  ): Promise<AttendanceWriteResult> {
    return owedBy('GridService.acceptOutOfRoster', 'P3-T11b')
  }
}

type ContractDbRow = {
  employment_contract_id: string
  person_id: string
  site_id: string
  attendance_type: AttendanceType
  person_name_ar: string
  job_no: string | null
  job_title_ar: string
}

type RecordDbRow = {
  id: string
  employment_contract_id: string
  person_id: string
  entry_date: string
  device_seconds: number
  payable_seconds: number
  source_flag: SourceFlag
  corrected: boolean
  out_of_roster: boolean
  out_of_roster_accepted_at: Date | null
  version: number
  pair_out_at: Date | null
  /** P4-FIX-09 — the record's CURRENT `day_classification` row, or nulls when none exists. */
  dc_midnight_split_applied: boolean | null
  dc_holiday_seconds: number | null
  dc_basic_seconds: number | null
  dc_roster_day_kind: RosterDayKind | null
}

type AdjustmentInfo = { note: string | null }

/** One contract's worth of derived state, built once and read by both the row itself and
 *  the person-group / department aggregates above it, so nothing is recomputed three times
 *  in three different roundings. */
type BuiltRow = {
  personId: string
  personNameAr: string
  jobNo: string | null
  row: GridContractRow
  hasException: boolean
  actualSeconds: number
  matloubSeconds: number | null
}

/**
 * The one walk `grid()` and `orderedGridContracts()` both need: the department's contracts
 * in rendered order, each carrying the full `BuiltRow` (cells, `hasException`, totals) —
 * everything `buildGroups` and `buildGridResponse`'s own totals loop read. Extracted (PD-264)
 * so paste's row-order matching (`grid/paste.service.ts`) walks the SAME query, the SAME
 * `hasException` rule and the SAME `buildGroups` grouping `grid()` renders with, rather than
 * a second implementation that could silently part from it.
 */
async function loadBuiltGridRows(
  ctx: ScopeContext,
  departmentId: string,
  period: string,
): Promise<{
  built: BuiltRow[]
  departmentNameAr: string
  daysInMonth: number
  records: RecordDbRow[]
}> {
  const pool = appPool()
  const { start, end, lastDay, daysInMonth } = periodBounds(period)

  const departmentQuery = scopedByLegalEntity(
    { text: 'SELECT name_ar FROM department WHERE id = $1', values: [departmentId] },
    ctx,
    'legal_entity_id',
  )
  // Scoped INNER, ordered OUTER: `scoped()` appends its predicate at the very end of the
  // query text, so a scoped query may not carry a trailing `ORDER BY`/`GROUP BY` of its own
  // (appending after one produces `ORDER BY x AND legal_entity_id IN (…)`, which Postgres
  // parses as part of the ORDER BY list, not as a second WHERE clause). Every scoped query
  // below that needs one wraps a WHERE-only inner query instead of carrying it directly.
  const contractsInner = scopedByLegalEntity(
    {
      text: `
        SELECT ec.id AS employment_contract_id, ec.person_id, ec.site_id,
               ec.attendance_type, p.name_ar AS person_name_ar, p.master_job_number AS job_no,
               jt.name_ar AS job_title_ar
          FROM employment_contract ec
          JOIN person p ON p.id = ec.person_id
          JOIN job_title jt ON jt.id = ec.job_title_id
         WHERE ec.department_id = $1
           AND ec.effective_from < $3
           AND (ec.effective_to IS NULL OR ec.effective_to > $2)
      `,
      values: [departmentId, start, end],
    },
    ctx,
    'ec.legal_entity_id',
  )
  const contractsQuery = {
    text: `SELECT * FROM (${contractsInner.text}) contracts ORDER BY person_name_ar, employment_contract_id`,
    values: contractsInner.values,
  }

  const [{ rows: departmentRows }, { rows: contractRows }] = await Promise.all([
    pool.query<{ name_ar: string }>(departmentQuery.text, departmentQuery.values),
    pool.query<ContractDbRow>(contractsQuery.text, contractsQuery.values),
  ])

  const departmentNameAr = departmentRows[0]?.name_ar ?? ''
  const contractIds = contractRows.map((row) => row.employment_contract_id)

  // Totals and the sheet lock both key off the CURRENT contract population
  // (`contractIds`, from `ec.department_id`), never off `attendance_record.department_id` —
  // a denormalised copy `record-upsert.ts` writes once and never back-fills, so a contract
  // moved to another department mid-period would otherwise draw hours in TWO departments'
  // footers at once (F5). `records` below is that one population, read once and reused for
  // both the cells and the totals that must never disagree with them.
  const [roster, records, sheetsByDate, segments, openEvidence, exempt] = await Promise.all([
    rosterDays(contractIds, start, lastDay, 'payroll'),
    fetchRecords(pool, ctx, contractIds, start, lastDay),
    fetchDailySheetStatuses(pool, ctx, departmentId, start, lastDay),
    // PD-673 R1, one statement each for the WHOLE grid. The grid is 14,136 cells
    // (`grid.ts:82`), so a per-cell read would be 14,136 round trips on one screen; both
    // ride the `Promise.all` the grid already had, so the cost is one round trip on
    // threads it already has rather than two sequential ones.
    loadEffectiveSegments(ctx, contractIds, start, lastDay),
    loadOpenEvidence(
      ctx,
      [...new Set(contractRows.map((row) => row.person_id))],
      start,
      lastDay,
    ),
    // PD-673 R9, the BATCHED form of the exempt predicate, and the reason it is that form:
    // `isFixedPayExempt(contractId, date)` is the single-question spelling, but the grid asks
    // once per CONTRACT-DAY — 456 × 31 in one department, and each question re-reads the
    // contract and re-resolves the policy. `fixedPayExemptVerdicts` reads the contracts in one
    // statement, keeps the key order for `contractSubjects` and memoizes the policy resolution
    // per person-date, so a whole month is a BOUNDED number of round trips instead of N×31.
    // The same call backs `day-facts.ts:441` and `roster-mismatch-detector.job.ts:58`, and it
    // reads CONFIGURATION (the person flag, the contract's pay kind, the resolved rule) rather
    // than attendance rows, so it needs no transaction and the legal-entity scoping `ctx` adds
    // to the queries above is already carried by `contractIds` — those are the department's own
    // scoped contract population, and the predicate reads nothing but those contracts.
    fixedPayExemptVerdicts(contractIds, start, lastDay),
  ])
  const recordIds = records.map((record) => record.id)
  const adjustments = await fetchAdjustments(pool, recordIds)

  const rosterByContract = groupRosterByContract(roster)
  const recordsByContract = groupRecordsByContract(records)

  const built: BuiltRow[] = contractRows.map((contract) =>
    buildRow(
      contract,
      departmentId,
      departmentNameAr,
      period,
      daysInMonth,
      rosterByContract,
      recordsByContract,
      adjustments,
      sheetsByDate,
      segments,
      openEvidence,
      exempt,
    ),
  )

  return { built, departmentNameAr, daysInMonth, records }
}

/** One row of `orderedGridContracts`'s answer — the four fields `paste.service.ts`'s position
 *  matching needs, and nothing a display concern (cells, totals) would add. */
export type OrderedGridContract = {
  employment_contract_id: string
  person_id: string
  person_name_ar: string
  job_no: string | null
}

/**
 * PD-264: the RENDERED row order — `buildGroups`'s own group-by-group, row-in-group order —
 * flattened back to one list. This is the order `GET /attendance/grid` puts on screen
 * (`grid()` below calls `loadBuiltGridRows` too, so there is one walk, not two), and it is
 * the order `paste.service.ts`'s anchor + block position matching must reproduce: two
 * different people sharing one `name_ar` interleave under `buildGroups`'s per-person grouping
 * in a way a bare `ORDER BY person_name_ar, employment_contract_id` over `contractRows` does
 * not, so approximating this from the SQL order alone is exactly the second implementation
 * this extraction exists to prevent.
 */
export async function orderedGridContracts(
  ctx: ScopeContext,
  departmentId: string,
  period: string,
  exceptionsOnly: boolean,
): Promise<OrderedGridContract[]> {
  const { built } = await loadBuiltGridRows(ctx, departmentId, period)
  const groups = buildGroups(built, exceptionsOnly)
  const byContractId = new Map(built.map((row) => [row.row.employment_contract_id, row]))

  const ordered: OrderedGridContract[] = []
  for (const group of groups) {
    for (const row of group.rows) {
      const source = byContractId.get(row.employment_contract_id)
      if (!source) continue
      ordered.push({
        employment_contract_id: row.employment_contract_id,
        person_id: source.personId,
        person_name_ar: source.personNameAr,
        job_no: source.jobNo,
      })
    }
  }
  return ordered
}

async function buildGridResponse(ctx: ScopeContext, query: GridQuery): Promise<GridResponse> {
  const { built, departmentNameAr, daysInMonth, records } = await loadBuiltGridRows(
    ctx,
    query.department,
    query.period,
  )
  // Coverage follows the live contract population already chosen by `loadBuiltGridRows`
  // (`ec.department_id`, the payroll definition). The shared 0408 SQL function keeps
  // attendance independent from the classification operation (PD-542).
  const { start, lastDay } = periodBounds(query.period)
  const classificationCoverage = await readAttendanceClassificationCoverage({
    ctx,
    contractIds: built.map((row) => row.row.employment_contract_id),
    from: start,
    to: lastDay,
  })

  const groups = buildGroups(built, query.exceptions_only)
  const alertsByPerson = await fetchPersonDayAlertsForPeople(
    appPool(),
    ctx,
    groups.map((group) => group.person_id),
    start,
    lastDay,
  )
  const groupsWithPersonDayAlerts = groups.map((group) => {
    const byKind = new Map<GridPersonAlert['kind'], {
      kind: GridPersonAlert['kind']
      severity: GridPersonAlert['severity']
      days: Set<number>
      review_queue_item_ids: Set<string>
    }>()
    for (const alert of alertsByPerson.get(group.person_id) ?? []) {
      const entry = byKind.get(alert.kind) ?? {
        kind: alert.kind,
        severity: alert.severity,
        days: new Set<number>(),
        review_queue_item_ids: new Set<string>(),
      }
      entry.days.add(Number(alert.entry_date.slice(-2)))
      if (alert.review_queue_item_id) entry.review_queue_item_ids.add(alert.review_queue_item_id)
      byKind.set(alert.kind, entry)
    }
    return {
      ...group,
      alerts: [...byKind.values()]
        .map((alert) => ({
          kind: alert.kind,
          severity: alert.severity,
          days: [...alert.days].sort((a, b) => a - b),
          review_queue_item_ids: [...alert.review_queue_item_ids],
        }))
        .sort((a, b) => a.kind.localeCompare(b.kind)),
    }
  })

  let rootTotalSeconds = 0
  const columnAgg = new Map<string, { total: number; people: Set<string> }>()
  for (const record of records) {
    rootTotalSeconds += record.payable_seconds
    let entry = columnAgg.get(record.entry_date)
    if (!entry) {
      entry = { total: 0, people: new Set() }
      columnAgg.set(record.entry_date, entry)
    }
    entry.total += record.payable_seconds
    if (record.payable_seconds !== 0) entry.people.add(record.person_id)
  }

  const lockedDays = await closedMonthDays([query.department], query.period, daysInMonth)
  const lockedDaySet = new Set(lockedDays)
  const columnTotals: GridColumnTotal[] = []
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = dateOf(query.period, day)
    const agg = columnAgg.get(date)
    columnTotals.push({
      day,
      date,
      hours: hoursOf(agg?.total ?? 0),
      headcount: agg?.people.size ?? 0,
      locked: lockedDaySet.has(day),
    })
  }

  const totalRowCount = groups.reduce((sum, group) => sum + group.rows.length, 0)
  const totalPersonCount = groups.length
  const groupsWithAlerts = groupsWithPersonDayAlerts.filter((group) => group.alerts.length > 0).length

  const rootTotals: GridTotals = {
    actual: hoursOf(rootTotalSeconds),
    matloub: sumNullableSeconds(built.map((row) => row.matloubSeconds)),
    basic: null,
    ot_authorised: null,
    ot_unauthorised: null,
    rest: null,
    holiday: null,
  }

  return {
    department_id: query.department,
    department_name_ar: departmentNameAr,
    period: query.period,
    classification_coverage: classificationCoverage.coverage,
    days_in_month: daysInMonth,
    locked_days: lockedDays,
    groups: groupsWithPersonDayAlerts,
    column_totals: columnTotals,
    total_row_count: totalRowCount,
    total_person_count: totalPersonCount,
    groups_with_alerts: groupsWithAlerts,
    totals: rootTotals,
    generated_at: new Date().toISOString(),
    trace_id: ulid(),
  }
}

async function fetchRecords(
  pool: ReturnType<typeof appPool>,
  ctx: ScopeContext,
  contractIds: readonly string[],
  start: string,
  lastDay: string,
): Promise<RecordDbRow[]> {
  if (contractIds.length === 0) return []
  const recordsQuery = scopedByLegalEntity(
    {
      text: `
        SELECT ar.id, ar.employment_contract_id, ar.person_id, ar.entry_date::text AS entry_date,
               ar.device_seconds, ar.payable_seconds, ar.source_flag, ar.out_of_roster,
               EXISTS (SELECT 1 FROM attendance_adjustment aa
                        WHERE aa.attendance_record_id = ar.id
                          AND aa.kind IN ('correction', 'repair', 'discretion')) AS corrected,
               ar.out_of_roster_accepted_at, ar.version,
               pp.out_at AS pair_out_at,
               dc.midnight_split_applied AS dc_midnight_split_applied,
               dc.holiday_seconds AS dc_holiday_seconds,
               dc.basic_seconds AS dc_basic_seconds,
               dc.roster_day_kind AS dc_roster_day_kind
          FROM attendance_record ar
          LEFT JOIN day_classification dc
            ON dc.attendance_record_id = ar.id
           AND dc.legal_entity_id = ar.legal_entity_id
          LEFT JOIN LATERAL (
            SELECT MIN(p.in_at) AS in_at, MAX(p.out_at) AS out_at
              FROM punch_pair p
             WHERE p.person_id = ar.person_id
               AND p.employment_contract_id = ar.employment_contract_id
               AND p.entry_date = ar.entry_date AND ${effectiveSegmentPredicateForDay('p')}
          ) pp ON TRUE
         WHERE ar.employment_contract_id = ANY($1) AND ar.entry_date BETWEEN $2 AND $3
           AND NOT ar.voided_by_reattribution
      `,
      values: [contractIds, start, lastDay],
    },
    ctx,
    'ar.legal_entity_id',
  )
  const { rows } = await pool.query<RecordDbRow>(recordsQuery.text, recordsQuery.values)
  return rows
}

/**
 * F2 — `attendance_record.punch_pair_id` is written by NO caller in this tree
 * (`record-upsert.ts` binds it in neither its INSERT column list nor its `DO UPDATE` set
 * list), so `LEFT JOIN punch_pair pp ON pp.id = ar.punch_pair_id` finds no row and
 * `crosses_midnight` was a constant `false` on every machine-attributed record. The LATERAL
 * aggregate above reads the same `(person_id, employment_contract_id, entry_date)` key
 * `punch_pair` itself carries (`0300:332-333, :304`) and takes the day's first `in_at` and
 * last `out_at` across however many pairs it holds — T08 applies the identical shape at its
 * own three reader sites in this same wave; this is that shape, not a new one.
 */

/** Not scoped separately: every row named here belongs to a record already read back
 *  through the scoped query above, so re-scoping would only re-check what that query
 *  already enforced. */
async function fetchAdjustments(
  pool: ReturnType<typeof appPool>,
  recordIds: readonly string[],
): Promise<Map<string, AdjustmentInfo>> {
  const map = new Map<string, AdjustmentInfo>()
  if (recordIds.length === 0) return map
  const { rows } = await pool.query<{ attendance_record_id: string; note: string | null }>(
    `SELECT attendance_record_id, note FROM attendance_adjustment
      WHERE attendance_record_id = ANY($1) AND kind <> 'grace'
      ORDER BY attendance_record_id, at DESC, seq DESC`,
    [recordIds],
  )
  for (const row of rows) {
    if (!map.has(row.attendance_record_id)) map.set(row.attendance_record_id, { note: row.note })
  }
  return map
}

/**
 * PD-143/PD-244, `grid-support.ts`'s `isLockedStatus` — the ONLY phase-3 cell lock, a signed
 * `daily_sheet` keyed `(department_id, sheet_date)`. One department here, so a flat
 * date-to-state map is enough (`person-month.service.ts`'s sibling reads across several
 * departments and keys one level deeper).
 */
async function fetchDailySheetStatuses(
  pool: ReturnType<typeof appPool>,
  ctx: ScopeContext,
  departmentId: string,
  start: string,
  lastDay: string,
): Promise<Map<string, { status: DailySheetStatus; returnedInternal: boolean }>> {
  const map = new Map<string, { status: DailySheetStatus; returnedInternal: boolean }>()
  const query = scopedByLegalEntity(
    {
      text: `
        SELECT ds.sheet_date::text AS date, ds.status,
               ${RETURNED_INTERNAL_EDIT_EXISTS_SQL} AS returned_internal
          FROM daily_sheet ds
         WHERE ds.department_id = $1 AND ds.sheet_date BETWEEN $2 AND $3
      `,
      values: [departmentId, start, lastDay],
    },
    ctx,
    'ds.legal_entity_id',
  )
  const { rows } = await pool.query<{
    date: string
    status: DailySheetStatus
    returned_internal: boolean
  }>(query.text, query.values)
  for (const row of rows) {
    map.set(row.date, { status: row.status, returnedInternal: row.returned_internal })
  }
  return map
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

function groupRecordsByContract(rows: readonly RecordDbRow[]): Map<string, Map<string, RecordDbRow>> {
  const map = new Map<string, Map<string, RecordDbRow>>()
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

/** `2026-05-24` → `2026-05-25`: the calendar day a forward BR-5a crossing lands on. */
function followingDate(date: string): string {
  const at = new Date(`${date}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + 1)
  return at.toISOString().slice(0, 10)
}

/**
 * P4-FIX-09 — project the record's CURRENT persisted `day_classification` row into
 * `GridCell.midnight_split`. The CLASSIFICATION, not `crosses_midnight`, is the source of
 * truth: a record whose classification did not apply a split (`midnight_split_applied`
 * false) or has no classification row at all keeps a null split, even when it crossed
 * midnight. The holiday date is the orientation the classification itself recorded — a
 * `public_holiday` entry day crosses OUT of the PH and its holiday half falls on the ENTRY
 * day (PD-349); any other kind crosses INTO the following PH day (BR-5a). No human
 * `midnight_ph_decision` is required: the classifier persists the active/default split
 * before one exists.
 */
function projectMidnightSplit(record: RecordDbRow): GridMidnightSplit | null {
  if (!record.dc_midnight_split_applied) return null
  if (record.dc_holiday_seconds === null || record.dc_basic_seconds === null) return null
  const holidayDate =
    record.dc_roster_day_kind === 'public_holiday'
      ? record.entry_date
      : followingDate(record.entry_date)
  return {
    holiday_hours: hoursOf(record.dc_holiday_seconds),
    basic_hours: hoursOf(record.dc_basic_seconds),
    holiday_date: holidayDate,
  }
}

function buildRow(
  contract: ContractDbRow,
  departmentId: string,
  departmentNameAr: string,
  period: string,
  daysInMonth: number,
  rosterByContract: Map<string, Map<string, RosterDay>>,
  recordsByContract: Map<string, Map<string, RecordDbRow>>,
  adjustments: Map<string, AdjustmentInfo>,
  sheetsByDate: Map<string, { status: DailySheetStatus; returnedInternal: boolean }>,
  /** PD-673 R1: the whole grid's effective segments, keyed `${contract}|${date}`. */
  segmentsByKey: Map<string, AttendanceSegment[]>,
  /** PD-673 R1: person-days with an open `unpaired_punch`/`orphan_out`, keyed `${person}|${date}`. */
  openEvidence: Set<string>,
  /**
   * PD-673 R9: the dated, per-contract exempt verdicts for the whole grid, keyed
   * `${contract}|${date}` — `fixed-pay-exempt.ts`'s own `key()`. A MAP LOOKUP per cell, like
   * the two above it: the population was judged once, for the whole grid, before this walk.
   */
  exemptVerdicts: Map<string, FixedPayExemptVerdict>,
): BuiltRow {
  const rosterByDate = rosterByContract.get(contract.employment_contract_id)
  const recordsByDate = recordsByContract.get(contract.employment_contract_id)

  const cells: GridCell[] = []
  let hasException = false
  let actualSeconds = 0
  let requiredSeconds = 0
  let anyCovered = false
  let patternCode: string | null = null
  let patternNameAr: string | null = null

  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = dateOf(period, day)
    const roster = rosterByDate?.get(date)
    const record = recordsByDate?.get(date)
    const outOfRoster = record?.out_of_roster ?? false
    const kind = deriveDayKind(roster?.day_kind ?? null, outOfRoster, date)
    const adjustment = record ? adjustments.get(record.id) : undefined
    const adjusted = adjustment !== undefined
    const outAt = record?.pair_out_at ?? null
    const crossesMidnight = record !== undefined && outAt !== null && toBusinessDate(outAt) !== record.entry_date

    // PD-673 R1: the day's EFFECTIVE segments and whether evidence is open. Both keyed by a
    // MAP LOOKUP, never a query — the population was read once for the whole grid above.
    // `segments` is `[]` on a blank day; `record_id` and `hours` say whether this contract
    // has a recorded day (see `grid.ts:196-215`).
    const segments = segmentsByKey.get(segmentKey(contract.employment_contract_id, date)) ?? []
    const hasOpenEvidence = openEvidence.has(`${contract.person_id}|${date}`)
    // PD-673 R9: THE PREDICATE'S OWN ANSWER, read off the batched verdicts. A MISSING KEY IS
    // `false`, and that is the only safe reading — `fixedPayExemptVerdict` gives the same
    // «never grant an exemption it could not prove» answer for a contract id it could not read,
    // and a day the caller never judged is not a licence to claim the man is exempt.
    const contractExempt = exemptVerdicts.get(`${contract.employment_contract_id}|${date}`)?.exempt === true

    cells.push({
      day,
      date,
      hours: record ? hoursOf(record.payable_seconds) : null,
      kind,
      adjusted,
      corrected: record?.corrected ?? false,
      source: record ? record.source_flag : null,
      crosses_midnight: crossesMidnight,
      locked: isSheetCellLockedForEdit(
        sheetsByDate.get(date)?.status,
        sheetsByDate.get(date)?.returnedInternal ?? false,
      ),
      out_of_roster: outOfRoster,
      out_of_roster_accepted_at: record?.out_of_roster_accepted_at
        ? record.out_of_roster_accepted_at.toISOString()
        : null,
      record_id: record?.id ?? null,
      version: record?.version ?? null,
      midnight_split: record ? projectMidnightSplit(record) : null,
      note: adjustment?.note ?? null,
      segments,
      segment_count: segments.length,
      has_open_evidence: hasOpenEvidence,
      contract_exempt: contractExempt,
    })

    if (outOfRoster || adjusted) hasException = true
    if (record) actualSeconds += record.payable_seconds
    if (roster && roster.source !== 'none') {
      anyCovered = true
      requiredSeconds += roster.required_seconds
    }
    if (roster?.pattern_code && patternCode === null) {
      patternCode = roster.pattern_code
      patternNameAr = roster.pattern_name_ar
    }
  }

  const row: GridContractRow = {
    employment_contract_id: contract.employment_contract_id,
    site_id: contract.site_id,
    department_id: departmentId,
    department_name_ar: departmentNameAr,
    job_title_ar: contract.job_title_ar,
    attendance_type: contract.attendance_type,
    pattern_code: patternCode,
    pattern_name_ar: patternNameAr,
    cells,
    totals: {
      actual: hoursOf(actualSeconds),
      matloub: anyCovered ? hoursOf(requiredSeconds) : null,
      basic: null,
      ot_authorised: null,
      ot_unauthorised: null,
      rest: null,
      holiday: null,
    },
  }

  return {
    personId: contract.person_id,
    personNameAr: contract.person_name_ar,
    jobNo: contract.job_no,
    row,
    hasException,
    actualSeconds,
    matloubSeconds: anyCovered ? requiredSeconds : null,
  }
}

function buildGroups(built: readonly BuiltRow[], exceptionsOnly: boolean): GridPersonGroup[] {
  type PersonAgg = {
    personId: string
    jobNo: string | null
    nameAr: string
    /** `null` once the person's own contracts disagree about which site the group header's
     *  dot should show (S19) — `GridPersonGroup.site_id` is `string`-typed today with no
     *  admitted null, so this stays the first contract's site until that field widens; a
     *  disagreement is recorded on `siteDisagreement` and reported rather than silently
     *  papered over with the wrong dot. */
    siteId: string
    siteDisagreement: boolean
    allRows: GridContractRow[]
    qualifyingRows: GridContractRow[]
    actualSeconds: number
    matloubSeconds: number | null
    anyMatloub: boolean
  }
  const byPerson = new Map<string, PersonAgg>()
  const order: string[] = []

  for (const { personId, personNameAr, jobNo, row, hasException, actualSeconds, matloubSeconds } of built) {
    let agg = byPerson.get(personId)
    if (!agg) {
      agg = {
        personId,
        jobNo,
        nameAr: personNameAr,
        siteId: row.site_id,
        siteDisagreement: false,
        allRows: [],
        qualifyingRows: [],
        actualSeconds: 0,
        matloubSeconds: null,
        anyMatloub: false,
      }
      byPerson.set(personId, agg)
      order.push(personId)
    }
    if (row.site_id !== agg.siteId) agg.siteDisagreement = true
    agg.allRows.push(row)
    if (hasException) agg.qualifyingRows.push(row)
    agg.actualSeconds += actualSeconds
    if (matloubSeconds !== null) {
      agg.anyMatloub = true
      agg.matloubSeconds = (agg.matloubSeconds ?? 0) + matloubSeconds
    }
  }

  const groups: GridPersonGroup[] = []
  for (const personId of order) {
    const agg = byPerson.get(personId)
    if (!agg) continue
    const rows = exceptionsOnly ? agg.qualifyingRows : agg.allRows
    if (exceptionsOnly && rows.length === 0) continue
    groups.push({
      person_id: agg.personId,
      job_no: agg.jobNo,
      name_ar: agg.nameAr,
      // PD-247: contracts at different sites → no single dot, never the first one's.
      site_id: agg.siteDisagreement ? null : agg.siteId,
      contract_count: agg.allRows.length,
      alerts: [],
      totals: {
        actual: hoursOf(agg.actualSeconds),
        matloub: agg.anyMatloub ? hoursOf(agg.matloubSeconds ?? 0) : null,
        basic: null,
        ot_authorised: null,
        ot_unauthorised: null,
        rest: null,
        holiday: null,
      },
      rows,
    })
  }
  return groups
}
