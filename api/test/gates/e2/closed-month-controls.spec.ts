import type { Agent } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedIdentifierFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/attendance-records.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

/**
 * E2E-013…016: the post-close controls. After a month closes the path is فروقات, never an
 * edit, and each write below must say so up front with P-2's own 409 `PeriodClosed`:
 *
 *   E2E-013 · a contract amendment effective inside (or before) a closed month, and its
 *             twin, a contract close that would stop covering days of a closed month;
 *   E2E-014 · a review-queue decision on an attendance item of a closed month (the detail
 *             carries `period_closed`, so T-7 renders it read-only);
 *   E2E-015 · T-1/T-4's reads lock every day of a closed month (`locked_days`);
 *   E2E-016 · an override PROPOSAL on a line of a closed period's slip (the slip read
 *             carries `locked`, so P-4 disables the per-line «تجاوز»).
 */

const MAY_DAYS = Array.from({ length: 31 }, (_, i) => i + 1)

async function seedMay(status: 'open' | 'closed', n: number) {
  const org = await seedOrgFixture()
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  const period = await seedAccountingPeriodFixture({
    departmentId: org.openDepartmentId,
    yearMonth: P5_PERIOD_MAY,
    status,
  })
  return { org, person, contract, period }
}

describe('closed-month controls (E2E-013…016)', () => {
  let app: TestApp
  let agent: Agent

  beforeEach(async () => {
    app = await createTestApp()
    agent = (await app.asStaff()).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  describe('E2E-013 · contract amend', () => {
    it('refuses an amendment effective inside a closed month with 409 PeriodClosed', async () => {
      const { contract } = await seedMay('closed', 931)
      const res = await agent.post(`/api/contracts/${contract.id}/amend`).send({
        effective_from: `${P5_PERIOD_MAY}-15`,
        changes: { pay_rate: '1020' },
        reason: 'تعديل بأثر داخل شهر مقفل',
      })
      expect(res.status, res.text).toBe(409)
      expect(res.body.code).toBe('PeriodClosed')
      expect(res.body.details?.year_month).toBe(P5_PERIOD_MAY)
    })

    it('refuses an amendment that starts before a closed month it would cover', async () => {
      const { contract } = await seedMay('closed', 932)
      const res = await agent.post(`/api/contracts/${contract.id}/amend`).send({
        effective_from: '2026-04-20',
        changes: { pay_rate: '1020' },
        reason: 'تعديل يغطي شهراً مقفلاً',
      })
      expect(res.status, res.text).toBe(409)
      expect(res.body.code).toBe('PeriodClosed')
    })

    it('accepts an amendment effective after the closed month', async () => {
      const { contract } = await seedMay('closed', 933)
      const res = await agent.post(`/api/contracts/${contract.id}/amend`).send({
        effective_from: '2026-06-01',
        changes: { pay_rate: '1020' },
        reason: 'تعديل بعد الشهر المقفل',
      })
      expect(res.status, res.text).toBeLessThan(300)
    })
  })

  describe('E2E-013 · contract close', () => {
    async function close(contractId: string, effectiveTo: string) {
      const reasonCodeId = await seedReasonCode({ domain: 'identity', code: 'CONTRACT_END' })
      return agent
        .post(`/api/contracts/${contractId}/close`)
        .send({ effective_to: effectiveTo, reason_code_id: reasonCodeId, note: 'إغلاق عقد' })
    }

    it('refuses a close that stops covering days of a closed month', async () => {
      const { contract } = await seedMay('closed', 934)
      const res = await close(contract.id, `${P5_PERIOD_MAY}-15`)
      expect(res.status, res.text).toBe(409)
      expect(res.body.code).toBe('PeriodClosed')
      expect(res.body.details?.year_month).toBe(P5_PERIOD_MAY)
    })

    it('refuses a close dated before a closed month it would uncover', async () => {
      const { contract } = await seedMay('closed', 935)
      const res = await close(contract.id, '2026-04-10')
      expect(res.status, res.text).toBe(409)
      expect(res.body.code).toBe('PeriodClosed')
    })

    it('accepts a close on the first day after the closed month', async () => {
      const { contract } = await seedMay('closed', 936)
      const res = await close(contract.id, '2026-06-01')
      expect(res.status, res.text).toBeLessThan(300)
    })
  })

  describe('BD-B20 · identifier validity after close', () => {
    it('refuses shortening a badge across a closed month and preserves its original range', async () => {
      const { person } = await seedMay('closed', 937)
      const identifier = await seedIdentifierFixture({
        n: 937,
        personId: person.id,
        validFrom: '2026-04-01',
        validTo: '2026-06-01',
      })
      const res = await agent.put(`/api/identifiers/${identifier.id}`).send({
        valid_from: '2026-04-01',
        valid_to: `${P5_PERIOD_MAY}-15`,
      })
      expect(res.status, res.text).toBe(409)
      expect(res.body.code).toBe('PeriodClosed')
      expect(res.body.details?.year_month).toBe(P5_PERIOD_MAY)
      const { rows } = await ownerPool().query<{ valid_from: string; valid_to: string }>(
        `SELECT valid_from::text AS valid_from, valid_to::text AS valid_to
           FROM person_identifier WHERE id = $1`,
        [identifier.id],
      )
      expect(rows).toEqual([{ valid_from: '2026-04-01', valid_to: '2026-06-01' }])
    })

    it('allows a validity edit whose changed days are wholly after the closed month', async () => {
      const { person } = await seedMay('closed', 938)
      const identifier = await seedIdentifierFixture({
        n: 938,
        personId: person.id,
        validFrom: '2026-04-01',
        validTo: '2026-07-01',
      })
      const res = await agent.put(`/api/identifiers/${identifier.id}`).send({
        valid_from: '2026-04-01',
        valid_to: '2026-08-01',
      })
      expect(res.status, res.text).toBe(200)
      expect(res.body.valid_to).toBe('2026-08-01')
    })

    it('allows an edit when this person had no contract days in the closed month', async () => {
      const { person, contract } = await seedMay('closed', 939)
      await ownerPool().query(
        `UPDATE employment_contract SET status = 'ended', effective_to = '2026-05-01'::date
          WHERE id = $1`,
        [contract.id],
      )
      const identifier = await seedIdentifierFixture({
        n: 939,
        personId: person.id,
        validFrom: '2026-04-01',
        validTo: '2026-06-01',
      })
      const res = await agent.put(`/api/identifiers/${identifier.id}`).send({
        valid_from: '2026-04-01',
        valid_to: '2026-04-15',
      })
      expect(res.status, res.text).toBe(200)
      expect(res.body.valid_to).toBe('2026-04-15')
    })
  })

  describe('E2E-014 · review queue', () => {
    async function seedItem(status: 'open' | 'closed', n: number) {
      const world = await seedMay(status, n)
      const item = await seedReviewQueueItemFixture({
        kind: 'roster_mismatch',
        subjectRef: { employment_contract_id: world.contract.id, period: P5_PERIOD_MAY },
        departmentId: world.org.openDepartmentId,
        siteId: world.org.siteId,
        personId: world.person.id,
      })
      return item
    }

    it('a closed month item reads period_closed and refuses resolve/defer/escalate with 409', async () => {
      const item = await seedItem('closed', 941)
      const detail = await agent.get(`/api/review-queue/${item.id}`)
      expect(detail.status, detail.text).toBe(200)
      expect(detail.body.period_closed).toBe(true)

      const resolved = await agent.post(`/api/review-queue/${item.id}/resolve`).send({ resolution_kind: 'acknowledged' })
      expect(resolved.status, resolved.text).toBe(409)
      expect(resolved.body.code).toBe('PeriodClosed')

      const escalated = await agent.post(`/api/review-queue/${item.id}/escalate`).send({})
      expect(escalated.status, escalated.text).toBe(409)
      expect(escalated.body.code).toBe('PeriodClosed')
    })

    it('an open month item stays decidable', async () => {
      const item = await seedItem('open', 942)
      const detail = await agent.get(`/api/review-queue/${item.id}`)
      expect(detail.body.period_closed).toBe(false)
      const resolved = await agent.post(`/api/review-queue/${item.id}/resolve`).send({ resolution_kind: 'acknowledged' })
      expect(resolved.status, resolved.text).toBe(201)
    })
  })

  describe('E2E-015 · T-1/T-4 locked_days', () => {
    it('a closed month locks every day on the department grid and the person-month', async () => {
      const { org, person } = await seedMay('closed', 951)
      const grid = await agent.get('/api/attendance/grid').query({ department: org.openDepartmentId, period: P5_PERIOD_MAY })
      expect(grid.status, grid.text).toBe(200)
      expect(grid.body.locked_days).toEqual(MAY_DAYS)
      expect((grid.body.column_totals as Array<{ locked: boolean }>).every((c) => c.locked)).toBe(true)

      const month = await agent.get('/api/attendance/person-month').query({ person: person.id, period: P5_PERIOD_MAY })
      expect(month.status, month.text).toBe(200)
      expect(month.body.locked_days).toEqual(MAY_DAYS)
    })

    it('an open month locks nothing', async () => {
      const { org, person } = await seedMay('open', 952)
      const grid = await agent.get('/api/attendance/grid').query({ department: org.openDepartmentId, period: P5_PERIOD_MAY })
      expect(grid.body.locked_days).toEqual([])
      const month = await agent.get('/api/attendance/person-month').query({ person: person.id, period: P5_PERIOD_MAY })
      expect(month.body.locked_days).toEqual([])
    })
  })

  describe('E2E-016 · payslip overrides', () => {
    async function seedSlip(status: 'open' | 'closed', n: number, frozen = false) {
      await seedPayrollRuleLayer()
      const world = await seedMay(status, n)
      const run = await seedPayrollRunFixture({
        accountingPeriodId: world.period.id,
        versionKind: 'payment',
        status: frozen ? 'frozen' : 'completed',
      })
      const slip = await seedPayslipFixture({
        payrollRunId: run.id,
        personId: world.person.id,
        contractId: world.contract.id,
        isPrimary: true,
        gross: '500',
        deductions: '0',
        net: '500',
        periodRef: P5_PERIOD_MAY,
        lines: [{ lineType: 'basic', quantity: '1', unitRate: '500', exactAmount: '500' }],
      })
      return { ...world, slip }
    }

    async function propose(lineId: string) {
      const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'E2E016' })
      return agent
        .post('/api/overrides')
        .send({ subject: { payslip_line: lineId }, applied_value: '450', reason_code_id: reasonCodeId })
    }

    it('a closed period slip reads locked and refuses the proposal with 409 PeriodClosed', async () => {
      const { slip } = await seedSlip('closed', 961)
      const read = await agent.get(`/api/payslips/${slip.id}`)
      expect(read.status, read.text).toBe(200)
      expect(read.body.payslip.locked).toBe(true)

      const res = await propose(slip.lineIds[0]!)
      expect(res.status, res.text).toBe(409)
      expect(res.body.code).toBe('PeriodClosed')
    })

    it('a frozen run refuses the proposal even before its period reads closed', async () => {
      const { slip } = await seedSlip('open', 962, true)
      const res = await propose(slip.lineIds[0]!)
      expect(res.status, res.text).toBe(409)
      expect(res.body.code).toBe('PeriodClosed')
    })

    it('an open period slip reads unlocked and takes the proposal', async () => {
      const { slip } = await seedSlip('open', 963)
      const read = await agent.get(`/api/payslips/${slip.id}`)
      expect(read.body.payslip.locked).toBe(false)
      const res = await propose(slip.lineIds[0]!)
      expect(res.status, res.text).toBeLessThan(300)
    })
  })
})
