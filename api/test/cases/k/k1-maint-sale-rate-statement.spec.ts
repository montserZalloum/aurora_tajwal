import { Dec } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import {
  createBillingLineService,
  createBillingRunService,
  createReconciliationClassifier,
} from '../../../src/money/billing/index.js'
import { readerContext } from '../../fixtures/p7/analysis-world.js'
import {
  insertBillingLine,
  maintPaidHours,
  maintWorkers,
  readP7Fixture,
  readSystemLineAmounts,
  seedAnalysisWorld,
  seedAttendanceSubject,
  seedK1StatementRecords,
  statementOf,
} from '../../fixtures/p7/analysis-world.js'

/**
 * Phase-7 exit gate, `docs/phases/phase-7-billing/gate.md:11` (K1) and
 * `docs/requirements.md:598` — `api/test/cases/k/k1-maint-sale-rate-statement.spec.ts`.
 *
 * K1 is Maint Sheet1: the SAME 43 workers/refs as the salary sheet, flat 2.50 (Helper) /
 * 3.125 (Technician), no deductions; five billed≠paid hour gaps; ايهاب البايض billed but not
 * on payroll. The fixture is `api/test/fixtures/p7/maint-2026-05-sheet1.json`; the paid hours
 * it names come from `api/test/corpus/units/05-maint/inputs.json`. The golden facts themselves
 * (2.4690, the corpus source of the paid hours, the pasted 1.0483 / 1.1290) are pinned in
 * `api/test/fixtures/p7/fixtures.spec.ts`; this file EXERCISES the system and does not restate
 * them.
 *
 * THE DATA CORRECTS gate.md IN FOUR PLACES (binding; kept here as FACT, sourced to the fixture):
 *   · «pasted 1.0483 / 1.1290» are NOT cells: they are the implied AM ÷ AH quotients on rows
 *     15 and 27 (`golden.worker_rate_in_billing[].rate_exact`).
 *   · One K1 row is priced 2.4690, not 2.50/3.125: خالد عيد, row 15
 *     (`golden.other_rates['2.4690'] = 1`); AL 616.84 ÷ AG 249.83 = 2.469039…
 *   · The five gaps are `golden.billed_vs_paid_hours` (billed AG vs the corpus's Σ ÷ 3600).
 *   · The 43rd worker, ايهاب البايض (ref 92806, 8 h → 20 JD), is absent from the corpus.
 *
 * TWO HALVES, TWO OWED TASKS:
 *   · CLASSIFIER (T12) — the verdict, the five gaps, `billed_without_contract`,
 *     `worker_rate_in_billing` with `finding.rate` = 1.0483 / 1.1290 on rows 15 / 27.
 *     `createReconciliationClassifier()` throws today.
 *   · PRICING (T09) — «the system's billing lines for the 43 workers equal the statement's
 *     amounts for every row whose hours match»: arrange the Maint world and run
 *     `createBillingRunService().start`. That call is what makes this half red today.
 *
 * The statement is the WIDENED `reconciliationStatementRowSchema` (one sheet row → one
 * statement row, components in `regular_*` / `overtime_*`, `row_ref` = the sheet's row number).
 */

const PERIOD = '2026-05'

// The sheet prices each worker's MONTH (AL = AG × rate, stored at cents, half-up); billing prices each
// DAY (one line per record). The comparable system figure is the worker's EXACT priced month —
// Σ exact_amount of the regular lines — shown at the sheet's own precision: rounded half-up to cents,
// it must EQUAL AL. (A ±half-cent window fails on the sheet's exact half-cent rows — 186.25 × 2.5 =
// 465.625 → 465.63 — because each line's exact amount is cut at 20 dp; orchestrator, wave 2.) The
// rounding here is the SHEET's display rule used for a comparison, not billing money (R-6).

/** The five gaps, from `golden.billed_vs_paid_hours` (billed AG → corpus paid). */
const FIVE_GAPS: ReadonlyArray<{ billed: string; paid: string }> = [
  { billed: '214.5', paid: '222.5' },
  { billed: '249.83', paid: '236.5' },
  { billed: '288.66', paid: '258' },
  { billed: '200.5', paid: '232.5' },
  { billed: '277.08', paid: '251.75' },
]

const CLASSIFIER_CTX = { actorId: 'p7-t04-k1', actorRole: 'system', realm: 'staff' as const, requestId: 'p7-t04-k1' }

/** The paid seconds for a worker, from the corpus's paid hours. */
function paidSecondsOf(paidHours: string): number {
  return Number(new Dec(paidHours).mul(3600).toFixed(0))
}

/** The fixture's 42 workers on payroll, with the corpus's paid seconds and their grade. */
function workersForWorld() {
  const paid = maintPaidHours()
  return maintWorkers()
    .filter((worker) => paid.has(worker.ref))
    .map((worker) => {
      const rate = new Dec(worker.basicAmount).div(worker.basicHours)
      // 30 helpers at 2.50 and 12 technicians at 3.125 — `golden.flat_rates`.
      const gradeIndex = rate.gte(new Dec('2.8')) ? (1 as const) : (0 as const)
      return {
        ref: worker.ref,
        nameAr: worker.name,
        paidSeconds: paidSecondsOf(paid.get(worker.ref)!),
        gradeIndex,
      }
    })
}

