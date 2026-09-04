import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  absenceReductionKey,
  refreshRosteringProjection,
  type RefreshScope,
} from '../../src/operations/rostering/index.js'
import { withTransaction } from '../../src/platform/db/tx.js'
import {
  JULY,
  seedAssignmentFixture,
  seedContractFixture,
  seedPatternDays,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type DaySpec,
} from '../fixtures/p2/index.js'
import { ownerPool } from '../setup.js'

/**
 * INV-2 — the absence reduction is a (contract, PERIOD) fact, and the key says so.
 *
 * FR-ROS-4 / case E10 subtracts a PH-adjacent absence reduction from المطلوب: «168 → 160
 * around the Eid block, so holiday absentees never look short».
 *
 * WHAT THIS FILE USED TO ASSERT, and what changed. `RefreshScope.absenceReductionSeconds`
 * was `Record<employment_contract_id, seconds>` — no period in the key — while the same
 * scope carries `periods: string[]` and 0207's walk emits one row per (contract, period,
 * face) and subtracted that one number from every one of them. A two-period refresh
 * carrying June's eight hours took eight hours off July as well, and off both faces of both
 * months. **Nothing was wrong while `NoAbsences` returned zero for everyone, which is
 * exactly why it survived a whole phase**: every landed assertion passed whichever way the
 * key was shaped. P2-FIX-06 made it a REFUSAL so that phase 3 would meet an error rather
 * than a wrong number, and said in writing that the re-key belonged to phase 3 — the phase
 * that first has a non-zero number to put in one.
 *
 * This is that phase. Migration `0297` re-keys the walk's lookup to
 * `<employment_contract_id>:<period>`, and the five cases below are rewritten around it:
 *
 *   1. the two months are different lengths          — the positive control, unchanged
 *   2. TWO periods, TWO reductions, each on its own  — the case the re-key EXISTS for, and
 *                                                      the one that was unrepresentable
 *   3. one period, one reduction                     — unchanged behaviour, new key
 *   4. an all-zero map over several periods          — still legal (read.ts sends one)
 *   5. a MALFORMED or out-of-scope key is refused    — the refusal, moved rather than deleted
 *
 * Case 5 is why `RefreshScopeInvalid` survives the fix. The old failure mode is now
 * unrepresentable; the NEW one is a caller building the key by hand and getting it wrong,
 * because `->>` on an absent key is NULL, `COALESCE` makes it zero, and the reduction
 * vanishes with no error anywhere — the same silent-wrong-number shape, arriving through the
 * door the fix opened. `absenceReductionKey()` is the one place a key is built.
 */

const PERIOD_A = '2026-06'
const PERIOD_B = JULY
const FRIDAY = 5
const SATURDAY = 6
const HOUR = 3_600

/** June's reduction, if somebody had been absent beside a holiday. */
const JUNE_REDUCTION_SECONDS = 8 * HOUR
/** July's, deliberately DIFFERENT, so a swap between the two months cannot pass. */
const JULY_REDUCTION_SECONDS = 3 * HOUR

/** Runs `attempt` and hands back what it threw — or a stand-in saying it did not throw. */
async function refusalOf(attempt: () => Promise<unknown>): Promise<unknown> {
  try {
    const resolved = await attempt()
    return new Error(`it RESOLVED with ${String(resolved)} instead of refusing`)
  } catch (error) {
    return error
  }
}

