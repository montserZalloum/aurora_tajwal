import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import {
  seedBillingReadyContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedPunchPairFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import {
  approveAttendanceDaysFixture,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  P5_PERIOD_MAY,
} from '../../fixtures/p5/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import {
  postDeviceImport,
  postManualSegment,
  queueItemsForPerson,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { readerContext } from '../../fixtures/p7/analysis-world.js'
import { createBillingRunService, createInvoiceService, createProfitabilityService } from '../../../src/money/billing/index.js'
import { createPayrollRunService as createPayrollRunServiceImpl } from '../../../src/money/payroll/run/service.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import {
  readCrossContractOverlapBlocksForDepartment,
  readCrossContractOverlapBlocksForRecords,
} from '../../../src/money/cross-contract-overlap-gate.js'
import { createAccountingPeriodService } from '../../../src/money/payroll/index.js'
import { overrideBlocker as overrideBlockerService } from '../../../src/money/payroll/close/periods.service.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createAccountingPeriodLock } from '../../../src/money/payroll/close/lock.js'
import { createClassificationRunner, createPersonDayClassificationService } from '../../../src/operations/classification/index.js'
import { summarizeCrossContractIntervals } from '../../../src/operations/attendance/cross-contract-overlap.js'
import { liveCrossContractOverlap } from '../../../src/operations/attendance/cross-contract-overlap-live.js'
import {
  createAttributionService,
  createPayableService,
  createQueueService,
} from '../../../src/operations/attendance/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

const HOUR = 3600
const DAY = '2026-05-14'
const FROM = '2026-05-01'
const TO = '2026-06-01'
/**
 * Migration 1156's own value, and the one `api/test/setup.ts` turns on for every test. It is
 * spelled here rather than read so that `seedLegacyAttendanceRows` restores exactly what it
 * found: the window it opens is one assertion wide, and a restore that silently wrote a
 * different date would leave the rest of the suite reading a state no environment is in.
 */
const CUTOVER_DATE = '2000-01-01'

type Interval = { in: string; out: string; seconds: number }
type Scenario = {
  name: string
  intervals: readonly [Interval, Interval]
  unionSeconds: number
  sumSeconds: number
  overlapSeconds: number
  hasOverlap: boolean
}

const SCENARIOS: readonly Scenario[] = [
  {
    name: 'partial overlap: A 08:00–16:00, B 12:00–20:00',
    intervals: [
      { in: '08:00', out: '16:00', seconds: 8 * HOUR },
      { in: '12:00', out: '20:00', seconds: 8 * HOUR },
    ],
    unionSeconds: 12 * HOUR,
    sumSeconds: 16 * HOUR,
    overlapSeconds: 4 * HOUR,
    hasOverlap: true,
  },
  {
    name: 'full overlap: A and B both 08:00–16:00',
    intervals: [
      { in: '08:00', out: '16:00', seconds: 8 * HOUR },
      { in: '08:00', out: '16:00', seconds: 8 * HOUR },
    ],
    unionSeconds: 8 * HOUR,
    sumSeconds: 16 * HOUR,
    overlapSeconds: 8 * HOUR,
    hasOverlap: true,
  },
  {
    name: 'adjacent: A 08:00–12:00, B 12:00–16:00',
    intervals: [
      { in: '08:00', out: '12:00', seconds: 4 * HOUR },
      { in: '12:00', out: '16:00', seconds: 4 * HOUR },
    ],
    unionSeconds: 8 * HOUR,
    sumSeconds: 8 * HOUR,
    overlapSeconds: 0,
    hasOverlap: false,
  },
  {
    name: 'same-day separate shifts: A 08:00–12:00, B 16:00–20:00',
    intervals: [
      { in: '08:00', out: '12:00', seconds: 4 * HOUR },
      { in: '16:00', out: '20:00', seconds: 4 * HOUR },
    ],
    unionSeconds: 8 * HOUR,
    sumSeconds: 8 * HOUR,
    overlapSeconds: 0,
    hasOverlap: false,
  },
  {
    name: 'threshold control: full overlap of two 13-hour shifts',
    intervals: [
      { in: '08:00', out: '21:00', seconds: 13 * HOUR },
      { in: '08:00', out: '21:00', seconds: 13 * HOUR },
    ],
    unionSeconds: 13 * HOUR,
    sumSeconds: 26 * HOUR,
    overlapSeconds: 13 * HOUR,
    hasOverlap: true,
  },
]

const PARTIAL = SCENARIOS[0]!
const CLEAN_BEFORE_PARTIAL: Scenario = {
  name: 'same-day separate shifts before the overlap correction',
  intervals: [
    { in: '07:00', out: '15:00', seconds: 8 * HOUR },
    { in: '15:00', out: '23:00', seconds: 8 * HOUR },
  ],
  unionSeconds: 16 * HOUR,
  sumSeconds: 16 * HOUR,
  overlapSeconds: 0,
  hasOverlap: false,
}
const CTX: WriteContext = {
  actorId: 'pd661-overlap-test',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'pd661-person-day-overlap',
}

type World = {
  org: Awaited<ReturnType<typeof seedOrgFixture>>
  personId: string
  contractIds: readonly [string, string]
  recordIds: string[]
  accountingPeriodId: string
}

let app: TestApp

