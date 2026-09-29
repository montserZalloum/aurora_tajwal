import type { Agent } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { P5_PERIOD_MAY, seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * RE-012/PD-565 — the ONLINE manual-entry surface (item 6 of this lane's inventory),
 * guarded up front by `grid/manual-entry.service.ts`'s own `assertPeriodOpenForContractDay`,
 * the SAME 409 `PeriodClosed` E2E-013…016 already throw. `closed-month-controls.spec.ts`
 * owns E2E-013…016 themselves; `re-012-rerun-closed-batch.spec.ts` owns the import-rerun
 * whole-batch case; `re-012-offline-sync-guard.spec.ts` owns the offline arm over the real
 * wire; `re-012-db-trigger-guard.spec.ts` owns the database backstop. This file is the one
 * place that proves the THREE `manual-entry.controller.ts` routes refuse up front.
 */

const CLOSED_MONTH = P5_PERIOD_MAY
const CLOSED_DATE = `${CLOSED_MONTH}-12`
const OPEN_MONTH = '2026-06'
const OPEN_DATE = `${OPEN_MONTH}-12`

async function seedWorld(n: number, monthStatus: 'closed' | 'open') {
  const org = await seedOrgFixture()
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedAccountingPeriodFixture({
    departmentId: org.openDepartmentId,
    yearMonth: monthStatus === 'closed' ? CLOSED_MONTH : OPEN_MONTH,
    status: monthStatus,
  })
  const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: `RE012_${n}` })
  return { org, person, contract, reasonCodeId }
}

describe('RE-012/PD-565 — online manual entry, adjust, accept-out-of-roster refuse a closed month', () => {
  let app: TestApp
  let agent: Agent

  beforeEach(async () => {
    app = await createTestApp()
    agent = (await app.asStaff()).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  it('POST /attendance/manual refuses an entry dated inside a closed month', async () => {
    const { contract, reasonCodeId } = await seedWorld(951, 'closed')
    const res = await agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: CLOSED_DATE,
      seconds: { seconds: 8 * 3600 },
      reason_code_id: reasonCodeId,
    })
    expect(res.status, res.text).toBe(409)
    expect(res.body.code).toBe('PeriodClosed')
    expect(res.body.details?.year_month).toBe(CLOSED_MONTH)
  })

  it('POST /attendance/manual accepts an entry dated inside an open month (control)', async () => {
    const { contract, reasonCodeId } = await seedWorld(952, 'open')
    const res = await agent.post('/api/attendance/manual').send({
      contract_id: contract.id,
      entry_date: OPEN_DATE,
      seconds: { seconds: 8 * 3600 },
      reason_code_id: reasonCodeId,
    })
    expect(res.status, res.text).toBeLessThan(300)
  })

  it('PUT /attendance/{id} refuses an adjustment of a record whose day is in a closed month', async () => {
    const { contract, reasonCodeId } = await seedWorld(953, 'closed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })
    const res = await agent.put(`/api/attendance/${record.id}`).send({
      kind: 'correction',
      to_seconds: { seconds: 7 * 3600 },
      reason_code_id: reasonCodeId,
      expected_version: record.version,
    })
    expect(res.status, res.text).toBe(409)
    expect(res.body.code).toBe('PeriodClosed')
  })

  it('PUT /attendance/{id} accepts an adjustment on an open month (control)', async () => {
    const { contract, reasonCodeId } = await seedWorld(954, 'open')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: OPEN_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })
    const res = await agent.put(`/api/attendance/${record.id}`).send({
      kind: 'correction',
      to_seconds: { seconds: 7 * 3600 },
      reason_code_id: reasonCodeId,
      expected_version: record.version,
    })
    expect(res.status, res.text).toBeLessThan(300)
  })

  it('POST /attendance/{id}/accept-out-of-roster refuses a day inside a closed month', async () => {
    const { contract } = await seedWorld(955, 'closed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })
    const res = await agent.post(`/api/attendance/${record.id}/accept-out-of-roster`).send({})
    expect(res.status, res.text).toBe(409)
    expect(res.body.code).toBe('PeriodClosed')
  })

  it('POST /attendance/{id}/accept-out-of-roster accepts on an open month (control)', async () => {
    const { contract } = await seedWorld(956, 'open')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: OPEN_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
    })
    const res = await agent.post(`/api/attendance/${record.id}/accept-out-of-roster`).send({})
    expect(res.status, res.text).toBeLessThan(300)
  })
})
