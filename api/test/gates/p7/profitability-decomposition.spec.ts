import { Dec } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createProfitabilityService } from '../../../src/money/billing/index.js'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { readerContext } from '../../fixtures/p7/analysis-world.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-7 exit gate, `docs/phases/phase-7-billing/gate.md:32` — T11, spec §2.12, §5.7.1a.
 *
 *   > `margin = revenue − labour_cost − non_labour_cost` exactly; the explanatory lines
 *   > carry their own row counts; revenue is attributed to `period_of_work`, not the invoice
 *   > date; `cost_basis` switches the employer SS share in and out
 *
 * SPEC §2.12: revenue = issued invoice lines and credit notes whose `period_of_work` is the
 * period (NOT the invoice period); labour_cost = the same contracts' payslip lines under
 * `cost_basis` (0701: `gross` | `gross_plus_employer_ss`; the employer share is
 * `ss_employer_display`, 0504:97); non_labour_cost = usage quantity × `cost_rate`;
 * `margin = revenue − labour_cost − non_labour_cost`.
 *
 * THE SEAM. `createProfitabilityService()` (T11) throws today; the arrange seeds the SUBJECT
 * (an issued invoice whose line's work month differs from its invoice month, the payslips,
 * the non-labor usage) and never the OUTCOME (the snapshot).
 */

const WORK_PERIOD = '2026-05'
const INVOICE_PERIOD = '2026-07'
const FROM = '2026-05-01'
const TO = '2026-06-01'
const CTX = { actorId: 'p7-t04', actorRole: 'system', realm: 'staff' as const, requestId: 'p7-t04-prof' }

const REVENUE = '1000.0000'
const GROSS = '1000.0000'
const EMPLOYER_SS = '142.5000'
const NON_LABOUR = '50.0000'

let SEQ = 0
const nextId = (prefix: string): string => {
  SEQ += 1
  return fixtureId(prefix, SEQ)
}

async function seedProfitabilityWorld() {
  await seedPayrollRuleLayer()
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    billingTitleId: lookups.billingTitleId,
  })
  const user = await seedUser({ id: fixtureId('USERPROF', 1) })

  const accountingPeriodId = (
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: WORK_PERIOD })
  ).id
  const payrollRunId = (
    await seedPayrollRunFixture({ accountingPeriodId, versionKind: 'payment' })
  ).id
  // Labour cost: a basic line at 1000, plus the employer SS share the cost_basis switches.
  await seedPayslipFixture({
    payrollRunId,
    personId: person.id,
    contractId: contract.id,
    periodRef: WORK_PERIOD,
    gross: GROSS,
    deductions: '0.0000',
    net: GROSS,
    isPrimary: true,
    lines: [
      { lineType: 'basic', hourClass: 'basic', quantitySeconds: 28800, exactAmount: GROSS },
      { lineType: 'ss_employer_display', exactAmount: EMPLOYER_SS },
    ],
  })

  // Revenue: an ISSUED invoice whose line's period_of_work is the WORK month, not the
  // invoice's own period (spec §2.12 / §5.7.1a).
  const invoiceId = nextId('PROFINV')
  await ownerPool().query(
    `INSERT INTO invoice (id, client_id, commercial_contract_id, period, status)
     VALUES ($1, $2, $3, $4, 'draft')`,
    [invoiceId, org.clientId, org.commercialContractId, INVOICE_PERIOD],
  )
  await ownerPool().query(
    `INSERT INTO invoice_line
       (id, invoice_id, sort_order, description_ar, uom, quantity_seconds, unit_rate, amount,
        period_of_work)
     VALUES ($1, $2, 1, 'بند احتساب', 'hour', 28800, '125.0000', $3, $4)`,
    [nextId('PROFINL'), invoiceId, REVENUE, WORK_PERIOD],
  )
  await ownerPool().query(
    `UPDATE invoice SET status = 'issued', number = $2, issued_at = now(), issued_by = $3
      WHERE id = $1`,
    [invoiceId, 'INV-2026-9001', user.id],
  )

  // Non-labor cost: a usage row whose item carries a cost_rate (spec §1.1, §2.12).
  const itemId = nextId('NLITM')
  const itemSeriesId = nextId('NLIS')
  await ownerPool().query(
    `INSERT INTO non_labor_item_series (id, legal_entity_id, commercial_contract_id)
     SELECT $1, legal_entity_id, id FROM commercial_contract WHERE id = $2`,
    [itemSeriesId, org.commercialContractId],
  )
  await ownerPool().query(
    `INSERT INTO non_labor_item
       (id, commercial_contract_id, series_id, kind_id, description_ar, uom, unit_rate, cost_rate,
        valid_from)
     VALUES ($1, $2, $3, $4, 'سقالات', 'unit', '12.0000', '10.0000', $5::date)`,
    [itemId, org.commercialContractId, itemSeriesId, lookups.nonLaborKindIds[0], FROM],
  )
  await ownerPool().query(
    `INSERT INTO non_labor_usage
       (id, non_labor_item_id, work_package_id, commercial_contract_id, period, used_on,
        quantity, unit_rate, recorded_by)
     VALUES ($1, $2, $3, $4, $5, $6::date, '5.0000', '12.0000', $7)`,
    [nextId('NLUSE'), itemId, org.workPackageId, org.commercialContractId, WORK_PERIOD, FROM, user.id],
  )

  return { org, contract, invoiceId }
}

