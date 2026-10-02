import { ulid } from 'ulid'
import type { AttendanceSegment } from '@tajwal/contracts'
import type {
  AttendanceDayFact,
  AttendanceType,
  ClassificationCoverage,
  PersonDayAlert,
  PersonDayAlertKind,
  PersonDayTotal,
  PersonMonthContractStrip,
  PersonMonthDayCell,
  PersonMonthQuery,
  PersonMonthResponse,
  PersonMonthTotals,
  QueueSeverity,
  SourceFlag,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { toBusinessDate } from '../../../platform/time.js'
import { rosterDays, type RosterDay } from '../../rostering/index.js'
import {
  effectiveSegmentPredicateForDay,
  loadEffectiveSegments,
  loadOpenEvidence,
  loadSupersededSegments,
} from '../segments/effective-segments.js'
import { attendanceDayFacts, summariseAttendanceDays, sumAttendanceSummaries } from '../facts/day-facts.js'
import {
  fixedPayExemptVerdicts,
  type FixedPayExemptVerdict,
} from '../facts/fixed-pay-exempt.js'
import {
  deriveDayKind,
  hoursOrNull,
  isLockedStatus,
  periodBounds,
  scopedByLegalEntity,
  sumNullableSecondsObject,
  type DailySheetStatus,
} from './grid-support.js'
import { readAttendanceClassificationCoverage } from './classification-coverage-reader.js'
import { closedMonthDays } from './closed-month-days.js'

/**
 * `GET /attendance/person-month?person=&period=` (spec §4, T-4; P3-T11a).
 *
 * A plain function, not a class: `GridService.personMonth` is one method on the shared
 * interface, and `grid.service.ts` wires this in directly rather than duplicating the body
 * — `PgGridService` is the one object `grid.factories.ts` returns.
 */
export async function personMonth(ctx: ScopeContext, query: PersonMonthQuery): Promise<PersonMonthResponse> {
  const pool = appPool()
  const { start, end, lastDay, daysInMonth } = periodBounds(query.period)

  const personQuery = scopedByLegalEntity(
    { text: 'SELECT id, name_ar, master_job_number AS job_no FROM person WHERE id = $1', values: [query.person] },
    ctx,
    'legal_entity_id',
  )
  const { rows: personRows } = await pool.query<{ id: string; name_ar: string; job_no: string | null }>(
    personQuery.text,
    personQuery.values,
  )
  const person = personRows[0]
  if (!person) throw new Error(`person ${query.person} does not exist`)

  // Scoped INNER, ordered OUTER — see `grid.service.ts`'s identical note: `scoped()`
  // appends its predicate at the very end of the text, so a query carrying its own
  // trailing `ORDER BY` cannot be scoped directly.
  const contractsInner = scopedByLegalEntity(
    {
      text: `
        SELECT ec.id AS employment_contract_id, ec.person_id, ec.department_id,
               department.name_ar AS department_name_ar, ec.site_id, site.name_ar AS site_name_ar,
               ec.attendance_type, jt.name_ar AS job_title_ar,
               ec.effective_from::text AS effective_from, ec.effective_to::text AS effective_to
          FROM employment_contract ec
          LEFT JOIN department ON department.id = ec.department_id
          JOIN site ON site.id = ec.site_id
          JOIN job_title jt ON jt.id = ec.job_title_id
         WHERE ec.person_id = $1
           AND ec.effective_from < $3
           AND (ec.effective_to IS NULL OR ec.effective_to > $2)
      `,
      values: [query.person, start, end],
    },
    ctx,
    'ec.legal_entity_id',
  )
  const contractsQuery = {
    text: `SELECT * FROM (${contractsInner.text}) contracts ORDER BY employment_contract_id`,
    values: contractsInner.values,
  }
  const { rows: contractRows } = await pool.query<ContractDbRow>(contractsQuery.text, contractsQuery.values)
  const contractIds = contractRows.map((row) => row.employment_contract_id)
  const departmentIds = [
    ...new Set(contractRows.map((row) => row.department_id).filter((id): id is string => id !== null)),
  ]

  const [roster, records, sheetsByDepartment, alerts, contractBuckets, dayFacts, classificationCoverage, lockedDays, segmentsByKey, supersededByKey, openEvidence, exemptVerdicts] = await Promise.all([
    rosterDays(contractIds, start, lastDay, 'payroll'),
    fetchRecords(pool, ctx, contractIds, start, lastDay),
    fetchDailySheetStatuses(pool, ctx, departmentIds, start, lastDay),
    fetchPersonDayAlerts(pool, ctx, query.person, start, lastDay),
    fetchContractBuckets(pool, ctx, contractIds, start, lastDay),
    // G-21: lateness and absence are the day-facts module's judgement, consumed here —
    // this read carries no grace, no absence definition and no lateness formula.
    attendanceDayFacts(ctx, { employmentContractIds: contractIds, from: start, to: lastDay }),
    readAttendanceClassificationCoverage({ ctx, contractIds, from: start, to: lastDay }),
    closedMonthDays(departmentIds, query.period, daysInMonth),
    // PD-673 R1/R2: ONE statement each for the whole month, and the superseded one only when
    // the caller asked. A person-month is 31 × contracts cells, so a per-cell read is the
    // same N+1 the grid avoids; and the superseded evidence is empty on almost every cell of
    // almost every month, which is why it is opt-in rather than always shipped.
    loadEffectiveSegments(ctx, contractIds, start, lastDay),
    query.include_superseded
      ? loadSupersededSegments(ctx, contractIds, start, lastDay)
      : Promise.resolve(new Map<string, AttendanceSegment[]>()),
    // PD-673 R6/R9 — the SAME two batched readers the grid uses, with the SAME predicates:
    // one statement per person and one per contract set for the whole month, never a per-cell
    // read on a 31 × contracts payload. `loadOpenEvidence` is person-grain by construction
    // (`${person_id}|${date}`, `effective-segments.ts:250-283`) and `fixedPayExemptVerdicts`
    // is keyed `${contract_id}|${date}` — the two keys are the two grains, and both are read
    // here rather than re-derived, so T-1 and T-4 cannot drift apart on either flag.
    loadOpenEvidence(ctx, [query.person], start, lastDay),
    fixedPayExemptVerdicts(contractIds, start, lastDay),
  ])
  const recordIds = records.map((record) => record.id)
  const adjusted = await fetchAdjustedRecordIds(pool, recordIds)

  const rosterByContract = groupByContract(roster, (row) => row.employment_contract_id, (row) => row.date)
  const factsByContract = groupByContract(dayFacts, (row) => row.employment_contract_id, (row) => row.date)
  const recordsByContract = groupByContract(records, (row) => row.employment_contract_id, (row) => row.entry_date)

  const rows: PersonMonthContractStrip[] = []
  const rowTotalsList: PersonMonthTotals[] = []
  for (const contract of contractRows) {
    const coverage = classificationCoverage.contracts.get(contract.employment_contract_id)
    if (!coverage) throw new Error(`classification coverage omitted contract ${contract.employment_contract_id}`)
    const sheetsByDate =
      contract.department_id !== null ? (sheetsByDepartment.get(contract.department_id) ?? new Map()) : new Map()
    const { strip, totals } = buildStrip(
      contract,
      query.period,
      daysInMonth,
      start,
      end,
      rosterByContract.get(contract.employment_contract_id),
      recordsByContract.get(contract.employment_contract_id),
      adjusted,
      sheetsByDate,
      contractBuckets.get(contract.employment_contract_id),
      factsByContract.get(contract.employment_contract_id) ?? new Map(),
      coverage,
      segmentsByKey,
      supersededByKey,
      openEvidence,
      exemptVerdicts,
    )
    rows.push(strip)
    rowTotalsList.push(totals)
  }

  const recordsByDate = groupAll(records, (row) => row.entry_date)
  const worstAlertByDate = worstAlertPerDate(alerts)
  const personDays: PersonDayTotal[] = []
  let recordedDays = 0
  let zeroDays = 0
  let outOfRosterDays = 0
  let unacceptedOutOfRosterDays = 0
  let adjustedDays = 0

  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${query.period}-${String(day).padStart(2, '0')}`
    const dayRecords = recordsByDate.get(date) ?? []
    const recordCount = dayRecords.length
    const totalSeconds = dayRecords.reduce((sum, row) => sum + row.payable_seconds, 0)
    const claimantCount = dayRecords.filter((row) => row.payable_seconds !== 0).length

    personDays.push({
      day,
      date,
      payable_seconds: recordCount > 0 ? { seconds: totalSeconds } : null,
      hours: recordCount > 0 ? hoursOrNull(totalSeconds) : null,
      claimant_contract_count: claimantCount,
      record_count: recordCount,
      alert: worstAlertByDate.get(date) ?? null,
    })

    if (recordCount > 0) {
      recordedDays += 1
      if (totalSeconds === 0) zeroDays += 1
      if (dayRecords.some((row) => row.out_of_roster)) outOfRosterDays += 1
      if (dayRecords.some((row) => row.out_of_roster && row.out_of_roster_accepted_at === null)) {
        unacceptedOutOfRosterDays += 1
      }
      if (dayRecords.some((row) => adjusted.has(row.id))) adjustedDays += 1
    }
  }

  const deviceTotal = records.reduce((sum, row) => sum + row.device_seconds, 0)
  const payableTotal = records.reduce((sum, row) => sum + row.payable_seconds, 0)

  const totals: PersonMonthTotals = {
    device: { seconds: deviceTotal },
    payable: { seconds: payableTotal },
    required: sumNullableSecondsObject(rowTotalsList.map((row) => (row.required ? row.required.seconds : null))),
    // Phase 4's five buckets, server-side over the person's contracts (PD-352). `null` when
    // no contract has a classified day — the same «not computed yet» the strips carry, never
    // a fabricated zero (INV-7/INV-9) — and the exact sum when at least one does.
    basic: sumNullableSecondsObject(rowTotalsList.map((row) => (row.basic ? row.basic.seconds : null))),
    ot_authorised: sumNullableSecondsObject(
      rowTotalsList.map((row) => (row.ot_authorised ? row.ot_authorised.seconds : null)),
    ),
    ot_unauthorised: sumNullableSecondsObject(
      rowTotalsList.map((row) => (row.ot_unauthorised ? row.ot_unauthorised.seconds : null)),
    ),
    rest: sumNullableSecondsObject(rowTotalsList.map((row) => (row.rest ? row.rest.seconds : null))),
    holiday: sumNullableSecondsObject(rowTotalsList.map((row) => (row.holiday ? row.holiday.seconds : null))),
    recorded_days: recordedDays,
    zero_days: zeroDays,
    out_of_roster_days: outOfRosterDays,
    unaccepted_out_of_roster_days: unacceptedOutOfRosterDays,
    adjusted_days: adjustedDays,
  }

  return {
    person_id: person.id,
    person_name_ar: person.name_ar,
    job_no: person.job_no,
    period: query.period,
    days_in_month: daysInMonth,
    classification_coverage: classificationCoverage.coverage,
    rows,
    total_row_count: rows.length,
    totals,
    attendance: sumAttendanceSummaries(rows.map((row) => row.attendance)),
    person_days: personDays,
    alerts,
    locked_days: lockedDays,
    trace_id: ulid(),
  }
}

type ContractDbRow = {
  employment_contract_id: string
  /** The contract's owner — the person-day grain of `has_open_evidence` (PD-673 R6). */
  person_id: string
  department_id: string | null
  department_name_ar: string | null
  site_id: string
  site_name_ar: string
  attendance_type: AttendanceType
  job_title_ar: string
  effective_from: string
  effective_to: string | null
}

type RecordDbRow = {
  id: string
  employment_contract_id: string
  entry_date: string
  device_seconds: number
  payable_seconds: number
  source_flag: SourceFlag
  corrected: boolean
  out_of_roster: boolean
  out_of_roster_accepted_at: Date | null
  suggested_seconds: number | null
  times_unknown: boolean
  manual_out_at: Date | null
  pair_out_at: Date | null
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
        SELECT ar.id, ar.employment_contract_id, ar.entry_date::text AS entry_date,
               ar.device_seconds, ar.payable_seconds, ar.source_flag, ar.out_of_roster,
               EXISTS (SELECT 1 FROM attendance_adjustment aa
                        WHERE aa.attendance_record_id = ar.id
                          AND aa.kind IN ('correction', 'repair', 'discretion')) AS corrected,
               ar.out_of_roster_accepted_at, ar.suggested_seconds, ar.times_unknown,
               ar.manual_out_at, pp.out_at AS pair_out_at
          FROM attendance_record ar
          LEFT JOIN LATERAL (
            SELECT MIN(p.in_at) AS in_at, MAX(p.out_at) AS out_at
              FROM punch_pair p
             WHERE p.person_id = ar.person_id
               AND p.employment_contract_id = ar.employment_contract_id
               AND p.entry_date = ar.entry_date AND ${effectiveSegmentPredicateForDay('p')}
          ) pp ON TRUE
         WHERE ar.employment_contract_id = ANY($1) AND ar.entry_date BETWEEN $2 AND $3
      `,
      values: [contractIds, start, lastDay],
    },
    ctx,
    'ar.legal_entity_id',
  )
  const { rows } = await pool.query<RecordDbRow>(recordsQuery.text, recordsQuery.values)
  return rows
}

