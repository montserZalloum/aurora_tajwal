import { beforeEach, describe, expect, it } from 'vitest'
import {
  REFRESH_CONSUMERS,
  markRefreshConsumed,
  outstandingRefreshPairs,
} from '../../../src/operations/rostering/index.js'
import { drainRefreshQueue } from '../../../src/operations/rostering/projections/drain.js'
import { inTransaction, withTransaction } from '../../../src/platform/db/tx.js'
import {
  JULY,
  seedAssignmentFixture,
  seedContractFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'

/**
 * P3-T00a / PD-117 — the refresh queue has more than one reader, and neither hides the
 * other's work.
 *
 * 0205 gave `rostering_projection_refresh_queue` a single `consumed_at`, which was right for
 * the one consumer that existed. Phase 3 is the second: `attendance_record.out_of_roster` is
 * «no work day of this contract's roster covers this date», so it goes stale on exactly the
 * (contract, period) pairs 0201's five enqueue triggers already write. Phase 4's
 * classification is the third.
 *
 * **With one column, whichever module drained first hid the row from the other** — and it
 * hid it silently, because a stale projection and a stale `out_of_roster` fail in completely
 * different places weeks apart. Phase 2's handoff named this before phase 3 opened and left
 * the choice here; `0298` is the answer, and this file is what makes it a fact rather than a
 * design note.
 *
 * The first case is the one that could not pass before this migration existed.
 */
describe('P3-T00a · the refresh queue is drained per consumer', () => {
  let contractId: string

  beforeEach(async () => {
    const contract = await seedContractFixture()
    const shifts = await seedShiftTypesFixture()
    const pattern = await seedPatternFixture({
      siteId: contract.siteId,
      departmentId: contract.departmentId,
      code: 'KK',
      days: weekdayMonth(JULY, { hours: 8, restWeekdays: [5], shiftTypeId: shifts.dailyId }),
    })
    // The assignment's own enqueue trigger fills the queue — nothing here writes it by hand,
    // because «the queue is written by triggers» is half of what is under test.
    await seedAssignmentFixture({
      employmentContractId: contract.id,
      rosterPatternId: pattern.id,
    })
    contractId = contract.id
  })

  async function queueDepth(): Promise<number> {
    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM rostering_projection_refresh_queue
        WHERE employment_contract_id = $1`,
      [contractId],
    )
    return Number(rows[0]?.count ?? '0')
  }

  async function outstandingFor(consumer: string): Promise<number> {
    const rows = await inTransaction((tx) =>
      outstandingRefreshPairs(tx, consumer as never).then((pairs) =>
        pairs.filter((pair) => pair.employment_contract_id === contractId),
      ),
    )
    return rows.length
  }

  it('the assignment trigger enqueued work, and both consumers see all of it', async () => {
    const depth = await queueDepth()
    expect(depth, 'the assignment enqueue trigger wrote nothing — the rest is meaningless').toBeGreaterThan(0)
    expect(await outstandingFor(REFRESH_CONSUMERS.rosteringProjection)).toBe(depth)
    expect(await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster)).toBe(depth)
  })

  it('a projection drain leaves the attendance consumer everything it had', async () => {
    // THE CASE THIS MIGRATION EXISTS FOR. Before 0298 the second assertion would read 0:
    // one `consumed_at`, set by whoever drained first, and the attendance module would go
    // looking for the pairs a flip had just dirtied and find nothing to refresh.
    const depth = await queueDepth()
    await withTransaction((tx) => drainRefreshQueue(tx))

    expect(
      await outstandingFor(REFRESH_CONSUMERS.rosteringProjection),
      'the projection drained and still reports its own pairs outstanding',
    ).toBe(0)
    expect(
      await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster),
      'the projection’s drain consumed the attendance module’s work as well',
    ).toBe(depth)
  })

  it('each consumer’s mark is its own, and a second mark is not new information', async () => {
    const before = await inTransaction((tx) =>
      outstandingRefreshPairs(tx, REFRESH_CONSUMERS.attendanceOutOfRoster),
    )
    await inTransaction((tx) =>
      markRefreshConsumed(tx, REFRESH_CONSUMERS.attendanceOutOfRoster, before),
    )
    expect(await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster)).toBe(0)
    expect(await outstandingFor(REFRESH_CONSUMERS.rosteringProjection)).toBe(await queueDepth())

    // Marking twice at the SAME generation must not raise, and must not move the first
    // `consumed_at` — that timestamp is what somebody debugging a stale number reads (since
    // 0309 the mark is an upsert on `consumed_generation`; an unchanged generation is a no-op).
    const { rows: first } = await ownerPool().query<{ consumed_at: string }>(
      `SELECT min(consumed_at)::text AS consumed_at FROM rostering_refresh_consumption
        WHERE employment_contract_id = $1 AND consumer = $2`,
      [contractId, REFRESH_CONSUMERS.attendanceOutOfRoster],
    )
    await inTransaction((tx) =>
      markRefreshConsumed(tx, REFRESH_CONSUMERS.attendanceOutOfRoster, before),
    )
    const { rows: second } = await ownerPool().query<{ consumed_at: string }>(
      `SELECT min(consumed_at)::text AS consumed_at FROM rostering_refresh_consumption
        WHERE employment_contract_id = $1 AND consumer = $2`,
      [contractId, REFRESH_CONSUMERS.attendanceOutOfRoster],
    )
    expect(second[0]?.consumed_at).toBe(first[0]?.consumed_at)
  })

  it('an unregistered consumer name is refused by the database, not silently empty', async () => {
    // The registry is a foreign key precisely so that a typo is an error at the first drain
    // rather than a consumer that appears to have nothing outstanding forever.
    const pairs = await inTransaction((tx) =>
      outstandingRefreshPairs(tx, REFRESH_CONSUMERS.rosteringProjection),
    )
    await expect(
      inTransaction((tx) => markRefreshConsumed(tx, 'attendance_out_of_rooster' as never, pairs)),
    ).rejects.toThrow()
  })

  it('a rolled-back drain leaves its pairs outstanding for the next attempt', async () => {
    const depth = await queueDepth()
    await expect(
      withTransaction(async (tx) => {
        await drainRefreshQueue(tx)
        throw new Error('the write that dirtied the roster failed after the drain')
      }),
    ).rejects.toThrow()

    expect(
      await outstandingFor(REFRESH_CONSUMERS.rosteringProjection),
      'the mark survived a rollback — it must roll back with the write that caused it',
    ).toBe(depth)
  })

  it('0205’s column is gone, so nothing can read the old single-consumer answer', async () => {
    const { rows } = await ownerPool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'rostering_projection_refresh_queue'`,
    )
    const columns = rows.map((row) => row.column_name)
    expect(columns).not.toContain('consumed_at')
    expect(columns).toContain('reason')
  })
})
