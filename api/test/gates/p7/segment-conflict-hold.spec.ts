import { describe, expect, it } from 'vitest'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import { seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  payrollRowHash,
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { alignLegacyApprovalFingerprint } from '../../fixtures/approval/legacy-approved.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p7/segment-conflict-hold.spec.ts` — PD-673 §15.4's BILLING half.
 *
 * `conflict-money.spec.ts` owns the payroll halt and the close block. This owns the other money:
 * a record whose day carries an open `segment_conflict` must have its billing lines HELD with
 * `hold_reason = 'segment_conflict'`, and must stop accruing to the client while the day is
 * contested — the same rule as `midnight_choice_pending`, the precedent this follows in
 * `billing/run/service.ts` and `billing/run/line-service.ts`.
 *
 * ## Why the item is written here instead of raised through the arrival path
 * The arrival path that produces a real conflict is driven in `gates/inout/` and proven there
 * (typed segment, then an overlapping device import). Reproducing it inside a P7 engine world
 * would mean standing up the device, badge and roster cover that world does not have, to assert
 * something billing cannot distinguish: what this spec reads is the ITEM, and the item's shape is
 * fixed by the arrival writer. The row below is that writer's exact INSERT — same kind, same
 * three `subject_ref` keys, same `critical` severity, same forced `blocks_close = true`, and the
 * same `period` the arrival path now derives from the entry date. If the arrival writer's columns
 * change, `gates/inout/segment-arrival.spec.ts` is where that shows up, not here.
 */

const HOUR = 3600
const PERIOD = '2026-07'
const DAY = `${PERIOD}-08`

async function openConflictFor(legalEntityId: string, personId: string, departmentId: string, siteId: string): Promise<string> {
  const id = 'RQI-P7-SEGCONFLICT-01'
  await ownerPool().query(
    `INSERT INTO review_queue_item
       (id, legal_entity_id, kind, subject_ref, evidence, person_id, site_id, department_id,
        severity, blocks_close, period)
     VALUES ($1, $2, 'segment_conflict', $3::jsonb, $4::jsonb, $5, $6, $7, 'critical', true, $8)`,
    [
      id,
      legalEntityId,
      JSON.stringify({ punch_pair_id: 'PP-P7-SEGCONFLICT-01', person_id: personId, entry_date: DAY }),
      JSON.stringify({ note: 'P7-WSC3' }),
      personId,
      siteId,
      departmentId,
      PERIOD,
    ],
  )
  return id
}

async function linesFor(recordId: string): Promise<Array<{ hour_class: string; status: string; hold_reason: string | null; amount: string | null; billable: boolean }>> {
  const { rows } = await ownerPool().query<{ hour_class: string; status: string; hold_reason: string | null; amount: string | null; billable: boolean }>(
    `SELECT hour_class, status, hold_reason, amount::text AS amount, billable
       FROM billing_line
      WHERE attendance_record_id = $1 AND adjusts_billing_line_id IS NULL AND status <> 'void'
      ORDER BY hour_class`,
    [recordId],
  )
  return rows
}

async function alignConflictSheetAsLegacyApproval(departmentId: string): Promise<void> {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date',
    [departmentId, DAY],
  )
  const sheetId = rows[0]?.id
  if (!sheetId) throw new Error(`legacy segment-conflict witness has no sheet for ${DAY}`)
  await alignLegacyApprovalFingerprint(sheetId)
}

