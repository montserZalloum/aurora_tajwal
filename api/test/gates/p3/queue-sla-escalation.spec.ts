import { beforeEach, describe, expect, it } from 'vitest'
import { escalateOverdueQueueItems } from '../../../src/operations/attendance/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import {
  QUEUE_FIXTURE_DETECTED_AT,
  seedAttendanceRuleLayer,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md:63` — «an item created at T gets `due_at = T + 48 h` and the role from `queue_sla`;
 * the hourly job escalates it at T + 48 h + 1; `blocks_close` is true for
 * `unauthorised_overtime`, false for `unpaired_punch` by default.»
 *
 * ## What this file is really guarding
 *
 * `due_at`, `escalates_to_role_id` and `queue_sla_rule_id` are all NULLABLE
 * (`0302_review_queue.sql:84-91`), and `review_queue_item_overdue` (`:140-142`) carries
 * `AND due_at IS NOT NULL` — so a detector that resolves NO SLA at all is invisible to the
 * escalation job FOREVER, not merely untested. `gate.md:63` asks for two cases; R-35 requires
 * a third, and it is the reason this file earns its place: a POSITIVE assertion that all three
 * columns come back non-null on a created item (`docs/handoffs/2026-09-04-p3-t03a-shared-
 * surface.md` §R-35). The original four cases are:
 *
 *   1. an item created at T resolves `due_at = T + queue_sla.due_after_hours` and the
 *      escalation role from the RESOLVED rule, and the hourly job escalates it once overdue;
 *   2. `queue_sla_rule_id`, `due_at` and `escalates_to_role_id` are ALL non-null on creation,
 *      named individually (R-35) — the case `gate.md:63` never asked for;
 *   3. `blocks_close` reads true for `unauthorised_overtime` and false for `unpaired_punch`,
 *      gate.md's own two examples and no others (boundary below);
 *   4. a DEFERRED item is excluded from escalation and its `due_at` never moves (PD-155).
 * BD-A14/B31 adds a fifth: the scheduled pass resumes a deferral at its until time.
 *
 * ## Golden numbers, and where they come from
 *
 * `48` and `department_head` are `queue_sla`'s SHIPPED TEMPLATE DEFAULTS —
 * `packages/contracts/src/rules/templates/queue_sla.ts:95,97` — restating PRD §4.3 and
 * `spec.md:422`'s own table (`due_after_hours (48)`, `escalates_to_role (department head)`).
 * They are asserted once, by name, and every `due_at` this file checks is then computed from
 * the RESOLVED `sla.due_after_hours` this file read back, never from a `48` re-typed into a
 * timestamp calculation — the same discipline `seedReviewQueueItemFixture`'s own header
 * enforces on itself (`attendance-records.ts:935`, "NO `48` LITERAL ANYWHERE", PD-122).
 * `unauthorised_overtime` / `unpaired_punch` are `gate.md:63`'s own two named kinds, not a
 * choice this file made.
 *
 * ## `asOf` is a parameter, never `now()`
 *
 * `escalateOverdueQueueItems(tx, asOf)`'s own doc comment
 * (`operations/attendance/index.ts:494-507`) explains why: the seed pins `detected_at` to
 * fixed August-2026 literals precisely so "overdue" does not drift with the calendar, and a
 * job that read the clock could only be tested by moving the clock — the shape that makes a
 * suite pass in the morning and fail after lunch. `QUEUE_FIXTURE_DETECTED_AT`
 * (`attendance-records.ts:863`) is that same fixed literal. "T + 48 h + 1" names no unit for
 * the "+1"; this file reads it as one more hour, matching the job's own description of itself
 * as "the hourly pg-boss job" (`:496`) — its next tick past `due_at`. The exact margin does
 * not change what any assertion below proves; only that `asOf` is strictly later than `due_at`.
 *
 * ## PD-155 — the deferral ruling (closing carried-forward 34)
 *
 * The escalation job EXCLUDES `deferred`, and a deferral does NOT move `due_at` — both halves
 * matter and are asserted separately in `it()` 4. Because `due_at` does not move, a deferred
 * item past its `due_at` is STILL inside `review_queue_item_overdue`'s own predicate
 * (`status IN ('open', 'deferred') AND due_at IS NOT NULL`, `0302:140-142`) — deferring does
 * NOT clear the overdue badge, and that is the open defect, not the behaviour. This file
 * asserts that it does NOT clear; it must never assert that it does.
 *
 * ## Boundary (PD-152; the queue-and-authorisation wave's own R-40 principle)
 *
 * `queue-sla-per-kind.spec.ts` has landed and is green. It owns the per-kind `blocks_close`
 * table in full — that ONE resolved rule answers all twenty kinds, that exactly
 * `unauthorised_overtime` and `negative_rest_gap` block, and that `review_queue_kind` is not a
 * targeting attribute (`gate.md:70`, PD-122). This file reads `blocks_close` for gate.md:63's
 * own two named examples ONLY and never iterates `QUEUE_KINDS` or re-proves that table.
 *
 * ## `withAttendanceSettings` (R-16 / PD-148) does not apply here
 *
 * `queue_sla` resolution depends on the active `rule_set`, never on `legal_entity`'s
 * `ot_authorization_gate_from` or `sync_staleness_window_days` — the two columns R-16/PD-148
 * govern. `seedReviewQueueItemFixture`'s A.2.13 callers list (the shared-surface handoff)
 * does not name this file among `withAttendanceSettings`'s mandatory callers either. So this
 * file seeds only `seedAttendanceRuleLayer()` and never touches `legal_entity`.
 *
 * ## Where the red comes from
 *
 * `escalateOverdueQueueItems` throws the instant it is called
 * (`operations/attendance/index.ts:508-510`), via a private `notImplemented()` defined in
 * that same file (`:560-562`) — a SEPARATE symbol from `not-implemented.ts`'s exported
 * `owedBy`, though it throws for the identical reason and in the identical shape: `` `${what}
 * is not implemented yet — ${task} owes it (operations/attendance/index.ts)` ``. Every
 * assertion in `it()`s 1 and 4 ABOVE the call to `escalateOverdueQueueItems` is real, seeded
 * and green today; every assertion AFTER it documents the job's FUTURE correct behaviour and
 * is unreached until P3-T09 lands — never a `.rejects.toThrow()` standing in for it, the trap
 * that caught three of wave 1's four lanes. `it()`s 2 and 3 never call the job at all: they
 * assert the CREATION path, which is migration-level and already ships (PD-122's fixture, not
 * a detector, resolves the rule), so they are green today by the right division — asserting a
 * migration-level guarantee directly is not weakening the red, it is not manufacturing one
 * where none exists.
 */

/**
 * The identical arithmetic `seedReviewQueueItemFixture`'s own private `addHours` performs
 * (`attendance-records.ts:968-970`), reproduced here so this file computes its OWN expectation
 * for `due_at` rather than trusting the fixture's return value for the one number the file
 * exists to check.
 */
function addHours(iso: string, hours: number): string {
  return new Date(new Date(iso).getTime() + hours * 3_600_000).toISOString()
}

type QueueItemRow = {
  status: string
  due_at: Date | null
  escalated_at: Date | null
  escalates_to_role_id: string | null
  queue_sla_rule_id: string | null
  blocks_close: boolean
}

/** A read-back through the owner pool, never through the fixture's own return value — the
 *  column is the thing under test, not what the fixture computed in memory. */
async function readQueueItem(id: string): Promise<QueueItemRow> {
  const { rows } = await ownerPool().query<QueueItemRow>(
    `SELECT status, due_at, escalated_at, escalates_to_role_id, queue_sla_rule_id, blocks_close
       FROM review_queue_item
      WHERE id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`readQueueItem: no review_queue_item row for ${id}`)
  return row
}

