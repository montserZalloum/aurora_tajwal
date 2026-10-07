import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedPayrollMonthFixture, seedPayrollRuleLayer, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { createClassificationRequestDrainer } from '../../../src/operations/classification/request-drain.js'

async function insertRequest(legalEntityId: string, departmentId: string, period: string) {
  const id = ulid()
  await ownerPool().query(
    `INSERT INTO classification_request
       (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind,
        source_ref, source_refs, requested_by, requested_at)
     VALUES ($1, $2, 'department', $3, $4, 'pending', 'import', $5, ARRAY[$5]::text[], NULL, now())`,
    [id, legalEntityId, departmentId, period, `TARGETED-${id}`],
  )
  return id
}

const status = async (id: string) =>
  (await ownerPool().query<{ status: string }>('SELECT status FROM classification_request WHERE id = $1', [id])).rows[0]!.status

async function waitUntil(predicate: () => Promise<boolean>, timeoutMs = 4_000): Promise<boolean> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (await predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return predicate()
}

describe('targeted daily-sheet classification drain concurrency', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await truncateAll(); await app.close() })

  it('does not pass a relevant running request while draining a newer request', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [4], restWeekdays: [], classify: false, approvalState: 'unsigned',
    })
    const { rows } = await ownerPool().query<{ legal_entity_id: string; department_id: string; d: string }>(
      `SELECT legal_entity_id, department_id, entry_date::text AS d FROM attendance_record
        WHERE employment_contract_id = $1 AND NOT voided_by_reattribution LIMIT 1`, [month.contract.id])
    const rec = rows[0]!
    const r1 = await insertRequest(rec.legal_entity_id, rec.department_id, month.period)
    await ownerPool().query(
      `UPDATE classification_request SET status = 'running', started_at = now(), attempts = attempts + 1
        WHERE id = $1 AND status = 'pending'`, [r1])
    const r2 = await insertRequest(rec.legal_entity_id, rec.department_id, month.period)
    const drainer = createClassificationRequestDrainer({
      runnerFactory: () => ({
        runWithTrigger: async () => {
          return { run_id: null } as unknown as { run_id: string }
        },
      }) as never,
      repayScope: async () => {},
    })
    let targetedSettled = false
    const targeted = drainer.drainClassificationRequestsForDailySheet({
      legalEntityId: rec.legal_entity_id, departmentId: rec.department_id, date: rec.d,
    }).then(() => { targetedSettled = true })
    let beforeR1Finished: { targetedSettled: boolean; r1: string; r2: string }
    try {
      await waitUntil(async () => targetedSettled || (await status(r2)) !== 'pending', 500)
      beforeR1Finished = { targetedSettled, r1: await status(r1), r2: await status(r2) }
      await ownerPool().query(
        `UPDATE classification_request SET status = 'complete', finished_at = now()
          WHERE id = $1 AND status = 'running'`, [r1])
      await targeted
      expect(await status(r2)).toBe('complete')
    } finally {
      await ownerPool().query(
        `UPDATE classification_request SET status = 'complete', finished_at = now()
          WHERE id = $1 AND status = 'running'`, [r1])
      await targeted
    }
    expect(beforeR1Finished!).toEqual({ targetedSettled: false, r1: 'running', r2: 'pending' })
  })

  it('includes a targeted-only drain in the idle tracker', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [4], restWeekdays: [], classify: false, approvalState: 'unsigned',
    })
    const { rows } = await ownerPool().query<{ legal_entity_id: string; department_id: string; d: string }>(
      `SELECT legal_entity_id, department_id, entry_date::text AS d FROM attendance_record
        WHERE employment_contract_id = $1 AND NOT voided_by_reattribution LIMIT 1`, [month.contract.id])
    const rec = rows[0]!
    const requestId = await insertRequest(rec.legal_entity_id, rec.department_id, month.period)
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const drainer = createClassificationRequestDrainer({
      runnerFactory: () => ({
        runWithTrigger: async () => {
          await gate
          return { run_id: null } as unknown as { run_id: string }
        },
      }) as never,
      repayScope: async () => {},
    })
    const targeted = drainer.drainClassificationRequestsForDailySheet({
      legalEntityId: rec.legal_entity_id, departmentId: rec.department_id, date: rec.d,
    })
    try {
      expect(await waitUntil(async () => (await status(requestId)) === 'running')).toBe(true)
      let idleSettled = false
      const idle = drainer.whenClassificationDrainIdle().then(() => { idleSettled = true })
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(idleSettled).toBe(false)
      release()
      await Promise.all([targeted, idle])
      expect(await status(requestId)).toBe('complete')
    } finally {
      release()
      await targeted
    }
  })
})
