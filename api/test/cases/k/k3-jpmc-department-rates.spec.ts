import { Dec } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  createRateResolver,
  createReconciliationClassifier,
} from '../../../src/money/billing/index.js'
import {
  jpmcWorkers,
  seedAnalysisWorld,
  seedDepartmentOverride,
  statementOf,
} from '../../fixtures/p7/analysis-world.js'

/**
 * Phase-7 exit gate, `docs/phases/phase-7-billing/gate.md:13` (K3) and
 * `docs/requirements.md:600` — `api/test/cases/k/k3-jpmc-department-rates.spec.ts`.
 *
 * K3 is JPMC Sheet1 / Sheet1 (2): one flat rate per department — 1.129 (الشيديه) and 1.169
 * (صيانة القشاط); the cosmetic 12 h-vs-11 h dailies over identical totals; the AG + AH series
 * that is not derivable from SALARY. The fixture is
 * `api/test/fixtures/p7/jpmc-2026-07-sheet1.json`; its golden facts (the department rates, the
 * AG/AH pasted constants and the `AR = AL + AM = (AG + AH) × department_rate` construction, the
 * identical dailies) are pinned in `api/test/fixtures/p7/fixtures.spec.ts` and are NOT restated
 * here.
 *
 * Two parts, two owed tasks:
 *   · RATE (T05, spec §2.2 step 3): a `department.price_list_override_id` prices every hour
 *     class at the department rate — a direct `createRateResolver()` witness.
 *   · CLASSIFIER (T12, spec §2.13): the sheet's AG + AH construction double-counts overtime
 *     (`AR = AL + AM = (AG + AH) × department_rate`), so the classifier flags
 *     `ot_double_counted` NAMING the sheet's row reference (`row_ref`, the widened statement).
 */

const PERIOD = '2026-07'
const WORK_DATE = '2026-07-01'

describe('K3 · the department price-list override prices every hour class (spec §2.2 step 3)', () => {
  it('resolve() returns the department rate with rate_source = department, over every class', async () => {
    const world = await seedAnalysisWorld({
      clientCode: 'JPMC',
      period: PERIOD,
      rates: [],
      workers: [{ ref: '244316', nameAr: 'احمد اكرم محمد عبداللطيف', paidSeconds: 0 }],
    })
    const worker = [...world.byRef.values()][0]!
    const gradeId = world.lookups.gradeIds[0]

    await seedDepartmentOverride({
      org: world.org,
      departmentId: world.org.openDepartmentId,
      code: 'SHADEH',
      billingTitleId: world.lookups.billingTitleId,
      gradeId,
      hourClasses: [
        { hourClass: 'regular', rate: '1.129' },
        { hourClass: 'overtime', rate: '1.129' },
        { hourClass: 'overtime_holiday', rate: '1.129' },
      ],
    })

    const resolver = createRateResolver()
    for (const hourClass of ['regular', 'overtime', 'overtime_holiday'] as const) {
      const resolution = await resolver.resolve({
        commercialContractId: world.org.commercialContractId,
        priceListId: null,
        departmentId: world.org.openDepartmentId,
        personId: worker.personId,
        billingTitleId: world.lookups.billingTitleId,
        gradeId,
        hourClass,
        workDate: WORK_DATE,
      })
      expect(resolution, `${hourClass}: the department override is precedence step 3`).toMatchObject({
        rate_source: 'department',
      })
      // By VALUE: the statement writes 1.129, NUMERIC(18,4) stores 1.1290 — the same rate. A string
      // pin here once invited the resolver to trim zeros to match it (wave-1 review, 23 Sep 2026).
      const rate = 'unit_rate' in resolution ? resolution.unit_rate : null
      expect(rate !== null && new Dec(rate).eq('1.129'), `${hourClass}: unit_rate ${rate} = 1.129`).toBe(true)
    }
  })
})

describe('K3 · the JPMC statement is a department-rate snapshot with overtime double-counted', () => {
  it('returns department_rate_snapshot and flags ot_double_counted naming the row reference', async () => {
    const workers = jpmcWorkers()
    const world = await seedAnalysisWorld({
      clientCode: 'JPMC',
      period: PERIOD,
      rates: [],
      workers: workers.map((worker) => ({
        ref: worker.ref,
        nameAr: worker.name,
        paidSeconds: Number(new Dec(worker.basicHours).mul(3600).toFixed(0)),
      })),
    })
    const statement = statementOf(workers, {
      siteId: world.org.siteId,
      period: PERIOD,
      sourceLabel: 'JPMC_Sheet1_7_2026.xlsx',
      commercialContractId: world.org.commercialContractId,
    })

    const result = await createReconciliationClassifier().classify(statement)

    expect(result.verdict).toBe('department_rate_snapshot')

    const doubled = result.findings.filter((finding) => finding.finding === 'ot_double_counted')
    expect(doubled.length, 'the AG + AH construction double-counts overtime').toBeGreaterThan(0)
    // The finding points back at the sheet's own row: every row_ref is one of the statement's.
    const refs = new Set(statement.rows.map((row) => row.row_ref))
    for (const finding of doubled) {
      expect(refs.has(finding.row_ref), `${finding.row_ref} names a statement row`).toBe(true)
    }
    // The department column the sheet carries is preserved on the row the finding names.
    const first = doubled[0]!
    const row = statement.rows.find((entry) => entry.row_ref === first.row_ref)
    expect(row?.department, 'the row carries its department (AJ)').toBeTruthy()
  })
})