describe('queue-sla-escalation · the clock on a review item, and the job that reads it (gate.md:63)', () => {
  // Real, activated system rule set — never `beforeAll` (PD-147: truncated before each test).
  // `resolveQueueSlaForFixture` (attendance-records.ts:911-943) throws if it finds MORE than
  // one active system `queue_sla` rule, and returns a NULL `queueSlaRuleId` if it finds none —
  // both wrong for a file whose entire second `it()` exists to prove that id is never null.
  beforeEach(seedAttendanceRuleLayer)

  it('an item created at T resolves due_at = T + queue_sla.due_after_hours and the escalation role from the RESOLVED rule, and the hourly job escalates it once overdue', async () => {
    const detectedAt = QUEUE_FIXTURE_DETECTED_AT
    const item = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: 'PUNCH-QSE-CREATE-1' },
    })

    // The shipped template default (PRD §4.3 / spec.md:422), not a number this file computed —
    // `seedAttendanceRuleLayer()` activates the system set with NO override, so the resolved
    // SLA is the template's own default.
    expect(item.sla.due_after_hours, 'PRD §4.3 / spec.md:422 due_after_hours default').toBe(48)
    expect(item.sla.escalates_to_role, 'PRD §4.3 / spec.md:422 escalates_to_role default').toBe(
      'department_head',
    )

    // due_at is computed from the RESOLVED hours this test just read, per spec.md:387's own
    // formula (`due_at = detected_at + queue_sla.due_after_hours`) — never a `48` re-typed
    // into a timestamp calculation.
    const expectedDueAt = addHours(detectedAt, item.sla.due_after_hours)
    expect(item.dueAt).toBe(expectedDueAt)
    // R-35's positive assertion, read here for the item this test already built; it()  2 below
    // states all three columns together, by name, as its own dedicated case.
    expect(item.queueSlaRuleId, 'a created item must resolve a REAL rule, never null').not.toBeNull()
    expect(item.escalatesToRoleId, 'a created item must resolve a REAL role, never null').not.toBeNull()

    // The column itself, not only the fixture's in-memory return value — and the role CODE the
    // id names, so this does not merely trust `roleIdForCode`'s own mapping to have picked the
    // right code.
    const row = await readQueueItem(item.id)
    expect(row.due_at?.toISOString()).toBe(expectedDueAt)
    expect(row.queue_sla_rule_id).toBe(item.queueSlaRuleId)
    const { rows: roleRows } = await ownerPool().query<{ code: string }>(
      'SELECT code FROM role WHERE id = $1',
      [row.escalates_to_role_id],
    )
    expect(roleRows[0]?.code).toBe('department_head')

    // "the hourly job escalates it at T + 48 h + 1" — read as one hour past due_at, the job's
    // own next hourly tick (see the header's "`asOf` is a parameter" section).
    const asOf = addHours(expectedDueAt, 1)

    // WHERE THE RED COMES FROM (see the file header): `escalateOverdueQueueItems` throws the
    // instant it is called. Everything ABOVE this line is real, seeded and green today;
    // everything BELOW documents the job's FUTURE correct behaviour and is unreached until
    // P3-T09 lands.
    const escalatedCount = await withTransaction((tx) => escalateOverdueQueueItems(tx, asOf))

    expect(escalatedCount).toBe(1)
    const after = await readQueueItem(item.id)
    expect(after.status).toBe('escalated')
    expect(after.escalated_at).not.toBeNull()
    // The job moves `status` and `escalated_at` only — it must never rewrite `due_at`, for an
    // escalated item any more than for a deferred one (PD-155's second half, restated here for
    // the item the job DID act on; `it()` 4 restates it for the item it excluded).
    expect(after.due_at?.toISOString()).toBe(expectedDueAt)
  })

  it('a created item resolves queue_sla_rule_id, due_at AND escalates_to_role_id — all THREE non-null, named individually (R-35)', async () => {
    // Every one of the three is NULLABLE in the schema (`0302:84-91`), and
    // `review_queue_item_overdue` (`0302:140-142`) carries `AND due_at IS NOT NULL` — so a
    // detector that resolved NO SLA at all would be invisible to the escalation job FOREVER,
    // and this file would be satisfied by it without this case. Asserted by COLUMN, not by a
    // single truthy check on the fixture's summary object, because one of the three coming
    // back null while the other two do not is exactly the failure this case exists to catch.
    const item = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: 'PUNCH-QSE-NOTNULL-1' },
    })
    const row = await readQueueItem(item.id)
    expect(row.queue_sla_rule_id, '0302:91 queue_sla_rule_id').not.toBeNull()
    expect(row.due_at, '0302:84 due_at').not.toBeNull()
    expect(row.escalates_to_role_id, '0302:85 escalates_to_role_id').not.toBeNull()
  })

  it('blocks_close reads true for unauthorised_overtime and false for unpaired_punch, by default (gate.md:63) — two examples, never the full table (PD-152 boundary)', async () => {
    // `queue-sla-per-kind.spec.ts` (landed, green) owns the full twenty-kind table. This test
    // reads gate.md:63's own two named kinds only, through the identical creation path, and
    // never iterates `QUEUE_KINDS`.
    const blocking = await seedReviewQueueItemFixture({
      kind: 'unauthorised_overtime',
      subjectRef: { employment_contract_id: 'CONTRACT-QSE-BLOCKS-1', entry_date: '2026-08-04' },
    })
    const nonBlocking = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: 'PUNCH-QSE-BLOCKS-1' },
    })
    expect(blocking.sla.blocks_close, 'PRD §4.3: unauthorised_overtime blocks the close').toBe(true)
    expect(nonBlocking.sla.blocks_close, 'PRD §4.3: unpaired_punch does not, by default').toBe(false)

    // The column itself, not only the resolved value held in memory.
    const blockingRow = await readQueueItem(blocking.id)
    const nonBlockingRow = await readQueueItem(nonBlocking.id)
    expect(blockingRow.blocks_close).toBe(true)
    expect(nonBlockingRow.blocks_close).toBe(false)
  })

  it('a deferred item is excluded from escalation and its due_at never moves — and stays "overdue" by the index\'s own predicate (PD-155)', async () => {
    const detectedAt = QUEUE_FIXTURE_DETECTED_AT
    const item = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: 'PUNCH-QSE-DEFER-1' },
      status: 'deferred',
    })
    const expectedDueAt = addHours(detectedAt, item.sla.due_after_hours)
    const before = await readQueueItem(item.id)
    expect(before.status).toBe('deferred')
    // Being deferred FROM CREATION resolves due_at through the SAME formula an 'open' item
    // gets in it() 1 above — deferring is never a second, different way to compute it.
    expect(before.due_at?.toISOString()).toBe(expectedDueAt)

    const asOf = addHours(expectedDueAt, 1)

    // `review_queue_item_overdue` (`0302:140-142`) indexes `status IN ('open', 'deferred')` —
    // so a deferred item past its due_at is STILL inside that set. Checked directly against
    // the migration's own predicate, before any job has run, because this is the open defect
    // PD-155 names (carried-forward 34) and this test must NOT assert that it clears.
    const { rows: stillOverdue } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item
        WHERE id = $1 AND status IN ('open', 'deferred') AND due_at IS NOT NULL
          AND due_at < $2::timestamptz`,
      [item.id, asOf],
    )
    expect(
      stillOverdue,
      'a deferred, overdue item is not hidden from review_queue_item_overdue — it is excluded ' +
        'from escalation for a DIFFERENT reason (PD-155), not because the index stops seeing it',
    ).toHaveLength(1)

    // WHERE THE RED COMES FROM (see the file header): the identical throw as it() 1 above.
    // Everything above this line is real, seeded and green today; everything below documents
    // the job's FUTURE correct behaviour and is unreached until P3-T09 lands.
    await withTransaction((tx) => escalateOverdueQueueItems(tx, asOf))

    const after = await readQueueItem(item.id)
    expect(after.status, 'the job EXCLUDES deferred items (PD-155)').toBe('deferred')
    expect(after.escalated_at, 'an excluded item is never stamped escalated_at').toBeNull()
    expect(
      after.due_at?.toISOString(),
      "a deferral does not move due_at, and neither does the job's own run (PD-155's second half)",
    ).toBe(expectedDueAt)
  })

  it('reopens a due deferral in the scheduled pass and escalates from its original due_at exactly once (BD-A14/B31, PD-155)', async () => {
    const item = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: 'PUNCH-QSE-RESUME-1' },
      status: 'deferred',
      deferredUntil: addHours(QUEUE_FIXTURE_DETECTED_AT, 50),
    })
    const notYetOverdue = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: 'PUNCH-QSE-RESUME-2' },
      status: 'deferred',
      dueAt: addHours(QUEUE_FIXTURE_DETECTED_AT, 80),
      deferredUntil: addHours(QUEUE_FIXTURE_DETECTED_AT, 50),
    })
    const originalDueAt = item.dueAt
    const insideWindow = addHours(QUEUE_FIXTURE_DETECTED_AT, 49)
    expect(await withTransaction((tx) => escalateOverdueQueueItems(tx, insideWindow))).toBe(0)
    expect((await readQueueItem(item.id)).status).toBe('deferred')
    expect((await readQueueItem(notYetOverdue.id)).status).toBe('deferred')

    const whenDue = addHours(QUEUE_FIXTURE_DETECTED_AT, 50)
    expect(await withTransaction((tx) => escalateOverdueQueueItems(tx, whenDue))).toBe(1)
    const resumed = await readQueueItem(item.id)
    expect(resumed.status).toBe('escalated')
    expect(resumed.escalated_at?.toISOString()).toBe(whenDue)
    expect(resumed.due_at?.toISOString()).toBe(originalDueAt)
    const reopened = await readQueueItem(notYetOverdue.id)
    expect(reopened.status).toBe('open')
    expect(reopened.escalated_at).toBeNull()
    expect(reopened.due_at?.toISOString()).toBe(addHours(QUEUE_FIXTURE_DETECTED_AT, 80))
    expect(await withTransaction((tx) => escalateOverdueQueueItems(tx, whenDue))).toBe(0)
  })
})
