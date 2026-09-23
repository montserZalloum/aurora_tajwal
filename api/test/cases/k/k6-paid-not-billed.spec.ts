import { describe, expect, it } from 'vitest'
import {
  createBillingRunService,
  createInvoiceService,
  createProfitabilityService,
} from '../../../src/money/billing/index.js'
import { seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  readP7Json,
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { ownerPool } from '../../setup.js'

/**
 * `docs/phases/phase-7-billing/gate.md:16`
 *
 *   > **K6**: the 2 / 7 / 10 / 8-hour «على حساب الشركة» records are paid by payroll, produce
 *   > `billable = false` lines that never reach an invoice preview, charge cost to the named
 *   > department, and appear in profitability's `unbilled_cost` with a row count of 4
 *
 * OWED BY (per case — the brief asks which stub each half hits):
 *   · the billing-run half → **P7-T09** (`createBillingRunService`);
 *   · the preview half → **P7-T07** (`createInvoiceService`);
 *   · the unbilled_cost half → **P7-T11** (`createProfitabilityService`).
 *
 * GOLDEN SOURCE (CONVENTIONS §5): `api/test/fixtures/p7/paid-not-billed.json` — four records
 * of 2 / 7 / 10 / 8 h, `billable: false`, two `cost_charged_to: "home"` and two
 * `"benefiting"`; `golden.unbilled_cost_row_count = 4`. requirements.md:603,:256.
 *
 * WHAT THIS PINS — spec §2.5 (FR-BIL-4): a non-billable record still produces priced
 * `billable = false` lines (foregone revenue visible), never reaches an invoice, and its cost
 * posts to `cost_charged_to_department_id`.
 */

const HOUR = 3600
const PERIOD = '2026-05'

type PaidNotBilled = {
  period: string
  records: Array<{ hours: string; billable: boolean; cost_charged_to: 'home' | 'benefiting' }>
  golden: { unbilled_cost_row_count: number }
}

const fixture = readP7Json<PaidNotBilled>('paid-not-billed.json')

const scopeCtx = (legalEntityId: string) => ({
  principal: {
    userAccountId: 'p7-t04a',
    realm: 'staff' as const,
    roles: ['commercial_owner'],
    permissions: [],
    legalEntityId,
  },
  scopes: [{ kind: 'legal_entity' as const, ref: legalEntityId }],
  asOf: '2026-05-31',
})

/** Seed the subject: a contract, a benefiting department, and the four non-billable records. */
async function seedPaidNotBilled() {
  const subject = await seedEngineSubject({ n: 61 })
  const rules = await seedDraftRuleSet({})
  // Wave-2 fixture fix: the p1 catalogue prices gradeIds[2] only while engine-world's contract carries
  // gradeIds[0] — every line was held for no_rate, and a held line is not «paid but not billed» (R-29).
  await ownerPool().query(
    `INSERT INTO price_list_item (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
     VALUES ('PLIT-P7-K6-regular', $1, $2, $3, 'regular', 2.5000, 'hour')`,
    [subject.lookups.priceListId, subject.lookups.billingTitleId, subject.lookups.gradeIds[0]],
  )
  const benefitingDepartmentId = 'DEPT-P7T04A-BENEFIT'
  await ownerPool().query(
    `INSERT INTO department (id, legal_entity_id, site_id, code, name_ar, opened_on, created_by)
     VALUES ($1, $2, $3, 'DEP-BEN', 'القسم المستفيد', '2026-01-01'::date, 'p7-t04a')`,
    [benefitingDepartmentId, subject.org.legalEntityId, subject.org.siteId],
  )
  const days = fixture.records.map((record, index) => ({
    date: `2026-05-${String(10 + index).padStart(2, '0')}`,
    payableSeconds: Number(record.hours) * HOUR,
    billable: false,
    costChargedToDepartmentId:
      record.cost_charged_to === 'home' ? subject.org.openDepartmentId : benefitingDepartmentId,
  }))
  const records = await seedAttendanceDays({ contract: subject.contract, days })
  await seedDayClassificationRows(
    records.map((record, index) => ({
      id: `DC-P7T04A-K6-${index}`,
      attendanceRecordId: record.id,
      employmentContractId: subject.contract.id,
      personId: subject.person.id,
      entryDate: record.entryDate,
      rosterSeconds: 8 * HOUR,
      rosterDayKind: 'work' as const,
      basicSeconds: record.payableSeconds,
      overtimeSeconds: 0,
      restDaySeconds: 0,
      holidaySeconds: 0,
      authorisedOvertimeSeconds: 0,
      unauthorisedOvertimeSeconds: 0,
      classificationSource: 'roster_comparison' as const,
      ruleSetId: rules.id,
      ruleSetVersion: 1,
    })),
  )
  return { subject, records, benefitingDepartmentId }
}

describe('K6 · paid but not billed «على حساب الشركة» (gate.md:16)', () => {
  it('the run produces four billable=false lines charging the named departments', async () => {
    // RED HERE: owedBy('BillingRunService', 'P7-T09').
    const runService = createBillingRunService()
    const { subject, records, benefitingDepartmentId } = await seedPaidNotBilled()
    expect(records).toHaveLength(fixture.golden.unbilled_cost_row_count)

    await runService.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )

    const { rows } = await ownerPool().query<{ billable: boolean; cost_charged_to_department_id: string | null }>(
      `SELECT billable, cost_charged_to_department_id FROM billing_line
        WHERE source_kind = 'attendance' AND status <> 'void' AND period_of_work = $1`,
      [PERIOD],
    )
    expect(rows).toHaveLength(4)
    for (const line of rows) expect(line.billable).toBe(false)
    const charged = rows.map((line) => line.cost_charged_to_department_id).toSorted()
    expect(charged).toEqual(
      [subject.org.openDepartmentId, subject.org.openDepartmentId, benefitingDepartmentId, benefitingDepartmentId].toSorted(),
    )
  })

  it('the preview never reaches an invoice (all four records are non-billable)', async () => {
    // RED HERE: owedBy('InvoiceService', 'P7-T07').
    const invoiceService = createInvoiceService()
    const runService = createBillingRunService()
    const { subject } = await seedPaidNotBilled()
    await runService.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )

    const preview = await invoiceService.preview(
      { commercial_contract_id: subject.org.commercialContractId, period: PERIOD },
      scopeCtx(subject.org.legalEntityId),
    )
    expect(preview.lines.filter((line) => line.hour_class === 'regular')).toHaveLength(0)
    expect(preview.line_row_count).toBe(0)
  })

  it('profitability reports unbilled_cost with a row count of 4', async () => {
    // RED HERE: owedBy('ProfitabilityService', 'P7-T11').
    const profitability = createProfitabilityService()
    const runService = createBillingRunService()
    const { subject } = await seedPaidNotBilled()
    await runService.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )

    // Wave-2 fixture fix (R-29): a read serves the latest snapshot and never writes — compute first.
    await profitability.compute(
      {
        scope_kind: 'commercial_contract',
        scope_ref: subject.org.commercialContractId,
        from: PERIOD,
        to: PERIOD,
      },
      writeCtx(),
    )
    const report = await profitability.read(scopeCtx(subject.org.legalEntityId), {
      scope_kind: 'commercial_contract',
      scope_ref: subject.org.commercialContractId,
      from: PERIOD,
      to: PERIOD,
    })
    const rowCount = report.lines.unbilled_cost.reduce((sum, line) => sum + line.row_count, 0)
    expect(rowCount).toBe(fixture.golden.unbilled_cost_row_count)
  })
})
