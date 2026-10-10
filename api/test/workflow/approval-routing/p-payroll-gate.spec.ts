import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { BlockingItems, DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import { createAccountingPeriodService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import { closeBlockers } from '../../../src/money/payroll/close/periods.service.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { readAttendanceDayApprovals } from '../../../src/surfaces/workflow/attendance-approval-predicate.js'
import { payrollPreviewRegistry } from '../../../src/kernel/rules/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import {
  completeDepartmentDaysFixture,
  reapproveCompletedSheetFixture,
} from '../../fixtures/approval/complete-sheets.js'
import { seedDailySheetFixture } from '../../fixtures/p3/index.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'
import { seedRoutingWorld } from './fixtures.js'
import { seedPermissions } from '../../../db/seed/access-control.js'
import type { Pool } from 'pg'

const PERIOD = '2026-09'
const HOURS = 8 * 60 * 60

/**
 * A «direct SQL content change» on one attendance day, post-cut-over.
 *
 * The two tests below need the sheet's fingerprint to move, because the whole point of a
 * completed approval is that a later edit re-opens it. Until the cut-over the cheapest way
 * to move it was `SET times_unknown = NOT times_unknown`, and that answer is now closed for
 * two independent reasons: R4's trigger makes a `true` unwriteable, and fingerprint v2
 * (`surfaces/workflow/sheet-fingerprint.ts`) dropped the column from the row entirely — a
 * column that is constant on every row of every environment cannot carry a change.
 *
 * So the change is made where the fingerprint actually reads: the day's effective segment.
 * The OUT clock moves one hour later, `duration_seconds` with it, and nothing else is
 * touched. It is deliberately raw SQL rather than a product call — these tests are about a
 * change that arrives OUTSIDE the approval path, which is the failure mode `changed_after_approval`
 * exists to catch, and routing it through T-6 would test the router instead.
 *
 * The segment is moved, not created: `attendance_record_has_effective_segment` (1150) is
 * DEFERRED to COMMIT and would refuse a record whose day has no effective segment, and the
 * exclusion constraint (1151) would refuse an overlapping one. Extending an existing segment
 * is the one «the day changed» that is legal all the way to COMMIT.
 */
async function moveSegmentOut(db: Pool, recordId: string): Promise<void> {
  const { rowCount } = await db.query(
    `UPDATE punch_pair
        SET out_at = out_at + interval '1 hour',
            duration_seconds = duration_seconds + 3600
      WHERE id = (
        SELECT pp.id
          FROM punch_pair pp
          JOIN attendance_record ar
            ON ar.person_id = pp.person_id
           AND ar.employment_contract_id = pp.employment_contract_id
           AND ar.entry_date = pp.entry_date
         WHERE ar.id = $1
           AND pp.superseded_by_pair_id IS NULL
           AND pp.held_by_item_id IS NULL
           AND pp.out_at IS NOT NULL
         ORDER BY pp.id
         LIMIT 1)`,
    [recordId],
  )
  if (rowCount !== 1) {
    throw new Error(
      `moveSegmentOut: record ${recordId} has no effective segment to move, so this test could not `
        + 'produce the content change it is about (PD-673 R1 — every attended day is segment-backed)',
    )
  }
}

function payrollContext(actorId: string, legalEntityId: string) {
  return {
    actorId,
    actorRole: 'payroll_accountant',
    realm: 'staff' as const,
    requestId: `p2-payroll-gate-${actorId}`,
    legalEntityId,
  }
}

async function refusalOf(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action()
  } catch (error) {
    return error
  }
  return null
}

function unapprovedEntry(error: unknown): Record<string, unknown> | undefined {
  if (!(error instanceof BlockingItems)) throw error ?? new Error('expected a BlockingItems refusal, got success')
  const items = error.details['items'] as Array<Record<string, unknown>>
  return items.find((item) => item.kind === 'unapproved_days')
}

class RollbackPreview extends Error {}

async function grantPreparerManagePermission(): Promise<void> {
  await seedPermissions()
  await ownerPool().query(
    `INSERT INTO role_permission (role_id, permission_id)
     SELECT r.id, p.id FROM role r CROSS JOIN permission p
      WHERE r.code = 'site_supervisor' AND p.code = 'attendance.attendance_record.manage'
     ON CONFLICT DO NOTHING`,
  )
}

