import { payrollVersionOrder } from '../version-order.js'
import { ulid } from 'ulid'
import {
  BlockingItems,
  ACCOUNTING_PERIOD_STATUS_LABEL_AR,
  DOMAIN_ERROR_CODES,
  DomainError,
  UNAPPROVED_DAYS_BLOCKER,
  PeriodClosed,
  SameActor,
} from '@tajwal/contracts'
import type {
  ApproveClosePeriodInput,
  ClosePeriodResponse,
  CloseWorkflowReadiness,
  PayrollPeriodsQuery,
  PayrollPeriodsResponse,
  ProposeClosePeriodInput,
  ReopenPeriodInput,
  WithdrawClosePeriodInput,
} from '@tajwal/contracts'
import { createOverrideService } from '../../../kernel/audit/index.js'
import { effectiveIdentities, scoped } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { withTransaction } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import type { AccountingPeriodService, PeriodMatrixQuery } from '../index.js'
import { createPeriodMatrixQuery } from './matrix.query.js'
import {
  collectBlockers,
  loadPeriodScoped,
  lockPeriodScoped,
  scopeFromWrite,
  writePeriodAudit,
  type ActorCtx,
  type BlockingItem,
  type PeriodRow,
} from './support.js'
import { closeHooks, type CloseHookEvent } from './close-hooks.js'
import { outdatedFrozenRunError, stalePayrollRunError } from '../run/freshness.js'

/**
 * P6-T11b — the department's `close_policy` role check, the `approval_action
 * (subject_kind = 'accounting_period')` row, and the `close_state_change`
 * notification (P6-T11's own additions, spec §2.7, PD-455) moved OUT of this module
 * and into `surfaces/workflow/subscriptions/close.ts`, which registers on
 * `closeHooks` (`close-hooks.ts`) at `WorkflowModule.onModuleInit` — CONVENTIONS §1:
 * the arrow is `WFL → PAY`, never the reverse, and this file used to import
 * `createChainService`/`createClosePolicyService`/`createNotificationRouter`/
 * `isShippedDefaultClosePolicy` from `surfaces/workflow` directly, the violation
 * this task removes. `runCloseHooks({phase, period, actor, tx, reasonCodeId})`
 * below is the only trace of that behaviour left in `money/payroll`: a `before_*`
 * subscriber may throw (the policy refusal, propagated before anything is written);
 * an `after_*` subscriber runs inside the same transaction, right after the
 * period's own `UPDATE`.
 *
 * A DomainError thrown by a `before_*` subscriber (the policy refusal) propagates
 * unwrapped — `platform/hooks.ts` lets a domain answer through and wraps only defects.
 */
async function runCloseHooks(event: CloseHookEvent): Promise<void> {
  await closeHooks.run(event)
}