const MAINT_RATES = [
  { gradeIndex: 0 as const, rate: '2.5000' },
  { gradeIndex: 1 as const, rate: '3.1250' },
]

/** The Maint May world + statement: the arrange both halves share. */
async function arrangeMaint() {
  const world = await seedAnalysisWorld({
    clientCode: 'MAINT',
    period: PERIOD,
    rates: MAINT_RATES,
    workers: workersForWorld(),
    uncontracted: [{ ref: '92806', nameAr: 'ايهاب حسن رضوان البايض' }],
  })
  const statement = statementOf(maintWorkers(), {
    siteId: world.org.siteId,
    period: PERIOD,
    sourceLabel: 'Maint_Salary_5_2026.xlsx › Sheet1',
    commercialContractId: world.org.commercialContractId,
  })
  return { world, statement }
}

describe('K1 · Maint May 2026 — the statement is a sale-rate statement', () => {
  it('the classifier returns sale_rate_statement and lists the five billed_vs_paid_hours gaps', async () => {
    const { statement } = await arrangeMaint()

    const result = await createReconciliationClassifier().classify(statement)

    expect(result.verdict).toBe('sale_rate_statement')

    const gaps = result.findings.filter((finding) => finding.finding === 'billed_vs_paid_hours')
    expect(
      gaps.map((finding) => `${finding.billed_hours}→${finding.paid_hours}`).toSorted(),
      'the five billed≠paid hour gaps (golden.billed_vs_paid_hours)',
    ).toEqual(FIVE_GAPS.map((gap) => `${gap.billed}→${gap.paid}`).toSorted())
  })

  it('flags ايهاب البايض (ref 92806, 8 h) as billed_without_contract', async () => {
    const { statement } = await arrangeMaint()

    const result = await createReconciliationClassifier().classify(statement)

    const withoutContract = result.findings.filter(
      (finding) => finding.finding === 'billed_without_contract',
    )
    expect(withoutContract).toHaveLength(1)
    const finding = withoutContract[0]!
    expect(finding.billed_hours, 'golden.billed_without_contract.hours.value = 8').toBe('8')
    expect(finding.paid_hours, 'no payroll row exists for him').toBeNull()
    expect(finding.detail ?? '', 'the finding names the reference it could not match').toContain('92806')
  })

  it('flags the implied OT rates 1.0483 / 1.1290 as worker_rate_in_billing on rows 15 and 27', async () => {
    const { statement } = await arrangeMaint()

    const result = await createReconciliationClassifier().classify(statement)

    const byRow = new Map(
      result.findings
        .filter((finding) => finding.finding === 'worker_rate_in_billing')
        .map((finding) => [finding.row_ref, finding]),
    )
    expect(byRow.get('15')?.rate, 'row 15: AM 10.09 ÷ AH 9.625 = 1.048311…').toBe('1.0483')
    expect(byRow.get('27')?.rate, 'row 27: AM 28.93 ÷ AH 25.625 = 1.128975…').toBe('1.1290')
  })

  it('the system\'s billing lines equal the statement\'s amounts for every row whose hours match', async () => {
    const { world, statement } = await arrangeMaint()
    await seedK1StatementRecords({ world, statement, period: PERIOD })

    const golden = readP7Fixture<{ golden: { other_rates: Record<string, number> } }>(
      'maint-2026-05-sheet1.json',
    )
    const exceptionalRate = Object.entries(golden.golden.other_rates).find(([, count]) => count === 1)?.[0]
    if (!exceptionalRate) throw new Error('K1 pricing: golden has no singleton other rate')
    const exceptionalRefs = statement.rows
      .filter(
        (row) =>
          row.person_ref !== null
          && row.regular_rate !== null
          && new Dec(row.regular_rate).toFixed(4) === exceptionalRate,
      )
      .map((row) => row.person_ref!)
    expect(exceptionalRefs, 'the golden singleton identifies exactly one priced row').toHaveLength(1)

    // The run is the outcome under test; this arrange writes only its phase-3/phase-4 inputs.
    const { run_id } = await createBillingRunService().start(
      { scope: { commercial_contract_id: world.org.commercialContractId }, period: PERIOD },
      CLASSIFIER_CTX,
    )
    expect(run_id, 'the run has an id').toBeTruthy()

    const system = await readSystemLineAmounts({
      commercialContractId: world.org.commercialContractId,
      period: PERIOD,
    })

    // The subject gives every contracted worker exactly the statement's AG seconds, so every
    // regular class is comparable. The one golden other-rate row is intentionally the sole
    // cents mismatch: the live price list carries the contract's flat rate, not that sheet cell.
    const mismatchingRefs: string[] = []
    for (const row of statement.rows) {
      if (row.person_ref === null || world.uncontracted.has(row.person_ref)) continue
      const entry = system.get(row.person_ref)
      if (!entry) throw new Error(`K1 pricing: no billing line for contracted ref ${row.person_ref}`)
      const regular = entry.byClass.regular
      if (!regular) throw new Error(`K1 pricing: no regular line for contracted ref ${row.person_ref}`)
      if (row.regular_hours === null) throw new Error(`K1 pricing: no AG hours for ${row.person_ref}`)
      const statementAmount = row.regular_amount ?? row.amount
      if (statementAmount === null) throw new Error(`K1 pricing: no AL amount for ${row.person_ref}`)
      expect(
        new Dec(regular.quantitySeconds).div(3600).toString(),
        `${row.person_ref} (${row.name ?? ''}): regular quantity is the statement AG value`,
      ).toBe(new Dec(row.regular_hours).toString())
      const { rows: exactRows } = await ownerPool().query<{ exact: string | null }>(
        `SELECT sum(bl.exact_amount)::text AS exact FROM billing_line bl JOIN person p ON p.id = bl.person_id
          WHERE p.master_job_number = $1 AND bl.hour_class = 'regular' AND bl.status <> 'void'
            AND bl.period_of_work = $2`,
        [row.person_ref, PERIOD],
      )
      // Each line's exact amount is cut at 20 dp, so the month's Σ sits up to 1e-18 under AG × rate
      // (186.25 h × 2.5 → 465.62499999999999999973): drop that residue at 10 dp, THEN apply the
      // sheet's half-up cents.
      const atCents = new Dec(exactRows[0]?.exact ?? '0')
        .toDecimalPlaces(10, Dec.ROUND_HALF_UP)
        .toDecimalPlaces(2, Dec.ROUND_HALF_UP)
      if (!atCents.eq(statementAmount)) mismatchingRefs.push(row.person_ref)
    }
    expect(mismatchingRefs, 'only the golden 2.4690 row differs at the sheet\'s cents').toEqual(exceptionalRefs)
    expect(world.uncontracted.has('92806'), 'the no-contract worker remains a subject-only person').toBe(true)
    expect(system.has('92806'), 'a worker without a contract produces no billing line').toBe(false)

    // The run's own counts, read through the service (INV-9: server-side row counts).
    const run = await createBillingRunService().get(
      await readerContext(PERIOD),
      run_id,
    )
    expect(run.counts.records, 'the run states the records it read').toBeGreaterThan(0)
    expect(run.counts.lines_by_hour_class.regular ?? 0).toBeGreaterThan(0)

    // The lines the run wrote are readable through the B-1 surface.
    const lines = await createBillingLineService().list(await readerContext(PERIOD), {
      contract: world.org.commercialContractId,
      period: PERIOD,
      page: 1,
      limit: 200,
    })
    expect(lines.total_row_count, 'the run produced billing lines').toBeGreaterThan(0)
  }, 120_000) // seeds the whole Maint May department and runs payroll + billing over it (~30 s alone since PD-577/578 added per-person override and negative-net reads)
})

