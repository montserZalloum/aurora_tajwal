import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedDepartmentFixture } from '../../fixtures/p2/index.js'
import { seedPayrollMonthFixture, seedPayrollRuleLayer, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { createClassificationRequestDrainer } from '../../../src/operations/classification/request-drain.js'

describe('targeted sign drain relevance through a contract home department', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await truncateAll(); await app.close() })

  it('drains a contract request for a D1 employee when the addressed-day record is assigned to D2', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [4], restWeekdays: [], classify: false, approvalState: 'unsigned',
    })
    const homeDepartmentId = month.contract.departmentId!
    const otherDepartment = await seedDepartmentFixture({ n: 9184, siteId: month.org.siteId })
    const { rows } = await ownerPool().query<{ legal_entity_id: string; entry_date: string }>(
      `SELECT legal_entity_id, entry_date::text AS entry_date FROM attendance_record
        WHERE employment_contract_id = $1 AND NOT voided_by_reattribution LIMIT 1`, [month.contract.id])
    const record = rows[0]!
    await ownerPool().query(
      `UPDATE attendance_record SET department_id = $2
        WHERE employment_contract_id = $1 AND entry_date = $3::date AND NOT voided_by_reattribution`,
      [month.contract.id, otherDepartment.id, record.entry_date],
    )

    const requestId = ulid()
    await ownerPool().query(
      `INSERT INTO classification_request
         (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind,
          source_ref, source_refs, requested_at)
       VALUES ($1, $2, 'contract', $3, $4, 'pending', 'import', $5, ARRAY[$5]::text[], now())`,
      [requestId, record.legal_entity_id, month.contract.id, month.period, `HOME-DEPT-${requestId}`],
    )
    const drainer = createClassificationRequestDrainer({
      runnerFactory: () => ({
        runWithTrigger: async () => ({ run_id: null }) as unknown as { run_id: string },
      }) as never,
      repayScope: async () => {},
    })

    await drainer.drainClassificationRequestsForDailySheet({
      legalEntityId: record.legal_entity_id,
      departmentId: homeDepartmentId,
      date: record.entry_date,
    })

    const { rows: statuses } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM classification_request WHERE id = $1', [requestId])
    expect(statuses[0]?.status).toBe('complete')
  })

  it('drains a D2 department request when its D2 record belongs to a home-D1 contract', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [4], restWeekdays: [], classify: false, approvalState: 'unsigned',
    })
    const homeDepartmentId = month.contract.departmentId!
    const otherDepartment = await seedDepartmentFixture({ n: 9185, siteId: month.org.siteId })
    const { rows } = await ownerPool().query<{ legal_entity_id: string; entry_date: string }>(
      `SELECT legal_entity_id, entry_date::text AS entry_date FROM attendance_record
        WHERE employment_contract_id = $1 AND NOT voided_by_reattribution LIMIT 1`, [month.contract.id])
    const record = rows[0]!
    await ownerPool().query(
      `UPDATE attendance_record SET department_id = $2
        WHERE employment_contract_id = $1 AND entry_date = $3::date AND NOT voided_by_reattribution`,
      [month.contract.id, otherDepartment.id, record.entry_date],
    )

    const requestId = ulid()
    await ownerPool().query(
      `INSERT INTO classification_request
         (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind,
          source_ref, source_refs, requested_at)
       VALUES ($1, $2, 'department', $3, $4, 'pending', 'import', $5, ARRAY[$5]::text[], now())`,
      [requestId, record.legal_entity_id, otherDepartment.id, month.period, `OTHER-DEPT-${requestId}`],
    )
    const drainer = createClassificationRequestDrainer({
      runnerFactory: () => ({
        runWithTrigger: async () => ({ run_id: null }) as unknown as { run_id: string },
      }) as never,
      repayScope: async () => {},
    })

    await drainer.drainClassificationRequestsForDailySheet({
      legalEntityId: record.legal_entity_id,
      departmentId: homeDepartmentId,
      date: record.entry_date,
    })

    const { rows: statuses } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM classification_request WHERE id = $1', [requestId])
    expect(statuses[0]?.status).toBe('complete')
  })
})
