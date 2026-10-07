import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { reportScheduleRequestSchema } from '@tajwal/contracts'
import { buildScopeContextForUser } from '../../../src/kernel/iam/index.js'
import { createAccountingPeriodService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { today } from '../../../src/platform/time.js'
import {
  createReportScheduleService,
  drainReportRuns,
  sweepReportSchedules,
  ROOT_READ_PERMISSION,
} from '../../../src/surfaces/reporting/index.js'
import { loadClosePolicies } from '../../../db/seed/p6/close-policies.js'
import { seedAccountingPeriodFixture, seedPayrollRunFixture } from '../../fixtures/p5/index.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedReportingFixedTemplate, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { createTestApp } from '../../support/app.js'
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'
import { ownerPool } from '../../setup.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:25`; spec §§2.3/2.8 (188–190);
 * P8-RULINGS R-2/A-2/A-3/A-13 and A-20. Sweeps use the real clock, recipients must hold
 * run + root read, a revoked creator produces ScheduleCreatorLacksAccess and a warning
 * against the failed report_run, and monthly_on_close comes from the close hook exactly
 * once for a month even when two departments close. Owed by P8-T08. The SMTP scan is the
 * expressly permitted static check.
 */

const rootPermission = ROOT_READ_PERMISSION['fixed:profitability']
const scheduleGrants = ['reporting.report.run', 'reporting.report_schedule.manage', rootPermission]

describe('P8 report schedules and notifications', () => {
  it('sweeps one due schedule once and notifies each authorized recipient with the creator scope', async () => {
    const app = await createTestApp()
    const world = await seedReportingWorld()
    try {
      const templateId = await seedReportingFixedTemplate('profitability')
      const creator = await app.asStaffWith(scheduleGrants)
      const recipientA = await app.asStaffWith(scheduleGrants)
      const recipientB = await app.asStaffWith(scheduleGrants)
      const creatorContext = await buildScopeContextForUser(creator.userAccountId, today())
      const { rows: creatorRows } = await ownerPool().query<{ display_name: string }>(
        'SELECT display_name FROM user_account WHERE id = $1', [creator.userAccountId],
      )
      const creatorName = creatorRows[0]?.display_name ?? ''
      const { rows: templateRows } = await ownerPool().query<{ name_ar: string; key: string }>(
        'SELECT name_ar, key FROM report_template WHERE id = $1', [templateId],
      )
      const templateName = templateRows[0]?.name_ar ?? ''
      const templateKey = templateRows[0]?.key ?? ''
      const scheduleInput = reportScheduleRequestSchema.parse({
        template_id: templateId, cadence: 'daily', anchor_time: '09:00', params: {},
        recipients: [recipientA.userAccountId, recipientB.userAccountId],
      })
      const schedules = createReportScheduleService()
      const schedule = await schedules.create(scheduleInput, creatorContext)
      await ownerPool().query("UPDATE report_schedule SET next_run_at = now() - interval '1 day' WHERE id = $1", [schedule.id])
      await sweepReportSchedules(new Date())
      await sweepReportSchedules(new Date())
      const { rows: runs } = await ownerPool().query<{ id: string; requested_by: string; scope_snapshot: Record<string, unknown>; template_version: number }>(
        `SELECT id, requested_by, scope_snapshot, template_version FROM report_run WHERE schedule_id = $1`, [schedule.id],
      )
      expect(runs).toHaveLength(1)
      expect(runs[0]?.requested_by).toBe(creator.userAccountId)
      expect(runs[0]?.scope_snapshot).toEqual(creatorContext)
      const { rows: notifications } = await ownerPool().query<{
        recipient_user_id: string; kind: string; severity: string; body_ar: string
      }>(
        `SELECT recipient_user_id, kind, severity, body_ar FROM notification
          WHERE entity_type = 'report_run' AND entity_id = $1 ORDER BY recipient_user_id`, [runs[0]?.id],
      )
      expect(notifications).toHaveLength(2)
      expect(notifications.map((row) => row.recipient_user_id).toSorted()).toEqual(
        [recipientA.userAccountId, recipientB.userAccountId].toSorted(),
      )
      expect(notifications.every((row) => row.kind === 'report_ready' && row.severity === 'info')).toBe(true)
      expect(notifications.every((row) => row.body_ar.includes('نطاق'))).toBe(true)
      expect(notifications.every((row) => row.body_ar.includes(creatorName))).toBe(true)
      expect(notifications.every((row) => row.body_ar.includes(templateName))).toBe(true)
      expect(notifications.every((row) => row.body_ar.includes(`الإصدار ${runs[0]?.template_version}`))).toBe(true)
      expect(notifications.every((row) => !row.body_ar.includes('rpt_'))).toBe(true)
      expect(notifications.every((row) => !row.body_ar.includes(templateKey))).toBe(true)
    } finally {
      await app.close()
      await world.cleanup()
    }
  })

  it('fails after the creator loses root access and warns them against the failed run', async () => {
    const app = await createTestApp()
    const world = await seedReportingWorld()
    try {
      const templateId = await seedReportingFixedTemplate('profitability')
      const creator = await app.asStaffWith(scheduleGrants)
      const recipient = await app.asStaffWith(scheduleGrants)
      const creatorContext = await buildScopeContextForUser(creator.userAccountId, today())
      const schedule = await createReportScheduleService().create({
        template_id: templateId, cadence: 'daily', anchor_time: '09:00', params: {},
        recipients: [recipient.userAccountId],
      }, creatorContext)
      await ownerPool().query(
        `DELETE FROM role_permission rp
          USING user_role ur, permission p
         WHERE ur.user_account_id = $1 AND rp.role_id = ur.role_id
           AND p.id = rp.permission_id AND p.code = $2`,
        [creator.userAccountId, rootPermission],
      )
      await ownerPool().query("UPDATE report_schedule SET next_run_at = now() - interval '1 day' WHERE id = $1", [schedule.id])
      await sweepReportSchedules(new Date())
      const { rows } = await ownerPool().query<{ id: string; status: string; error: string | null; requested_by: string; template_version: number }>(
        `SELECT id, status, error, requested_by, template_version FROM report_run WHERE schedule_id = $1`, [schedule.id],
      )
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ status: 'failed', error: 'ScheduleCreatorLacksAccess', requested_by: creator.userAccountId })
      const { rows: warnings } = await ownerPool().query<{
        entity_type: string; entity_id: string; recipient_user_id: string; kind: string; severity: string; body_ar: string
      }>(
        `SELECT entity_type, entity_id, recipient_user_id, kind, severity, body_ar FROM notification
          WHERE entity_type = 'report_run' AND entity_id = $1`, [rows[0]?.id],
      )
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toMatchObject({
        entity_type: 'report_run', entity_id: rows[0]?.id, recipient_user_id: creator.userAccountId,
        kind: 'report_ready', severity: 'warning',
      })
      const { rows: templateRows } = await ownerPool().query<{ name_ar: string; key: string }>(
        'SELECT name_ar, key FROM report_template WHERE id = $1', [templateId],
      )
      expect(warnings[0]?.body_ar).toContain(templateRows[0]?.name_ar)
      expect(warnings[0]?.body_ar).toContain(`الإصدار ${rows[0]?.template_version}`)
      expect(warnings[0]?.body_ar).not.toContain('rpt_')
      expect(warnings[0]?.body_ar).not.toContain(templateRows[0]?.key)
    } finally {
      await app.close()
      await world.cleanup()
    }
  })

  it('fires monthly_on_close once across two real department closes, never from sweep, and leaves both closes committed', async () => {
    const app = await createTestApp()
    const world = await seedReportingWorld()
    try {
      await loadClosePolicies()
      const templateId = await seedReportingFixedTemplate('profitability')
      const creator = await app.asStaffWith(scheduleGrants)
      const creatorContext = await buildScopeContextForUser(creator.userAccountId, today())
      const schedule = await createReportScheduleService().create({
        template_id: templateId, cadence: 'monthly_on_close', anchor_time: '09:00', params: {},
        recipients: [creator.userAccountId],
      }, creatorContext)

      // The report callback below is intentionally a failed scheduled run: revoke the root
      // read after the valid schedule save and prove the callback cannot roll back accounting close.
      await ownerPool().query(
        `DELETE FROM role_permission rp
          USING user_role ur, permission p
         WHERE ur.user_account_id = $1 AND rp.role_id = ur.role_id
           AND p.id = rp.permission_id AND p.code = $2`,
        [creator.userAccountId, rootPermission],
      )
      const departmentScopes = [
        { kind: 'department', ref: world.org.openDepartmentId },
        { kind: 'department', ref: world.secondOrg.openDepartmentId },
      ]
      const proposerUser = await seedUser({
        roles: [{ code: 'payroll_accountant', permissions: [] }],
        scopes: departmentScopes,
      })
      const closeApproverUser = await seedUser({
        roles: [{ code: 'hr', permissions: [] }],
        scopes: departmentScopes,
      })
      const accounting = createAccountingPeriodService()
      const proposerContext: WriteContext = {
        actorId: proposerUser.id, actorRole: 'payroll_accountant', realm: 'staff', requestId: 'p8-month-close-propose',
      }
      const approverContext: WriteContext = {
        actorId: closeApproverUser.id, actorRole: 'hr', realm: 'staff', requestId: 'p8-month-close-approve',
      }
      // approveClose dispatches the after_approve hook, which reaches A-20's
      // onAccountingPeriodClosed entry. Its failed scheduled run must not abort either close.
      const periodScopes = [
        { departmentId: world.org.openDepartmentId, legalEntityId: world.org.legalEntityId },
        { departmentId: world.secondOrg.openDepartmentId, legalEntityId: world.secondOrg.legalEntityId },
      ]
      for (const { departmentId, legalEntityId } of periodScopes) {
        const period = await seedAccountingPeriodFixture({ departmentId, yearMonth: '2026-09' })
        const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment' })
        await freezePaymentRunForTest(run.id, {
          actorId: proposerUser.id,
          actorRole: 'payroll_accountant',
          realm: 'staff',
          requestId: `p8-month-close-freeze-${departmentId}`,
          legalEntityId,
        })
        await accounting.proposeClose(period.id, { reason_code_id: null, note: null }, proposerContext)
        const close = await accounting.approveClose(period.id, { reason_code_id: null, note: null }, approverContext)
        expect(close).toEqual({ period_id: period.id, status: 'closed' })
      }

      await drainReportRuns()
      const { rows: runsBeforeSweep } = await ownerPool().query<{ id: string; period_ref: string | null; status: string }>(
        `SELECT id, period_ref, status FROM report_run WHERE schedule_id = $1`, [schedule.id],
      )
      expect(runsBeforeSweep).toHaveLength(1)
      expect(runsBeforeSweep[0]).toMatchObject({ period_ref: '2026-09', status: 'failed' })
      await sweepReportSchedules(new Date())
      const { rows: runsAfterSweep } = await ownerPool().query<{ id: string; period_ref: string | null }>(
        `SELECT id, period_ref FROM report_run WHERE schedule_id = $1`, [schedule.id],
      )
      expect(runsAfterSweep).toEqual([{ id: runsBeforeSweep[0]?.id, period_ref: '2026-09' }])
      const { rows: closed } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM accounting_period WHERE department_id = ANY($1::text[])
        AND year_month = '2026-09' AND status = 'closed'`, [periodScopes.map((scope) => scope.departmentId)],
      )
      expect(closed[0]?.n).toBe('2')
    } finally {
      await app.close()
      await world.cleanup()
    }
  })

  it('keeps report delivery in the application with no nodemailer or SMTP transport', () => {
    const matches = spawnSync('grep', ['-riE', 'nodemailer|smtp', join(process.cwd(), 'src')], { encoding: 'utf8' })
    expect(matches.status).toBe(1)
    expect(matches.stdout).toBe('')
    expect(matches.stderr).toBe('')
  })
})