/**
 * P5-T15 — `AccountingPeriodService` (spec §1.1, §2.17; BR-19, FR-WFL-5; PD-689…691, PD-191).
 *
 * The two-step close. `proposeClose` refuses while a resolved-`blocks_close` queue item is
 * open — listed BY KIND WITH OWNER (A-19) — or while the period's latest run halts slips;
 * the latest payment run must already be frozen, positive slips settled, and the resulting
 * instructions present in current P-10 files. `withdrawClose` returns a `proposed` month
 * to `open`/`reopened` with a reason. `approveClose` requires a DIFFERENT actor
 * (`accounting_period_segregation`, 0502's CHECK), snapshots the already-frozen run, and
 * closes the period. `reopen` names a reason code, supersedes the month's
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
        // P6-T11b: the department's close_policy proposer-role check now lives in
        // `surfaces/workflow/subscriptions/close.ts`, registered on this `before_propose`
        // hook — on top of the route's own coarse `payroll.period.propose_close`. A
        // subscriber that throws propagates here before anything is written.
        await runCloseHooks({
          phase: 'before_propose',
          period,
          actor: actorCtx,
          tx,
          reasonCodeId: input.reason_code_id ?? null,
        })
        const blockers = await collectBlockers(tx, period)
        if (blockers.length > 0) {
          throw new BlockingItems({ items: blockers })
        }
        const workflow = await closeWorkflowReadiness(tx, period)
        assertCloseWorkflowReady(period, workflow, 'propose')
        await tx.query(
          `UPDATE accounting_period
              SET status = 'proposed', proposed_by = $2, proposed_at = now()
            WHERE id = $1`,
          [period.id, actorCtx.actorId],
        )
        await writePeriodAudit({
          ctx: actorCtx,
          entityId: period.id,
          legalEntityId: period.legal_entity_id,
          action: 'update',
          before: { status: period.status },
          after: { status: 'proposed', proposed_by: actorCtx.actorId },
          reasonCodeId: input.reason_code_id ?? null,
        })
        // P6-T11b: the accounting_period's own approval_action row and the
        // close_state_change notification (on top of phase 5's own audit_event) are
        // `after_propose` subscribers — `surfaces/workflow/subscriptions/close.ts`.
        await runCloseHooks({
          phase: 'after_propose',
          period,
          actor: actorCtx,
          tx,
          reasonCodeId: input.reason_code_id ?? null,
        })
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
            messageAr: `لا يمكن اعتماد إقفال فترة حالتها ${ACCOUNTING_PERIOD_STATUS_LABEL_AR[period.status as keyof typeof ACCOUNTING_PERIOD_STATUS_LABEL_AR]}`,
            messageEn: `period ${period.year_month} is ${period.status}; only a proposed period can be approved`,
            details: { period_id: period.id, status: period.status },
          })
        }
        // P6-T11b: the department's close_policy approver-role check now lives in
        // `surfaces/workflow/subscriptions/close.ts`, registered on this `before_approve`
        // hook — on top of the route's own coarse `payroll.period.approve_close`.
        await runCloseHooks({
          phase: 'before_approve',
          period,
          actor: actorCtx,
          tx,
          reasonCodeId: _input.reason_code_id ?? null,
        })
        const blockers = await collectBlockers(tx, period)
        if (blockers.length > 0) {
          throw new BlockingItems({ items: blockers })
        }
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
        const workflow = await closeWorkflowReadiness(tx, period)
        assertCloseWorkflowReady(period, workflow, 'approve')
        const snapshotRunId = workflow.latest_payment_run_id
        if (!snapshotRunId) throw new Error(`period ${period.year_month} readiness has no payment run id`)
        await tx.query(
          `UPDATE accounting_period
              SET status = 'closed', approved_by = $2, approved_at = now(),
                  closed_at = now(), snapshot_run_id = $3
            WHERE id = $1`,
          [period.id, actorCtx.actorId, snapshotRunId],
        )
        await writePeriodAudit({
          ctx: actorCtx,
          entityId: period.id,
          legalEntityId: period.legal_entity_id,
          action: 'approve',
          before: { status: period.status },
          after: { status: 'closed', snapshot_run_id: snapshotRunId },
          reasonCodeId: _input.reason_code_id ?? null,
        })
        // P6-T11b: the accounting_period's own approval_action row and the
        // close_state_change notification (on top of phase 5's own audit_event) are
        // `after_approve` subscribers — `surfaces/workflow/subscriptions/close.ts`.
        await runCloseHooks({
          phase: 'after_approve',
          period,
          actor: actorCtx,
          tx,
          reasonCodeId: _input.reason_code_id ?? null,
        })
        return { period_id: period.id, status: 'closed' }
      })
    },

    async withdrawClose(
      periodId: string,
      input: WithdrawClosePeriodInput,
      ctx,
    ): Promise<ClosePeriodResponse> {
      const actorCtx = ctx as ActorCtx
      const scope = scopeFromWrite(actorCtx)
      const note = input.note?.trim() || null
      if (!input.reason_code_id && !note) {
        // Defensive: `withdrawClosePeriodSchema` already refuses this as a 422 at the edge.
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ReasonRequired,
          status: 422,
          messageAr: 'سبب سحب اقتراح الإقفال مطلوب (رمز سبب أو ملاحظة)',
          messageEn: 'withdraw-close requires a reason_code_id or a note',
          details: { period_id: periodId },
        })
      }
      return withTransaction(async (tx) => {
        const period = await lockPeriodScoped(tx, scope, periodId)
        if (period.status !== 'proposed') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: `لا يمكن سحب اقتراح إقفال فترة حالتها ${ACCOUNTING_PERIOD_STATUS_LABEL_AR[period.status as keyof typeof ACCOUNTING_PERIOD_STATUS_LABEL_AR]}`,
            messageEn: `period ${period.year_month} is ${period.status}; only a proposed period can be withdrawn`,
            details: { period_id: period.id, status: period.status },
          })
        }
        // E2E-009: the month goes back to where it was proposed from — `reopened` when it
        // has been reopened before (the count and reason stay), else `open` — so P-2 can
        // start a new run. The proposer is cleared; segregation is judged at the next propose.
        const { rows } = await tx.query<{ status: 'open' | 'reopened' }>(
          `UPDATE accounting_period
              SET status = CASE WHEN reopened_count > 0 THEN 'reopened' ELSE 'open' END,
                  proposed_by = NULL, proposed_at = NULL
            WHERE id = $1
        RETURNING status`,
          [period.id],
        )
        const status = rows[0]?.status ?? 'open'
        await writePeriodAudit({
          ctx: note ? { ...actorCtx, reason: note } : actorCtx,
          entityId: period.id,
          legalEntityId: period.legal_entity_id,
          action: 'update',
          before: { status: period.status, proposed_by: period.proposed_by },
          after: { status, proposed_by: null, withdrawn: true },
          reasonCodeId: input.reason_code_id ?? null,
        })
        // The approval_action «withdraw» row and the close_state_change notification are an
        // `after_withdraw` subscriber — `surfaces/workflow/subscriptions/close.ts`.
        await runCloseHooks({
          phase: 'after_withdraw',
          period,
          actor: actorCtx,
          tx,
          reasonCodeId: input.reason_code_id ?? null,
          note,
        })
        return { period_id: period.id, status }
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
        // PD-625: a free-date cycle's settlement is booked in the cycle's END month
        // (PD-441) and carries every half's slip in `payslip_ids`. Reopening a month that
        // holds only a NON-FINAL half would leave that settlement live over a reopened
        // month (the per-month supersede below never matches it) — so it is REFUSED. No
        // partial reopen, no implicit whole-cycle reopen: the operator reopens the month
        // where the settlement is booked.
        const { rows: spanning } = await tx.query<{
          settlement_id: string
          person_id: string
          period_ref: string
        }>(
          `SELECT DISTINCT s.id AS settlement_id, s.person_id, s.period_ref::text AS period_ref
             FROM settlement s
             JOIN payslip p ON p.id = ANY (s.payslip_ids)
             JOIN employment_contract ec ON ec.id = p.employment_contract_id
            WHERE s.legal_entity_id = $1
              AND s.status IN ('assembled', 'settled')
              AND s.period_ref <> $2
              AND p.period_ref = $2
              AND ec.department_id = $3
            ORDER BY period_ref, settlement_id`,
          [period.legal_entity_id, period.year_month, period.department_id],
        )
        if (spanning.length > 0) {
          const months = [...new Set(spanning.map((row) => row.period_ref))].join('، ')
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.CycleSettlementSpansPeriod,
            status: 409,
            messageAr:
              `لا يمكن إعادة فتح شهر ${period.year_month}: فيه نصف أول من دورة تمتد إلى شهر لاحق، ` +
              `وتسوية الدورة مسجّلة في شهر نهايتها (${months}). ` +
              `أعد فتح فترة شهر ${months} بدلاً من ذلك (${spanning.length} تسوية).`,
            messageEn:
              `period ${period.year_month} cannot be reopened: it holds a non-final half of ` +
              `${spanning.length} cross-month cycle settlement(s) booked in ${months} (PD-625)`,
            details: { period_id: period.id, year_month: period.year_month, settlements: spanning },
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
          legalEntityId: period.legal_entity_id,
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
        // P6-T11b: the accounting_period's own approval_action row and the
        // close_state_change notification (on top of phase 5's own audit_event) are an
        // `after_reopen` subscriber — `surfaces/workflow/subscriptions/close.ts`. No
        // `before_reopen` phase exists: reopen carries no close_policy role check (P6-T11
        // never added one here either — only propose/approve resolve the policy's roles).
        await runCloseHooks({
          phase: 'after_reopen',
          period,
          actor: actorCtx,
          tx,
          reasonCodeId: input.reason_code_id,
        })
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
 * `reason_code_id` (only a `note`): the close domain's blocker reason («إقفال الشهر رغم
 * وجود بنود معلّقة»), provisioned under its system key; missing or retired rows are refused.
 */
