import type { ListDailySheetsResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  seedDailySheetFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/** PD-324's carried debt, closed by P3-T33: the two offline queue kinds have day evidence
 * rather than a day in their subject key. The daily-sheet card counts that evidence date
 * exactly; another day and a resolved item are controls. */
describe('daily-sheet open_queue_item_count — P3-T33 closes PD-324', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('counts unresolved sync-conflict and stale-reference items by evidence.entry_date', async () => {
    const day = '2026-07-15'
    const org = await seedOrgFixture()
    await seedDailySheetFixture({
      departmentId: org.openDepartmentId,
      siteId: org.siteId,
      sheetDate: day,
    })
    await seedReviewQueueItemFixture({
      kind: 'sync_conflict',
      subjectRef: { idempotency_key: 'p3-t33-sync-on-day' },
      evidence: { entry_date: day },
      departmentId: org.openDepartmentId,
      siteId: org.siteId,
      period: '2026-07',
    })
    await seedReviewQueueItemFixture({
      kind: 'stale_reference_disagreement',
      subjectRef: { attendance_record_id: 'P3T33STALEONDATE000000001' },
      evidence: { entry_date: day },
      departmentId: org.openDepartmentId,
      siteId: org.siteId,
      period: '2026-07',
    })
    await seedReviewQueueItemFixture({
      kind: 'sync_conflict',
      subjectRef: { idempotency_key: 'p3-t33-sync-other-day' },
      evidence: { entry_date: '2026-07-16' },
      departmentId: org.openDepartmentId,
      siteId: org.siteId,
      period: '2026-07',
    })
    await seedReviewQueueItemFixture({
      kind: 'stale_reference_disagreement',
      subjectRef: { attendance_record_id: 'P3T33STALERESOLVED0000001' },
      evidence: { entry_date: day },
      departmentId: org.openDepartmentId,
      siteId: org.siteId,
      period: '2026-07',
      status: 'resolved',
    })

    const { agent } = await app.asStaff()
    const response = await agent.get(
      `/api/daily-sheets?department=${org.openDepartmentId}&date=${day}`,
    )
    expect(response.status, response.text).toBe(200)
    const body = response.body as ListDailySheetsResponse
    expect(body.total_row_count).toBe(1)
    expect(body.rows[0]?.open_queue_item_count).toBe(2)
  })
})