/** F2 — see `grid.service.ts`'s identical note: `punch_pair_id` is written by no caller in
 *  this tree, so the join must aggregate `punch_pair` by its own (person, contract, entry
 *  date) key rather than follow a column nothing sets. */

/** Phase 4's five per-contract buckets, in integer seconds (`record.ts`'s `PersonMonthTotals`). */
type ContractBuckets = {
  basic_seconds: number
  ot_authorised_seconds: number
  ot_unauthorised_seconds: number
  rest_seconds: number
  holiday_seconds: number
}

/**
 * Phase 4's five per-contract buckets (P4-FIX-17, PD-352): the person-month READ fills them
 * from `day_classification`, not from N client calls to `/classification/summary?contract=`
 * (`spec.md` §5's T-4 bullet, «per-contract bucket columns from the summary filtered by
 * contract», routed through the response the screen already reads).
 *
 * ONE aggregate statement grouped by `employment_contract_id` — scoped INNER, aggregated
 * OUTER, the same shape the contract query above uses, because `scoped()` appends its
 * predicate at the very end of the text and a trailing `GROUP BY` cannot carry it.
 *
 * A contract with NO classified day in the period is ABSENT from the map — the LEFT JOIN's
 * semantics — so `buildStrip` keeps its five fields `null`. That is deliberate and load-
 * bearing: `day_classification`'s own contract documents these fields as «Phase 4's», and a
 * zero would be the claim «the man worked no overtime», which is a different statement from
 * «this system has not classified the day» (INV-7/INV-9). A contract that HAS a classified
 * day carries `{ seconds: 0 }` for a bucket that summed to zero, which is a real statement.
 */
