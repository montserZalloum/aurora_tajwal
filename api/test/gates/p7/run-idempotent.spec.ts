import { describe, expect, it } from 'vitest'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import { seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { readAttendanceDayApprovals } from '../../../src/surfaces/workflow/attendance-approval-predicate.js'
import { ownerPool } from '../../setup.js'

/**
 * `docs/phases/phase-7-billing/gate.md:19`
 *
 *   > same scope × period, same input snapshot → the same `run_id`; a changed input (a
 *   > re-opened day) → a new run that voids draft lines and re-creates them, or routes to
 *   > corrections when invoiced
 *
 * OWED BY: **P7-T09** (`createBillingRunService`; `0709_billing_run.sql`, R-15).
 *
 * WHAT THIS PINS
 *   · spec §2.1:210 — `input_snapshot := hash(approved records × period, their
 *     day_classifications, …)`; equal hash ⇒ return the existing run, no new lines.
 *   · spec §2.1:228-229 — a re-run after a change: the ORIGINAL draft lines are voided and
 *     re-created; when already invoiced, the change is a CORRECTION (§2.7, T10).
 *   · R-15 — `billing_run` `UNIQUE (scope_kind, scope_ref, period, input_snapshot)
 *     WHERE status <> 'void'`.
 *
 * RED TODAY: first line is `createBillingRunService()` → `owedBy('BillingRunService', 'P7-T09')`.
 */

const HOUR = 3600
const PERIOD = '2026-07'

describe('P7 gate · billing run idempotency (gate.md:19)', () => {
  it('the same input snapshot returns the same run_id and writes no second set of lines', async () => {
    // RED HERE: owedBy('BillingRunService', 'P7-T09').
    const runService = createBillingRunService()
    const subject = await seedEngineSubject({ n: 41 })
    const rules = await seedDraftRuleSet({})
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: '2026-07-06', payableSeconds: 10 * HOUR }],
    })
    if (!record) throw new Error('no attendance record seeded')
    await seedDayClassificationRows([
      {
        id: 'DC-P7T04A-IDEM',
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: '2026-07-06',
        rosterSeconds: 10 * HOUR,
        rosterDayKind: 'work',
        basicSeconds: 8 * HOUR,
        overtimeSeconds: 2 * HOUR,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 2 * HOUR,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison',
        ruleSetId: rules.id,
        ruleSetVersion: 1,
      },
    ])
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })

    const input = {
      scope: { commercial_contract_id: subject.org.commercialContractId },
      period: PERIOD,
    }
    const first = await runService.start(input, writeCtx())
    const second = await runService.start(input, writeCtx())
    expect(second.run_id).toBe(first.run_id)

    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM billing_line WHERE attendance_record_id = $1 AND status <> 'void'`,
      [record.id],
    )
    expect(rows[0]?.n, 'exactly one original per non-zero class').toBe('2')
  })

  it('a changed input (a re-opened day) opens a NEW run and voids the draft originals before re-creating them', async () => {
    // RED HERE: owedBy('BillingRunService', 'P7-T09').
    const runService = createBillingRunService()
    const subject = await seedEngineSubject({ n: 42 })
    const rules = await seedDraftRuleSet({})
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: '2026-07-07', payableSeconds: 10 * HOUR }],
    })
    if (!record) throw new Error('no attendance record seeded')
    await seedDayClassificationRows([
      {
        id: 'DC-P7T04A-REOPEN',
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: '2026-07-07',
        rosterSeconds: 10 * HOUR,
        rosterDayKind: 'work',
        basicSeconds: 8 * HOUR,
        overtimeSeconds: 2 * HOUR,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 2 * HOUR,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison',
        ruleSetId: rules.id,
        ruleSetVersion: 1,
      },
    ])
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    const input = {
      scope: { commercial_contract_id: subject.org.commercialContractId },
      period: PERIOD,
    }
    const first = await runService.start(input, writeCtx())

    // A re-opened day: the classification changed (8h basic + 3h OT now).
    await ownerPool().query(
      `UPDATE day_classification SET basic_seconds = $2, overtime_seconds = $3,
              authorised_overtime_seconds = $3 WHERE attendance_record_id = $1`,
      [record.id, 7 * HOUR, 3 * HOUR],
    )
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    const approvals = await readAttendanceDayApprovals(ownerPool(), {
      legalEntityId: subject.org.legalEntityId,
      attendanceRecordIds: [record.id],
    })
    expect(approvals[0], 'the changed sheet must be completed through the workflow engine').toMatchObject({
      approved: true,
      reason: 'approved',
    })

    const second = await runService.start(input, writeCtx())
    expect(second.run_id, 'a changed input snapshot is a NEW run').not.toBe(first.run_id)

    const { rows: voided } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM billing_line
        WHERE attendance_record_id = $1 AND status = 'void'`,
      [record.id],
    )
    expect(Number(voided[0]?.n ?? '0'), 'the previous draft originals are voided').toBeGreaterThan(0)

    const { rows: live } = await ownerPool().query<{ hour_class: string; quantity_seconds: number }>(
      `SELECT hour_class, quantity_seconds FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void' ORDER BY hour_class`,
      [record.id],
    )
    const overtime = live.find((line) => line.hour_class === 'overtime')
    expect(overtime?.quantity_seconds, `the re-created overtime line carries the new 3 h; live=${JSON.stringify(live)}`).toBe(3 * HOUR)
  })
})
