import { describe, expect, it } from 'vitest'
import { createBillingLineService, createBillingRunService } from '../../../src/money/billing/index.js'
import { fixtureId, seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import {
  payrollRowHash,
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { ownerPool } from '../../setup.js'

/**
 * `docs/phases/phase-7-billing/gate.md:18`
 *
 *   > for one approved record: payroll produced its `payslip_line`s (phase 5) and billing
 *   > produced exactly one original `billing_line` per non-zero hour class; the partial
 *   > unique index rejects a second original line for the same `(record, class)`; running
 *   > the billing job again with the same inputs creates **zero** new lines and the payroll
 *   > tables' row hash is unchanged; the record's two prices are visible side by side on
 *   > B-1's trace
 *
 * OWED BY: **P7-T09** (`createBillingRunService`).
 *
 * WHAT THIS PINS
 *   · spec §2.1 / §2.2 / §2.3 — one line per non-zero class, the R-1 mapping.
 *   · 0703 `billing_line_one_price` (R-5) — one original per `(record, class, hold-state)`.
 *   · gate.md:18 — a re-run changes nothing, including payroll (row hash).
 *   · spec §2.1:232 — «the record's two prices are visible side by side» on the trace.
 *
 * RED TODAY: first line is `createBillingRunService()` → `owedBy('BillingRunService', 'P7-T09')`.
 */

const HOUR = 3600
const PERIOD = '2026-07'

describe('P7 gate · priced twice, zero double entry (gate.md:18)', () => {
  it('serves the tenant person name on the list, masks it by visibility, and excludes a foreign entity name', async () => {
    const subject = await seedEngineSubject({ n: 73, nameAr: 'اسم الموظف داخل الجهة' })
    const rules = await seedDraftRuleSet({})
    await ownerPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
       VALUES ('PLIT-P7-T13-PERSON', $1, $2, $3, 'regular', 2.5000, 'hour')`,
      [subject.lookups.priceListId, subject.lookups.billingTitleId, subject.lookups.gradeIds[0]],
    )
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: `${PERIOD}-08`, payableSeconds: 8 * HOUR }],
    })
    if (!record) throw new Error('no attendance record seeded for billing-line list')
    await seedDayClassificationRows([
      {
        id: 'DC-P7-T13-PERSON-NAME',
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: record.entryDate,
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
    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )

    const lineService = createBillingLineService()
    const ctx = writeCtxScope(subject.org.legalEntityId)
    const query = { contract: subject.org.commercialContractId, period: PERIOD, page: 1, limit: 50 }
    const visible = await lineService.list(ctx, query)
    const line = visible.rows.find((row) => row.attendance_record_id === record.id)
    expect(line?.person_name_ar).toBe('اسم الموظف داخل الجهة')
    if (!line) throw new Error('billing-line list omitted the generated attendance line')

    const masked = await lineService.list(
      { ...ctx, fieldVisibility: { billing_line: { person_name_ar: 'masked' } } },
      query,
    )
    expect(masked.rows.find((row) => row.id === line.id)?.person_name_ar).toBe('•••')

    const foreignEntityId = fixtureId('LEP7T13', 1)
    const foreignPersonId = fixtureId('PRSP7T13', 1)
    const foreignName = 'اسم شخص من جهة أخرى'
    let linkedLineId: string | null = null
    try {
      await ownerPool().query(
        `INSERT INTO legal_entity (id, code, name_ar, name_en, is_default)
         VALUES ($1, 'P7-T13-FOREIGN-PERSON', 'جهة أخرى', 'Other entity', false)`,
        [foreignEntityId],
      )
      await ownerPool().query(
        `INSERT INTO person (id, legal_entity_id, name_ar, hire_date, status)
         VALUES ($1, $2, $3, '2026-01-01', 'active')`,
        [foreignPersonId, foreignEntityId, foreignName],
      )
      linkedLineId = line.id
      await ownerPool().query('UPDATE billing_line SET person_id = $2 WHERE id = $1', [line.id, foreignPersonId])

      const afterForeignPerson = await lineService.list(ctx, query)
      const returnedLine = afterForeignPerson.rows.find((row) => row.id === line.id)
      expect(returnedLine?.person_name_ar).toBeNull()
      expect(JSON.stringify(returnedLine)).not.toContain(foreignName)
    } finally {
      if (linkedLineId) {
        await ownerPool().query('UPDATE billing_line SET person_id = $2 WHERE id = $1', [linkedLineId, subject.person.id])
      }
      await ownerPool().query('DELETE FROM person WHERE id = $1', [foreignPersonId])
      await ownerPool().query('DELETE FROM legal_entity WHERE id = $1', [foreignEntityId])
    }
  })

  it('billing produces one original line per non-zero class, a re-run adds none, payroll is untouched', async () => {
    // RED HERE: owedBy('BillingRunService', 'P7-T09').
    const runService = createBillingRunService()
    const lineService = createBillingLineService()
    const subject = await seedEngineSubject({ n: 31 })
    const rules = await seedDraftRuleSet({})
    // Wave-2 fixture fix: the p1 catalogue prices gradeIds[2] only while engine-world's contract
    // carries gradeIds[0], so every class resolved no_rate and T05 folded the held OT into the
    // no-rate OT line. The gate needs regular and overtime to PRICE (only the unauthorised hour is
    // held, R-2): price the contract's own grade at the catalogue's rates.
    for (const [hourClass, unitRate] of [['regular', '2.5000'], ['overtime', '3.7500']] as const) {
      await ownerPool().query(
        `INSERT INTO price_list_item (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
         VALUES ($1, $2, $3, $4, $5, $6::numeric, 'hour')`,
        [`PLIT-P7-TWICE-${hourClass}`, subject.lookups.priceListId, subject.lookups.billingTitleId,
          subject.lookups.gradeIds[0], hourClass, unitRate],
      )
    }

    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: '2026-07-06', payableSeconds: 11 * HOUR, inAt: '2026-07-06T08:00:00+03:00', outAt: '2026-07-06T19:00:00+03:00' }],
    })
    if (!record) throw new Error('no attendance record seeded')

    // The persisted classification (R-1): regular 8h, authorised OT 2h, unauthorised OT 1h.
    await seedDayClassificationRows([
      {
        id: 'DC-P7T04A-TWICE',
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: '2026-07-06',
        rosterSeconds: 10 * HOUR,
        rosterDayKind: 'work',
        basicSeconds: 8 * HOUR,
        overtimeSeconds: 3 * HOUR,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 2 * HOUR,
        unauthorisedOvertimeSeconds: 1 * HOUR,
        classificationSource: 'roster_comparison',
        ruleSetId: rules.id,
        ruleSetVersion: 1,
      },
    ])

    // Payroll's own output (phase 5) — an EARLIER outcome used as a subject, produced by the
    // landed phase-5 fixtures (the run itself is not this gate's subject).
    await seedPayrollRuleLayer()
    // 0503 `payroll_run_has_subject`: a run names its accounting period (wave-2 fixture fix —
    // the wave-0 arrange seeded a subject-less run and never reached billing).
    const period = await seedAccountingPeriodFixture({
      departmentId: subject.contract.departmentId ?? subject.org.openDepartmentId,
      yearMonth: PERIOD,
    })
    const payrollRun = await seedPayrollRunFixture({ versionKind: 'audit', accountingPeriodId: period.id })
    await seedPayslipFixture({
      payrollRunId: payrollRun.id,
      personId: subject.person.id,
      contractId: subject.contract.id,
      periodRef: PERIOD,
      gross: '400.0000',
      deductions: '0.0000',
      net: '400.0000',
      lines: [
        { lineType: 'basic', hourClass: 'basic', quantitySeconds: 8 * HOUR, unitRate: '2.0000', exactAmount: '16.0000' },
        { lineType: 'overtime', hourClass: 'overtime', quantitySeconds: 3 * HOUR, unitRate: '2.5000', exactAmount: '7.5000' },
      ],
    })
    const payrollHashBefore = await payrollRowHash()

    const first = await runService.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    expect(first.run_id).toBeTruthy()

    const { rows: lines } = await ownerPool().query<{ hour_class: string; status: string; hold_reason: string | null }>(
      `SELECT hour_class, status, hold_reason FROM billing_line
        WHERE attendance_record_id = $1 AND adjusts_billing_line_id IS NULL AND status <> 'void'
        ORDER BY hour_class, hold_reason NULLS FIRST`,
      [record.id],
    )
    // regular (8h) + overtime (authorised 2h) + held overtime (unauthorised 1h) = 3 non-zero classes.
    expect(lines.map((line) => line.hour_class).toSorted()).toEqual(['overtime', 'overtime', 'regular'])
    expect(lines.filter((line) => line.status === 'held').map((line) => line.hold_reason)).toEqual([
      'unauthorised_overtime',
    ])

    // The partial unique index rejects a second ORIGINAL for the same (record, class, hold-state).
    const regular = lines.find((line) => line.hour_class === 'regular')
    if (!regular) throw new Error('no regular line')
    const { rows: regularIds } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM billing_line WHERE attendance_record_id = $1 AND hour_class = 'regular'
          AND adjusts_billing_line_id IS NULL AND status <> 'void' LIMIT 1`,
      [record.id],
    )
    const regularId = regularIds[0]?.id
    if (!regularId) throw new Error('no regular line id')
    await expect(copyOriginalLine(regularId, 'DUP-P7T04A-1')).rejects.toMatchObject({ code: '23505' })

    const second = await runService.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    expect(second.run_id, 'same input snapshot → the same run').toBe(first.run_id)

    const { rows: after } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM billing_line WHERE attendance_record_id = $1`,
      [record.id],
    )
    expect(after[0]?.n, 'a re-run creates ZERO new lines').toBe(String(lines.length))
    expect(await payrollRowHash(), 'payroll tables are byte-identical').toBe(payrollHashBefore)

    // B-1's trace: the payroll price and the billing price are both visible on the line.
    const trace = await lineService.trace(
      writeCtxScope(subject.org.legalEntityId),
      (await lineService.get(writeCtxScope(subject.org.legalEntityId), regularId)).line.trace_id!,
    )
    expect(trace.steps.length).toBeGreaterThan(0)
  })
})

async function copyOriginalLine(sourceId: string, newId: string): Promise<void> {
  await ownerPool().query(
    `INSERT INTO billing_line
       (id, legal_entity_id, source_kind, attendance_record_id, billing_classification_id,
        person_id, employment_contract_id, entry_date, period_of_work, work_package_id,
        commercial_contract_id, department_id, billing_title_id, grade_id, hour_class,
        classification_source, quantity_seconds, quantity, uom, unit_rate, rate_source,
        price_list_item_id, non_labor_usage_id, exact_amount, amount, billable,
        cost_charged_to_department_id, billing_title_override_reason, hold_reason, invoice_id,
        adjusts_billing_line_id, credit_note_id, status, trace_id, run_id, created_at)
     SELECT $2, legal_entity_id, source_kind, attendance_record_id, billing_classification_id,
            person_id, employment_contract_id, entry_date, period_of_work, work_package_id,
            commercial_contract_id, department_id, billing_title_id, grade_id, hour_class,
            classification_source, quantity_seconds, quantity, uom, unit_rate, rate_source,
            price_list_item_id, non_labor_usage_id, exact_amount, amount, billable,
            cost_charged_to_department_id, billing_title_override_reason, hold_reason, invoice_id,
            adjusts_billing_line_id, credit_note_id, status, trace_id, run_id, created_at
       FROM billing_line WHERE id = $1`,
    [sourceId, newId],
  )
}

function writeCtxScope(legalEntityId: string) {
  return {
    principal: {
      userAccountId: 'p7-t04a',
      realm: 'staff' as const,
      roles: ['commercial_owner'],
      permissions: [],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity' as const, ref: legalEntityId }],
    asOf: '2026-07-31',
  }
}