async function fetchContractBuckets(
  pool: ReturnType<typeof appPool>,
  ctx: ScopeContext,
  contractIds: readonly string[],
  start: string,
  lastDay: string,
): Promise<Map<string, ContractBuckets>> {
  const map = new Map<string, ContractBuckets>()
  if (contractIds.length === 0) return map
  const inner = scopedByLegalEntity(
    {
      text: `
        SELECT dc.employment_contract_id,
               dc.basic_seconds, dc.authorised_overtime_seconds, dc.unauthorised_overtime_seconds,
               dc.rest_day_seconds, dc.holiday_seconds
          FROM day_classification dc
         WHERE dc.employment_contract_id = ANY($1)
           AND dc.entry_date BETWEEN $2 AND $3
      `,
      values: [contractIds, start, lastDay],
    },
    ctx,
    'dc.legal_entity_id',
  )
  const statement = {
    text: `SELECT employment_contract_id,
                  SUM(basic_seconds)::int AS basic_seconds,
                  SUM(authorised_overtime_seconds)::int AS ot_authorised_seconds,
                  SUM(unauthorised_overtime_seconds)::int AS ot_unauthorised_seconds,
                  SUM(rest_day_seconds)::int AS rest_seconds,
                  SUM(holiday_seconds)::int AS holiday_seconds
             FROM (${inner.text}) classified
            GROUP BY employment_contract_id`,
    values: inner.values,
  }
  const { rows } = await pool.query<ContractBuckets & { employment_contract_id: string }>(
    statement.text,
    statement.values,
  )
  for (const row of rows) {
    map.set(row.employment_contract_id, {
      basic_seconds: row.basic_seconds,
      ot_authorised_seconds: row.ot_authorised_seconds,
      ot_unauthorised_seconds: row.ot_unauthorised_seconds,
      rest_seconds: row.rest_seconds,
      holiday_seconds: row.holiday_seconds,
    })
  }
  return map
}

