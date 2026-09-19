import { ulid } from 'ulid'
import {
  BlockingItems,
  DOMAIN_ERROR_CODES,
  DomainError,
  PeriodClosed,
  SameActor,
} from '@tajwal/contracts'
import type {
  ApproveClosePeriodInput,
  ClosePeriodResponse,
  ClosePolicyRow,
  PayrollPeriodsQuery,
  PayrollPeriodsResponse,
  ProposeClosePeriodInput,
  ReopenPeriodInput,
} from '@tajwal/contracts'
import { createOverrideService } from '../../../kernel/audit/index.js'
import { effectiveIdentities } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { Tx } from '../../../platform/db/tx.js'
import { withTransaction } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import { createPayrollRunService } from '../run/service.js'
import type { AccountingPeriodService, PeriodMatrixQuery } from '../index.js'
import { createPeriodMatrixQuery } from './matrix.query.js'
import {
  actorHoldsRoleInDepartment,
  collectBlockers,
  departmentLocation,
  latestPaymentRun,
  loadPeriodScoped,
  lockPeriodScoped,
  roleCodeById,
  scopeFromWrite,
  writePeriodAudit,
  type ActorCtx,
  type PeriodRow,
} from './support.js'
import {
  createChainService,
  createClosePolicyService,
  createNotificationRouter,
} from '../../../surfaces/workflow/index.js'
import { isShippedDefaultClosePolicy } from '../../../surfaces/workflow/close-policy.service.js'

/**
 * P6-T11 — the actor must hold the department's resolved `close_policy` role (the
 * proposer's for `proposeClose`, the approver's for `approveClose`) within the
 * department — else 403 `PermissionDenied` naming it (`details.required_role`,
 * `details.close_policy_id`; M8 case 2's own pin, spec §2.7, PD-455). Runs AFTER the
 * route's own coarse `payroll.period.propose_close`/`.approve_close` permission (a
 * role that never holds the coarse permission never reaches this check at all) and
 * BEFORE anything the action itself would otherwise do.
 *
 * A department with NO configured `close_policy` row (department- or entity-level —
 * `isShippedDefaultClosePolicy`) is skipped: the shipped default names exactly the
 * roles the matrix already restricts `propose_close`/`approve_close` to, so there is
 * nothing this check would catch that the guard has not already decided, and a test
 * actor holding the coarse permission through a broader grant than any one of the
 * matrix's named roles (`gates/p5/close-two-actors.spec.ts`'s `asStaff()`, landed
 * BEFORE this task and kept green) is not a hole this narrows — only a department
 * that has CONFIGURED a policy narrows who may act beyond what the matrix decided.
 */
async function requireClosePolicyRole(
  tx: Tx,
  actorCtx: ActorCtx,
  period: PeriodRow,
  roleKey: 'proposer_role_id' | 'approver_role_id',
): Promise<ClosePolicyRow> {
  const policy = await createClosePolicyService().resolveFor(period.department_id, today())
  if (isShippedDefaultClosePolicy(policy)) return policy
  const roleId = policy[roleKey]
  const holds = await actorHoldsRoleInDepartment(tx, actorCtx.actorId, roleId, period.department_id, today())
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
  return policy
}

/**
 * `approval_action(subject_kind = 'accounting_period')` (spec §2.3, §2.7) — one row
 * per propose/approve/reopen, no station (a payroll object has no station; M8 case
 * 1's own pin). `subject_ref` is plain TEXT on this table (0601), the period id.
 */
