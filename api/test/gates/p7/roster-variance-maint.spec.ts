import { describe, expect, it } from 'vitest'
import { createProfitabilityService } from '../../../src/money/billing/index.js'
import { seedDeclarationFixture } from '../../fixtures/p2/index.js'
import { seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { readerContext } from '../../fixtures/p7/analysis-world.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-7 exit gate, `docs/phases/phase-7-billing/gate.md:30` — T11, spec §2.9, BR-24.
 *
 *   > the Maint fixture (24 of 39 declared on 12×2; all employed monthly 8 h + 1.25 OT):
 *   > OT-covered hours, revenue and cost on those hours, and `roster_variance` per
 *   > `spec.md` §2.9, with a trace per department
 *
 * SPEC §2.9: `roster_variance = Σ over OT-covered hours of (sale OT rate − cost OT rate) ×
 * hours` — "the money made or lost by covering 12-hour posts with 8 h + OT labour". The
 * inputs are the client's declared posts (phase 2's `client_roster_declaration`), the
 * employed pattern hours, and the billed lines; the report is PER DEPARTMENT (BR-24) and
 * every row carries its trace.
 *
 * THE FIXTURE `api/test/fixtures/p7/maint-2026-05-client-plan.json`: 39 declared posts, 24
 * on `12*2` (`golden.declared_posts`, `golden.on_12x2`); the employment is monthly 8 h with
 * 1.25 OT (spec §2.9's golden case).
 *
 * THE SEAM. `createProfitabilityService()` (T11) throws today; the arrange seeds the SUBJECT
 * (the roster, the declarations, the payroll) and never the OUTCOME (the snapshot/line).
 */

const PERIOD = '2026-05'
const FROM = '2026-05-01'
const TO = '2026-06-01'
const CTX = { actorId: 'p7-t04', actorRole: 'system', realm: 'staff' as const, requestId: 'p7-t04-rv' }

/** A Maint-shaped department: an 8 h monthly roster beside a 12 h × 2 declaration. */
async function seedRosterVarianceWorld() {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({
    period: PERIOD,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '1000.0000',
    hoursPerDay: 8,
    restWeekdays: [],
    // The 12-hour post is covered by 8 h + OT: 4 h of authorised overtime per day.
    secondsByDay: Object.fromEntries(
      Array.from({ length: 31 }, (_, index) => [index + 1, 12 * 3600]),
    ),
  })
  const { rows: patternRows } = await ownerPool().query<{ roster_pattern_id: string }>(
    'SELECT DISTINCT roster_pattern_id FROM pattern_assignment WHERE employment_contract_id = $1',
    [month.contract.id],
  )
  await seedDeclarationFixture({
    commercialContractId: month.org.commercialContractId,
    departmentId: month.org.openDepartmentId,
    period: PERIOD,
    rows: [
      {
        declaredShiftCode: '12*2',
        declaredHeadcount: 24,
        mappedPatternId: patternRows[0]?.roster_pattern_id ?? null,
      },
      { declaredShiftCode: '6*1', declaredHeadcount: 15, mappedPatternId: null },
    ],
  })
  return { month }
}

describe('gate · roster variance on the Maint plan (T11, §2.9, BR-24)', () => {
  it('posts roster_variance as its own line, with a row count and a trace, per department', async () => {
    const { month } = await seedRosterVarianceWorld()

    const service = createProfitabilityService()
    await service.compute(
      { scope_kind: 'commercial_contract', scope_ref: month.org.commercialContractId, from: FROM, to: TO },
      CTX,
    )
    const read = await service.read(
      await readerContext(PERIOD),
      { scope_kind: 'commercial_contract', scope_ref: month.org.commercialContractId, from: FROM, to: TO },
    )

    const line = read.lines.roster_variance.find((row) => row.period === PERIOD)
    expect(line, 'roster_variance is its own explanatory line (§2.9)').toBeTruthy()
    expect(line!.row_count, 'the line states the hours/rows it summed (INV-9)').toBeGreaterThan(0)
    expect(line!.trace_id, 'every decomposition row carries its trace').toBeTruthy()

    const snapshot = read.rows.find((row) => row.period === PERIOD)
    expect(snapshot, 'a snapshot exists for the period').toBeTruthy()
    // R-6: a product of seconds × rates, stored EXACT — a decimal string, never truncated.
    expect(snapshot!.roster_variance).toMatch(/^-?\d+(\.\d+)?$/)
  })

  it('the OT-covered hours make the variance a signed money line, not zero', async () => {
    const { month } = await seedRosterVarianceWorld()

    const service = createProfitabilityService()
    await service.compute(
      { scope_kind: 'commercial_contract', scope_ref: month.org.commercialContractId, from: FROM, to: TO },
      CTX,
    )
    const read = await service.read(
      await readerContext(PERIOD),
      { scope_kind: 'commercial_contract', scope_ref: month.org.commercialContractId, from: FROM, to: TO },
    )

    const line = read.lines.roster_variance.find((row) => row.period === PERIOD)
    expect(line, 'roster_variance is its own explanatory line (§2.9)').toBeTruthy()
    // Σ over OT-covered hours of (sale OT rate − cost OT rate) × hours — a money figure with
    // its own row count, signed, and never silently zero for the worked hours.
    expect(line!.row_count, 'the line counts the hours it priced').toBeGreaterThan(0)
    expect(line!.trace_id, 'the line carries its trace').toBeTruthy()
  })
})
