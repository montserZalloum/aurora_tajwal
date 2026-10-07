import { ulid } from 'ulid'
import { describe, expect, it } from 'vitest'
import { seedPayrollMonthFixture, seedPayrollRuleLayer, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createClassificationRunnerPort } from '../../../src/operations/classification/index.js'
import { readClassificationCoverageGaps } from '../../../src/operations/classification/coverage.js'
import { reconcileClassificationCoverage } from '../../../src/operations/classification/coverage-reconcile.js'
import { computeDailySheetReadiness } from '../../../src/operations/attendance/daily-sheet-readiness.js'
import { drainRefreshQueue } from '../../../src/operations/rostering/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'

const DATE = '2026-05-04'
const CTX: WriteContext = {
  actorId: 'p5-batched-subset-latest-run', actorRole: 'system', realm: 'staff', requestId: 'batched-subset-latest-run',
}

async function ageRecord(recordId: string): Promise<void> {
  await ownerPool().query('ALTER TABLE attendance_record DISABLE TRIGGER attendance_record_touch')
  try {
    await ownerPool().query(
      `UPDATE attendance_record SET updated_at = now() - interval '2 days' WHERE id = $1`, [recordId])
  } finally {
    await ownerPool().query('ALTER TABLE attendance_record ENABLE TRIGGER attendance_record_touch')
  }
}

describe('batched subset runs are not the latest run for omitted contracts', () => {
  it('preserves the omitted contract halt for readiness and coverage recovery', async () => {
    await seedPayrollRuleLayer()
    const haltedMonth = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [4], restWeekdays: [], classify: false, approvalState: 'unsigned',
    })
    const includedMonth = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY, org: haltedMonth.org,
      attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [4], restWeekdays: [], classify: false, approvalState: 'unsigned',
    })
    await withTransaction((tx) => drainRefreshQueue(tx))
    const { rows: recordRows } = await ownerPool().query<{ id: string; legal_entity_id: string; updated_at: Date }>(
      `SELECT ar.id, ar.legal_entity_id, ar.updated_at FROM attendance_record ar
        WHERE ar.employment_contract_id = $1 AND ar.entry_date = $2::date`,
      [haltedMonth.contract.id, DATE],
    )
    const record = recordRows[0]!
    await ageRecord(record.id)

    const { rows: ruleSets } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active' LIMIT 1`,
    )
    const priorRunId = ulid()
    const priorHalt = [{ subject: haltedMonth.person.id, code: 'AmbiguousRuleResolution', rules: ['RULE-OLD-A', 'RULE-OLD-B'] }]
    await ownerPool().query(
      `INSERT INTO classification_run
         (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id,
          record_count, halted_count, halts, started_at, finished_at)
       VALUES ($1, $2, 'contract', $3, $4, 'payroll_run', 'complete', $5,
               1, 1, $6::jsonb, now(), now())`,
      [priorRunId, record.legal_entity_id, haltedMonth.contract.id, haltedMonth.period, ruleSets[0]!.id, JSON.stringify(priorHalt)],
    )
    const before = await readClassificationCoverageGaps({
      contractIds: [haltedMonth.contract.id], from: '2026-05-01', to: '2026-05-31',
    })
    expect(before[0]?.halt).toMatchObject({ code: 'AmbiguousRuleResolution' })

    await withTransaction(() => createClassificationRunnerPort().runInTransaction(
      { scope: 'department', ref: haltedMonth.department.id, period: haltedMonth.period },
      ruleSets[0]!.id,
      CTX,
      { deferCoverageReconcile: true, contractIds: [includedMonth.contract.id] },
    ))

    const after = await readClassificationCoverageGaps({
      contractIds: [haltedMonth.contract.id], from: '2026-05-01', to: '2026-05-31',
    })
    expect(after[0]?.halt).toMatchObject({ code: 'AmbiguousRuleResolution' })

    const readiness = await withTransaction((tx) => computeDailySheetReadiness(tx, {
      legalEntityId: record.legal_entity_id,
      departmentId: haltedMonth.department.id,
      siteId: haltedMonth.org.siteId,
      date: DATE,
    }))
    expect(readiness.blockers).toContainEqual(expect.objectContaining({
      kind: 'classification_failed',
      employee: expect.objectContaining({ employment_contract_id: haltedMonth.contract.id }),
    }))

    await reconcileClassificationCoverage({
      legalEntityId: record.legal_entity_id,
      departmentId: haltedMonth.department.id,
      period: haltedMonth.period,
    }, { ...CTX, legalEntityId: record.legal_entity_id })
    const { rows: requests } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM classification_request
        WHERE legal_entity_id = $1 AND scope_kind = 'department' AND scope_ref = $2
          AND period = $3 AND status IN ('pending', 'running')`,
      [record.legal_entity_id, haltedMonth.department.id, haltedMonth.period],
    )
    expect(requests[0]?.n).toBe('0')
  })
})
