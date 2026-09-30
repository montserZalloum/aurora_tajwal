import { ulid } from 'ulid'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { closeHooks, type CloseHookEvent, type PeriodRow } from '../../../money/payroll/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { Tx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import { createChainService, createClosePolicyService, createNotificationRouter } from '../index.js'
import { isShippedDefaultClosePolicy } from '../close-policy.service.js'

/**
 * P6-T11b — the close-policy role check, the `accounting_period`'s own `approval_action`
 * rows, and the `close_state_change` notification (P6-T11's own additions, spec §2.7,
 * PD-455) MOVED here from `money/payroll/close/periods.service.ts` (CONVENTIONS §1: the
 * arrow is `WFL → PAY`, never the reverse — `periods.service.ts` used to import
 * `createChainService`/`createClosePolicyService`/`createNotificationRouter`/
 * `isShippedDefaultClosePolicy` from `surfaces/workflow` directly, the violation this
 * task removes). This subscriber registers on payroll's OWN `closeHooks` registry
 * (`money/payroll/close/close-hooks.ts`) — the identical shape `subscriptions/edits.ts`
 * already uses for `operations/attendance`'s `attendanceRecordWriteHooks` and
 * `operations/rostering`'s `flipHooks`.
 *
 * `before_propose`/`before_approve`: the actor must hold the department's resolved
 * `close_policy` role (the proposer's for a propose, the approver's for an approve) —
 * else 403 `PermissionDenied` naming it (`details.required_role`, `details.
 * close_policy_id`; M8 case 2's own pin). Runs AFTER the route's own coarse
 * `payroll.period.propose_close`/`.approve_close` permission and BEFORE anything
 * `periods.service.ts` would otherwise write — `closeHooks.run` lets the throw
 * propagate before the caller's transaction does anything. A department with NO
 * configured `close_policy` row (department- or entity-level — `isShippedDefault
 * ClosePolicy`) is skipped: the shipped default names exactly the roles the authz
 * matrix already restricts `propose_close`/`approve_close` to, so there is nothing
 * this check would catch that the guard has not already decided.
 *
 * `after_propose`/`after_approve`/`after_withdraw`/`after_reopen`: `approval_action(subject_kind =
 * 'accounting_period')` — one row per decision, no station (a payroll object has no
 * station; M8 case 1's own pin) — and a `close_state_change` notification to "the
 * department's stations" (spec §2.7): the holders, within scope, of the roles on the
 * department's `approval_chain` (`createChainService().resolve()`, PD-450's bridge to
 * phase 6); a department with no chain covering it (`ChainNotResolved`) falls back to
 * the close policy's own two roles (PD-471 — nothing wider).
 */

type CloseDecision = 'propose' | 'approve' | 'withdraw' | 'reopen'

async function departmentLocation(
  tx: Tx,
  departmentId: string,
): Promise<{ siteId: string; clientId: string; legalEntityId: string } | null> {
  const { rows } = await tx.query<{ site_id: string; client_id: string; legal_entity_id: string }>(
    `SELECT d.site_id, s.client_id, s.legal_entity_id
       FROM department d JOIN site s ON s.id = d.site_id
      WHERE d.id = $1`,
    [departmentId],
  )
  const row = rows[0]
  return row ? { siteId: row.site_id, clientId: row.client_id, legalEntityId: row.legal_entity_id } : null
}

/**
 * Whether `actorId` holds `roleId` (a `close_policy.proposer_role_id`/`approver_role_id`
 * value) with a LIVE `data_scope` covering `departmentId` — the same ancestor walk
 * `NotificationRouter`'s `coveringScopesFor` uses (department ⊆ site ⊆ client ⊆
 * legal_entity), duplicated here rather than imported for a single EXISTS check.
 */
