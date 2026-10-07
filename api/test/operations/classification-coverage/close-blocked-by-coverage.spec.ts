import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BlockingItems } from '@tajwal/contracts'
import { createAccountingPeriodService } from '../../../src/money/payroll/index.js'
import { overrideBlocker } from '../../../src/money/payroll/close/periods.service.js'
import {
  CLASSIFICATION_MISSING_DEFAULTS,
  reconcileClassificationCoverage,
} from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { templateIdFor } from '../../../db/seed/templates.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedReviewQueueItemFixture,
  supersedeActiveSystemRuleSetFixture,
} from '../../fixtures/p3/index.js'
import { seedRoles } from '../../../db/seed/access-control.js'
import {
  approveAttendanceDaysFixture,
  seedAccountingPeriodFixture,
  seedPayrollRunFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { capturePaymentRunApprovalBasisForTest, freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'
import { loadDailySheetSnapshot } from '../../../src/surfaces/workflow/sheet-fingerprint.js'
import { withTransaction } from '../../../src/platform/db/tx.js'

/**
 * PD-542 — close reads live 0408 coverage even if reconciliation was missed. The stable
 * synthetic id uses the same override lookup as a persisted queue id, and approval repeats
 * the blocker read after a period has been proposed.
 */

const PERIOD = '2026-08'
const HOURS = 8 * 60 * 60

async function seedGap(
  org: Awaited<ReturnType<typeof seedOrgFixture>>,
  n: number,
): Promise<Awaited<ReturnType<typeof seedAttendanceRecordFixture>>> {
  const person = await seedPersonFixture({ n, nameAr: `موظف إقفال ${n}` })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    effectiveFrom: '2026-01-01',
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8, restWeekdays: [] })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: `${PERIOD}-05`,
    deviceSeconds: HOURS,
    payableSeconds: HOURS,
  })
  // PD-624: the day is approved through payroll intake, so this file's close sees only the
  // classification gap it is about, not an `unapproved_days` blocker beside it.
  await approveAttendanceDaysFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })

  // Model a pre-gate approved-but-unclassified day. The live workflow can no longer create
  // this state because readiness blocks signing; seed the historical gap through ownerPool.
  const { rows: sheets } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM daily_sheet
      WHERE legal_entity_id = $1 AND department_id = $2 AND sheet_date = $3::date`,
    [org.legalEntityId, org.openDepartmentId, `${PERIOD}-05`],
  )
  const sheetId = sheets[0]?.id
  if (!sheetId) throw new Error(`seedGap: no daily sheet for legacy state ${PERIOD}-05`)
  await ownerPool().query('DELETE FROM day_classification WHERE attendance_record_id = $1', [record.id])
  const legacySnapshot = await withTransaction((tx) => loadDailySheetSnapshot(tx, sheetId))
  const approvalFingerprint = await ownerPool().query(
    `UPDATE approval_instance
        SET approved_fingerprint = $2
      WHERE daily_sheet_id = $1 AND state = 'completed'
        AND cycle = (SELECT max(latest.cycle) FROM approval_instance latest
                      WHERE latest.daily_sheet_id = $1 AND latest.state = 'completed')`,
    [sheetId, legacySnapshot.fingerprint],
  )
  if (approvalFingerprint.rowCount !== 1) {
    throw new Error(`seedGap: no completed approval to attach legacy fingerprint for ${sheetId}`)
  }
  return record
}

async function ageGapRecord(recordId: string): Promise<void> {
  // Each statement autocommits on its own — deliberately NOT wrapped in one transaction.
  // `attendance_record` carries a DEFERRABLE INITIALLY DEFERRED constraint trigger
  // (`attendance_record_has_effective_segment`, migration 1150, PD-673 R1), so an UPDATE
  // inside an open transaction leaves a *pending trigger event* on the table and the next
  // `ALTER TABLE ... ENABLE TRIGGER` is refused with `0A000: cannot ALTER TABLE
  // "attendance_record" because it has pending trigger events`. Autocommit lets the deferred
  // trigger fire at the end of the UPDATE's own transaction, so the re-enable finds none.
  await ownerPool().query('ALTER TABLE attendance_record DISABLE TRIGGER attendance_record_touch')
  try {
    await ownerPool().query(
      `UPDATE attendance_record
          SET updated_at = now() - (($2::int) * interval '1 minute')
        WHERE id = $1`,
      [recordId, CLASSIFICATION_MISSING_DEFAULTS.graceMinutes + 1],
    )
  } finally {
    await ownerPool().query('ALTER TABLE attendance_record ENABLE TRIGGER attendance_record_touch')
  }
}