beforeAll(async () => {
  // Register the production attendance-write subscriber so a real T-1 correction reclassifies
  // the open month in the same transaction, as the route does.
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

/**
 * THE SHAPE PD-661 CAN STILL SEE — a LEGACY `attendance_record`: hours, `manual_in_at` /
 * `manual_out_at`, and NO effective segment behind them.
 *
 * ## Why this file plants one, when every other WS-F file was moved OFF it
 *
 * R1 made the attended day a segment and 1151 made two overlapping effective segments of one
 * person impossible, so a `cross_contract_overlap` item — the thing every money witness in
 * this file blocks a run on — is no longer reachable from segment-backed rows. Study §12.0
 * says what is left, and it is exactly this: the gate's `COALESCE(<effective segments>,
 * manual_in_at/manual_out_at)` fallback fires for a record with NO effective segment, and
 * «the day-sum fallback applies to legacy rows only». §15.6 keeps the gate for «legacy rows
 * and as defence in depth». A legacy row IS therefore still a state this gate exists to
 * police — it is the state it was built for, and the only one it can now see.
 *
 * The alternative was to let the interval law survive only as pure arithmetic over a
 * hand-written interval list (`summarizeCrossContractIntervals`, which needs no database and
 * is still witnessed below), and to drop the money half of the file. That would have deleted
 * the coverage of what happens to a whole RUN and a whole CLOSE when a person carries two
 * overlapping contracts, over a change of model rather than a change of risk.
 *
 * ## HOW A LEGACY ROW IS WRITTEN AFTER THE CUT-OVER
 *
 * R4 reserves this for one case: «the only post-cut-over writer of a `true` is the §19 legacy
 * unit witness, behind a test-only setting». The setting is the gate itself —
 * `attendance_segment_cutover.segments_required_from` — and the only way to stand
 * `attendance_record_has_effective_segment` down is to have the row COMMIT while the gate
 * reads NULL. So the date is moved, the rows are written, and the date is put back, all
 * around the writes themselves: nothing outside this helper runs in that window, and the
 * `finally` restores the gate whether the rows landed or not. No assertion is relaxed — the
 * rows the money witnesses read are real `attendance_record` rows, read by the real readers,
 * and every gate call in this file still runs with `segments_required_from = 2000-01-01`.
 */
type LegacyAttendanceRow = Omit<Parameters<typeof seedAttendanceRecordFixture>[0], 'segments'> &
  Record<string, never>

async function seedLegacyAttendanceRows(rows: ReadonlyArray<LegacyAttendanceRow>): Promise<string[]> {
  const setGate = async (from: string | null) => {
    // An UPSERT, not an UPDATE: the harness truncates seeded tables between files and this
    // table's ONE row is data, not schema, so `UPDATE … WHERE id` matches nothing.
    await ownerPool().query(
      `INSERT INTO attendance_segment_cutover (id, segments_required_from) VALUES (true, $1::date)
       ON CONFLICT (id) DO UPDATE SET segments_required_from = EXCLUDED.segments_required_from`,
      [from],
    )
  }
  const ids: string[] = []
  await setGate(null)
  try {
    for (const row of rows) {
      // `segments: false` is this fixture's one sanctioned legacy opt-out: it asks for the
      // no-segment row on purpose, which is the shape R4 keeps readable and the shape
      // PD-661's fallback exists to read. `timesUnknown: true` is its untimed sibling — a
      // totals-only row that still counts for the day SUM but contributes no interval, which
      // is what forces `day_sum_only`.
      const record = await seedAttendanceRecordFixture({ ...row, segments: false } as Parameters<
        typeof seedAttendanceRecordFixture
      >[0])
      ids.push(record.id)
    }
  } finally {
    await setGate(CUTOVER_DATE)
  }
  return ids
}

type CutoverClient = { query: <R>(sql: string, values?: unknown[]) => Promise<{ rows: R[] }> }

/**
 * Run one statement or group against a gate that reads NULL, and leave the gate shut.
 *
 * `attendance_record_has_effective_segment` is BEFORE **INSERT OR UPDATE**, so it is not only
 * the INSERT of a legacy row that needs the window — every later correction to that row's
 * `manual_in_at` re-runs the same rule and is refused for the same reason. Those corrections
 * are how the witnesses below move an interval (shift a clock, repair a day, sweep a closed
 * month), so they are written through here.
 *
 * The date is moved inside the caller's own transaction, so a failed `run` leaves the gate
 * exactly as it found it by way of the ROLLBACK, and the `finally` puts it back after a
 * successful COMMIT. Nothing outside this helper runs while it is NULL.
 */
async function withDormantCutoverGate<T>(run: (client: CutoverClient) => Promise<T>): Promise<T> {
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO attendance_segment_cutover (id, segments_required_from) VALUES (true, NULL)
       ON CONFLICT (id) DO UPDATE SET segments_required_from = NULL`,
    )
    const out = await run(client)
    await client.query('COMMIT')
    return out
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    await ownerPool()
      .query(
        `INSERT INTO attendance_segment_cutover (id, segments_required_from) VALUES (true, $1::date)
         ON CONFLICT (id) DO UPDATE SET segments_required_from = EXCLUDED.segments_required_from`,
        [CUTOVER_DATE],
      )
      .catch(() => {})
    client.release()
  }
}

/**
 * Move a legacy record to another day and another window — the model a cross-midnight witness
 * needs, where a shift that runs past midnight is read on both entry dates (§10: `entry_date` is
 * the LOCAL date of the first punch, and the overlap can therefore involve two different
 * `entry_date`s of the same person).
 */
async function shiftLegacyRecord(id: string, entryDate: string, inAt: string, outAt: string) {
  await withDormantCutoverGate((tx) =>
    tx.query(
      `UPDATE attendance_record
          SET entry_date = $2::date, manual_in_at = $3::timestamptz, manual_out_at = $4::timestamptz
        WHERE id = $1`,
      [id, entryDate, inAt, outAt],
    ),
  )
}

async function seedWorld(
  scenario: Scenario,
  options: { secondRecord?: boolean; classify?: boolean; periodStatus?: 'open' | 'proposed' | 'closed'; fixtureN?: number } = {},
): Promise<World> {
  await seedPayrollRuleLayer()
  const fixtureN = options.fixtureN ?? 1
  const org = await seedOrgFixture({ n: fixtureN })
  const lookups = await seedLookupsFixture({
    commercialContractId: org.commercialContractId,
    n: fixtureN,
    priceListStatus: 'active',
  })
  const person = await seedPersonFixture({ n: fixtureN, ssEnrolled: false })
  const contracts = []
  for (const [index] of scenario.intervals.entries()) {
    contracts.push(await seedBillingReadyContractFixture({
      lookups,
      n: fixtureN * 10 + index + 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId,
      jobTitleId: lookups.jobTitleIds[index]!,
      attendanceType: 'يوميات',
      payRateKind: 'hourly',
      // The helper's daily divisor makes 8 JD/day exactly 1 JD/hour.
      payRate: '8.0000',
      effectiveFrom: '2026-01-01',
      isPrimary: index === 0,
    }))
  }
  const contractIds = contracts.map((contract) => contract.id) as [string, string]
  await seedRosterCoverFixture({ contractIds, period: P5_PERIOD_MAY, hours: 8, restWeekdays: [5] })

  const recordIds: string[] = []
  const recordCount = options.secondRecord === false ? 1 : 2
  const rows = scenario.intervals.slice(0, recordCount).map((interval, index) => ({
    employmentContractId: contractIds[index]!,
    departmentId: org.openDepartmentId,
    entryDate: DAY,
    deviceSeconds: interval.seconds,
    payableSeconds: interval.seconds,
    manualInAt: `${DAY}T${interval.in}:00+03:00`,
    manualOutAt: `${DAY}T${interval.out}:00+03:00`,
  }))
  for (const record of await seedLegacyAttendanceRows(rows)) {
    recordIds.push(record)
  }

  if (options.classify !== false) {
    await createClassificationRunner().run(
      { scope: 'person', ref: person.id, period: P5_PERIOD_MAY },
      { ...CTX, legalEntityId: org.legalEntityId },
    )
  }
  const period = await seedAccountingPeriodFixture({
    departmentId: org.openDepartmentId,
    yearMonth: P5_PERIOD_MAY,
    status: options.periodStatus ?? 'open',
  })
  return { org, personId: person.id, contractIds, recordIds, accountingPeriodId: period.id }
}

async function recordAndClassifications(world: World) {
  const { rows } = await ownerPool().query<{
    id: string
    employment_contract_id: string
    device_seconds: number
    payable_seconds: number
    clock_in: string
    clock_out: string
    basic_seconds: number
    overtime_seconds: number
    authorised_overtime_seconds: number
    unauthorised_overtime_seconds: number
    rest_day_seconds: number
    holiday_seconds: number
  }>(
    `SELECT ar.id, ar.employment_contract_id, ar.device_seconds, ar.payable_seconds,
            to_char(ar.manual_in_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') AS clock_in,
            to_char(ar.manual_out_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') AS clock_out,
            dc.basic_seconds, dc.overtime_seconds,
            dc.authorised_overtime_seconds, dc.unauthorised_overtime_seconds,
            dc.rest_day_seconds, dc.holiday_seconds
       FROM attendance_record ar
       JOIN day_classification dc ON dc.attendance_record_id = ar.id
      WHERE ar.id = ANY($1::text[])
      ORDER BY ar.employment_contract_id`,
    [world.recordIds],
  )
  return rows
}

async function currentPersonDay(world: World, entryDate = DAY) {
  const { rows } = await ownerPool().query<{
    id: string
    total_actual_seconds: number
    summed_contract_seconds: number
    interval_union_seconds: number | null
    overlap_seconds: number | null
    statutory_basic_seconds: number
    statutory_overtime_seconds: number
    concurrency_check_kind: string
    over_16h: boolean
    over_24h: boolean
  }>(
    `SELECT id, total_actual_seconds, summed_contract_seconds, interval_union_seconds, overlap_seconds,
            statutory_basic_seconds, statutory_overtime_seconds, concurrency_check_kind, over_16h, over_24h
       FROM person_day_classification
      WHERE person_id = $1 AND entry_date = $2::date AND superseded_at IS NULL`,
    [world.personId, entryDate],
  )
  if (!rows[0]) throw new Error('person-day overlap spec: no current person_day_classification')
  return rows[0]
}

async function openOverlapItems(world: World) {
  const { rows } = await ownerPool().query<{
    id: string
    kind: string
    status: string
    blocks_close: boolean
    subject_ref: Record<string, unknown>
    evidence: Record<string, unknown>
  }>(
    `SELECT id, kind, status, blocks_close, subject_ref, evidence
      FROM review_queue_item
      WHERE kind = 'cross_contract_overlap'
        AND status <> 'resolved'
        AND subject_ref->>'person_id' = $1 AND subject_ref->>'entry_date' = $2
      ORDER BY id`,
    [world.personId, DAY],
  )
  return rows
}

async function openOverlapItemsAt(world: World, entryDate: string) {
  const { rows } = await ownerPool().query<{
    id: string
    kind: string
    status: string
    blocks_close: boolean
    subject_ref: Record<string, unknown>
    evidence: Record<string, unknown>
  }>(
    `SELECT id, kind, status, blocks_close, subject_ref, evidence
       FROM review_queue_item
      WHERE kind = 'cross_contract_overlap' AND status <> 'resolved'
        AND subject_ref->>'person_id' = $1 AND subject_ref->>'entry_date' = $2
      ORDER BY id`,
    [world.personId, entryDate],
  )
  return rows
}

async function expectOverlapRefusal(
  promise: Promise<unknown>,
  operation: string,
  world: World,
  additionalBlockerCode?: string,
) {
  await expect(promise).rejects.toMatchObject({
    code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved,
    status: 409,
    details: {
      operation,
      person_days: [expect.objectContaining({
        person_id: world.personId,
        entry_date: DAY,
        employment_contract_ids: [...world.contractIds].toSorted(),
      })],
      ...(additionalBlockerCode ? {
        additional_blockers: expect.arrayContaining([
          expect.objectContaining({ code: additionalBlockerCode }),
        ]),
      } : {}),
    },
  })
}

async function payrollLinesByContract(world: World, runId: string) {
  const { rows } = await ownerPool().query<{ id: string; employment_contract_id: string }>(
    `SELECT id, employment_contract_id FROM payslip
      WHERE payroll_run_id = $1 AND person_id = $2 ORDER BY employment_contract_id`,
    [runId, world.personId],
  )
  const byContract = new Map<string, Array<Record<string, unknown>>>()
  for (const slip of rows) byContract.set(slip.employment_contract_id, await payslipLines(slip.id))
  return byContract
}

async function billingLinesByContract(runId: string) {
  const { rows } = await ownerPool().query<{
    employment_contract_id: string
    attendance_record_id: string
    hour_class: string
    quantity_seconds: number
    amount: string
  }>(
    `SELECT employment_contract_id, attendance_record_id, hour_class, quantity_seconds,
            amount::text AS amount
       FROM billing_line
      WHERE run_id = $1 AND source_kind = 'attendance' AND status <> 'void'
      ORDER BY employment_contract_id`,
    [runId],
  )
  return rows
}

async function repairThroughT1(recordId: string, inAt: string, outAt: string, code: string) {
  const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code })
  const { rows } = await ownerPool().query<{ version: number }>(
    'SELECT version FROM attendance_record WHERE id = $1',
    [recordId],
  )
  const { agent } = await app.asStaff()
  const response = await agent.put(`/api/attendance/${recordId}`).send({
    // `repair`, not `correction`: the route's `kind` enum is now
    // discretion | repair | approved_reduction, and a from-to with a reason code is the middle
    // one. A `correction` here is a 422 that says nothing about PD-661, which is how three of
    // this file's money witnesses came to be failing on validation rather than on the gate.
    kind: 'repair',
    in_at: inAt,
    out_at: outAt,
    reason_code_id: reasonCodeId,
    note: 'PD-661 overlap repair',
    expected_version: rows[0]?.version,
  })
  return response
}

/**
 * PD-673 R7 amended PD-256/618/619: «a from-to correction no longer supersedes device
 * segments; superseding device evidence is a T-6 act only». T-1's from-to therefore answers
 * 409 `DeviceSegmentExists` («استخدم T-6») over a device pair, so a PD-661 repair of DEVICE
 * evidence goes through T-6's own replace-pair route. PD-661's claim is unchanged by that:
 * the original punches stay as evidence, the overlap is repaired, and the money gate releases.
 */
async function repairDevicePairThroughT6(pairId: string, inAt: string, outAt: string, code: string) {
  const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code })
  const { rows } = await ownerPool().query<{ version: number }>(
    'SELECT version FROM punch_pair WHERE id = $1',
    [pairId],
  )
  const { agent } = await app.asStaff()
  return await agent.post(`/api/punches/pairs/${pairId}/replace`).send({
    segments: [{ in_at: inAt, out_at: outAt }],
    reason_code_id: reasonCodeId,
    note: 'PD-661 overlap repair — T-6',
    expected_version: rows[0]?.version,
  })
}

describe('PD-661 · person-day cross-contract overlap', () => {
  it('uses exact whole-second overlap precision for detection and stored seconds', () => {
    const summary = summarizeCrossContractIntervals([
      { employment_contract_id: 'A', intervals: [{ in_at: '2026-05-14T08:00:00.000Z', out_at: '2026-05-14T10:00:00.900Z' }] },
      { employment_contract_id: 'B', intervals: [{ in_at: '2026-05-14T10:00:00.500Z', out_at: '2026-05-14T11:00:00.000Z' }] },
    ])
    expect(summary.overlapSeconds).toBe(0)
    expect(summary.hasPositiveCrossContractOverlap).toBe(false)
  })

  it('does not open a blocker for a sub-second interval overlap whose stored seconds are zero', async () => {
    const world = await seedWorld(PARTIAL)
    await withDormantCutoverGate((tx) =>
      tx.query(
        `UPDATE attendance_record SET manual_in_at = $2::timestamptz WHERE id = $1`,
        [world.recordIds[1], `${DAY}T15:59:59.500+03:00`],
      ),
    )
    await createPersonDayClassificationService().classify(
      { personId: world.personId, entryDate: DAY, statutoryDaySeconds: 8 * HOUR },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    const personDay = await currentPersonDay(world)
    expect(personDay.overlap_seconds).toBe(0)
    expect(personDay.total_actual_seconds).toBe(16 * HOUR)
    expect(await openOverlapItems(world)).toHaveLength(0)
  })

  it('keeps a single contract statutory total equal to its classified seconds after interval rounding or withholding', async () => {
    const world = await seedWorld(PARTIAL, { secondRecord: false })
    for (const payableSeconds of [7 * HOUR, 0]) {
      const recordId = world.recordIds[0]!
      const overtime = Math.max(payableSeconds - 8 * HOUR, 0)
      const basic = payableSeconds - overtime
      await ownerPool().query(
        `UPDATE day_classification
            SET actual_seconds = $2, basic_seconds = $3, overtime_seconds = $4,
                unauthorised_overtime_seconds = $4
          WHERE attendance_record_id = $1`,
        [recordId, payableSeconds, basic, overtime],
      )
      await createPersonDayClassificationService().classify(
        { personId: world.personId, entryDate: DAY, statutoryDaySeconds: 8 * HOUR },
        { ...CTX, legalEntityId: world.org.legalEntityId },
      )
      expect((await currentPersonDay(world)).total_actual_seconds).toBe(payableSeconds)
      expect((await currentPersonDay(world)).summed_contract_seconds).toBe(payableSeconds)
      expect(await openOverlapItems(world)).toHaveLength(0)
    }
  })

  it('keeps the largest single-contract payable floor when the overlapping contract is withheld to zero', async () => {
    const eighteenHours: Scenario = {
      name: '18-hour physical interval',
      intervals: [
        { in: '02:00', out: '20:00', seconds: 18 * HOUR },
        { in: '02:00', out: '20:00', seconds: 18 * HOUR },
      ],
      unionSeconds: 18 * HOUR,
      sumSeconds: 36 * HOUR,
      overlapSeconds: 18 * HOUR,
      hasOverlap: true,
    }
    const world = await seedWorld(eighteenHours)
    await ownerPool().query(
      `UPDATE day_classification
          SET actual_seconds = 0, basic_seconds = 0, overtime_seconds = 0,
              authorised_overtime_seconds = 0, unauthorised_overtime_seconds = 0,
              rest_day_seconds = 0, holiday_seconds = 0
        WHERE attendance_record_id = $1`,
      [world.recordIds[1]],
    )
    await createPersonDayClassificationService().classify(
      { personId: world.personId, entryDate: DAY, statutoryDaySeconds: 8 * HOUR },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    expect(await currentPersonDay(world)).toMatchObject({
      total_actual_seconds: 18 * HOUR,
      summed_contract_seconds: 18 * HOUR,
      interval_union_seconds: 18 * HOUR,
      overlap_seconds: 18 * HOUR,
      over_16h: true,
      over_24h: false,
    })
    const { rows: alertRows } = await ownerPool().query<{ kind: string }>(
      `SELECT kind FROM review_queue_item WHERE person_id = $1 AND status <> 'resolved'
        AND kind = 'over_16h_person_day' AND subject_ref->>'entry_date' = $2`,
      [world.personId, DAY],
    )
    expect(alertRows).toHaveLength(1)
  })

  it('resolves only after a live interval re-check finds the overlap repaired, without a reclassification', async () => {
    const world = await seedWorld(PARTIAL)
    const item = (await openOverlapItems(world))[0]!
    await withDormantCutoverGate((tx) =>
      tx.query(
        `UPDATE attendance_record SET manual_in_at = $2::timestamptz, manual_out_at = $3::timestamptz
        WHERE id = $1`,
        [world.recordIds[1], `${DAY}T16:00:00+03:00`, `${DAY}T20:00:00+03:00`],
      ),
    )
    const result = await createQueueService().resolve(item.id, {
      resolution_kind: 'corrected',
      resolution_ref: null,
    }, CTX)
    expect(result.item.status).toBe('resolved')
    expect(result.item.resolution_kind).toBe('corrected')
    expect(result.item.resolution_note).toContain('live interval re-check found no positive overlap')
    const { rows: audit } = await ownerPool().query<{ after: Record<string, unknown> }>(
      `SELECT after FROM audit_event WHERE entity_type = 'review_queue_item' AND entity_id = $1
         AND action = 'update' ORDER BY at DESC LIMIT 1`,
      [item.id],
    )
    expect(audit[0]?.after).toMatchObject({
      resolution_ref: { live_interval_recheck: { has_positive_overlap: false } },
    })
  })

  it('keeps payroll 409 when narrow overlap persistence fails, without persisting a refusal side effect', async () => {
    const world = await seedWorld(PARTIAL)
    let calls = 0
    const start = createPayrollRunServiceImpl({
      persistOverlapFindings: async (details) => {
        calls += 1
        expect(details.person_days.map((day) => `${day.person_id}|${day.entry_date}`)).toEqual([
          `${world.personId}|${DAY}`,
        ])
        throw new Error('simulated queue persistence failure')
      },
    }).start({ accounting_period_id: world.accountingPeriodId, version_kind: 'payment' }, CTX)
    await expectOverlapRefusal(start, 'payroll_run_start', world)
    expect(calls).toBe(1)
  })

  it('detects cross-midnight overlap on both entry dates and blocks payroll, billing and close', async () => {
    const world = await seedWorld(PARTIAL)
    const nextDate = '2026-05-15'
    await withDormantCutoverGate((tx) =>
      tx.query(
        `UPDATE attendance_record
          SET manual_in_at = $2::timestamptz, manual_out_at = $3::timestamptz
        WHERE id = $1`,
        [world.recordIds[0], `${DAY}T22:00:00+03:00`, `${nextDate}T06:00:00+03:00`],
      ),
    )
    await shiftLegacyRecord(
      world.recordIds[1]!,
      nextDate,
      `${nextDate}T05:00:00+03:00`,
      `${nextDate}T13:00:00+03:00`,
    )
    await ownerPool().query(
      `UPDATE day_classification SET entry_date = $2::date WHERE attendance_record_id = $1`,
      [world.recordIds[1], nextDate],
    )

    const classifier = createPersonDayClassificationService()
    await classifier.classify(
      { personId: world.personId, entryDate: DAY, statutoryDaySeconds: 8 * HOUR },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    await classifier.classify(
      { personId: world.personId, entryDate: nextDate, statutoryDaySeconds: 8 * HOUR },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )

    for (const date of [DAY, nextDate]) {
      const personDay = await currentPersonDay(world, date)
      expect(personDay).toMatchObject({
        total_actual_seconds: 8 * HOUR,
        summed_contract_seconds: 8 * HOUR,
        interval_union_seconds: 8 * HOUR,
        overlap_seconds: 0,
        over_16h: false,
        over_24h: false,
      })
      const items = await openOverlapItemsAt(world, date)
      expect(items).toHaveLength(1)
      expect(items[0]?.evidence).toMatchObject({
        cross_date_overlap_seconds: HOUR,
        overlap_seconds: HOUR,
      })
      expect(items[0]?.evidence['contributions']).toHaveLength(2)
    }

    const expectedDates = [DAY, nextDate].map((entryDate) => expect.objectContaining({
      person_id: world.personId,
      entry_date: entryDate,
    }))
    await expect(createPayrollRunService().start(
      { accounting_period_id: world.accountingPeriodId, version_kind: 'payment' }, CTX,
    )).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved,
      status: 409,
      details: { person_days: expect.arrayContaining(expectedDates) },
    })
    await expect(createBillingRunService().start(
      { scope: { commercial_contract_id: world.org.commercialContractId }, period: P5_PERIOD_MAY }, CTX,
    )).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved,
      status: 409,
      details: { person_days: expect.arrayContaining(expectedDates) },
    })
    await expect(createAccountingPeriodService().proposeClose(
      world.accountingPeriodId,
      { reason_code_id: null, note: null },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })

    await expect(createQueueService().resolve(
      (await openOverlapItemsAt(world, DAY))[0]!.id,
      { resolution_kind: 'corrected', resolution_ref: null },
      CTX,
    )).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved,
      status: 409,
    })
    await withDormantCutoverGate((tx) =>
      tx.query(
        `UPDATE attendance_record SET manual_in_at = $2::timestamptz, manual_out_at = $3::timestamptz
        WHERE id = $1`,
        [world.recordIds[1], `${nextDate}T06:00:00+03:00`, `${nextDate}T14:00:00+03:00`],
      ),
    )
    await classifier.classify(
      { personId: world.personId, entryDate: DAY, statutoryDaySeconds: 8 * HOUR },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    expect(await openOverlapItemsAt(world, DAY)).toHaveLength(0)
    expect(await openOverlapItemsAt(world, nextDate)).toHaveLength(0)
  })

  it('keeps an edge-window D+1 blocker live through real payroll, billing and close gates', async () => {
    const world = await seedWorld(PARTIAL)
    const dayD1 = '2026-05-31'
    const dayD2 = '2026-06-01'
    await shiftLegacyRecord(
      world.recordIds[0]!,
      dayD1,
      `${dayD1}T22:00:00+03:00`,
      `${dayD2}T06:00:00+03:00`,
    )
    await ownerPool().query(
      `UPDATE day_classification SET entry_date = $2::date WHERE attendance_record_id = $1`,
      [world.recordIds[0], dayD1],
    )
    await shiftLegacyRecord(
      world.recordIds[1]!,
      dayD2,
      `${dayD2}T05:00:00+03:00`,
      `${dayD2}T13:00:00+03:00`,
    )
    await ownerPool().query(
      `UPDATE day_classification SET entry_date = $2::date WHERE attendance_record_id = $1`,
      [world.recordIds[1], dayD2],
    )

    const classifier = createPersonDayClassificationService()
    await classifier.classify(
      { personId: world.personId, entryDate: dayD1, statutoryDaySeconds: 8 * HOUR },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    await classifier.classify(
      { personId: world.personId, entryDate: dayD2, statutoryDaySeconds: 8 * HOUR },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    expect(await openOverlapItemsAt(world, dayD1)).toHaveLength(1)
    expect((await openOverlapItemsAt(world, dayD1))[0]?.evidence).toMatchObject({
      cross_date_overlap_seconds: HOUR,
      cross_date_overlap_dates: [dayD2],
    })

    // The D+2 contract has been moved but its replacement classification has not landed.
    // Payroll's May batch reclassifies D+1 with a classified window ending at D+1; the
    // source interval in attendance_record is still live and must keep the item unresolved.
    await ownerPool().query('DELETE FROM day_classification WHERE attendance_record_id = $1', [world.recordIds[1]])
    const expected = {
      code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved,
      status: 409,
      details: { person_days: [expect.objectContaining({
        person_id: world.personId,
        entry_date: dayD1,
        employment_contract_ids: expect.arrayContaining([...world.contractIds]),
      })] },
    }
    await expect(createPayrollRunService().start(
      { accounting_period_id: world.accountingPeriodId, version_kind: 'payment' }, CTX,
    )).rejects.toMatchObject(expected)
    await expect(createBillingRunService().start(
      { scope: { commercial_contract_id: world.org.commercialContractId }, period: P5_PERIOD_MAY }, CTX,
    )).rejects.toMatchObject(expected)
    await expect(createAccountingPeriodService().proposeClose(
      world.accountingPeriodId,
      { reason_code_id: null, note: null },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )).rejects.toMatchObject(expected)
    expect(await openOverlapItemsAt(world, dayD1)).toHaveLength(1)
  })

  it('keeps a closed cross-midnight neighbor frozen while blocking the open entry date', async () => {
    const world = await seedWorld(PARTIAL)
    const closedDate = '2026-05-31'
    const openDate = '2026-06-01'
    await seedAccountingPeriodFixture({
      departmentId: world.org.openDepartmentId,
      yearMonth: '2026-06',
      status: 'open',
    })
    await shiftLegacyRecord(
      world.recordIds[0]!,
      closedDate,
      `${closedDate}T22:00:00+03:00`,
      `${openDate}T04:00:00+03:00`,
    )
    await ownerPool().query(
      `UPDATE day_classification SET entry_date = $2::date WHERE attendance_record_id = $1`,
      [world.recordIds[0], closedDate],
    )
    await shiftLegacyRecord(
      world.recordIds[1]!,
      openDate,
      `${openDate}T05:00:00+03:00`,
      `${openDate}T13:00:00+03:00`,
    )
    await ownerPool().query(
      `UPDATE day_classification SET entry_date = $2::date WHERE attendance_record_id = $1`,
      [world.recordIds[1], openDate],
    )
    const classifier = createPersonDayClassificationService()
    await classifier.classify(
      { personId: world.personId, entryDate: closedDate, statutoryDaySeconds: 8 * HOUR },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    await classifier.classify(
      { personId: world.personId, entryDate: openDate, statutoryDaySeconds: 8 * HOUR },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    const before = await ownerPool().query<{ row: string }>(
      `SELECT to_jsonb(p)::text AS row FROM person_day_classification p
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_at IS NULL`,
      [world.personId, closedDate],
    )
    expect(await openOverlapItemsAt(world, closedDate)).toHaveLength(0)

    // Model a pre-upgrade history snapshot where the live pair interval gained an overlap
    // before close but the legacy detector had not written a person-day blocker.
    await withDormantCutoverGate((tx) =>
      tx.query(
        `UPDATE attendance_record SET manual_out_at = $2::timestamptz WHERE id = $1`,
        [world.recordIds[0], `${openDate}T06:00:00+03:00`],
      ),
    )

    const closer = await seedUser({ id: 'PD661-CROSS-DATE-CLOSED' })
    await ownerPool().query(
      `UPDATE accounting_period
          SET status = 'closed', approved_by = $2, closed_at = now()
        WHERE id = $1`,
      [world.accountingPeriodId, closer.id],
    )
    await classifier.classify(
      { personId: world.personId, entryDate: openDate, statutoryDaySeconds: 8 * HOUR },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    const after = await ownerPool().query<{ row: string }>(
      `SELECT to_jsonb(p)::text AS row FROM person_day_classification p
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_at IS NULL`,
      [world.personId, closedDate],
    )
    expect(after.rows[0]?.row).toBe(before.rows[0]?.row)
    expect(await openOverlapItemsAt(world, closedDate)).toHaveLength(0)
    const openItems = await openOverlapItemsAt(world, openDate)
    expect(openItems).toHaveLength(1)
    expect(openItems[0]?.evidence).toMatchObject({ cross_date_overlap_seconds: HOUR })
  })

  it('keeps legacy person-day attribution items repair-only and refuses assigned_contract without candidates', async () => {
    const world = await seedWorld(PARTIAL)
    const legacy = await seedReviewQueueItemFixture({
      kind: 'attribution_ambiguous',
      subjectRef: { person_id: world.personId, entry_date: DAY },
      personId: world.personId,
      period: P5_PERIOD_MAY,
      evidence: {
        contributions: world.recordIds.map((attendance_record_id, index) => ({
          attendance_record_id,
          employment_contract_id: world.contractIds[index],
        })),
      },
    })

    await expect(createQueueService().resolve(legacy.id, {
      resolution_kind: 'assigned_contract',
      resolution_ref: { employment_contract_id: world.contractIds[0] },
    }, CTX)).rejects.toMatchObject({ status: 422, code: DOMAIN_ERROR_CODES.ValidationFailed })
    expect(await openOverlapItems(world)).toHaveLength(1)
  })

  it('does not route phase-3 candidate attribution items into overlap money gates', async () => {
    const world = await seedWorld(SCENARIOS[2]!)
    await seedReviewQueueItemFixture({
      kind: 'attribution_ambiguous',
      subjectRef: { person_id: world.personId, entry_date: DAY },
      personId: world.personId,
      period: P5_PERIOD_MAY,
      evidence: { candidate_contract_ids: [...world.contractIds] },
    })
    expect(await openOverlapItems(world)).toHaveLength(0)

    await approveAttendanceDaysFixture({ departmentId: world.org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    const payroll = await createPayrollRunService().start(
      { accounting_period_id: world.accountingPeriodId, version_kind: 'payment' }, CTX,
    )
    const billing = await createBillingRunService().start(
      { scope: { commercial_contract_id: world.org.commercialContractId }, period: P5_PERIOD_MAY }, CTX,
    )
    expect(payroll.run_id).toBeTruthy()
    expect(billing.run_id).toBeTruthy()
  })

  it('migration 1140 converts only mutable legacy overlap items and audits the conversion', async () => {
    const openWorld = await seedWorld(SCENARIOS[2]!)
    const proposedWorld = await seedWorld(PARTIAL, { periodStatus: 'proposed', fixtureN: 21 })
    const closedWorld = await seedWorld(PARTIAL, { periodStatus: 'closed', fixtureN: 22 })
    const alreadyWorld = await seedWorld(PARTIAL, { fixtureN: 23 })
    const legacyItems = await Promise.all([
      ...[
        { world: openWorld, tag: 'OPEN' },
        { world: proposedWorld, tag: 'PROPOSED' },
        { world: closedWorld, tag: 'CLOSED' },
        { world: alreadyWorld, tag: 'ALREADY' },
      ].map(({ world, tag }) => seedReviewQueueItemFixture({
        kind: 'attribution_ambiguous',
        subjectRef: { person_id: world.personId, entry_date: DAY },
        personId: world.personId,
        period: P5_PERIOD_MAY,
        evidence: {
          migration_case: tag,
          contributions: world.recordIds.map((attendance_record_id, index) => ({
            attendance_record_id,
            employment_contract_id: world.contractIds[index],
          })),
        },
      })),
    ])

    const { rows: conversion } = await ownerPool().query<{ converted: number }>(
      'SELECT public.convert_legacy_person_day_overlap_items() AS converted',
    )
    expect(conversion[0]?.converted).toBe(1)
    const { rows } = await ownerPool().query<{ id: string; kind: string; evidence: Record<string, unknown> }>(
      'SELECT id, kind, evidence FROM review_queue_item WHERE id = ANY($1::text[]) ORDER BY id',
      [legacyItems.map((item) => item.id)],
    )
    const byCase = new Map(rows.map((row) => [row.evidence['migration_case'], row]))
    expect(byCase.get('OPEN')?.kind).toBe('cross_contract_overlap')
    expect(byCase.get('PROPOSED')?.kind).toBe('attribution_ambiguous')
    expect(byCase.get('CLOSED')?.kind).toBe('attribution_ambiguous')
    expect(byCase.get('ALREADY')?.kind).toBe('attribution_ambiguous')
    const { rows: audit } = await ownerPool().query<{ reason: string | null }>(
      `SELECT reason FROM audit_event WHERE entity_type = 'review_queue_item' AND entity_id = $1
        AND reason LIKE '%PD-661 migration%'`,
      [legacyItems[0]!.id],
    )
    expect(audit).toHaveLength(1)
    expect(audit[0]?.reason).toContain('legacy person-day overlap converted')
    expect(await openOverlapItems(alreadyWorld)).toHaveLength(1)
  })

  it('blocks positive overlap among timed contributors even when an untimed contributor forces day_sum_only', async () => {
    const world = await seedWorld(PARTIAL)
    const orgC = await seedOrgFixture({ n: 4 })
    const lookups = await seedLookupsFixture({
      commercialContractId: orgC.commercialContractId,
      priceListStatus: 'active',
    })
    const contract = await seedBillingReadyContractFixture({
      lookups,
      n: 3,
      personId: world.personId,
      siteId: orgC.siteId,
      departmentId: orgC.openDepartmentId,
      workPackageId: orgC.workPackageId,
      jobTitleId: lookups.jobTitleIds[0]!,
      attendanceType: 'يوميات',
      payRateKind: 'hourly',
      payRate: '8.0000',
      effectiveFrom: '2026-01-01',
      isPrimary: false,
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: P5_PERIOD_MAY, hours: 8 })
    // The UNTIMED contributor, and it has to be a legacy `times_unknown` row: a post-cut-over
    // record that names no instants is given a derived shift window by the fixture, so it would
    // arrive TIMED and this case — «a day whose intervals cannot all be read falls back to the
    // day SUM» — would simply not exist. The totals-only row is the only way to write it, and
    // the one the fallback was built for.
    await seedLegacyAttendanceRows([
      {
        employmentContractId: contract.id,
        departmentId: orgC.openDepartmentId,
        entryDate: DAY,
        deviceSeconds: HOUR,
        payableSeconds: HOUR,
        timesUnknown: true,
      },
    ])
    await createClassificationRunner().run(
      { scope: 'person', ref: world.personId, period: P5_PERIOD_MAY },
      { ...CTX, legalEntityId: orgC.legalEntityId },
    )

    const personDay = await currentPersonDay(world)
    expect(personDay).toMatchObject({
      total_actual_seconds: 17 * HOUR,
      summed_contract_seconds: 17 * HOUR,
      interval_union_seconds: null,
      overlap_seconds: null,
      concurrency_check_kind: 'day_sum_only',
      over_16h: true,
      over_24h: false,
    })
    const items = await openOverlapItems(world)
    expect(items).toHaveLength(1)
    expect(items[0]?.evidence).toMatchObject({
      same_date_overlap_seconds: 4 * HOUR,
      cross_date_overlap_seconds: 0,
      overlap_seconds: 4 * HOUR,
    })
  })

  it('opens a blocker for the mutable department while leaving a mixed-department frozen person-day byte-identical', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture({ n: 41, departmentClosedOn: '2026-12-31' })
    const lookups = await seedLookupsFixture({
      commercialContractId: org.commercialContractId,
      n: 41,
      priceListStatus: 'active',
    })
    const person = await seedPersonFixture({ n: 41, ssEnrolled: false })
    const frozenContract = await seedBillingReadyContractFixture({
      lookups,
      n: 411,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.closedDepartmentId,
      workPackageId: org.workPackageId,
      jobTitleId: lookups.jobTitleIds[0]!,
      attendanceType: 'يوميات',
      payRateKind: 'hourly',
      payRate: '8.0000',
      effectiveFrom: '2026-01-01',
      isPrimary: true,
    })
    const mutableContract = await seedBillingReadyContractFixture({
      lookups,
      n: 412,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId,
      jobTitleId: lookups.jobTitleIds[1]!,
      attendanceType: 'يوميات',
      payRateKind: 'hourly',
      payRate: '8.0000',
      effectiveFrom: '2026-01-01',
      isPrimary: false,
    })
    const contractIds = [frozenContract.id, mutableContract.id]
    await seedRosterCoverFixture({ contractIds, period: P5_PERIOD_MAY, hours: 8 })
    const frozenRecord = await seedAttendanceRecordFixture({
      employmentContractId: frozenContract.id,
      departmentId: org.closedDepartmentId,
      entryDate: DAY,
      deviceSeconds: 8 * HOUR,
      payableSeconds: 8 * HOUR,
      manualInAt: `${DAY}T08:00:00+03:00`,
      manualOutAt: `${DAY}T16:00:00+03:00`,
    })
    // The MUTABLE half is a legacy row on purpose. The witness below moves its interval with an
    // UPDATE on `manual_in_at`/`manual_out_at`, and a segment-backed record would be read by
    // PD-661 through its SEGMENT — the correction would be invisible and the case would pass
    // for the wrong reason. The frozen half keeps a real segment, so the test also holds the
    // contrast that matters: an old day and a corrected day in one person-day.
    const [mutableRecordId] = await seedLegacyAttendanceRows([
      {
        employmentContractId: mutableContract.id,
        departmentId: org.openDepartmentId,
        entryDate: DAY,
        deviceSeconds: 4 * HOUR,
        payableSeconds: 4 * HOUR,
        manualInAt: `${DAY}T16:00:00+03:00`,
        manualOutAt: `${DAY}T20:00:00+03:00`,
      },
    ])
    const mutableRecord = { id: mutableRecordId! }
    await createClassificationRunner().run(
      { scope: 'person', ref: person.id, period: P5_PERIOD_MAY },
      { ...CTX, legalEntityId: org.legalEntityId },
    )
    await seedAccountingPeriodFixture({
      departmentId: org.closedDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'proposed',
    })
    const mutablePeriod = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })
    const { rows: beforeRows } = await ownerPool().query<{ snapshot: Record<string, unknown> }>(
      `SELECT to_jsonb(pdc) AS snapshot FROM person_day_classification pdc
        WHERE pdc.legal_entity_id = $1 AND pdc.person_id = $2 AND pdc.entry_date = $3::date
          AND pdc.superseded_at IS NULL`,
      [org.legalEntityId, person.id, DAY],
    )
    expect(beforeRows).toHaveLength(1)

    // Only Y changes: its payable record becomes 12:00–20:00, overlapping X's frozen 08:00–16:00.
    await withDormantCutoverGate((tx) =>
      tx.query(
        `UPDATE attendance_record
          SET manual_in_at = $2::timestamptz, manual_out_at = $3::timestamptz,
              device_seconds = $4
        WHERE id = $1`,
        [mutableRecord.id, `${DAY}T12:00:00+03:00`, `${DAY}T20:00:00+03:00`, 8 * HOUR],
      ),
    )
    await createPayableService().payable(mutableRecord.id)
    await createClassificationRunner().run(
      { scope: 'contract', ref: mutableContract.id, period: P5_PERIOD_MAY },
      { ...CTX, legalEntityId: org.legalEntityId },
    )
    const mutableWorld = {
      org,
      personId: person.id,
      contractIds: contractIds as [string, string],
      recordIds: [frozenRecord.id, mutableRecord.id],
      accountingPeriodId: mutablePeriod.id,
    }
    expect(await openOverlapItemsAt(mutableWorld, DAY)).toHaveLength(1)

    const { rows: afterRows } = await ownerPool().query<{ snapshot: Record<string, unknown> }>(
      `SELECT to_jsonb(pdc) AS snapshot FROM person_day_classification pdc
        WHERE pdc.legal_entity_id = $1 AND pdc.person_id = $2 AND pdc.entry_date = $3::date
          AND pdc.superseded_at IS NULL`,
      [org.legalEntityId, person.id, DAY],
    )
    expect(afterRows).toEqual(beforeRows)
    const frozenDepartmentBlocks = await withTransaction((tx) =>
      readCrossContractOverlapBlocksForDepartment(
        tx,
        org.legalEntityId,
        org.closedDepartmentId,
        P5_PERIOD_MAY,
      ),
    )
    expect(frozenDepartmentBlocks).toEqual([])

    await expect(createPayrollRunService().start(
      { accounting_period_id: mutablePeriod.id, version_kind: 'payment' }, CTX,
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })
    await expect(createBillingRunService().start(
      { scope: { commercial_contract_id: org.commercialContractId }, period: P5_PERIOD_MAY }, CTX,
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })
    await expect(createAccountingPeriodService().proposeClose(
      mutablePeriod.id,
      { reason_code_id: null, note: null },
      { ...CTX, legalEntityId: org.legalEntityId },
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })
    expect(await openOverlapItemsAt(mutableWorld, DAY)).toHaveLength(1)
  })

  it('refreshes evidence after an A/B record is replaced by C and gates C payroll, billing and close', async () => {
    const world = await seedWorld(PARTIAL)
    const oldItem = (await openOverlapItems(world))[0]!
    await ownerPool().query('DELETE FROM day_classification WHERE attendance_record_id = $1', [world.recordIds[1]])
    await ownerPool().query('DELETE FROM attendance_record WHERE id = $1', [world.recordIds[1]])

    const orgC = await seedOrgFixture({ n: 2 })
    const lookupsC = await seedLookupsFixture({
      commercialContractId: orgC.commercialContractId,
      priceListStatus: 'active',
    })
    const contractC = await seedBillingReadyContractFixture({
      lookups: lookupsC,
      n: 3,
      personId: world.personId,
      siteId: orgC.siteId,
      departmentId: orgC.openDepartmentId,
      workPackageId: orgC.workPackageId,
      jobTitleId: lookupsC.jobTitleIds[0]!,
      attendanceType: 'يوميات',
      payRateKind: 'hourly',
      payRate: '8.0000',
      effectiveFrom: '2026-01-01',
      isPrimary: false,
    })
    await seedRosterCoverFixture({ contractIds: [contractC.id], period: P5_PERIOD_MAY, hours: 8 })
    // Legacy, for the reason `mutableRecord` is: this row's 12:00–20:00 has to be READ as
    // manual in/out by the gate, or the overlap the witness is about would not be the one
    // PD-661 finds.
    const [recordCId] = await seedLegacyAttendanceRows([
      {
        employmentContractId: contractC.id,
        departmentId: orgC.openDepartmentId,
        entryDate: DAY,
        deviceSeconds: 8 * HOUR,
        payableSeconds: 8 * HOUR,
        manualInAt: `${DAY}T12:00:00+03:00`,
        manualOutAt: `${DAY}T20:00:00+03:00`,
      },
    ])
    const recordC = { id: recordCId! }
    const beforeReclassification = await withTransaction((tx) =>
      readCrossContractOverlapBlocksForRecords(tx, orgC.legalEntityId, [recordC.id]),
    )
    expect(beforeReclassification).toHaveLength(1)
    expect(beforeReclassification[0]?.employment_contract_ids.toSorted()).toEqual(
      [world.contractIds[0], contractC.id].toSorted(),
    )
    expect(beforeReclassification[0]?.contract_labels_ar).toHaveLength(2)
    await expect(createQueueService().resolve(oldItem.id, {
      resolution_kind: 'corrected',
      resolution_ref: null,
    }, CTX)).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved,
      status: 409,
    })
    expect((await openOverlapItems(world))[0]?.id).toBe(oldItem.id)

    const periodC = await seedAccountingPeriodFixture({
      departmentId: orgC.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })
    // Reclassification during A's payroll must keep the old item live even though R_C has
    // not yet been classified. The same live subject gate also refuses A's billing/close.
    await expect(createPayrollRunService().start(
      { accounting_period_id: world.accountingPeriodId, version_kind: 'payment' }, CTX,
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })
    await expect(createBillingRunService().start(
      { scope: { commercial_contract_id: world.org.commercialContractId }, period: P5_PERIOD_MAY }, CTX,
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })
    await expect(createAccountingPeriodService().proposeClose(
      world.accountingPeriodId,
      { reason_code_id: null, note: null },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })
    // C's own run and close gates must also use the live record before it has a day row.
    await expect(createBillingRunService().start(
      { scope: { commercial_contract_id: orgC.commercialContractId }, period: P5_PERIOD_MAY }, CTX,
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })
    await expect(createAccountingPeriodService().proposeClose(
      periodC.id,
      { reason_code_id: null, note: null },
      { ...CTX, legalEntityId: orgC.legalEntityId },
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })
    // A real payroll start reclassifies A before its gate. The live checker must still see
    // C's unclassified replacement record and preserve the blocker rather than resolving it.
    await expect(createPayrollRunService().start(
      { accounting_period_id: periodC.id, version_kind: 'payment' }, CTX,
    )).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved,
      status: 409,
      details: { person_days: [expect.objectContaining({
        person_id: world.personId,
        employment_contract_ids: expect.arrayContaining([world.contractIds[0], contractC.id]),
      })] },
    })
    expect((await openOverlapItems(world))[0]?.id).toBe(oldItem.id)

    await createClassificationRunner().run(
      { scope: 'person', ref: world.personId, period: P5_PERIOD_MAY },
      { ...CTX, legalEntityId: orgC.legalEntityId },
    )

    const { rows: refreshed } = await ownerPool().query<{ evidence: Record<string, unknown> }>(
      'SELECT evidence FROM review_queue_item WHERE id = $1', [oldItem.id],
    )
    const contributions = refreshed[0]?.evidence['contributions'] as Array<Record<string, unknown>>
    expect(contributions.map((row) => row['attendance_record_id']).toSorted()).toEqual(
      [world.recordIds[0]!, recordC.id].toSorted(),
    )
    expect(contributions.map((row) => row['employment_contract_id']).toSorted()).toEqual(
      [world.contractIds[0], contractC.id].toSorted(),
    )

    await expect(createBillingRunService().start(
      { scope: { commercial_contract_id: orgC.commercialContractId }, period: P5_PERIOD_MAY }, CTX,
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })
    await expect(createAccountingPeriodService().proposeClose(
      periodC.id,
      { reason_code_id: null, note: null },
      { ...CTX, legalEntityId: orgC.legalEntityId },
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })

    const { agent } = await app.asStaff()
    const matrix = await agent.get('/api/payroll/periods').query({ from: P5_PERIOD_MAY, to: P5_PERIOD_MAY })
    expect(matrix.status, matrix.text).toBe(200)
    const rows = (matrix.body as { rows: Array<{ department_id: string; year_month: string; blocking: Array<{ kind: string }> }> }).rows
    expect(rows.find((row) => row.department_id === orgC.openDepartmentId && row.year_month === P5_PERIOD_MAY)
      ?.blocking.map((item) => item.kind)).toContain('cross_contract_overlap')
  })

  it('uses every pair for three contracts and blocks close in both participating departments', async () => {
    const world = await seedWorld(PARTIAL)
    const orgC = await seedOrgFixture({ n: 3 })
    const lookupsC = await seedLookupsFixture({
      commercialContractId: orgC.commercialContractId,
      priceListStatus: 'active',
    })
    const contractC = await seedBillingReadyContractFixture({
      lookups: lookupsC,
      n: 4,
      personId: world.personId,
      siteId: orgC.siteId,
      departmentId: orgC.openDepartmentId,
      workPackageId: orgC.workPackageId,
      jobTitleId: lookupsC.jobTitleIds[0]!,
      attendanceType: 'يوميات',
      payRateKind: 'hourly',
      payRate: '8.0000',
      effectiveFrom: '2026-01-01',
      isPrimary: false,
    })
    await seedRosterCoverFixture({ contractIds: [contractC.id], period: P5_PERIOD_MAY, hours: 8 })
    await withDormantCutoverGate((tx) =>
      tx.query(
        `UPDATE attendance_record
          SET manual_in_at = $2::timestamptz, manual_out_at = $3::timestamptz
        WHERE id = $1`,
        [world.recordIds[0], `${DAY}T08:00:00+03:00`, `${DAY}T16:00:00+03:00`],
      ),
    )
    await withDormantCutoverGate((tx) =>
      tx.query(
        `UPDATE attendance_record SET manual_in_at = $2::timestamptz, manual_out_at = $3::timestamptz
        WHERE id = $1`,
        [world.recordIds[1], `${DAY}T09:00:00+03:00`, `${DAY}T17:00:00+03:00`],
      ),
    )
    // Contract C is planted as a LEGACY row for the reason every record in this file is: a
    // 15:00–19:00 segment would overlap contract A's 12:00–16:00 pair, and 1151 refuses that
    // outright. The arithmetic the witness then asserts — union 11 h, sum 20 h, overlap 9 h —
    // is the FALLBACK branch's arithmetic (manual in/out with no segment), which is the only
    // place these three overlapping contracts can exist at all.
    await seedLegacyAttendanceRows([
      {
        employmentContractId: contractC.id,
        departmentId: orgC.openDepartmentId,
        entryDate: DAY,
        deviceSeconds: 4 * HOUR,
        payableSeconds: 4 * HOUR,
        manualInAt: `${DAY}T15:00:00+03:00`,
        manualOutAt: `${DAY}T19:00:00+03:00`,
      },
    ])
    const batch = await seedImportBatchFixture({ siteId: world.org.siteId })
    for (const [start, end] of [['08:00', '12:00'], ['12:00', '16:00']] as const) {
      await seedPunchPairFixture({
        inAt: ammanInstant(DAY, start),
        outAt: ammanInstant(DAY, end),
        entryDate: DAY,
        personId: world.personId,
        employmentContractId: world.contractIds[0],
        pairingMethod: 'manual',
        importBatchId: batch.id,
      })
    }
    await createClassificationRunner().run(
      { scope: 'person', ref: world.personId, period: P5_PERIOD_MAY },
      { ...CTX, legalEntityId: orgC.legalEntityId },
    )

    const personDay = await currentPersonDay(world)
    expect(personDay).toMatchObject({
      total_actual_seconds: 11 * HOUR,
      summed_contract_seconds: 20 * HOUR,
      interval_union_seconds: 11 * HOUR,
      overlap_seconds: 9 * HOUR,
    })
    const item = (await openOverlapItems(world))[0]!
    const evidenceRows = item.evidence['contributions'] as Array<Record<string, unknown>>
    const contractA = evidenceRows.find((row) => row['employment_contract_id'] === world.contractIds[0])
    expect(contractA?.['intervals']).toHaveLength(2)
    expect(evidenceRows.map((row) => row['employment_contract_id']).toSorted()).toEqual(
      [...world.contractIds, contractC.id].toSorted(),
    )

    const periodC = await seedAccountingPeriodFixture({
      departmentId: orgC.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })
    await expect(createAccountingPeriodService().proposeClose(
      world.accountingPeriodId,
      { reason_code_id: null, note: null },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })
    await expect(createAccountingPeriodService().proposeClose(
      periodC.id,
      { reason_code_id: null, note: null },
      { ...CTX, legalEntityId: orgC.legalEntityId },
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved, status: 409 })

    const { agent } = await app.asStaff()
    const matrix = await agent.get('/api/payroll/periods').query({ from: P5_PERIOD_MAY, to: P5_PERIOD_MAY })
    expect(matrix.status, matrix.text).toBe(200)
    const rows = (matrix.body as { rows: Array<{ department_id: string; year_month: string; blocking: Array<{ kind: string }> }> }).rows
    for (const departmentId of [world.org.openDepartmentId, orgC.openDepartmentId]) {
      expect(rows.find((row) => row.department_id === departmentId && row.year_month === P5_PERIOD_MAY)
        ?.blocking.map((blocker) => blocker.kind)).toContain('cross_contract_overlap')
    }
  })

  it.each(SCENARIOS)('$name: records, per-contract buckets, person-day union, signals and queue', async (scenario) => {
    const world = await seedWorld(scenario)
    const actual = await recordAndClassifications(world)
    expect(actual).toHaveLength(2)
    expect(actual.map((row) => ({
      contract: row.employment_contract_id,
      device_seconds: row.device_seconds,
      payable_seconds: row.payable_seconds,
      in: row.clock_in,
      out: row.clock_out,
      basic: row.basic_seconds,
      ot: row.overtime_seconds,
      authorised_ot: row.authorised_overtime_seconds,
      unauthorised_ot: row.unauthorised_overtime_seconds,
      rest: row.rest_day_seconds,
      holiday: row.holiday_seconds,
    }))).toEqual(world.contractIds.map((contract, index) => {
      const interval = scenario.intervals[index]!
      const contractOt = Math.max(interval.seconds - 8 * HOUR, 0)
      return {
        contract,
        device_seconds: interval.seconds,
        payable_seconds: interval.seconds,
        in: interval.in,
        out: interval.out,
        basic: interval.seconds - contractOt,
        ot: contractOt,
        authorised_ot: 0,
        unauthorised_ot: contractOt,
        rest: 0,
        holiday: 0,
      }
    }))

    const personDay = await currentPersonDay(world)
    expect(personDay.total_actual_seconds).toBe(scenario.unionSeconds)
    expect(personDay.summed_contract_seconds).toBe(scenario.sumSeconds)
    expect(personDay.interval_union_seconds).toBe(scenario.unionSeconds)
    expect(personDay.overlap_seconds).toBe(scenario.overlapSeconds)
    expect(personDay.statutory_basic_seconds).toBe(Math.min(scenario.unionSeconds, 8 * HOUR))
    expect(personDay.statutory_overtime_seconds).toBe(Math.max(scenario.unionSeconds - 8 * HOUR, 0))
    expect(personDay.statutory_basic_seconds + personDay.statutory_overtime_seconds)
      .toBe(personDay.total_actual_seconds)
    expect(personDay.concurrency_check_kind).toBe('time_overlap')
    expect(personDay.over_16h).toBe(scenario.unionSeconds > 16 * HOUR)
    expect(personDay.over_24h).toBe(scenario.unionSeconds > 24 * HOUR)

    const overlaps = await openOverlapItems(world)
    expect(overlaps).toHaveLength(scenario.hasOverlap ? 1 : 0)
    if (scenario.hasOverlap) {
      expect(overlaps[0]).toMatchObject({
        kind: 'cross_contract_overlap',
        status: 'open',
        blocks_close: true,
        subject_ref: { person_id: world.personId, entry_date: DAY },
      })
      expect(overlaps[0]?.evidence).toMatchObject({
        summed_contract_seconds: scenario.sumSeconds,
        interval_union_seconds: scenario.unionSeconds,
        overlap_seconds: scenario.overlapSeconds,
      })
      expect(overlaps[0]?.evidence['contributions']).toHaveLength(2)
    }
    const { rows: legacyAttributionItems } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM review_queue_item
        WHERE person_id = $1 AND period = $2 AND kind = 'attribution_ambiguous'
          AND status <> 'resolved'`,
      [world.personId, P5_PERIOD_MAY],
    )
    expect(Number(legacyAttributionItems[0]?.count ?? 0)).toBe(0)
    const { rows: alerts } = await ownerPool().query<{ kind: string }>(
      `SELECT kind FROM review_queue_item
        WHERE person_id = $1 AND period = $2
          AND kind IN ('over_16h_person_day', 'over_24h_person_day')
          AND status <> 'resolved' ORDER BY kind`,
      [world.personId, P5_PERIOD_MAY],
    )
    // The 26-hour contract-sum control has only 13 physical hours, so neither threshold fires.
    expect(alerts).toHaveLength(0)

    if (!scenario.hasOverlap) {
      await approveAttendanceDaysFixture({ departmentId: world.org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
      const payroll = await createPayrollRunService().start(
        { accounting_period_id: world.accountingPeriodId, version_kind: 'payment' }, CTX,
      )
      const byContract = await payrollLinesByContract(world, payroll.run_id)
      for (const [index, contractId] of world.contractIds.entries()) {
        const lines = byContract.get(contractId) ?? []
        const basic = lines.find((line) => line.line_type === 'basic')
        expect(Number(basic?.quantity_seconds)).toBe(scenario.intervals[index]!.seconds)
        expect(String(basic?.amount)).toBe((scenario.intervals[index]!.seconds / HOUR).toFixed(4))
        expect(lines.filter((line) => line.line_type === 'overtime')).toHaveLength(0)
        expect(lines.filter((line) => ['rest_entitlement', 'holiday_allowance', 'rest_day_work', 'holiday_work'].includes(String(line.line_type)))).toHaveLength(0)
      }

      const billing = await createBillingRunService().start(
        { scope: { commercial_contract_id: world.org.commercialContractId }, period: P5_PERIOD_MAY }, CTX,
      )
      expect(await billingLinesByContract(billing.run_id)).toEqual(world.contractIds.map((contract, index) => ({
        employment_contract_id: contract,
        attendance_record_id: world.recordIds[index],
        hour_class: 'regular',
        quantity_seconds: scenario.intervals[index]!.seconds,
        amount: ((scenario.intervals[index]!.seconds / HOUR) * 2.5).toFixed(4),
      })))
    }
  })

  it('blocks all money/close gates, refuses decision-only resolution, then reclassifies a T-1 repair and releases exact per-contract money', async () => {
    const world = await seedWorld(CLEAN_BEFORE_PARTIAL)
    // Keep a draft based on clean adjacent shifts; invoice issue must refuse once B is
    // corrected into A's interval because both records remain invoice source contributions.
    await approveAttendanceDaysFixture({ departmentId: world.org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    const initialPayroll = await createPayrollRunService().start(
      { accounting_period_id: world.accountingPeriodId, version_kind: 'payment' }, CTX,
    )
    const initialBilling = await createBillingRunService().start(
      { scope: { commercial_contract_id: world.org.commercialContractId }, period: P5_PERIOD_MAY }, CTX,
    )
    const initialPayrollLines = await payrollLinesByContract(world, initialPayroll.run_id)
    const initialBillingLines = await billingLinesByContract(initialBilling.run_id)
    const issuer = await seedUser({ id: 'PD661-OVERLAP-ISSUER' })
    const issuerCtx: WriteContext = {
      ...CTX,
      actorId: issuer.id,
      legalEntityId: world.org.legalEntityId,
      requestId: 'pd661-overlap-invoice',
    }
    const invoiceService = createInvoiceService()
    const draft = await invoiceService.createDraft({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: P5_PERIOD_MAY,
    }, issuerCtx)
    expect(draft.invoice.total).toBe('40.0000')
    expect(initialBilling.run_id).toBeTruthy()

    // Seed an already-overlapping legacy manual record after the clean money snapshots.
    // T-1 correctly refuses to create a new overlap, so this fixture mutation models the
    // pre-existing bad state the detector and repair-only gate must handle.
    await withDormantCutoverGate((tx) =>
      tx.query(
        `UPDATE attendance_record
          SET manual_in_at = $2::timestamptz, manual_out_at = $3::timestamptz
        WHERE id = $1`,
        [world.recordIds[1], `${DAY}T12:00:00+03:00`, `${DAY}T20:00:00+03:00`],
      ),
    )
    await createClassificationRunner().run(
      { scope: 'person', ref: world.personId, period: P5_PERIOD_MAY },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    const queue = await openOverlapItems(world)
    expect(queue).toHaveLength(1)
    await expectOverlapRefusal(
      createPayrollRunService().start({ accounting_period_id: world.accountingPeriodId, version_kind: 'payment' }, CTX),
      'payroll_run_start',
      world,
      DOMAIN_ERROR_CODES.BlockingItems,
    )
    await expectOverlapRefusal(
      createBillingRunService().start(
        { scope: { commercial_contract_id: world.org.commercialContractId }, period: P5_PERIOD_MAY }, CTX,
      ),
      'billing_run',
      world,
      DOMAIN_ERROR_CODES.ApprovalChainIncomplete,
    )
    await expectOverlapRefusal(
      invoiceService.issue(draft.invoice.id, {}, issuerCtx),
      'invoice_issue',
      world,
      DOMAIN_ERROR_CODES.ApprovalChainIncomplete,
    )
    await expectOverlapRefusal(
      createAccountingPeriodService().proposeClose(
        world.accountingPeriodId,
        { reason_code_id: null, note: null },
        { ...CTX, legalEntityId: world.org.legalEntityId },
      ),
      'month_propose_close',
      world,
    )
    await expectOverlapRefusal(
      createQueueService().resolve(queue[0]!.id, {
        resolution_kind: 'assigned_contract',
        resolution_ref: { employment_contract_id: world.contractIds[0] },
      }, CTX),
      'queue_item_resolve',
      world,
    )
    const stillOpen = await ownerPool().query<{ status: string; resolution_kind: string | null }>(
      'SELECT status, resolution_kind FROM review_queue_item WHERE id = $1', [queue[0]!.id],
    )
    expect(stillOpen.rows[0]).toEqual({ status: 'open', resolution_kind: null })
    const refusedPeriod = await ownerPool().query<{ status: string }>(
      'SELECT status FROM accounting_period WHERE id = $1', [world.accountingPeriodId],
    )
    expect(refusedPeriod.rows[0]?.status).toBe('open')
    const [payrollCount, billingCount, invoiceStatus] = await Promise.all([
      ownerPool().query<{ count: number }>('SELECT count(*)::int AS count FROM payroll_run'),
      ownerPool().query<{ count: number }>('SELECT count(*)::int AS count FROM billing_run'),
      ownerPool().query<{ status: string }>('SELECT status FROM invoice WHERE id = $1', [draft.invoice.id]),
    ])
    expect(payrollCount.rows[0]?.count).toBe(1)
    expect(billingCount.rows[0]?.count).toBe(1)
    expect(invoiceStatus.rows[0]?.status).toBe('draft')
    expect(initialPayroll.run_id).toBeTruthy()
    expect(await payrollLinesByContract(world, initialPayroll.run_id)).toEqual(initialPayrollLines)
    expect(await billingLinesByContract(initialBilling.run_id)).toEqual(initialBillingLines)

    const beforeRepair = await currentPersonDay(world)
    const repair = await repairThroughT1(world.recordIds[0]!, '08:00', '12:00', 'PD661MANUALFIX')
    expect(repair.status, repair.text).toBe(200)
    const afterRepair = await currentPersonDay(world)
    expect(afterRepair).toMatchObject({
      total_actual_seconds: 12 * HOUR,
      summed_contract_seconds: 12 * HOUR,
      interval_union_seconds: 12 * HOUR,
      overlap_seconds: 0,
      over_16h: false,
      over_24h: false,
    })
    expect(afterRepair.id).not.toBe(beforeRepair.id)
    const { rows: resolved } = await ownerPool().query<{
      status: string
      resolution_kind: string
      resolution_ref: Record<string, unknown>
      resolution_note: string
    }>(
      `SELECT status, resolution_kind, resolution_ref, resolution_note
         FROM review_queue_item WHERE id = $1`,
      [queue[0]!.id],
    )
    expect(resolved[0]).toMatchObject({
      status: 'resolved',
      resolution_kind: 'corrected',
      resolution_ref: {
        person_day_classification_id: afterRepair.id,
        repaired_attendance_record_ids: [...world.recordIds].toSorted(),
      },
    })
    expect(resolved[0]?.resolution_note).toContain('Automatically resolved after attendance intervals were repaired')
    const { rows: audit } = await ownerPool().query<{ after: Record<string, unknown> }>(
      `SELECT after FROM audit_event
        WHERE entity_type = 'review_queue_item' AND entity_id = $1 AND action = 'update'
        ORDER BY at DESC LIMIT 1`,
      [queue[0]!.id],
    )
    expect(audit[0]?.after).toMatchObject({
      repair: {
        attendance_record_ids: [...world.recordIds].toSorted(),
        person_day_classification_id: afterRepair.id,
      },
    })

    // The T-1 correction reopens its attendance approval state. This fixture helper models
    // completion of the existing approval chain before money is run; it does not alter hours.
    await approveAttendanceDaysFixture({ departmentId: world.org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    const payroll = await createPayrollRunService().start(
      { accounting_period_id: world.accountingPeriodId, version_kind: 'payment' }, CTX,
    )
    const byContract = await payrollLinesByContract(world, payroll.run_id)
    expect(byContract.get(world.contractIds[0]!)?.find((line) => line.line_type === 'basic')).toMatchObject({
      quantity_seconds: 4 * HOUR,
      amount: '4.0000',
    })
    expect(byContract.get(world.contractIds[1]!)?.find((line) => line.line_type === 'basic')).toMatchObject({
      quantity_seconds: 8 * HOUR,
      amount: '8.0000',
    })
    for (const lines of byContract.values()) {
      expect(lines.filter((line) => line.line_type === 'overtime')).toHaveLength(0)
      expect(lines.filter((line) => ['rest_entitlement', 'holiday_allowance', 'rest_day_work', 'holiday_work'].includes(String(line.line_type)))).toHaveLength(0)
    }
    await createPayrollRunService().freeze(payroll.run_id, CTX)
    const settlement = await createSettlementService().assemble({ period: P5_PERIOD_MAY, person_id: world.personId }, CTX)
    expect(settlement.settlement.gross).toBe('12.0000')
    expect(settlement.settlement.net).toBe('12.0000')

    const billing = await createBillingRunService().start(
      { scope: { commercial_contract_id: world.org.commercialContractId }, period: P5_PERIOD_MAY }, CTX,
    )
    expect(await billingLinesByContract(billing.run_id)).toEqual([
      {
        employment_contract_id: world.contractIds[0], attendance_record_id: world.recordIds[0],
        hour_class: 'regular', quantity_seconds: 4 * HOUR, amount: '10.0000',
      },
      {
        employment_contract_id: world.contractIds[1], attendance_record_id: world.recordIds[1],
        hour_class: 'regular', quantity_seconds: 8 * HOUR, amount: '20.0000',
      },
    ])
    const regenerated = await invoiceService.regenerate(draft.invoice.id, issuerCtx)
    expect(regenerated.invoice.total).toBe('30.0000')
    const issued = await invoiceService.issue(draft.invoice.id, {}, issuerCtx)
    expect(issued.invoice.total).toBe('30.0000')

    const profitability = createProfitabilityService()
    await profitability.compute({
      scope_kind: 'commercial_contract',
      scope_ref: world.org.commercialContractId,
      from: FROM,
      to: TO,
    }, issuerCtx)
    const profitabilityRead = await profitability.read(await readerContext(P5_PERIOD_MAY), {
      scope_kind: 'commercial_contract',
      scope_ref: world.org.commercialContractId,
      from: FROM,
      to: TO,
    })
    const profit = profitabilityRead.rows.find((row) => row.period === P5_PERIOD_MAY)
    expect(profit).toMatchObject({ revenue: '30.0000', labour_cost: '12.0000', margin: '18.0000' })

    const closer = await seedUser({ id: 'PD661-CLOSE-OPERATOR' })
    await expect(createAccountingPeriodService().proposeClose(
      world.accountingPeriodId,
      { reason_code_id: null, note: null },
      { ...CTX, actorId: closer.id, legalEntityId: world.org.legalEntityId },
    )).resolves.toMatchObject({ status: 'proposed' })
  })

  it('refuses a close override for a live overlap without inserting an applied override', async () => {
    const world = await seedWorld(PARTIAL)
    const item = (await openOverlapItems(world))[0]!
    const before = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM "override" WHERE accounting_period_ref = $1`,
      [world.accountingPeriodId],
    )

    await expect(overrideBlockerService(world.accountingPeriodId, {
      queue_item_id: item.id,
      reason_code_id: null,
      note: 'تجاوز تجريبي',
    }, { ...CTX, legalEntityId: world.org.legalEntityId })).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved,
      status: 409,
    })

    const after = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM "override" WHERE accounting_period_ref = $1`,
      [world.accountingPeriodId],
    )
    expect(after.rows[0]?.count).toBe(before.rows[0]?.count)
  })

  it('a proposed month stays frozen until withdrawn, then the manual repair auto-resolves the item', async () => {
    const world = await seedWorld(PARTIAL, { periodStatus: 'proposed' })
    const queue = await openOverlapItems(world)
    expect(queue).toHaveLength(1)

    // Billing run and invoice issue share this live-record gate. Once the subject period is
    // frozen, its historical queue row is deliberately outside both mutable money scopes.
    const frozenMoneyGate = await withTransaction((tx) =>
      readCrossContractOverlapBlocksForRecords(tx, world.org.legalEntityId, world.recordIds),
    )
    expect(frozenMoneyGate).toEqual([])

    const before = await currentPersonDay(world)
    const approverPeriod = await seedAccountingPeriodFixture({
      departmentId: world.org.openDepartmentId,
      yearMonth: '2026-06',
      status: 'closed',
    })
    const { rows: approvers } = await ownerPool().query<{ approved_by: string }>(
      'SELECT approved_by FROM accounting_period WHERE id = $1', [approverPeriod.id],
    )
    await expect(createAccountingPeriodService().approveClose(
        world.accountingPeriodId,
        { reason_code_id: null, note: null },
        { ...CTX, legalEntityId: world.org.legalEntityId, actorId: approvers[0]!.approved_by },
      ),
    ).rejects.toMatchObject({ status: 409 })

    const frozenRun = await createClassificationRunner({ periodLock: createAccountingPeriodLock() }).run(
      { scope: 'person', ref: world.personId, period: P5_PERIOD_MAY },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    const { rows: runRows } = await ownerPool().query<{ locked_skipped: number }>(
      'SELECT locked_skipped FROM classification_run WHERE id = $1', [frozenRun.run_id],
    )
    expect(runRows[0]?.locked_skipped).toBe(2)
    expect((await currentPersonDay(world)).id).toBe(before.id)
    const rejected = await repairThroughT1(world.recordIds[0]!, '08:00', '12:00', 'PD661PROPOSED')
    expect(rejected.status).toBe(409)
    expect(rejected.body.code).toBe('PeriodProposed')
    expect((await currentPersonDay(world)).id).toBe(before.id)
    expect((await openOverlapItems(world))[0]?.status).toBe('open')

    const operator = await seedUser({ id: 'PD661-WITHDRAW-OPERATOR' })
    await createAccountingPeriodService().withdrawClose(
      world.accountingPeriodId,
      { reason_code_id: null, note: 'withdraw so the overlap can be repaired' },
      { ...CTX, actorId: operator.id, legalEntityId: world.org.legalEntityId },
    )
    const repaired = await repairThroughT1(world.recordIds[0]!, '08:00', '12:00', 'PD661AFTERWITHDRAW')
    expect(repaired.status, repaired.text).toBe(200)
    expect(await openOverlapItems(world)).toHaveLength(0)
    expect((await currentPersonDay(world)).overlap_seconds).toBe(0)
  })

  it('preserves an existing legacy-shaped overlap item and person-day after a closed-month version sweep', async () => {
    const world = await seedWorld(PARTIAL)
    const legacyItem = await seedReviewQueueItemFixture({
      kind: 'attribution_ambiguous',
      subjectRef: { person_id: world.personId, entry_date: DAY },
      personId: world.personId,
      period: P5_PERIOD_MAY,
      evidence: {
        contributions: world.recordIds.map((attendance_record_id, index) => ({
          attendance_record_id,
          employment_contract_id: world.contractIds[index],
        })),
      },
    })
    // Model a pre-1140 snapshot: the previous classifier stored the duplicate contract sum
    // and did not have interval evidence, so a closed history row has NULL union/overlap.
    await ownerPool().query(
      `UPDATE person_day_classification
          SET total_actual_seconds = $2, summed_contract_seconds = $2,
              interval_union_seconds = NULL, overlap_seconds = NULL,
              statutory_basic_seconds = $3, statutory_overtime_seconds = $4
        WHERE person_id = $1 AND entry_date = $5::date AND superseded_at IS NULL`,
      [world.personId, 16 * HOUR, 8 * HOUR, 8 * HOUR, DAY],
    )
    const closer = await seedUser({ id: 'PD661-LEGACY-CLOSED-OPERATOR' })
    await ownerPool().query(
      `UPDATE accounting_period
          SET status = 'closed', approved_by = $2, closed_at = now()
        WHERE id = $1`,
      [world.accountingPeriodId, closer.id],
    )
    const beforePdc = await ownerPool().query<{ row: string }>(
      `SELECT to_jsonb(p)::text AS row FROM person_day_classification p
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_at IS NULL`,
      [world.personId, DAY],
    )
    const beforeItem = await ownerPool().query<{ row: string }>(
      'SELECT to_jsonb(q)::text AS row FROM review_queue_item q WHERE id = $1', [legacyItem.id],
    )
    const result = await createClassificationRunner({ periodLock: createAccountingPeriodLock() }).run(
      { scope: 'person', ref: world.personId, period: P5_PERIOD_MAY },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    const { rows: runRows } = await ownerPool().query<{ locked_skipped: number }>(
      'SELECT locked_skipped FROM classification_run WHERE id = $1', [result.run_id],
    )
    expect(runRows[0]?.locked_skipped).toBe(2)
    const afterPdc = await ownerPool().query<{ row: string }>(
      `SELECT to_jsonb(p)::text AS row FROM person_day_classification p
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_at IS NULL`,
      [world.personId, DAY],
    )
    expect(afterPdc.rows[0]?.row).toBe(beforePdc.rows[0]?.row)
    const afterItem = await ownerPool().query<{ row: string }>(
      'SELECT to_jsonb(q)::text AS row FROM review_queue_item q WHERE id = $1', [legacyItem.id],
    )
    expect(afterItem.rows[0]?.row).toBe(beforeItem.rows[0]?.row)
    expect((await openOverlapItems(world))).toHaveLength(1)
    const { rows: versions } = await ownerPool().query<{ version: number }>(
      'SELECT classifier_version() AS version',
    )
    expect(versions[0]?.version).toBe(2)
    const rejected = await repairThroughT1(world.recordIds[0]!, '08:00', '12:00', 'PD661CLOSED')
    expect(rejected.status).toBe(409)
    expect(rejected.body.code).toBe('PeriodClosed')
    expect((await openOverlapItems(world))[0]?.status).toBe('open')
  })

  it('a device-punch pair remains evidence while its T-1 replacement repairs the overlap', async () => {
    const world = await seedWorld(PARTIAL, { secondRecord: false, classify: false })
    await ownerPool().query(
      `UPDATE employment_contract SET device_work_code = 'PD661-B' WHERE id = $1`,
      [world.contractIds[1]],
    )
    const batch = await seedImportBatchFixture({ siteId: world.org.siteId })
    const { events } = await seedPunchEventsFixture(batch.id, [
      {
        deviceSerial: 'PD661-DEVICE', rawBadge: 'PD661-BADGE',
        punchedAt: ammanInstant(DAY, '12:00'), punchState: 'check_in',
        entryDateProvisional: DAY, personId: world.personId,
        workCode: 'PD661-B',
        resolutionStatus: 'resolved', resolutionReason: 'matched_identifier', cleaningState: 'kept',
      },
      {
        deviceSerial: 'PD661-DEVICE', rawBadge: 'PD661-BADGE',
        punchedAt: ammanInstant(DAY, '20:00'), punchState: 'check_out',
        entryDateProvisional: DAY, personId: world.personId,
        workCode: 'PD661-B',
        resolutionStatus: 'resolved', resolutionReason: 'matched_identifier', cleaningState: 'kept',
      },
    ], { deviceSiteId: world.org.siteId })
    const [inEvent, outEvent] = events
    if (!inEvent || !outEvent) throw new Error('PD-661 device correction requires an in/out pair')
    const pair = await seedPunchPairFixture({
      inEventId: inEvent.id,
      inEventPunchedAt: inEvent.punchedAt,
      outEventId: outEvent.id,
      outEventPunchedAt: outEvent.punchedAt,
      inAt: ammanInstant(DAY, '12:00'),
      outAt: ammanInstant(DAY, '20:00'),
      entryDate: DAY,
      personId: world.personId,
      employmentContractId: world.contractIds[1],
      importBatchId: batch.id,
    })
    const attributed = await createAttributionService().attribute(pair.id)
    expect(attributed.outcome).toBe('attributed')
    if (attributed.outcome !== 'attributed') return
    world.recordIds.push(attributed.record_id)
    await createClassificationRunner().run(
      { scope: 'person', ref: world.personId, period: P5_PERIOD_MAY },
      { ...CTX, legalEntityId: world.org.legalEntityId },
    )
    const queue = await openOverlapItems(world)
    expect(queue).toHaveLength(1)
    const originalEvents = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM punch_event WHERE id = ANY($1::text[])',
      [[inEvent.id, outEvent.id]],
    )
    expect(originalEvents.rows[0]?.count).toBe('2')

    // PD-673 R7: this is DEVICE evidence, so the repair is T-6's replace-pair, not a T-1
    // from-to (which now refuses with `DeviceSegmentExists`). PD-661's claim is unchanged —
    // evidence kept, overlap repaired, money gate released.
    const repaired = await repairDevicePairThroughT6(pair.id, '16:00', '20:00', 'PD661DEVICEFIX')
    expect(repaired.status, repaired.text).toBe(200)
    expect(await openOverlapItems(world)).toHaveLength(0)
    const { rows } = await ownerPool().query<{
      old_pair_replaced_by: string | null
      current_pair_id: string
      current_pair_method: string
      in_time: string
      out_time: string
      event_count: string
    }>(
      // The CURRENT pair is the day's EFFECTIVE segment, not `attendance_record.punch_pair_id`.
      // PD-239 froze that column (it is not written by `record-upsert.ts` and every reader moved
      // to a MIN/MAX join over the day's pairs), and T-6's replace is a segment act, not a
      // record-pointer rewrite — so `punch_pair_id` stays whatever pairing left there. PD-661's
      // claims are unchanged: the OLD pair is superseded BY the current one, the current pair
      // carries the repaired clocks, and both original punch events survive as evidence.
      `SELECT old.superseded_by_pair_id AS old_pair_replaced_by,
              current.id AS current_pair_id, current.pairing_method AS current_pair_method,
              to_char(current.in_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') AS in_time,
              to_char(current.out_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') AS out_time,
              (SELECT count(*)::text FROM punch_event WHERE id = ANY($2::text[])) AS event_count
         FROM attendance_record ar
         JOIN punch_pair old ON old.id = $1
         JOIN punch_pair current
           ON current.employment_contract_id = ar.employment_contract_id
          AND current.entry_date = ar.entry_date
          AND current.superseded_by_pair_id IS NULL
          AND current.held_by_item_id IS NULL
        WHERE ar.id = $3`,
      [pair.id, [inEvent.id, outEvent.id], attributed.record_id],
    )
    expect(rows[0], 'the day must hold exactly one effective segment after the replace').toMatchObject({
      old_pair_replaced_by: expect.any(String),
      current_pair_method: 'manual',
      in_time: '16:00',
      out_time: '20:00',
      event_count: '2',
    })
    expect(rows[0]?.old_pair_replaced_by, 'the replaced pair is superseded BY the current one').toBe(
      rows[0]?.current_pair_id,
    )
    expect((await currentPersonDay(world)).overlap_seconds).toBe(0)
  })
})

/* ──────────────────────────────────────────────────────────────────────────────
 * PD-673 R7 — WHAT PD-661'S OVERLAP GATE CAN STILL SEE AFTER THE CUT-OVER
 *
 * The determination this lane was asked to make, written down where the nineteen
 * witnesses that assume the opposite can be found and read.
 *
 * PD-661's live checker reads each record's intervals as
 * `COALESCE(<effective segments>, manual_in_at/manual_out_at)`
 * — `cross-contract-overlap-live.ts:100-127`. 1151 then makes the first branch
 * incapable of holding two overlapping intervals for one person:
 * `punch_pair_effective_segments_do_not_overlap` is EXCLUDE ON (person_id) over
 * `tstzrange(in_at, out_at, '[)')`, deferrable, for every effective segment. So:
 *
 *   · `overlap_seconds > 0` is unreachable for attended days. The witnesses below
 *     plant two EFFECTIVE segments over the same minutes and 1151 refuses them.
 *   · the `manual_in_at` fallback fires only for a record with NO effective
 *     segment, and since 1156 an attended record always has one — the fallback is
 *     reachable only for a legacy row, which is what §12.0 means by «the day-sum
 *     fallback applies to legacy rows only».
 *   · the overlap that still EXISTS in the product is a device pair overlapping an
 *     effective one, and it is STORED HELD with a critical `segment_conflict`.
 *     §12.0 adds `segment_conflict` to the OTHER detectors «deliberately», never to
 *     this one: it travels as a person-scoped halt and hold (§15.4), and
 *     `gates/inout/conflict-money.spec.ts` witnesses that consequence end to end.
 *
 * So the gate stays, for legacy rows and as defence in depth (§15.6), and can no
 * longer fire on attendance the product itself produced. The money effect of a
 * genuine cross-contract overlap — one person's contract, two overlapping days —
 * now needs a day that 1151 would refuse to exist, which is a real question for
 * the owner rather than a conversion: there is no product path that creates it.
 * ────────────────────────────────────────────────────────────────────────── */

describe('PD-673 R7 · the overlap PD-661 used to detect is no longer representable as effective segments', () => {
  it('R7 refuses two EFFECTIVE segments of one person covering the same minutes — so overlap_seconds > 0 is unreachable', async () => {
    const world = await seedInoutWorld({ period: '2026-07' })

    // One contract, two effective segments, two hours of shared minutes. This is the
    // narrowest form of the world the witnesses above assume, and the refusal is the
    // whole point: it is not that the FIXTURE cannot write overlap (the 19 failures are
    // precisely it refusing), it is that the DATABASE will not hold it.
    await expect(
      seedAttendanceRecordFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        entryDate: '2026-07-08',
        payableSeconds: 8 * HOUR,
        segments: [
          { inAt: '2026-07-08T08:00:00+03:00', outAt: '2026-07-08T12:00:00+03:00' },
          { inAt: '2026-07-08T10:00:00+03:00', outAt: '2026-07-08T14:00:00+03:00' },
        ],
      }),
      'two effective segments of one person over 10:00–12:00 — R7’s exclusion is the whole of the answer',
    ).rejects.toThrow(/punch_pair_effective_segments_do_not_overlap/)
  })

  it('the reachable overlap is HELD with a critical segment_conflict, and PD-661 reports NO overlap for it', async () => {
    const { agent } = await app.asStaff()
    await seedAttendanceRuleLayer()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'PD661R7' })
    const world = await seedInoutWorld({ period: '2026-07' })
    const entryDate = '2026-07-08'

    const typed = await postManualSegment({
      world, agent, entryDate, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)

    // The device contradicts it, and the two hours in common are the overlap the old
    // gate would have blocked a whole run over.
    const imported = await postDeviceImport(agent, world, [
      { date: entryDate, time: '09:00', state: 'Check In' },
      { date: entryDate, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, entryDate)
    const held = segments.filter((segment) => segment.held_by_item_id !== null)
    const effective = segments.filter((segment) => segment.held_by_item_id === null)
    expect(held, 'R2 — the colliding device pair is STORED, not refused and not deleted').toHaveLength(1)
    expect(effective.map((segment) => segment.origin)).toEqual(['supervisor_typed'])

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    expect(items.filter((item) => item.kind === 'segment_conflict'), 'R7/L-1 — the overlap opens a review').toHaveLength(1)
    expect(
      items.filter((item) => item.kind === 'cross_contract_overlap'),
      '§12.0 — segment_conflict is deliberately NOT routed to PD-661’s overlap gate; it is a person-scoped halt (§15.4)',
    ).toEqual([])

    // Now ask PD-661 directly, through its own reader, about the day that really exists.
    const { rows: meta } = await ownerPool().query<{ legal_entity_id: string; id: string }>(
      `SELECT ec.legal_entity_id, ar.id
         FROM attendance_record ar
         JOIN employment_contract ec ON ec.id = ar.employment_contract_id
        WHERE ar.person_id = $1 AND ar.employment_contract_id = $2 AND ar.entry_date = $3::date`,
      [world.personId, world.contractId, entryDate],
    )
    expect(meta, 'the attended day must have a record for the gate to read').toHaveLength(1)

    const live = await liveCrossContractOverlap(ownerPool(), meta[0]!.legal_entity_id, world.personId, entryDate)
    expect(
      live.has_positive_overlap,
      'the two hours of shared evidence are HELD, and a held pair is not effective — so PD-661 sees one clean day',
    ).toBe(false)
    expect(live.overlap_seconds).toBe(0)
    expect(live.interval_union_seconds, 'PD-661 reads the 4 typed hours, not the 4 device ones').toBe(4 * HOUR)

    const blocks = await readCrossContractOverlapBlocksForRecords(
      ownerPool(), meta[0]!.legal_entity_id, [meta[0]!.id],
    )
    expect(
      blocks,
      'the money gate must not open on a day the conflict path already holds — otherwise §15.4 and PD-661 would both block, twice, for one overlap',
    ).toEqual([])
  })
})
