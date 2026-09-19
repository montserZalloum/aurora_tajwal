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
  PayrollPeriodsQuery,
  PayrollPeriodsResponse,
  ProposeClosePeriodInput,
  ReopenPeriodInput,
} from '@tajwal/contracts'
import { effectiveIdentities } from '../../../kernel/iam/index.js'
import { withTransaction } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import { createPayrollRunService } from '../run/service.js'
import type { AccountingPeriodService, PeriodMatrixQuery } from '../index.js'
import { createPeriodMatrixQuery } from './matrix.query.js'
import {
  collectBlockers,
  latestPaymentRun,
  lockPeriodScoped,
  scopeFromWrite,
  writePeriodAudit,
  type ActorCtx,
} from './support.js'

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
        return { period_id: period.id, status: 'reopened' }
      })
    },
  }
}