async function seedQueueSlaV2(legalEntityId: string): Promise<void> {
  const { rows } = await ownerPool().query<{
    kind: RuleSpec['kind']
    targeting: Record<string, unknown>
    priority: number
    scope_level: number
    template_id: string
    parameters: Record<string, unknown>
  }>(
    `SELECT r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
       FROM rule r JOIN rule_set rs ON rs.id = r.rule_set_id
      WHERE rs.legal_entity_id = $1 AND rs.kind = 'system' AND rs.status = 'active'
        AND r.archived_at IS NULL
      ORDER BY r.sort_order, r.id`,
    [legalEntityId],
  )
  if (!rows.some((row) => row.kind === 'queue_sla')) {
    throw new Error(`expected an active queue_sla rule for entity ${legalEntityId}`)
  }
  const rules: RuleSpec[] = rows.map((row) => {
    const parameters = row.parameters
    const byKind = (parameters['by_kind'] ?? {}) as Record<string, unknown>
    return {
      kind: row.kind,
      targeting: row.targeting as RuleSpec['targeting'],
      priority: row.priority,
      scopeLevel: row.scope_level as RuleSpec['scopeLevel'],
      templateId: row.kind === 'queue_sla' ? templateIdFor('queue_sla', 2) : row.template_id,
      parameters:
        row.kind === 'queue_sla'
          ? {
              ...parameters,
              by_kind: Object.fromEntries(
                Object.entries(byKind).filter(([kind]) => kind !== 'classification_missing'),
              ),
            }
          : parameters,
    }
  })
  await supersedeActiveSystemRuleSetFixture(rules, { version: 2, effectiveFrom: '2026-01-01' })
}

async function classificationQueueItem(departmentId: string) {
  const { rows } = await ownerPool().query<{
    id: string
    role_code: string | null
    blocks_close: boolean
  }>(
    `SELECT q.id, r.code AS role_code, q.blocks_close
       FROM review_queue_item q
       LEFT JOIN role r ON r.id = q.escalates_to_role_id
      WHERE q.kind = 'classification_missing' AND q.department_id = $1
        AND q.period = $2 AND q.status <> 'resolved'`,
    [departmentId, PERIOD],
  )
  return rows
}

function actorContext(actorId: string, legalEntityId: string): WriteContext & { legalEntityId: string } {
  return {
    actorId,
    actorRole: 'payroll_accountant',
    realm: 'staff',
    requestId: `pd542-close-${actorId}`,
    legalEntityId,
  }
}

function blockerItems(error: unknown): Array<Record<string, unknown>> {
  if (!(error instanceof BlockingItems)) throw error
  return error.details['items'] as Array<Record<string, unknown>>
}