async function ensureOverrideBlockerReasonCode(legalEntityId: string): Promise<string> {
  const { rows } = await appPool().query<{ id: string }>(
    `SELECT id FROM reason_code
      WHERE legal_entity_id = $1 AND system_key = 'close.override_blocker' AND retired_at IS NULL`,
    [legalEntityId],
  )
  if (rows[0]) return rows[0].id
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'سبب تجاوز بند الإقفال غير متاح لهذا الكيان',
    messageEn: 'the close blocker reason is unavailable for this legal entity',
    details: { legal_entity_id: legalEntityId },
  })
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
 * and expect success, so a note-only override resolves to the reserved blocker reason
 * by its system key with the note as the free-text reason.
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

  // PD-656: pending department-day sheets are approved through the full chain, never waved through.
  if (input.queue_item_id.startsWith(`${UNAPPROVED_DAYS_BLOCKER}:`)) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'لا يمكن تجاوز أيام العمل بانتظار الاعتماد — تُعتمد الأيام عبر سلسلة الاعتماد',
      messageEn: 'unapproved department-day sheets cannot be overridden; approve them through the full chain (PD-656)',
      details: { period_id: period.id, queue_item_id: input.queue_item_id },
    })
  }

  // PD-673 §15.4: a `segment_conflict` is NOT waivable, and this is the FIRST of the two
  // walls — `collectBlockers` refuses to drop the blocker even if a row somehow existed. A
  // recorded override would tell the accountant «the month is closed over this» while the day
  // is still contested, which is the one lie this whole mechanism exists to prevent.
  //
  // It is refused here as a per-kind guard rather than by relying on the general overridable
  // set: a new kind inherits nothing. This is the route wall for the R7 held-evidence state.
  const conflictItem = await appPool().query<{ id: string; kind: string; leave_type_names_ar: string[] }>(
    `SELECT id, kind,
            ARRAY(
              SELECT jsonb_array_elements_text(CASE
                WHEN jsonb_typeof(evidence->'leave_type_names_ar') = 'array'
                  THEN evidence->'leave_type_names_ar' ELSE '[]'::jsonb END)
            ) AS leave_type_names_ar
       FROM review_queue_item
      WHERE id = $1 AND legal_entity_id = $2
        AND kind IN ('segment_conflict', 'sick_leave_attendance_conflict')
        AND status <> 'resolved' AND period = $3`,
    [input.queue_item_id, period.legal_entity_id, period.year_month],
  )
  if (conflictItem.rows[0]) {
    const sickConflict = conflictItem.rows[0].kind === 'sick_leave_attendance_conflict'
    const leaveNames = conflictItem.rows[0].leave_type_names_ar.length
      ? `الإجازة ${conflictItem.rows[0].leave_type_names_ar.map((name) => `«${name}»`).join('، ')}`
      : 'الإجازة المدفوعة'
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: sickConflict
        ? `لا يمكن تجاوز تعارض الحضور مع ${leaveNames}. إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من شاشة «شبكة الدوام الشهرية» مع تسجيل السبب، ثم أعد الإقفال. ` +
          'أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).'
        : 'لا يمكن تجاوز تعارض الفترات — يُحل التعارض في سجل المراجعة ثم يُعاد الإقفال',
      messageEn: sickConflict
        ? 'an attendance/approved paid-leave conflict cannot be overridden; if attendance is incorrect, reduce payable hours with a recorded reason; if the employee worked, correct the approved leave through the second-user correction workflow before retrying close'
        : 'a segment conflict cannot be overridden; resolve it on the review queue and re-run the close (PD-673 §15.4)',
      details: {
        period_id: period.id,
        queue_item_id: input.queue_item_id,
        kind: conflictItem.rows[0].kind,
      },
    })
  }

  const reasonCodeId = input.reason_code_id ?? (await ensureOverrideBlockerReasonCode(period.legal_entity_id))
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

