import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildCsvUploadFixture, ensureDeviceFixture } from '../../fixtures/p3/index.js'
import {
  seedContractFixture,
  seedIdentifierFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { P5_PERIOD_MAY, seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * RE-012/PD-565 — `import.service.ts`'s `rerun()` upfront WHOLE-BATCH refusal. This is the
 * literal RE-012 repro from the QA run: July's own already-`completed` batch, rerun AFTER
 * July closes, used to answer 200 ("تمت إعادة تشغيل") with no period check anywhere in the
 * path. It now answers 409 `PeriodClosed` before any station reruns.
 *
 * `attribution.service.ts`'s per-pair backstop (`re-012-attribution-closed-period.spec.ts`)
 * and the two `assertPeriodOpenFor*` write-guards (`gates/e2/re-012-write-guards.spec.ts`) and
 * the database backstop (`gates/e2/re-012-db-trigger-guard.spec.ts`) prove the OTHER guarded
 * paths this lane's inventory found; this file owns only the whole-batch upfront refusal that
 * `rerun()` itself performs, which none of those exercise.
 */

const PERIOD = P5_PERIOD_MAY
const ENTRY_DATE = `${PERIOD}-12`
const BADGE = 'RE012-RERUN-BADGE'
const DEVICE_SERIAL = 'RE012-RERUN-DEV'

async function seedWorld(n: number) {
  const org = await seedOrgFixture({ n })
  const worker = await seedPersonFixture({ n, nameAr: `عامل إعادة تشغيل ${n}` })
  const contract = await seedContractFixture({
    n,
    personId: worker.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  if (contract.departmentId === null) throw new Error('re-012 fixture: contract has no departmentId')
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: org.siteId })
  await seedIdentifierFixture({
    n,
    personId: worker.id,
    kind: 'biotime_id',
    value: BADGE,
    scopeSiteId: org.siteId,
    scopeDeviceSerial: null,
  })
  return { org, worker, contract, device }
}

describe('RE-012/PD-565 — rerun() refuses the WHOLE batch once its own footprint is in a closed month', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('a completed batch, rerun after its month closes, is 409 PeriodClosed — never a 200 that recomputes it', async () => {
    const world = await seedWorld(9701)
    const { agent } = await app.asStaff()

    const file = buildCsvUploadFixture([
      { biotime_id: BADGE, date: ENTRY_DATE, time: '07:00', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE, date: ENTRY_DATE, time: '15:00', punch_state: 'Check Out', serial: DEVICE_SERIAL },
    ])
    const uploaded = await agent
      .post('/api/imports')
      .field('source_kind', 'csv_upload')
      .field('device_id', world.device.id)
      .attach('file', file.buffer, file.filename)
    expect(uploaded.status, uploaded.text).toBe(201)
    const batchId = uploaded.body?.batch?.id as string | undefined
    if (!batchId) throw new Error('precondition: the upload named no batch')

    // Precondition: the upload really did attribute and pay the day — the subject of the
    // refusal below is a batch with a real footprint, not an empty one.
    const before = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [world.contract.id, ENTRY_DATE],
    )
    expect(Number(before.rows[0]?.n ?? '0'), 'precondition: the pipeline attributed the day').toBe(1)

    // THE EVENT, after the batch already exists and is `completed`: the month closes.
    if (world.contract.departmentId === null) throw new Error('unreachable')
    await seedAccountingPeriodFixture({ departmentId: world.contract.departmentId, yearMonth: PERIOD, status: 'closed' })

    const rerun = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: 'إعادة تشغيل بعد إقفال الشهر' })
    expect(rerun.status, rerun.text).toBe(409)
    expect(rerun.body.code).toBe('PeriodClosed')
    expect(rerun.body.details?.year_month).toBe(PERIOD)

    // Negative control off the table: the batch is untouched by the refused rerun.
    const { rows } = await ownerPool().query<{ job_id: string | null; status: string }>(
      'SELECT job_id, status FROM import_batch WHERE id = $1',
      [batchId],
    )
    expect(rows[0]?.status, 'a refused rerun never leaves the batch mid-flight').toBe('completed')
  })

  it('a completed batch in a proposed month refuses rerun before writes; retry succeeds after withdrawClose', async () => {
    const world = await seedWorld(9703)
    const { agent } = await app.asStaff()
    const file = buildCsvUploadFixture([
      { biotime_id: BADGE, date: ENTRY_DATE, time: '07:00', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE, date: ENTRY_DATE, time: '15:00', punch_state: 'Check Out', serial: DEVICE_SERIAL },
    ])
    const uploaded = await agent
      .post('/api/imports')
      .field('source_kind', 'csv_upload')
      .field('device_id', world.device.id)
      .attach('file', file.buffer, file.filename)
    expect(uploaded.status, uploaded.text).toBe(201)
    const batchId = uploaded.body?.batch?.id as string | undefined
    if (!batchId) throw new Error('precondition: the upload named no batch')

    const period = await seedAccountingPeriodFixture({
      departmentId: world.contract.departmentId!, yearMonth: PERIOD, status: 'proposed',
    })
    const before = await ownerPool().query<{ job_id: string | null; status: string }>(
      'SELECT job_id, status FROM import_batch WHERE id = $1', [batchId],
    )
    const refused = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: 'إعادة تشغيل بعد اقتراح الإقفال' })
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body.code).toBe('PeriodProposed')
    expect(refused.body.details?.year_month).toBe(PERIOD)
    const after = await ownerPool().query<{ job_id: string | null; status: string }>(
      'SELECT job_id, status FROM import_batch WHERE id = $1', [batchId],
    )
    expect(after.rows[0]).toEqual(before.rows[0])

    const withdrawn = await agent
      .post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .set('Idempotency-Key', 're012-rerun-proposed-withdraw')
      .send({ note: 'سحب الاقتراح لإعادة المعالجة' })
    expect(withdrawn.status, withdrawn.text).toBe(200)
    const retried = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: 'إعادة تشغيل بعد السحب' })
    expect(retried.status, retried.text).toBe(200)
  })

  it('control: the SAME rerun over a batch whose month is still open succeeds', async () => {
    const world = await seedWorld(9702)
    const { agent } = await app.asStaff()

    const file = buildCsvUploadFixture([
      { biotime_id: BADGE, date: ENTRY_DATE, time: '07:00', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE, date: ENTRY_DATE, time: '15:00', punch_state: 'Check Out', serial: DEVICE_SERIAL },
    ])
    const uploaded = await agent
      .post('/api/imports')
      .field('source_kind', 'csv_upload')
      .field('device_id', world.device.id)
      .attach('file', file.buffer, file.filename)
    expect(uploaded.status, uploaded.text).toBe(201)
    const batchId = uploaded.body?.batch?.id as string | undefined
    if (!batchId) throw new Error('precondition: the upload named no batch')

    const rerun = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: 'إعادة تشغيل عادية' })
    expect(rerun.status, rerun.text).toBe(200)
  })
})
