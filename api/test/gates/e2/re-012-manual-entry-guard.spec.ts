import type { Agent } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture as seedAttendanceRecordFixtureRaw } from '../../fixtures/p3/index.js'
import { P5_PERIOD_MAY, seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * RE-012/PD-565 — the ONLINE manual-entry surface (item 6 of this lane's inventory),
 * guarded up front by `grid/manual-entry.service.ts`'s own `assertPeriodOpenForContractDay`,
 * the SAME 409 `PeriodClosed` E2E-013…016 already throw. `closed-month-controls.spec.ts`
 * owns E2E-013…016 themselves; `re-012-rerun-closed-batch.spec.ts` owns the import-rerun
 * whole-batch case; `re-012-offline-sync-guard.spec.ts` owns the offline arm over the real
 * wire; `re-012-db-trigger-guard.spec.ts` owns the database backstop. This file is the one
 * place that proves the THREE `manual-entry.controller.ts` routes refuse up front.
 *
 * PD-673: every body below is stated in SEGMENTS — `segments[]` on the create, `in_at`/`out_at`
 * on the adjustment — because the totals arm and `to_seconds` are gone from both routes (R8).
 * What this file asserts is the PERIOD gate, never the body shape, so the swap changes only
 * what the request says about the day (07:00–15:00 stands in for the 8 h the retired `seconds`
 * bodies meant) and leaves the gate, its code and `details.year_month` as the subject.
 */

const CLOSED_MONTH = P5_PERIOD_MAY
const CLOSED_DATE = `${CLOSED_MONTH}-12`
const OPEN_MONTH = '2026-06'
const OPEN_DATE = `${OPEN_MONTH}-12`
/** 8 h, the hours the retired `seconds: {seconds: 8 * 3600}` bodies meant (PD-673). */
const EIGHT_HOUR_SEGMENT = [{ in_at: '07:00', out_at: '15:00' }]

/** These attendance rows are historical inputs in the period-under-test. */
async function seedAttendanceRecordFixture(
  options: Parameters<typeof seedAttendanceRecordFixtureRaw>[0],
) {
  return seedAttendanceRecordFixtureRaw({ ...options, closedPeriodHistory: true })
}

async function seedWorld(n: number, monthStatus: 'closed' | 'open' | 'proposed') {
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
    yearMonth: monthStatus === 'open' ? OPEN_MONTH : CLOSED_MONTH,
    status: monthStatus,
  })
  const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: `RE012_${n}` })
  return { org, person, contract, reasonCodeId, periodId: period.id }
}

