import { commercialContractSuccessorSchema } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createCommercialContractService } from '../../../src/kernel/org/index.js'
import { createBillingLineService, createBillingRunService, createInvoiceService, createNonLaborService } from '../../../src/money/billing/index.js'
import { seedDraftRuleSet, seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { seedHolidayFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedContractFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  setPayableSeconds,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { insertRow, seedDocumentsWorld, writeContext } from '../../fixtures/p7/documents-world.js'
import { ownerPool } from '../../setup.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { seedLegacyApprovedMissingClassification } from '../../fixtures/approval/legacy-approved.js'

/**
 * `api/test/gates/p7/run-line-kinds.spec.ts` — gate.md rows 15, 18 and 19;
 * spec §§2.1–2.5, 2.7; W2-3, W2-5, W2-7 and delta items 2, 4, 7, 11, 12,
 * 14, 15, 16, 18, 20, 23 and 24.
 *
 * This file owns the run's subject shapes: approved-only selection, the four
 * non-attendance line kinds, snapshot re-runs, persisted manual decisions,
 * scope locks and the R-27 invoiced exclusion. It deliberately seeds phase-4
 * day classifications and phase-5 payroll rows only as inputs; the run writes
 * the billing lines under test.
 */

const HOUR = 3600
const PERIOD = '2026-07'

async function priceItem(options: {
  id: string
  priceListId: string
  titleId: string
  gradeId: string
  hourClass: string
  rate: string
  uom?: 'hour' | 'month'
  unconfirmed?: boolean
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO price_list_item
       (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom, unconfirmed)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, $8)`,
    [
      options.id,
      options.priceListId,
      options.titleId,
      options.gradeId,
      options.hourClass,
      options.rate,
      options.uom ?? 'hour',
      options.unconfirmed ?? false,
    ],
  )
}

type NoChainDepartment = {
  department_id: string
  department_name_ar: string
  site_name_ar: string
  client_id: string
  day_count: number
}

async function runCounts(runId: string): Promise<{
  records: number
  held: number
  no_rate: number
  approval_incomplete: number
  approval_incomplete_by_reason: Record<string, number>
  approval_no_chain_departments: NoChainDepartment[]
}> {
  const { rows } = await ownerPool().query<{ counts: {
    records: number
    held: number
    no_rate: number
    approval_incomplete: number
    approval_incomplete_by_reason: Record<string, number>
    approval_no_chain_departments: NoChainDepartment[]
  } }>(
    'SELECT counts FROM billing_run WHERE id = $1',
    [runId],
  )
  const counts = rows[0]?.counts
  if (!counts) throw new Error(`no counts for billing run ${runId}`)
  return counts
}

async function runTraceId(runId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ trace_id: string }>(
    'SELECT trace_id FROM billing_run WHERE id = $1',
    [runId],
  )
  const traceId = rows[0]?.trace_id
  if (!traceId) throw new Error(`run-line-kinds: no trace for billing run ${runId}`)
  return traceId
}

async function seededDay(options: {
  n: number
  date?: string
  payableSeconds?: number
  basicSeconds?: number
  overtimeSeconds?: number
  holidaySeconds?: number
  rosterDayKind?: 'work' | 'rest' | 'public_holiday' | 'unassigned'
  withClassification?: boolean
  billingReady?: boolean
  completeApproval?: boolean
}) {
  const subject = await seedEngineSubject({ n: options.n, billingReady: options.billingReady })
  const rules = await seedDraftRuleSet({})
  // A classified day is current only when its buckets sum to its payable (0408, PD-543).
  const payableSeconds = options.payableSeconds
    ?? (options.basicSeconds ?? 8 * HOUR) + (options.overtimeSeconds ?? 0) + (options.holidaySeconds ?? 0)
  const [record] = await seedAttendanceDays({
    contract: subject.contract,
    days: [{ date: options.date ?? `${PERIOD}-06`, payableSeconds, costChargedToDepartmentId: subject.org.openDepartmentId }],
  })
  if (!record) throw new Error('run-line-kinds: no attendance record')
  if (options.withClassification !== false) {
    await seedDayClassificationRows([
      {
        id: `DC-P7T09-${options.n}`,
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: record.entryDate,
        rosterSeconds: 8 * HOUR,
        rosterDayKind: options.rosterDayKind ?? 'work',
        basicSeconds: options.basicSeconds ?? 8 * HOUR,
        overtimeSeconds: options.overtimeSeconds ?? 0,
        restDaySeconds: 0,
        holidaySeconds: options.holidaySeconds ?? 0,
        authorisedOvertimeSeconds: options.overtimeSeconds ?? 0,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison',
        ruleSetId: rules.id,
        ruleSetVersion: 1,
      },
    ])
  }
  if (options.completeApproval !== false) {
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
  }
  return { subject, record, rules }
}

async function currentPayroll(options: {
  subject: Awaited<ReturnType<typeof seedEngineSubject>>
  lines: Parameters<typeof seedPayslipFixture>[0]['lines']
  accountingPeriodId?: string
  versionKind?: 'audit' | 'post_audit' | 'payment'
  sequence?: number
  payslipStatus?: 'computed' | 'halted' | 'approved' | 'settled' | 'held'
}) {
  await seedPayrollRuleLayer()
  const accountingPeriodId = options.accountingPeriodId ?? (await seedAccountingPeriodFixture({
    departmentId: options.subject.contract.departmentId ?? options.subject.org.openDepartmentId,
    yearMonth: PERIOD,
  })).id
  const run = await seedPayrollRunFixture({
    accountingPeriodId,
    versionKind: options.versionKind ?? 'payment',
    sequence: options.sequence ?? 1,
  })
  const payslip = await seedPayslipFixture({
    payrollRunId: run.id,
    personId: options.subject.person.id,
    contractId: options.subject.contract.id,
    periodRef: PERIOD,
    gross: '0.0000',
    deductions: '0.0000',
    net: '0.0000',
    status: options.payslipStatus,
    lines: options.lines,
  })
  return { run, payslip, accountingPeriodId }
}

async function insertRestEntitlement(payslipId: string, seconds: number): Promise<void> {
  await ownerPool().query(
    `INSERT INTO rest_entitlement
       (payslip_id, employed_days, calendar_days, roster_seconds, nominal_day_seconds,
        gap_seconds, proration_kind, completion_ratio, entitled_seconds, weeks,
        unclamped_gap_seconds)
     VALUES ($1, 31, 31, 0, 28800, $2, 'none', 1, $2, '[]'::jsonb, $2)`,
    [payslipId, seconds],
  )
}

describe('P7-T09 · billing run line kinds and re-run safety', () => {
  it('selects approved records only, and refuses a run over an approved record with no classification (PD-543)', async () => {
    const { subject, record } = await seededDay({ n: 101, withClassification: true, completeApproval: false })
    const service = createBillingRunService()
    const first = await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const incomplete = await runCounts(first.run_id)
    expect(incomplete.records, 'the trace retains the captured source population').toBe(1)
    expect(incomplete.approval_incomplete, 'a captured record is excluded from lines until approval').toBe(1)
    expect(incomplete.approval_incomplete_by_reason).toMatchObject({ no_chain: 1 })
    // PD-720 §6: the department behind the no_chain count is named, with its client, for the setup link.
    const { rows: names } = await ownerPool().query<{ department_name_ar: string; site_name_ar: string }>(
      `SELECT d.name_ar AS department_name_ar, s.name_ar AS site_name_ar
         FROM department d JOIN site s ON s.id = d.site_id WHERE d.id = $1`,
      [subject.org.openDepartmentId],
    )
    expect(incomplete.approval_no_chain_departments).toEqual([{
      department_id: subject.org.openDepartmentId,
      ...names[0],
      client_id: subject.org.clientId,
      day_count: 1,
    }])

    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    // Simulate a pre-gate approved-but-unclassified record through ownerPool. A live sign now
    // requires this classification to exist before the client can approve the sheet.
    await seedLegacyApprovedMissingClassification([record.id])
    await expect(
      service.start(
        { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
        writeCtx(),
      ),
    ).rejects.toMatchObject({ code: 'ClassificationIncomplete', details: { missing: 1, stale: 0 } })
    const { rows: lines } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void'`,
      [record.id],
    )
    expect(lines[0]?.n).toBe('0')
  })

  it('skips a record with no billing title but prices a titled record in the same contract', async () => {
    const subject = await seedEngineSubject({ n: 123, billingReady: false, billingTitleId: null })
    const otherPerson = await seedPersonFixture({ n: 124 })
    const otherContract = await seedContractFixture({
      n: 124,
      personId: otherPerson.id,
      siteId: subject.org.siteId,
      departmentId: subject.org.openDepartmentId,
      workPackageId: subject.org.workPackageId,
      jobTitleId: subject.lookups.jobTitleIds[0],
      gradeId: subject.lookups.gradeIds[0],
      billingTitleId: subject.lookups.billingTitleId,
    })
    await priceItem({
      id: 'PLIT-P7T09-NO-TITLE-REG',
      priceListId: subject.lookups.priceListId,
      titleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[0],
      hourClass: 'regular',
      rate: '2.5000',
    })
    const rules = await seedDraftRuleSet({})
    const [untitled] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: `${PERIOD}-12`, payableSeconds: 8 * HOUR }],
    })
    const [titled] = await seedAttendanceDays({
      contract: otherContract,
      days: [{ date: `${PERIOD}-12`, payableSeconds: 8 * HOUR }],
    })
    if (!untitled || !titled) throw new Error('run-line-kinds: missing no-title attendance')
    await seedDayClassificationRows([
      {
        id: 'DC-P7T09-NO-TITLE',
        attendanceRecordId: untitled.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: untitled.entryDate,
        rosterSeconds: 8 * HOUR,
        rosterDayKind: 'work',
        basicSeconds: 8 * HOUR,
        overtimeSeconds: 0,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 0,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison',
        ruleSetId: rules.id,
        ruleSetVersion: 1,
      },
      {
        id: 'DC-P7T09-NO-TITLE-OTHER',
        attendanceRecordId: titled.id,
        employmentContractId: otherContract.id,
        personId: otherPerson.id,
        entryDate: titled.entryDate,
        rosterSeconds: 8 * HOUR,
        rosterDayKind: 'work',
        basicSeconds: 8 * HOUR,
        overtimeSeconds: 0,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 0,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison',
        ruleSetId: rules.id,
        ruleSetVersion: 1,
      },
    ])
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })

    const run = await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    expect((await runCounts(run.run_id)).records).toBe(2)
    expect((await runCounts(run.run_id)).approval_no_chain_departments, 'a run with no blocked day names no department').toEqual([])
    const { rows: lines } = await ownerPool().query<{ attendance_record_id: string; status: string }>(
      `SELECT attendance_record_id, status FROM billing_line
        WHERE commercial_contract_id = $1 AND source_kind = 'attendance' AND status <> 'void'
        ORDER BY attendance_record_id`,
      [subject.org.commercialContractId],
    )
    expect(lines).toEqual([{ attendance_record_id: titled.id, status: 'draft' }])
    const { rows: trace } = await ownerPool().query<{ produced_value: { no_billing_title: number } }>(
      'SELECT produced_value FROM resolution_trace WHERE id = $1',
      [await runTraceId(run.run_id)],
    )
    expect(trace[0]?.produced_value.no_billing_title).toBe(1)
  })

  it('writes rest_pay once from the current payment payroll version', async () => {
    const { subject } = await seededDay({ n: 102 })
    await ownerPool().query('UPDATE commercial_contract SET bills_rest_pay = true WHERE id = $1', [subject.org.commercialContractId])
    const audit = await currentPayroll({ subject, versionKind: 'audit', lines: [{ lineType: 'rest_entitlement', hourClass: 'rest_entitlement', quantitySeconds: 4 * HOUR, exactAmount: '0.0000' }] })
    await insertRestEntitlement(audit.payslip.id, 4 * HOUR)
    const payment = await currentPayroll({ subject, accountingPeriodId: audit.accountingPeriodId, versionKind: 'payment', lines: [{ lineType: 'rest_entitlement', hourClass: 'rest_entitlement', quantitySeconds: 8 * HOUR, exactAmount: '0.0000' }] })
    await insertRestEntitlement(payment.payslip.id, 8 * HOUR)

    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ quantity_seconds: number; status: string }>(
      `SELECT quantity_seconds, status FROM billing_line
        WHERE commercial_contract_id = $1 AND source_kind = 'rest_pay' AND status <> 'void'`,
      [subject.org.commercialContractId],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.quantity_seconds).toBe(8 * HOUR)
    expect(rows[0]?.status).toBe('draft')
  })

  it('keeps a department run from creating rest pay for a contract in another department', async () => {
    const subject = await seedEngineSubject({ n: 113 })
    const otherPerson = await seedPersonFixture({ n: 114 })
    const otherContract = await seedContractFixture({
      n: 114,
      personId: otherPerson.id,
      siteId: subject.org.siteId,
      departmentId: subject.org.closedDepartmentId,
      workPackageId: subject.org.workPackageId,
      jobTitleId: subject.lookups.jobTitleIds[0],
      gradeId: subject.lookups.gradeIds[0],
      billingTitleId: subject.lookups.billingTitleId,
    })
    await ownerPool().query('UPDATE commercial_contract SET bills_rest_pay = true WHERE id = $1', [subject.org.commercialContractId])
    await priceItem({
      id: 'PLIT-P7T09-REST-SCOPE',
      priceListId: subject.lookups.priceListId,
      titleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[0],
      hourClass: 'rest_pay',
      rate: '5.0000',
    })
    await seedPayrollRuleLayer()
    const period = await seedAccountingPeriodFixture({
      departmentId: subject.org.openDepartmentId,
      yearMonth: PERIOD,
    })
    const payroll = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment' })
    const subjectSlip = await seedPayslipFixture({
      payrollRunId: payroll.id,
      personId: subject.person.id,
      contractId: subject.contract.id,
      periodRef: PERIOD,
      gross: '0.0000',
      deductions: '0.0000',
      net: '0.0000',
      lines: [{ lineType: 'rest_entitlement', hourClass: 'rest_entitlement', quantitySeconds: 8 * HOUR, exactAmount: '0.0000' }],
    })
    const otherSlip = await seedPayslipFixture({
      payrollRunId: payroll.id,
      personId: otherPerson.id,
      contractId: otherContract.id,
      periodRef: PERIOD,
      gross: '0.0000',
      deductions: '0.0000',
      net: '0.0000',
      lines: [{ lineType: 'rest_entitlement', hourClass: 'rest_entitlement', quantitySeconds: 16 * HOUR, exactAmount: '0.0000' }],
    })
    await insertRestEntitlement(subjectSlip.id, 8 * HOUR)
    await insertRestEntitlement(otherSlip.id, 16 * HOUR)

    await createBillingRunService().start(
      { scope: { department_id: subject.org.openDepartmentId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ employment_contract_id: string; quantity_seconds: number }>(
      `SELECT employment_contract_id, quantity_seconds FROM billing_line
        WHERE source_kind = 'rest_pay' AND status <> 'void'`,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.employment_contract_id).toBe(subject.contract.id)
    expect(rows[0]?.quantity_seconds).toBe(8 * HOUR)
  })

  it('reads rest entitlement from the current payroll run for each department contract', async () => {
    const subject = await seedEngineSubject({ n: 117 })
    const otherPerson = await seedPersonFixture({ n: 118 })
    const otherContract = await seedContractFixture({
      n: 118,
      personId: otherPerson.id,
      siteId: subject.org.siteId,
      departmentId: subject.org.closedDepartmentId,
      workPackageId: subject.org.workPackageId,
      jobTitleId: subject.lookups.jobTitleIds[0],
      gradeId: subject.lookups.gradeIds[0],
      billingTitleId: subject.lookups.billingTitleId,
    })
    await ownerPool().query(
      'UPDATE commercial_contract SET bills_rest_pay = true WHERE id = $1',
      [subject.org.commercialContractId],
    )
    await priceItem({
      id: 'PLIT-P7T09-REST-DEPARTMENTS',
      priceListId: subject.lookups.priceListId,
      titleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[0],
      hourClass: 'rest_pay',
      rate: '5.0000',
    })
    const first = await currentPayroll({
      subject,
      sequence: 1,
      lines: [{ lineType: 'rest_entitlement', hourClass: 'rest_entitlement', quantitySeconds: 8 * HOUR, exactAmount: '0.0000' }],
    })
    await insertRestEntitlement(first.payslip.id, 8 * HOUR)
    const otherSubject = { ...subject, person: otherPerson, contract: otherContract }
    const second = await currentPayroll({
      subject: otherSubject,
      sequence: 2,
      lines: [{ lineType: 'rest_entitlement', hourClass: 'rest_entitlement', quantitySeconds: 4 * HOUR, exactAmount: '0.0000' }],
    })
    await insertRestEntitlement(second.payslip.id, 4 * HOUR)

    await createBillingRunService().start(
      { scope: { site_id: subject.org.siteId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ employment_contract_id: string; quantity_seconds: number }>(
      `SELECT employment_contract_id, quantity_seconds FROM billing_line
        WHERE source_kind = 'rest_pay' AND status <> 'void'
        ORDER BY employment_contract_id`,
    )
    expect(rows).toHaveLength(2)
    expect(new Map(rows.map((row) => [row.employment_contract_id, row.quantity_seconds]))).toEqual(
      new Map([
        [subject.contract.id, 8 * HOUR],
        [otherContract.id, 4 * HOUR],
      ]),
    )
  })

  it('does not re-create a lump sum during work-package or site runs', async () => {
    const subject = await seedEngineSubject({ n: 120, billingReady: false })
    await priceItem({
      id: 'PLIT-P7T09-SITE-LUMP',
      priceListId: subject.lookups.priceListId,
      titleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[0],
      hourClass: 'regular',
      rate: '12.0000',
      uom: 'month',
    })
    const service = createBillingRunService()
    await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows: before } = await ownerPool().query<{ id: string; run_id: string | null }>(
      `SELECT id, run_id FROM billing_line
        WHERE commercial_contract_id = $1 AND source_kind = 'lump_sum' AND status <> 'void'`,
      [subject.org.commercialContractId],
    )
    expect(before).toHaveLength(1)
    await service.start(
      { scope: { work_package_id: subject.org.workPackageId }, period: PERIOD },
      writeCtx(),
    )
    await service.start(
      { scope: { site_id: subject.org.siteId }, period: PERIOD },
      writeCtx(),
    )
    const { rows: after } = await ownerPool().query<{ id: string; run_id: string | null; status: string }>(
      `SELECT id, run_id, status FROM billing_line
        WHERE commercial_contract_id = $1 AND source_kind = 'lump_sum' AND status <> 'void'`,
      [subject.org.commercialContractId],
    )
    expect(after).toEqual([{ ...before[0], status: 'draft' }])
  })

  it('uses the first-day lump version when a successor starts mid-month', async () => {
    const subject = await seedEngineSubject({ n: 125, billingReady: false })
    const { rows: source } = await ownerPool().query<{ series_id: string }>(
      'SELECT series_id FROM price_list WHERE id = $1',
      [subject.lookups.priceListId],
    )
    const seriesId = source[0]?.series_id
    if (!seriesId) throw new Error('run-line-kinds: missing mid-month source series')
    await priceItem({
      id: 'PLIT-P7T09-MIDMONTH-SOURCE',
      priceListId: subject.lookups.priceListId,
      titleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[0],
      hourClass: 'regular',
      rate: '6.2500',
      uom: 'month',
    })
    const successorId = 'PRCE-P7T09-MIDMONTH'
    await ownerPool().query(
      'UPDATE price_list SET valid_to = $2::date WHERE id = $1',
      [subject.lookups.priceListId, `${PERIOD}-15`],
    )
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status, created_by)
       VALUES ($1, $2, $3, $4, 'قائمة شهرية', $5::date, 'active', 'p7-t09')`,
      [successorId, subject.lookups.priceListId, subject.org.legalEntityId, subject.org.commercialContractId, `${PERIOD}-15`],
    )
    await priceItem({
      id: 'PLIT-P7T09-MIDMONTH-SUCCESSOR',
      priceListId: successorId,
      titleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[0],
      hourClass: 'regular',
      rate: '9.7500',
      uom: 'month',
    })

    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ amount: string; price_list_item_id: string | null }>(
      `SELECT amount::text AS amount, price_list_item_id FROM billing_line
        WHERE commercial_contract_id = $1 AND source_kind = 'lump_sum' AND status <> 'void'`,
      [subject.org.commercialContractId],
    )
    expect(rows).toEqual([{ amount: '6.2500', price_list_item_id: 'PLIT-P7T09-MIDMONTH-SOURCE' }])
  })

  it('serialises overlapping scopes around rest pay and an invoice', async () => {
    const { subject } = await seededDay({ n: 119 })
    await ownerPool().query(
      'UPDATE commercial_contract SET bills_rest_pay = true WHERE id = $1',
      [subject.org.commercialContractId],
    )
    const payroll = await currentPayroll({
      subject,
      lines: [{ lineType: 'rest_entitlement', hourClass: 'rest_entitlement', quantitySeconds: 8 * HOUR, exactAmount: '0.0000' }],
    })
    await insertRestEntitlement(payroll.payslip.id, 8 * HOUR)
    const service = createBillingRunService()
    await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    await service.start(
      { scope: { department_id: subject.org.openDepartmentId }, period: PERIOD },
      writeCtx(),
    )
    const { rows: afterOverlap } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM billing_line
        WHERE employment_contract_id = $1 AND source_kind = 'rest_pay' AND status <> 'void'`,
      [subject.contract.id],
    )
    expect(afterOverlap).toHaveLength(1)
    expect(afterOverlap[0]?.status).toBe('draft')

    const issuer = await seedUser({ id: 'P7T09-OVERLAP-ISSUER' })
    const issuerContext = writeCtx({ actorId: issuer.id })
    const invoice = await createInvoiceService().createDraft(
      {
        commercial_contract_id: subject.org.commercialContractId,
        work_package_id: subject.org.workPackageId,
        period: PERIOD,
      },
      issuerContext,
    )
    await createInvoiceService().issue(invoice.invoice.id, {}, issuerContext)
    await expect(
      service.start(
        { scope: { site_id: subject.org.siteId }, period: PERIOD },
        writeCtx(),
      ),
    ).resolves.toBeTruthy()
    const { rows: afterIssue } = await ownerPool().query<{ id: string; status: string; invoice_id: string | null }>(
      `SELECT id, status, invoice_id FROM billing_line
        WHERE employment_contract_id = $1 AND source_kind = 'rest_pay' AND status <> 'void'`,
      [subject.contract.id],
    )
    expect(afterIssue).toHaveLength(1)
    expect(afterIssue[0]?.status).toBe('invoiced')
    expect(afterIssue[0]?.invoice_id).toBe(invoice.invoice.id)
  })

  it('recognises holiday allowance per holiday: a recognised one bills as holiday_unworked, an unrecognised one does not', async () => {
    // PD-673 R10 (3 Oct) — the two holidays below are UNWORKED, so they are DAY STATES. Neither
    // has an `attendance_record`: a record with no effective segment is refused at COMMIT by
    // `attendance_record_has_effective_segment` (1150:342-375), and a TYPED ZERO is precisely
    // what R10 retired. So neither has a `day_classification` row either, and the allowance
    // they used to be priced through is gone.
    //
    // The holiday therefore lives where the day state lives — the roster's `public_holiday`
    // pattern days plus the client's recognition in the holiday calendar. That is the landed
    // F4 shape (study §12.4b option (a)): the rule is the PURE
    // `operations/holiday/unworked-allowance.ts`, read per date off the roster, and billing
    // asks it for the same money. WHAT THIS CASE PROTECTS IS UNCHANGED — «is THIS holiday
    // recognised as a holiday for the client?» — and it is still answered per holiday: the
    // first bills its own 8 h as `holiday_unworked`, the second is not recognised and bills
    // nothing. (The old title's «DD-8 fallback for the missing row» had no missing row in its
    // body — both dates carried an explicit recognition — so the fallback it named was never
    // exercised here; `missingHolidayRecognition` keeps its own coverage.)
    const subject = await seedEngineSubject({ n: 103 })
    const cover = await seedRosterCoverFixture({ contractIds: [subject.contract.id], period: PERIOD, hours: 8 })
    // PD-66: convert WORK days only, keeping their seconds — the same statement the p5 month
    // fixture uses, so the two cannot drift. The day's own 8 h is the allowance's worth
    // (`unworked-allowance.ts`: the roster seconds ARE the day's own).
    await ownerPool().query(
      `UPDATE pattern_day SET day_kind = 'public_holiday'
        WHERE roster_pattern_id = $1 AND date = ANY($2::date[]) AND day_kind = 'work'`,
      [cover.patternId, [`${PERIOD}-10`, `${PERIOD}-11`]],
    )
    const { rows: holidays } = await ownerPool().query<{ date: string }>(
      `SELECT to_char(date, 'YYYY-MM-DD') AS date
         FROM pattern_day
        WHERE roster_pattern_id = $1 AND day_kind = 'public_holiday'
        ORDER BY date`,
      [cover.patternId],
    )
    expect(holidays.map((row) => row.date), 'both holidays are roster days, with seconds of their own').toEqual([
      `${PERIOD}-10`,
      `${PERIOD}-11`,
    ])
    const { rows: noRecords } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = ANY($2::date[])`,
      [subject.contract.id, [`${PERIOD}-10`, `${PERIOD}-11`]],
    )
    expect(noRecords[0]?.n, 'R10 — an unworked holiday is not a record').toBe('0')

    await priceItem({
      id: 'PLIT-P7T09-HOLIDAY-G0',
      priceListId: subject.lookups.priceListId,
      titleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[2],
      hourClass: 'holiday_unworked',
      rate: '3.7500',
    })
    await seedHolidayFixture({
      n: 1,
      dates: [`${PERIOD}-10`],
      recognitions: [{ commercialContractId: subject.org.commercialContractId, recognised: true, billingTreatment: 'as_holiday' }],
    })
    // The second holiday is explicitly not recognised; only the first 8 h may bill.
    await seedHolidayFixture({
      n: 2,
      dates: [`${PERIOD}-11`],
      recognitions: [{ commercialContractId: subject.org.commercialContractId, recognised: false, billingTreatment: 'not_billed' }],
    })
    // Payroll's own aggregate for the block: the 16 h the entitlement is worth across BOTH
    // days. It is the cap the dated rows may not exceed, not their source, so it stays put.
    const payroll = await currentPayroll({
      subject,
      lines: [{ lineType: 'holiday_allowance', hourClass: 'holiday_allowance', quantitySeconds: 16 * HOUR, exactAmount: '0.0000' }],
    })
    expect(payroll.payslip.id).toBeTruthy()

    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ quantity_seconds: number; hour_class: string }>(
      `SELECT quantity_seconds, hour_class FROM billing_line
        WHERE commercial_contract_id = $1 AND source_kind = 'holiday_unworked' AND status <> 'void'`,
      [subject.org.commercialContractId],
    )
    expect(rows, 'only the recognised holiday bills, and it bills once').toHaveLength(1)
    expect(rows[0]?.hour_class).toBe('holiday_unworked')
    expect(rows[0]?.quantity_seconds).toBe(8 * HOUR)
  })

  it('prices a lump sum from the in-force version of the selected price-list lineage', async () => {
    const subject = await seedEngineSubject({ n: 104 })
    const { rows: source } = await ownerPool().query<{ series_id: string }>(
      'SELECT series_id FROM price_list WHERE id = $1',
      [subject.lookups.priceListId],
    )
    const seriesId = source[0]?.series_id
    if (!seriesId) throw new Error('run-line-kinds: missing source series')
    await ownerPool().query('UPDATE price_list SET valid_to = $2::date WHERE id = $1', [subject.lookups.priceListId, `${PERIOD}-01`])
    const successorId = 'PRCE-P7T09-SUCCESSOR'
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status, created_by)
       VALUES ($1, $2, $3, $4, 'قائمة شهرية', $5::date, 'active', 'p7-t09')`,
      [successorId, seriesId, subject.org.legalEntityId, subject.org.commercialContractId, `${PERIOD}-01`],
    )
    await priceItem({
      id: 'PLIT-P7T09-MONTH',
      priceListId: successorId,
      titleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[2],
      hourClass: 'regular',
      rate: '7.2500',
      uom: 'month',
    })

    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ amount: string; price_list_item_id: string; uom: string }>(
      `SELECT amount::text AS amount, price_list_item_id, uom FROM billing_line
        WHERE commercial_contract_id = $1 AND source_kind = 'lump_sum' AND status <> 'void'`,
      [subject.org.commercialContractId],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.amount).toBe('7.2500')
    expect(rows[0]?.price_list_item_id).toBe('PLIT-P7T09-MONTH')
    expect(rows[0]?.uom).toBe('month')
  })

  it('prices a successor lump sum from its inherited predecessor list', async () => {
    const subject = await seedEngineSubject({ n: 126 })
    const inheritedListId = subject.lookups.priceListId
    const { rows: source } = await ownerPool().query<{ series_id: string }>(
      'SELECT series_id FROM price_list WHERE id = $1',
      [inheritedListId],
    )
    if (!source[0]?.series_id) throw new Error('run-line-kinds: missing inherited price-list series')
    await priceItem({
      id: 'PLIT-P7T09-SUCCESSOR-MONTH',
      priceListId: inheritedListId,
      titleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[1],
      hourClass: 'regular',
      rate: '8.7500',
      uom: 'month',
    })
    const { successor } = await createCommercialContractService().createSuccessor(
      subject.org.commercialContractId,
      commercialContractSuccessorSchema.parse({
        effective_from: `${PERIOD}-01`,
        billable_default: false,
      }),
      writeCtx({ legalEntityId: subject.org.legalEntityId }),
    )
    await ownerPool().query('UPDATE work_package SET commercial_contract_id = $2 WHERE id = $1', [
      subject.org.workPackageId,
      successor.id,
    ])

    await createBillingRunService().start(
      { scope: { commercial_contract_id: successor.id }, period: PERIOD },
      writeCtx(),
    )

    const { rows } = await ownerPool().query<{
      commercial_contract_id: string
      amount: string
      price_list_item_id: string | null
      uom: string
    }>(
      `SELECT commercial_contract_id, amount::text AS amount, price_list_item_id, uom
         FROM billing_line
        WHERE commercial_contract_id = $1 AND source_kind = 'lump_sum' AND status <> 'void'`,
      [successor.id],
    )
    expect(rows).toEqual([{
      commercial_contract_id: successor.id,
      amount: '8.7500',
      price_list_item_id: 'PLIT-P7T09-SUCCESSOR-MONTH',
      uom: 'month',
    }])
  })

  it('does not duplicate a usage that T07b already linked to a billing line', async () => {
    const world = await seedDocumentsWorld()
    const itemId = 'NLIT-P7T09-ALREADY'
    const seriesId = 'NLIS-P7T09-ALREADY'
    await insertRow('non_labor_item_series', {
      id: seriesId,
      legal_entity_id: world.org.legalEntityId,
      commercial_contract_id: world.org.commercialContractId,
    })
    await insertRow('non_labor_item', {
      id: itemId,
      commercial_contract_id: world.org.commercialContractId,
      series_id: seriesId,
      kind_id: world.lookups.nonLaborKindIds[0],
      description_ar: 'استخدام سابق',
      uom: 'unit',
      unit_rate: '100.0000',
      valid_from: `${PERIOD}-01`,
    })
    const usage = await createNonLaborService().recordUsage(
      {
        series_id: seriesId,
        work_package_id: world.org.workPackageId,
        used_on: `${PERIOD}-15`,
        quantity: '2.0000',
      },
      writeContext(world.readerUserId),
    )
    await createBillingRunService().start(
      { scope: { commercial_contract_id: world.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ n: string; run_id: string | null }>(
      `SELECT count(*)::text AS n, min(run_id) AS run_id FROM billing_line
        WHERE non_labor_usage_id = $1 AND status <> 'void'`,
      [usage.usage.id],
    )
    expect(rows[0]?.n).toBe('1')
    expect(rows[0]?.run_id).toBeNull()
  })

  it('keeps a retired non-labor item in force for usage dated before retirement', async () => {
    const subject = await seedEngineSubject({ n: 105 })
    const recorder = await seedUser({ id: 'P7T09-RECORDER' })
    const itemId = 'NLIT-P7T09-RETIRED'
    const seriesId = 'NLIS-P7T09-RETIRED'
    await ownerPool().query(
      `INSERT INTO non_labor_item_series (id, legal_entity_id, commercial_contract_id)
       SELECT $1, legal_entity_id, id FROM commercial_contract WHERE id = $2`,
      [seriesId, subject.org.commercialContractId],
    )
    await ownerPool().query(
      `INSERT INTO non_labor_item
         (id, commercial_contract_id, series_id, kind_id, description_ar, uom, unit_rate,
          valid_from, retired_at, created_by)
       VALUES ($1, $2, $3, $4, 'بند مؤرشف لاحقاً', 'unit', 11.0000,
               '2026-01-01', '2026-07-20T00:00:00+00', 'p7-t09')`,
      [itemId, subject.org.commercialContractId, seriesId, subject.lookups.nonLaborKindIds[0]],
    )
    await ownerPool().query(
      `INSERT INTO non_labor_usage
         (id, non_labor_item_id, work_package_id, commercial_contract_id, period, used_on,
          quantity, unit_rate, recorded_by)
       VALUES ('NLUS-P7T09-RETIRED', $1, $2, $3, $4, '2026-07-10', 2.0000, 11.0000, $5)`,
      [itemId, subject.org.workPackageId, subject.org.commercialContractId, PERIOD, recorder.id],
    )
    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ amount: string; price_list_item_id: string | null }>(
      `SELECT amount::text AS amount, price_list_item_id FROM billing_line
        WHERE non_labor_usage_id = 'NLUS-P7T09-RETIRED' AND status <> 'void'`,
    )
    expect(rows[0]?.amount).toBe('22.0000')
    expect(rows[0]?.price_list_item_id).toBeNull()
  })

  it('clears a run-created usage pointer when its non-labor line is voided for a re-price', async () => {
    const subject = await seedEngineSubject({ n: 115 })
    const recorder = await seedUser({ id: 'P7T09-RECORDER-2' })
    const itemId = 'NLIT-P7T09-RERUN'
    const seriesId = 'NLIS-P7T09-RERUN'
    await ownerPool().query(
      `INSERT INTO non_labor_item_series (id, legal_entity_id, commercial_contract_id)
       SELECT $1, legal_entity_id, id FROM commercial_contract WHERE id = $2`,
      [seriesId, subject.org.commercialContractId],
    )
    await ownerPool().query(
      `INSERT INTO non_labor_item
         (id, commercial_contract_id, series_id, kind_id, description_ar, uom, unit_rate,
          valid_from, created_by)
       VALUES ($1, $2, $3, $4, 'إعادة تسعير', 'unit', 9.0000,
               '2026-01-01', 'p7-t09')`,
      [itemId, subject.org.commercialContractId, seriesId, subject.lookups.nonLaborKindIds[0]],
    )
    await ownerPool().query(
      `INSERT INTO non_labor_usage
         (id, non_labor_item_id, work_package_id, commercial_contract_id, period, used_on,
          quantity, unit_rate, recorded_by)
       VALUES ('NLUS-P7T09-RERUN', $1, $2, $3, $4, '2026-07-10', 2.0000, 9.0000, $5)`,
      [itemId, subject.org.workPackageId, subject.org.commercialContractId, PERIOD, recorder.id],
    )
    const service = createBillingRunService()
    const first = await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows: before } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM billing_line
        WHERE non_labor_usage_id = 'NLUS-P7T09-RERUN' AND status <> 'void'`,
    )
    const oldLine = before[0]?.id
    if (!oldLine) throw new Error('run-line-kinds: run did not create non-labor line')
    await ownerPool().query(
      `UPDATE non_labor_usage SET quantity = 3.0000 WHERE id = 'NLUS-P7T09-RERUN'`,
    )
    const second = await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    expect(second.run_id).not.toBe(first.run_id)
    const { rows: lines } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM billing_line
        WHERE non_labor_usage_id = 'NLUS-P7T09-RERUN' ORDER BY created_at, id`,
    )
    expect(lines.find((line) => line.id === oldLine)?.status).toBe('void')
    const live = lines.find((line) => line.status !== 'void')
    expect(live).toBeTruthy()
    const { rows: usage } = await ownerPool().query<{ billing_line_id: string | null }>(
      `SELECT billing_line_id FROM non_labor_usage WHERE id = 'NLUS-P7T09-RERUN'`,
    )
    expect(usage[0]?.billing_line_id).toBe(live?.id)
  })

  it('rejects making a held line billable, while allowing a held line to be marked not billable', async () => {
    const { subject, record } = await seededDay({ n: 106, billingReady: false })
    const service = createBillingRunService()
    await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows: held } = await ownerPool().query<{ id: string; status: string; cost_charged_to_department_id: string | null }>(
      `SELECT id, status, cost_charged_to_department_id FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void'`,
      [record.id],
    )
    const line = held[0]
    if (!line) throw new Error('run-line-kinds: no held line')
    expect(line.status).toBe('held')
    const reason = await seedReasonCode({ domain: 'billing', code: 'P7T09_BILLABLE' })
    await expect(
      createBillingLineService().setBillable(
        line.id,
        { billable: true, reason_code_id: reason },
        writeCtx(),
      ),
    ).rejects.toMatchObject({ code: 'HeldLines' })
    await createBillingLineService().setBillable(
      line.id,
      { billable: false, reason_code_id: reason },
      writeCtx(),
    )
    const { rows: changed } = await ownerPool().query<{ billable: boolean; cost_charged_to_department_id: string | null }>(
      'SELECT billable, cost_charged_to_department_id FROM billing_line WHERE id = $1',
      [line.id],
    )
    expect(changed[0]?.billable).toBe(false)
    expect(changed[0]?.cost_charged_to_department_id).toBe(subject.org.openDepartmentId)
  })

  it('persists a per-class billable decision and cost department across a changed-input re-price', async () => {
    const { subject, record } = await seededDay({ n: 116, overtimeSeconds: 2 * HOUR, billingReady: false })
    await priceItem({
      id: 'PLIT-P7T09-BILLABLE-REGULAR',
      priceListId: subject.lookups.priceListId,
      titleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[0],
      hourClass: 'regular',
      rate: '2.5000',
    })
    await priceItem({
      id: 'PLIT-P7T09-BILLABLE-OT',
      priceListId: subject.lookups.priceListId,
      titleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[0],
      hourClass: 'overtime',
      rate: '3.0000',
    })
    const service = createBillingRunService()
    const first = await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows: initial } = await ownerPool().query<{ id: string; hour_class: string; billable: boolean }>(
      `SELECT id, hour_class, billable FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void' ORDER BY hour_class`,
      [record.id],
    )
    expect(initial.map((line) => line.hour_class)).toEqual(['overtime', 'regular'])
    const regular = initial.find((line) => line.hour_class === 'regular')
    const overtime = initial.find((line) => line.hour_class === 'overtime')
    if (!regular || !overtime) throw new Error('run-line-kinds: multi-class lines are missing')
    const reason = await seedReasonCode({ domain: 'billing', code: 'P7T09_BILLABLE_CLASS' })
    await createBillingLineService().setBillable(
      regular.id,
      {
        billable: false,
        cost_charged_to_department_id: subject.org.closedDepartmentId,
        reason_code_id: reason,
      },
      writeCtx(),
    )
    await ownerPool().query(
      `UPDATE day_classification
          SET basic_seconds = 7 * 3600, actual_seconds = 9 * 3600
        WHERE attendance_record_id = $1`,
      [record.id],
    )
    await setPayableSeconds(record.id, 9 * HOUR)
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    const second = await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    expect(second.run_id).not.toBe(first.run_id)
    const { rows: live } = await ownerPool().query<{
      hour_class: string
      billable: boolean
      cost_charged_to_department_id: string | null
    }>(
      `SELECT hour_class, billable, cost_charged_to_department_id FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void' ORDER BY hour_class`,
      [record.id],
    )
    expect(live).toHaveLength(2)
    expect(live.find((line) => line.hour_class === 'regular')).toMatchObject({
      billable: false,
      cost_charged_to_department_id: subject.org.closedDepartmentId,
    })
    expect(live.find((line) => line.hour_class === 'overtime')).toMatchObject({ billable: true })
  })

  it('re-prices a held record-wide title override and leaves the replacement draft', async () => {
    const { subject, record } = await seededDay({ n: 107, overtimeSeconds: 2 * HOUR, billingReady: false })
    const first = await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM billing_line WHERE attendance_record_id = $1 AND status <> 'void'`,
      [record.id],
    )
    const oldLine = rows[0]
    if (!oldLine) throw new Error('run-line-kinds: no held line for title override')
    const substituteTitle = subject.lookups.jobTitleIds[1]
    await priceItem({
      id: 'PLIT-P7T09-OVERRIDE-REGULAR',
      priceListId: subject.lookups.priceListId,
      titleId: substituteTitle,
      gradeId: subject.lookups.gradeIds[0],
      hourClass: 'regular',
      rate: '4.0000',
    })
    await priceItem({
      id: 'PLIT-P7T09-OVERRIDE-OT',
      priceListId: subject.lookups.priceListId,
      titleId: substituteTitle,
      gradeId: subject.lookups.gradeIds[0],
      hourClass: 'overtime',
      rate: '4.5000',
    })
    const reason = await seedReasonCode({ domain: 'billing', code: 'P7T09_TITLE' })
    const replacement = await createBillingLineService().setTitleOverride(
      oldLine.id,
      {
        billing_title_id: substituteTitle,
        reason_code_id: reason,
        evidence_key: 'p7/t09/held-title',
        note: 'the whole record uses the substitute title',
      },
      writeCtx(),
    )
    expect(replacement.status).toBe('draft')
    expect(replacement.billable, 'a title override that fixes no_rate uses the pricer default').toBe(true)
    expect(replacement.billing_title_id).toBe(substituteTitle)
    const { rows: old } = await ownerPool().query<{ status: string }>('SELECT status FROM billing_line WHERE id = $1', [oldLine.id])
    expect(old[0]?.status).toBe('void')
    await ownerPool().query(
      `UPDATE day_classification SET basic_seconds = 7 * 3600, actual_seconds = 9 * 3600
        WHERE attendance_record_id = $1`,
      [record.id],
    )
    await setPayableSeconds(record.id, 9 * HOUR)
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    const second = await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    expect(second.run_id).not.toBe(first.run_id)
    const { rows: live } = await ownerPool().query<{ n: string; run_id: string | null; billing_title_id: string; hour_class: string; status: string; billable: boolean }>(
      `SELECT count(*) OVER ()::text AS n, run_id, billing_title_id, hour_class, status, billable
        FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void'
        ORDER BY hour_class`,
      [record.id],
    )
    expect(live).toHaveLength(2)
    expect(live.every((line) => line.billing_title_id === substituteTitle && line.status === 'draft')).toBe(true)
    expect(live.every((line) => line.billable)).toBe(true)
    expect(live.every((line) => line.run_id === second.run_id)).toBe(true)
    expect(live.map((line) => line.hour_class)).toEqual(['overtime', 'regular'])
  })

  it('excludes any record with an invoiced original from a later billing run', async () => {
    const { subject, record } = await seededDay({ n: 108 })
    const runService = createBillingRunService()
    const issuer = await seedUser({ id: 'P7T09-ISSUER' })
    const issuerContext = writeCtx({ actorId: issuer.id })
    const first = await runService.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      issuerContext,
    )
    const draft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: subject.org.commercialContractId,
        work_package_id: subject.org.workPackageId,
        period: PERIOD,
      },
      issuerContext,
    )
    await createInvoiceService().issue(draft.invoice.id, {}, issuerContext)
    await ownerPool().query(
      `UPDATE day_classification
          SET basic_seconds = 7 * 3600, actual_seconds = 7 * 3600, computed_at = now()
        WHERE attendance_record_id = $1`,
      [record.id],
    )
    await setPayableSeconds(record.id, 7 * HOUR)
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    // Mutate phase-4 directly: this regression proves the run itself refreshes T06
    // before its post-commit detector reads the invoiced record.
    const second = await runService.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      issuerContext,
    )
    expect(second.run_id).not.toBe(first.run_id)
    const { rows } = await ownerPool().query<{ status: string; n: string }>(
      `SELECT status, count(*)::text AS n FROM billing_line
        WHERE attendance_record_id = $1 AND source_kind = 'attendance'
          AND adjusts_billing_line_id IS NULL
        GROUP BY status`,
      [record.id],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.status).toBe('invoiced')
    expect(rows[0]?.n).toBe('1')
    expect((await runCounts(second.run_id)).records).toBe(1)
    const traceId = await runTraceId(second.run_id)
    const { rows: trace } = await ownerPool().query<{ produced_value: { invoiced_originals: number } }>(
      'SELECT produced_value FROM resolution_trace WHERE id = $1',
      [traceId],
    )
    expect(trace[0]?.produced_value.invoiced_originals).toBe(1)
    const { rows: detected } = await ownerPool().query<{ id: string }>(
      `SELECT bc.id FROM billing_correction bc
        JOIN billing_line bl ON bl.id = bc.original_billing_line_id
        WHERE bl.attendance_record_id = $1
        ORDER BY id`,
      [record.id],
    )
    expect(detected).toHaveLength(1)
    const { rows: correctionDelta } = await ownerPool().query<{ hour_class: string; quantity_seconds: string }>(
      `SELECT bl.hour_class, bl.quantity_seconds::text
         FROM billing_correction bc
         JOIN billing_line bl ON bl.id = bc.adjusting_billing_line_id
        WHERE bc.id = $1`,
      [detected[0]!.id],
    )
    expect(correctionDelta.map((line) => `${line.hour_class}:${line.quantity_seconds}`)).toEqual(['regular:-3600'])
    const { rows: detectorTrace } = await ownerPool().query<{ produced_value: { correction_detection: { correction_ids: string[] } } }>(
      'SELECT produced_value FROM resolution_trace WHERE id = $1',
      [traceId],
    )
    expect(detectorTrace[0]?.produced_value.correction_detection.correction_ids).toEqual([detected[0]!.id])
    const third = await runService.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      issuerContext,
    )
    expect(third.run_id).toBe(second.run_id)
    const { rows: unchanged } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM billing_correction bc
         JOIN billing_line bl ON bl.id = bc.original_billing_line_id
        WHERE bl.attendance_record_id = $1`,
      [record.id],
    )
    expect(unchanged[0]?.n).toBe('1')
  })

  it('voids lines and the old run when a record leaves the approved candidate set', async () => {
    const { subject, record } = await seededDay({ n: 109 })
    const service = createBillingRunService()
    const first = await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    await setPayableSeconds(record.id, 9 * HOUR)
    const second = await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    expect(second.run_id).not.toBe(first.run_id)
    const { rows: lines } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM billing_line WHERE attendance_record_id = $1',
      [record.id],
    )
    expect(lines.every((line) => line.status === 'void')).toBe(true)
    const { rows: oldRun } = await ownerPool().query<{ status: string }>('SELECT status FROM billing_run WHERE id = $1', [first.run_id])
    expect(oldRun[0]?.status).toBe('void')
  })

  it('voids a contract-run attendance line when a site run sees its record reopened', async () => {
    const { subject, record } = await seededDay({ n: 126 })
    const service = createBillingRunService()
    await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    await setPayableSeconds(record.id, 9 * HOUR)
    await service.start(
      { scope: { site_id: subject.org.siteId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM billing_line
        WHERE attendance_record_id = $1 AND source_kind = 'attendance' AND adjusts_billing_line_id IS NULL`,
      [record.id],
    )
    expect(rows).toEqual([{ status: 'void' }])
  })

  it('A → B → A opens a third run because the first run owns voided lines', async () => {
    const { subject, record } = await seededDay({ n: 110 })
    const service = createBillingRunService()
    const input = { scope: { commercial_contract_id: subject.org.commercialContractId } as const, period: PERIOD }
    const a = await service.start(input, writeCtx())
    await ownerPool().query(
      `UPDATE day_classification SET basic_seconds = 7 * 3600, actual_seconds = 7 * 3600
        WHERE attendance_record_id = $1`,
      [record.id],
    )
    await setPayableSeconds(record.id, 7 * HOUR)
    const b = await service.start(input, writeCtx())
    await ownerPool().query(
      `UPDATE day_classification SET basic_seconds = 8 * 3600, actual_seconds = 8 * 3600
        WHERE attendance_record_id = $1`,
      [record.id],
    )
    await setPayableSeconds(record.id, 8 * HOUR)
    const again = await service.start(input, writeCtx())
    expect(b.run_id).not.toBe(a.run_id)
    expect(again.run_id).not.toBe(a.run_id)
    expect(again.run_id).not.toBe(b.run_id)
    const { rows } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM billing_run WHERE id = $1',
      [a.run_id],
    )
    expect(rows[0]?.status).toBe('void')
  })

  it('concurrent same-snapshot starts return one run under the contract-period advisory lock', async () => {
    const { subject } = await seededDay({ n: 111 })
    const input = { scope: { commercial_contract_id: subject.org.commercialContractId } as const, period: PERIOD }
    const [left, right] = await Promise.all([
      createBillingRunService().start(input, writeCtx()),
      createBillingRunService().start(input, writeCtx()),
    ])
    expect(left.run_id).toBe(right.run_id)
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM billing_run
        WHERE scope_kind = 'commercial_contract' AND scope_ref = $1 AND period = $2 AND status <> 'void'`,
      [subject.org.commercialContractId, PERIOD],
    )
    expect(rows[0]?.n).toBe('1')
  })
})
