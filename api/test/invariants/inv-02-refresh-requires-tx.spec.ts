import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type pg from 'pg'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  refreshRosteringProjection,
  type RefreshScope,
} from '../../src/operations/rostering/index.js'
import { withTransaction, type Tx } from '../../src/platform/db/tx.js'
import {
  MAY,
  MAY_PH_BLOCK,
  requiredSecondsOf,
  rosterSecondsOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedPatternDays,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type DaySpec,
} from '../fixtures/p2/index.js'
import { appRolePool, ownerPool } from '../setup.js'

/**
 * INV-2, mechanism 2 — «the refresh runs inside the caller's transaction».
 *
 * gate.md §2, the row this file is named in:
 *
 *   > `refresh_rostering_projection()` called without a transaction handle throws
 *   > `TransactionRequired`; inside a transaction it replaces rows atomically; a
 *   > concurrent reader inside another transaction never sees a half-refreshed month
 *
 * The corpus failure underneath it is the one migration 0201's header names: المطلوب was
 * PERSISTED by the previous vendor while a single Phosphate pattern ranges 168–204 hours
 * across one year (FR-ROS-3b, case B3). A stored number the roster can move underneath is
 * wrong for exactly as long as nobody looks at it, and payroll looked once a month.
 *
 * PRD §3.2.3 answers that with THREE mechanisms and this file owns the second. Mechanism 1
 * — no write path, the `rostering_projection_refresh_guard` trigger in 0201,
 * `inv-02-no-write-path.spec.ts` — is the load-bearing one, but it says nothing about WHEN
 * the refresh runs. Mechanism 2 does: phase 5's payroll run calls the refresh before
 * reading, inside its own snapshot, and that is what makes a stale المطلوب unable to reach
 * money. **A refresh that quietly opened its own transaction would satisfy every test of
 * mechanism 1 and defeat this one** — the trigger would still fire, the guard setting would
 * still be set, the row would still be written by the only function permitted to write it,
 * and phase 5 would still be reading a number computed outside the snapshot it is about to
 * pay from. So the cases below are, in order: it REFUSES with no handle and writes nothing
 * while refusing; inside `withTransaction()` it writes the month and a rollback takes the
 * month with it; a reader on a SECOND, REAL connection in its own transaction sees the old
 * month whole and never a mixture of the two; and one (contract, period) is ONE statement,
 * so the two quantities can never be issued apart.
 *
 * The reader runs at READ COMMITTED on purpose. That is the isolation level that WOULD
 * expose a refresh which committed on a connection of its own: every statement re-snapshots,
 * so a half-committed replacement becomes visible the instant it lands. REPEATABLE READ
 * would hide exactly that defect behind the reader's own snapshot and let it pass.
 *
 * Red until P2-T09. `operations/rostering/index.ts` declares the signature today and its
 * body is `notImplemented('refreshRosteringProjection', 'P2-T09', …)`, which throws a bare
 * `Error` — so the first case below fails on «not a DomainError» and the rest fail on the
 * throw itself. Compiling and failing is the point (the module header's own standard:
 * «every one red, none of them red because it fails to compile»).
 */

// ------------------------------------------------------------------ the world

/** ISO weekday of the rest day. May 2026 opens ON a Friday, so there are five of them. */
const FRIDAY = 5

/** The month the corpus's whole PH story lives in (`fixtures/p2`: `MAY`). */
const PERIOD = MAY

/**
 * The shape of the month, from the fixture builder and pinned by the first case below.
 *
 * May 2026 has 31 days. Fridays — 1, 8, 15, 22, 29 — are rest, leaving 26 days the pattern
 * demands something on. `MAY_PH_BLOCK` is the corpus's contiguous six-day run, 2026-05-25 →
 * 2026-05-30; the 29th of it is a Friday and STAYS REST (PD-66), so five of those six days
 * convert, leaving **21 work days and 5 public-holiday days**.
 *
 * At twelve hours a day that is المطلوب = 21 × 12 h = 252 h = 907,200 s and `roster_seconds`
 * = 26 × 12 h = 312 h = 1,123,200 s — public holidays included at the day's own pattern
 * hours (PRD-INV-22). At eight hours the same shape gives 168 h and 208 h.
 */