/* ─────────────────────────────────────────── P6-T11b · the close-blockers route */

export type CloseBlockersListResponse = { items: BlockingItem[]; workflow: CloseWorkflowReadiness }

/**
 * `GET /payroll/periods/{id}/close-blockers` (P6-T11b, spec §2.6, §4; PD-458). The SAME
 * `collectBlockers` the propose-close 409 (`BlockingItems`, above) and `surfaces/
 * workflow/escalation.job.ts`'s own `closeBlockers(periodId, tx)` both call — this route
 * calls it DIRECTLY, never through `createEscalationJob()` (CONVENTIONS §1: the arrow is
 * `WFL → PAY`; `escalation.job.ts` reaches INTO `money/payroll` for this exact function,
 * never the other way around — a payroll route depending on `surfaces/workflow` to serve
 * its own period's blockers would be the violation this task removes, repeated).
 *
 * Tenancy: `loadPeriodScoped` makes a foreign-entity period the same does-not-exist a
 * missing one is (404, never 403 — PD-191); the controller's `notFound()` wrapper turns
 * the "does not exist" Error into the envelope, the same as every sibling route.
 */
export async function closeBlockers(
  periodId: string,
  ctx: ActorCtx,
  departmentId?: string,
): Promise<CloseBlockersListResponse> {
  const scope = scopeFromWrite(ctx)
  // Before the first payroll run there is no accounting_period id. P-11 addresses this
  // read by month plus department; load that department through the caller's entity scope
  // and reuse the same pure blocker calculation with no period-only overrides or runs.
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(periodId)) {
    if (!departmentId) throw new Error('department_id is required when reading close blockers by year_month')
    const departmentQuery = scoped(
      { text: 'SELECT d.id, d.legal_entity_id FROM department d WHERE d.id = $1', values: [departmentId] },
      scope,
      { legal_entity: 'd.legal_entity_id' },
    )
    const { rows } = await appPool().query<{ id: string; legal_entity_id: string }>(departmentQuery.text, departmentQuery.values)
    const department = rows[0]
    if (!department) throw new Error(`department ${departmentId} does not exist`)
    const period = {
      id: null,
      legal_entity_id: department.legal_entity_id,
      department_id: department.id,
      year_month: periodId,
    }
    return withTransaction(async (tx) => ({
      items: await collectBlockers(tx, period),
      workflow: await closeWorkflowReadiness(tx, period),
    }))
  }
  const period = await loadPeriodScoped(scope, periodId)
  return withTransaction(async (tx) => ({
    items: await collectBlockers(tx, period),
    workflow: await closeWorkflowReadiness(tx, period),
  }))
}

