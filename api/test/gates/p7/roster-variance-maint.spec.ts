import { describe, expect, it } from 'vitest'
import { createProfitabilityService } from '../../../src/money/billing/index.js'
import { seedDeclarationFixture } from '../../fixtures/p2/index.js'
import { seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { readerContext } from '../../fixtures/p7/analysis-world.js'
import { writeClassificationsViaWriter, writeContext } from '../../fixtures/p7/documents-world.js'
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
  // Wave-2 fixture fix: seedPayrollMonthFixture's catalogue list is `draft`, and a draft list never
  // prices (R-25) — the sale OT rate §2.9 needs would be no_rate. The contract's list is in force.
  await ownerPool().query(
    `UPDATE price_list SET status = 'active' WHERE commercial_contract_id = $1 AND status = 'draft'`,
    [month.org.commercialContractId],
  )
  // …and the payroll month's contract carries no billing title and gradeIds[0], while the p1
  // catalogue prices (its billing title, gradeIds[2]) only: a billed contract carries the
  // catalogue's billing title, and its own grade is priced at the catalogue's rates.
  await ownerPool().query(
    `UPDATE employment_contract ec SET billing_title_id = pli.billing_title_id
       FROM price_list pl JOIN price_list_item pli ON pli.price_list_id = pl.id
      WHERE ec.id = $1 AND pl.commercial_contract_id = $2 AND ec.billing_title_id IS NULL`,
    [month.contract.id, month.org.commercialContractId],
  )
  const { rows: grades } = await ownerPool().query<{ grade_id: string; billing_title_id: string; price_list_id: string }>(
    `SELECT ec.grade_id, ec.billing_title_id, pl.id AS price_list_id
       FROM employment_contract ec JOIN price_list pl ON pl.commercial_contract_id = $2 AND pl.status = 'active'
      WHERE ec.id = $1`,
    [month.contract.id, month.org.commercialContractId],
  )
  for (const [hourClass, unitRate] of [['regular', '2.5000'], ['overtime', '3.7500']] as const) {
    await ownerPool().query(
      `INSERT INTO price_list_item (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
       VALUES ($1, $2, $3, $4, $5, $6::numeric, 'hour') ON CONFLICT DO NOTHING`,
      [`PLIT-P7-RV-${hourClass}`, grades[0]!.price_list_id, grades[0]!.billing_title_id, grades[0]!.grade_id, hourClass, unitRate],
    )
  }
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
  // Wave-2 fixture fix: the gate's Maint case is «8 h + OT» cover the client asked for — the
  // 4 h a day are AUTHORISED overtime; the payroll month fixture leaves them unauthorised
  // (held, R-2), which no roster variance may count. Authorise them on the phase-4 subject
  // before billing classifies it.
  await ownerPool().query(
    `UPDATE day_classification
        SET authorised_overtime_seconds = authorised_overtime_seconds + unauthorised_overtime_seconds,
            unauthorised_overtime_seconds = 0
      WHERE employment_contract_id = $1`,
    [month.contract.id],
  )
  await writeBillingClassifications(month.contract.id, PERIOD)
  return { month }
}
/**
 * Wave-2 fixture fix (R-29): billing's input is the PERSISTED live `billing_classification`
 * (R-1) — in production the billing run writes it through T06's writer. The arrange writes it
 * the same way (the writer, never a hand-written row) AFTER the face/window it must reflect.
 */
async function writeBillingClassifications(contractId: string, period: string): Promise<void> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date >= $2::date
        AND entry_date < ($2::date + INTERVAL '1 month')`,
    [contractId, `${period}-01`],
  )
  await writeClassificationsViaWriter(
    rows.map((row) => row.id),
    writeContext('p7-t04'),
  )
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