/** Not scoped separately — see `grid.service.ts`'s identical note: every row here belongs
 *  to a record the scoped query above already read back. */
async function fetchAdjustedRecordIds(
  pool: ReturnType<typeof appPool>,
  recordIds: readonly string[],
): Promise<Set<string>> {
  if (recordIds.length === 0) return new Set()
  const { rows } = await pool.query<{ attendance_record_id: string }>(
    `SELECT DISTINCT attendance_record_id FROM attendance_adjustment
      WHERE attendance_record_id = ANY($1) AND kind <> 'grace'`,
    [recordIds],
  )
  return new Set(rows.map((row) => row.attendance_record_id))
}

/** PD-143/PD-244 — see `grid.service.ts`'s identical note. A person's contracts can span
 *  several departments (T-4 is a PERSON's month, not one department's), so this keys one
 *  level deeper than the grid's own flat map. */
async function fetchDailySheetStatuses(
  pool: ReturnType<typeof appPool>,
  ctx: ScopeContext,
  departmentIds: readonly string[],
  start: string,
  lastDay: string,
): Promise<Map<string, Map<string, DailySheetStatus>>> {
  const map = new Map<string, Map<string, DailySheetStatus>>()
  if (departmentIds.length === 0) return map
  const query = scopedByLegalEntity(
    {
      text: `
        SELECT department_id, sheet_date::text AS date, status
          FROM daily_sheet ds
         WHERE ds.department_id = ANY($1) AND ds.sheet_date BETWEEN $2 AND $3
      `,
      values: [departmentIds, start, lastDay],
    },
    ctx,
    'ds.legal_entity_id',
  )
  const { rows } = await pool.query<{ department_id: string; date: string; status: DailySheetStatus }>(
    query.text,
    query.values,
  )
  for (const row of rows) {
    let byDate = map.get(row.department_id)
    if (!byDate) {
      byDate = new Map()
      map.set(row.department_id, byDate)
    }
    byDate.set(row.date, row.status)
  }
  return map
}