async function seedTwoDepartmentPayrollWorld() {
  const base = await seedProfitabilityWorld()
  const secondDepartmentId = fixtureId('DEPTPROF', 2)
  await ownerPool().query(
    `INSERT INTO department
       (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
     VALUES ($1, $2, $3, 'DEP-PROF-B', 'قسم الربحية الثاني', '2026-01-01'::date, 'p7-t04')`,
    [secondDepartmentId, base.org.legalEntityId, base.org.siteId],
  )
  const secondPerson = await seedPersonFixture({ n: 2 })
  const lookups = await seedLookupsFixture({ commercialContractId: base.org.commercialContractId })
  const secondContract = await seedContractFixture({
    n: 2,
    personId: secondPerson.id,
    siteId: base.org.siteId,
    departmentId: secondDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    billingTitleId: lookups.billingTitleId,
  })
  const accountingPeriodId = (
    await seedAccountingPeriodFixture({ departmentId: secondDepartmentId, yearMonth: WORK_PERIOD })
  ).id
  const payrollRunId = (
    await seedPayrollRunFixture({
      accountingPeriodId,
      versionKind: 'payment',
      sequence: 2,
    })
  ).id
  await seedPayslipFixture({
    payrollRunId,
    personId: secondPerson.id,
    contractId: secondContract.id,
    periodRef: WORK_PERIOD,
    gross: '2000.0000',
    deductions: '0.0000',
    net: '2000.0000',
    isPrimary: true,
    lines: [
      { lineType: 'basic', hourClass: 'basic', quantitySeconds: 28800, exactAmount: '2000.0000' },
      { lineType: 'ss_employer_display', exactAmount: '285.0000' },
    ],
  })
  return { ...base, secondContract }
}

