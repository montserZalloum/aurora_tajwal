/**
 * Reporting read gates: docs/phases/phase-8-reporting-migration/gate.md:12,22,23;
 * spec.md §2.4/§2.8/§4; P8-RULINGS.md R-4/R-16/A-10/A-11/A-15. Owed by P8-T11.
 * A-11 amends the fixed reports to synchronous `/reports/{key}/run` paths; this file
 * exercises exceptions-ledger, EOS and posted-batch reconciliation reads over synthetic rows.
 */
import { expect, it } from 'vitest'
import { Dec } from '@tajwal/contracts'
import { createOverrideService } from '../../../src/kernel/audit/index.js'
import { drainReportRuns } from '../../../src/surfaces/reporting/index.js'
import {
  createMigrationControlTotalService,
  createOpeningBalancePostingService,
  createOpeningBalanceReconciliationService,
} from '../../../src/surfaces/migration/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp } from '../../support/app.js'
import { migrationReadContext, migrationWriteContext, openAndEnterMigrationBatch, seedMigrationActors, verifyPlans } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('GET exceptions-ledger?unexplained=true reads the six MIG-UNEXPLAINED ledger rows without mutating them', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const unexplainedCode = world.reasonCodeIds['MIG-UNEXPLAINED']
  if (!unexplainedCode) throw new Error('synthetic unexplained reason code missing')
  const rows = world.overrideRegister.filter((row) => row.reason_code === 'MIG-UNEXPLAINED')
  expect(rows).toHaveLength(6)
  const overrides = createOverrideService()
  const ids: string[] = []
  for (const row of rows) {
    const proposed = await overrides.propose({
      subjectRef: row.subject_ref,
      computedValue: row.computed_value,
      appliedValue: row.applied_value,
      moneyEffect: null,
      reasonCodeId: unexplainedCode,
      proposedBy: actors.entererId,
    })
    await overrides.approve(proposed.id, actors.approverId, 'Synthetic report subject approved by second reviewer.')
    await overrides.apply(proposed.id, actors.approverId)
    ids.push(proposed.id)
  }
  const before = await ownerPool().query<{ count: string }>(
    "SELECT count(*)::text FROM exception_ledger_entry WHERE override_id = ANY($1::text[])", [ids],
  )
  expect(before.rows[0]?.count).toBe('6')

  const app = await createTestApp()
  try {
    const staff = await app.asStaff({ login: 'p8-exceptions-report-reader' })
    const response = await staff.agent.get('/api/reports/exceptions-ledger?unexplained=true')
    expect(response.status).toBe(200)
    expect(response.body.rows).toHaveLength(6)
    expect(response.body.rows.every((row: Record<string, unknown>) => row.reason_code === 'MIG-UNEXPLAINED')).toBe(true)
    expect(response.body.rows.every((row: Record<string, unknown>) => row.actor_id && row.subject_ref && row.delta !== undefined)).toBe(true)
  } finally {
    await app.close()
  }
  const after = await ownerPool().query<{ count: string }>(
    "SELECT count(*)::text FROM exception_ledger_entry WHERE override_id = ANY($1::text[])", [ids],
  )
  expect(after.rows[0]?.count).toBe('6')
})

it('GET eos-accrual/run computes the single-person monthly-contract accrual', async () => {
  const world = await seedMigrationWorld()
  const subject = world.eosSubjects.nonEnrolled
  const existing = await ownerPool().query<{ count: string }>('SELECT count(*)::text FROM eos_accrual WHERE person_id = $1', [subject.person.id])
  expect(existing.rows[0]?.count).toBe('0')
  const app = await createTestApp()
  try {
    const staff = await app.asStaff({ login: 'p8-eos-report-reader' })
    const response = await staff.agent.get(`/api/reports/eos-accrual/run?person=${subject.person.id}&as_of=2026-09-01`)
    expect(response.status).toBe(200)
    expect(response.body.person_id).toBe(subject.person.id)
    expect(response.body.accrued).toBe('3602.1355')
    expect(response.body.reason).toBeUndefined()
    expect(new Dec(response.body.accrued).toFixed(4)).toBe('3602.1355')
  } finally {
    await app.close()
  }
})

it('POST report-runs eos_accrual marks a non-enrolled stored-row report as not_computed', async () => {
  const world = await seedMigrationWorld()
  const app = await createTestApp()
  try {
    const staff = await app.asStaff({ login: 'p8-eos-multi-report-reader' })
    const started = await staff.agent.post('/api/report-runs').send({
      key: 'eos_accrual',
      params: { as_of: '2026-09-01' },
      exports: [],
    })
    expect(started.status).toBe(202)
    expect(started.body.run_id).toBeTruthy()
    // R-2: auto-drain is off under test; the spec drains the queued run itself.
    await drainReportRuns()
    const page = await staff.agent.get(`/api/report-runs/${started.body.run_id}/rows?page=1&size=50`)
    expect(page.status).toBe(200)
    expect(page.body.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ person_id: world.eosSubjects.nonEnrolled.person.id, reason: 'not_computed' }),
    ]))
  } finally {
    await app.close()
  }
})

it('GET opening-balance-reconciliation/run returns plan and live totals after posting', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const app = await createTestApp()
  try {
    const staff = await app.asStaff({ login: 'p8-reconciliation-report-reader' })
    const entered = await openAndEnterMigrationBatch(world, actors)
    await verifyPlans(entered.plans, actors.verifierId)
    await createMigrationControlTotalService().supply(entered.batchId, world.controlTotals, migrationWriteContext(actors.entererId))
    await createOpeningBalanceReconciliationService().reconcile(entered.batchId, await migrationReadContext(actors.entererId))
    await createOpeningBalancePostingService().post(entered.batchId, migrationWriteContext(staff.userAccountId))
    const response = await staff.agent.get(`/api/reports/opening-balance-reconciliation/run?batch_id=${entered.batchId}`)
    expect(response.status).toBe(200)
    expect(response.body.rows).toHaveLength(11)
    expect(response.body.rows.every((row: Record<string, unknown>) => row.live_value === row.system_value)).toBe(true)
    expect(response.body.rows.every((row: Record<string, unknown>) =>
      typeof row.supplied_by === 'string' && typeof row.source_document_key === 'string' && row.source_document_key.length > 0,
    )).toBe(true)
  } finally {
    await app.close()
  }
})
