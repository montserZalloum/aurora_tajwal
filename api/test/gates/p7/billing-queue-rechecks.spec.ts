import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import { recheckQueueItems } from '../../../src/operations/attendance/index.js'
import { seedDraftRuleSet } from '../../fixtures/p0/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * The billing module's registered `billing_no_rate` re-check (`queue-rechecks/`). The run raises
 * one item per line it holds for a missing rate; it acknowledges the item itself only on the
 * paths that void through `resolveBillingNoRateItems` (re-run retire, R-2 title override). A
 * line voided elsewhere — a credit-note void flips `status` with no queue call — leaves the item
 * open. Stand-in for such a writer: the line's status is flipped directly.
 *
 *   · line voided              → closed `condition_cleared` by `system`;
 *   · line still held no_rate  → kept open (negative control), even once a rate exists — that
 *                                line stays unpriced until a re-run replaces it.
 */

const HOUR = 3600
const PERIOD = '2026-07'

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

describe('billing_no_rate re-check', () => {
  it('closes the item of a voided held line and keeps the one whose line is still held', async () => {
    const subject = await seedEngineSubject({ n: 22, billingReady: false })
    const rules = await seedDraftRuleSet({})
    const records = await seedAttendanceDays({
      contract: subject.contract,
      days: [
        { date: '2026-07-06', payableSeconds: 8 * HOUR },
        { date: '2026-07-07', payableSeconds: 8 * HOUR },
      ],
    })
    expect(records).toHaveLength(2)
    await seedDayClassificationRows(records.map((record, index) => ({
      id: `DC-QRC-NORATE-${index}`,
      attendanceRecordId: record.id,
      employmentContractId: subject.contract.id,
      personId: subject.person.id,
      entryDate: index === 0 ? '2026-07-06' : '2026-07-07',
      rosterSeconds: 8 * HOUR,
      rosterDayKind: 'work' as const,
      basicSeconds: 8 * HOUR,
      overtimeSeconds: 0,
      restDaySeconds: 0,
      holidaySeconds: 0,
      authorisedOvertimeSeconds: 0,
      unauthorisedOvertimeSeconds: 0,
      classificationSource: 'roster_comparison' as const,
      ruleSetId: rules.id,
      ruleSetVersion: 1,
    })))
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )

    const { rows: items } = await ownerPool().query<{ id: string; billing_line_id: string; entry_date: string }>(
      `SELECT id, subject_ref->>'billing_line_id' AS billing_line_id, subject_ref->>'entry_date' AS entry_date
         FROM review_queue_item
        WHERE kind = 'billing_no_rate' AND status <> 'resolved'
        ORDER BY subject_ref->>'entry_date', id`,
    )
    const voidedItem = items.find((item) => item.entry_date === '2026-07-06')
    const heldItem = items.find((item) => item.entry_date === '2026-07-07')
    expect(voidedItem, 'the run raised an item for the first held line').toBeDefined()
    expect(heldItem, 'the run raised an item for the second held line').toBeDefined()

    // Negative control: both lines are still held for no_rate.
    expect(await recheckQueueItems({ kinds: ['billing_no_rate'] })).toBe(0)

    // A writer outside the run voids the first line without touching the queue.
    await ownerPool().query(`UPDATE billing_line SET status = 'void' WHERE id = $1 AND status = 'held'`, [
      voidedItem!.billing_line_id,
    ])

    expect(await recheckQueueItems({ kinds: ['billing_no_rate'] })).toBe(1)
    const { rows } = await ownerPool().query<{
      id: string
      status: string
      resolution_kind: string | null
      resolved_by: string | null
      resolution_note: string | null
    }>(
      `SELECT id, status, resolution_kind, resolved_by, resolution_note
         FROM review_queue_item WHERE id = ANY($1::text[])`,
      [[voidedItem!.id, heldItem!.id]],
    )
    const byId = new Map(rows.map((row) => [row.id, row]))
    expect(byId.get(voidedItem!.id)).toMatchObject({
      status: 'resolved',
      resolution_kind: 'condition_cleared',
      resolved_by: 'system',
    })
    expect(byId.get(voidedItem!.id)?.resolution_note ?? '').toContain(`سطر الفوترة ${voidedItem!.billing_line_id}`)
    expect(byId.get(heldItem!.id)?.status, 'the still-held line keeps its item').toBe('open')
  })
})
