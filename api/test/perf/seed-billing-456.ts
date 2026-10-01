import { fixtureId } from '../fixtures/p0/index.js'
import {
  seedOrgFixture,
  seedLookupsFixture,
  type OrgFixture,
} from '../fixtures/p1/index.js'
import { seedAttendanceMonthFixture } from '../fixtures/p3/index.js'
import { ownerPool } from '../setup.js'
import { createClassificationRunner } from '../../src/operations/classification/index.js'
import {
  markRefreshConsumed,
  outstandingRefreshPairs,
  REFRESH_CONSUMERS,
} from '../../src/operations/rostering/index.js'
import { withTransaction } from '../../src/platform/db/tx.js'
import { seedPayrollPerfMonth, type PayrollPerfCohort } from './seed-payroll.js'
import { completeDepartmentDaysFixture } from '../fixtures/approval/complete-sheets.js'

export const BILLING_PERF_HEADCOUNT = 456
export const BILLING_PERF_PERIOD = '2026-05'
export const BILLING_PERF_DAYS = 31
export const BILLING_PERF_RECORDS = BILLING_PERF_HEADCOUNT * BILLING_PERF_DAYS

const CLASSIFICATION_CTX = {
  actorId: 'p7-t18-billing-perf-classifier',
  actorRole: 'system' as const,
  realm: 'staff' as const,
  requestId: 'p7-t18-billing-perf-classifier',
}

export type BillingPerfCohort = PayrollPerfCohort & {
  org: OrgFixture
  commercialContractId: string
  workPackageId: string
  priceListId: string
  billingTitleId: string
  gradeId: string
  regularPriceListItemId: string
  records: number
  classifiedRecords: number
}

/**
 * One 456-worker department for a full 31-day billing period. P5's set-based cohort builder
 * owns the people, contracts, roster and initial attendance; this adds the remaining calendar
 * days, resolves the full set through phase 4, then marks the subjects approved as a billing
 * run receives them (gate.md §4, spec §2.1, PD-149).
 */
