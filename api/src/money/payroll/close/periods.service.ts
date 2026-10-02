import { ulid } from 'ulid'
import {
  BlockingItems,
  CrossContractOverlapUnresolved,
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
  PayrollPeriodsQuery,
  PayrollPeriodsResponse,
  ProposeClosePeriodInput,
  ReopenPeriodInput,
  WithdrawClosePeriodInput,
} from '@tajwal/contracts'
import { createOverrideService } from '../../../kernel/audit/index.js'
import { effectiveIdentities, scoped } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { withTransaction, type Tx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import { createPayrollRunService } from '../run/service.js'
import type { AccountingPeriodService, PeriodMatrixQuery } from '../index.js'
import { createPeriodMatrixQuery } from './matrix.query.js'
import { readCrossContractOverlapBlocksForDepartment } from '../../cross-contract-overlap-gate.js'
import { liveCrossContractOverlap } from '../../../operations/attendance/cross-contract-overlap-live.js'
import {
  collectBlockers,
  latestPaymentRun,
  loadPeriodScoped,
  lockPeriodScoped,
  scopeFromWrite,
  writePeriodAudit,
  type ActorCtx,
  type BlockingItem,
  type PeriodRow,
} from './support.js'
import { closeHooks, type CloseHookEvent } from './close-hooks.js'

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
 * P5-T15 — `AccountingPeriodService` (spec §1.1, §2.17; BR-19, FR-WFL-5; PD-374, PD-191).
 *
 * The two-step close. `proposeClose` refuses while a resolved-`blocks_close` queue item is
 * open — listed BY KIND WITH OWNER (A-19) — or while the period's latest run halts slips;
 * `proposeClose` also refuses a month with no completed payment run (E2E-009), and
 * `withdrawClose` returns a `proposed` month to `open`/`reopened` with a reason.
 * `approveClose` requires a DIFFERENT actor (`accounting_period_segregation`, 0502's CHECK),
 * freezes the payment run as `snapshot_run_id` through T05's `freeze()` (never an UPDATE of
 * `frozen` here), and closes the period. `reopen` names a reason code, supersedes the month's
 * settlements, and leaves the next run sequence to T05's `start()`.
 *
 * The target day is an ALERT, never a lock (§5.5.9): nothing in this service reads it.
 */

function refuseCrossContractOverlap(
  tx: Tx,
  period: PeriodRow,
  blockers: readonly BlockingItem[],
  operation: string,
): Promise<void> {
  if (!blockers.some((blocker) => blocker.kind === 'cross_contract_overlap')) return Promise.resolve()
  return readCrossContractOverlapBlocksForDepartment(
    tx,
    period.legal_entity_id,
    period.department_id,
    period.year_month,
  ).then((person_days) => {
    if (person_days.length > 0) {
      throw new CrossContractOverlapUnresolved({ operation, person_days })
    }
  })
}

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
        await refuseCrossContractOverlap(tx, period, blockers, 'month_propose_close')
        if (blockers.length > 0) {
          throw new BlockingItems({ items: blockers })
        }
        // E2E-009: approval freezes a completed/frozen payment run and a `proposed` month
        // cannot start a new run, so a month proposed without one could never close. Propose
        // refuses it with approval's own reason code.
        if (!(await latestPaymentRun(tx, period.id))) {
          throw noPaymentRun(period, 'propose')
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
        await refuseCrossContractOverlap(tx, period, blockers, 'month_close')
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
        const run = await latestPaymentRun(tx, period.id)
        if (!run) {
          // The close snapshot IS the payment run (spec §1.1 PLAN, §2.17). With no payment
          // version there is nothing to freeze and nothing to point `snapshot_run_id` at.
          throw noPaymentRun(period, 'approve')
        }
        // T05's freeze, never an UPDATE of `frozen` here: the payment version is frozen at
        // close (§2.17, PD-374). Freeze first, so a failed period update leaves a retryable
        // state rather than a closed period with an unfrozen snapshot.
        if (run.status !== 'frozen') {
          await createPayrollRunService().freeze(run.id, actorCtx)
        }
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
          legalEntityId: period.legal_entity_id,
          action: 'approve',
          before: { status: period.status },
          after: { status: 'closed', snapshot_run_id: run.id },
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

/**
 * 409 `no_payment_run`: the month has no `completed`/`frozen` payment run. Approval has
 * nothing to freeze; propose (E2E-009) refuses too, because a `proposed` month cannot
 * start the run it would need.
 */
function noPaymentRun(period: PeriodRow, step: 'propose' | 'approve'): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: step === 'propose'
      ? 'لا توجد نسخة دفع مكتملة لهذه الفترة — شغّل الرواتب في P-2 حتى تكتمل نسخة الدفع قبل اقتراح الإقفال'
      : 'لا توجد نسخة دفع مكتملة لهذه الفترة — لا يمكن الإقفال',
    messageEn: step === 'propose'
      ? `period ${period.year_month} has no completed payment run; complete one before proposing the close (reason: no_payment_run)`
      : `period ${period.year_month} has no completed payment run to freeze (reason: no_payment_run)`,
    details: { period_id: period.id, reason: 'no_payment_run' },
  })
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
 * `reason_code_id` (only a `note`): the close domain's `RC-CL1` («إقفال الشهر رغم
 * وجود بنود معلّقة»), seeded by `db/seed/p6/reason-codes.ts` (P6-FIX-08), self-healed
 * here rather than imported — `api/src` never depends on `api/db/seed` (that tree is
 * test/dev tooling), and a fresh environment where nobody ran the seed still needs this
 * row to exist the first time somebody overrides a blocker without picking a code.
 */