describe('INV-2 · an absence reduction belongs to one (contract, period)', () => {
  let contractId: string
  let juneDays: DaySpec[]
  let julyDays: DaySpec[]

  beforeEach(async () => {
    const contract = await seedContractFixture()
    const shifts = await seedShiftTypesFixture()

    juneDays = weekdayMonth(PERIOD_A, {
      hours: 8,
      restWeekdays: [FRIDAY],
      shiftTypeId: shifts.dailyId,
    })
    // July rests Friday AND Saturday, deliberately: two months of the same length would
    // let «June was reduced and July was not» pass on two numbers that were equal anyway.
    julyDays = weekdayMonth(PERIOD_B, {
      hours: 8,
      restWeekdays: [FRIDAY, SATURDAY],
      shiftTypeId: shifts.dailyId,
    })

    const pattern = await seedPatternFixture({
      siteId: contract.siteId,
      departmentId: contract.departmentId,
      code: 'KK',
      days: juneDays,
    })
    await seedPatternDays(pattern.id, julyDays)

    await seedAssignmentFixture({
      employmentContractId: contract.id,
      rosterPatternId: pattern.id,
    })

    contractId = contract.id
  })

  /** `required_seconds` per period, payroll face, for the contract under test. */
  async function requiredByPeriod(): Promise<Record<string, number>> {
    const { rows } = await ownerPool().query<{ period: string; required_seconds: number }>(
      `SELECT period::text AS period, required_seconds
         FROM rostering_projection
        WHERE employment_contract_id = $1 AND face = 'payroll'
        ORDER BY period`,
      [contractId],
    )
    return Object.fromEntries(rows.map((row) => [row.period, row.required_seconds]))
  }

  async function countRows(): Promise<number> {
    const { rows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM rostering_projection WHERE employment_contract_id = $1',
      [contractId],
    )
    return Number(rows[0]?.count ?? '0')
  }

  async function refresh(scope: RefreshScope): Promise<number> {
    return await withTransaction((tx) => refreshRosteringProjection(tx, scope))
  }

  it('the two months these cases are argued over are different lengths', async () => {
    // Without this, «June was reduced and July was not» could be satisfied by two months
    // that were never equal to begin with.
    const juneWork = juneDays.filter((day) => day.day_kind === 'work').length
    const julyWork = julyDays.filter((day) => day.day_kind === 'work').length
    expect(juneWork, 'June 2026 has 26 eight-hour work days — 30 days less 4 Fridays').toBe(26)
    expect(julyWork, 'July 2026 has 22 — 31 days less 5 Fridays and 4 Saturdays').toBe(22)
  })

  it('carries a DIFFERENT reduction for each period in one refresh, and each lands on its own month', async () => {
    // The case the re-key exists for, and the one the old shape could not express at all:
    // one scope, two periods, two different non-zero reductions. Under the old key this
    // could not even be WRITTEN — the map had one slot per contract — and P2-FIX-06 refused
    // the nearest thing that could be.
    const written = await refresh({
      contractIds: [contractId],
      periods: [PERIOD_A, PERIOD_B],
      absenceReductionSeconds: {
        [absenceReductionKey(contractId, PERIOD_A)]: JUNE_REDUCTION_SECONDS,
        [absenceReductionKey(contractId, PERIOD_B)]: JULY_REDUCTION_SECONDS,
      },
    })
    expect(written, 'two periods × two faces').toBe(4)

    const required = await requiredByPeriod()
    expect(required[PERIOD_A], "June's المطلوب is 26 × 8 h less June's own 8 h").toBe(
      26 * 8 * HOUR - JUNE_REDUCTION_SECONDS,
    )
    expect(required[PERIOD_B], "July's المطلوب is 22 × 8 h less July's own 3 h").toBe(
      22 * 8 * HOUR - JULY_REDUCTION_SECONDS,
    )
    // The two reductions are different numbers ON PURPOSE: with equal ones, a walk that
    // applied June's to both months would produce exactly this pair of totals and pass.
    expect(JUNE_REDUCTION_SECONDS).not.toBe(JULY_REDUCTION_SECONDS)
  })

  it('a reduction for ONE period comes off that month and leaves the other alone', async () => {
    const written = await refresh({
      contractIds: [contractId],
      periods: [PERIOD_A, PERIOD_B],
      absenceReductionSeconds: {
        [absenceReductionKey(contractId, PERIOD_A)]: JUNE_REDUCTION_SECONDS,
      },
    })
    expect(written).toBe(4)

    const required = await requiredByPeriod()
    expect(required[PERIOD_A]).toBe(26 * 8 * HOUR - JUNE_REDUCTION_SECONDS)
    expect(
      required[PERIOD_B],
      "July has no key in the map and must be untouched — this is the assertion the old " +
        'contract-keyed map could not satisfy',
    ).toBe(22 * 8 * HOUR)
  })

  it('an all-zero map over several periods is still legal — read.ts and the drain both send one', async () => {
    // `absenceReductionsFor(NoAbsences, …)` returns one entry per (contract, period), valued
    // zero. A guard that keyed on the map being non-EMPTY rather than non-ZERO would refuse
    // every interactive read in the system.
    const written = await refresh({
      contractIds: [contractId],
      periods: [PERIOD_A, PERIOD_B],
      absenceReductionSeconds: {
        [absenceReductionKey(contractId, PERIOD_A)]: 0,
        [absenceReductionKey(contractId, PERIOD_B)]: 0,
      },
    })

    expect(written, 'two periods × two faces').toBe(4)
    const required = await requiredByPeriod()
    expect(required[PERIOD_A]).toBe(26 * 8 * HOUR)
    expect(required[PERIOD_B]).toBe(22 * 8 * HOUR)
  })

  it('several periods with no map at all is legal — that is the drain path', async () => {
    const written = await refresh({ contractIds: [contractId], periods: [PERIOD_A, PERIOD_B] })
    expect(written).toBe(4)
  })

  it('refuses a key that is not <contract>:<period>, and writes nothing while refusing', async () => {
    // The old shape's key, sent to the new walk. It would find nothing, COALESCE to zero,
    // and the reduction would silently not apply — which is the failure this guard exists
    // to make loud. `absenceReductionKey()` is the one place a key should be built.
    const refusal = await refusalOf(() =>
      refresh({
        contractIds: [contractId],
        periods: [PERIOD_A],
        absenceReductionSeconds: { [contractId]: JUNE_REDUCTION_SECONDS },
      }),
    )

    expect(refusal, 'a contract-only key was accepted').toBeInstanceOf(DomainError)
    expect((refusal as DomainError).code).toBe(DOMAIN_ERROR_CODES.RefreshScopeInvalid)
    expect(
      await countRows(),
      'it refused and still wrote rows — the refusal has to come before the INSERT',
    ).toBe(0)
  })

  it('refuses a well-formed key naming a period outside the scope', async () => {
    const refusal = await refusalOf(() =>
      refresh({
        contractIds: [contractId],
        periods: [PERIOD_A],
        absenceReductionSeconds: {
          [absenceReductionKey(contractId, PERIOD_B)]: JULY_REDUCTION_SECONDS,
        },
      }),
    )

    expect(
      refusal,
      "a reduction for July was accepted into a refresh that only covers June — it would " +
        'have applied to nothing and said so nowhere',
    ).toBeInstanceOf(DomainError)
    expect((refusal as DomainError).code).toBe(DOMAIN_ERROR_CODES.RefreshScopeInvalid)
    expect(await countRows()).toBe(0)
  })

  it('a ZERO under a malformed key is still legal — the guard keys on non-zero, not on shape alone', async () => {
    // Deliberate: a zero is period-independent, and refusing one would make the guard's
    // reach wider than its reason. This case is the one that would fail if somebody
    // "tightened" the guard to check every key.
    const written = await refresh({
      contractIds: [contractId],
      periods: [PERIOD_A],
      absenceReductionSeconds: { [contractId]: 0 },
    })
    expect(written).toBe(2)
  })
})