describe('payroll close blocks on live classification coverage (PD-542)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('propose-close blocks a young synthetic gap when no queue row exists', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    await seedQueueSlaV2(org.legalEntityId)
    await seedGap(org, 54301)
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const staff = await app.asStaff()
    const ctx = actorContext(staff.userAccountId, org.legalEntityId)
    // E2E-009: propose requires a completed payment run before it checks blockers.
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    await capturePaymentRunApprovalBasisForTest(run.id)
    await freezePaymentRunForTest(run.id, ctx)

    let refusal: unknown
    try {
      await createAccountingPeriodService().proposeClose(
        period.id,
        { reason_code_id: null, note: null },
        ctx,
      )
    } catch (error) {
      refusal = error
    }
    expect(refusal).toBeInstanceOf(BlockingItems)
    const items = blockerItems(refusal)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      kind: 'classification_missing',
      owner_role: 'payroll_accountant',
      queue_item_id: `classification_missing:${org.openDepartmentId}:${PERIOD}`,
    })
  })

  it('does not double-count live coverage when its real queue item exists', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    await seedQueueSlaV2(org.legalEntityId)
    const record = await seedGap(org, 54302)
    await ageGapRecord(record.id)
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const staff = await app.asStaff()
    // E2E-009: propose requires a completed payment run before it checks blockers.
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const ctx = actorContext(staff.userAccountId, org.legalEntityId)
    await capturePaymentRunApprovalBasisForTest(run.id)
    await freezePaymentRunForTest(run.id, ctx)
    await reconcileClassificationCoverage(
      { legalEntityId: org.legalEntityId, departmentId: org.openDepartmentId, period: PERIOD },
      ctx,
    )
    const { rows: queueItems } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE kind = 'classification_missing'
        AND department_id = $1 AND period = $2 AND status <> 'resolved'`,
      [org.openDepartmentId, PERIOD],
    )
    const realId = queueItems[0]?.id
    if (!realId) throw new Error('reconcile did not open the real queue item')

    let refusal: unknown
    try {
      await createAccountingPeriodService().proposeClose(
        period.id,
        { reason_code_id: null, note: null },
        actorContext(staff.userAccountId, org.legalEntityId),
      )
    } catch (error) {
      refusal = error
    }
    const items = blockerItems(refusal)
    expect(items.filter((item) => item.kind === 'classification_missing')).toHaveLength(1)
    expect(items[0]?.queue_item_id).toBe(realId)
  })

  it('proposeClose blocks a legacy v2 item despite false blocks_close and reconcile repairs it', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    await seedQueueSlaV2(org.legalEntityId)
    await seedGap(org, 54307)
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const staff = await app.asStaff()
    const ctx = actorContext(staff.userAccountId, org.legalEntityId)
    const oldItem = await seedReviewQueueItemFixture({
      kind: 'classification_missing',
      subjectRef: { department_id: org.openDepartmentId, period: PERIOD },
      departmentId: org.openDepartmentId,
      period: PERIOD,
      escalatesToRole: 'department_head',
      blocksClose: false,
    })
    // The seeded run represents the final computation after this legacy gap existed.
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    await capturePaymentRunApprovalBasisForTest(run.id)
    await freezePaymentRunForTest(run.id, ctx)
    expect(await classificationQueueItem(org.openDepartmentId)).toEqual([
      expect.objectContaining({
        id: oldItem.id,
        role_code: 'department_head',
        blocks_close: false,
      }),
    ])

    let refusal: unknown
    try {
      await createAccountingPeriodService().proposeClose(
        period.id,
        { reason_code_id: null, note: null },
        ctx,
      )
    } catch (error) {
      refusal = error
    }
    expect(refusal).toBeInstanceOf(BlockingItems)
    expect(blockerItems(refusal)).toContainEqual(expect.objectContaining({
      kind: 'classification_missing',
      queue_item_id: oldItem.id,
    }))

    await reconcileClassificationCoverage(
      { legalEntityId: org.legalEntityId, departmentId: org.openDepartmentId, period: PERIOD },
      ctx,
    )
    expect(await classificationQueueItem(org.openDepartmentId)).toEqual([
      expect.objectContaining({
        id: oldItem.id,
        role_code: 'payroll_accountant',
        blocks_close: true,
      }),
    ])
  })

  it('approveClose re-checks a legacy v2 item and reconcile repairs its owner and flag', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    await seedQueueSlaV2(org.legalEntityId)
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const staff = await app.asStaff()
    const ctx = actorContext(staff.userAccountId, org.legalEntityId)
    // E2E-009: propose refuses a month with no completed payment run.
    // This gap predates the proposal and is explicitly waived for proposing. Approval must
    // still re-read a legacy queue row; after proposal only queue metadata is reconciled.
    await seedGap(org, 54303)
    await overrideBlocker(period.id, {
      queue_item_id: `classification_missing:${org.openDepartmentId}:${PERIOD}`,
      reason_code_id: null,
      note: 'تجاوز معتمد لاختبار إعادة فحص الموافقة',
    }, ctx)
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    await capturePaymentRunApprovalBasisForTest(run.id)
    await freezePaymentRunForTest(run.id, ctx)
    await expect(createAccountingPeriodService().proposeClose(period.id, { reason_code_id: null, note: null }, ctx)).resolves.toMatchObject({
      status: 'proposed',
    })
    const oldItem = await seedReviewQueueItemFixture({
      kind: 'classification_missing',
      subjectRef: { department_id: org.openDepartmentId, period: PERIOD },
      departmentId: org.openDepartmentId,
      period: PERIOD,
      escalatesToRole: 'department_head',
      blocksClose: false,
    })

    const approver = await app.asStaff()
    let refusal: unknown
    try {
      await createAccountingPeriodService().approveClose(
        period.id,
        { reason_code_id: null, note: null },
        actorContext(approver.userAccountId, org.legalEntityId),
      )
    } catch (error) {
      refusal = error
    }
    expect(refusal).toBeInstanceOf(BlockingItems)
    expect(blockerItems(refusal)).toContainEqual(expect.objectContaining({
      kind: 'classification_missing',
      queue_item_id: oldItem.id,
    }))

    await reconcileClassificationCoverage(
      { legalEntityId: org.legalEntityId, departmentId: org.openDepartmentId, period: PERIOD },
      ctx,
    )
    expect(await classificationQueueItem(org.openDepartmentId)).toEqual([
      expect.objectContaining({
        id: oldItem.id,
        role_code: 'payroll_accountant',
        blocks_close: true,
      }),
    ])
  })

  it('overrideBlocker waives the deterministic synthetic id', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    await seedGap(org, 54304)
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const staff = await app.asStaff()
    const ctx = actorContext(staff.userAccountId, org.legalEntityId)
    const syntheticId = `classification_missing:${org.openDepartmentId}:${PERIOD}`

    await expect(
      overrideBlocker(period.id, {
        queue_item_id: syntheticId,
        reason_code_id: null,
        note: 'تجاوز معتمد لتصنيف الشهر',
      }, ctx),
    ).resolves.toMatchObject({ period_id: period.id, queue_item_id: syntheticId })
    // E2E-009: propose refuses a month with no completed payment run.
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    await capturePaymentRunApprovalBasisForTest(run.id)
    await freezePaymentRunForTest(run.id, ctx)
    await expect(createAccountingPeriodService().proposeClose(period.id, { reason_code_id: null, note: null }, ctx)).resolves.toMatchObject({
      status: 'proposed',
    })
  })

  it('overrideBlocker waives a live classification blocker by its real queue item id', async () => {
    await seedRoles()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture()
    await seedQueueSlaV2(org.legalEntityId)
    const record = await seedGap(org, 54306)
    await ageGapRecord(record.id)
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: PERIOD })
    const staff = await app.asStaff()
    const ctx = actorContext(staff.userAccountId, org.legalEntityId)
    const result = await reconcileClassificationCoverage(
      { legalEntityId: org.legalEntityId, departmentId: org.openDepartmentId, period: PERIOD },
      ctx,
    )
    const realItemId = result.itemId
    if (!realItemId) throw new Error('reconcile did not open the real classification queue item')

    await expect(
      overrideBlocker(period.id, {
        queue_item_id: realItemId,
        reason_code_id: null,
        note: 'تجاوز معتمد لتصنيف الشهر',
      }, ctx),
    ).resolves.toMatchObject({ period_id: period.id, queue_item_id: realItemId })
    // E2E-009: propose refuses a month with no completed payment run.
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    await capturePaymentRunApprovalBasisForTest(run.id)
    await freezePaymentRunForTest(run.id, ctx)
    await expect(createAccountingPeriodService().proposeClose(period.id, { reason_code_id: null, note: null }, ctx)).resolves.toMatchObject({
      status: 'proposed',
    })
  })
})