const TWELVE_HOUR_REQUIRED_SECONDS = 907_200
const TWELVE_HOUR_ROSTER_SECONDS = 1_123_200
const EIGHT_HOUR_REQUIRED_SECONDS = 604_800
const EIGHT_HOUR_ROSTER_SECONDS = 748_800

const TWELVE_HOUR_MONTH = {
  required: TWELVE_HOUR_REQUIRED_SECONDS,
  roster: TWELVE_HOUR_ROSTER_SECONDS,
} as const

const EIGHT_HOUR_MONTH = {
  required: EIGHT_HOUR_REQUIRED_SECONDS,
  roster: EIGHT_HOUR_ROSTER_SECONDS,
} as const

/**
 * The two ways a month can be HALF written: the new المطلوب beside the old PH-inclusive
 * figure, or the reverse. Neither is a state the reader may ever observe, and naming both
 * is what makes the failure say WHICH half arrived rather than «not equal».
 */
const HALF_WRITTEN_MONTHS = [
  { required: EIGHT_HOUR_REQUIRED_SECONDS, roster: TWELVE_HOUR_ROSTER_SECONDS },
  { required: TWELVE_HOUR_REQUIRED_SECONDS, roster: EIGHT_HOUR_ROSTER_SECONDS },
] as const

/**
 * A statement that WRITES the projection table. The table has to be the TARGET of the
 * write, not merely mentioned, so a read that joins it and a `SELECT … FOR UPDATE OF
 * rostering_projection` are not miscounted as writes.
 */
const WRITES_THE_PROJECTION =
  /\b(?:insert\s+into|update|merge\s+into)\s+(?:only\s+)?(?:public\s*\.\s*)?"?rostering_projection"?\b/i

type ProjectionPair = { required: number; roster: number }

/** Thrown to roll a transaction back on purpose. Never a real failure. */
class RolledBackOnPurpose extends Error {
  constructor() {
    super('rolled back on purpose')
    this.name = 'RolledBackOnPurpose'
  }
}

/** Runs `attempt` and hands back what it threw — or a stand-in saying it did not throw. */
async function refusalOf(attempt: () => Promise<unknown>): Promise<unknown> {
  try {
    const resolved = await attempt()
    return new Error(`it RESOLVED with ${String(resolved)} instead of refusing`)
  } catch (error) {
    return error
  }
}

function statementTextOf(first: unknown): string {
  if (typeof first === 'string') return first
  if (first !== null && typeof first === 'object' && 'text' in first) {
    const text = (first as { text?: unknown }).text
    if (typeof text === 'string') return text
  }
  return ''
}