type CloseWorkflowPeriod = Omit<Pick<PeriodRow, 'id' | 'legal_entity_id' | 'department_id' | 'year_month'>, 'id'> & {
  id: string | null
}

async function cycleHalfOutdatedRun(
  tx: Parameters<typeof collectBlockers>[0],
  period: CloseWorkflowPeriod,
): Promise<{
  id: string
  status: string
  frozen: boolean
  input_change_at: Date | string | null
  source_kind: 'allowance' | 'leave_correction' | null
} | null> {
  const { rows } = await tx.query<{
    id: string
    status: string
    frozen: boolean
    input_change_at: Date | string | null
    source_kind: 'allowance' | 'leave_correction' | null
  }>(
    `WITH relevant_cycles AS MATERIALIZED (
       SELECT DISTINCT r.pay_cycle_id
         FROM payroll_run_input_change_event event
         JOIN payroll_run r ON r.id = event.payroll_run_id
         JOIN employment_contract ec ON ec.id = event.employment_contract_id
        WHERE r.legal_entity_id = $1
          AND r.pay_cycle_id IS NOT NULL
          AND r.version_kind = 'payment'
          AND trim(event.period_ref) = trim($2::text)
          AND ec.department_id = $3
     ), latest_runs AS MATERIALIZED (
       SELECT DISTINCT ON (r.pay_cycle_id)
              r.id, r.pay_cycle_id, r.status, r.frozen, r.input_change_at
         FROM payroll_run r
         JOIN relevant_cycles c ON c.pay_cycle_id = r.pay_cycle_id
        WHERE r.legal_entity_id = $1
          AND r.version_kind = 'payment'
          AND r.status <> 'failed'
        ORDER BY r.pay_cycle_id, ${payrollVersionOrder('r')}
     ), half_events AS MATERIALIZED (
       SELECT latest.id AS run_id, event.source_kind, event.recorded_at
         FROM latest_runs latest
         JOIN payroll_run_input_change_event event ON event.payroll_run_id = latest.id
         JOIN employment_contract ec ON ec.id = event.employment_contract_id
        WHERE trim(event.period_ref) = trim($2::text) AND ec.department_id = $3
     )
     SELECT latest.id, latest.status, latest.frozen,
            COALESCE(latest.input_change_at, half_events.recorded_at) AS input_change_at,
            half_events.source_kind
       FROM latest_runs latest
       LEFT JOIN LATERAL (
         SELECT source_kind, recorded_at
           FROM half_events
          WHERE half_events.run_id = latest.id
          ORDER BY recorded_at DESC, id DESC
          LIMIT 1
       ) half_events ON true
      WHERE NOT latest.frozen OR half_events.source_kind IS NOT NULL
      ORDER BY latest.pay_cycle_id
      LIMIT 1`,
    [period.legal_entity_id, period.year_month, period.department_id],
  )
  return rows[0] ?? null
}

/**
 * The close snapshot is selected before P-12 and P-10. A completed successor run makes
 * an older frozen run ineligible; every positive slip from the latest frozen run must be
 * settled and its instruction must be inside a current generated or transmitted file.
 */
