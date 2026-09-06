import { describe, expect, it } from 'vitest'
import {
  raiseQueueItems,
  resolveQueueSlaForEntity,
} from '../../../src/operations/attendance/index.js'
import { seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * queue-item-sla-at-detection — the falsifier P3-FIX-05 owes (sub-wave B, 6 Sep 2026).
 *
 * WHY THIS FILE EXISTS, AND WHY IT IS NOT A CASE IN `queue-sla-escalation.spec.ts`.
 * R-35/PD-155 asked for an assertion that a created item resolves all of `queue_sla_rule_id`,
 * `due_at` and `escalates_to_role_id` — stating the reason in words: «a detector that
 * resolves NO SLA at all would be invisible to the escalation job FOREVER». The case that
 * was written for it (`queue-sla-escalation.spec.ts:197`) seeds through
 * `seedReviewQueueItemFixture`, which writes `queue_sla_rule_id` ITSELF. So it is green,
 * it is worth keeping, and it says nothing whatever about the production writer.
 *
 * It said nothing about a live defect. `raiseQueueItems` — the ONLY `INSERT INTO
 * review_queue_item` in `api/src`, and the one every detector goes through — omitted
 * `queue_sla_rule_id` from its column list entirely, so every ticket a detector raised
 * carried NULL in the column `0302:10-12` says is «resolved from the `queue_sla` rule AT
 * DETECTION» and `queue.ts` calls «the «لماذا هذا الرقم» handle: an SLA the user disagrees
 * with must lead to the rule that set it». The seed wrote it and the test fixture wrote it;
 * the runtime was the one path in the tree that did not.
 *
 * It also computed `due_at` from `Date.now()` — the APP's clock — while `detected_at` is
 * `DEFAULT now()`, the TRANSACTION's. `spec.md`'s formula is
 * `due_at = detected_at + queue_sla.due_after_hours`, an identity that held only to within
 * however long the pass took to reach its INSERT. The interval is now added in SQL against
 * the row's own `detected_at`, which also keeps `aged_since` (`0302:83`, independently
 * `DEFAULT now()`, required equal to `detected_at` on creation by `0302:81-82`) equal to it
 * without writing it at all.
 *
 * THIS FILE REACHES THE WRITER THROUGH THE BARREL, not through `cleaning/`'s internals:
 * `raiseQueueItems` and `resolveQueueSlaForEntity` are re-exported from
 * `operations/attendance/index.ts` because P3-T13 detects from `surfaces/sync` and
 * CONVENTIONS §1 routes a cross-module call through that file. No spec in this repository
 * imports a `cleaning/` internal and this one does not start.
 *
 * WHAT WOULD MAKE IT FAIL, which is the only question worth asking of a new green:
 *   · dropping `queue_sla_rule_id` from the INSERT again → assertion 1
 *   · resolving the rule but throwing its id away (the state before P3-FIX-05) → assertion 1
 *   · computing `due_at` from any clock other than the row's own `detected_at` → assertion 2,
 *     which is an EXACT equality on the second and not a tolerance
 *   · a `queue_sla` rule that resolves nothing → the guard above assertion 1, which fails
 *     loudly rather than letting the case pass vacuously on two NULLs compared to two NULLs
 */
describe('queue-item-sla-at-detection — P3-FIX-05', () => {
  it('the production writer records the rule that set the SLA, and due_at is exactly detected_at + due_after_hours', async () => {
    await seedAttendanceRuleLayer()

    const resolved = await resolveQueueSlaForEntity('TAJWAL', 'unpaired_punch')
    expect(
      resolved,
      'the seeded rule layer resolves no `queue_sla` rule for TAJWAL — the case below would ' +
        'compare NULL to NULL and pass without testing anything',
    ).not.toBeNull()
    if (!resolved) return
    expect(
      resolved.ruleId,
      'resolveQueueSlaForEntity must hand back the rule id beside the parameters — that is ' +
        'the whole of P3-FIX-05',
    ).toBeTruthy()

    const { rows: entities } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM legal_entity WHERE code = 'TAJWAL'`,
    )
    const legalEntityId = entities[0]?.id
    expect(legalEntityId, 'the TAJWAL legal entity is missing from the seeded database').toBeTruthy()
    if (!legalEntityId) return

    const raised = await raiseQueueItems(
      ownerPool(),
      [
        {
          kind: 'unpaired_punch',
          // No FK on `subject_ref` (it is jsonb); the id only has to be stable so the
          // partial unique index has something to key on.
          subjectRef: { punch_event_id: '01SLAATDETECTION0000000001' },
          evidence: {},
          legalEntityId,
        },
      ],
      () => ({
        dueAfterHours: resolved.sla.due_after_hours,
        escalatesToRoleId: null,
        blocksClose: resolved.sla.blocks_close,
        queueSlaRuleId: resolved.ruleId,
      }),
    )
    expect(raised, 'one item in, one row raised').toBe(1)

    const { rows } = await ownerPool().query<{
      queue_sla_rule_id: string | null
      gap_seconds: string
      age_gap_seconds: string
    }>(
      `SELECT queue_sla_rule_id,
              EXTRACT(EPOCH FROM (due_at - detected_at))::text  AS gap_seconds,
              EXTRACT(EPOCH FROM (aged_since - detected_at))::text AS age_gap_seconds
         FROM review_queue_item
        WHERE kind = 'unpaired_punch'`,
    )
    expect(rows, 'exactly the one item this case raised').toHaveLength(1)
    const row = rows[0]
    if (!row) return

    // 1 — the trace handle. NULL here is the defect P3-FIX-05 fixed.
    expect(
      row.queue_sla_rule_id,
      '0302:10-12 — `queue_sla_rule_id` is resolved AT DETECTION and is how a disputed SLA ' +
        'leads back to the rule that set it',
    ).toBe(resolved.ruleId)

    // 2 — the formula, EXACTLY. Not a tolerance: both instants come from one statement's
    // `now()`, so the difference is the interval and nothing else.
    expect(
      Number(row.gap_seconds),
      'spec.md — `due_at = detected_at + queue_sla.due_after_hours`, from the row\'s own ' +
        'detected_at and never from the application clock',
    ).toBe(resolved.sla.due_after_hours * 3600)

    // 3 — and the ageing clock still starts where 0302:81-82 says it does.
    expect(
      Number(row.age_gap_seconds),
      '0302:81-82 — `aged_since` equals `detected_at` on creation; writing one from the app ' +
        'clock and letting the other default would silently understate every item\'s age',
    ).toBe(0)
  })
})