describe('gate · profitability decomposition (T11, §2.12)', () => {
  it('margin = revenue − labour_cost − non_labour_cost exactly, and revenue follows period_of_work', async () => {
    const { org } = await seedProfitabilityWorld()
    const service = createProfitabilityService()
    await service.compute(
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
      CTX,
    )
    const read = await service.read(
      await readerContext(WORK_PERIOD),
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
    )

    const snapshot = read.rows.find((row) => row.period === WORK_PERIOD)
    expect(snapshot, 'a snapshot exists for the WORK period, not the invoice period').toBeTruthy()
    expect(
      new Dec(snapshot!.revenue).eq(REVENUE),
      `revenue is attributed to period_of_work ${WORK_PERIOD}, not the invoice period ${INVOICE_PERIOD}`,
    ).toBe(true)
    expect(new Dec(snapshot!.non_labour_cost).eq(NON_LABOUR)).toBe(true)

    const margin = new Dec(snapshot!.revenue)
      .sub(snapshot!.labour_cost)
      .sub(snapshot!.non_labour_cost)
    expect(
      new Dec(snapshot!.margin).eq(margin),
      'margin = revenue − labour_cost − non_labour_cost EXACTLY (spec §2.12)',
    ).toBe(true)

    // INV-9: the explanatory lines state their own row counts.
    for (const key of ['special_month_gap', 'roster_variance', 'coverage_gap', 'unbilled_cost'] as const) {
      for (const row of read.lines[key]) {
        expect(row.row_count, `${key} line row_count`).toBeGreaterThanOrEqual(0)
      }
    }
    expect(Object.keys(read.row_counts).length, 'the response states its row counts').toBeGreaterThan(0)
  })

  it('cost_basis switches the employer SS share in and out', async () => {
    const { org } = await seedProfitabilityWorld()
    const service = createProfitabilityService()

    await ownerPool().query('UPDATE commercial_contract SET cost_basis = $2 WHERE id = $1', [
      org.commercialContractId,
      'gross',
    ])
    await service.compute(
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
      CTX,
    )
    const gross = await service.read(
      await readerContext(WORK_PERIOD),
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
    )
    const grossRow = gross.rows.find((row) => row.period === WORK_PERIOD)
    expect(grossRow, 'a gross snapshot exists').toBeTruthy()
    expect(grossRow!.cost_basis).toBe('gross')
    expect(new Dec(grossRow!.labour_cost).eq(GROSS), 'gross excludes the employer SS share').toBe(true)

    await ownerPool().query('UPDATE commercial_contract SET cost_basis = $2 WHERE id = $1', [
      org.commercialContractId,
      'gross_plus_employer_ss',
    ])
    await service.compute(
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
      CTX,
    )
    const withSs = await service.read(
      await readerContext(WORK_PERIOD),
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
    )
    const ssRow = withSs.rows.find((row) => row.period === WORK_PERIOD)
    expect(ssRow, 'a gross_plus_employer_ss snapshot exists').toBeTruthy()
    expect(ssRow!.cost_basis).toBe('gross_plus_employer_ss')
    expect(
      new Dec(ssRow!.labour_cost).eq(new Dec(GROSS).add(EMPLOYER_SS)),
      'gross_plus_employer_ss adds the ss_employer_display share (0504:97)',
    ).toBe(true)
  })

  it('selects the current payroll run per contract across departments', async () => {
    const { org } = await seedTwoDepartmentPayrollWorld()
    const service = createProfitabilityService()
    await service.compute(
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
      CTX,
    )
    const read = await service.read(
      await readerContext(WORK_PERIOD),
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
    )
    const snapshot = read.rows.find((row) => row.period === WORK_PERIOD)
    expect(snapshot, 'a two-department snapshot exists').toBeTruthy()
    expect(new Dec(snapshot!.labour_cost).eq(new Dec(GROSS).add(EMPLOYER_SS).add('2000').add('285'))).toBe(true)
    expect(snapshot!.payroll_run_ids).toHaveLength(2)
  })

  it('computes and reads a client scope by document client id', async () => {
    const { org, contract } = await seedProfitabilityWorld()
    await ownerPool().query(
      'UPDATE employment_contract SET effective_to = $2::date WHERE id = $1',
      [contract.id, '2026-04-30'],
    )
    const service = createProfitabilityService()
    await service.compute(
      { scope_kind: 'client', scope_ref: org.clientId, from: FROM, to: TO },
      CTX,
    )
    const read = await service.read(
      await readerContext(WORK_PERIOD),
      { scope_kind: 'client', scope_ref: org.clientId, from: FROM, to: TO },
    )
    const snapshot = read.rows.find((row) => row.period === WORK_PERIOD)
    expect(snapshot, 'the client-scoped snapshot exists').toBeTruthy()
    expect(new Dec(snapshot!.revenue).eq(REVENUE)).toBe(true)
  })

  it('keeps commercial-document components when no employment contract is in force', async () => {
    const { org, contract } = await seedProfitabilityWorld()
    await ownerPool().query(
      'UPDATE employment_contract SET effective_to = $2::date WHERE id = $1',
      [contract.id, '2026-04-30'],
    )
    const service = createProfitabilityService()
    await service.compute(
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
      CTX,
    )
    const read = await service.read(
      await readerContext(WORK_PERIOD),
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
    )
    const snapshot = read.rows.find((row) => row.period === WORK_PERIOD)
    expect(snapshot, 'the contract-scoped snapshot exists').toBeTruthy()
    expect(new Dec(snapshot!.revenue).eq(REVENUE)).toBe(true)
    expect(new Dec(snapshot!.non_labour_cost).eq(NON_LABOUR)).toBe(true)
    expect(new Dec(snapshot!.labour_cost).isZero()).toBe(true)
  })

  it('treats yyyy-MM HTTP bounds as inclusive months', async () => {
    const { org } = await seedProfitabilityWorld()
    const service = createProfitabilityService()
    await service.compute(
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: '2026-01', to: '2026-12' },
      CTX,
    )
    const read = await service.read(
      await readerContext(WORK_PERIOD),
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: '2026-01', to: '2026-12' },
    )
    expect(read.rows).toHaveLength(12)
    expect(read.rows.map((row) => row.period)).toEqual([
      '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06',
      '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
    ])
  })
})
