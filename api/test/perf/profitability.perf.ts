import { beforeAll, describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { createProfitabilityService } from '../../src/money/billing/index.js'
import { fixtureId, seedUser } from '../fixtures/p0/index.js'
import { seedLookupsFixture, seedOrgFixture } from '../fixtures/p1/index.js'
import { seedAccountingPeriodFixture, seedPayrollRuleLayer, seedPayrollRunFixture } from '../fixtures/p5/index.js'
import { ownerPool } from '../setup.js'

/**
 * Phase-7 gate §4 / spec §6–7 / PD-149. The measurements come from
 * `/Users/montaser/projects/corex-customers/tajwal-p7-work/wt-w3`, using the local
 * `tajwal_test_p7w3perf` database and the `vitest.perf.config.ts` runner.
 *
 * The default stays a quick 2-worker × 3-month smoke shape. `P7_PERF_SHAPE=full` loads one
 * commercial contract, 456 worker contracts and 36 monthly periods; its last 12 months are
 * the measured compute window. Each worker-month has one payslip line, billing line and
 * issued invoice line. The 16,416 worker-month rows per source table are inserted with
 * multi-row `INSERT … SELECT` statements over `generate_series`, never row by row.
 *
 * Correctness precedes the clock (PD-149): the test first checks the persisted subject and
 * source row counts, then times `compute()` and checks its 12 returned snapshots before the
 * 60-second budget. The unrelated §6 estimate of ~720k attendance records is not recreated;
 * this workload seeds the 16,416 attendance subjects required by its billing lines.
 */

const BUDGET_MS = 60_000
const SMALL_SHAPE = { months: 3, headcount: 2, start: '2026-05' } as const
const FULL_SHAPE = { months: 36, headcount: 456, start: '2023-05' } as const

const shapeSetting = process.env.P7_PERF_SHAPE ?? 'small'
if (shapeSetting !== 'small' && shapeSetting !== 'full') {
  throw new Error(`P7_PERF_SHAPE must be 'small' or 'full', got '${shapeSetting}'`)
}
const SHAPE = shapeSetting === 'full' ? FULL_SHAPE : SMALL_SHAPE

const CTX: WriteContext = {
  actorId: 'p7-t18-perf',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p7-t18-perf',
}

/** `yyyy-MM` for `months` consecutive months starting at `start`. */
function monthWindow(start: string, months: number): string[] {
  const [startYear, startMonth] = start.split('-').map(Number)
  const result: string[] = []
  for (let index = 0; index < months; index += 1) {
    const total = startMonth! - 1 + index
    const year = startYear! + Math.floor(total / 12)
    const month = (total % 12) + 1
    result.push(`${year}-${String(month).padStart(2, '0')}`)
  }
  return result
}

export type ProfitabilityDataset = {
  commercialContractId: string
  scopeRef: string
  personIds: string[]
  employmentContractIds: string[]
  payrollRunIds: string[]
  months: string[]
  persons: number
  payslips: number
  attendanceRecords: number
  billingClassifications: number
  payslipLines: number
  billingLines: number
  invoiceCount: number
  invoiceLines: number
  computeMonths: number
  from: string
  to: string
}

/**
 * Seed the profitability inputs. The fixture builders establish the org and one payroll run
 * per month; every 456 × 36 fact row below is a set-based insert (spec §6, PD-149).
 */
export async function generateProfitabilityDataset(options: {
  months: number
  headcount: number
  start: string
}): Promise<ProfitabilityDataset> {
  await seedPayrollRuleLayer()
  const months = monthWindow(options.start, options.months)
  const firstDay = `${months[0]!}-01`
  const orgValidFrom = options.start < '2026-01' ? firstDay : '2026-01-01'
  const org = await seedOrgFixture({ validFrom: orgValidFrom })
  const lookups = await seedLookupsFixture({
    commercialContractId: org.commercialContractId,
    rateValidFrom: firstDay,
    priceListStatus: 'active',
  })
  const user = await seedUser({ id: fixtureId('USERPERF', 1) })

  const personIds = Array.from({ length: options.headcount }, (_, index) => fixtureId('P7PRSN', index + 1))
  const employmentContractIds = Array.from({ length: options.headcount }, (_, index) => fixtureId('P7EMPC', index + 1))
  const jobNumbers = Array.from({ length: options.headcount }, (_, index) => `P7T18-${index + 1}`)
  await ownerPool().query(
    `INSERT INTO person
       (id, legal_entity_id, master_job_number, name_ar, hire_date, gender, status, created_by)
     SELECT person.id, $3, person.job_number, 'عامل قياس الأداء ' || person.worker_number,
            $4::date, 'male', 'active', $5
       FROM unnest($1::text[], $2::text[]) WITH ORDINALITY
              AS person(id, job_number, worker_number)
     ON CONFLICT (id) DO NOTHING`,
    [personIds, jobNumbers, org.legalEntityId, firstDay, user.id],
  )
  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, legal_entity_id, person_id, site_id, department_id, work_package_id, job_title_id,
        grade_id, attendance_type, effective_from, pay_rate_kind, pay_rate, billing_title_id,
        is_primary, created_by)
     SELECT contract.id, $3, contract.person_id, $4, $5, $6, $7, $8, 'شهري', $9::date,
            'monthly', '600.0000', $10, true, $11
       FROM unnest($1::text[], $2::text[]) AS contract(id, person_id)
     ON CONFLICT (id) DO NOTHING`,
    [
      employmentContractIds,
      personIds,
      org.legalEntityId,
      org.siteId,
      org.openDepartmentId,
      org.workPackageId,
      lookups.jobTitleIds[0],
      lookups.gradeIds[2],
      firstDay,
      lookups.billingTitleId,
      user.id,
    ],
  )
  await ownerPool().query(
    `UPDATE person person
        SET primary_contract_id = contract.id
       FROM employment_contract contract
      WHERE contract.person_id = person.id
        AND contract.id = ANY($1::text[])`,
    [employmentContractIds],
  )

  const payrollRunIds: string[] = []
  for (const month of months) {
    const accountingPeriod = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: month,
    })
    const payrollRun = await seedPayrollRunFixture({
      accountingPeriodId: accountingPeriod.id,
      versionKind: 'payment',
    })
    payrollRunIds.push(payrollRun.id)
  }

  const sharedRowsCte = `
    WITH month_runs AS (
      SELECT period_row.period, period_row.payroll_run_id
        FROM unnest($1::text[], $2::text[]) AS period_row(period, payroll_run_id)
    ), workers AS (
      SELECT worker.person_id, worker.contract_id, worker.worker_number::integer AS worker_number
        FROM unnest($3::text[], $4::text[]) WITH ORDINALITY
               AS worker(person_id, contract_id, worker_number)
    ), worker_months AS (
      SELECT period_row.period, period_row.payroll_run_id, worker.person_id, worker.contract_id,
             worker.worker_number, (period_row.period || '-01')::date AS entry_date
        FROM month_runs period_row
        CROSS JOIN generate_series(1, $5::integer) AS sequence(worker_number)
        JOIN workers worker ON worker.worker_number = sequence.worker_number
    )`

  await ownerPool().query(
    `${sharedRowsCte}
     INSERT INTO payslip
       (id, legal_entity_id, payroll_run_id, person_id, employment_contract_id,
        is_person_primary, gross, deductions, net, status, period_ref)
     SELECT md5('p7t18-profit-slip:' || worker_month.period || ':' || worker_month.worker_number),
            $6, worker_month.payroll_run_id, worker_month.person_id, worker_month.contract_id, true,
            '1000.0000', '0.0000', '1000.0000', 'computed', worker_month.period
       FROM worker_months worker_month`,
    [months, payrollRunIds, personIds, employmentContractIds, options.headcount, org.legalEntityId],
  )
  await ownerPool().query(
    `${sharedRowsCte}
     INSERT INTO payslip_line
       (id, legal_entity_id, payslip_id, line_type, hour_class, quantity_seconds,
        unit_rate, exact_amount, amount, sequence)
     SELECT md5('p7t18-profit-payslip-line:' || worker_month.period || ':' || worker_month.worker_number),
            $6, md5('p7t18-profit-slip:' || worker_month.period || ':' || worker_month.worker_number),
            'basic', 'basic', 28800, '125.00000000000000000000',
            '1000.00000000000000000000', trunc('1000.00000000000000000000'::numeric, 4), 1
       FROM worker_months worker_month`,
    [months, payrollRunIds, personIds, employmentContractIds, options.headcount, org.legalEntityId],
  )

  const { rows: priceItems } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM price_list_item
      WHERE price_list_id = $1 AND billing_title_id = $2 AND grade_id = $3
        AND hour_class = 'regular' AND archived_at IS NULL`,
    [lookups.priceListId, lookups.billingTitleId, lookups.gradeIds[2]],
  )
  const regularPriceListItemId = priceItems[0]?.id
  if (!regularPriceListItemId) throw new Error('profitability seed has no regular price-list cell')

  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    // PD-673 R1: the DEVICE segment behind each of these attendance rows. They are 'آلي' with
    // 28,800 s of machine time, so what stands behind them is the machine's own pairing, and
    // `attendance_record_has_effective_segment` (1150:342-375) refuses a record with no
    // effective pair at COMMIT once WS-F's cut-over date is set. Same 12:00→20:00 window the
    // shared fixture derives, so the pair's duration IS the record's `device_seconds` (R3's
    // Σ) rather than a second number that could drift.
    await client.query(
      `${sharedRowsCte}
       INSERT INTO punch_pair
         (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds, pairing_method,
          origin, confidence, person_id, employment_contract_id, created_by)
       SELECT md5('p7t18-profit-punch-pair:' || worker_month.period || ':' || worker_month.worker_number),
              $6, worker_month.entry_date::timestamptz + interval '12 hours',
              worker_month.entry_date::timestamptz + interval '20 hours',
              worker_month.entry_date, 28800, 'state_machine', 'device', 'machine',
              worker_month.person_id, worker_month.contract_id, $10
         FROM worker_months worker_month
       ON CONFLICT (id) DO NOTHING`,
      [
        months,
        payrollRunIds,
        personIds,
        employmentContractIds,
        options.headcount,
        org.legalEntityId,
        org.siteId,
        org.openDepartmentId,
        org.workPackageId,
        user.id,
      ],
    )
    await client.query(
      `${sharedRowsCte}
       INSERT INTO attendance_record
         (id, legal_entity_id, person_id, employment_contract_id, site_id, department_id,
          work_package_id, entry_date, device_seconds, payable_seconds, source_flag,
          created_by)
       SELECT md5('p7t18-profit-attendance:' || worker_month.period || ':' || worker_month.worker_number),
              $6, worker_month.person_id, worker_month.contract_id, $7, $8, $9, worker_month.entry_date,
              28800, 28800, 'آلي', $10
         FROM worker_months worker_month`,
      [
        months,
        payrollRunIds,
        personIds,
        employmentContractIds,
        options.headcount,
        org.legalEntityId,
        org.siteId,
        org.openDepartmentId,
        org.workPackageId,
        user.id,
      ],
    )
    await client.query(
      `${sharedRowsCte}
       INSERT INTO billing_classification
         (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id,
          entry_date, source_code, face, actual_seconds, regular_seconds)
       SELECT md5('p7t18-profit-classification:' || worker_month.period || ':' || worker_month.worker_number),
              $6, md5('p7t18-profit-attendance:' || worker_month.period || ':' || worker_month.worker_number),
              worker_month.contract_id, worker_month.person_id, worker_month.entry_date, 'roster_comparison', 'billing',
              28800, 28800
         FROM worker_months worker_month`,
      [months, payrollRunIds, personIds, employmentContractIds, options.headcount, org.legalEntityId],
    )
    await client.query(
      `${sharedRowsCte}
       INSERT INTO billing_line
         (id, legal_entity_id, source_kind, attendance_record_id, billing_classification_id,
          employment_contract_id, person_id, entry_date, period_of_work, work_package_id,
          commercial_contract_id, department_id, billing_title_id, grade_id, hour_class,
          classification_source, quantity_seconds, uom, unit_rate, rate_source,
          price_list_item_id, exact_amount, amount, billable, status)
       SELECT md5('p7t18-profit-billing-line:' || worker_month.period || ':' || worker_month.worker_number),
              $6, 'attendance',
              md5('p7t18-profit-attendance:' || worker_month.period || ':' || worker_month.worker_number),
              md5('p7t18-profit-classification:' || worker_month.period || ':' || worker_month.worker_number),
              worker_month.contract_id, worker_month.person_id, worker_month.entry_date, worker_month.period, $7, $8, $9, $10, $11,
              'regular', 'roster_comparison', 28800, 'hour', '125.00000000000000000000',
              'price_list', $12, '1000.00000000000000000000',
              trunc('1000.00000000000000000000'::numeric, 4), true, 'draft'
         FROM worker_months worker_month`,
      [
        months,
        payrollRunIds,
        personIds,
        employmentContractIds,
        options.headcount,
        org.legalEntityId,
        org.workPackageId,
        org.commercialContractId,
        org.openDepartmentId,
        lookups.billingTitleId,
        lookups.gradeIds[2],
        regularPriceListItemId,
      ],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }

  await ownerPool().query(
    `INSERT INTO invoice
       (id, legal_entity_id, client_id, commercial_contract_id, period, status)
     SELECT md5('p7t18-profit-invoice:' || period_row.period), $2, $3, $4, period_row.period, 'draft'
       FROM unnest($1::text[]) AS period_row(period)`,
    [months, org.legalEntityId, org.clientId, org.commercialContractId],
  )
  await ownerPool().query(
    `${sharedRowsCte}
     INSERT INTO invoice_line
       (id, legal_entity_id, invoice_id, sort_order, billing_title_id, grade_id, hour_class,
        description_ar, quantity_seconds, uom, unit_rate, amount, period_of_work, source_line_count)
     SELECT md5('p7t18-profit-invoice-line:' || worker_month.period || ':' || worker_month.worker_number),
            $6, md5('p7t18-profit-invoice:' || worker_month.period), worker_month.worker_number,
            $7, $8, 'regular', 'بند احتساب', 28800, 'hour',
            '125.00000000000000000000', '1000.0000', worker_month.period, 1
       FROM worker_months worker_month`,
    [
      months,
      payrollRunIds,
      personIds,
      employmentContractIds,
      options.headcount,
      org.legalEntityId,
      lookups.billingTitleId,
      lookups.gradeIds[2],
    ],
  )
  const { rows: invoices } = await ownerPool().query<{ id: string; number: string }>(
    `SELECT md5('p7t18-profit-invoice:' || month.period) AS id,
            'INV-' || substr(month.period, 1, 4) || '-' || lpad(month.sequence::text, 4, '0') AS number
       FROM unnest($1::text[]) WITH ORDINALITY AS month(period, sequence)`,
    [months],
  )
  await ownerPool().query(
    `UPDATE invoice invoice
        SET status = 'issued', number = issue.number, issued_at = now(), issued_by = $2
       FROM unnest($1::text[], $3::text[]) AS issue(id, number)
      WHERE invoice.id = issue.id`,
    [invoices.map((invoice) => invoice.id), user.id, invoices.map((invoice) => invoice.number)],
  )

  const computeMonths = Math.min(12, months.length)
  const computeFrom = months[months.length - computeMonths]!
  const computeTo = monthWindow(months.at(-1)!, 2)[1]!
  return {
    commercialContractId: org.commercialContractId,
    scopeRef: org.commercialContractId,
    personIds,
    employmentContractIds,
    payrollRunIds,
    months,
    persons: options.headcount,
    payslips: options.headcount * options.months,
    attendanceRecords: options.headcount * options.months,
    billingClassifications: options.headcount * options.months,
    payslipLines: options.headcount * options.months,
    billingLines: options.headcount * options.months,
    invoiceCount: options.months,
    invoiceLines: options.headcount * options.months,
    computeMonths,
    from: `${computeFrom}-01`,
    to: `${computeTo}-01`,
  }
}

