import type { SyncCommandInput, SyncOutboxInput } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { ensureSyncDeviceClientFixture, seedAttendanceRuleLayer, seedReferenceSliceFixture } from '../../fixtures/p3/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { P5_PERIOD_MAY, seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * RE-012/PD-565 — the OFFLINE replay surface (item 5 of this lane's inventory), over the
 * REAL `POST /api/sync/outbox` wire shape (`SyncCommandInput`/`SyncOutboxInput`), not a
 * direct call into `offline-capture.ts`. `re-012-write-guards.spec.ts` (p3) owns the ONLINE
 * routes (`POST /attendance/manual`, `PUT /attendance/{id}`,
 * `POST /attendance/{id}/accept-out-of-roster`) and the database backstop; this file proves
 * the OFFLINE arm's shared manual-write checks reach the wire as a durable per-command
 * rejection, while the batch itself remains readable by T-11.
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
  return { org, person, contract }
}

describe('RE-012/PD-565 — offline replay (manual entry) refuses a closed month over the real wire', () => {
  let app: TestApp
  let agent: Agent

  beforeEach(async () => {
    app = await createTestApp()
    agent = (await app.asStaff()).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  it('a manual_entry command dated inside a closed month is refused, not silently applied', async () => {
    const { org, contract } = await seedWorld(947, 'closed')
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'RE012CLOSED' })
    const device = await ensureSyncDeviceClientFixture({ siteId: org.siteId, departmentId: contract.departmentId! })
    const slice = await seedReferenceSliceFixture({
      siteId: org.siteId,
      departmentId: contract.departmentId!,
      issuedTo: device.id,
      coversFrom: `${CLOSED_MONTH}-01`,
      coversTo: `${CLOSED_MONTH}-28`,
    })
    const command: SyncCommandInput = {
      idempotency_key: 're012-offline-manual-closed-1',
      kind: 'manual_entry',
      captured_at: ammanInstant(CLOSED_DATE, '19:00'),
      reference_slice_id: slice.id,
      payload: { contract_id: contract.id, entry_date: CLOSED_DATE, seconds: { seconds: 8 * 3600 }, accepted_suggestion: false, suggested_seconds: null, reason_code_id: reasonCodeId, note: null },
    }
    const body: SyncOutboxInput = { device_client_id: device.id, commands: [command] }

    const res = await agent.post('/api/sync/outbox').send(body)
    expect(res.status, res.text).toBe(201)
    expect(res.body.rows?.[0]?.result).toBe('rejected')
    expect(res.body.rows?.[0]?.rejection_reason).toContain('PeriodClosed')
    expect(res.body.totals?.rejected).toBe(1)

    const written = await ownerPool().query(
      `SELECT id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [contract.id, CLOSED_DATE],
    )
    expect(written.rows, 'a refused replay must write nothing').toHaveLength(0)
  })

  it('control: the SAME command dated inside an open month applies', async () => {
    const { org, contract } = await seedWorld(948, 'open')
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'RE012OPEN' })
    const device = await ensureSyncDeviceClientFixture({ siteId: org.siteId, departmentId: contract.departmentId! })
    const slice = await seedReferenceSliceFixture({
      siteId: org.siteId,
      departmentId: contract.departmentId!,
      issuedTo: device.id,
      coversFrom: `${OPEN_MONTH}-01`,
      coversTo: `${OPEN_MONTH}-28`,
    })
    const command: SyncCommandInput = {
      idempotency_key: 're012-offline-manual-open-1',
      kind: 'manual_entry',
      captured_at: ammanInstant(OPEN_DATE, '19:00'),
      reference_slice_id: slice.id,
      payload: { contract_id: contract.id, entry_date: OPEN_DATE, seconds: { seconds: 8 * 3600 }, accepted_suggestion: false, suggested_seconds: null, reason_code_id: reasonCodeId, note: null },
    }
    const body: SyncOutboxInput = { device_client_id: device.id, commands: [command] }

    const res = await agent.post('/api/sync/outbox').send(body)
    expect(res.status, res.text).toBeLessThan(300)
    expect(res.body.rows?.[0]?.result).toBe('applied')
  })

  it('BD-A11: an offline from-to create and correction recompute payable before classification', async () => {
    const { org, person, contract } = await seedWorld(949, 'open')
    await seedRosterCoverFixture({ contractIds: [contract.id], period: OPEN_MONTH, hours: 8 })
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = DATE '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'BDA11' })
    const device = await ensureSyncDeviceClientFixture({ siteId: org.siteId, departmentId: contract.departmentId! })
    const slice = await seedReferenceSliceFixture({
      siteId: org.siteId, departmentId: contract.departmentId!, issuedTo: device.id,
      coversFrom: `${OPEN_MONTH}-01`, coversTo: `${OPEN_MONTH}-28`,
    })
    const create: SyncCommandInput = {
      idempotency_key: 'bd-a11-offline-create-001', kind: 'manual_entry',
      captured_at: ammanInstant(OPEN_DATE, '18:00'), reference_slice_id: slice.id,
      payload: {
        contract_id: contract.id, entry_date: OPEN_DATE, in_at: '08:00', out_at: '16:00',
        accepted_suggestion: false, suggested_seconds: null, reason_code_id: reasonCodeId, note: null,
      },
    }
    const created = await agent.post('/api/sync/outbox').send({ device_client_id: device.id, commands: [create] } satisfies SyncOutboxInput)
    expect(created.status, created.text).toBe(201)
    expect(created.body.rows?.[0]?.result).toBe('applied')
    const recordId = created.body.rows[0].record_id as string
    const read = async () => (await ownerPool().query<{
      device_seconds: number; payable_seconds: number; version: number; basic_seconds: number | null
    }>(
      `SELECT ar.device_seconds, ar.payable_seconds, ar.version, dc.basic_seconds
         FROM attendance_record ar LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.id = $1 AND ar.person_id = $2`, [recordId, person.id],
    )).rows[0]
    expect(await read()).toMatchObject({ device_seconds: 28800, payable_seconds: 28800, basic_seconds: 28800 })

    const correction: SyncCommandInput = {
      idempotency_key: 'bd-a11-offline-correct-002', kind: 'adjustment',
      captured_at: ammanInstant(OPEN_DATE, '19:00'), reference_slice_id: slice.id,
      attendance_record_id: recordId,
      payload: {
        kind: 'correction', in_at: '08:00', out_at: '15:00',
        reason_code_id: reasonCodeId, note: null, override_id: null,
        expected_version: (await read())!.version,
      },
    }
    const corrected = await agent.post('/api/sync/outbox').send({ device_client_id: device.id, commands: [correction] } satisfies SyncOutboxInput)
    expect(corrected.status, corrected.text).toBe(201)
    expect(corrected.body.rows?.[0]?.result).toBe('applied')
    expect(await read()).toMatchObject({ device_seconds: 25200, payable_seconds: 25200, basic_seconds: 25200 })
  })
})
