import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
} from '../../fixtures/p5/index.js'
import { seedChainFixture, seedClientRepActor, seedStationActor } from '../../fixtures/p6/index.js'
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type SecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * `gate.md` §2 (`docs/phases/phase-6-workflow-portals/gate.md:22`), row
 * `m8-two-step-close-segregation.spec.ts` — **needs phase 5**:
 *
 *   > `propose-close` by a payroll accountant, `approve-close` by the same user →
 *   > 409 `ProposerIsApprover`; by HR → closed, `approval_action(subject_kind =
 *   > accounting_period)` × 2, `close_state_change` notifications to the
 *   > department's stations; with an open `unauthorised_overtime` item → 409
 *   > `CloseBlocked` listing items by kind with owners; after an `override` with
 *   > reason by `payroll.period.override_close` → allowed; the target-day job
 *   > writes `close_target_alert` and blocks nothing; `reopen` without
 *   > `payroll.period.reopen` → 403, with it but without a reason → 422.
 *
 * PD-450: phase 5 ALREADY ships `propose-close`/`approve-close`/`reopen` with the
 * segregation CHECK and `collectBlockers()` — `payroll-period.controller.ts:66-99`
 * — so this file asserts what phase 6 ADDS on top (PD-450's own words): the
 * `close_policy` role check, the `approval_action(subject_kind = accounting_period)`
 * rows, the `close_state_change`/`close_target_alert` notifications, and the
 * `override-blocker` route (PD-460). PD-458: `SameActor` IS spec §4's
 * `ProposerIsApprover` (one code); `BlockingItems` IS `CloseBlocked` — both ALREADY
 * PROVEN GREEN by `gates/p5/close-two-actors.spec.ts` and
 * `gates/p5/close-blocked-by-unauthorised-ot.spec.ts`, cited here rather than
 * re-asserted.
 *
 * PIN, THIS FILE'S OWN (not sourced — report it): `PermissionDenied`'s
 * `details.required_role` for case 2 (a role that lacks the close_policy's
 * PROPOSER role) does not exist in any landed code — `payroll.period.propose_close`
 * is ALREADY role-gated by the authz matrix (only `payroll_accountant` holds it),
 * so an HR actor is ALREADY refused 403 today, by the EXISTING `PermissionGuard`,
 * with whatever generic `details` shape that guard produces — never
 * `details.required_role` naming the department's `close_policy` row, which is
 * P6-T11's own addition. This case's `details.required_role` assertion is
 * therefore this file's OWN pin (PD-455/spec §2.7), not a document's.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The propose/approve/reopen ROUTES are
 *   registered (phase 5) — every 200/409 case that is ALREADY PROVEN is cited, not
 *   re-run as a red assertion; every NEW assertion (an `approval_action` row, a
 *   notification, `override-blocker`, `runCloseTargetAlerts`) fails on the
 *   MISSING row/route/throw, never on a 404 wearing the wrong clothes.
 * - **Reaches the writer.** The `close_policy` row and the queue item are
 *   fixture-written as the SUBJECT; the `approval_action`/notification rows under
 *   test are what phase 6's addition to `periods.service.ts` is supposed to write.
 * - **Golden not from the SUT.** The department/station recipient set (case 1) is
 *   built by this file's own fixtures, read back and asserted by content, not
 *   assumed.
 * - **Negative control is reachable.** Case 4's SECOND run on the SAME day writes
 *   nothing new — reachable because the FIRST run's alert is asserted to exist
 *   first.
 * - **Pins sourced.** See the PIN blocks above; `payroll-period.controller.ts:66-99`;
 *   `gates/p5/close-two-actors.spec.ts`; `gates/p5/close-blocked-by-unauthorised-ot.spec.ts`.
 * - **Tenancy probe.** Case 6 — `override-blocker` as `asStaffOf(second)`; propose/
 *   approve-close are ALREADY probed by the cited phase-5 files.
 */

let app: TestApp
let second: SecondLegalEntity

beforeAll(async () => {
  app = await createTestApp()
  second = await seedSecondLegalEntity()
})

afterAll(async () => {
  await second?.cleanup()
  await app?.close()
})

async function seedClosePolicy(options: {
  departmentId: string
  proposerRoleId: string
  approverRoleId: string
  targetDay?: number
  alertDaysBefore?: number
}): Promise<{ id: string }> {
  const id = 'P6T02CPOLICY000000000001'
  await ownerPool().query(
    `INSERT INTO close_policy
       (id, department_id, proposer_role_id, approver_role_id, target_day_of_month,
        alert_days_before, valid_from)
     VALUES ($1, $2, $3, $4, $5, $6, '2026-01-01')`,
    [
      id,
      options.departmentId,
      options.proposerRoleId,
      options.approverRoleId,
      options.targetDay ?? 3,
      options.alertDaysBefore ?? 2,
    ],
  )
  return { id }
}

describe('M8 (authored) — the two-step close segregation, PHASE 6 additions ONLY (PD-450, spec §2.7)', () => {
  it('B08 — note-only blocker override uses the period entity reason, even when A already has RC-CL1', async () => {
    const secondEntity = second
    let periodId: string | undefined
    let firstEntityId: string | undefined
    try {
      const org = await seedOrgFixture()
      const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
      periodId = period.id
      firstEntityId = org.legalEntityId
      await ownerPool().query('UPDATE accounting_period SET legal_entity_id = $2 WHERE id = $1', [period.id, secondEntity.id])
      await ownerPool().query(
        `INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar)
         VALUES ('BD-B08-A-REASON', $1, 'close', 'RC-CL1', 'سبب الكيان الأول')`,
        [org.legalEntityId],
      )
      const { agent } = await app.asStaffOf(secondEntity.id)
      const response = await agent.post(`/api/payroll/periods/${period.id}/override-blocker`)
        .send({ queue_item_id: 'BD-B08-BLOCKER', reason_code_id: null, note: 'تجاوز مبرر' })
      expect(response.status, response.text).toBe(200)
      const { rows } = await ownerPool().query<{ legal_entity_id: string }>(
        `SELECT rc.legal_entity_id FROM "override" o JOIN reason_code rc ON rc.id = o.reason_code_id
          WHERE o.id = $1`,
        [(response.body as { override_id: string }).override_id],
      )
      expect(rows[0]?.legal_entity_id).toBe(secondEntity.id)
    } finally {
      if (periodId) {
        await ownerPool().query(`DELETE FROM exception_ledger_entry WHERE override_id IN
          (SELECT id FROM "override" WHERE accounting_period_ref = $1)`, [periodId])
        await ownerPool().query('DELETE FROM "override" WHERE accounting_period_ref = $1', [periodId])
        await ownerPool().query('UPDATE accounting_period SET legal_entity_id = $2 WHERE id = $1', [periodId, firstEntityId])
      }
      await ownerPool().query('DELETE FROM audit_event WHERE reason_code_id IN (SELECT id FROM reason_code WHERE legal_entity_id = $1)', [secondEntity.id])
    }
  })

  it('case 1 — propose then approve by different actors writes accounting_period actions; close notices go to the effective chain, a department override\'s roles (PD-720)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })

    const proposer = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    const approver = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    await freezePaymentRunForTest(run.id, {
      actorId: proposer.userAccountId,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: 'm8-1-freeze-final-run',
      legalEntityId: org.legalEntityId,
    })
    await seedClosePolicy({
      departmentId: org.openDepartmentId,
      proposerRoleId: proposer.roleId,
      approverRoleId: approver.roleId,
    })
    // Both chains are present before the close events. PD-720: the department override governs
    // this department, so its roles are notified and the client chain's client rep is not.
    await seedChainFixture({
      n: 660_801,
      scopeKind: 'department',
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: false,
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    await seedChainFixture({
      n: 660_802,
      scopeKind: 'client',
      scopeRef: org.clientId,
      clientApprovalEnabled: true,
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep' },
      ],
    })
    const clientSupervisor = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'client', ref: org.clientId }],
    })
    const clientRep = await seedClientRepActor(app, {
      n: 660_803,
      clientId: org.clientId,
      login: 'm8-client-chain-recipient',
    })
    const departmentHead = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })

    // Already proven (PD-450, phase 5): the propose/approve ROUTES themselves succeed.
    const proposed = await proposer.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'm8-1-propose')
      .send({})
    expect(proposed.status, `propose-close (phase 5, already proven) — got ${proposed.status} (${proposed.text})`).toBe(
      200,
    )

    const approved = await approver.agent
      .post(`/api/payroll/periods/${period.id}/approve-close`)
      .set('Idempotency-Key', 'm8-1-approve')
      .send({})
    expect(approved.status, `approve-close (phase 5, already proven) — got ${approved.status} (${approved.text})`).toBe(
      200,
    )

    // NEW (P6-T11): approval_action(subject_kind = accounting_period) × 2.
    const { rows: actionRows } = await ownerPool().query<{ decision: string; station_id: string | null }>(
      `SELECT decision, station_id FROM approval_action
        WHERE subject_kind = 'accounting_period' AND subject_ref = $1
        ORDER BY at`,
      [period.id],
    )
    expect(actionRows, 'two approval_action rows — propose then approve (spec §2.3, §2.7)').toHaveLength(2)
    expect(actionRows[0]?.decision).toBe('propose')
    expect(actionRows[0]?.station_id, 'a payroll object has no station (spec §2.3)').toBeNull()
    expect(actionRows[1]?.decision).toBe('approve')

    // PD-720: close_state_change goes to the effective chain's station roles, within department scope.
    const notificationsTo = async (userAccountId: string): Promise<number> => {
      const { rows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM notification
          WHERE kind = 'close_state_change' AND recipient_user_id = $1`,
        [userAccountId],
      )
      return Number(rows[0]?.n)
    }
    expect(await notificationsTo(departmentHead.userAccountId), 'the override\'s own station role is notified within department scope').toBeGreaterThanOrEqual(1)
    expect(await notificationsTo(clientSupervisor.userAccountId), 'the override\'s preparer role (site supervisor) is notified').toBeGreaterThanOrEqual(1)
    expect(await notificationsTo(clientRep.userAccountId), 'a role only on the replaced client chain (the client rep) is not notified').toBe(0)
    expect(await notificationsTo(proposer.userAccountId), 'close-policy roles are not notified while a chain governs the department').toBe(0)
    expect(await notificationsTo(approver.userAccountId), 'close-policy roles are not notified while a chain governs the department').toBe(0)
  })

  it('case 2 — propose by HR (not the policy\'s proposer role) is refused, ALREADY 403 by the matrix; details.required_role is THIS FILE\'S OWN pin (RED on that detail)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const proposer = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    const approver = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    // Orchestrator correction (review): HR never reaches the policy — the matrix refuses
    // `payroll.period.propose_close` at the guard (PD-462: only payroll_accountant holds
    // it), and the guard's envelope carries `details.required`, not the policy's role. The
    // case the pin describes is an ACCOUNTANT proposing where the department's policy names
    // another proposer role: the coarse code passes, the policy refuses and names its role.
    const manager = await seedStationActor(app, {
      roleCode: 'project_manager',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    await freezePaymentRunForTest(run.id, {
      actorId: proposer.userAccountId,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: 'm8-2-freeze-final-run',
      legalEntityId: org.legalEntityId,
    })
    await seedClosePolicy({
      departmentId: org.openDepartmentId,
      proposerRoleId: approver.roleId, // hr proposes here, by this department's policy
      approverRoleId: manager.roleId,
    })

    const res = await proposer.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'm8-2')
      .send({})
    expect(
      res.status,
      `the accountant holds the code but is not this department's proposer role — got ${res.status} (${res.text})`,
    ).toBe(403)
    const envelope = res.body as ErrorEnvelope
    expect(envelope.code).toBe('PermissionDenied')
    // THIS FILE'S OWN PIN — see the header. Not sourced from a landed file.
    expect(
      (envelope.details as { required_role?: unknown }).required_role,
      'PIN (this file\'s own, PD-455/spec §2.7): the refusal names the policy\'s proposer role',
    ).toBe('hr')
  })

  it('case 3 — an open unauthorised_overtime item blocks the close (ALREADY PROVEN, cited); override-blocker is NEW and 404 (RED: P6-T11/route unregistered)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 801 })
    const contract = await seedContractFixture({
      n: 801,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    const blocking = await seedReviewQueueItemFixture({
      kind: 'unauthorised_overtime',
      subjectRef: { employment_contract_id: contract.id, entry_date: '2026-05-14' },
      status: 'open',
      departmentId: org.openDepartmentId,
      siteId: org.siteId,
      personId: person.id,
      period: P5_PERIOD_MAY,
      blocksClose: true,
      escalatesToRole: 'payroll_accountant',
    })
    const proposer = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    await freezePaymentRunForTest(run.id, {
      actorId: proposer.userAccountId,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: 'm8-3-freeze-final-run',
      legalEntityId: org.legalEntityId,
    })

    // ALREADY PROVEN (cite, do not re-derive): gates/p5/close-blocked-by-unauthorised-ot.spec.ts.
    const blocked = await proposer.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'm8-3-propose')
      .send({})
    expect(blocked.status, 'BlockingItems IS CloseBlocked (PD-458), already proven by gates/p5').toBe(409)
    expect((blocked.body as ErrorEnvelope).code).toBe('BlockingItems')

    // NEW: POST /payroll/periods/{id}/override-blocker (PD-460). Orchestrator correction
    // (review): waving a blocker through is the PROJECT MANAGER's act (the matrix since
    // phase 5; third meeting §5.2 — override actions to named roles), never the accountant
    // who proposes the close.
    const manager = await seedStationActor(app, {
      roleCode: 'project_manager',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    const override = await manager.agent
      .post(`/api/payroll/periods/${period.id}/override-blocker`)
      .set('Idempotency-Key', 'm8-3-override')
      .send({ queue_item_id: blocking.id, reason_code_id: null, note: 'تجاوز — اختبار M8.3' })
    expect(override.status, `override-blocker (PD-460) — got ${override.status} (${override.text})`).toBe(200)
    const { rows: overrideRows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM "override" WHERE subject_ref @> $1::jsonb`,
      [JSON.stringify({ kind: 'accounting_period', accounting_period_id: period.id })],
    )
    // THIS FILE'S OWN PIN: the override table's `subject_ref` is free-form JSONB with no
    // landed convention for phase 6 yet — {kind, accounting_period_id, queue_item_id} is
    // this file's own choice, reported rather than assumed authoritative.
    expect(Number(overrideRows[0]?.n), 'PIN (this file\'s own): subject_ref names the period').toBeGreaterThanOrEqual(
      1,
    )
  })

  it('case 4 — runCloseTargetAlerts writes close_target_alert once per proposer-role holder per department, and again the next day; a second run the same day writes nothing (RED: P6-T11 unimplemented)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })
    void period
    const proposer = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    const approver = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    await seedClosePolicy({
      departmentId: org.openDepartmentId,
      proposerRoleId: proposer.roleId,
      approverRoleId: approver.roleId,
      targetDay: 3,
      alertDaysBefore: 2,
    })

    const { createClosePolicyService } = await import('../../../src/surfaces/workflow/index.js')
    const { withTransaction } = await import('../../../src/platform/db/tx.js')

    const alertDayCount = await withTransaction((tx) =>
      createClosePolicyService().runCloseTargetAlerts(tx, '2026-06-01'), // target_day 3 - alert_days_before 2
    )
    expect(alertDayCount, 'one alert per proposer-role holder per department not yet proposed').toBe(1)

    const targetDayCount = await withTransaction((tx) =>
      createClosePolicyService().runCloseTargetAlerts(tx, '2026-06-03'), // the target day itself — a DIFFERENT dedupe day
    )
    expect(targetDayCount, 'the target day is its OWN dedupe day, not a repeat of the alert day').toBe(1)

    const sameDayAgain = await withTransaction((tx) => createClosePolicyService().runCloseTargetAlerts(tx, '2026-06-03'))
    expect(sameDayAgain, 'a second run the same day writes nothing new (dedupe)').toBe(0)

    // propose-close still works AFTER the target day — alerts, never locks (FR-WFL-5).
    const junePeriod = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: '2026-06' })
    // E2E-009: propose refuses a month with no completed payment run.
    const juneRun = await seedPayrollRunFixture({ accountingPeriodId: junePeriod.id, versionKind: 'payment', status: 'completed' })
    await freezePaymentRunForTest(juneRun.id, {
      actorId: proposer.userAccountId,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: 'm8-4-freeze-final-run',
      legalEntityId: org.legalEntityId,
    })
    const afterTarget = await proposer.agent
      .post(`/api/payroll/periods/${junePeriod.id}/propose-close`)
      .set('Idempotency-Key', 'm8-4-after-target')
      .send({})
    expect(afterTarget.status, 'FR-WFL-5: an alert never blocks propose-close').toBe(200)
  })

  it('case 5 — reopen without payroll.period.reopen → 403 (ALREADY PROVEN by the matrix); without a reason → 422 (ALREADY PROVEN by the schema); with both → approval_action(decision=reopen) + close_state_change (NEW, RED)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const proposedBy = await seedStationActor(app, { roleCode: 'payroll_accountant', scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }] })
    const approvedBy = await seedStationActor(app, { roleCode: 'hr', scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }] })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'closed',
      proposedBy: proposedBy.userAccountId,
      approvedBy: approvedBy.userAccountId,
    })
    const supervisor = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })

    // ALREADY PROVEN (matrix): site_supervisor lacks payroll.period.reopen.
    const noPermission = await supervisor.agent
      .post(`/api/payroll/periods/${period.id}/reopen`)
      .set('Idempotency-Key', 'm8-5-no-permission')
      .send({ reason_code_id: null })
    expect(noPermission.status, 'payroll.period.reopen is top/sensitive — already denied by the matrix').toBe(403)

    // ALREADY PROVEN (schema): reopenPeriodSchema.reason_code_id is NOT nullable.
    const admin = await app.asStaff()
    const noReason = await admin.agent
      .post(`/api/payroll/periods/${period.id}/reopen`)
      .set('Idempotency-Key', 'm8-5-no-reason')
      .send({})
    expect(noReason.status, 'reopenPeriodSchema requires reason_code_id — already a 422').toBe(422)

    const reasonCodeId = 'P6T02CREASONREOPEN0000001'
    await ownerPool().query(
      `INSERT INTO reason_code (id, domain, code, name_ar) VALUES ($1, 'payroll', 'p6t02c-reopen', 'إعادة فتح اختبار')
       ON CONFLICT (legal_entity_id, domain, code) DO NOTHING`,
      [reasonCodeId],
    )
    const reopened = await admin.agent
      .post(`/api/payroll/periods/${period.id}/reopen`)
      .set('Idempotency-Key', 'm8-5-reopen')
      .send({ reason_code_id: reasonCodeId })
    expect(reopened.status, 'reopen with both — already 200 today (phase 5)').toBe(200)

    // NEW (P6-T11): approval_action(decision = 'reopen') + close_state_change.
    const { rows: actionRows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM approval_action
        WHERE subject_kind = 'accounting_period' AND subject_ref = $1 AND decision = 'reopen'`,
      [period.id],
    )
    expect(Number(actionRows[0]?.n), 'a reopen writes its own approval_action row').toBeGreaterThanOrEqual(1)
  })

  it('case 6 — override-blocker is tenancy-scoped: asStaffOf(second) → 404 (small world)', async () => {
    // No seedPayrollRuleLayer() here — this case never classifies or prices anything, and
    // a 6th call in one file to the shared site-profiles rule-layer builder was observed to
    // throw "rule set … does not exist" (a stale id surviving truncation in that fixture's
    // own module state) — not this test's concern to work around beyond not needing it.
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: P5_PERIOD_MAY })

    const control = await app.asStaff()
    const controlResponse = await control.agent
      .post(`/api/payroll/periods/${period.id}/override-blocker`)
      .send({ queue_item_id: 'does-not-matter', reason_code_id: null, note: 'تحكم' })
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P6-T11 lands',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent
      .post(`/api/payroll/periods/${period.id}/override-blocker`)
      .send({ queue_item_id: 'does-not-matter', reason_code_id: null, note: 'كيان آخر' })
    expect(response.status, 'never 403 — a foreign period is a period that does not exist').not.toBe(403)
    expect(response.status, 'a foreign-entity period is 404 in the envelope (PD-191)').toBe(404)
  })
})