export async function closeWorkflowReadiness(
  tx: Parameters<typeof collectBlockers>[0],
  period: CloseWorkflowPeriod,
): Promise<CloseWorkflowReadiness> {
  if (!period.id) {
    return {
      latest_payment_run_id: null,
      latest_payment_run_status: null,
      unsettled_slip_count: 0,
      unready_instruction_count: 0,
      state: 'missing_run',
      ready: false,
    }
  }
  const { rows: runs } = await tx.query<{
    id: string
    status: string
    allowance_stale_at: Date | string | null
    input_change_at: Date | string | null
    input_change_kind: 'allowance' | 'leave_correction' | null
  }>(
    `SELECT r.id, r.status, r.allowance_stale_at, r.input_change_at,
            (SELECT e.source_kind FROM payroll_run_input_change_event e
              WHERE e.payroll_run_id = r.id
              ORDER BY e.recorded_at DESC, e.id DESC LIMIT 1) AS input_change_kind
       FROM payroll_run r
      WHERE r.accounting_period_id = $1
        AND r.legal_entity_id = $2
        AND r.version_kind = 'payment'
        AND r.status <> 'failed'
      ORDER BY ${payrollVersionOrder('r')}
      LIMIT 1`,
    [period.id, period.legal_entity_id],
  )
  const latest = runs[0]
  const instant = (value: Date | string | null) =>
    value instanceof Date ? value.toISOString() : value
  if (latest && latest.status !== 'frozen' &&
      (latest.input_change_at !== null || latest.allowance_stale_at !== null)) {
    return {
      latest_payment_run_id: latest.id,
      latest_payment_run_status: latest.status as CloseWorkflowReadiness['latest_payment_run_status'],
      unsettled_slip_count: 0,
      unready_instruction_count: 0,
      state: 'allowance_stale',
      input_change_at: instant(latest.input_change_at ?? latest.allowance_stale_at),
      input_change_kind: latest.input_change_kind ?? 'allowance',
      reason: latest.input_change_kind === 'leave_correction'
        ? 'payroll_run_stale_leave_correction'
        : 'payroll_run_stale_allowance',
      ready: false,
    }
  }
  if (latest?.status === 'frozen' && latest.input_change_at !== null) {
    return {
      latest_payment_run_id: latest.id,
      latest_payment_run_status: 'frozen',
      unsettled_slip_count: 0,
      unready_instruction_count: 0,
      state: 'input_changed_after_freeze',
      input_change_at: instant(latest.input_change_at),
      input_change_kind: latest.input_change_kind,
      reason: 'payroll_run_input_changed_after_freeze',
      ready: false,
    }
  }

  // Preserve the legacy monthly close contract: a cycle-only department-month still
  // reports missing_run when it has no monthly payment run. Cycle blockers apply once
  // that required monthly run exists.
  if (!latest) {
    return {
      latest_payment_run_id: null,
      latest_payment_run_status: null,
      unsettled_slip_count: 0,
      unready_instruction_count: 0,
      state: 'missing_run',
      ready: false,
    }
  }

  // A free-date cycle run is one run across its calendar-month halves, while an
  // accounting-period close is half-specific.
  const cycleHalfChange = await cycleHalfOutdatedRun(tx, period)
  if (cycleHalfChange) {
    const changeAt = instant(cycleHalfChange.input_change_at)
    if (cycleHalfChange.frozen) {
      return {
        latest_payment_run_id: cycleHalfChange.id,
        latest_payment_run_status: 'frozen',
        unsettled_slip_count: 0,
        unready_instruction_count: 0,
        state: 'input_changed_after_freeze',
        input_change_at: changeAt,
        input_change_kind: cycleHalfChange.source_kind,
        reason: 'payroll_run_input_changed_after_freeze',
        ready: false,
      }
    }
    return {
      latest_payment_run_id: cycleHalfChange.id,
      latest_payment_run_status: cycleHalfChange.status as CloseWorkflowReadiness['latest_payment_run_status'],
      unsettled_slip_count: 0,
      unready_instruction_count: 0,
      state: cycleHalfChange.input_change_at !== null ? 'allowance_stale' : 'run_not_frozen',
      input_change_at: changeAt,
      input_change_kind: cycleHalfChange.source_kind ?? 'allowance',
      ...(cycleHalfChange.input_change_at !== null ? {
        reason: cycleHalfChange.source_kind === 'leave_correction'
          ? 'payroll_run_stale_leave_correction'
          : 'payroll_run_stale_allowance',
      } : {}),
      ready: false,
    }
  }

  if (!latest || latest.status !== 'frozen') {
    return {
      latest_payment_run_id: latest?.id ?? null,
      latest_payment_run_status: (latest?.status as CloseWorkflowReadiness['latest_payment_run_status']) ?? null,
      unsettled_slip_count: 0,
      unready_instruction_count: 0,
      state: latest ? 'run_not_frozen' : 'missing_run',
      ready: false,
    }
  }

  // Difference rows are written transactionally by the successor freeze. Readiness is a
  // pure read: GET blockers and the escalation job must never create accounting records.
  const { rows: openDifferences } = await tx.query<{
    count: number | string
    open_run_ids: string[] | null
    current_run_ids: string[] | null
  }>(
    `WITH relevant_cycles AS MATERIALIZED (
       SELECT DISTINCT cycle.id AS pay_cycle_id
         FROM pay_cycle cycle
         JOIN pay_cycle_participation participant ON participant.pay_cycle_id = cycle.id
         JOIN employment_contract ec ON ec.id = participant.employment_contract_id
        WHERE cycle.legal_entity_id = $2
          AND ec.department_id = $3
          AND cycle.period_start <=
              (date_trunc('month', to_date($4 || '-01', 'YYYY-MM-DD')) + INTERVAL '1 month - 1 day')::date
          AND COALESCE(cycle.period_end,
              (date_trunc('month', cycle.period_start) + INTERVAL '1 month - 1 day')::date) >=
              date_trunc('month', to_date($4 || '-01', 'YYYY-MM-DD'))::date
     ), latest_cycle_runs AS MATERIALIZED (
       SELECT DISTINCT ON (r.pay_cycle_id) r.id, r.pay_cycle_id, r.status, r.frozen
         FROM payroll_run r
         JOIN relevant_cycles cycle ON cycle.pay_cycle_id = r.pay_cycle_id
        WHERE r.legal_entity_id = $2
          AND r.version_kind = 'payment'
          AND r.status <> 'failed'
        ORDER BY r.pay_cycle_id, ${payrollVersionOrder('r')}
     ), current_runs AS MATERIALIZED (
       SELECT $5::text AS id
       UNION
       SELECT id FROM latest_cycle_runs WHERE status = 'frozen' AND frozen = true
     ), matching_open AS MATERIALIZED (
       SELECT difference.new_payroll_run_id
         FROM payroll_transmitted_difference difference
        WHERE difference.legal_entity_id = $2
          AND difference.period_ref = $4
          AND difference.status = 'open'
          AND (
            (difference.new_payroll_run_id = $5
              AND difference.accounting_period_id = $1
              AND difference.pay_cycle_id IS NULL)
            OR EXISTS (
              SELECT 1 FROM latest_cycle_runs cycle_run
               WHERE cycle_run.id = difference.new_payroll_run_id
                 AND cycle_run.pay_cycle_id = difference.pay_cycle_id
                 AND cycle_run.status = 'frozen' AND cycle_run.frozen = true
            )
          )
     )
     SELECT (SELECT count(*)::int FROM matching_open) AS count,
            (SELECT array_agg(DISTINCT new_payroll_run_id ORDER BY new_payroll_run_id)
               FROM matching_open) AS open_run_ids,
            (SELECT array_agg(DISTINCT id ORDER BY id) FROM current_runs) AS current_run_ids`,
    [period.id, period.legal_entity_id, period.department_id, period.year_month, latest.id],
  )
  const openDifferenceCount = Number(openDifferences[0]?.count ?? 0)
  if (openDifferenceCount > 0) {
    return {
      latest_payment_run_id: latest.id,
      latest_payment_run_status: 'frozen',
      unsettled_slip_count: 0,
      unready_instruction_count: 0,
      state: 'transmitted_difference_pending',
      open_transmitted_difference_count: openDifferenceCount,
      transmitted_difference_run_ids: openDifferences[0]?.open_run_ids ?? [latest.id],
      reason: 'payroll_transmitted_difference_acknowledgement_required',
      ready: false,
    }
  }
  const { rows: counts } = await tx.query<{
    unsettled_slip_count: number | string
    unready_instruction_count: number | string
  }>(
    `WITH target_slips AS (
       SELECT p.id, p.person_id, p.status
         FROM payslip p
        WHERE p.payroll_run_id = $1
          AND p.legal_entity_id = $2
          AND p.status IN ('computed', 'approved', 'settled')
          AND p.net > 0
          AND NOT EXISTS (
            SELECT 1 FROM payroll_transmitted_difference difference
             WHERE difference.new_payroll_run_id = ANY($4::text[])
               AND difference.legal_entity_id = p.legal_entity_id
               AND difference.person_id = p.person_id
               AND difference.period_ref = $3
               AND difference.status = 'acknowledged'
          )
     ), target_settlements AS (
       SELECT s.*
         FROM settlement s
        WHERE s.legal_entity_id = $2
          AND s.period_ref = $3
          AND s.pay_cycle_id IS NULL
          AND s.status = 'settled'
          AND s.payslip_ids && ARRAY(SELECT id FROM target_slips)
     ), instruction_rows AS (
       SELECT s.id AS settlement_id, s.net_payable,
              pi.id AS instruction_id, pi.status AS instruction_status,
              pi.amount, pf.status AS file_status
         FROM target_settlements s
         LEFT JOIN payment_instruction pi ON pi.settlement_id = s.id
         LEFT JOIN payment_file pf ON pf.id = pi.payment_file_id
     )
     SELECT
       (SELECT count(*)::int FROM target_slips p
         WHERE p.status <> 'settled'
            OR NOT EXISTS (
              SELECT 1 FROM target_settlements s
               JOIN payment_instruction pi ON pi.settlement_id = s.id
              WHERE s.payslip_ids @> ARRAY[p.id]
            )) AS unsettled_slip_count,
       (SELECT count(*)::int FROM instruction_rows i
         WHERE COALESCE(i.net_payable, 0) > 0
           AND (i.instruction_id IS NULL
             OR i.instruction_status IS DISTINCT FROM 'normal'
             OR i.file_status IS NULL
             OR i.file_status NOT IN ('generated', 'transmitted')
             OR i.amount::numeric IS DISTINCT FROM i.net_payable::numeric)) AS unready_instruction_count`,
    [latest.id, period.legal_entity_id, period.year_month, openDifferences[0]?.current_run_ids ?? [latest.id]],
  )
  const unsettledSlipCount = Number(counts[0]?.unsettled_slip_count ?? 0)
  const unreadyInstructionCount = Number(counts[0]?.unready_instruction_count ?? 0)
  const state = unsettledSlipCount > 0
    ? 'settlement_pending'
    : unreadyInstructionCount > 0
      ? 'disbursement_pending'
      : 'ready'
  return {
    latest_payment_run_id: latest.id,
    latest_payment_run_status: 'frozen',
    unsettled_slip_count: unsettledSlipCount,
    unready_instruction_count: unreadyInstructionCount,
      state,
      open_transmitted_difference_count: 0,
      ready: state === 'ready',
  }
}