describe('PD-656 · attendance approval payroll and settlement gates', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('blocks close, payment start and freeze for each incomplete sheet state', async () => {
    await seedPayrollRuleLayer()
    const cases = [
      { n: 65601, reason: 'unsigned' as const },
      { n: 65602, reason: 'no_sheet' as const },
      { n: 65603, reason: 'in_chain' as const },
      { n: 65604, reason: 'returned' as const },
      { n: 65605, reason: 'no_chain' as const },
    ]

    for (const testCase of cases) {
      const world = await seedRoutingWorld(app, [`${PERIOD}-05`], { n: testCase.n })
      const sheet = world.sheets[0]!
      const period = await seedAccountingPeriodFixture({
        departmentId: world.org.openDepartmentId,
        yearMonth: PERIOD,
      })
      const run = await seedPayrollRunFixture({
        accountingPeriodId: period.id,
        versionKind: 'payment',
        status: 'completed',
      })
      const payrollUser = await app.asStaff()
      const ctx = payrollContext(payrollUser.userAccountId, world.org.legalEntityId)

      if (testCase.reason === 'no_sheet') {
        await ownerPool().query('DELETE FROM daily_sheet WHERE id = $1', [sheet.id])
      } else if (testCase.reason === 'in_chain' || testCase.reason === 'returned') {
        const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
          signed_by: null,
          note: null,
          route: [world.final.id],
        })
        expect(signed.status, signed.text).toBe(200)
        if (testCase.reason === 'returned') {
          const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: `PD656_RETURN_${testCase.n}` })
          const rejected = await world.approver.agent
            .post(`/api/approvals/daily_sheet/${sheet.id}/reject`)
            .send({ station_id: world.final.id, reason_code_id: reasonCodeId, note: null })
          expect(rejected.status, rejected.text).toBe(200)
        }
      } else if (testCase.reason === 'no_chain') {
        await ownerPool().query(
          'UPDATE approval_chain SET valid_to = $2::date WHERE id = $1',
          [world.chain.chainId, `${PERIOD}-01`],
        )
      }

      const listed = await closeBlockers(period.id, ctx)
      const listing = listed.items.find((item) => item.kind === 'unapproved_days')
      expect(listing).toMatchObject({ day_count: 1, reason_counts: { [testCase.reason]: 1 } })
      expect(listing?.days?.[0]).toMatchObject({
        entry_date: `${PERIOD}-05`,
        reason: testCase.reason,
        worker_count: 1,
      })
      if (testCase.reason === 'no_chain') {
        expect(listing?.owner_role).toBe('super_admin')
        expect(listing?.owner_permission).toBe('workflow.approval_chain.update')
        expect(listing?.reason_owners).toMatchObject({ no_chain: 'super_admin' })
        expect(listing?.reason_permissions).toMatchObject({ no_chain: 'workflow.approval_chain.update' })
        expect(listing?.days?.[0]?.reason_owner_role).toBe('super_admin')
        expect(listing?.days?.[0]?.reason_owner_permission).toBe('workflow.approval_chain.update')
      }

      // This same attendance blocker prevents the required freeze, so make the freeze
      // refusal first, then assert P-11 reports the same unresolved blocker.
      const freezeRefusal = await refusalOf(() => createPayrollRunService().freeze(run.id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx))
      expect(unapprovedEntry(freezeRefusal)).toMatchObject({ reason_counts: { [testCase.reason]: 1 } })
      const closeRefusal = await refusalOf(() =>
        createAccountingPeriodService().proposeClose(period.id, { reason_code_id: null, note: null }, ctx),
      )
      expect(unapprovedEntry(closeRefusal)).toMatchObject({ reason_counts: { [testCase.reason]: 1 } })

      const startRefusal = await refusalOf(() =>
        createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, ctx),
      )
      expect(unapprovedEntry(startRefusal)).toMatchObject({ reason_counts: { [testCase.reason]: 1 } })

    }
  })

  it('uses the same blocker for a cycle-scoped payment run', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [10],
      classify: true,
      ssEnrolled: false,
      approvalState: 'unsigned',
    })
    await seedDailySheetFixture({
      departmentId: month.department.id,
      siteId: month.org.siteId,
      sheetDate: `${PERIOD}-10`,
    })
    await seedChainFixture({
      n: 65610,
      scopeKind: 'client',
      scopeRef: month.org.clientId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    await grantPreparerManagePermission()
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
      endMode: 'planned_editable',
      status: 'open',
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const payrollUser = await app.asStaff()
    const refusal = await refusalOf(() =>
      createPayrollRunService().start(
        { pay_cycle_id: cycle.id, version_kind: 'payment' },
        payrollContext(payrollUser.userAccountId, month.org.legalEntityId),
      ),
    )
    expect(unapprovedEntry(refusal)).toMatchObject({
      day_count: 1,
      reason_counts: { unsigned: 1 },
      days: [expect.objectContaining({ entry_date: '2026-09-10', reason: 'unsigned' })],
    })
  })

  it('uses the pricing window for an open-ended cycle through the end of the start month', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [25],
      classify: true,
      approvalState: 'unsigned',
    })
    await seedDailySheetFixture({
      departmentId: month.department.id,
      siteId: month.org.siteId,
      sheetDate: `${PERIOD}-25`,
    })
    await seedChainFixture({
      n: 65611,
      scopeKind: 'client',
      scopeRef: month.org.clientId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    await grantPreparerManagePermission()
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-09-01',
      periodEnd: null,
      endMode: 'open_closed_by_decision',
      status: 'open',
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const payrollUser = await app.asStaff()
    const refusal = await refusalOf(() =>
      createPayrollRunService().start(
        { pay_cycle_id: cycle.id, version_kind: 'payment' },
        payrollContext(payrollUser.userAccountId, month.org.legalEntityId),
      ),
    )
    expect(unapprovedEntry(refusal)).toMatchObject({
      day_count: 1,
      reason_counts: { unsigned: 1 },
      days: [expect.objectContaining({ entry_date: '2026-09-25', reason: 'unsigned' })],
    })
  })

  it('lets audit, post-audit and payroll preview compute every classified day without approval', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '24.0000',
      restWeekdays: [],
      workedDays: [4],
      secondsByDay: { 5: 4 * 60 * 60 },
      ssEnrolled: false,
      classify: true,
      approvalState: 'unsigned',
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: month.period })
    const payrollUser = await app.asStaff()
    const ctx = payrollContext(payrollUser.userAccountId, month.org.legalEntityId)
    const { rows: classifiedRows } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM day_classification
        WHERE employment_contract_id = $1 AND entry_date >= $2::date AND entry_date <= $3::date`,
      [month.contract.id, `${month.period}-01`, '2026-05-31'],
    )
    expect(classifiedRows[0]?.count).toBe(month.dayCount)
    // Payroll input snapshots carry one classified-day slot for each calendar date,
    // including roster dates with no attendance record.
    const expectedPayrollInputDays = 31

    const audit = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'audit' },
      ctx,
    )
    const postAudit = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'post_audit' },
      ctx,
    )
    for (const runId of [audit.run_id, postAudit.run_id]) {
      const { rows } = await ownerPool().query<{ count: number; day_classification_count: number; status: string }>(
        `SELECT run.status,
                (snapshot.row_counts->>'day_classification')::int AS day_classification_count,
                count(DISTINCT slip.id)::int AS count
           FROM payroll_run run
           JOIN payroll_input_snapshot snapshot ON snapshot.payroll_run_id = run.id
           LEFT JOIN payslip slip ON slip.payroll_run_id = run.id
          WHERE run.id = $1
          GROUP BY run.status, snapshot.row_counts`,
        [runId],
      )
      expect(rows[0]?.day_classification_count, `run ${runId} reads every payroll date`).toBe(expectedPayrollInputDays)
      expect(rows[0]?.status).toMatch(/^(completed|halted|frozen)$/)
      expect(rows[0]?.count, `run ${runId} completes a payroll computation`).toBeGreaterThan(0)
    }

    const previewer = payrollPreviewRegistry.current()
    if (!previewer) throw new Error('payrollPreviewRegistry has no previewer after createTestApp()')
    const { rows: activeSets } = await ownerPool().query<{ id: string; version: number }>(
      `SELECT id, version FROM rule_set WHERE kind = 'system' AND status = 'active' ORDER BY version DESC LIMIT 1`,
    )
    const active = activeSets[0]
    if (!active) throw new Error('P2 preview fixture has no active system rule set')
    try {
      await withTransaction(async (tx) => {
        const preview = await previewer.preview({
          tx,
          accountingPeriodId: period.id,
          ruleSnapshotId: active.id,
          ruleSetVersion: active.version,
          by: payrollUser.userAccountId,
          realm: 'staff',
        })
        const previewSlip = preview.slips.find((slip) => slip.employmentContractId === month.contract.id)
        expect(previewSlip?.gross, 'the preview includes both the full and half work days').toBe('36.0000')
        throw new RollbackPreview()
      })
    } catch (error) {
      if (!(error instanceof RollbackPreview)) throw error
    }
  })

  it('completes an internal-only chain and unblocks payment, close and freeze', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [4, 5],
      acceptOutOfRosterDays: [4],
      classify: true,
    })
    const completedCount = await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    expect(completedCount).toBe(month.dayCount)
    const approvals = await readAttendanceDayApprovals(ownerPool(), {
      legalEntityId: month.org.legalEntityId,
      fromDate: `${PERIOD}-01`,
      toDate: `${PERIOD}-30`,
      departmentId: month.department.id,
    })
    expect(approvals).toHaveLength(month.dayCount)
    expect(approvals.every((approval) => approval.approved)).toBe(true)
    const { rows: routes } = await ownerPool().query<{ has_external: boolean }>(
      `SELECT bool_or(station.station_kind = 'client_rep') AS has_external
         FROM approval_instance instance
         JOIN approval_station station ON station.chain_id = instance.chain_id
        WHERE instance.daily_sheet_id = ANY($1::text[])`,
      [approvals.flatMap((approval) => approval.daily_sheet_id ? [approval.daily_sheet_id] : [])],
    )
    expect(routes[0]?.has_external ?? false).toBe(false)

    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    const payrollUser = await app.asStaff()
    const ctx = payrollContext(payrollUser.userAccountId, month.org.legalEntityId)
    expect((await closeBlockers(period.id, ctx)).items.find((item) => item.kind === 'unapproved_days')).toBeUndefined()
    const started = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, ctx)
    await expect(createPayrollRunService().freeze(started.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx)).resolves.toMatchObject({ frozen: true })
  })

  it('checks approval after the run reclassifies its priced sheets', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [12],
      classify: true,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    const payrollUser = await app.asStaff()
    const ctx = payrollContext(payrollUser.userAccountId, month.org.legalEntityId)
    const before = (await readAttendanceDayApprovals(ownerPool(), {
      legalEntityId: month.org.legalEntityId,
      fromDate: `${PERIOD}-01`,
      toDate: `${PERIOD}-30`,
      employmentContractIds: [month.contract.id],
    }))[0]
    expect(before).toMatchObject({ entry_date: `${PERIOD}-12`, approved: true, reason: 'approved' })

    // Roster is an input to phase-4 classification, while its classification outputs are
    // fingerprinted sheet content. Make that input stale without changing the approved
    // fingerprint; payment start must classify first, then observe the stale sheet.
    await ownerPool().query(
      `UPDATE pattern_day day
          SET day_kind = 'rest', seconds = 0, shift_type_id = NULL
         FROM pattern_assignment assignment
        WHERE assignment.employment_contract_id = $1
          AND assignment.roster_pattern_id = day.roster_pattern_id
          AND day.date = $2::date`,
      [month.contract.id, `${PERIOD}-12`],
    )
    const refusal = await refusalOf(() =>
      createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, ctx),
    )
    // The reclassification writer runs phase-4 recheck before the P2 gate reads the
    // predicate, so its normal workflow result is returned rather than a hookless stale
    // fingerprint. Either way, start is blocked on the post-classification state.
    expect(unapprovedEntry(refusal)).toMatchObject({ reason_counts: { returned: 1 } })
  })

  it('resolves approval from the record department when it differs from the contract department', async () => {
    const org = await seedOrgFixture({ n: 65607 })
    const person = await seedPersonFixture({ n: 65607 })
    const contract = await seedContractFixture({
      n: 65607,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      effectiveFrom: '2026-01-01',
    })
    const recordDepartmentId = ulid()
    await ownerPool().query(
      `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
       SELECT $1, legal_entity_id, site_id, $2, 'قسم سجل الحضور', '2026-01-01', 'p2-test'
         FROM department WHERE id = $3`,
      [recordDepartmentId, `P2-${recordDepartmentId.slice(-8)}`, org.openDepartmentId],
    )
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: recordDepartmentId,
      entryDate: `${PERIOD}-08`,
      deviceSeconds: HOURS,
      payableSeconds: HOURS,
    })
    const sheet = await seedDailySheetFixture({
      departmentId: recordDepartmentId,
      siteId: org.siteId,
      sheetDate: `${PERIOD}-08`,
    })
    await seedChainFixture({
      n: 65607,
      scopeKind: 'client',
      scopeRef: org.clientId,
      clientApprovalEnabled: false,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    await grantPreparerManagePermission()

    const predicate = await readAttendanceDayApprovals(ownerPool(), {
      legalEntityId: org.legalEntityId,
      fromDate: `${PERIOD}-01`,
      toDate: `${PERIOD}-30`,
      departmentId: recordDepartmentId,
    })
    expect(predicate).toEqual([
      expect.objectContaining({
        attendance_record_id: record.id,
        department_id: recordDepartmentId,
        employment_contract_id: contract.id,
        daily_sheet_id: sheet.id,
        reason: 'unsigned',
        approved: false,
      }),
    ])
  })

  it('gates the full priced-contract scope and names each record own department sheet', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [8],
      classify: true,
    })
    const otherDepartmentId = ulid()
    await ownerPool().query(
      `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
       SELECT $1, legal_entity_id, site_id, $2, 'قسم سجل خارج قسم العقد', '2026-01-01', 'p2-test'
         FROM department WHERE id = $3`,
      [otherDepartmentId, `P2-${otherDepartmentId.slice(-8)}`, month.department.id],
    )
    await ownerPool().query(
      'UPDATE attendance_record SET department_id = $2 WHERE employment_contract_id = $1 AND entry_date = $3::date',
      [month.contract.id, otherDepartmentId, `${PERIOD}-08`],
    )
    const otherSheet = await seedDailySheetFixture({
      departmentId: otherDepartmentId,
      siteId: month.org.siteId,
      sheetDate: `${PERIOD}-08`,
    })
    const periodA = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    const periodB = await seedAccountingPeriodFixture({ departmentId: otherDepartmentId, yearMonth: PERIOD })
    const completedRunA = await seedPayrollRunFixture({
      accountingPeriodId: periodA.id,
      versionKind: 'payment',
      status: 'completed',
    })
    const payrollUser = await app.asStaff()
    const ctx = payrollContext(payrollUser.userAccountId, month.org.legalEntityId)

    const startRefusal = await refusalOf(() =>
      createPayrollRunService().start({ accounting_period_id: periodA.id, version_kind: 'payment' }, ctx),
    )
    expect(unapprovedEntry(startRefusal)).toMatchObject({
      reason_counts: { unsigned: 1 },
      days: [expect.objectContaining({
        entry_date: `${PERIOD}-08`,
        daily_sheet_id: otherSheet.id,
        department_id: otherDepartmentId,
      })],
    })

    const freezeRefusal = await refusalOf(() => createPayrollRunService().freeze(completedRunA.id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx))
    expect(unapprovedEntry(freezeRefusal)).toMatchObject({
      reason_counts: { unsigned: 1 },
      days: [expect.objectContaining({ daily_sheet_id: otherSheet.id, department_id: otherDepartmentId })],
    })
    expect((await closeBlockers(periodB.id, ctx)).items.find((item) => item.kind === 'unapproved_days'))
      .toMatchObject({
        reason_counts: { unsigned: 1 },
        days: [expect.objectContaining({ daily_sheet_id: otherSheet.id, department_id: otherDepartmentId })],
      })
  })

  it('counts an attendance record with no department as an unapproved day', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [9],
      classify: true,
    })
    await ownerPool().query(
      'UPDATE attendance_record SET department_id = NULL WHERE employment_contract_id = $1 AND entry_date = $2::date',
      [month.contract.id, `${PERIOD}-09`],
    )
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const payrollUser = await app.asStaff()
    const ctx = payrollContext(payrollUser.userAccountId, month.org.legalEntityId)
    const listing = (await closeBlockers(period.id, ctx)).items.find((item) => item.kind === 'unapproved_days')
    expect(listing).toMatchObject({
      day_count: 1,
      reason_counts: { no_department: 1 },
      days: [expect.objectContaining({ entry_date: `${PERIOD}-09`, department_id: null, reason: 'no_department' })],
    })
    expect(unapprovedEntry(await refusalOf(() =>
      createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, ctx),
    ))).toMatchObject({ reason_counts: { no_department: 1 } })
    expect(unapprovedEntry(await refusalOf(() => createPayrollRunService().freeze(run.id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx))))
      .toMatchObject({ reason_counts: { no_department: 1 } })
  })

  it('marks direct SQL content changes stale and blocks close, payment start and freeze', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [4],
      acceptOutOfRosterDays: [4],
      classify: true,
    })
    const sheetCount = await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    expect(sheetCount).toBe(1)
    const { rows: attendance } = await ownerPool().query<{ id: string; daily_sheet_id: string }>(
      `SELECT ar.id, ds.id AS daily_sheet_id
         FROM attendance_record ar JOIN daily_sheet ds
           ON ds.department_id = ar.department_id AND ds.sheet_date = ar.entry_date
        WHERE ar.department_id = $1 AND ar.entry_date = $2::date`,
      [month.department.id, `${PERIOD}-04`],
    )
    const changedRecord = attendance[0]
    if (!changedRecord) throw new Error('stale approval case has no attendance record')
    const { rows: beforeEvents } = await ownerPool().query<{ instance_id: string; event_count: number }>(
      `SELECT instance.id AS instance_id,
              (SELECT count(*)::int FROM approval_instance_event event WHERE event.instance_id = instance.id) AS event_count
         FROM approval_instance instance
        WHERE instance.daily_sheet_id = $1 AND instance.state = 'completed'`,
      [changedRecord.daily_sheet_id],
    )
    const completedInstance = beforeEvents[0]
    if (!completedInstance) throw new Error('stale approval case has no completed approval instance')

    // A DIRECT CONTENT CHANGE, expressed the only way the post-cut-over model can express
    // one. This used to flip `times_unknown`, which was the cheapest possible «the day's
    // content moved» and stayed valid while the hours-only model shipped. Two things ended
    // that: R4 makes a `true` unwriteable (1150's trigger, live since the cut-over), and
    // fingerprint v2 no longer hashes the column at all — a toggle of a constant changes no
    // fingerprint, so the test would have gone green while proving nothing.
    //
    // The segment's OUT clock is the honest content now: it is what the fingerprint reads
    // (`first_in_at`/`last_out_at`, from the effective-segment LATERAL) and what R1 says
    // attendance is. Moved by direct SQL on purpose — that is what makes it a «direct content
    // change» rather than a re-run through a product path, which is what this file is about.
    await moveSegmentOut(ownerPool(), changedRecord.id)
    const { rows: afterEvents } = await ownerPool().query<{ event_count: number }>(
      'SELECT count(*)::int AS event_count FROM approval_instance_event WHERE instance_id = $1',
      [completedInstance.instance_id],
    )
    expect(afterEvents[0]?.event_count).toBe(completedInstance.event_count)
    const predicate = await readAttendanceDayApprovals(ownerPool(), {
      legalEntityId: month.org.legalEntityId,
      fromDate: `${PERIOD}-01`,
      toDate: `${PERIOD}-30`,
      departmentId: month.department.id,
    })
    expect(predicate).toEqual([
      expect.objectContaining({
        attendance_record_id: changedRecord.id,
        approval_instance_id: expect.any(String),
        instance_state: 'completed',
        approved: false,
        reason: 'changed_after_approval',
      }),
    ])

    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const payrollUser = await app.asStaff()
    const ctx = payrollContext(payrollUser.userAccountId, month.org.legalEntityId)
    expect((await closeBlockers(period.id, ctx)).items.find((item) => item.kind === 'unapproved_days'))
      .toMatchObject({ reason_counts: { changed_after_approval: 1 } })

    const freezeRefusal = await refusalOf(() => createPayrollRunService().freeze(run.id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx))
    expect(unapprovedEntry(freezeRefusal)).toMatchObject({ reason_counts: { changed_after_approval: 1 } })
    const closeRefusal = await refusalOf(() =>
      createAccountingPeriodService().proposeClose(period.id, { reason_code_id: null, note: null }, ctx),
    )
    expect(unapprovedEntry(closeRefusal)).toMatchObject({ reason_counts: { changed_after_approval: 1 } })
    const startRefusal = await refusalOf(() =>
      createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, ctx),
    )
    // `start` is the one gate that RE-CLASSIFIES before it refuses. Under fingerprint v2 that
    // re-classification sees the moved segment clock, and PD-658's `restartCompleted` supersedes
    // the completed instance with a fresh `returned` one — the same reason `start` reports after
    // an in-product edit (the case above). Close/proposeClose read the stale fingerprint without
    // re-classifying, so they name `changed_after_approval`. Either way the money is blocked.
    expect(unapprovedEntry(startRefusal)).toMatchObject({ reason_counts: { returned: 1 } })
  })

  it('refuses to freeze a run after its sheet was edited and approved again', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [10],
      classify: true,
      ssEnrolled: false,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    const payrollUser = await app.asStaff()
    const ctx = payrollContext(payrollUser.userAccountId, month.org.legalEntityId)
    const started = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, ctx)
    const recordId = (await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [month.contract.id, `${PERIOD}-10`],
    )).rows[0]?.id
    if (!recordId) throw new Error('approval-basis fixture has no attendance record')
    // The same «direct content change» the test above makes, and for the same reason:
    // `times_unknown` is unwritable after the cut-over and unhashed by fingerprint v2, so a
    // segment clock is the change that actually moves the sheet.
    await moveSegmentOut(ownerPool(), recordId)
    const stale = (await readAttendanceDayApprovals(ownerPool(), {
      legalEntityId: month.org.legalEntityId,
      fromDate: `${PERIOD}-01`,
      toDate: `${PERIOD}-30`,
      departmentId: month.department.id,
    }))[0]
    expect(stale).toMatchObject({ reason: 'changed_after_approval', approved: false })
    if (!stale?.approval_instance_id || !stale.current_fingerprint) {
      throw new Error('approval-basis fixture cannot reapprove without the current sheet fingerprint')
    }
    // This models the engine's completed approval evidence after the content change; the
    // run basis remains immutable and must still reject this now-current approval.
    await reapproveCompletedSheetFixture(stale.daily_sheet_id!)
    expect((await readAttendanceDayApprovals(ownerPool(), {
      legalEntityId: month.org.legalEntityId,
      fromDate: `${PERIOD}-01`,
      toDate: `${PERIOD}-30`,
      departmentId: month.department.id,
    }))[0]).toMatchObject({ reason: 'approved', approved: true })

    const refusal = await refusalOf(() => createPayrollRunService().freeze(started.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx))
    expect(unapprovedEntry(refusal)).toMatchObject({
      reason_counts: { changed_since_run_start: 1 },
    })
    expect(String(unapprovedEntry(refusal)?.subject)).toContain(
      'تغيّر الكشف بعد احتساب الدفعة — أعِد احتساب دفعة جديدة',
    )
    const fresh = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, ctx)
    await expect(createPayrollRunService().freeze(fresh.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx)).resolves.toMatchObject({ frozen: true })
  })

  it('freezes only the latest completed payment sequence', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [11],
      acceptOutOfRosterDays: [11],
      classify: true,
      ssEnrolled: false,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: PERIOD })
    const payrollUser = await app.asStaff()
    const ctx = payrollContext(payrollUser.userAccountId, month.org.legalEntityId)
    const runs = createPayrollRunService()
    const first = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, ctx)
    const latest = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, ctx)
    await expect(runs.freeze(first.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx)).rejects.toMatchObject({ status: 409 })
    await expect(runs.freeze(latest.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx)).resolves.toMatchObject({ frozen: true })

    const halted = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
      sequence: 3,
      status: 'halted',
    })
    await expect(runs.freeze(halted.id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx)).rejects.toMatchObject({ status: 409 })
  })

  it('settles only a frozen payment run for both period and cycle sources', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture({ n: 65608 })
    const person = await seedPersonFixture({ n: 65608 })
    const contract = await seedContractFixture({
      n: 65608,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      effectiveFrom: '2026-01-01',
    })
    const periodCases = [
      { yearMonth: '2026-06', versionKind: 'payment' as const, status: 'completed' as const, accepted: false },
      { yearMonth: '2026-07', versionKind: 'audit' as const, status: 'frozen' as const, accepted: false },
      { yearMonth: '2026-08', versionKind: 'payment' as const, status: 'completed' as const, accepted: true },
    ]
    const periodPayslips: Array<{ period: string; payslipId: string }> = []
    const periodRunIds: string[] = []
    for (const testCase of periodCases) {
      const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: testCase.yearMonth })
      const run = await seedPayrollRunFixture({
        accountingPeriodId: period.id,
        versionKind: testCase.versionKind,
        status: testCase.status,
      })
      const payslip = await seedPayslipFixture({
        payrollRunId: run.id,
        personId: person.id,
        contractId: contract.id,
        periodRef: testCase.yearMonth,
        gross: '100.0000',
        deductions: '0.0000',
        net: '100.0000',
        status: 'approved',
      })
      periodPayslips.push({ period: testCase.yearMonth, payslipId: payslip.id })
      periodRunIds.push(run.id)
    }

    const payrollUser = await app.asStaff()
    const ctx = payrollContext(payrollUser.userAccountId, org.legalEntityId)
    const settlements = createSettlementService()
    for (const [index, testCase] of periodCases.entries()) {
      let assembled: Awaited<ReturnType<typeof settlements.assemble>> | undefined
      let error: unknown
      try {
        if (testCase.accepted) await freezePaymentRunForTest(periodRunIds[index]!, ctx)
        assembled = await settlements.assemble({ period: testCase.yearMonth, person_id: person.id }, ctx)
      } catch (caught) {
        error = caught
      }
      if (!testCase.accepted) {
        expect(error).toMatchObject({ code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409 })
      } else {
        expect(assembled?.settlement.payslip_ids).toEqual([periodPayslips[index]!.payslipId])
      }
    }

    const legacySettlement = await seedSettlementFixture({
      personId: person.id,
      periodRef: '2026-06',
      payslipIds: periodPayslips.map((row) => row.payslipId),
      gross: '300.0000',
      deductions: '0.0000',
      net: '300.0000',
    })
    await expect(settlements.settle(legacySettlement.id, ctx)).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      details: { invalid_payslip_count: 2 },
    })

    const cycleCases = [
      { start: '2026-09-01', end: '2026-09-15', versionKind: 'payment' as const, status: 'completed' as const, accepted: false },
      { start: '2026-10-01', end: '2026-10-15', versionKind: 'audit' as const, status: 'frozen' as const, accepted: false },
      { start: '2026-11-01', end: '2026-11-15', versionKind: 'payment' as const, status: 'completed' as const, accepted: true },
    ]
    const cyclePayslips: Array<{ cycleId: string; payslipId: string; runId: string }> = []
    for (const [index, testCase] of cycleCases.entries()) {
      const cycle = await seedPayCycleFixture({
        kind: 'free_date',
        periodStart: testCase.start,
        periodEnd: testCase.end,
        endMode: 'planned_editable',
        status: 'closed',
        participants: [{ contractId: contract.id, personId: person.id, routing: 'direct' }],
      })
      const run = await seedPayrollRunFixture({
        payCycleId: cycle.id,
        versionKind: testCase.versionKind,
        status: testCase.status,
      })
      const payslip = await seedPayslipFixture({
        payrollRunId: run.id,
        personId: person.id,
        contractId: contract.id,
        periodRef: `2026-${String(index + 9).padStart(2, '0')}`,
        gross: '100.0000',
        deductions: '0.0000',
        net: '100.0000',
        status: 'approved',
      })
      cyclePayslips.push({ cycleId: cycle.id, payslipId: payslip.id, runId: run.id })
    }
    for (const [index, testCase] of cycleCases.entries()) {
      let assembled: Awaited<ReturnType<typeof settlements.assemble>> | undefined
      let error: unknown
      try {
        if (testCase.accepted) await freezePaymentRunForTest(cyclePayslips[index]!.runId, ctx)
        assembled = await settlements.assemble({ pay_cycle_id: cyclePayslips[index]!.cycleId, person_id: person.id }, ctx)
      } catch (caught) {
        error = caught
      }
      if (!testCase.accepted) {
        expect(error).toMatchObject({ code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409 })
      } else {
        expect(assembled?.settlement.payslip_ids).toEqual([cyclePayslips[index]!.payslipId])
      }
    }
  })
})
