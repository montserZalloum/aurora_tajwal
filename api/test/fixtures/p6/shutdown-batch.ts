import type { OrgFixture } from '../p1/index.js'
import { seedLookupsFixture } from '../p1/index.js'
import { seedRosterCoverFixture } from '../p2/index.js'
import { seedAttendanceMonthFixture, seedAttendanceRuleLayer, seedReviewQueueItemFixture } from '../p3/index.js'
import { seedReasonCode } from '../p0/index.js'
import type { TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'
import type { ChainFixture, ChainFixtureStation } from './chains.js'
import { seedApprovalActionFixture } from './chains.js'
import type { StationActorFixture } from './actors.js'
import { seedChainWorld } from './subjects.js'
import type { ChainWorldActors } from './subjects.js'

/**
 * Legacy worker-day benchmark fixture retained for the phase-2/3 performance case.
 * P1 batch tests use signed daily sheets in `workflow/approval-routing`.
 *
 * Task P6-T02-C — the 456 × 31 shutdown batch fixture (spec §2.5, §6; gate.md M3,
 * `perf/batch-14136.perf.ts`). The shutdown department's population from
 * `packages/seed-data` (`SHD`, `packages/seed-data/src/core.ts:43` — 456 headcount),
 * 31 entry days of 2026-05, all placed at the supervisor station, 25 flagged — five
 * each — so a batch approves 14,111 and excludes 25 (spec §6's own numbers).
 *
 * **BULK, ON PURPOSE (< 5 s).** Follows `fixtures/p2/perf-shutdown-456.ts`'s and
 * `fixtures/p3/attendance-records.ts`'s `seedAttendanceMonthFixture`'s OWN idiom —
 * every table in ONE statement over `unnest`, never a loop of 14,136 inserts — but
 * dated **May 2026** rather than `perf-shutdown-456.ts`'s August (spec §6: "contracts
 * in May 2026"), which is why the 456-person population is rebuilt here rather than
 * imported: reusing that file's `seedPerfCohort()` would leave `effective_from`
 * wrong for this fixture's own month. `current_station_id`/`current_station_since`
 * is likewise ONE `UPDATE … WHERE employment_contract_id = ANY(…)` — the same pair
 * `chains.ts`'s `seedSubjectAtStation` sets per-record, batched — never 456 (or
 * 14,136) calls to that helper.
 *
 * **The 25 flags are the SUBJECT of M3, never its outcome** (CONVENTIONS §5): each
 * is written by inserting the row the `approval_subject_flag` view (0607) or the
 * batch service's own `edited_since_last_view` predicate (PD-457) reads — never by
 * asserting a flag that nothing in the database backs.
 */

const PERIOD = '2026-05'
const CONTRACT_FROM = '2026-05-01'
const HEADCOUNT = 456
const DAYS_IN_MONTH = 31
const SECONDS_PER_DAY = 12 * 3600

export type ShutdownFlagKind =
  | 'unauthorised_overtime'
  | 'over_16h'
  | 'open_queue_item'
  | 'edited_since_last_view'
  | 'prior_rejection'

const FLAG_KINDS: readonly ShutdownFlagKind[] = [
  'unauthorised_overtime',
  'over_16h',
  'open_queue_item',
  'edited_since_last_view',
  'prior_rejection',
]

export type ShutdownFlaggedRecord = {
  recordId: string
  personId: string
  employmentContractId: string
  entryDate: string
  legalEntityId: string
}

export type ShutdownBatchFixture = {
  org: OrgFixture
  chain: ChainFixture
  /** `chain.stations[0]` — `station_kind = 'supervisor'`, `sequence = 1`. */
  station: ChainFixtureStation
  supervisor: StationActorFixture
  /** P6-T02-C ADDITIVE: the whole `seedChainWorld` actor set (hr, payrollAccountant, the
   *  client rep when `clientApprovalEnabled`, the employee) — M3/M8 need more than the
   *  supervisor alone (the moved-on-to-HR assertion, the OR-ed `portals.client.batch`
   *  case). `supervisor` above stays for callers already reading it directly. */
  actors: ChainWorldActors
  departmentId: string
  siteId: string
  legalEntityId: string
  /** All 14,136 `attendance_record` ids, supervisor-station, unordered. */
  allRecordIds: string[]
  /** The 25 flagged ids, five per kind, each `ShutdownFlaggedRecord` naming its own subject. */
  flagged: Record<ShutdownFlagKind, ShutdownFlaggedRecord[]>
  /** The 25 flagged ids flattened — `allRecordIds.length - flaggedIds.length === 14111`. */
  flaggedIds: string[]
  /** `allRecordIds` minus `flaggedIds` — the 14,111 the batch is expected to approve. */
  unflaggedIds: string[]
  contractIds: string[]
  personIds: string[]
}

/** Deterministic, zero-padded ids — `unnest` needs arrays, not 456 separate round trips. */
function idsFor(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}${String(i).padStart(18 - prefix.length, '0')}`)
}

/**
 * The 456-person shutdown population, May 2026 — `fixtures/p2/perf-shutdown-456.ts`'s
 * OWN idiom (person → employment_contract, one statement each over `unnest`), rebuilt
 * here for May rather than imported for August (this file's own header).
 */
async function seedShutdownPopulation(org: OrgFixture): Promise<{ personIds: string[]; contractIds: string[] }> {
  const personIds = idsFor('SHDT02CPRSN', HEADCOUNT)
  const contractIds = idsFor('SHDT02CEMPC', HEADCOUNT)
  const jobNumbers = Array.from({ length: HEADCOUNT }, (_, i) => String(900_000 + i))

  const lookups = await seedLookupsFixture()
  const jobTitleId = lookups.jobTitleIds[0]

  await ownerPool().query(
    `INSERT INTO person (id, master_job_number, name_ar, status, hire_date, created_by)
     SELECT p.id, p.job_no, 'عامل شت داون ' || p.job_no, 'active', $3::date, 'p6t02c'
       FROM unnest($1::text[], $2::text[]) AS p(id, job_no)
     ON CONFLICT (id) DO NOTHING`,
    [personIds, jobNumbers, CONTRACT_FROM],
  )

  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, person_id, site_id, department_id, job_title_id, attendance_type, effective_from,
        pay_rate_kind, pay_rate, created_by)
     SELECT c.id, c.person_id, $3, $4, $5, 'مقطوع', $6::date, 'daily', '14.0000', 'p6t02c'
       FROM unnest($1::text[], $2::text[]) AS c(id, person_id)
     ON CONFLICT (id) DO NOTHING`,
    [contractIds, personIds, org.siteId, org.openDepartmentId, jobTitleId, CONTRACT_FROM],
  )

  return { personIds, contractIds }
}

