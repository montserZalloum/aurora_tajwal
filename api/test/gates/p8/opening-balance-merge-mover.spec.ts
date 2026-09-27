import { ulid } from 'ulid'
import { describe, expect, it } from 'vitest'
import { moverRegistry } from '../../../src/kernel/identity/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { ownerPool } from '../../setup.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { defaultLegalEntityId, seedPersonFixture } from '../../fixtures/p1/index.js'

describe('opening balance plan merge mover · W1-1 / A-16', () => {
  it('moves all statuses and refuses a live one-per-person collision until one plan is void', async () => {
    const mover = moverRegistry().all().find((entry) => entry.table === 'opening_balance_plan')
    expect(mover, 'opening_balance_plan must be registered as a person mover').toBeDefined()
    if (!mover) return

    const suffix = ulid()
    const [enterer, verifier] = await Promise.all([
      seedUser({ login: `p8-merge-plan-enterer-${suffix}` }),
      seedUser({ login: `p8-merge-plan-verifier-${suffix}` }),
    ])
    const [merged, survivor] = await Promise.all([
      seedPersonFixture({ n: Number.parseInt(suffix.slice(-5), 36), id: `p8-merge-m-${suffix}` }),
      seedPersonFixture({ n: Number.parseInt(suffix.slice(-5), 36) + 1, id: `p8-merge-s-${suffix}` }),
    ])
    const legalEntityId = await defaultLegalEntityId()
    const batchId = `p8-merge-batch-${suffix}`
    await ownerPool().query(
      `INSERT INTO opening_balance_batch
         (id, legal_entity_id, as_of_date, label_ar, status, opened_by, control_source)
       VALUES ($1, $2, DATE '2026-09-01', 'بيانات اختبار اصطناعية', 'void', $3, 'internal')`,
      [batchId, legalEntityId, enterer.id],
    )

    const planIds = {
      entered: `p8-plan-entered-${suffix}`,
      verified: `p8-plan-verified-${suffix}`,
      posted: `p8-plan-posted-${suffix}`,
      void: `p8-plan-void-${suffix}`,
      collisionMerged: `p8-plan-collision-m-${suffix}`,
      collisionSurvivor: `p8-plan-collision-s-${suffix}`,
    }
    const insertReviewPlan = async (
      id: string,
      personId: string,
      status: 'entered' | 'verified' | 'posted' | 'void',
    ) => {
      await ownerPool().query(
        `INSERT INTO opening_balance_plan
           (id, batch_id, legal_entity_id, person_id, kind, status, source_ref, entered_by,
            verified_by, verified_at, posted_at, voided_by, voided_at, review_kind, review_subject_ref)
         VALUES ($1, $2, $3, $4, 'open_review_item', $5, 'synthetic/W1-1', $6,
                 CASE WHEN $5 = 'verified' THEN $7 END,
                 CASE WHEN $5 = 'verified' THEN now() END,
                 CASE WHEN $5 = 'posted' THEN now() END,
                 CASE WHEN $5 = 'void' THEN $6 END,
                 CASE WHEN $5 = 'void' THEN now() END,
                 'merge_mover_test', jsonb_build_object('fixture', 'synthetic'))`,
        [id, batchId, legalEntityId, personId, status, enterer.id, verifier.id],
      )
    }
    await Promise.all([
      insertReviewPlan(planIds.entered, merged.id, 'entered'),
      insertReviewPlan(planIds.verified, merged.id, 'verified'),
      insertReviewPlan(planIds.posted, merged.id, 'posted'),
      insertReviewPlan(planIds.void, merged.id, 'void'),
    ])

    await ownerPool().query(
      `INSERT INTO opening_balance_plan
         (id, batch_id, legal_entity_id, person_id, kind, status, amount, source_ref, entered_by)
       VALUES
         ($1, $2, $3, $4, 'withheld_unvouchered', 'entered', 1.00, 'synthetic/W1-1', $5),
         ($6, $2, $3, $7, 'withheld_unvouchered', 'entered', 1.00, 'synthetic/W1-1', $5)`,
      [
        planIds.collisionMerged,
        batchId,
        legalEntityId,
        merged.id,
        enterer.id,
        planIds.collisionSurvivor,
        survivor.id,
      ],
    )

    const collisionPreview = await mover.preview(merged.id, survivor.id)
    expect(collisionPreview.conflicts).toHaveLength(1)
    await expect(withTransaction((tx) => mover.move(merged.id, survivor.id, tx))).rejects.toMatchObject({
      code: 'MergeConflict',
      status: 409,
    })
    const unchanged = await ownerPool().query<{ person_id: string }>(
      'SELECT person_id FROM opening_balance_plan WHERE id = $1',
      [planIds.collisionMerged],
    )
    expect(unchanged.rows[0]?.person_id).toBe(merged.id)

    await ownerPool().query(
      `UPDATE opening_balance_plan
          SET status = 'void', voided_by = $2, voided_at = now()
        WHERE id = $1`,
      [planIds.collisionSurvivor, enterer.id],
    )
    expect((await mover.preview(merged.id, survivor.id)).conflicts).toEqual([])
    await withTransaction((tx) => mover.move(merged.id, survivor.id, tx))

    const afterMove = await ownerPool().query<{ id: string; person_id: string; status: string }>(
      `SELECT id, person_id, status
         FROM opening_balance_plan
        WHERE id = ANY($1::text[])
        ORDER BY id`,
      [Object.values(planIds)],
    )
    expect(afterMove.rows).toHaveLength(Object.keys(planIds).length)
    expect(afterMove.rows.every((row) => row.person_id === survivor.id)).toBe(true)
    expect(new Set(afterMove.rows.map((row) => row.status))).toEqual(
      new Set(['entered', 'verified', 'posted', 'void']),
    )
  })
})
