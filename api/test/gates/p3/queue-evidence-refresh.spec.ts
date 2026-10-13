import { describe, expect, it } from 'vitest'
import { raiseQueueItems } from '../../../src/operations/attendance/cleaning/review-queue-writer.js'
import { inTransaction } from '../../../src/platform/db/tx.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

const SLA = () => ({ dueAfterHours: 48, escalatesToRoleId: null, blocksClose: false, queueSlaRuleId: null })

// Evidence projections preserve the reviewer workflow, its clock, and closed history.
describe('measured queue evidence refresh boundaries', () => {
  it.each(['open', 'deferred', 'escalated'] as const)('keeps the same %s item, assignments and SLA; duplicate measurements use the first', async (status) => {
    const org = await seedOrgFixture()
    const contract = await seedContractFixture({ siteId: org.siteId, departmentId: org.openDepartmentId })
    const item = await seedReviewQueueItemFixture({
      kind: 'roster_mismatch', subjectRef: { employment_contract_id: contract.id, period: '2026-07' },
      evidence: { actual_seconds: 900, provenance: 'original' },
      departmentId: org.openDepartmentId, period: '2026-07',
    })
    const reason = await seedReasonCode({ domain: 'attendance', code: 'GXEVIDENCE' })
    await ownerPool().query(`UPDATE review_queue_item SET status = $2,
      deferred_until = CASE WHEN $2 = 'deferred' THEN now() + interval '1 day' ELSE NULL END,
      defer_reason_code_id = CASE WHEN $2 = 'deferred' THEN $3 ELSE NULL END,
      escalated_at = CASE WHEN $2 = 'escalated' THEN now() ELSE NULL END WHERE id = $1`, [item.id, status, reason])
    const before = (await ownerPool().query('SELECT to_jsonb(q) AS row FROM review_queue_item q WHERE id = $1', [item.id])).rows[0].row
    const write = { kind: 'roster_mismatch' as const, subjectRef: { employment_contract_id: contract.id, period: '2026-07' },
      evidence: { actual_seconds: 1320 }, legalEntityId: org.legalEntityId }
    expect(await inTransaction((tx) => raiseQueueItems(tx, [write, { ...write, evidence: { actual_seconds: 540 } }], SLA))).toBe(0)
    const after = (await ownerPool().query('SELECT to_jsonb(q) AS row FROM review_queue_item q WHERE id = $1', [item.id])).rows[0].row
    expect(after.evidence).toEqual({ actual_seconds: 1320, provenance: 'original' })
    for (const key of Object.keys(before).filter((column) => !['evidence', 'updated_at'].includes(column))) expect(after[key], key).toEqual(before[key])
    await ownerPool().query(`UPDATE review_queue_item SET status = 'resolved', resolution_kind = 'acknowledged', resolved_by = 'reviewer', resolved_at = now() WHERE id = $1`, [item.id])
    const history = (await ownerPool().query('SELECT to_jsonb(q) AS row FROM review_queue_item q WHERE id = $1', [item.id])).rows[0].row
    expect(await inTransaction((tx) => raiseQueueItems(tx, [{ ...write, evidence: { actual_seconds: 540 } }], SLA))).toBe(1)
    expect((await ownerPool().query('SELECT to_jsonb(q) AS row FROM review_queue_item q WHERE id = $1', [item.id])).rows[0].row).toEqual(history)
  })

  it.each(['legacy', 'proposed', 'closed'] as const)('does not refresh a %s finding even when its raiser re-hits it', async (boundary) => {
    const org = await seedOrgFixture()
    const contract = await seedContractFixture({ siteId: org.siteId, departmentId: org.openDepartmentId })
    if (boundary !== 'legacy') await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: '2026-07', status: boundary })
    const evidence = { actual_seconds: 900, ...(boundary === 'legacy' ? { plan_id: 'legacy-plan' } : {}) }
    const item = await seedReviewQueueItemFixture({ kind: 'roster_mismatch',
      subjectRef: { employment_contract_id: contract.id, period: '2026-07' }, evidence,
      departmentId: org.openDepartmentId, period: '2026-07' })
    expect(await inTransaction((tx) => raiseQueueItems(tx, [{ kind: 'roster_mismatch',
      subjectRef: { employment_contract_id: contract.id, period: '2026-07' },
      evidence: { actual_seconds: 540 }, legalEntityId: org.legalEntityId }], SLA))).toBe(0)
    expect((await ownerPool().query('SELECT evidence FROM review_queue_item WHERE id = $1', [item.id])).rows[0].evidence).toEqual(evidence)
  })
})