/**
 * P6-T02-C FIX: `day_classification.computed_by_run_id` (0400, added by 0402) is a NOT
 * NULL FK to `classification_run` with no default, and `.input_hash` is NOT NULL with no
 * default either — the version of `flagUnauthorisedOvertime` this replaced omitted both
 * and raised `null value in column "input_hash"/"computed_by_run_id" violates not-null
 * constraint` on the very first flagged record, which is a FIXTURE error
 * (ORCHESTRATION §2.5 A forbids exactly this: "never a fixture error"). One throwaway
 * `classification_run` row, reused for all five `unauthorised_overtime` rows — this
 * fixture performs no real classification, it only satisfies the FK the SUBJECT needs.
 */
async function seedClassificationRunStub(
  ruleSetId: string,
  departmentId: string,
): Promise<string> {
  const id = 'SHDT02CRUN0000000000000001'
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id, record_count, finished_at)
     VALUES ($1, 'department', $2, $3, 'manual', 'complete', $4, 5, now())
     ON CONFLICT (id) DO NOTHING`,
    [id, departmentId, PERIOD, ruleSetId],
  )
  return id
}

/** The active system rule set's id/version — `day_classification` (0400) is NOT NULL on both. */
async function activeSystemRuleSet(): Promise<{ id: string; version: number }> {
  const { rows } = await ownerPool().query<{ id: string; version: number }>(
    `SELECT id, version FROM rule_set WHERE kind = 'system' AND status = 'active'`,
  )
  const row = rows[0]
  if (!row) throw new Error('seedShutdownBatchFixture: no active system rule_set — seedAttendanceRuleLayer() first')
  return row
}

/** One `day_classification` row with `unauthorised_overtime_seconds > 0` (0400; 0607's first
 *  branch). `input_hash` and `computed_by_run_id` are NOT NULL with no default (0400/0402) —
 *  `runId` names the throwaway `classification_run` row `seedClassificationRunStub` wrote. */
async function flagUnauthorisedOvertime(
  record: ShutdownFlaggedRecord,
  ruleSet: { id: string; version: number },
  runId: string,
  n: number,
): Promise<void> {
  const overtimeSeconds = 3600 // 1 h, all of it unauthorised
  const basicSeconds = SECONDS_PER_DAY - overtimeSeconds // day_classification_continuity (0400)
  await ownerPool().query(
    `INSERT INTO day_classification
       (id, attendance_record_id, employment_contract_id, person_id, entry_date,
        roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
        authorised_overtime_seconds, unauthorised_overtime_seconds,
        rule_set_id, rule_set_version, classification_source, qualifies_as_worked_day,
        input_hash, computed_by_run_id)
     VALUES ($1, $2, $3, $4, $5::date, $6, 'work', $6, $7, $8, 0, $8, $9, $10, 'roster_comparison', true,
             $1, $11)`,
    [
      `SHDT02CDCLS${String(n).padStart(15, '0')}`,
      record.recordId,
      record.employmentContractId,
      record.personId,
      record.entryDate,
      SECONDS_PER_DAY,
      basicSeconds,
      overtimeSeconds,
      ruleSet.id,
      ruleSet.version,
      runId,
    ],
  )
}

/** One `person_day_classification` row with `over_16h = true` (0401; 0607's second branch). */
async function flagOver16h(record: ShutdownFlaggedRecord, n: number): Promise<void> {
  const totalSeconds = 17 * 3600
  await ownerPool().query(
    `INSERT INTO person_day_classification
       (id, person_id, entry_date, total_actual_seconds, statutory_basic_seconds,
        statutory_overtime_seconds, contract_count, contributing_contract_ids,
        concurrency_check_kind, over_16h, over_24h)
     VALUES ($1, $2, $3::date, $4, $5, $6, 1, $7::text[], 'time_overlap', true, false)`,
    [
      `SHDT02CPDCL${String(n).padStart(15, '0')}`,
      record.personId,
      record.entryDate,
      totalSeconds,
      8 * 3600,
      totalSeconds - 8 * 3600,
      [record.employmentContractId],
    ],
  )
}

/** One OPEN `review_queue_item(kind = 'unauthorised_overtime')` referencing the record
 *  (0607's third branch — the `employment_contract_id` + `entry_date` subject-ref shape). */
async function flagOpenQueueItem(
  record: ShutdownFlaggedRecord,
  org: OrgFixture,
): Promise<void> {
  await seedReviewQueueItemFixture({
    kind: 'unauthorised_overtime',
    subjectRef: { employment_contract_id: record.employmentContractId, entry_date: record.entryDate },
    status: 'open',
    departmentId: org.openDepartmentId,
    siteId: org.siteId,
    personId: record.personId,
    period: PERIOD,
  })
}

/**
 * One `station_view_receipt` for the supervisor actor/scope, then one `audit_event`
 * on the record dated AFTER it (0607's header, PD-457: "an `audit_event` on the
 * record after THIS ACTOR's latest `station_view_receipt` for the scope" — the
 * service ANDs this in, never the view, so the receipt is the SUBJECT and the
 * later audit event is what makes the predicate true).
 */
async function flagEditedSinceLastView(
  record: ShutdownFlaggedRecord,
  station: ChainFixtureStation,
  supervisor: StationActorFixture,
  org: OrgFixture,
  n: number,
): Promise<void> {
  const viewedAt = '2026-05-15T06:00:00Z'
  const editedAt = '2026-05-15T07:00:00Z'
  await ownerPool().query(
    `INSERT INTO station_view_receipt
       (id, station_id, actor_id, scope_ref, viewed_at, subject_count, flagged_count)
     VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz, $6, $6)`,
    [
      `SHDT02CRCPT${String(n).padStart(15, '0')}`,
      station.id,
      supervisor.userAccountId,
      JSON.stringify({ department_id: org.openDepartmentId, date_from: `${PERIOD}-01`, date_to: `${PERIOD}-31` }),
      viewedAt,
      1,
    ],
  )
  await ownerPool().query(
    `INSERT INTO audit_event (id, at, actor_id, entity_type, entity_id, action, after)
     VALUES ($1, $2::timestamptz, $3, 'attendance_record', $4, 'update', $5::jsonb)`,
    [
      `SHDT02CAUDT${String(n).padStart(15, '0')}`,
      editedAt,
      supervisor.userAccountId,
      record.recordId,
      JSON.stringify({ note: 'p6t02c fixture: edited after the receipt' }),
    ],
  )
}

/** One `approval_action(decision = 'reject')` row on the record — 0607's fifth branch.
 *  Inserted directly: M1 proves the ENGINE writes this row; this fixture only needs the
 *  row to exist so the flag view finds it. */
async function flagPriorRejection(
  record: ShutdownFlaggedRecord,
  station: ChainFixtureStation,
  supervisor: StationActorFixture,
  reasonCodeId: string,
  n: number,
): Promise<void> {
  await seedApprovalActionFixture({
    n,
    subjectRef: record.recordId,
    stationId: station.id,
    actorId: supervisor.userAccountId,
    legalEntityId: record.legalEntityId,
    decision: 'reject',
    reasonCodeId,
    note: 'p6t02c fixture: an earlier rejection',
    at: '2026-05-10T06:00:00Z',
  })
}

/**
 * The whole world: an org, a 4-station chain (client approval ON), 456 persons ×
 * 31 May-2026 days = 14,136 `attendance_record` rows at the supervisor station, and
 * 25 of them flagged — five per kind (spec §6). Call from a `beforeAll` and assert
 * the wall-clock time there (ORCHESTRATION §2.5 A — the budget is a pinned fact of
 * the CALLER's test, not of this fixture).
 */
export async function seedShutdownBatchFixture(app: TestApp): Promise<ShutdownBatchFixture> {
  const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 0 })
  const { org, chain, actors } = world
  const station = chain.stations[0]!
  if (station.stationKind !== 'supervisor') {
    throw new Error(`seedShutdownBatchFixture: expected stations[0] to be the supervisor, got ${station.stationKind}`)
  }

  await ownerPool().query(
    `INSERT INTO workflow_setting (legal_entity_id, batch_view_threshold, view_receipt_ttl_minutes)
     VALUES ($1, 200, 30)
     ON CONFLICT (legal_entity_id) DO NOTHING`,
    [org.legalEntityId],
  )

  const { personIds, contractIds } = await seedShutdownPopulation(org)

  // P6-T02-C FIX: without roster cover, `attendance_set_out_of_roster()` (0301's AFTER
  // INSERT STATEMENT trigger) flags EVERY one of the 14,136 rows `out_of_roster = true` —
  // itself one of `approval_subject_flag`'s six flags (0607) — which would make "14,111
  // unflagged / 25 flagged" false before any station logic runs (PD-137's own warning,
  // `fixtures/p6/subjects.ts`'s `seedChainWorld` header says the same for its own single
  // record). One pattern, 8 h × all 31 May days, no rest day — every contract covered.
  await seedRosterCoverFixture({
    contractIds,
    period: PERIOD,
    hours: 8,
    restWeekdays: [],
    siteId: org.siteId,
  })

  await seedAttendanceRuleLayer()
  const { recordCount } = await seedAttendanceMonthFixture({
    contractIds,
    period: PERIOD,
    secondsPerDay: SECONDS_PER_DAY,
  })
  if (recordCount !== HEADCOUNT * DAYS_IN_MONTH) {
    throw new Error(
      `seedShutdownBatchFixture: seedAttendanceMonthFixture reported ${recordCount} records, ` +
        `expected ${HEADCOUNT * DAYS_IN_MONTH} (${HEADCOUNT} × ${DAYS_IN_MONTH})`,
    )
  }

  const { rows: allRecords } = await ownerPool().query<{
    id: string
    person_id: string
    employment_contract_id: string
    entry_date: string
  }>(
    `SELECT id, person_id, employment_contract_id, entry_date::text AS entry_date
       FROM attendance_record WHERE employment_contract_id = ANY($1::text[])`,
    [contractIds],
  )
  if (allRecords.length !== HEADCOUNT * DAYS_IN_MONTH) {
    throw new Error(
      `seedShutdownBatchFixture: read back ${allRecords.length} attendance_record rows, ` +
        `expected ${HEADCOUNT * DAYS_IN_MONTH}`,
    )
  }

  const placedAt = '2026-06-01T06:00:00Z'
  const placement = await ownerPool().query(
    `UPDATE attendance_record
        SET status = 'in_chain', current_station_id = $2, current_station_since = $3::timestamptz
      WHERE employment_contract_id = ANY($1::text[])`,
    [contractIds, station.id, placedAt],
  )
  if (placement.rowCount !== HEADCOUNT * DAYS_IN_MONTH) {
    throw new Error(
      `seedShutdownBatchFixture: placement UPDATE matched ${placement.rowCount} rows, ` +
        `expected ${HEADCOUNT * DAYS_IN_MONTH}`,
    )
  }

  // Five distinct persons per flag kind, each flagged on their FIRST May day — 25 distinct
  // records total, none shared across kinds (spec §6: "25 rows flagged … five each").
  const dayOneRecordByPerson = new Map<string, ShutdownFlaggedRecord>()
  for (const row of allRecords) {
    if (row.entry_date === `${PERIOD}-01`) {
      dayOneRecordByPerson.set(row.person_id, {
        recordId: row.id,
        personId: row.person_id,
        employmentContractId: row.employment_contract_id,
        entryDate: row.entry_date,
      legalEntityId: org.legalEntityId,
      })
    }
  }
  const dayOneRecords = personIds
    .map((personId) => dayOneRecordByPerson.get(personId))
    .filter((r): r is ShutdownFlaggedRecord => r !== undefined)
  if (dayOneRecords.length < FLAG_KINDS.length * 5) {
    throw new Error(
      `seedShutdownBatchFixture: only ${dayOneRecords.length} day-one records to flag from, need ${
        FLAG_KINDS.length * 5
      }`,
    )
  }

  const flagged: Record<ShutdownFlagKind, ShutdownFlaggedRecord[]> = {
    unauthorised_overtime: dayOneRecords.slice(0, 5),
    over_16h: dayOneRecords.slice(5, 10),
    open_queue_item: dayOneRecords.slice(10, 15),
    edited_since_last_view: dayOneRecords.slice(15, 20),
    prior_rejection: dayOneRecords.slice(20, 25),
  }

  const ruleSet = await activeSystemRuleSet()
  const classificationRunId = await seedClassificationRunStub(ruleSet.id, org.openDepartmentId)
  let n = 0
  for (const record of flagged.unauthorised_overtime) {
    n += 1
    await flagUnauthorisedOvertime(record, ruleSet, classificationRunId, n)
  }
  n = 0
  for (const record of flagged.over_16h) {
    n += 1
    await flagOver16h(record, n)
  }
  for (const record of flagged.open_queue_item) {
    await flagOpenQueueItem(record, org)
  }
  n = 0
  for (const record of flagged.edited_since_last_view) {
    n += 1
    await flagEditedSinceLastView(record, station, actors.supervisor, org, n)
  }
  const rejectReasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'P6T02C_PRIOR_REJECT' })
  n = 0
  for (const record of flagged.prior_rejection) {
    n += 1
    await flagPriorRejection(record, station, actors.supervisor, rejectReasonCodeId, n)
  }

  const flaggedIds = FLAG_KINDS.flatMap((kind) => flagged[kind].map((r) => r.recordId))
  const flaggedIdSet = new Set(flaggedIds)
  const allRecordIds = allRecords.map((r) => r.id)
  const unflaggedIds = allRecordIds.filter((id) => !flaggedIdSet.has(id))

  return {
    org,
    chain,
    station,
    supervisor: actors.supervisor,
    departmentId: org.openDepartmentId,
    siteId: org.siteId,
    legalEntityId: org.legalEntityId,
    actors,
    allRecordIds,
    flagged,
    flaggedIds,
    unflaggedIds,
    contractIds,
    personIds,
  }
}
