import {
  OPEN_REVIEW_KINDS,
  QUEUE_KIND_LIFECYCLE,
  QUEUE_KINDS,
  RESOLUTION_KINDS_BY_QUEUE_KIND,
  subjectRefKeysFor,
  type MeasuredQueueKind,
} from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { raiseQueueItems } from '../../../src/operations/attendance/cleaning/review-queue-writer.js'
import {
  closeClearedQueueItems,
  missingQueueRechecks,
  queueRecheckFor,
  recheckQueueItems,
  registerQueueRechecks,
  type QueueRecheck,
} from '../../../src/operations/attendance/index.js'
import { inTransaction } from '../../../src/platform/db/tx.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * The shared auto-close module (`queues/auto-close.ts`) and its classification table
 * (`QUEUE_KIND_LIFECYCLE`, contracts). Pinned:
 *   1. every measured kind has a real re-check once the app has booted — no placeholder;
 *   2. `condition_cleared` is the system's alone: no person may resolve with it;
 *   3. the closer writes the closure + one audit row, closes deferred items, leaves resolved
 *      ones alone, and refuses a decision kind;
 *   4. `raiseQueueItems` refuses a dormant kind;
 *   5. `recheckQueueItems` hands the registered re-check only unresolved items of its kind
 *      (never a migrated legacy finding) and closes exactly what it returns;
 *   6. a re-check that throws costs only its own batch;
 *   7. a raise re-hitting an item the sweep holds waits, and raises afresh once it is closed.
 */

const NO_SLA = () => ({ dueAfterHours: null, escalatesToRoleId: null, blocksClose: false, queueSlaRuleId: null })