/** One billable 8 h day, priced and approvable — the world every case below starts from. */
async function seedBillableDay() {
  const subject = await seedEngineSubject({ n: 91, nameAr: 'عامل تعارض الفترات' })
  const rules = await seedDraftRuleSet({})
  await ownerPool().query(
    `INSERT INTO price_list_item
       (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
     VALUES ('PLIT-P7-WSC3-CONFLICT', $1, $2, $3, 'regular', 2.5000, 'hour')`,
    [subject.lookups.priceListId, subject.lookups.billingTitleId, subject.lookups.gradeIds[0]],
  )
  const [record] = await seedAttendanceDays({
    contract: subject.contract,
    days: [{ date: DAY, payableSeconds: 8 * HOUR }],
  })
  if (!record) throw new Error('no attendance record seeded for the segment_conflict billing hold')
  await seedDayClassificationRows([
    {
      id: 'DC-P7-WSC3-CONFLICT',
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
  return { subject, record }
}

describe('PD-673 WS-C3 · an open segment_conflict holds the billing lines, and a rerun releases them', () => {
  it('holds the contested record’s lines with reason segment_conflict, and prices them again after the item is resolved', async () => {
    const { subject, record } = await seedBillableDay()
    // The live readiness gate blocks signing while a conflict is open. Build a normal completed
    // day first, then owner-seed the historical pre-gate approved-but-conflicted snapshot that
    // downstream billing must still hold. Aligning through ownerPool is deliberately test-only;
    // there is no post-client-final edit or return path.
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    const conflictId = await openConflictFor(
      subject.org.legalEntityId,
      subject.person.id,
      subject.org.openDepartmentId,
      subject.org.siteId,
    )
    await alignConflictSheetAsLegacyApproval(subject.org.openDepartmentId)

    // RUN 1 — the conflict is open.
    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )

    const held = await linesFor(record.id)
    expect(
      held.length,
      'the run must have produced lines for this record, or the hold below is being measured ' +
        'against a run that priced nothing',
    ).toBeGreaterThan(0)
    for (const line of held) {
      expect(
        line.status,
        `the ${line.hour_class} line must be HELD while the day is contested — billing a day the ` +
          'company has not agreed who worked is the exact loss §15.4 exists to prevent',
      ).toBe('held')
      expect(
        line.hold_reason,
        'the hold must NAME the conflict, so the accountant is told which queue to clear rather ' +
          'than just that a line is held',
      ).toBe('segment_conflict')
    }

    // A held line must not be BILLABLE. Note it KEEPS its amount, and that is the correct
    // difference from `no_rate`: 0703's `billing_line_no_rate_has_no_money` nulls the money
    // because there is no price at all, whereas a conflict has a perfectly good price that simply
    // must not reach the client yet. Asserting a null amount here would have demanded the no_rate
    // treatment and thrown away the reason the client can see what they are not being charged for.
    expect(
      held.every((line) => line.billable === false),
      'a held line must not be billable — the amount may stay, but nothing may accrue to the client ' +
        'while the day is contested',
    ).toBe(true)

    // RESOLVE, the way the queue service does (0302's constraint wants all three columns).
    const { rows: resolverRows } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM user_account ORDER BY id LIMIT 1',
    )
    await ownerPool().query(
      `UPDATE review_queue_item
          SET status = 'resolved', resolution_kind = 'acknowledged', resolved_at = now(),
              resolved_by = $2, resolution_ref = '"wsc3-billing-release"'::jsonb
        WHERE id = $1`,
      [conflictId, resolverRows[0]!.id],
    )

    // Replay the historical outcome in which resolution preceded completed approval. The live
    // T-7 route refuses a post-final change; this owner-seeded fingerprint keeps the downstream
    // billing release assertion without reopening an active approval.
    await alignConflictSheetAsLegacyApproval(subject.org.openDepartmentId)

    // RUN 2 — the release. There is no release service: the run's SNAPSHOT re-reads the open
    // items, the resolved one drops out, and the lines price. That is the whole story, and it is
    // why this asserts a rerun rather than a fix-up.
    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )

    const released = await linesFor(record.id)
    expect(
      released.length,
      'the rerun must have priced the record again',
    ).toBeGreaterThan(0)
    for (const line of released) {
      expect(
        line.billable,
        'RELEASE — a released line must be billable again',
      ).toBe(true)
      expect(
        line.hold_reason,
        'RELEASE — after the item is resolved the lines must be priced, not still held. A line ' +
          'that stays held means the snapshot re-read something other than the open items',
      ).toBeNull()
      expect(
        line.status,
        'a priced line is not held',
      ).not.toBe('held')
    }

    // The priced lines must be REAL prices, not zeros released from a hold — otherwise «released»
    // would be satisfied by a line that still bills nothing.
    expect(
      released.some((line) => line.amount !== null),
      'the released lines must carry a real amount — «no hold reason» is not «priced»',
    ).toBe(true)
  })

  it('the hold does not touch the payroll tables (gate.md:18 row-hash discipline)', async () => {
    // Billing holding a line is a BILLING decision. If it wrote payroll, a billing run would
    // become a payroll event, and the gate.md:18 guarantee — «running billing again changes
    // nothing in the payroll tables» — would stop holding.
    const before = await payrollRowHash()
    const { subject } = await seedBillableDay()
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    await openConflictFor(
      subject.org.legalEntityId,
      subject.person.id,
      subject.org.openDepartmentId,
      subject.org.siteId,
    )
    await alignConflictSheetAsLegacyApproval(subject.org.openDepartmentId)
    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    expect(
      await payrollRowHash(),
      'a billing run under an open conflict must not change the payroll tables',
    ).toBe(before)
  })
})