export async function seedBillingPerfCohort(prefix: string): Promise<BillingPerfCohort> {
  const cohort = await seedPayrollPerfMonth({
    headcount: BILLING_PERF_HEADCOUNT,
    prefix,
    period: BILLING_PERF_PERIOD,
  })
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const departmentId = cohort.departmentIds[0]
  if (!departmentId) throw new Error('billing perf seed has no department')

  await ownerPool().query(
    `UPDATE employment_contract
        SET work_package_id = $2, billing_title_id = $3, grade_id = $4
      WHERE id = ANY($1::text[])`,
    [cohort.contractIds, org.workPackageId, lookups.billingTitleId, lookups.gradeIds[2]],
  )

  const additionalCells = ['overtime_holiday', 'holiday_unworked', 'non_labor'] as const
  const cellIds = additionalCells.map((_, index) => fixtureId('BPRLIT', index + 1))
  await ownerPool().query(
    `INSERT INTO price_list_item
       (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom, unconfirmed)
     SELECT cell.id, $1, $2, $3, cell.hour_class, '3.0000', 'hour', false
       FROM unnest($4::text[], $5::text[]) AS cell(id, hour_class)
     ON CONFLICT DO NOTHING`,
    [lookups.priceListId, lookups.billingTitleId, lookups.gradeIds[2], cellIds, additionalCells],
  )
  await ownerPool().query(
    `UPDATE price_list SET status = 'active'
      WHERE id = $1 AND status = 'draft'`,
    [lookups.priceListId],
  )

  const attendance = await seedAttendanceMonthFixture({
    contractIds: cohort.contractIds,
    period: BILLING_PERF_PERIOD,
    secondsPerDay: 8 * 3600,
    days: Array.from({ length: BILLING_PERF_DAYS }, (_, index) => index + 1),
  })
  const classifier = createClassificationRunner()
  const classificationScope = {
    scope: 'department' as const,
    ref: departmentId,
    period: BILLING_PERF_PERIOD,
  }
  await classifier.run(classificationScope, CLASSIFICATION_CTX)
  await completeDepartmentDaysFixture({ departmentId, yearMonth: BILLING_PERF_PERIOD })
  // Refresh classification after engine approval so billing sees a live snapshot for every
  // approved record; approval state itself is owned by workflow instances.
  await classifier.run(classificationScope, CLASSIFICATION_CTX)
  // This fixture writes roster and attendance seed rows directly, so the app's normal roster
  // writer did not drain the classification consumer. The full department classification
  // above has served these exact contract-month pairs; advance their consumed generations.
  const cohortContracts = new Set(cohort.contractIds)
  await withTransaction(async (tx) => {
    const outstanding = await outstandingRefreshPairs(tx, REFRESH_CONSUMERS.classification)
    await markRefreshConsumed(
      tx,
      REFRESH_CONSUMERS.classification,
      outstanding.filter(
        (pair) => cohortContracts.has(pair.employment_contract_id) && pair.period === BILLING_PERF_PERIOD,
      ),
    )
  })

  const { rows: counts } = await ownerPool().query<{
    approved: string
    classified: string
    active_price_cells: string
    regular_item_id: string | null
  }>(
    `SELECT
       (SELECT count(*)::text FROM attendance_day_approval approval
         WHERE approval.employment_contract_id = ANY($1::text[])
           AND approval.entry_date >= $2::date AND approval.entry_date < ($2::date + INTERVAL '1 month')
           AND approval.instance_state = 'completed') AS approved,
       (SELECT count(*)::text FROM day_classification dc
         WHERE dc.employment_contract_id = ANY($1::text[])
           AND dc.entry_date >= $2::date AND dc.entry_date < ($2::date + INTERVAL '1 month')) AS classified,
       (SELECT count(*)::text FROM price_list_item pli
         WHERE pli.price_list_id = $3 AND pli.archived_at IS NULL) AS active_price_cells,
       (SELECT pli.id FROM price_list_item pli
         WHERE pli.price_list_id = $3 AND pli.billing_title_id = $4 AND pli.grade_id = $5
           AND pli.hour_class = 'regular' AND pli.archived_at IS NULL) AS regular_item_id`,
    [cohort.contractIds, `${BILLING_PERF_PERIOD}-01`, lookups.priceListId,
      lookups.billingTitleId, lookups.gradeIds[2]],
  )
  const seeded = counts[0]!
  const { rows: classificationGaps } = await ownerPool().query<{
    gap: 'missing' | 'stale'
    count: string
  }>(
    `SELECT gap, count(*)::text AS count
       FROM classification_coverage_gaps($1::text[], $2::date, $3::date)
      GROUP BY gap`,
    [cohort.contractIds, `${BILLING_PERF_PERIOD}-01`, `${BILLING_PERF_PERIOD}-31`],
  )
  if (classificationGaps.length > 0) {
    throw new Error(
      `billing perf seed classification gaps: ${classificationGaps.map(({ gap, count }) => `${gap}=${count}`).join(', ')}`,
    )
  }
  if (attendance.recordCount !== BILLING_PERF_RECORDS || Number(seeded.approved) !== BILLING_PERF_RECORDS) {
    throw new Error(
      `billing perf seed approved ${seeded.approved}/${attendance.recordCount}, expected ${BILLING_PERF_RECORDS}`,
    )
  }
  if (Number(seeded.classified) !== BILLING_PERF_RECORDS) {
    throw new Error(`billing perf seed classified ${seeded.classified}, expected ${BILLING_PERF_RECORDS}`)
  }
  if (Number(seeded.active_price_cells) !== 6 || !seeded.regular_item_id) {
    throw new Error(`billing perf seed has ${seeded.active_price_cells} price cells, expected 6`)
  }

  return {
    ...cohort,
    org,
    commercialContractId: org.commercialContractId,
    workPackageId: org.workPackageId,
    priceListId: lookups.priceListId,
    billingTitleId: lookups.billingTitleId,
    gradeId: lookups.gradeIds[2],
    regularPriceListItemId: seeded.regular_item_id,
    records: Number(seeded.approved),
    classifiedRecords: Number(seeded.classified),
  }
}