describe("INV-2 mechanism 2 · the refresh runs inside the caller's transaction", () => {
  let contractId: string
  let patternId: string
  let twelveHourMay: DaySpec[]
  let eightHourMay: DaySpec[]
  let scope: RefreshScope

  /**
   * An org, a pattern with a month of days, a contract and an open-ended segment — the whole
   * world these cases need. Built in `beforeEach` because truncation is per TEST
   * (`api/test/setup.ts`), not per file.
   */
  beforeEach(async () => {
    const contract = await seedContractFixture()
    const shifts = await seedShiftTypesFixture()

    twelveHourMay = weekdayMonth(PERIOD, {
      hours: 12,
      restWeekdays: [FRIDAY],
      publicHolidays: MAY_PH_BLOCK,
      shiftTypeId: shifts.dailyId,
    })
    eightHourMay = weekdayMonth(PERIOD, {
      hours: 8,
      restWeekdays: [FRIDAY],
      publicHolidays: MAY_PH_BLOCK,
      shiftTypeId: shifts.dailyId,
    })

    const pattern = await seedPatternFixture({
      siteId: contract.siteId,
      departmentId: contract.departmentId,
      code: 'KK',
      days: twelveHourMay,
    })

    // `valid_to` defaults to NULL — the OPEN-ENDED segment the customer said is the normal
    // case, «يضل ماشي عليه لحد ما أجي أغيّره».
    await seedAssignmentFixture({
      employmentContractId: contract.id,
      rosterPatternId: pattern.id,
    })

    contractId = contract.id
    patternId = pattern.id
    scope = { contractIds: [contract.id], periods: [PERIOD] }
  })

  /** The `payroll` face of the one (contract, period) under test, read on `client`. */
  async function readMonth(client: pg.Pool | pg.PoolClient): Promise<ProjectionPair[]> {
    const { rows } = await client.query<{ required_seconds: number; roster_seconds: number }>(
      `SELECT required_seconds, roster_seconds
         FROM rostering_projection
        WHERE employment_contract_id = $1
          AND period::text = $2
          AND face = 'payroll'`,
      [contractId, PERIOD],
    )
    return rows.map((row) => ({ required: row.required_seconds, roster: row.roster_seconds }))
  }

  /** Every projection row this contract has, across every period and face. */
  async function countRows(): Promise<number> {
    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM rostering_projection
        WHERE employment_contract_id = $1`,
      [contractId],
    )
    return Number(rows[0]?.count ?? '0')
  }

  it('the month these cases are argued over: 21 work days, 5 public-holiday days, 5 Fridays', () => {
    // Pins the world to the arithmetic the constants above spell out. Without this, every
    // number below is only as true as `weekdayMonth()` happens to be on the day it runs, and
    // a change there would move the expectations silently instead of failing here.
    expect(twelveHourMay.length, 'May 2026 has 31 days').toBe(31)
    expect(
      twelveHourMay.filter((day) => day.day_kind === 'rest').map((day) => day.date),
      'the five Fridays of May 2026 — the 1st is itself a Friday',
    ).toEqual(['2026-05-01', '2026-05-08', '2026-05-15', '2026-05-22', '2026-05-29'])
    expect(
      twelveHourMay.filter((day) => day.day_kind === 'public_holiday').map((day) => day.date),
      "five of the corpus's six-day block convert; the 29th is a Friday and stays rest (PD-66)",
    ).toEqual(['2026-05-25', '2026-05-26', '2026-05-27', '2026-05-28', '2026-05-30'])
    expect(
      twelveHourMay.filter((day) => day.day_kind === 'work').length,
      'المطلوب is owed on 21 of the 31 days',
    ).toBe(21)

    expect(requiredSecondsOf(twelveHourMay), '21 × 12 h').toBe(TWELVE_HOUR_REQUIRED_SECONDS)
    expect(rosterSecondsOf(twelveHourMay), '26 × 12 h — the PH days included').toBe(
      TWELVE_HOUR_ROSTER_SECONDS,
    )
    expect(requiredSecondsOf(eightHourMay), '21 × 8 h').toBe(EIGHT_HOUR_REQUIRED_SECONDS)
    expect(rosterSecondsOf(eightHourMay), '26 × 8 h — the PH days included').toBe(
      EIGHT_HOUR_ROSTER_SECONDS,
    )

    // The before and after months must differ in BOTH quantities, or the atomicity case
    // below could not tell a coherent old row from a half-written new one.
    expect(
      new Set<number>([
        TWELVE_HOUR_MONTH.required,
        TWELVE_HOUR_MONTH.roster,
        EIGHT_HOUR_MONTH.required,
        EIGHT_HOUR_MONTH.roster,
      ]).size,
      'all four quantities must be distinct, or a half-written month would be indistinguishable ' +
        'from a whole one in the atomicity case below',
    ).toBe(4)
  })

  describe('called without a transaction handle', () => {
    // Both nullish handles, because a guard written as `if (tx === undefined)` lets `null`
    // straight through and every caller that forgot the handle reaches the table anyway.
    const NO_HANDLE: ReadonlyArray<[label: string, handle: Tx]> = [
      ['undefined', undefined as unknown as Tx],
      ['null', null as unknown as Tx],
    ]

    it.each(NO_HANDLE)('refuses with TransactionRequired when the handle is %s', async (_label, handle) => {
      const failure = await refusalOf(() => refreshRosteringProjection(handle, scope))

      expect(
        failure,
        'the refusal is a DomainError, not the bare Error requireTx() throws — a 500 has to ' +
          'reach the envelope as a code an operator can search for, exactly like MissingScopeContext',
      ).toBeInstanceOf(DomainError)
      expect(
        failure,
        'gate.md §2: called without a transaction handle it throws TransactionRequired',
      ).toMatchObject({
        code: DOMAIN_ERROR_CODES.TransactionRequired,
        status: 500,
      })
    })

    it('writes nothing while refusing — it does not open a transaction of its own', async () => {
      const failure = await refusalOf(() =>
        refreshRosteringProjection(undefined as unknown as Tx, scope),
      )

      // Asserted here too, and not only in the case above: without it «wrote nothing» is
      // satisfied by a refresh that quietly did nothing at all, which is the same green.
      expect(
        failure,
        'it has to have REFUSED — a silent no-op writes nothing too, and that is not the claim',
      ).toBeInstanceOf(DomainError)

      // The whole of mechanism 2 in one assertion. A refresh that answered «no transaction?
      // then I will open one» would still be the only writer of this table, would still trip
      // no trigger and would still pass inv-02-no-write-path.spec.ts — and phase 5 would be
      // paying from a المطلوب computed outside the snapshot it is paying from.
      expect(
        await countRows(),
        'refusing means writing NOTHING: a refresh that opened its own transaction satisfies ' +
          'mechanism 1 completely and defeats mechanism 2 entirely',
      ).toBe(0)
    })
  })

  it('inside withTransaction() it writes the month, and the row carries both quantities', async () => {
    const written = await withTransaction((tx) => refreshRosteringProjection(tx, scope))

    expect(written, 'the refresh reports the rows it wrote, and it wrote some').toBeGreaterThan(0)

    const rows = await readMonth(ownerPool())
    expect(rows.length, 'the committed transaction leaves exactly one payroll-face row').toBe(1)
    expect(
      rows[0],
      'المطلوب excludes the five PH days; roster_seconds includes them at the pattern hours',
    ).toEqual(TWELVE_HOUR_MONTH)
  })

  it('a rollback of that transaction leaves NO rows behind', async () => {
    let rowsInsideTheTransaction = -1

    await expect(
      withTransaction(async (tx) => {
        await refreshRosteringProjection(tx, scope)
        const { rows } = await tx.query<{ count: string }>(
          `SELECT count(*)::text AS count
             FROM rostering_projection
            WHERE employment_contract_id = $1`,
          [contractId],
        )
        rowsInsideTheTransaction = Number(rows[0]?.count ?? '0')
        throw new RolledBackOnPurpose()
      }),
      'only RolledBackOnPurpose may escape — anything else is the refresh failing for its own reason',
    ).rejects.toBeInstanceOf(RolledBackOnPurpose)

    // The floor. Without it, «no rows after the rollback» goes on passing forever the day
    // the refresh stops writing anything at all.
    expect(
      rowsInsideTheTransaction,
      'the refresh must actually have written inside the transaction, or the rollback below ' +
        'proves nothing whatever',
    ).toBeGreaterThan(0)

    expect(
      await countRows(),
      "the caller's rollback takes the projection with it — the refresh has no connection of its own",
    ).toBe(0)
  })

  it('replaces the month atomically — a reader on a second connection sees the old month, never a mixture', async () => {
    // One committed refresh to put the OLD month on disk.
    await withTransaction((tx) => refreshRosteringProjection(tx, scope))
    expect(
      await readMonth(ownerPool()),
      'the old month has to be on disk before a replacement of it can be watched',
    ).toEqual([TWELVE_HOUR_MONTH])

    // Move the whole month from twelve-hour days to eight-hour days, so the replacement
    // changes BOTH quantities and a half-written row would be unmistakable.
    await seedPatternDays(patternId, eightHourMay)

    // A SECOND, REAL connection — the application role's own pool, not the writer's — inside
    // its own transaction. Nothing here is simulated.
    const reader = appRolePool()
    const readerClient = await reader.connect()
    const observations: ProjectionPair[][] = []
    try {
      // READ COMMITTED (the default) on purpose: every statement re-snapshots, so a refresh
      // that committed on a connection of its own would become visible here mid-replacement.
      await readerClient.query('BEGIN')
      await withTransaction(async (tx) => {
        await refreshRosteringProjection(tx, scope)
        // The writer's transaction is DELIBERATELY still open across both of these reads.
        observations.push(await readMonth(readerClient))
        observations.push(await readMonth(readerClient))
      })
      await readerClient.query('COMMIT')
    } finally {
      readerClient.release()
      await reader.end()
    }

    expect(
      observations.length,
      'the reader must have looked at least twice while the writer was open',
    ).toBeGreaterThanOrEqual(2)
    for (const [index, rows] of observations.entries()) {
      expect(
        rows.length,
        `observation ${index}: no row missing — the month is REPLACED, never removed and re-added`,
      ).toBe(1)
      expect(
        HALF_WRITTEN_MONTHS,
        `observation ${index}: the reader saw one quantity from the new month beside the other ` +
          'from the old — المطلوب and roster_seconds were written apart',
      ).not.toContainEqual(rows[0])
      expect(
        rows[0],
        `observation ${index}: while the writer's transaction is open the reader sees the OLD ` +
          'month, whole',
      ).toEqual(TWELVE_HOUR_MONTH)
    }

    expect(
      await readMonth(ownerPool()),
      'and once the writer commits, the new month is there whole — without this the reads ' +
        'above would prove only that the refresh never ran',
    ).toEqual([EIGHT_HOUR_MONTH])
  })

  it('writes one (contract, period) in ONE statement, so the two quantities cannot be issued apart', async () => {
    // The property, not the SQL text: count the statements the refresh issues AGAINST the
    // projection table on the transaction it was handed. One (contract, period) is one
    // set-oriented write (tasks.md P2-T09), so there is no instant between المطلوب landing
    // and roster_seconds landing for anything — a reader, a trigger, a crash — to fall into.
    const projectionWrites: string[] = []
    let firstRefreshWrites = -1
    let secondRefreshWrites = -1

    await withTransaction(async (tx) => {
      const original = tx.query as unknown as (...args: unknown[]) => unknown
      const instrumented = (...args: unknown[]): unknown => {
        const text = statementTextOf(args[0])
        if (WRITES_THE_PROJECTION.test(text)) projectionWrites.push(text)
        return original.apply(tx, args)
      }
      // `original` is `pg.Client.prototype.query`; putting it back as an own property below
      // is behaviourally identical and survives the client going back to the pool.
      ;(tx as unknown as { query: unknown }).query = instrumented
      try {
        await refreshRosteringProjection(tx, scope)
        firstRefreshWrites = projectionWrites.length

        // The positive control, fed to the counter as a REAL second write. The month is
        // changed on the owner connection — committed, so this open READ COMMITTED
        // transaction sees it on its next statement — and refreshed again, which it must
        // write. A counter stuck on one, or on the first call, fails here.
        await seedPatternDays(patternId, eightHourMay)
        await refreshRosteringProjection(tx, scope)
        secondRefreshWrites = projectionWrites.length - firstRefreshWrites
      } finally {
        ;(tx as unknown as { query: unknown }).query = original
      }
    })

    // The floor: a refresh whose statements never reach the client it was handed is running
    // somewhere else, and a counter that stays at zero would report that as «one statement».
    expect(
      firstRefreshWrites,
      'the refresh must issue its write on the transaction handed to it — zero statements here ' +
        'means it found a connection of its own',
    ).toBeGreaterThan(0)
    expect(
      firstRefreshWrites,
      'one (contract, period) is ONE statement: المطلوب and roster_seconds are written together ' +
        'or not at all',
    ).toBe(1)
    expect(
      secondRefreshWrites,
      'the second refresh is one statement too — the count is a property of the refresh, not of ' +
        'the first call',
    ).toBe(1)
    expect(
      projectionWrites.length,
      'positive control: two refreshes really do reach the counter as TWO statements, so the ' +
        'assertions above are not a detector stuck on one',
    ).toBe(2)

    expect(
      await readMonth(ownerPool()),
      'and the second statement is the one that stands — the control changed the month and the ' +
        'refresh replaced it',
    ).toEqual([EIGHT_HOUR_MONTH])
  })
})
