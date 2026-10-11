import type { ReviewQueueItemDetail, ReviewQueueListResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

describe('T-7 names the person a punch is resolved to AFTER its unpaired item was raised (PD-723)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('the stored item follows the late resolution; the site-filtered list and detail show it', async () => {
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({
      n: 87,
      nameAr: 'E20',
      masterJobNumber: 'E20-TEST-87',
      nationalId: null,
    })
    const eventDate = '2026-08-05'
    const batch = await seedImportBatchFixture({
      siteId: org.siteId,
      windowStart: eventDate,
      windowEnd: eventDate,
    })
    const { events } = await seedPunchEventsFixture(batch.id, [
      {
        deviceSerial: 'R02-T7-ATTRIBUTION-87',
        rawBadge: 'R02-T7-E20-87',
        punchedAt: `${eventDate}T08:00:00+03:00`,
        punchState: 'check_in',
        personId: null,
        resolutionStatus: 'quarantined',
        resolutionReason: 'unknown_badge',
        entryDateProvisional: eventDate,
      },
    ], { deviceSiteId: org.siteId })
    const punch = events[0]
    if (!punch) throw new Error('fixture did not return the mapped punch event')

    const item = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: punch.id },
      siteId: org.siteId,
      evidence: { suggested_out: null, suggested_out_crosses_midnight: false },
    })
    // Raised while the badge was unknown: nobody on it.
    const { rows: [raised] } = await ownerPool().query<{ person_id: string | null }>(
      'SELECT person_id FROM review_queue_item WHERE id = $1',
      [item.id],
    )
    expect(raised?.person_id).toBeNull()

    // The badge is mapped and resolution writes the person onto the punch (resolution.service.ts
    // persistVerdict). The item is about that punch, so its STORED person follows (1192).
    await ownerPool().query(
      `UPDATE punch_event SET person_id = $2, resolution_status = 'resolved', resolution_reason = 'matched_identifier'
        WHERE id = $1`,
      [punch.id, person.id],
    )
    const { rows: [stored] } = await ownerPool().query<{ person_id: string | null }>(
      'SELECT person_id FROM review_queue_item WHERE id = $1',
      [item.id],
    )
    expect(stored?.person_id, 'the stored association, not a read-time fallback').toBe(person.id)

    const { agent } = await app.asStaff()

    const listResponse = await agent.get(`/api/review-queue?kind=unpaired_punch&site=${encodeURIComponent(org.siteId)}`)
    expect(listResponse.status, listResponse.text).toBe(200)
    const list = listResponse.body as ReviewQueueListResponse
    const row = list.rows.find((candidate) => candidate.id === item.id)
    expect(row).toMatchObject({
      status: 'open',
      person_id: person.id,
      person_name_ar: 'E20',
      job_no: 'E20-TEST-87',
      entry_date_label: '05/08/2026',
    })
    expect(row?.subject).toContain('05/08/2026')

    const detailResponse = await agent.get(`/api/review-queue/${item.id}`)
    expect(detailResponse.status, detailResponse.text).toBe(200)
    expect(detailResponse.body as ReviewQueueItemDetail).toMatchObject({
      person_id: person.id,
      person_name_ar: 'E20',
      job_no: 'E20-TEST-87',
      entry_date_label: '05/08/2026',
    })
  })
})