function assertCloseWorkflowReady(
  period: PeriodRow,
  readiness: CloseWorkflowReadiness,
  step: 'propose' | 'approve',
): void {
  if (readiness.ready) return
  if (readiness.state === 'allowance_stale' && readiness.latest_payment_run_id) {
    throw stalePayrollRunError(
      readiness.latest_payment_run_id,
      'P-11',
      readiness.input_change_kind ?? 'allowance',
      readiness.input_change_at,
    )
  }
  if (readiness.state === 'input_changed_after_freeze' && readiness.latest_payment_run_id) {
    throw outdatedFrozenRunError(readiness.latest_payment_run_id, 'P-11')
  }
  if (readiness.state === 'transmitted_difference_pending') {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'التحويل السابق يبقى كما أُرسل. أقرّ فرق المبلغ مع السبب من شاشة إقفال الفترة، ثم عالجه كفروقات في فترة مفتوحة لاحقة.',
      messageEn:
        'the transmitted settlement remains final; acknowledge the amount difference with a reason in P-11, then post it as a typed difference in a later open period',
      details: {
        reason: 'payroll_transmitted_difference_acknowledgement_required',
        workflow: readiness,
      },
    })
  }
  const stepLabel = step === 'propose' ? 'proposing' : 'approving'
  const messageAr = readiness.state === 'missing_run'
    ? 'لا توجد نسخة دفع للفترة — شغّل الرواتب ثم جمّد النسخة النهائية من شاشة تشغيل الرواتب'
    : readiness.state === 'run_not_frozen'
      ? 'جمّد أحدث نسخة دفع قبل التسوية أو اقتراح الإقفال'
      : readiness.state === 'settlement_pending'
        ? `بقيت ${readiness.unsettled_slip_count} قسيمة موجبة بلا تسوية معتمدة في P-12`
        : `بقيت ${readiness.unready_instruction_count} تعليمة صرف بلا ملف دفع جاهز في P-10`
  const messageEn = readiness.state === 'missing_run'
    ? `period ${period.year_month} has no payment run; compute and freeze the final run before ${stepLabel} close`
    : readiness.state === 'run_not_frozen'
      ? `the latest payment run for ${period.year_month} must be frozen before ${stepLabel} close`
      : readiness.state === 'settlement_pending'
        ? `${readiness.unsettled_slip_count} positive payslip(s) remain unsettled in P-12 before ${stepLabel} close`
        : `${readiness.unready_instruction_count} payment instruction(s) lack a current payment file in P-10 before ${stepLabel} close`
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr,
    messageEn,
    details: { reason: readiness.state, workflow: readiness },
  })
}
