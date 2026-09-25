import { beforeAll, describe, expect, it } from 'vitest'
import { createInvoiceService } from '../../src/money/billing/index.js'
import { ownerPool } from '../setup.js'
import { scopeContext } from '../fixtures/p7/documents-world.js'
import {
  BILLING_PERF_HEADCOUNT,
  BILLING_PERF_PERIOD,
  BILLING_PERF_RECORDS,
  seedBillingPerfCohort,
  type BillingPerfCohort,
} from './seed-billing-456.js'

/**
 * Phase-7 gate §4, spec §2.6 and PD-149 — measured in
 * `/Users/montaser/projects/corex-customers/tajwal-p7-work/wt-w3` with the local
 * `tajwal_test_p7w3perf` database. The source is one contract/period with 456 workers × 31
 * draft billing lines each: 14,136 lines sharing one invoice aggregation cell.
 *
 * The timed call is the real `InvoiceService.preview()` used by the controller. The persisted
 * source count is checked before timing; its returned `source_line_count` total and line-row
 * count are checked before trusting the <3-second budget (PD-149).
 */

const BUDGET_MS = 3_000

describe(`phase-7 gate §4 · invoice preview, ${BILLING_PERF_RECORDS} source lines (< ${BUDGET_MS / 1000} s)`, () => {
  let cohort: BillingPerfCohort

  beforeAll(async () => {
    cohort = await seedBillingPerfCohort('P7IP456')
    await ownerPool().query(
      `INSERT INTO billing_classification
         (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id,
          entry_date, source_code, face, actual_seconds, regular_seconds)
       SELECT md5('p7t18-invoice-preview-class:' || attendance.id), $2,
              attendance.id, attendance.employment_contract_id, attendance.person_id,
              attendance.entry_date, 'roster_comparison', 'billing', 28800, 28800
         FROM attendance_record attendance
        WHERE attendance.employment_contract_id = ANY($1::text[])
          AND attendance.entry_date >= $3::date
          AND attendance.entry_date < ($3::date + INTERVAL '1 month')`,
      [cohort.contractIds, cohort.legalEntityId, `${BILLING_PERF_PERIOD}-01`],
    )
    await ownerPool().query(
      `INSERT INTO billing_line
         (id, legal_entity_id, source_kind, attendance_record_id, billing_classification_id,
          employment_contract_id, person_id, entry_date, period_of_work, work_package_id,
          commercial_contract_id, department_id, billing_title_id, grade_id, hour_class,
          classification_source, quantity_seconds, uom, unit_rate, rate_source,
          price_list_item_id, exact_amount, amount, billable, status)
       SELECT md5('p7t18-invoice-preview-line:' || attendance.id), $2, 'attendance',
              attendance.id, classification.id, attendance.employment_contract_id,
              attendance.person_id, attendance.entry_date, $3, $4, $5,
              attendance.department_id, $6, $7, 'regular', 'roster_comparison',
              28800, 'hour', '2.50000000000000000000', 'price_list', $8,
              '20.00000000000000000000', trunc('20.00000000000000000000'::numeric, 4),
              true, 'draft'
         FROM attendance_record attendance
         JOIN billing_classification classification
           ON classification.attendance_record_id = attendance.id
          AND classification.superseded_at IS NULL
        WHERE attendance.employment_contract_id = ANY($1::text[])
          AND attendance.entry_date >= $9::date
          AND attendance.entry_date < ($9::date + INTERVAL '1 month')`,
      [
        cohort.contractIds,
        cohort.legalEntityId,
        BILLING_PERF_PERIOD,
        cohort.workPackageId,
        cohort.commercialContractId,
        cohort.billingTitleId,
        cohort.gradeId,
        cohort.regularPriceListItemId,
        `${BILLING_PERF_PERIOD}-01`,
      ],
    )
  }, 900_000)

  it('previews all 14,136 draft lines in under 3 seconds', async () => {
    expect(cohort.personIds).toHaveLength(BILLING_PERF_HEADCOUNT)
    const { rows } = await ownerPool().query<{ lines: string; workers: string }>(
      `SELECT count(*)::text AS lines,
              count(DISTINCT employment_contract_id)::text AS workers
         FROM billing_line
        WHERE commercial_contract_id = $1
          AND work_package_id = $2
          AND period_of_work = $3
          AND status = 'draft' AND billable
          AND invoice_id IS NULL`,
      [cohort.commercialContractId, cohort.workPackageId, BILLING_PERF_PERIOD],
    )
    expect(Number(rows[0]?.lines ?? 0)).toBe(BILLING_PERF_RECORDS)
    expect(Number(rows[0]?.workers ?? 0)).toBe(BILLING_PERF_HEADCOUNT)

    const started = performance.now()
    const preview = await createInvoiceService().preview(
      {
        commercial_contract_id: cohort.commercialContractId,
        work_package_id: cohort.workPackageId,
        period: BILLING_PERF_PERIOD,
      },
      scopeContext(
        cohort.org,
        `${BILLING_PERF_PERIOD}-01`,
      ),
    )
    const elapsed = performance.now() - started
    const sourceLineCount = preview.lines.reduce((sum, line) => sum + line.source_line_count, 0)

    // PD-149 / INV-9: the real response aggregates exactly the seeded source population.
    expect(preview.lines).toHaveLength(1)
    expect(sourceLineCount).toBe(BILLING_PERF_RECORDS)
    expect(preview.line_row_count).toBe(BILLING_PERF_RECORDS)
    expect(preview.blockers).toEqual([])
    // eslint-disable-next-line no-console
    console.log(
      `invoice preview: ${elapsed.toFixed(0)} ms for ${BILLING_PERF_HEADCOUNT} workers × 31 days ` +
        `(${sourceLineCount} draft billing lines aggregated into ${preview.lines.length} invoice line)`,
    )
    expect(elapsed).toBeLessThan(BUDGET_MS)
  }, 600_000)
})