type AlertEvidenceContribution = {
  attendance_record_id: string
  employment_contract_id: string
  site_id: string
  payable_seconds: number
  in_at: string | null
  out_at: string | null
  times_unknown: boolean
}

type AlertRow = {
  id: string
  kind: PersonDayAlertKind
  severity: QueueSeverity
  subject_ref: { person_id: string; entry_date: string }
  evidence: {
    total_payable_seconds: number
    threshold_seconds: number
    degraded_to_day_sum: boolean
    contributions: AlertEvidenceContribution[]
  }
  blocks_close: boolean
}

type ContributionEnrichment = { department_id: string | null; department_name_ar: string | null; site_name_ar: string }

/**
 * F20/M7 — a READ of what T08's `AlertsService.personDay()` already wrote to
 * `review_queue_item` (`records/alerts.service.ts`), never a CALL to it: that service is a
 * DETECTOR — it opens its own transaction and INSERTs a row (raising once per person-day)
 * — and calling a write from a GET would raise queue items on every read, ~456×31 times
 * over the perf corpus. `subject_ref`/`SUBJECT_REF_KEYS` key both kinds on exactly
 * `{person_id, entry_date}` (`queue.ts:100-101, :187-188`), and the evidence shape is
 * PD-199's, written verbatim by `alerts.service.ts:89-102`.
 *
 * The evidence's own `contributions` carry `site_id` but not `department_id` /
 * `department_name_ar` / `site_name_ar` (PD-199 notes the shape is short of what a screen
 * needs) — `PersonDayContribution` wants all four, so they are re-read off
 * `attendance_record` by id rather than invented as `null`/`''`.
 */
async function fetchPersonDayAlerts(
  pool: ReturnType<typeof appPool>,
  ctx: ScopeContext,
  personId: string,
  start: string,
  lastDay: string,
): Promise<PersonDayAlert[]> {
  const itemsQuery = scopedByLegalEntity(
    {
      text: `
        SELECT id, kind, severity, subject_ref, evidence, blocks_close
          FROM review_queue_item q
         WHERE q.kind IN ('over_16h_person_day', 'over_24h_person_day')
           AND q.status <> 'resolved'
           AND q.subject_ref ->> 'person_id' = $1
           AND (q.subject_ref ->> 'entry_date')::date BETWEEN $2 AND $3
      `,
      values: [personId, start, lastDay],
    },
    ctx,
    'q.legal_entity_id',
  )
  const { rows } = await pool.query<AlertRow>(itemsQuery.text, itemsQuery.values)
  if (rows.length === 0) return []

  const recordIds = [
    ...new Set(rows.flatMap((row) => row.evidence.contributions.map((c) => c.attendance_record_id))),
  ]
  const enrichment = await fetchContributionEnrichment(pool, ctx, recordIds)

  return buildPersonDayAlerts(rows, enrichment)
}

