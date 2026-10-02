import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedPerfCohort, type PerfCohort } from '../fixtures/p2/perf-shutdown-456.js'
import { seedAttendanceMonthFixture, seedDailySheetFixture } from '../fixtures/p3/index.js'
import { seedChainFixture, seedStationActor, type ChainFixture } from '../fixtures/p6/index.js'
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
 * `batch-14136.perf.ts`), represented by one signed sheet per attendance day and
 * a single approval instance at a supervisor station. `current_station_since` is
 * spread so roughly a third sit past the station's 24 h SLA — the volume the job
 * actually sweeps, never a literal three-year row count that no landed harness needs.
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
    const { rows: scopeRows } = await ownerPool().query<{ legal_entity_id: string; client_id: string; site_id: string }>(
      `SELECT d.legal_entity_id, site.client_id, d.site_id
         FROM department d JOIN site ON site.id = d.site_id
        WHERE d.id = $1`,
      [cohort.departmentId],
    )
    const scope = scopeRows[0]
    if (!scope) throw new Error('escalation.perf: cohort department has no site/client scope')
    chain = await seedChainFixture({
      n: 9001,
      scopeKind: 'client',
      scopeRef: scope.client_id,
      clientApprovalEnabled: false,
      validFrom: '2020-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        {
          sequence: 2,
          stationKind: 'custom',
          roleCode: 'department_head',
          turnaroundSlaHours: 24,
          escalatesToRoleCode: 'project_manager',
        },
      ],
    })
    stationId = chain.stations[1]!.id
    const signer = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [
        { kind: 'legal_entity', ref: scope.legal_entity_id },
        { kind: 'department', ref: cohort.departmentId },
      ],
      permissions: ['attendance.attendance_record.manage'],
    })
    const { rows: departmentRows } = await ownerPool().query<{ site_id: string }>(
      'SELECT site_id FROM department WHERE id = $1', [cohort.departmentId],
    )
    const dates = Array.from({ length: 31 }, (_, index) => `2026-08-${String(index + 1).padStart(2, '0')}`)
    for (const date of dates) {
      const sheet = await seedDailySheetFixture({
        departmentId: cohort.departmentId,
        siteId: departmentRows[0]!.site_id,
        sheetDate: date,
      })
      const signed = await signer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null,
        note: null,
        route: [stationId],
      })
      if (signed.status !== 200) throw new Error(`escalation.perf: sign ${date} failed: ${signed.text}`)
    }
    const { rows: instanceRows } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM approval_instance WHERE current_station_id = $1 ORDER BY id', [stationId],
    )
    // Roughly a third past the 24 h SLA (36 h ago), a third recent (2 h ago), a third
    // exactly AT the boundary's far side (25 h — strictly past, never the `>=` mutant's
    // shape) — cycling by sheet index, so the split is deterministic and the SAME every run.
    const hoursBack = [36, 2, 25]
    const idsByOffset: string[][] = [[], [], []]
    instanceRows.forEach((row, index) => idsByOffset[index % 3]!.push(row.id))
    for (const [i, hours] of hoursBack.entries()) {
      const since = new Date(ASOF.getTime() - hours * 3_600_000).toISOString()
      await ownerPool().query(
        'UPDATE approval_instance SET current_station_since = $2::timestamptz WHERE id = ANY($1::text[])',
        [idsByOffset[i], since],
      )
    }
    pastSlaCount = idsByOffset[0]!.length + idsByOffset[2]!.length // the 36 h and 25 h groups
    // eslint-disable-next-line no-console
    console.log(
      `escalation.perf fixture: ${instanceRows.length} sheet instances over 14,136 attendance rows, ` +
        `${pastSlaCount} past the ${SLA_HOURS} h SLA`,
    )
  }, 900_000)

  afterAll(async () => {
    await app?.close()
  })

  it(`sweeps ${SLA_HOURS} h sheet-instance SLAs under the budget and is idempotent on a second pass`, async () => {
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
      `SELECT count(*)::text AS n FROM approval_instance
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