type PersistedCounts = {
  persons: string
  employment_contracts: string
  payroll_runs: string
  payslips: string
  payslip_lines: string
  attendance_records: string
  billing_classifications: string
  billing_lines: string
  issued_invoices: string
  issued_invoice_lines: string
}

describe(`phase-7 gate §4 · profitability ${shapeSetting} shape (< ${BUDGET_MS / 1000} s)`, () => {
  let dataset: ProfitabilityDataset

  beforeAll(async () => {
    dataset = await generateProfitabilityDataset(SHAPE)
  }, 900_000)

  it('persists the requested contract, worker and 36-month source shape before timing', async () => {
    const { rows } = await ownerPool().query<PersistedCounts>(
      `SELECT
         (SELECT count(*)::text FROM person WHERE id = ANY($1::text[])) AS persons,
         (SELECT count(*)::text FROM employment_contract WHERE id = ANY($2::text[])) AS employment_contracts,
         (SELECT count(*)::text FROM payroll_run WHERE id = ANY($3::text[])) AS payroll_runs,
         (SELECT count(*)::text FROM payslip WHERE employment_contract_id = ANY($2::text[])) AS payslips,
         (SELECT count(*)::text FROM payslip_line line
           JOIN payslip slip ON slip.id = line.payslip_id
          WHERE slip.employment_contract_id = ANY($2::text[])) AS payslip_lines,
         (SELECT count(*)::text FROM attendance_record WHERE employment_contract_id = ANY($2::text[])) AS attendance_records,
         (SELECT count(*)::text FROM billing_classification
          WHERE employment_contract_id = ANY($2::text[]) AND superseded_at IS NULL) AS billing_classifications,
         (SELECT count(*)::text FROM billing_line
          WHERE commercial_contract_id = $4 AND status = 'draft') AS billing_lines,
         (SELECT count(*)::text FROM invoice
          WHERE commercial_contract_id = $4 AND status = 'issued') AS issued_invoices,
         (SELECT count(*)::text FROM invoice_line line
           JOIN invoice invoice ON invoice.id = line.invoice_id
          WHERE invoice.commercial_contract_id = $4 AND invoice.status = 'issued'
            AND line.voided_at IS NULL) AS issued_invoice_lines`,
      [dataset.personIds, dataset.employmentContractIds, dataset.payrollRunIds, dataset.commercialContractId],
    )
    const counts = rows[0]!
    expect(dataset.months).toHaveLength(SHAPE.months)
    expect(Number(counts.persons)).toBe(dataset.persons)
    expect(Number(counts.employment_contracts)).toBe(dataset.persons)
    expect(Number(counts.payroll_runs)).toBe(dataset.months.length)
    expect(Number(counts.payslips)).toBe(dataset.payslips)
    expect(Number(counts.payslip_lines)).toBe(dataset.payslipLines)
    expect(Number(counts.attendance_records)).toBe(dataset.attendanceRecords)
    expect(Number(counts.billing_classifications)).toBe(dataset.billingClassifications)
    expect(Number(counts.billing_lines)).toBe(dataset.billingLines)
    expect(Number(counts.issued_invoices)).toBe(dataset.invoiceCount)
    expect(Number(counts.issued_invoice_lines)).toBe(dataset.invoiceLines)
    // eslint-disable-next-line no-console
    console.log(
      `profitability seed (${shapeSetting}): ${dataset.persons} workers, ${dataset.months.length} months, ` +
        `${dataset.payslips} payslips, ${dataset.payslipLines} payslip lines, ` +
        `${dataset.attendanceRecords} attendance records, ${dataset.billingClassifications} billing classifications, ` +
        `${dataset.billingLines} billing lines, ${dataset.invoiceCount} issued invoices, ` +
        `${dataset.invoiceLines} issued invoice lines`,
    )
  })

  it(`computes ${Math.min(12, SHAPE.months)} contract-months in under ${BUDGET_MS} ms`, async () => {
    const started = performance.now()
    const response = await createProfitabilityService().compute(
      {
        scope_kind: 'commercial_contract',
        scope_ref: dataset.scopeRef,
        from: dataset.from,
        to: dataset.to,
      },
      CTX,
    )
    const elapsed = performance.now() - started

    // PD-149: prove the real service returned one persisted snapshot per measured month.
    expect(response.job_id).toBeTruthy()
    expect(response.snapshot_ids).toHaveLength(dataset.computeMonths)
    // eslint-disable-next-line no-console
    console.log(
      `profitability compute: ${elapsed.toFixed(0)} ms for ${dataset.persons} workers × ` +
        `${dataset.computeMonths} months (${dataset.payslipLines} payslip lines, ` +
        `${dataset.billingLines} billing lines, ${dataset.invoiceLines} issued invoice lines)`,
    )
    expect(elapsed).toBeLessThan(BUDGET_MS)
  }, 600_000)
})

export { FULL_SHAPE }