async function actorHoldsRoleInDepartment(
  tx: Tx,
  actorId: string,
  roleId: string,
  departmentId: string,
  asOfDate: string,
): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM department d
         JOIN site s ON s.id = d.site_id
         JOIN user_role ur
           ON ur.user_account_id = $1 AND ur.role_id = $2
          AND ur.withdrawn_at IS NULL
          AND ur.valid_from <= $4::date AND (ur.valid_to IS NULL OR $4::date < ur.valid_to)
         JOIN data_scope ds
           ON ds.user_account_id = $1
          AND ds.withdrawn_at IS NULL
          AND ds.valid_from <= $4::date AND (ds.valid_to IS NULL OR $4::date < ds.valid_to)
          AND (
            (ds.scope_kind = 'department' AND ds.scope_ref = d.id)
            OR (ds.scope_kind = 'site' AND ds.scope_ref = d.site_id)
            OR (ds.scope_kind = 'client' AND ds.scope_ref = s.client_id)
            OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = s.legal_entity_id)
          )
        WHERE d.id = $3
     ) AS ok`,
    [actorId, roleId, departmentId, asOfDate],
  )
  return rows[0]?.ok ?? false
}

/** `role.id` → `role.code`, the shape `NotificationRouter`'s role-within-scope branch needs. */
async function roleCodeById(tx: Tx, roleId: string): Promise<string | null> {
  const { rows } = await tx.query<{ code: string }>('SELECT code FROM role WHERE id = $1', [roleId])
  return rows[0]?.code ?? null
}

async function actorDisplayName(tx: Tx, actorId: string): Promise<string> {
  const { rows } = await tx.query<{ display_name: string }>(
    'SELECT display_name FROM user_account WHERE id = $1',
    [actorId],
  )
  return rows[0]?.display_name ?? 'الفاعل'
}

async function requireClosePolicyRole(
  tx: Tx,
  actor: WriteContext,
  period: PeriodRow,
  roleKey: 'proposer_role_id' | 'approver_role_id',
): Promise<void> {
  const policy = await createClosePolicyService().resolveFor(period.department_id, today())
  if (isShippedDefaultClosePolicy(policy)) return
  const roleId = policy[roleKey]
  const holds = await actorHoldsRoleInDepartment(tx, actor.actorId, roleId, period.department_id, today())
  if (!holds) {
    const code = await roleCodeById(tx, roleId)
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'ليست لديك الصلاحية وفق سياسة إقفال هذا القسم',
      messageEn: `close_policy for department ${period.department_id} requires role ${code ?? roleId}`,
      details: { required_role: code ?? roleId, close_policy_id: policy.id },
    })
  }
}

/**
 * `approval_action(subject_kind = 'accounting_period')` (spec §2.3, §2.7) — one row
 * per propose/approve/withdraw/reopen, no station (a payroll object has no station; M8 case
 * 1's own pin). `subject_ref` is plain TEXT on this table (0601), the period id.
 */
async function writeCloseAction(
  tx: Tx,
  period: PeriodRow,
  actor: WriteContext,
  decision: CloseDecision,
  reason: { reasonCodeId: string | null; note: string | null },
): Promise<void> {
  await tx.query(
    `INSERT INTO approval_action
       (id, legal_entity_id, subject_kind, subject_ref, station_id, actor_id, decision, reason_code_id, note, at)
     VALUES ($1, $2, 'accounting_period', $3, NULL, $4, $5, $6, $7, now())`,
    [ulid(), period.legal_entity_id, period.id, actor.actorId, decision, reason.reasonCodeId, reason.note],
  )
}

/**
 * `close_state_change` to "the department's stations" (spec §2.7): the holders, within
 * scope, of the roles on the department's `approval_chain` (`createChainService()
 * .resolve()`, PD-450's bridge to phase 6); a department with no chain covering it
 * (`ChainNotResolved`) falls back to the close policy's own two roles. Nothing wider —
 * a person is told about a close because a station or the policy names their role.
 */
async function notifyCloseStateChange(
  tx: Tx,
  period: PeriodRow,
  bodyAr: string,
  action: CloseDecision,
): Promise<void> {
  const router = createNotificationRouter()
  const runId = ulid()
  const titleAr = 'تحديث حالة إقفال الفترة'
  const location = await departmentLocation(tx, period.department_id)
  let stationRoleIds: string[] = []
  if (location) {
    try {
      const resolved = await createChainService().resolve(
        {
          legalEntityId: period.legal_entity_id,
          departmentId: period.department_id,
          siteId: location.siteId,
          clientId: location.clientId,
          entryDate: `${period.year_month}-01`,
        },
        tx,
      )
      stationRoleIds = [...new Set(resolved.stations.map((station) => station.role_id))]
    } catch (error) {
      if (!(error instanceof DomainError && error.code === DOMAIN_ERROR_CODES.ChainNotResolved)) throw error
    }
  }
  if (stationRoleIds.length === 0) {
    const policy = await createClosePolicyService().resolveFor(period.department_id, today())
    stationRoleIds = [policy.proposer_role_id, policy.approver_role_id]
  }

  for (const roleId of stationRoleIds) {
    const code = await roleCodeById(tx, roleId)
    if (!code) continue
    await router.notify(
      {
        kind: 'close_state_change',
        severity: 'info',
        entity: { type: 'accounting_period', id: period.id },
        recipients: { roleCode: code, scope: { kind: 'department', ref: period.department_id } },
        titleAr,
        bodyAr,
        link: null,
        dedupeKey: `close_state_change:${period.id}:${action}:${runId}:role:${roleId}`,
      },
      tx,
    )
  }
}

const CLOSE_STATE_CHANGE_BODY_AR: Record<CloseDecision, (actorName: string, period: PeriodRow) => string> = {
  propose: (actorName, period) => `اقترح ${actorName} إقفال فترة ${period.year_month}`,
  approve: (actorName, period) => `اعتمد ${actorName} إقفال فترة ${period.year_month} وتم تجميدها`,
  withdraw: (actorName, period) => `سحب ${actorName} اقتراح إقفال فترة ${period.year_month} وأعادها مفتوحة`,
  reopen: (actorName, period) => `أعاد ${actorName} فتح فترة ${period.year_month} بعد إقفالها`,
}

async function afterCloseAction(
  event: CloseHookEvent,
  decision: CloseDecision,
): Promise<void> {
  // A withdraw carries its reason on its own row; the other decisions keep theirs on the
  // audit_event (the rows they wrote before E2E-009 named none).
  const reason = decision === 'withdraw'
    ? { reasonCodeId: event.reasonCodeId ?? null, note: event.note ?? null }
    : { reasonCodeId: null, note: null }
  await writeCloseAction(event.tx, event.period, event.actor, decision, reason)
  const actorName = await actorDisplayName(event.tx, event.actor.actorId)
  await notifyCloseStateChange(
    event.tx,
    event.period,
    CLOSE_STATE_CHANGE_BODY_AR[decision](actorName, event.period),
    decision,
  )
}

async function onCloseHook(event: CloseHookEvent): Promise<void> {
  switch (event.phase) {
    case 'before_propose':
      return requireClosePolicyRole(event.tx, event.actor, event.period, 'proposer_role_id')
    case 'before_approve':
      return requireClosePolicyRole(event.tx, event.actor, event.period, 'approver_role_id')
    case 'after_propose':
      return afterCloseAction(event, 'propose')
    case 'after_approve':
      return afterCloseAction(event, 'approve')
    case 'after_withdraw':
      return afterCloseAction(event, 'withdraw')
    case 'after_reopen':
      return afterCloseAction(event, 'reopen')
  }
}

export function registerCloseSubscriptions(): void {
  closeHooks.register('workflow_close', onCloseHook)
}