describe('queue auto-close — the shared closer and the re-check registry', () => {
  let app: TestApp
  let legalEntityId: string

  beforeAll(async () => {
    app = await createTestApp()
    legalEntityId = await defaultLegalEntityId()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    await ownerPool().query(`DELETE FROM review_queue_item WHERE subject_ref::text LIKE '%AUTOCLOSE%'`)
  })

  async function raise(id: string): Promise<string> {
    await inTransaction((tx) =>
      raiseQueueItems(
        tx,
        [{ kind: 'unpaired_punch', subjectRef: { punch_event_id: id }, evidence: {}, legalEntityId }],
        NO_SLA,
      ),
    )
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE subject_ref->>'punch_event_id' = $1`,
      [id],
    )
    return rows[0]!.id
  }

  async function row(id: string) {
    const { rows } = await ownerPool().query<{
      status: string
      resolution_kind: string | null
      resolution_note: string | null
      resolved_by: string | null
    }>(`SELECT status, resolution_kind, resolution_note, resolved_by FROM review_queue_item WHERE id = $1`, [id])
    return rows[0]!
  }

  it('every measured kind has a real re-check registered once the app has booted', () => {
    expect(missingQueueRechecks()).toEqual([])
  })

  it('classifies every queue kind, and condition_cleared is admissible to no person', () => {
    expect(Object.keys(QUEUE_KIND_LIFECYCLE).toSorted()).toEqual([...QUEUE_KINDS].toSorted())
    for (const kind of QUEUE_KINDS) {
      expect(RESOLUTION_KINDS_BY_QUEUE_KIND[kind] as readonly string[], kind).not.toContain('condition_cleared')
    }
  })

  it('a person resolving with condition_cleared is 422', async () => {
    const id = await raise('AUTOCLOSE-HUMAN')
    const { agent } = await app.asStaff()
    const response = await agent.post(`/api/review-queue/${id}/resolve`).send({ resolution_kind: 'condition_cleared' })
    expect(response.status, response.text).toBe(422)
    expect((await row(id)).status).toBe('open')
  })

  it('closes open and deferred items as the system with an audit row, and leaves a resolved one alone', async () => {
    const open = await raise('AUTOCLOSE-OPEN')
    const deferred = await raise('AUTOCLOSE-DEFERRED')
    const resolved = await raise('AUTOCLOSE-RESOLVED')
    const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'QDEFER' })
    await ownerPool().query(
      `UPDATE review_queue_item SET status = 'deferred', deferred_until = now() + interval '1 day', defer_reason_code_id = $2 WHERE id = $1`,
      [deferred, reasonCodeId],
    )
    await ownerPool().query(
      `UPDATE review_queue_item SET status = 'resolved', resolution_kind = 'discarded', resolved_by = 'someone', resolved_at = now() WHERE id = $1`,
      [resolved],
    )

    const closed = await inTransaction((tx) =>
      closeClearedQueueItems(tx, 'unpaired_punch', [
        { id: open, note: 'زال السبب' },
        { id: deferred, note: 'زال السبب' },
        { id: resolved, note: 'زال السبب' },
      ]),
    )
    expect(closed.toSorted()).toEqual([open, deferred].toSorted())
    for (const id of [open, deferred]) {
      expect(await row(id)).toEqual({
        status: 'resolved',
        resolution_kind: 'condition_cleared',
        resolution_note: 'زال السبب',
        resolved_by: 'system',
      })
    }
    expect((await row(resolved)).resolution_kind, 'a person’s resolution wins').toBe('discarded')

    const audit = await ownerPool().query<{ entity_id: string; actor_id: string }>(
      `SELECT entity_id, actor_id FROM audit_event WHERE entity_type = 'review_queue_item' AND entity_id = ANY($1)`,
      [[open, deferred, resolved]],
    )
    expect(audit.rows.map((r) => [r.entity_id, r.actor_id]).toSorted()).toEqual(
      [[open, 'system'], [deferred, 'system']].toSorted(),
    )
  })

  it('refuses to close a decision kind', async () => {
    await expect(
      inTransaction((tx) => closeClearedQueueItems(tx, 'midnight_ph_choice', [{ id: 'x', note: 'x' }])),
    ).rejects.toThrow(/decision kind/)
  })

  it('raiseQueueItems refuses a dormant kind', async () => {
    await expect(
      inTransaction((tx) =>
        raiseQueueItems(
          tx,
          [{ kind: 'punch_state_breach', subjectRef: { punch_event_id: 'AUTOCLOSE-DORMANT' }, evidence: {}, legalEntityId }],
          NO_SLA,
        ),
      ),
    ).rejects.toThrow(/dormant/)
  })

  it('every kind the opening-balance cutover may carry over is raisable (none is dormant)', async () => {
    for (const kind of OPEN_REVIEW_KINDS) {
      expect(QUEUE_KIND_LIFECYCLE[kind].lifecycle, kind).not.toBe('dormant')
      const subjectRef = Object.fromEntries(subjectRefKeysFor(kind).map((key) => [key, `AUTOCLOSE-MIG-${kind}`]))
      expect(
        await inTransaction((tx) =>
          raiseQueueItems(tx, [{ kind, subjectRef: subjectRef as never, evidence: { plan_id: 'PLAN-X' }, legalEntityId }], NO_SLA),
        ),
        kind,
      ).toBe(1)
    }
  })

  it('recheckQueueItems hands the re-check only unresolved, re-checkable items of its kind and closes exactly what it returns', async () => {
    const kind: MeasuredQueueKind = 'unpaired_punch'
    const keep = await raise('AUTOCLOSE-KEEP')
    const clear = await raise('AUTOCLOSE-CLEAR')
    const resolved = await raise('AUTOCLOSE-ALREADY')
    await ownerPool().query(
      `UPDATE review_queue_item SET status = 'resolved', resolution_kind = 'discarded', resolved_by = 'someone', resolved_at = now() WHERE id = $1`,
      [resolved],
    )
    // A legacy finding carried over by the opening-balance cutover is never re-checked.
    const migrated = await raise('AUTOCLOSE-MIGRATED')
    await ownerPool().query(`UPDATE review_queue_item SET evidence = '{"plan_id":"PLAN-X"}' WHERE id = $1`, [migrated])
    // Another kind's item is not this re-check's business.
    await inTransaction((tx) =>
      raiseQueueItems(tx, [{ kind: 'orphan_out', subjectRef: { punch_event_id: 'AUTOCLOSE-OTHER' }, evidence: {}, legalEntityId }], NO_SLA),
    )
    const seen: string[] = []
    const fake: QueueRecheck = async (items) => {
      seen.push(...items.map((item) => item.id))
      return items.filter((item) => item.id === clear).map((item) => ({ id: item.id, note: 'تم القياس' }))
    }
    const real = queueRecheckFor(kind)!
    registerQueueRechecks('attendance', { ...attendanceRechecksWith(kind, fake) })
    try {
      expect(await recheckQueueItems({ kinds: [kind], legalEntityId, batchSize: 1 })).toBe(1)
    } finally {
      registerQueueRechecks('attendance', { ...attendanceRechecksWith(kind, real) })
    }
    expect(seen.toSorted()).toEqual([keep, clear].toSorted())
    expect((await row(clear)).status).toBe('resolved')
    expect((await row(keep)).status).toBe('open')
    expect((await row(migrated)).status).toBe('open')
  })

  it('a re-check that throws costs only its own batch: later batches and other kinds still close', async () => {
    const first = await raise('AUTOCLOSE-ISO-1')
    const second = await raise('AUTOCLOSE-ISO-2')
    await inTransaction((tx) =>
      raiseQueueItems(tx, [{ kind: 'orphan_out', subjectRef: { punch_event_id: 'AUTOCLOSE-ISO-3' }, evidence: {}, legalEntityId }], NO_SLA),
    )
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE subject_ref->>'punch_event_id' = 'AUTOCLOSE-ISO-3'`,
    )
    const other = rows[0]!.id
    // The poisoned batch fails on a real statement, aborting what it ran in.
    const poisoned: QueueRecheck = async (items, tx) => {
      if (items.some((item) => item.id === first)) await tx.query('SELECT 1/0')
      return items.map((item) => ({ id: item.id, note: 'تم القياس' }))
    }
    const clearsAll: QueueRecheck = async (items) => items.map((item) => ({ id: item.id, note: 'تم القياس' }))
    const realUnpaired = queueRecheckFor('unpaired_punch')!
    const realOrphan = queueRecheckFor('orphan_out')!
    registerQueueRechecks('attendance', {
      ...attendanceRechecksWith('unpaired_punch', poisoned),
      orphan_out: clearsAll,
    })
    try {
      expect(
        await recheckQueueItems({ kinds: ['unpaired_punch', 'orphan_out'], legalEntityId, batchSize: 1 }),
      ).toBe(2)
    } finally {
      registerQueueRechecks('attendance', {
        ...attendanceRechecksWith('unpaired_punch', realUnpaired),
        orphan_out: realOrphan,
      })
    }
    expect((await row(first)).status, 'the failed batch leaves its item open').toBe('open')
    expect((await row(second)).status).toBe('resolved')
    expect((await row(other)).status).toBe('resolved')
  })

  it('a raise that re-hits an item the sweep holds waits for it, and raises afresh once the sweep has closed it', async () => {
    const held = await raise('AUTOCLOSE-RACE')
    const sweep = await ownerPool().connect()
    try {
      await sweep.query('BEGIN')
      await sweep.query(`SELECT id FROM review_queue_item WHERE id = $1 FOR UPDATE`, [held])
      let settled = false
      const raising = inTransaction((tx) =>
        raiseQueueItems(
          tx,
          [{ kind: 'unpaired_punch', subjectRef: { punch_event_id: 'AUTOCLOSE-RACE' }, evidence: { again: true }, legalEntityId }],
          NO_SLA,
        ),
      ).finally(() => {
        settled = true
      })
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(settled, 'the raise waits on the held row').toBe(false)
      await sweep.query(
        `UPDATE review_queue_item SET status = 'resolved', resolution_kind = 'condition_cleared',
                resolution_note = 'زال السبب', resolved_by = 'system', resolved_at = now()
          WHERE id = $1`,
        [held],
      )
      await sweep.query('COMMIT')
      expect(await raising).toBe(1)
    } finally {
      sweep.release()
    }
    const { rows } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM review_queue_item WHERE subject_ref->>'punch_event_id' = 'AUTOCLOSE-RACE' ORDER BY detected_at, id`,
    )
    expect(rows.map((r) => r.status)).toEqual(['resolved', 'open'])
  })

  it('a re-hit on an open subject still writes nothing, and duplicate subjects in one call raise once', async () => {
    const id = await raise('AUTOCLOSE-DUP')
    const { rows: before } = await ownerPool().query<{ updated_at: Date }>(`SELECT updated_at FROM review_queue_item WHERE id = $1`, [id])
    const item = { kind: 'unpaired_punch' as const, subjectRef: { punch_event_id: 'AUTOCLOSE-DUP' }, evidence: {}, legalEntityId }
    const fresh = { kind: 'unpaired_punch' as const, subjectRef: { punch_event_id: 'AUTOCLOSE-DUP-2' }, evidence: {}, legalEntityId }
    expect(await inTransaction((tx) => raiseQueueItems(tx, [item, fresh, fresh], NO_SLA))).toBe(1)
    const { rows: after } = await ownerPool().query<{ updated_at: Date }>(`SELECT updated_at FROM review_queue_item WHERE id = $1`, [id])
    expect(after[0]!.updated_at).toEqual(before[0]!.updated_at)
  })
})

/** The attendance owner's current registrations with one kind swapped. */
function attendanceRechecksWith(kind: MeasuredQueueKind<'attendance'>, recheck: QueueRecheck) {
  const kinds = Object.entries(QUEUE_KIND_LIFECYCLE)
    .filter(([, entry]) => entry.lifecycle === 'measured' && entry.owner === 'attendance')
    .map(([name]) => name as MeasuredQueueKind<'attendance'>)
  return Object.fromEntries(
    kinds.map((name) => [name, name === kind ? recheck : queueRecheckFor(name)!]),
  ) as { [K in MeasuredQueueKind<'attendance'>]: QueueRecheck }
}