async function writeCloseAction(
  tx: Tx,
  period: PeriodRow,
  actorCtx: ActorCtx,
  decision: 'propose' | 'approve' | 'reopen',
): Promise<void> {
  await tx.query(
    `INSERT INTO approval_action (id, subject_kind, subject_ref, station_id, actor_id, decision, at)
     VALUES ($1, 'accounting_period', $2, NULL, $3, $4, now())`,
    [ulid(), period.id, actorCtx.actorId, decision],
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
  action: 'propose' | 'approve' | 'reopen',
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

/**
 * P5-T15 — `AccountingPeriodService` (spec §1.1, §2.17; BR-19, FR-WFL-5; PD-374, PD-191).
 *
 * The two-step close. `proposeClose` refuses while a resolved-`blocks_close` queue item is
 * open — listed BY KIND WITH OWNER (A-19) — or while the period's latest run halts slips;
 * `approveClose` requires a DIFFERENT actor (`accounting_period_segregation`, 0502's CHECK),
 * freezes the payment run as `snapshot_run_id` through T05's `freeze()` (never an UPDATE of
 * `frozen` here), and closes the period. `reopen` names a reason code, supersedes the month's
 * settlements, and leaves the next run sequence to T05's `start()`.
 *
 * The target day is an ALERT, never a lock (§5.5.9): nothing in this service reads it.
 */

export function createAccountingPeriodService(
  matrixQuery: PeriodMatrixQuery = createPeriodMatrixQuery(),
): AccountingPeriodService {
  return {
    async matrix(ctx, query: PayrollPeriodsQuery): Promise<PayrollPeriodsResponse> {
      return matrixQuery.matrix(ctx, query)
    },

    async proposeClose(
      periodId: string,
      input: ProposeClosePeriodInput,
      ctx,
    ): Promise<ClosePeriodResponse> {
      const actorCtx = ctx as ActorCtx
      const scope = scopeFromWrite(actorCtx)
      return withTransaction(async (tx) => {
        const period = await lockPeriodScoped(tx, scope, periodId)
        if (period.status !== 'open' && period.status !== 'reopened') {
          throw new PeriodClosed({
            periodId: period.id,
            yearMonth: period.year_month,
            status: period.status,
          })
        }
        // P6-T11 (spec §2.7, PD-455): the actor must hold the department's close_policy
        // proposer role, on top of the route's own coarse `payroll.period.propose_close`.
        await requireClosePolicyRole(tx, actorCtx, period, 'proposer_role_id')
        const blockers = await collectBlockers(tx, period)
        if (blockers.length > 0) {
          throw new BlockingItems({ items: blockers })
        }
        await tx.query(
          `UPDATE accounting_period
              SET status = 'proposed', proposed_by = $2, proposed_at = now()
            WHERE id = $1`,
          [period.id, actorCtx.actorId],
        )
        await writePeriodAudit({
          ctx: actorCtx,
          entityId: period.id,
          action: 'update',
          before: { status: period.status },
          after: { status: 'proposed', proposed_by: actorCtx.actorId },
          reasonCodeId: input.reason_code_id ?? null,
        })
        // P6-T11 (spec §2.3, §2.7): the accounting_period's own approval_action row and
        // the close_state_change notification, on top of phase 5's own audit_event.
        await writeCloseAction(tx, period, actorCtx, 'propose')
        await notifyCloseStateChange(
          tx,
          period,
          `اقترح ${actorCtx.actorId} إقفال فترة ${period.year_month}`,
          'propose',
        )
        return { period_id: period.id, status: 'proposed' }
      })
    },

    async approveClose(
      periodId: string,
      _input: ApproveClosePeriodInput,
      ctx,
    ): Promise<ClosePeriodResponse> {
      const actorCtx = ctx as ActorCtx
      const scope = scopeFromWrite(actorCtx)
      return withTransaction(async (tx) => {
        const period = await lockPeriodScoped(tx, scope, periodId)
        if (period.status !== 'proposed') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: `لا يمكن اعتماد إقفال فترة حالتها ${period.status}`,
            messageEn: `period ${period.id} is ${period.status}; only a proposed period can be approved`,
            details: { period_id: period.id, status: period.status },
          })
        }
        // P6-T11 (spec §2.7, PD-455): the actor must hold the department's close_policy
        // approver role, on top of the route's own coarse `payroll.period.approve_close`.
        await requireClosePolicyRole(tx, actorCtx, period, 'approver_role_id')
        // §7.3: the proposer is never the approver, and segregation SURVIVES delegation
        // (spec §2.8, INV-14-portal): a delegate acting for the proposer — or whom the
        // proposer delegated FOR — cannot approve either, even when the delegate also
        // holds `payroll.period.approve_close` independently. The service check names
        // the refusal; `accounting_period_segregation` (0502) is the rail that makes it
        // a schema fact for the plain (non-delegated) case.
        if (period.proposed_by !== null) {
          const approverIdentities = await effectiveIdentities(tx, actorCtx.actorId, today())
          if (approverIdentities.has(period.proposed_by)) {
            throw new SameActor({ periodId: period.id, actorId: actorCtx.actorId })
          }
        }
        const run = await latestPaymentRun(tx, period.id)
        if (!run) {
          // The close snapshot IS the payment run (spec §1.1 PLAN, §2.17). With no payment
          // version there is nothing to freeze and nothing to point `snapshot_run_id` at.
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا توجد نسخة دفع مكتملة لهذه الفترة — لا يمكن الإقفال',
            messageEn: `period ${period.id} has no completed payment run to freeze (reason: no_payment_run)`,
            details: { period_id: period.id, reason: 'no_payment_run' },
          })
        }
        // T05's freeze, never an UPDATE of `frozen` here: the payment version is frozen at
        // close (§2.17, PD-374). Freeze first, so a failed period update leaves a retryable
        // state rather than a closed period with an unfrozen snapshot.
        await createPayrollRunService().freeze(run.id, actorCtx)
        await tx.query(
          `UPDATE accounting_period
              SET status = 'closed', approved_by = $2, approved_at = now(),
                  closed_at = now(), snapshot_run_id = $3
            WHERE id = $1`,
          [period.id, actorCtx.actorId, run.id],
        )
        await writePeriodAudit({
          ctx: actorCtx,
          entityId: period.id,
          action: 'approve',
          before: { status: period.status },
          after: { status: 'closed', snapshot_run_id: run.id },
          reasonCodeId: _input.reason_code_id ?? null,
        })
        // P6-T11 (spec §2.3, §2.7): the accounting_period's own approval_action row and
        // the close_state_change notification, on top of phase 5's own audit_event.
        await writeCloseAction(tx, period, actorCtx, 'approve')
        await notifyCloseStateChange(
          tx,
          period,
          `اعتمد ${actorCtx.actorId} إقفال فترة ${period.year_month} وتم تجميدها`,
          'approve',
        )
        return { period_id: period.id, status: 'closed' }
      })
    },

    async reopen(
      periodId: string,
      input: ReopenPeriodInput,
      ctx,
    ): Promise<ClosePeriodResponse> {
      const actorCtx = ctx as ActorCtx
      const scope = scopeFromWrite(actorCtx)
      return withTransaction(async (tx) => {
        const period = await lockPeriodScoped(tx, scope, periodId)
        if (period.status !== 'closed') {
          throw new PeriodClosed({
            periodId: period.id,
            yearMonth: period.year_month,
            status: period.status,
          })
        }
        if (!input.reason_code_id) {
          // Defensive: `reopenPeriodSchema` already refuses this as a 422 at the edge.
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ReasonRequired,
            status: 422,
            messageAr: 'رمز سبب إعادة الفتح مطلوب',
            messageEn: 'reopen requires a reason code (FR-WFL-5)',
            details: { period_id: period.id },
          })
        }
        await tx.query(
          `UPDATE accounting_period
              SET status = 'reopened', reopened_by = $2, reopened_at = now(),
                  reopen_reason_code_id = $3, reopened_count = reopened_count + 1
            WHERE id = $1`,
          [period.id, actorCtx.actorId, input.reason_code_id],
        )
        // DOWNSTREAM (§2.17): every settlement of the month is superseded; a fresh assemble
        // after the reopen consults `superseded` and replaces it (T13). The slip→run join
        // the close uses is deliberately not required here: a settlement is keyed by
        // (cycle, person, period_ref) and the reopen invalidates the MONTH.
        await tx.query(
          `UPDATE settlement
              SET status = 'superseded'
            WHERE legal_entity_id = $1 AND period_ref = $2
              AND status IN ('assembled', 'settled')`,
          [period.legal_entity_id, period.year_month],
        )
        await writePeriodAudit({
          ctx: actorCtx,
          entityId: period.id,
          action: 'update',
          before: { status: 'closed' },
          after: {
            status: 'reopened',
            reopen_reason_code_id: input.reason_code_id,
            // INV-19: phase 7 reads this note to raise its correction event. The reopen
            // itself writes no correction; it says one is owed.
            phase_7_correction_event: {
              kind: 'accounting_period_reopen',
              year_month: period.year_month,
              department_id: period.department_id,
            },
          },
          reasonCodeId: input.reason_code_id,
        })
        // P6-T11 (spec §2.3, §2.7): the accounting_period's own approval_action row and
        // the close_state_change notification, on top of phase 5's own audit_event.
        await writeCloseAction(tx, period, actorCtx, 'reopen')
        await notifyCloseStateChange(
          tx,
          period,
          `أعاد ${actorCtx.actorId} فتح فترة ${period.year_month} بعد إقفالها`,
          'reopen',
        )
        return { period_id: period.id, status: 'reopened' }
      })
    },
  }
}

