import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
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
 * INV-2 — `RefreshScope.absenceReductionSeconds` may not straddle two periods (P2-FIX-06).
 *
 * FR-ROS-4 / case E10 subtracts a PH-adjacent absence reduction from المطلوب: «168 → 160
 * around the Eid block, so holiday absentees never look short». The reduction is a
 * property of a (contract, PERIOD) pair — `absenceReductionsFor(source, contractIds,
 * period)` takes the period as an argument and asks the source for that month — and
 * `RefreshScope` then drops it, carrying only `Record<employment_contract_id, seconds>`
 * beside a `periods: string[]` that may hold several.
 *
 * 0207's walk subtracts that one number from EVERY row it emits:
 *
 *   GREATEST(0, a.required_total - COALESCE((p_absence_reductions ->> a.employment_contract_id)::int, 0))
 *
 * and it emits one row per (contract, period, face). So a two-period refresh carrying June's
 * eight hours takes eight hours off July as well, and off both faces of both months.
 *
 * NOTHING IS WRONG TODAY AND THAT IS THE WHOLE PROBLEM. `read.ts` refreshes exactly one
 * period per call, and `drainRefreshQueue` does pass several — with a map that is empty or
 * all zeros, because `NoAbsences` is phase 2's only source and returns `Hours.zero()` for
 * everyone. Every landed assertion in this repository therefore passes whichever way the
 * key is shaped, and the defect becomes real on the day phase 3 supplies a source that
 * returns a number: hours removed from a month nobody was absent in, straight into phase
 * 5's pay. That is the shape phase 2 has now produced three times — a quantity that is
 * wrong in a way no check on the sum can see (PD-92's crew credited backwards, PD-99's
 * `boundary_split` hard-coded false) — and it is the one the gate audit went looking for.
 *
 * The real fix is a per-(contract, period) key, and it belongs to phase 3, which is the
 * phase that first has a non-zero number to put in it. What belongs HERE is the refusal, so
 * that phase 3 meets an error rather than a wrong number: a scope that carries a NON-ZERO
 * reduction for more than one period is refused, and writes nothing while refusing. A zero
 * is period-independent by definition and stays legal, because `read.ts` passes an all-zero
 * map on every single call and `drainRefreshQueue` passes several periods on every write.
 */

const PERIOD_A = '2026-06'
const PERIOD_B = JULY
const FRIDAY = 5
const SATURDAY = 6
const HOUR = 3_600

/** June's reduction, if this were phase 3 and somebody had been absent beside a holiday. */
const JUNE_REDUCTION_SECONDS = 8 * HOUR

/** Runs `attempt` and hands back what it threw — or a stand-in saying it did not throw. */
async function refusalOf(attempt: () => Promise<unknown>): Promise<unknown> {
  try {
    const resolved = await attempt()
    return new Error(`it RESOLVED with ${String(resolved)} instead of refusing`)
  } catch (error) {
    return error
  }
}

describe('INV-2 · an absence reduction may not straddle two periods', () => {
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
    expect(
      julyWork,
      'July 2026 has 22 — 31 days less 5 Fridays and 4 Saturdays',
    ).toBe(22)
  })

  it('refuses a NON-ZERO reduction over more than one period, and writes nothing while refusing', async () => {
    const refusal = await refusalOf(() =>
      refresh({
        contractIds: [contractId],
        periods: [PERIOD_A, PERIOD_B],
        absenceReductionSeconds: { [contractId]: JUNE_REDUCTION_SECONDS },
      }),
    )

    expect(refusal, 'a two-period refresh carrying a real reduction was accepted').toBeInstanceOf(
      DomainError,
    )
    expect((refusal as DomainError).code).toBe(DOMAIN_ERROR_CODES.RefreshScopeInvalid)
    expect(
      await countRows(),
      'it refused and still wrote rows — the refusal has to come before the INSERT',
    ).toBe(0)
  })

  it('the same reduction over ONE period is accepted, and comes off that month only', async () => {
    await refresh({
      contractIds: [contractId],
      periods: [PERIOD_A],
      absenceReductionSeconds: { [contractId]: JUNE_REDUCTION_SECONDS },
    })
    await refresh({
      contractIds: [contractId],
      periods: [PERIOD_B],
      absenceReductionSeconds: { [contractId]: 0 },
    })

    const required = await requiredByPeriod()
    expect(required[PERIOD_A], "June's المطلوب is 26 × 8 h less the eight-hour reduction").toBe(
      26 * 8 * HOUR - JUNE_REDUCTION_SECONDS,
    )
    expect(required[PERIOD_B], "July's المطلوب is untouched — 22 × 8 h").toBe(22 * 8 * HOUR)
  })

  it('an all-zero map over several periods is still legal — read.ts and the drain both send one', async () => {
    // `absenceReductionsFor(NoAbsences, …)` returns one entry PER CONTRACT, valued zero.
    // A guard that keyed on the map being non-EMPTY rather than non-ZERO would refuse
    // every interactive read in the system.
    const written = await refresh({
      contractIds: [contractId],
      periods: [PERIOD_A, PERIOD_B],
      absenceReductionSeconds: { [contractId]: 0 },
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
})