/** Batched variant for the department grid: one scoped queue read for all visible people. */
export async function fetchPersonDayAlertsForPeople(
  pool: ReturnType<typeof appPool>,
  ctx: ScopeContext,
  personIds: readonly string[],
  start: string,
  lastDay: string,
): Promise<ReadonlyMap<string, readonly PersonDayAlert[]>> {
  const grouped = new Map<string, PersonDayAlert[]>()
  if (personIds.length === 0) return grouped

  const itemsQuery = scopedByLegalEntity(
    {
      text: `
        SELECT id, kind, severity, subject_ref, evidence, blocks_close
          FROM review_queue_item q
         WHERE q.kind IN ('over_16h_person_day', 'over_24h_person_day')
           AND q.status <> 'resolved'
           AND q.subject_ref ->> 'person_id' = ANY($1::text[])
           AND (q.subject_ref ->> 'entry_date')::date BETWEEN $2 AND $3
      `,
      values: [personIds, start, lastDay],
    },
    ctx,
    'q.legal_entity_id',
  )
  const { rows } = await pool.query<AlertRow>(itemsQuery.text, itemsQuery.values)
  if (rows.length === 0) return grouped

  const recordIds = [
    ...new Set(rows.flatMap((row) => row.evidence.contributions.map((c) => c.attendance_record_id))),
  ]
  const enrichment = await fetchContributionEnrichment(pool, ctx, recordIds)
  for (const alert of buildPersonDayAlerts(rows, enrichment)) {
    const personAlerts = grouped.get(alert.person_id) ?? []
    personAlerts.push(alert)
    grouped.set(alert.person_id, personAlerts)
  }
  return grouped
}

function buildPersonDayAlerts(
  rows: readonly AlertRow[],
  enrichment: ReadonlyMap<string, ContributionEnrichment>,
): PersonDayAlert[] {
  return rows.map((row) => ({
    person_id: row.subject_ref.person_id,
    entry_date: row.subject_ref.entry_date,
    kind: row.kind,
    severity: row.severity,
    total_seconds: { seconds: row.evidence.total_payable_seconds },
    threshold_seconds: { seconds: row.evidence.threshold_seconds },
    blocks_close: row.blocks_close,
    degraded_to_day_sum: row.evidence.degraded_to_day_sum,
    contributions: row.evidence.contributions.map((c) => {
      const info = enrichment.get(c.attendance_record_id)
      return {
        attendance_record_id: c.attendance_record_id,
        employment_contract_id: c.employment_contract_id,
        department_id: info?.department_id ?? null,
        department_name_ar: info?.department_name_ar ?? null,
        site_id: c.site_id,
        site_name_ar: info?.site_name_ar ?? '',
        payable_seconds: { seconds: c.payable_seconds },
        in_at: c.in_at,
        out_at: c.out_at,
        times_unknown: c.times_unknown,
      }
    }),
    review_queue_item_id: row.id,
  }))
}

async function fetchContributionEnrichment(
  pool: ReturnType<typeof appPool>,
  ctx: ScopeContext,
  recordIds: readonly string[],
): Promise<Map<string, ContributionEnrichment>> {
  const map = new Map<string, ContributionEnrichment>()
  if (recordIds.length === 0) return map
  const query = scopedByLegalEntity(
    {
      text: `
        SELECT ar.id, ar.department_id, d.name_ar AS department_name_ar, s.name_ar AS site_name_ar
          FROM attendance_record ar
          JOIN site s ON s.id = ar.site_id
          LEFT JOIN department d ON d.id = ar.department_id
         WHERE ar.id = ANY($1)
      `,
      values: [recordIds],
    },
    ctx,
    'ar.legal_entity_id',
  )
  const { rows } = await pool.query<{
    id: string
    department_id: string | null
    department_name_ar: string | null
    site_name_ar: string
  }>(query.text, query.values)
  for (const row of rows) {
    map.set(row.id, {
      department_id: row.department_id,
      department_name_ar: row.department_name_ar,
      site_name_ar: row.site_name_ar,
    })
  }
  return map
}

