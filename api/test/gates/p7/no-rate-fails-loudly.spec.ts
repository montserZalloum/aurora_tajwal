import { describe, expect, it } from 'vitest'
import type { BillingClassificationRow } from '@tajwal/contracts'
import { createBillingRunService, createLinePricer } from '../../../src/money/billing/index.js'
import { seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { ownerPool } from '../../setup.js'

/**
 * `docs/phases/phase-7-billing/gate.md:28`
 *
 *   > a missing rate holds the line with `hold_reason = no_rate` and raises a queue item —
 *   > never `0.0000`
 *
 * OWED BY: **P7-T05** (`createLinePricer`).
 *
 * WHAT THIS PINS
 *   · spec §2.2 step 5 — `status = held`, `hold_reason = 'no_rate'`, queue item
 *     `billing_no_rate` (phase 3's queue, `blocks_close = false`), **never a zero**
 *     (PRD §5.8).
 *   · 0703's `billing_line_no_rate_has_no_money` (D2) — `unit_rate`, `exact_amount` and
 *     `amount` are all NULL together, and `rate_source = 'none'`.
 *
 * SEAM-GAP: `billing_no_rate` is ABSENT from `QUEUE_KINDS`
 * (`packages/contracts/src/attendance/enums.ts:211-238`). The DB-level assertion below names
 * the literal the gate row requires; T05/T09 must widen the vocabulary.
 *
 * RED TODAY: first line is `createLinePricer()` → `owedBy('LinePricer', 'P7-T05')`.
 */

const HOUR = 3600

function classificationRow(overrides: Partial<BillingClassificationRow>): BillingClassificationRow {
  return {
    id: 'BC-P7T04A-NORATE',
    legal_entity_id: '00000000000000000000000000',
    attendance_record_id: 'ATR-P7T04A-NORATE',
    employment_contract_id: 'EMPC-P7T04A-NORATE',
    person_id: 'PRSN-P7T04A-NORATE',
    entry_date: '2026-07-06',
    source_code: 'roster_comparison',
    face: 'billing',
    actual_seconds: 8 * HOUR,
    regular_seconds: 8 * HOUR,
    overtime_seconds: 0,
    overtime_holiday_seconds: 0,
    held_overtime_seconds: 0,
    rule_set_id: null,
    rule_set_version: null,
    trace_id: null,
    superseded_at: null,
    computed_at: '2026-07-06T20:00:00+03:00',
    ...overrides,
  }
}

describe('P7 gate · no-rate fails loudly (gate.md:28, spec §2.2 step 5)', () => {
  it('a missing rate yields a HELD draft with no money and rate_source none', async () => {
    // RED HERE: owedBy('LinePricer', 'P7-T05').
    const pricer = createLinePricer()
    const subject = await seedEngineSubject({ n: 21, billingReady: false })

    const drafts = await pricer.price(classificationRow({}), {
      commercialContractId: subject.org.commercialContractId,
      personId: subject.person.id,
      employmentContractId: subject.contract.id,
      billingTitleId: subject.lookups.billingTitleId,
      gradeId: subject.lookups.gradeIds[0],
      workPackageId: subject.org.workPackageId,
      departmentId: subject.org.openDepartmentId,
      periodOfWork: '2026-07',
      // no price list in force and no billing_rate — the line cannot be priced
      priceListId: null,
      billingTitleOverrideId: null,
      billingTitleOverrideReason: null,
    })

    const held = drafts.find((draft) => draft.hour_class === 'regular')
    if (!held) throw new Error('the pricer returned no regular line')
    expect(held.status).toBe('held')
    expect(held.hold_reason).toBe('no_rate')
    expect(held.rate_source).toBe('none')
    expect(held.unit_rate).toBeNull()
    expect(held.exact_amount).toBeNull()
    expect(held.amount).toBeNull()
    expect(held.billable).toBe(false)
  })

  it('the run raises a queue item of kind billing_no_rate (SEAM-GAP: kind absent from QUEUE_KINDS)', async () => {
    // RED HERE: owedBy('LinePricer', 'P7-T05') — acquired first so the red names the T05 seam.
    const pricer = createLinePricer()
    expect(pricer).toBeTruthy()
    const runService = createBillingRunService()
    const subject = await seedEngineSubject({ n: 22, billingReady: false })
    const rules = await seedDraftRuleSet({})
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: '2026-07-06', payableSeconds: 8 * HOUR }],
    })
    if (!record) throw new Error('no attendance record seeded')
    await seedDayClassificationRows([
      {
        id: 'DC-P7T04A-QUEUE',
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: '2026-07-06',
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
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: '2026-07' })
    await runService.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: '2026-07' },
      writeCtx(),
    )

    // SEAM-GAP: `billing_no_rate` is absent BOTH from `QUEUE_KINDS`
    // (packages/contracts/src/attendance/enums.ts:211-238) AND from 0302's
    // `review_queue_item.kind` CHECK (0302_review_queue.sql:38-54), so the run cannot even
    // persist it until a migration widens the CHECK. This asserts the literal the gate row
    // names, and reports the gap rather than weakening the pin.
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM review_queue_item WHERE kind = 'billing_no_rate'`,
    )
    expect(Number(rows[0]?.n ?? '0')).toBeGreaterThan(0)
  })
})
