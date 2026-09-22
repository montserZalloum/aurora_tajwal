import { Dec } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createRateResolver, createReconciliationClassifier } from '../../../src/money/billing/index.js'
import { gasCementraWorkers, seedAnalysisWorld, statementOf } from '../../fixtures/p7/analysis-world.js'

/**
 * Phase-7 exit gate, `docs/phases/phase-7-billing/gate.md:12` (K2) and
 * `docs/requirements.md:599` — `api/test/cases/k/k2-legacy-wage-scale-recalc.spec.ts`.
 *
 * K2 is GAS / Cementra Sheet1: flat 1.000 / 1.048 / 1.129 = the salary scales 248 / 260 /
 * 280 over a 248-hour divisor; the nets differ from payroll in almost every row. The fixture is
 * `api/test/fixtures/p7/gas-cementra-2026-05-sheet1.json`; its golden facts (the scale rows,
 * `salaries_on_sheet1 = false`, the 290 note, the six ref-less rows) are pinned in
 * `api/test/fixtures/p7/fixtures.spec.ts` and are NOT restated here.
 *
 * WHY IT IS «not a billing statement» (gate.md:12). A sale rate comes from the CONTRACT'S
 * PRICE LIST (spec §2.2 steps 1–4); the ÷248 figures are payroll's own hourly equivalents of a
 * MONTHLY SALARY (salary ÷ 248 h, the statutory 8 h day over 31 days). The system's price list
 * for a GAS/Cementra contract therefore never resolves to 1.000 / 1.048 / 1.129, which is why
 * the classifier's own billing cannot reproduce them — the `createRateResolver()` half below
 * is the witness, and it is RED via P7-T05.
 *
 * TWO HALVES, TWO OWED TASKS:
 *   · CLASSIFIER (T12) — verdict `payroll_rate_recalc` over the whole statement, six ref-less
 *     rows included (`person_ref` NULL is now representable).
 *   · RATE (T05) — the system's sale rate for the estate's title is a price-list rate, never a
 *     ÷248 scale value.
 */

const PERIOD = '2026-05'

/** The three rates and the salaries they are, over the 248 divisor. */
const SCALE = ['1.000', '1.048', '1.129'] as const

/** The system's own sale rate for this estate — deliberately NOT a salary ÷ 248 quotient. */
const SYSTEM_SALE_RATE = '2.5000'

/** Every GAS/Cementra row, INCLUDING the six with no `BE` reference (`person_ref` NULL). */
function allWorkers() {
  return gasCementraWorkers()
}

describe('K2 · GAS / Cementra May 2026 — a legacy wage-scale recalc, not a billing statement', () => {
  it('the classifier returns payroll_rate_recalc over the whole sheet, six ref-less rows included', async () => {
    const workers = allWorkers()
    const world = await seedAnalysisWorld({
      clientCode: 'GASCE',
      period: PERIOD,
      rates: [{ gradeIndex: 0, rate: SYSTEM_SALE_RATE }],
      workers: workers
        .filter((worker) => worker.ref !== '')
        .map((worker) => ({
          ref: worker.ref,
          nameAr: worker.name,
          paidSeconds: Number(new Dec(worker.basicHours).mul(3600).toFixed(0)),
        })),
    })
    const statement = statementOf(workers, {
      siteId: world.org.siteId,
      period: PERIOD,
      sourceLabel: 'GAS_Cementra_Sheet1_5_2026.xlsx',
      commercialContractId: world.org.commercialContractId,
    })

    // The widen is what lets the six rows with no reference be represented at all.
    expect(
      statement.rows.filter((row) => row.person_ref === null).length,
      'the sheet carries six rows with no BE reference',
    ).toBe(6)

    const result = await createReconciliationClassifier().classify(statement)

    expect(result.verdict).toBe('payroll_rate_recalc')
    expect(result.verdict, 'a salary-scale recalc is not the client\'s sale-rate statement').not.toBe(
      'sale_rate_statement',
    )
    expect(result.row_count, 'the classifier reports the statement it read').toBe(statement.rows.length)
  })

  it('the system\'s own sale rate is a price-list rate, never a ÷248 scale value', async () => {
    const workers = allWorkers().filter((worker) => worker.ref !== '')
    const world = await seedAnalysisWorld({
      clientCode: 'GASCE',
      period: PERIOD,
      rates: [{ gradeIndex: 0, rate: SYSTEM_SALE_RATE }],
      workers: workers.map((worker) => ({
        ref: worker.ref,
        nameAr: worker.name,
        paidSeconds: Number(new Dec(worker.basicHours).mul(3600).toFixed(0)),
      })),
    })

    // The system's sale rate for the estate's billing title (spec §2.2 steps 1–4, T05).
    // RED HERE: `RateResolver is not implemented yet — P7-T05 owes it`.
    const resolution = await createRateResolver().resolve({
      commercialContractId: world.org.commercialContractId,
      priceListId: world.priceListId,
      departmentId: null,
      personId: null,
      billingTitleId: world.lookups.billingTitleId,
      gradeId: world.lookups.gradeIds[0],
      hourClass: 'regular',
      workDate: `${PERIOD}-01`,
    })

    expect(resolution, 'a priced resolution, not a no_rate hold').toHaveProperty('unit_rate')
    const rate = (resolution as { unit_rate: string }).unit_rate
    expect(new Dec(rate).eq(SYSTEM_SALE_RATE), 'the price list prices the title at 2.50').toBe(true)
    for (const scale of SCALE) {
      expect(
        new Dec(rate).eq(scale),
        `the system's sale rate ${rate} is a price-list rate, never the ÷248 scale value ${scale}`,
      ).toBe(false)
    }
    // The scale values ARE the sheet's own AL ÷ AG quotients (the payroll equivalent), which is
    // why they read as a payroll recalc and not as this system's billing.
    const sheetRates = new Set(
      statementOf(workers, { period: PERIOD, sourceLabel: 'gas-cementra' }).rows.map((row) =>
        new Dec(row.regular_rate ?? '0').toFixed(3),
      ),
    )
    for (const scale of SCALE) {
      expect(sheetRates.has(scale), `the sheet's AL ÷ AG quotient is ${scale} (salary ÷ 248)`).toBe(true)
    }
  })
})