/** `PersonDayTotal.alert` — "the WORSE of the day's alerts" (`record.ts:910`);
 *  `over_24h_person_day` (`severity: 'critical'`) is always worse than `over_16h_person_day`
 *  (`severity: 'normal'`) — PD-165's two independent, non-laddered thresholds. */
function worstAlertPerDate(alerts: readonly PersonDayAlert[]): Map<string, PersonDayAlertKind> {
  const map = new Map<string, PersonDayAlertKind>()
  for (const alert of alerts) {
    const current = map.get(alert.entry_date)
    if (current === undefined || (current === 'over_16h_person_day' && alert.kind === 'over_24h_person_day')) {
      map.set(alert.entry_date, alert.kind)
    }
  }
  return map
}

function groupByContract<T>(
  rows: readonly T[],
  contractOf: (row: T) => string,
  keyOf: (row: T) => string,
): Map<string, Map<string, T>> {
  const map = new Map<string, Map<string, T>>()
  for (const row of rows) {
    const contractId = contractOf(row)
    let byKey = map.get(contractId)
    if (!byKey) {
      byKey = new Map()
      map.set(contractId, byKey)
    }
    byKey.set(keyOf(row), row)
  }
  return map
}

function groupAll<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const row of rows) {
    const key = keyOf(row)
    const list = map.get(key)
    if (list) list.push(row)
    else map.set(key, [row])
  }
  return map
}

function daysBetween(from: string, to: string): number {
  const msPerDay = 86_400_000
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / msPerDay)
}

/**
 * A day the facts module returned nothing for — only possible when the contract fell out of
 * the caller's scope between the two reads. Rendered as «بلا سياسة غياب», never as absent.
 */
function unjudgedDay(employmentContractId: string, date: string): AttendanceDayFact {
  return {
    employment_contract_id: employmentContractId,
    date,
    status: 'not_assessed',
    absence_rule_id: null,
    pending_reasons: [],
    lateness: null,
    lateness_not_assessed: null,
    leave_paid: null,
  }
}