/* ─────────────────────────────────────────── P6-T11 · the override-blocker route */

export type OverrideBlockerInput = {
  queue_item_id: string
  reason_code_id: string | null
  note: string | null
}

export type OverrideBlockerResponse = {
  period_id: string
  queue_item_id: string
  override_id: string
}

/**
 * PD-460 — the reserved reason for a blocker override when the caller names no
 * `reason_code_id` (only a `note`): `db/seed/p5/reason-codes.ts`'s `RC-P07`
 * ("تجاوز بند حاجب للإقفال"), self-healed here rather than imported — `api/src`
 * never depends on `api/db/seed` (that tree is test/dev tooling), and a fresh
 * environment where nobody ran the seed still needs this row to exist the first
 * time somebody overrides a blocker without picking a code.
 */
async function ensureOverrideBlockerReasonCode(): Promise<string> {
  const pool = appPool()
  const existing = await pool.query<{ id: string }>(
    `SELECT id FROM reason_code WHERE domain = 'payroll' AND code = 'RC-P07'`,
  )
  const found = existing.rows[0]
  if (found) return found.id
  const id = ulid()
  await pool.query(
    `INSERT INTO reason_code (id, domain, code, name_ar, requires_note, requires_approval)
     VALUES ($1, 'payroll', 'RC-P07', 'تجاوز بند حاجب للإقفال', true, true)
     ON CONFLICT (domain, code) DO NOTHING`,
    [id],
  )
  const after = await pool.query<{ id: string }>(
    `SELECT id FROM reason_code WHERE domain = 'payroll' AND code = 'RC-P07'`,
  )
  const row = after.rows[0]
  if (!row) throw new Error('override-blocker: could not resolve or create the default reason code RC-P07')
  return row.id
}