async function ensureOverrideBlockerReasonCode(legalEntityId: string): Promise<string> {
  const pool = appPool()
  const existing = await pool.query<{ id: string }>(
    `SELECT id FROM reason_code WHERE legal_entity_id = $1 AND domain = 'close' AND code = 'RC-CL1'`,
    [legalEntityId],
  )
  const found = existing.rows[0]
  if (found) return found.id
  const id = ulid()
  await pool.query(
    `INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar, requires_note, requires_approval)
     VALUES ($1, $2, 'close', 'RC-CL1', 'إقفال الشهر رغم وجود بنود معلّقة', true, true)
     ON CONFLICT (legal_entity_id, domain, code) DO NOTHING`,
    [id, legalEntityId],
  )
  const after = await pool.query<{ id: string }>(
    `SELECT id FROM reason_code WHERE legal_entity_id = $1 AND domain = 'close' AND code = 'RC-CL1'`,
    [legalEntityId],
  )
  const row = after.rows[0]
  if (!row) throw new Error('override-blocker: could not resolve or create the default reason code RC-CL1')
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
 * and expect success, so a note-only override resolves to the reserved RC-CL1 code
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

  // PD-661 overlap gates have no override path. A recorded override would say the
  // blocker was waived while leaving the payroll/billing gate intact and mislead operators.
  const overlapItem = await appPool().query<{ person_id: string; entry_date: string }>(
    `SELECT subject_ref->>'person_id' AS person_id,
            subject_ref->>'entry_date' AS entry_date
       FROM review_queue_item
      WHERE id = $1 AND legal_entity_id = $2 AND kind = 'cross_contract_overlap'
        AND status <> 'resolved' AND period = $3`,
    [input.queue_item_id, period.legal_entity_id, period.year_month],
  )
  const overlapSubject = overlapItem.rows[0]
  if (overlapSubject?.person_id && overlapSubject.entry_date) {
    const live = await liveCrossContractOverlap(
      appPool(),
      period.legal_entity_id,
      overlapSubject.person_id,
      overlapSubject.entry_date,
    )
    throw new CrossContractOverlapUnresolved({
      operation: 'payroll_close_override',
      person_days: [{
        queue_item_id: input.queue_item_id,
        person_id: overlapSubject.person_id,
        person_name_ar: live.person_name_ar,
        job_no: live.job_no,
        entry_date: live.entry_date,
        entry_date_label: live.entry_date_label,
        employment_contract_ids: live.employment_contract_ids,
        attendance_record_ids: live.attendance_record_ids,
        contract_labels_ar: live.contract_labels_ar,
        overlap_seconds: live.overlap_seconds > 0 ? live.overlap_seconds : null,
      }],
    })
  }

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
  // It is refused here as a per-KIND guard on the route rather than by relying on the general
  // overridable set: a new kind inherits NOTHING. PD-661's guard above is kind-specific for
  // exactly this reason, and its witness is the proof — the property holds for the kinds
  // someone wrote a refusal for, not as a general truth about blockers.
  //
  // Deliberately NOT `CrossContractOverlapUnresolved`: that class tells the user to «repair
  // cross-contract overlap and reclassify», which is the wrong instruction for a contested
  // device day. Same 409, same non-waivable meaning, the right words. Reusing the class would
  // have been less code and a misleading message.
  const conflictItem = await appPool().query<{ id: string }>(
    `SELECT id
       FROM review_queue_item
      WHERE id = $1 AND legal_entity_id = $2 AND kind = 'segment_conflict'
        AND status <> 'resolved' AND period = $3`,
    [input.queue_item_id, period.legal_entity_id, period.year_month],
  )
  if (conflictItem.rows[0]) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr:
        'لا يمكن تجاوز تعارض الفترات — يُحل التعارض في سجل المراجعة ثم يُعاد الإقفال',
      messageEn:
        'a segment conflict cannot be overridden; resolve it on the review queue and re-run the close (PD-673 §15.4)',
      details: {
        period_id: period.id,
        queue_item_id: input.queue_item_id,
        kind: 'segment_conflict',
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

export type CloseBlockersListResponse = { items: BlockingItem[] }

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
    const items = await withTransaction((tx) => collectBlockers(tx, {
      id: null,
      legal_entity_id: department.legal_entity_id,
      department_id: department.id,
      year_month: periodId,
    }))
    return { items }
  }
  const period = await loadPeriodScoped(scope, periodId)
  const items = await withTransaction((tx) => collectBlockers(tx, period))
  return { items }
}