async function withdrawProposal(agent: Agent, periodId: string, key: string): Promise<void> {
  const response = await agent
    .post(`/api/payroll/periods/${periodId}/withdraw-close`)
    .set('Idempotency-Key', key)
    .send({ note: 'سحب الاقتراح لإعادة تصحيح الدوام' })
  expect(response.status, response.text).toBe(200)
  expect(response.body.status).toBe('open')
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
      segments: EIGHT_HOUR_SEGMENT,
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
      segments: EIGHT_HOUR_SEGMENT,
      reason_code_id: reasonCodeId,
    })
    expect(res.status, res.text).toBeLessThan(300)
  })

  it('POST /attendance/manual refuses a proposed month without writing; the same entry succeeds after withdrawClose', async () => {
    const { contract, reasonCodeId, periodId } = await seedWorld(957, 'proposed')
    const body = {
      contract_id: contract.id,
      entry_date: CLOSED_DATE,
      segments: EIGHT_HOUR_SEGMENT,
      reason_code_id: reasonCodeId,
    }
    const refused = await agent.post('/api/attendance/manual').send(body)
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body.code).toBe('PeriodProposed')
    const untouched = await ownerPool().query(
      'SELECT id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
      [contract.id, CLOSED_DATE],
    )
    expect(untouched.rows).toHaveLength(0)

    await withdrawProposal(agent, periodId, 're012-manual-proposed-withdraw')
    const retried = await agent.post('/api/attendance/manual').send(body)
    expect(retried.status, retried.text).toBeLessThan(300)
  })

  it('PUT /attendance/{id} refuses an adjustment of a record whose day is in a closed month', async () => {
    const { contract, reasonCodeId } = await seedWorld(953, 'closed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
      // PD-673 R1: an attended day IS its segments, so the fixture day carries one real
      // `supervisor_typed` pair (`attendance-records.ts`'s own `segmentSeconds`). A totals
      // row with no pair is not a day this schema holds after the cut-over, and the fixture
      // refuses to build one — which is the point: the hours this file puts on a record are
      // always hours somebody can name a clock for.
      segmentSeconds: 28800,
    })
    const res = await agent.put(`/api/attendance/${record.id}`).send({
      kind: 'repair',
      in_at: '07:00',
      out_at: '15:00',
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
      // PD-673 R1: an attended day IS its segments, so the fixture day carries one real
      // `supervisor_typed` pair (`attendance-records.ts`'s own `segmentSeconds`). A totals
      // row with no pair is not a day this schema holds after the cut-over, and the fixture
      // refuses to build one — which is the point: the hours this file puts on a record are
      // always hours somebody can name a clock for.
      segmentSeconds: 28800,
    })
    const res = await agent.put(`/api/attendance/${record.id}`).send({
      kind: 'repair',
      in_at: '07:00',
      out_at: '15:00',
      reason_code_id: reasonCodeId,
      expected_version: record.version,
    })
    expect(res.status, res.text).toBeLessThan(300)
  })

  it('PUT /attendance/{id} refuses a proposed-month adjustment without an adjustment row; succeeds after withdrawClose', async () => {
    const { contract, reasonCodeId, periodId } = await seedWorld(958, 'proposed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
      // PD-673 R1: an attended day IS its segments, so the fixture day carries one real
      // `supervisor_typed` pair (`attendance-records.ts`'s own `segmentSeconds`). A totals
      // row with no pair is not a day this schema holds after the cut-over, and the fixture
      // refuses to build one — which is the point: the hours this file puts on a record are
      // always hours somebody can name a clock for.
      segmentSeconds: 28800,
    })
    const body = {
      kind: 'repair',
      in_at: '07:00',
      out_at: '15:00',
      reason_code_id: reasonCodeId,
      expected_version: record.version,
    }
    const refused = await agent.put(`/api/attendance/${record.id}`).send(body)
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body.code).toBe('PeriodProposed')
    const untouched = await ownerPool().query(
      'SELECT id FROM attendance_adjustment WHERE attendance_record_id = $1', [record.id],
    )
    expect(untouched.rows).toHaveLength(0)

    await withdrawProposal(agent, periodId, 're012-adjust-proposed-withdraw')
    const retried = await agent.put(`/api/attendance/${record.id}`).send(body)
    expect(retried.status, retried.text).toBeLessThan(300)
  })

  it('POST /attendance/{id}/accept-out-of-roster refuses a day inside a closed month', async () => {
    const { contract } = await seedWorld(955, 'closed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
      // PD-673 R1: an attended day IS its segments, so the fixture day carries one real
      // `supervisor_typed` pair (`attendance-records.ts`'s own `segmentSeconds`). A totals
      // row with no pair is not a day this schema holds after the cut-over, and the fixture
      // refuses to build one — which is the point: the hours this file puts on a record are
      // always hours somebody can name a clock for.
      segmentSeconds: 28800,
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
      // PD-673 R1: an attended day IS its segments, so the fixture day carries one real
      // `supervisor_typed` pair (`attendance-records.ts`'s own `segmentSeconds`). A totals
      // row with no pair is not a day this schema holds after the cut-over, and the fixture
      // refuses to build one — which is the point: the hours this file puts on a record are
      // always hours somebody can name a clock for.
      segmentSeconds: 28800,
    })
    const res = await agent.post(`/api/attendance/${record.id}/accept-out-of-roster`).send({})
    expect(res.status, res.text).toBeLessThan(300)
  })

  it('POST /attendance/{id}/accept-out-of-roster refuses a proposed month without acceptance; succeeds after withdrawClose', async () => {
    const { contract, periodId } = await seedWorld(959, 'proposed')
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: contract.departmentId!,
      entryDate: CLOSED_DATE,
      deviceSeconds: 28800,
      payableSeconds: 0,
      // PD-673 R1: an attended day IS its segments, so the fixture day carries one real
      // `supervisor_typed` pair (`attendance-records.ts`'s own `segmentSeconds`). A totals
      // row with no pair is not a day this schema holds after the cut-over, and the fixture
      // refuses to build one — which is the point: the hours this file puts on a record are
      // always hours somebody can name a clock for.
      segmentSeconds: 28800,
    })
    const refused = await agent.post(`/api/attendance/${record.id}/accept-out-of-roster`).send({})
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body.code).toBe('PeriodProposed')
    const untouched = await ownerPool().query<{ out_of_roster_accepted_by: string | null }>(
      'SELECT out_of_roster_accepted_by FROM attendance_record WHERE id = $1', [record.id],
    )
    expect(untouched.rows[0]?.out_of_roster_accepted_by).toBeNull()

    await withdrawProposal(agent, periodId, 're012-accept-proposed-withdraw')
    const retried = await agent.post(`/api/attendance/${record.id}/accept-out-of-roster`).send({})
    expect(retried.status, retried.text).toBeLessThan(300)
  })
})
