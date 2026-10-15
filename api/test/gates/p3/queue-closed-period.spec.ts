import type { Agent } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/attendance-records.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const JULY = '2026-07'

async function seedPunchQueueItem(n: number, status: 'proposed' | 'closed') {
  const org = await seedOrgFixture({ n })
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    effectiveFrom: '2026-01-01',
  })
  await seedAccountingPeriodFixture({
    departmentId: org.openDepartmentId,
    yearMonth: JULY,
    status,
  })
  const item = await seedReviewQueueItemFixture({
    kind: 'unpaired_punch',
    subjectRef: { punch_event_id: `R03-003-PUNCH-${n}` },
    siteId: org.siteId,
    personId: person.id,
    period: JULY,
  })
  return { org, person, contract, item }
}

async function expectStillOpen(itemId: string) {
  const { rows } = await ownerPool().query<{ status: string }>(
    'SELECT status FROM review_queue_item WHERE id = $1',
    [itemId],
  )
  expect(rows[0]?.status).toBe('open')
}

describe('T-7 decisions respect the item date’s frozen department period', () => {
  let app: TestApp
  let agent: Agent

  beforeEach(async () => {
    app = await createTestApp()
    agent = (await app.asStaff()).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  it('derives period_closed for a punch item whose subject ref has no contract or department', async () => {
    const { item } = await seedPunchQueueItem(8001, 'closed')

    const detail = await agent.get(`/api/review-queue/${item.id}`)

    expect(detail.status, detail.text).toBe(200)
    expect(detail.body.period_closed).toBe(true)
  })

  it.each(['resolve', 'defer', 'escalate'] as const)(
    'refuses a %s decision on a closed-month punch item without changing its status',
    async (action) => {
      const { item } = await seedPunchQueueItem(8002, 'closed')
      const reasonCodeId = action === 'defer'
        ? await seedReasonCode({ domain: 'attendance', code: 'R03_QUEUE_DEFER' })
        : undefined
      const body = action === 'resolve'
        ? { resolution_kind: 'discarded', note: 'سبب اختبار الشهر المقفل' }
        : action === 'defer'
          ? { until: '2026-10-05T00:00:00.000Z', reason_code_id: reasonCodeId }
          : {}

      const response = await agent.post(`/api/review-queue/${item.id}/${action}`).send(body)

      expect(response.status, response.text).toBe(409)
      expect(response.body.code).toBe('PeriodClosed')
      expect(response.body.details?.year_month).toBe(JULY)
      await expectStillOpen(item.id)
    },
  )

  it('refuses resolve with PeriodProposed while a close proposal is live', async () => {
    const { item } = await seedPunchQueueItem(8003, 'proposed')

    const detail = await agent.get(`/api/review-queue/${item.id}`)
    expect(detail.status, detail.text).toBe(200)
    expect(detail.body.period_closed).toBe(true)

    const response = await agent
      .post(`/api/review-queue/${item.id}/resolve`)
      .send({ resolution_kind: 'discarded', note: 'سبب اختبار الفترة المقترحة' })

    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('PeriodProposed')
    expect(response.body.details?.year_month).toBe(JULY)
    await expectStillOpen(item.id)
  })

  it('uses the site’s department periods for an unknown-badge item with no person attribution', async () => {
    const org = await seedOrgFixture({ n: 8004 })
    await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: JULY,
      status: 'closed',
    })
    const item = await seedReviewQueueItemFixture({
      kind: 'unknown_badge',
      subjectRef: {
        raw_badge: 'R03-003-UNKNOWN',
        device_serial: 'R03-003-DEVICE',
        period: JULY,
      },
      siteId: org.siteId,
      period: JULY,
    })

    const detail = await agent.get(`/api/review-queue/${item.id}`)
    expect(detail.status, detail.text).toBe(200)
    expect(detail.body.period_closed).toBe(true)

    const response = await agent.post(`/api/review-queue/${item.id}/escalate`).send({})
    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('PeriodClosed')
    await expectStillOpen(item.id)
  })
})