/**
 * The K1 schema clause (gate.md:11's last clause), ALREADY ENFORCED by 0703's
 * `billing_line_subject_by_kind`. This case is EXPECTED GREEN today; its falsification is
 * the sabotage proof in the lane report (the CHECK dropped inside a transaction → red,
 * rolled back → green).
 */
describe('K1 · an attendance-sourced billing_line without employment_contract_id is refused', () => {
  it('rejects the row with 23514 (0703 billing_line_subject_by_kind)', async () => {
    const world = await seedAnalysisWorld({
      clientCode: 'MAINT',
      period: PERIOD,
      rates: [{ gradeIndex: 0, rate: '2.5000' }],
      workers: workersForWorld().slice(0, 1),
    })
    const worker = [...world.byRef.values()][0]!
    const subject = await seedAttendanceSubject({
      employmentContractId: worker.contractId,
      personId: worker.personId,
      departmentId: world.org.openDepartmentId,
      entryDate: `${PERIOD}-01`,
      period: PERIOD,
    })

    await expect(
      insertBillingLine({
        id: 'K1-NO-CONTRACT',
        source_kind: 'attendance',
        attendance_record_id: subject.attendanceRecordId,
        billing_classification_id: subject.billingClassificationId,
        employment_contract_id: null,
        person_id: worker.personId,
        entry_date: `${PERIOD}-01`,
        period_of_work: PERIOD,
        work_package_id: world.org.workPackageId,
        commercial_contract_id: world.org.commercialContractId,
        department_id: world.org.openDepartmentId,
        billing_title_id: world.lookups.billingTitleId,
        hour_class: 'regular',
        classification_source: 'roster_comparison',
        quantity_seconds: 28800,
        uom: 'hour',
        unit_rate: '2.5000',
        rate_source: 'price_list',
        exact_amount: '20.0000',
        amount: '20.0000',
      }),
    ).rejects.toMatchObject({ code: '23514' })
  })
})