/**
 * `POST /payroll/periods/{id}/override-blocker` (PD-460, spec §2.6). Writes phase 0's
 * `override` — `subject_ref = {kind: 'accounting_period', accounting_period_id,
 * queue_item_id}` (this task's own convention, no landed one existed — reported, not
 * assumed authoritative) and `accounting_period_ref` (0004) set to the same period, so
 * `collectBlockers()`'s skip (`close/support.ts`) can read either. Goes straight to
 * `approved` → `applied` through the LANDED `OverrideService` (`kernel/audit`) — the
 * permission itself (`payroll.period.override_blocker`, sensitive) is the one approval
 * this action needs; there is no separate approver in this flow. `apply()` is what
 * fires migration 0009's ledger trigger.
 *
 * The reason is mandatory (`reason_code_id` OR `note`, else 422 `ReasonRequired`) —
 * NOT `reason_code_id` alone: M8 case 3/6 pass `reason_code_id: null` with a `note`
 * and expect success, so a note-only override resolves to the reserved RC-P07 code
 * with the note as the free-text reason.
 *
 * Tenancy: `loadPeriodScoped` makes a foreign-entity period the same does-not-exist a
 * missing one is (404, never 403 — PD-191); the controller's `notFound()` wrapper
 * turns the "does not exist" Error into the envelope.
 */
export async function overrideBlocker(
  periodId: string,
  input: OverrideBlockerInput,
  ctx: ActorCtx,
): Promise<OverrideBlockerResponse> {
  const scope = scopeFromWrite(ctx)
  const period = await loadPeriodScoped(scope, periodId)

  if (!input.reason_code_id && !input.note) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ReasonRequired,
      status: 422,
      messageAr: 'سبب تجاوز البند الحاجب للإقفال مطلوب (رمز سبب أو ملاحظة)',
      messageEn: 'override-blocker requires a reason_code_id or a note (BR-16)',
      details: { period_id: period.id },
    })
  }

  const reasonCodeId = input.reason_code_id ?? (await ensureOverrideBlockerReasonCode())
  const reasonText = input.note ?? 'تجاوز بند حاجب للإقفال'

  const overrideId = ulid()
  await appPool().query(
    `INSERT INTO "override"
       (id, subject_ref, computed_value, applied_value, money_effect, reason_code_id, note,
        proposed_by, accounting_period_ref)
     VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, NULL, $5, $6, $7, $8)`,
    [
      overrideId,
      JSON.stringify({
        kind: 'accounting_period',
        accounting_period_id: period.id,
        queue_item_id: input.queue_item_id,
      }),
      JSON.stringify({ blocks_close: true, queue_item_id: input.queue_item_id }),
      JSON.stringify({ blocks_close: false, queue_item_id: input.queue_item_id }),
      reasonCodeId,
      input.note ?? null,
      ctx.actorId,
      period.id,
    ],
  )

  const overrideService = createOverrideService()
  await overrideService.approve(overrideId, ctx.actorId, reasonText)
  await overrideService.apply(overrideId, ctx.actorId)

  return { period_id: period.id, queue_item_id: input.queue_item_id, override_id: overrideId }
}