function buildStrip(
  contract: ContractDbRow,
  period: string,
  daysInMonth: number,
  periodStart: string,
  periodEnd: string,
  rosterByDate: Map<string, RosterDay> | undefined,
  recordsByDate: Map<string, RecordDbRow> | undefined,
  adjustedRecordIds: Set<string>,
  sheetsByDate: Map<string, DailySheetStatus>,
  buckets: ContractBuckets | undefined,
  factsByDate: Map<string, AttendanceDayFact>,
  classificationCoverage: ClassificationCoverage,
  /** PD-673 R1: the month's effective segments, keyed `${contract}|${date}`. */
  segmentsByKey: Map<string, AttendanceSegment[]>,
  /** PD-673 R2: the superseded evidence, read only when `include_superseded=true`. */
  supersededByKey: Map<string, AttendanceSegment[]>,
  /** PD-673 R6: the open `unpaired_punch` / `orphan_out` person-days, keyed `${person}|${date}`. */
  openEvidence: Set<string>,
  /** PD-673 R9: the dated per-contract exemption, keyed `${contract_id}|${date}`. */
  exemptVerdicts: Map<string, FixedPayExemptVerdict>,
): { strip: PersonMonthContractStrip; totals: PersonMonthTotals } {
  const cells: PersonMonthDayCell[] = []
  let deviceSeconds = 0
  let payableSeconds = 0
  let requiredSeconds = 0
  let anyCovered = false
  let recordedDays = 0
  let zeroDays = 0
  let outOfRosterDays = 0
  let unacceptedOutOfRosterDays = 0
  let adjustedDays = 0

  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${period}-${String(day).padStart(2, '0')}`
    const roster = rosterByDate?.get(date)
    const record = recordsByDate?.get(date)
    const outOfRoster = record?.out_of_roster ?? false
    const dayKind = deriveDayKind(roster?.day_kind ?? null, outOfRoster, date)
    const isAdjusted = record !== undefined && adjustedRecordIds.has(record.id)
    const outAt = record ? (record.manual_out_at ?? record.pair_out_at) : null
    const crossesMidnight = record !== undefined && outAt !== null && toBusinessDate(outAt) !== record.entry_date

    // PD-673 R1/R2, both map lookups off the month's two batched reads — never a query per
    // cell. `supersededByKey` is an EMPTY map on every default call, which is why
    // `superseded_segments` is `[]` and not `null`: a client branches on the flag it sent.
    const cellKey = `${contract.employment_contract_id}|${date}`
    const segments = segmentsByKey.get(cellKey) ?? []
    const superseded = supersededByKey.get(cellKey) ?? []
    // PD-673 R6/R9, the SAME two predicates `grid.service.ts:641,646` writes onto a grid
    // cell — a person-day flag and a dated per-contract flag, each answered from the month's
    // one batched read. No second implementation of either predicate exists in this service,
    // and neither is derivable from anything else on the cell (record.ts's own comments).
    const hasOpenEvidence = openEvidence.has(`${contract.person_id}|${date}`)
    const contractExempt = exemptVerdicts.get(cellKey)?.exempt === true

    cells.push({
      day,
      date,
      attendance_record_id: record?.id ?? null,
      payable_seconds: record ? { seconds: record.payable_seconds } : null,
      hours: record ? hoursOrNull(record.payable_seconds) : null,
      day_kind: dayKind,
      source: record ? record.source_flag : null,
      corrected: record?.corrected ?? false,
      adjusted: isAdjusted,
      crosses_midnight: crossesMidnight,
      out_of_roster: outOfRoster,
      out_of_roster_accepted: record ? record.out_of_roster_accepted_at !== null : false,
      times_unknown: record?.times_unknown ?? false,
      locked: isLockedStatus(sheetsByDate.get(date)),
      suggested_seconds: record?.suggested_seconds != null ? { seconds: record.suggested_seconds } : null,
      attendance: factsByDate.get(date) ?? unjudgedDay(contract.employment_contract_id, date),
      segments,
      superseded_segments: superseded,
      has_open_evidence: hasOpenEvidence,
      contract_exempt: contractExempt,
    })

    if (record) {
      deviceSeconds += record.device_seconds
      payableSeconds += record.payable_seconds
      recordedDays += 1
      if (record.payable_seconds === 0) zeroDays += 1
      if (record.out_of_roster) {
        outOfRosterDays += 1
        if (record.out_of_roster_accepted_at === null) unacceptedOutOfRosterDays += 1
      }
      if (isAdjusted) adjustedDays += 1
    }
    if (roster && roster.source !== 'none') {
      anyCovered = true
      requiredSeconds += roster.required_seconds
    }
  }

  const employedFrom = contract.effective_from > periodStart ? contract.effective_from : periodStart
  const contractEndExclusive =
    contract.effective_to !== null && contract.effective_to < periodEnd ? contract.effective_to : periodEnd
  const employedDays = Math.max(0, daysBetween(employedFrom, contractEndExclusive))

  const totals: PersonMonthTotals = {
    device: { seconds: deviceSeconds },
    payable: { seconds: payableSeconds },
    required: anyCovered ? { seconds: requiredSeconds } : null,
    // PD-352: `null` when no day of this contract in the period has a `day_classification`
    // row — «not computed yet», never a zero (INV-7/INV-9) — and the contract's own sums
    // otherwise. The mapping is `basic ← basic_seconds`, `ot_authorised ←
    // authorised_overtime_seconds`, `ot_unauthorised ← unauthorised_overtime_seconds`,
    // `rest ← rest_day_seconds`, `holiday ← holiday_seconds`.
    basic: buckets ? { seconds: buckets.basic_seconds } : null,
    ot_authorised: buckets ? { seconds: buckets.ot_authorised_seconds } : null,
    ot_unauthorised: buckets ? { seconds: buckets.ot_unauthorised_seconds } : null,
    rest: buckets ? { seconds: buckets.rest_seconds } : null,
    holiday: buckets ? { seconds: buckets.holiday_seconds } : null,
    recorded_days: recordedDays,
    zero_days: zeroDays,
    out_of_roster_days: outOfRosterDays,
    unaccepted_out_of_roster_days: unacceptedOutOfRosterDays,
    adjusted_days: adjustedDays,
  }

  const strip: PersonMonthContractStrip = {
    employment_contract_id: contract.employment_contract_id,
    classification_coverage: classificationCoverage,
    job_title_ar: contract.job_title_ar,
    department_id: contract.department_id,
    department_name_ar: contract.department_name_ar,
    site_id: contract.site_id,
    site_name_ar: contract.site_name_ar,
    attendance_type: contract.attendance_type,
    employed_days: employedDays,
    cells,
    totals,
    attendance: summariseAttendanceDays(cells.map((cell) => cell.attendance)),
  }

  return { strip, totals }
}
