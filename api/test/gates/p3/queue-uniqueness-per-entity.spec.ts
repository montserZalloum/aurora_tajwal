import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { raiseQueueItems } from '../../../src/operations/attendance/cleaning/review-queue-writer.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { seedSecondLegalEntity, type SecondLegalEntity } from '../../support/app.js'

/**
 * THE FALSIFIER FOR P3-FIX-08 (PD-251; tasks.md row P3-FIX-08). Written by the orchestrator
 * BEFORE the lane dispatches (PD-191, ORCHESTRATION §2.5 A), red today for the right reason.
 *
 * ## The defect, with citations
 *
 * `0302:130-133` declares `review_queue_item_one_open_per_subject` as a partial UNIQUE index
 * on `(kind, subject_key) WHERE status <> 'resolved'` — NO entity column — and
 * `cleaning/review-queue-writer.ts:85` INSERTs `ON CONFLICT (kind, subject_key) WHERE status
 * <> 'resolved' DO NOTHING` against it. `subject_key` is `md5(subject_ref::text)` (`0302:60`)
 * and `SUBJECT_REF_KEYS` carries no entity for any of the twenty kinds, so an open item in
 * entity 2 SUPPRESSES entity 1's INSERT, and a caller that re-reads by subject gets a FOREIGN
 * row id (PD-251's own words). The fix is an index on `(legal_entity_id, kind, subject_key)`
 * AND the matching `ON CONFLICT` target, in ONE commit — either alone is a 42P10 on every
 * queue INSERT, because `ON CONFLICT (col-list)` is index inference.
 *
 * ## The six §2.5 A checks, one line each
 *
 *   1. RED FOR THE RIGHT REASON — the two-entity case fails on `count = 1` where 2 is
 *      required, and on `raised = 1` where the writer must report 2; never a fixture error.
 *   2. REACHES THE WRITER — the spec seeds only the two legal entities (the SUBJECT); every
 *      `review_queue_item` row is written by `raiseQueueItems` under test.
 *   3. GOLDEN NOT FROM THE SUT — the expected counts (2, then 1) are PD-251's statement,
 *      not a number read back from the writer.
 *   4. NEGATIVE CONTROL REACHABLE — the same-entity case proves the existing one-open-per-
 *      subject guarantee still holds once the index gains its entity column; it is green
 *      today and must stay green.
 *   5. PINS SOURCED — `0302:130-133`, `review-queue-writer.ts:85`, PD-251.
 *   6. TENANCY — this IS the tenancy case; the writer has no HTTP surface, so the probe is
 *      the second entity's row.
 *
 * `slaFor` returns the all-null/false shape the writer documents for «no rule set active»;
 * the SLA columns are not this file's subject (`queue-item-sla-at-detection.spec.ts` owns them).
 */

const NO_SLA = () => ({ dueAfterHours: null, escalatesToRoleId: null, blocksClose: false, queueSlaRuleId: null })
const SUBJECT_PUNCH_EVENT_ID = '01QUEUEPERENTITY00000000001'

type ItemRow = { id: string; legal_entity_id: string; status: string }

async function openItemsForSubject(): Promise<ItemRow[]> {
  const { rows } = await ownerPool().query<ItemRow>(
    `SELECT id, legal_entity_id, status
       FROM review_queue_item
      WHERE kind = 'unpaired_punch' AND status <> 'resolved'
      ORDER BY legal_entity_id`,
  )
  return rows
}

describe('queue-uniqueness-per-entity — the falsifier for P3-FIX-08 (PD-251, 0302:130-133, review-queue-writer.ts:85)', () => {
  let second: SecondLegalEntity
  let entityOne: string

  beforeAll(async () => {
    second = await seedSecondLegalEntity()
    entityOne = await defaultLegalEntityId()
  })

  afterAll(async () => {
    await second?.cleanup()
  })

  it('fixture truth: two distinct legal entities exist (GREEN)', async () => {
    expect(second.id).not.toBe(entityOne)
    expect(await openItemsForSubject()).toHaveLength(0)
  })

  it('the SAME subject raised in entity 1 and then in entity 2 yields TWO open rows, one per entity, each with its own id — RED: the (kind, subject_key) index suppresses the second entity\'s INSERT', async () => {
    const write = (legalEntityId: string) => ({
      kind: 'unpaired_punch' as const,
      subjectRef: { punch_event_id: SUBJECT_PUNCH_EVENT_ID },
      evidence: {},
      legalEntityId,
    })

    const raisedOne = await raiseQueueItems(ownerPool(), [write(entityOne)], NO_SLA)
    expect(raisedOne, 'entity 1: one item in, one row raised').toBe(1)

    const raisedTwo = await raiseQueueItems(ownerPool(), [write(second.id)], NO_SLA)
    expect(raisedTwo, 'PD-251: entity 2\'s row must not be suppressed by entity 1\'s open item').toBe(1)

    const rows = await openItemsForSubject()
    expect(rows, 'two open rows for one subject — one per legal entity').toHaveLength(2)
    expect(new Set(rows.map((r) => r.legal_entity_id))).toEqual(new Set([entityOne, second.id]))
    expect(new Set(rows.map((r) => r.id)).size, 'two DIFFERENT ids — a re-read by subject in entity 2 must never answer entity 1\'s id').toBe(2)
  })

  it('the SAME subject raised twice in ONE entity stays one open row — the existing guarantee survives the entity column (GREEN today, must stay green)', async () => {
    const write = {
      kind: 'unpaired_punch' as const,
      subjectRef: { punch_event_id: SUBJECT_PUNCH_EVENT_ID },
      evidence: {},
      legalEntityId: entityOne,
    }
    expect(await raiseQueueItems(ownerPool(), [write], NO_SLA)).toBe(1)
    expect(await raiseQueueItems(ownerPool(), [write], NO_SLA), 'a detector re-running raises nothing new').toBe(0)
    const rows = await openItemsForSubject()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.legal_entity_id).toBe(entityOne)
  })
})
