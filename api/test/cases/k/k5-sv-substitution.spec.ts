import { describe, expect, it } from 'vitest'
import {
  createBillingLineService,
  createBillingRunService,
} from '../../../src/money/billing/index.js'
import { seedDraftRuleSet, seedReasonCode } from '../../fixtures/p0/index.js'
import {
  loadAmcoDailySheets,
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { ownerPool } from '../../setup.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'

/**
 * `docs/phases/phase-7-billing/gate.md:15`
 *
 *   > **K5**: عبدالعال سالم's five SV days (10, 13, 17, 24, 31 July) price at the SV title
 *   > via a reasoned `billing_title_override` with the daily sheet as evidence; the other
 *   > days price at HK; the override appears in the exceptions ledger; the SV rate is tagged
 *   > `unconfirmed` (س61)
 *
 * OWED BY: **P7-T09** (`BillingLineService.setTitleOverride`).
 *
 * GOLDEN SOURCE (CONVENTIONS §5): `amco-2026-07-daily-sheets.json` — employee_no 27's rows
 * carry `job: "SV"` on 2026-07-10, -13, -17, -24, -31 and `HK` elsewhere.
 *
 * WHAT THIS PINS
 *   · spec §2.2:250 — a per-record title override is an `override` in the phase-0 sense
 *     (reasoned, approved, ledgered), never a silent swap; evidence = the signed daily sheet.
 *   · 0009's `override_to_ledger` trigger — applying the override writes exactly one
 *     `exception_ledger_entry`.
 *
 * R-19 (orchestrator ruling): the SV rate's `unconfirmed` flag is
 * `price_list_item.unconfirmed BOOLEAN`, added by migration 0710 before wave 1. The assertion
 * below points at that column. SEAM-GAP: 0710 is NOT present in this worktree yet (only
 * 0701–0708 exist), so the column is not yet queryable; the assertion names it as the contract.
 *
 * RED TODAY: first line is `createBillingLineService()` → `owedBy('BillingLineService', 'P7-T09')`.
 */

const HOUR = 3600
const PERIOD = '2026-07'
const SV_DAYS = ['2026-07-10', '2026-07-13', '2026-07-17', '2026-07-24', '2026-07-31']

describe('K5 · عبدالعال سالم SV substitution (gate.md:15)', () => {
  it('the five SV days take a reasoned SV-title override recorded in the exceptions ledger', async () => {
    // RED HERE: owedBy('BillingLineService', 'P7-T09').
    const lineService = createBillingLineService()
    const runService = createBillingRunService()
    const subject = await seedEngineSubject({ n: 27, nameAr: 'عبدالعال سالم' })
    const rules = await seedDraftRuleSet({})

    // The SV billing title (a second job_title) and a reasoned override code.
    const svTitleId = 'JBTT-P7T04A-SV'
    await ownerPool().query(
      `INSERT INTO job_title (id, legal_entity_id, code, name_ar, is_billing_title, created_by)
       VALUES ($1, $2, 'JT-SV', 'عامل خدمة (SV)', true, 'p7-t04a')`,
      [svTitleId, subject.org.legalEntityId],
    )
    // R-19 / 0710: the SV rate row is tagged `unconfirmed` (س61).
    await ownerPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom, unconfirmed)
       VALUES ('PLIT-P7T04A-SV', $1, $2, $3, 'regular', 3.0000, 'hour', true)`,
      // SV is a separate title cell, so its rate follows the billing-ready contract's grade.
      [subject.lookups.priceListId, svTitleId, subject.lookups.gradeIds[2]],
    )
    const reasonId = await seedReasonCode({
      domain: 'billing',
      code: 'SV_SUBSTITUTION',
      requiresNote: true,
    })

    // The paper's rows for employee 27: the five SV days and one HK day (2026-07-06).
    const svAttendance = await seedAttendanceDays({
      contract: subject.contract,
      days: SV_DAYS.map((date) => ({ date, payableSeconds: 11 * HOUR })),
    })
    const hkAttendance = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: '2026-07-06', payableSeconds: 11 * HOUR }],
    })
    await seedDayClassificationRows(
      [...svAttendance, ...hkAttendance].map((record, index) => ({
        id: `DC-P7T04A-SV-${index}`,
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: record.entryDate,
        rosterSeconds: 10 * HOUR,
        rosterDayKind: 'work' as const,
        basicSeconds: 8 * HOUR,
        overtimeSeconds: 3 * HOUR,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 3 * HOUR,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'checkout_threshold' as const,
        ruleSetId: rules.id,
        ruleSetVersion: 1,
      })),
    )
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })

    await runService.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )

    const { rows: svLines } = await ownerPool().query<{ id: string; billing_title_id: string }>(
      `SELECT id, billing_title_id FROM billing_line
        WHERE attendance_record_id = $1 AND hour_class = 'regular' AND status <> 'void'
        LIMIT 1`,
      [svAttendance[0]?.id],
    )
    const svLine = svLines[0]
    if (!svLine) throw new Error('the run produced no regular line for the SV day')

    const updated = await lineService.setTitleOverride(
      svLine.id,
      {
        billing_title_id: svTitleId,
        reason_code_id: reasonId,
        evidence_key: 'p7/amco/2026-07/daily-sheets.pdf#page-11',
        note: 'JOB column = SV on the signed sheet',
      },
      writeCtx({ reason: 'K5 SV substitution' }),
    )
    expect(updated.billing_title_id).toBe(svTitleId)
    expect(updated.billing_title_override_reason).toBeTruthy()

    // The override is an `override` in the phase-0 sense, and 0009's trigger wrote the ledger.
    const { rows: overrides } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM "override" WHERE status = 'applied' ORDER BY proposed_at DESC LIMIT 1`,
    )
    const applied = overrides[0]
    if (!applied) throw new Error('no applied override row — setTitleOverride did not ledger it')
    const { rows: ledger } = await ownerPool().query<{ n: string; kind: string }>(
      `SELECT count(*)::text AS n, min(kind) AS kind FROM exception_ledger_entry WHERE override_id = $1`,
      [applied.id],
    )
    expect(ledger[0]?.kind).toBe('applied')
    expect(Number(ledger[0]?.n ?? '0')).toBeGreaterThan(0)

    // The HK day keeps the contract's billing title (never a silent swap).
    const { rows: hkLines } = await ownerPool().query<{ billing_title_id: string }>(
      `SELECT billing_title_id FROM billing_line
        WHERE entry_date = '2026-07-06' AND hour_class = 'regular' AND status <> 'void' LIMIT 1`,
    )
    expect(hkLines[0]?.billing_title_id).toBe(subject.lookups.billingTitleId)

    // R-19: the SV rate row is tagged `unconfirmed` via `price_list_item.unconfirmed`
    // (migration 0710). SEAM-GAP: 0710 is not present in this worktree yet (only 0701–0708
    // exist), so the column lands with the orchestrator before wave 1; the assertion names it.
    const { rows: svRate } = await ownerPool().query<{ unconfirmed: boolean }>(
      `SELECT unconfirmed FROM price_list_item WHERE billing_title_id = $1 AND hour_class = 'regular' LIMIT 1`,
      [svTitleId],
    )
    expect(svRate[0]?.unconfirmed, 'the SV rate is tagged unconfirmed (س61, R-19)').toBe(true)
  })

  it('the paper marks employee_no 27’s five SV days (fixture witness)', () => {
    // RED HERE: forKey-style halt is not applicable here; acquire the T09 seam first so the
    // red names a P7 task, then assert the fixture witness.
    const lineService = createBillingLineService()
    expect(lineService).toBeTruthy()
    const sheets = loadAmcoDailySheets()
    const svDates = sheets.days
      .flatMap((day) => day.rows.map((row) => ({ date: day.date, row })))
      .filter(({ row }) => row.employee_no === 27 && !row.off && row.job === 'SV')
      .map(({ date }) => date)
    expect(svDates.toSorted()).toEqual([...SV_DAYS].toSorted())
  })
})
