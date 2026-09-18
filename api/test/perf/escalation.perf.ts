import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedPerfCohort, type PerfCohort } from '../fixtures/p2/perf-shutdown-456.js'
import { seedAttendanceMonthFixture } from '../fixtures/p3/index.js'
import { seedChainFixture, type ChainFixture } from '../fixtures/p6/index.js'
import { createEscalationJob } from '../../src/surfaces/workflow/index.js'
import { withTransaction } from '../../src/platform/db/tx.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * `gate.md` §4 / spec §7 — the escalation job pass, MEASURED:
 *
 *   | Escalation job pass | seeded three-year dataset | < 30 s per run, idempotent |
 *   | PLAN |
 *
 * DEVIATION FROM THE BRIEF, REPORTED RATHER THAN SILENTLY RESOLVED (PD-190): the
 * brief points at `test/perf/seed-attendance.ts` for "the harness's seeded
 * three-year dataset". Read in full, that file's `seedAttendancePerfDataset()`
 * builds 36 months of `punch_event` HISTORY for the BioTime import perf budget
 * (P3-T20) — no `attendance_record` row, no station, no `current_station_id` — it
 * is not a dataset this job's SLA sweep can run over at all, extending it or not.
 * There is no OTHER "seeded three-year dataset" anywhere in `test/perf/` (grep:
 * every other `*.perf.ts` seeds its own month-scale set). So this file builds its
 * OWN large seeded set at the scale `seedAttendanceMonthFixture`'s own perf idiom
 * already uses (the 456-cohort × one month, 14,136 rows — `classification.perf.ts`,
 * `batch-14136.perf.ts`), placed at ONE supervisor station with
 * `current_station_since` spread so roughly a THIRD sit past the station's 24 h
 * SLA — the volume the job actually sweeps, never a literal three-year row count
 * that no landed harness provides and that a job comparing `current_station_since`
 * has no reason to need.
 *
 * RED TODAY, for the right reason: `createEscalationJob()`'s factory throws
 * `owedBy('EscalationJob.runStationEscalation', 'P6-T09')` — every assertion below
 * states the FUTURE count/idempotency; the throw happens before the clock starts.
 */

const BUDGET_MS = 30_000
const SLA_HOURS = 24
const ASOF = new Date('2026-09-01T12:00:00Z')

describe(`phase-6 gate §4 · escalation job pass over a 14,136-record seeded set (< ${BUDGET_MS / 1000} s)`, () => {
  let app: TestApp
  let cohort: PerfCohort
  let chain: ChainFixture
  let stationId: string
  let pastSlaCount: number

  beforeAll(async () => {
    app = await createTestApp()
    cohort = await seedPerfCohort()
    await seedAttendanceMonthFixture({
      contractIds: cohort.contractIds,
      period: '2026-08',
      secondsPerDay: 12 * 3600,
    })
    chain = await seedChainFixture({
      n: 9001,
      scopeRef: cohort.departmentId,
      clientApprovalEnabled: false,
    })
    stationId = chain.stations[0]!.id

    const { rows: recordRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record WHERE employment_contract_id = ANY($1::text[])`,
      [cohort.contractIds],
    )
    // Roughly a third past the 24 h SLA (36 h ago), a third recent (2 h ago), a third
    // exactly AT the boundary's far side (25 h — strictly past, never the `>=` mutant's
    // shape) — cycling by index, so the split is deterministic and the SAME every run.
    const hoursBack = [36, 2, 25]
    const idsByOffset: string[][] = [[], [], []]
    recordRows.forEach((row, index) => idsByOffset[index % 3]!.push(row.id))
    for (const [i, hours] of hoursBack.entries()) {
      const since = new Date(ASOF.getTime() - hours * 3_600_000).toISOString()
      await ownerPool().query(
        `UPDATE attendance_record
            SET status = 'in_chain', current_station_id = $2, current_station_since = $3::timestamptz
          WHERE id = ANY($1::text[])`,
        [idsByOffset[i], stationId, since],
      )
    }
    pastSlaCount = idsByOffset[0]!.length + idsByOffset[2]!.length // the 36 h and 25 h groups
    // eslint-disable-next-line no-console
    console.log(
      `escalation.perf fixture: ${recordRows.length} records at the supervisor station, ` +
        `${pastSlaCount} past the ${SLA_HOURS} h SLA`,
    )
  }, 900_000)

  afterAll(async () => {
    await app?.close()
  })

  it(`sweeps ${SLA_HOURS} h station SLAs under the budget and is idempotent on a second pass`, async () => {
    const started = performance.now()
    const firstCount = await withTransaction((tx) =>
      createEscalationJob().runStationEscalation(tx, ASOF.toISOString()),
    )
    const elapsed = performance.now() - started
    // eslint-disable-next-line no-console
    console.log(`escalation.perf pass 1: ${elapsed.toFixed(0)} ms — ${firstCount} escalated`)

    // CORRECTNESS FIRST.
    expect(firstCount, `exactly the past-SLA group — pinned to this fixture's own split`).toBe(pastSlaCount)
    const { rows: escalatedRows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM attendance_record
        WHERE current_station_id = $1 AND escalated_at IS NOT NULL`,
      [stationId],
    )
    expect(Number(escalatedRows[0]?.n)).toBe(pastSlaCount)

    const secondStarted = performance.now()
    const secondCount = await withTransaction((tx) =>
      createEscalationJob().runStationEscalation(tx, ASOF.toISOString()),
    )
    const secondElapsed = performance.now() - secondStarted
    // eslint-disable-next-line no-console
    console.log(`escalation.perf pass 2 (idempotent): ${secondElapsed.toFixed(0)} ms — ${secondCount} escalated`)
    expect(secondCount, 'escalated_at IS NULL is the idempotency guard — a second pass writes nothing new').toBe(0)

    // THE CLOCK, SECOND.
    expect(elapsed, `spec §7: < ${BUDGET_MS} ms per run`).toBeLessThan(BUDGET_MS)
  }, 600_000)
})
