import { payrollVersionKey, payrollVersionOrder } from '../version-order.js'
import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  Money,
  buildAdvanceSchedule,
  voucherAdvanceSchema,
  type AdvanceInstallmentInput,
  type AdvanceInstallmentRow,
  type AdvanceInstallmentsQuery,
  type AdvanceInstallmentsResponse,
  type AdvanceListQuery,
  type AdvanceListResponse,
  type AdvanceListTotals,
  type AdvanceResponse,
  type ApproveAdvanceInput,
  type CreateAdvanceInput,
  type CreateAdvanceWindowInput,
  type DisburseAdvanceInput,
  type RescheduleAdvanceInput,
  type ResolutionTraceStep,
  type ReviewAdvanceInput,
  type VoucherAdvanceInput,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { scoped } from '../../../kernel/iam/index.js'
import { personInScopeClause, personScopeColumns } from '../../../kernel/identity/index.js'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { currentTx, inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { AdvanceService, EvaluatedLine, PersonLevelPassInput } from '../index.js'
import {
  ADVANCE_COLUMNS,
  ADVANCE_LIST_READ_COLUMNS,
  advanceAmountOf,
  ammanMonthOf,
  closeRecoveriesOnReentry,
  closedOrProposedMonths,
  decodeInstalmentId,
  encodeInstalmentId,
  entityIdOf,
  ensureActor,
  loadAdvance,
  mapAdvanceRow,
  mapInstallmentRow,
  netSoFarOf,
  traceMoney,
  type AdvanceDbRow,
} from './support.js'

/**
 * P5-T11 — `AdvanceService` (spec §1.5, §2.12, §4; FR-PAY-10, BR-12, BR-9e, INV-17,
 * INV-20; case H2, H6).
 *
 * WINDOW → REQUEST → REVIEW (amount adjustable) → APPROVE → VOUCHER → DISBURSE →
 * INSTALMENTS. `voucher_no` is non-empty: the ROUTE's `voucherAdvanceSchema`
 * (`z.string().min(1)`) answers 422 before this service, and 0507's
 * `advance_voucher_not_blank` / `advance_voucher_has_key` are the schema floor. A
 * duplicate voucher inside one entity hits the partial unique `advance_voucher_unique`
 * and is surfaced as a 409.
 *
 * NO `WindowClosed` CODE EXISTS in the contracts, and this task adds none: a request
 * outside its window is a 422 `ValidationFailed` whose `details.window` names the
 * window's `opens_at`/`closes_at` (spec §2.12, FR-PAY-10).
 *
 * BR-12 / H6: the balance is `approved − Σ POSTED`, never the future-scheduled mirage.
 * Installments are priced only when a plan is supplied on disbursement; otherwise the
 * default is ONE instalment due the disbursement month («same-month deduction»).
 *
 * BR-9e / INV-20: `repaymentLines` posts ONE `advance_repayment` line per person-month
 * through `person_month_deduction` (PD-388), posts the fully-covered prefix of the due
 * instalments in due order, and leaves the shortfall UNPOSTED with a trace step that
 * states how much was deferred and why — never a silent partial deduction.
 */

/** `advance_installment` has no id column; `markPosted` decodes this composite. */
/**
 * PD-388 / PD-394 / PD-656: only the frozen payment version is the settlement source, so a
 * failed, halted or superseded payment version cannot consume an advance instalment. Before
 * a successor re-prices the person, release this run's advance pointers and deduction ledger
 * rows. The old payslip lines remain as historical run evidence; the successor owns and posts
 * its own line through the normal run path. The caller holds the run-scope transaction and has
 * locked the predecessor row.
 */
export async function releaseAdvanceRepaymentPostingsForRun(
  tx: Pick<Tx, 'query'>,
  payrollRunId: string,
  successorRunId: string,
  legalEntityId: string,
  actorId: string,
  realm: 'staff' | 'external',
): Promise<void> {
  await ensureActor(tx, actorId, realm)
  const { rows: oldRun } = await tx.query<{ period_ref: string | null; pay_cycle_id: string | null }>(
    `SELECT COALESCE(trim(ap.year_month), trim(p.period_ref)) AS period_ref,
            r.pay_cycle_id
       FROM payroll_run r
       LEFT JOIN accounting_period ap ON ap.id = r.accounting_period_id
       LEFT JOIN payslip p ON p.payroll_run_id = r.id
      WHERE r.id = $1
      LIMIT 1`,
    [payrollRunId],
  )
  const { rows: released } = await tx.query<{
    advance_id: string
    sequence: number
    amount: string
    period_ref: string | null
    pay_cycle_id: string | null
  }>(
    `SELECT ai.advance_id, ai.sequence, ai.amount::text AS amount,
            COALESCE(ai.allocation_period_ref, trim(p.period_ref)) AS period_ref,
            COALESCE(ai.allocation_pay_cycle_id, r.pay_cycle_id) AS pay_cycle_id
       FROM advance_installment ai
       LEFT JOIN payslip_line pl ON pl.id = ai.posted_payslip_line_id
       LEFT JOIN payslip p ON p.id = pl.payslip_id
       LEFT JOIN payroll_run r ON r.id = p.payroll_run_id
      WHERE ai.legal_entity_id = $2
        AND (ai.allocation_payroll_run_id = $1 OR p.payroll_run_id = $1)
      FOR UPDATE OF ai`,
    [payrollRunId, legalEntityId],
  )
  for (const installment of released) {
    await tx.query(
      `UPDATE advance_installment
          SET posted_payslip_line_id = NULL,
              allocation_payroll_run_id = NULL,
              allocation_period_ref = NULL,
              allocation_pay_cycle_id = NULL
        WHERE advance_id = $1 AND sequence = $2 AND legal_entity_id = $3`,
      [installment.advance_id, installment.sequence, legalEntityId],
    )
    const periodRef = installment.period_ref ?? oldRun[0]?.period_ref
    if (periodRef) {
      await tx.query(
        `INSERT INTO advance_instalment_allocation_event
           (id, legal_entity_id, advance_id, sequence, event_type, payroll_run_id,
            related_run_id, pay_cycle_id, period_ref, amount, actor_id)
         VALUES ($1, $2, $3, $4, 'released', $5, $6, $7, $8, $9::numeric, $10)`,
        [ulid(), legalEntityId, installment.advance_id, installment.sequence, payrollRunId,
          successorRunId, installment.pay_cycle_id ?? oldRun[0]?.pay_cycle_id ?? null,
          periodRef, installment.amount, actorId],
      )
    }
  }
  const advanceIds = [...new Set(released.map((row) => row.advance_id))]
  if (advanceIds.length > 0) {
    await tx.query(
      `UPDATE advance a
          SET status = 'disbursed'
        WHERE a.id = ANY($1::text[])
          AND a.legal_entity_id = $2
          AND a.status = 'completed'
          AND EXISTS (
            SELECT 1 FROM advance_installment ai
             WHERE ai.advance_id = a.id
               AND ai.legal_entity_id = a.legal_entity_id
               AND ai.posted_payslip_line_id IS NULL
               AND NOT ai.migration_posted
               AND ai.cancelled_at IS NULL
          )`,
      [advanceIds, legalEntityId],
    )
  }
  await tx.query(
    `UPDATE person_month_deduction
        SET payroll_run_id = $3, status = 'reserved', reserved_at = now(),
            posted_at = NULL, payslip_line_id = NULL
      WHERE legal_entity_id = $1
        AND payroll_run_id = $2
        AND line_type = 'advance_repayment'
        AND status = 'posted'`,
    [legalEntityId, payrollRunId, successorRunId],
  )
}

/**
 * G-49: reclaim every older provisional owner after the last frozen PAYMENT boundary.
 * Called under the subject lock both at start and at compute: an older queued run can
 * finish between those transactions. Both phases reclaim only preceding versions;
 * a later timestamp or a new lower-kind start cannot steal the current owner.
 */
export async function releaseProvisionalAdvancePostings(
  tx: Pick<Tx, 'query'>,
  successorRunId: string,
  legalEntityId: string,
  actorId = 'payroll-system',
  realm: 'staff' | 'external' = 'staff',
): Promise<void> {
  const { rows: provisional } = await tx.query<{ id: string }>(
    `SELECT r.id FROM payroll_run r
      JOIN payroll_run successor ON successor.id = $1
       AND r.accounting_period_id IS NOT DISTINCT FROM successor.accounting_period_id
       AND r.pay_cycle_id IS NOT DISTINCT FROM successor.pay_cycle_id
      WHERE r.legal_entity_id = $2
        AND r.id <> successor.id
        AND ${payrollVersionKey('r')} < ${payrollVersionKey('successor')}
        AND NOT (r.version_kind = 'payment' AND r.frozen)
        AND r.status IN ('failed', 'halted', 'completed', 'frozen')
        AND NOT EXISTS (
          SELECT 1 FROM payroll_run boundary
           WHERE boundary.accounting_period_id IS NOT DISTINCT FROM r.accounting_period_id
             AND boundary.pay_cycle_id IS NOT DISTINCT FROM r.pay_cycle_id
             AND boundary.version_kind = 'payment' AND boundary.frozen
             AND ${payrollVersionKey('boundary')} >= ${payrollVersionKey('r')}
        )
      ORDER BY ${payrollVersionOrder('r', 'ASC')} FOR UPDATE OF r`,
    [successorRunId, legalEntityId],
  )
  for (const owner of provisional) {
    await releaseAdvanceRepaymentPostingsForRun(
      tx,
      owner.id,
      successorRunId,
      legalEntityId,
      actorId,
      realm,
    )
  }
}

export function createAdvanceService(): AdvanceService {
  return {
    async openWindow(input: CreateAdvanceWindowInput, ctx: WriteContext): Promise<{ id: string }> {
      return inTransaction(async (tx) => {
        await ensureActor(tx, ctx.actorId, ctx.realm)
        const id = ulid()
        await tx.query(
          `INSERT INTO advance_request_window
             (id, legal_entity_id, scope_ref, opens_at, closes_at, opened_by)
           VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3, $4::timestamptz,
                   $5::timestamptz, $6)`,
          [id, entityIdOf(ctx), input.scope_ref, input.opens_at, input.closes_at, ctx.actorId],
        )
        return { id }
      })
    },

    async request(input: CreateAdvanceInput, ctx: WriteContext): Promise<AdvanceResponse> {
      return inTransaction(async (tx) => {
        if (input.request_window_id !== null) {
          const { rows: windows } = await tx.query<{
            id: string
            opens_at: Date
            closes_at: Date
          }>(
            `SELECT id, opens_at, closes_at FROM advance_request_window
              WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
            [input.request_window_id, entityIdOf(ctx)],
          )
          const window = windows[0]
          if (!window) {
            throw new Error(`advance request window ${input.request_window_id} does not exist`)
          }
          const { rows: inside } = await tx.query<{ open: boolean }>(
            `SELECT now() >= $1::timestamptz AND now() <= $2::timestamptz AS open`,
            [window.opens_at, window.closes_at],
          )
          if (inside[0]?.open !== true) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.ValidationFailed,
              status: 422,
              messageAr: 'طلب السلفة خارج نافذة الطلب المفتوحة',
              messageEn: `the request window ${window.id} is closed`,
              details: {
                window: {
                  id: window.id,
                  opens_at: window.opens_at,
                  closes_at: window.closes_at,
                },
              },
            })
          }
        }

        const requested = Money.of(input.requested_amount, 4)
        if (requested.cmp(Money.zero(4)) <= 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'مبلغ السلفة يجب أن يكون أكبر من صفر',
            messageEn: 'requested_amount must be greater than zero',
            details: { fields: [{ path: 'requested_amount', code: 'custom' }] },
          })
        }

        // E2E-R02-007: the captured plan. A plan is a first month + mode + exactly that
        // mode's figure (count OR a fixed amount); the arithmetic must be fundable in
        // 0.0001 units and no planned month may already be closed/proposed.
        const firstDuePeriod = input.first_due_period ?? null
        const rawMode = input.instalment_mode ?? null
        const rawCount = input.instalment_count ?? null
        const rawFixed = input.instalment_amount ?? null
        const planMode = rawMode ?? (rawCount !== null ? 'count' : rawFixed !== null ? 'amount' : null)
        const plan = normalizePlan({
          first_due_period: firstDuePeriod,
          instalment_mode: planMode,
          instalment_count: rawCount,
          instalment_amount: rawFixed,
        })
        if (plan !== null) {
          await assertPlanMonthsOpen(tx, entityIdOf(ctx), input.requested_amount, plan)
        }

        const id = ulid()
        const { rows } = await tx.query<AdvanceDbRow>(
          `INSERT INTO advance
             (id, legal_entity_id, person_id, requested_amount, pay_cycle_id, request_window_id,
              statement_ref, status, issue_date, first_due_period, instalment_mode,
              instalment_count, instalment_amount)
           VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3, $4::numeric, $5, $6, $7,
                   'requested', $8::date, $9, $10, $11, $12::numeric)
           RETURNING ${ADVANCE_COLUMNS}`,
          [
            id,
            entityIdOf(ctx),
            input.person_id,
            input.requested_amount,
            input.pay_cycle_id,
            input.request_window_id,
            input.statement_ref,
            input.issue_date ?? null,
            plan?.first_due_period ?? null,
            plan?.instalment_mode ?? null,
            plan?.instalment_count ?? null,
            plan?.instalment_amount ?? null,
          ],
        )
        return { advance: mapAdvanceRow(rows[0]!) }
      })
    },

    async review(
      id: string,
      input: ReviewAdvanceInput,
      ctx: WriteContext,
    ): Promise<AdvanceResponse> {
      return inTransaction(async (tx) => {
        const advance = await loadAdvance(tx, id, entityIdOf(ctx))
        if (advance.status !== 'requested') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن مراجعة طلب في هذه الحالة',
            messageEn: `advance ${id} is ${advance.status}, not reviewable`,
            details: { advance_id: id, status: advance.status },
          })
        }
        await ensureActor(tx, ctx.actorId, ctx.realm)
        const approvedAmount = input.approved_amount ?? advance.requested_amount
        const { rows } = await tx.query<AdvanceDbRow>(
          `UPDATE advance
              SET approved_amount = $3::numeric, status = 'under_review', reviewed_by = $4
            WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
            RETURNING ${ADVANCE_COLUMNS}`,
          [id, entityIdOf(ctx), approvedAmount, ctx.actorId],
        )
        return { advance: mapAdvanceRow(rows[0]!) }
      })
    },

    async approve(
      id: string,
      _input: ApproveAdvanceInput,
      ctx: WriteContext,
    ): Promise<AdvanceResponse> {
      return inTransaction(async (tx) => {
        const advance = await loadAdvance(tx, id, entityIdOf(ctx))
        if (advance.status !== 'under_review' && advance.status !== 'requested') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن اعتماد طلب في هذه الحالة',
            messageEn: `advance ${id} is ${advance.status}, not approvable`,
            details: { advance_id: id, status: advance.status },
          })
        }
        if (advance.approved_amount === null) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'لا يمكن اعتماد سلفة دون مبلغ معتمد',
            messageEn: `advance ${id} has no approved amount; review it first`,
            details: { advance_id: id },
          })
        }
        await ensureActor(tx, ctx.actorId, ctx.realm)
        const { rows } = await tx.query<AdvanceDbRow>(
          `UPDATE advance
              SET status = 'approved', approved_by = $3
            WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
            RETURNING ${ADVANCE_COLUMNS}`,
          [id, entityIdOf(ctx), ctx.actorId],
        )
        return { advance: mapAdvanceRow(rows[0]!) }
      })
    },

    async voucher(
      id: string,
      input: VoucherAdvanceInput,
      ctx: WriteContext,
    ): Promise<AdvanceResponse> {
      // INV-17: the route's `voucherAdvanceSchema` refuses '' with a 422 before this is
      // reached; a DIRECT caller gets the same 422 as a THROW (a service never hands an
      // error back as a value), and 0507's `advance_voucher_not_blank` stays behind both.
      const parsed = voucherAdvanceSchema.safeParse(input)
      if (!parsed.success) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'رقم السند مطلوب وغير فارغ',
          messageEn: 'voucher_no must be non-empty (INV-17)',
          details: {
            fields: parsed.error.issues.map((issue) => ({
              path: issue.path.map(String).join('.') || 'voucher_no',
              code: issue.code,
              message_en: issue.message,
            })),
          },
        })
      }

      return inTransaction(async (tx) => {
        await loadAdvance(tx, id, entityIdOf(ctx))
        await ensureActor(tx, ctx.actorId, ctx.realm)
        try {
          const { rows } = await tx.query<AdvanceDbRow>(
            `UPDATE advance
                SET voucher_no = $3, statement_ref = COALESCE($4, statement_ref)
              WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
              RETURNING ${ADVANCE_COLUMNS}`,
            [id, entityIdOf(ctx), input.voucher_no, input.statement_ref],
          )
          return { advance: mapAdvanceRow(rows[0]!) }
        } catch (error) {
          if (isUniqueViolation(error, 'advance_voucher_unique')) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.ValidationFailed,
              status: 409,
              messageAr: 'رقم السند مستخدم مسبقاً في هذه الشركة',
              messageEn: `voucher_no ${input.voucher_no} already exists in this legal entity`,
              details: { voucher_no: input.voucher_no },
            })
          }
          throw error
        }
      })
    },

    async disburse(
      id: string,
      input: DisburseAdvanceInput,
      ctx: WriteContext,
    ): Promise<AdvanceResponse> {
      return inTransaction(async (tx) => {
        const advance = await loadAdvance(tx, id, entityIdOf(ctx))
        if (advance.status !== 'approved') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن صرف سلفة قبل اعتمادها',
            messageEn: `advance ${id} is ${advance.status}, not disbursable`,
            details: { advance_id: id, status: advance.status },
          })
        }
        if (advance.voucher_no === null || advance.voucher_no === '') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'لا يمكن صرف سلفة دون رقم سند',
            messageEn: `advance ${id} has no voucher_no (INV-17)`,
            details: { advance_id: id },
          })
        }

        // E2E-R02-007: the request's plan is materialised here, at disbursement — the
        // point the workflow expects the instalment rows. A month that closed between
        // request and disbursement cannot receive a deduction.
        const approved = advanceAmountOf(advance)
        const plan = planFromAdvance(advance)
        if (plan !== null) {
          await assertPlanMonthsOpen(tx, entityIdOf(ctx), approved.toString(), plan)
        }

        const { rows } = await tx.query<AdvanceDbRow>(
          `UPDATE advance
              SET channel = $3,
                  disbursed_at = COALESCE($4::timestamptz,
                                          ($5::date + time '00:00') AT TIME ZONE 'Asia/Amman',
                                          now()),
                  status = 'disbursed'
            WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
            RETURNING ${ADVANCE_COLUMNS}`,
          [id, entityIdOf(ctx), input.channel, input.disbursed_at ?? null, advance.issue_date],
        )

        if (plan !== null) {
          const schedule = buildAdvanceSchedule({ amount: approved.toString(), ...plan })
          for (const instalment of schedule) {
            await tx.query(
              `INSERT INTO advance_installment
                 (advance_id, legal_entity_id, sequence, due_period, amount)
               VALUES ($1, $2, $3, $4, $5::numeric)`,
              [
                id,
                advance.legal_entity_id,
                instalment.sequence,
                instalment.due_period,
                instalment.amount,
              ],
            )
          }
        } else {
          const plan = (input as DisburseAdvanceInput & { installments?: AdvanceInstallmentInput[] })
            .installments
          if (plan !== undefined && plan.length > 0) {
            const total = Money.sum(
              plan.map((instalment) => Money.of(instalment.amount, 4)),
              4,
            )
            if (total.cmp(approved) !== 0) {
              throw new DomainError({
                code: DOMAIN_ERROR_CODES.ValidationFailed,
                status: 422,
                messageAr: 'مجموع الأقساط يجب أن يساوي المبلغ المعتمد',
                messageEn:
                  `the instalment plan sums to ${total.toString()}, not the approved ` +
                  `${approved.toString()} (=1000/3 is the caller's arithmetic; the body carries amounts)`,
                details: { approved_amount: approved.toString(), plan_total: total.toString() },
              })
            }
            for (const instalment of plan) {
              await tx.query(
                `INSERT INTO advance_installment
                   (advance_id, legal_entity_id, sequence, due_period, amount)
                 VALUES ($1, $2, $3, $4, $5::numeric)`,
                [id, advance.legal_entity_id, instalment.sequence, instalment.due_period, instalment.amount],
              )
            }
          } else {
            const month = await ammanMonthOf(tx, input.disbursed_at ?? advance.issue_date ?? null)
            await tx.query(
              `INSERT INTO advance_installment
                 (advance_id, legal_entity_id, sequence, due_period, amount)
               VALUES ($1, $2, 1, $3, $4::numeric)`,
              [id, advance.legal_entity_id, month, approved.toString()],
            )
          }
        }
        return { advance: mapAdvanceRow(rows[0]!) }
      })
    },

    /**
     * Gap E2E-R02-007 — reschedule the UNPAID instalments of a disbursed advance.
     * `first_due_period` is the new first month; `instalment_count` (optional) re-spreads
     * the OUTSTANDING balance (approved − Σ POSTED, BR-12) over that many instalments,
     * defaulting to the current unpaid count. A POSTED instalment is never touched, and
     * an unpaid instalment sitting in a closed/proposed month refuses the whole change
     * (409) — those months are immutable. The change is audited with its before/after.
     */
    async reschedule(
      id: string,
      input: RescheduleAdvanceInput,
      ctx: WriteContext,
    ): Promise<AdvanceResponse> {
      return inTransaction(async (tx) => {
        const advance = await loadAdvance(tx, id, entityIdOf(ctx))
        if (advance.status !== 'disbursed') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن إعادة جدولة أقساط سلفة غير مصروفة',
            messageEn: `advance ${id} is ${advance.status}, not disbursed; nothing to reschedule`,
            details: { advance_id: id, status: advance.status },
          })
        }
        if (advance.recovery_status === 'written_off') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن إعادة جدولة سلفة مشطوبة — جدولها نهائي',
            messageEn: `advance ${id} is written off; its schedule is immutable`,
            details: { advance_id: id, recovery_status: advance.recovery_status },
          })
        }

        const { rows: posted } = await tx.query<{ total: string }>(
          `SELECT COALESCE(sum(amount), 0)::numeric(18,4)::text AS total
             FROM advance_installment
            WHERE advance_id = $1 AND posted_payslip_line_id IS NOT NULL`,
          [id],
        )
        const outstanding = advanceAmountOf(advance).sub(Money.of(posted[0]?.total ?? '0.0000', 4))
        if (outstanding.cmp(Money.zero(4)) <= 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يوجد رصيد متبقٍ لإعادة جدولته — كل الأقساط مسدَّدة',
            messageEn: `advance ${id} has no outstanding balance to reschedule`,
            details: { advance_id: id },
          })
        }

        const { rows: unpaid } = await tx.query<{
          sequence: number
          due_period: string
          amount: string
        }>(
          `SELECT sequence, due_period, amount::text AS amount
             FROM advance_installment
            WHERE advance_id = $1 AND posted_payslip_line_id IS NULL AND cancelled_at IS NULL
            ORDER BY sequence`,
          [id],
        )
        const frozen = await closedOrProposedMonths(
          tx,
          entityIdOf(ctx),
          unpaid.map((row) => row.due_period),
        )
        if (frozen.length > 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن إعادة جدولة أقساط واقعة في فترة مقفلة أو مقترحة للإقفال',
            messageEn:
              `the unpaid instalments fall in closed/proposed months (${frozen.join(', ')}); ` +
              'a closed or proposed month is immutable',
            details: { advance_id: id, months: frozen },
          })
        }

        // E2E-R02-007 review: a fixed-amount plan re-spreads the outstanding balance at
        // its SAME fixed amount (100 at 30 ⇒ 30,30,30,10); a count plan re-spreads over
        // `instalment_count` (default: the current number of unpaid instalments). A
        // legacy advance with no stored plan is treated as a count plan.
        const storedPlan = planFromAdvance(advance)
        const replan: AdvanceSchedulePlan =
          storedPlan !== null && storedPlan.instalment_mode === 'amount'
            ? {
                first_due_period: input.first_due_period,
                instalment_mode: 'amount',
                instalment_count: null,
                instalment_amount: storedPlan.instalment_amount,
              }
            : {
                first_due_period: input.first_due_period,
                instalment_mode: 'count',
                instalment_count: input.instalment_count ?? unpaid.length,
                instalment_amount: null,
              }
        await assertPlanMonthsOpen(tx, entityIdOf(ctx), outstanding.toString(), replan)
        const plan = buildAdvanceSchedule({ amount: outstanding.toString(), ...replan })

        const { rows: maxRows } = await tx.query<{ max_sequence: number | null }>(
          `SELECT max(sequence) AS max_sequence FROM advance_installment WHERE advance_id = $1`,
          [id],
        )
        let nextSequence = (maxRows[0]?.max_sequence ?? 0) + 1

        for (let index = 0; index < plan.length; index += 1) {
          const row = plan[index]!
          const existing = unpaid[index]
          if (existing) {
            await tx.query(
              `UPDATE advance_installment SET due_period = $3, amount = $4::numeric
                WHERE advance_id = $1 AND sequence = $2`,
              [id, existing.sequence, row.due_period, row.amount],
            )
          } else {
            await tx.query(
              `INSERT INTO advance_installment
                 (advance_id, legal_entity_id, sequence, due_period, amount)
               VALUES ($1, $2, $3, $4, $5::numeric)`,
              [id, advance.legal_entity_id, nextSequence, row.due_period, row.amount],
            )
            nextSequence += 1
          }
        }
        for (let index = plan.length; index < unpaid.length; index += 1) {
          await tx.query(
            `UPDATE advance_installment SET cancelled_at = now()
              WHERE advance_id = $1 AND sequence = $2`,
            [id, unpaid[index]!.sequence],
          )
        }

        // The advance row's own plan follows its schedule, so the next read (and a
        // later reschedule's default) sees the current month, mode and figure.
        await tx.query(
          `UPDATE advance
              SET first_due_period = $2, instalment_mode = $3,
                  instalment_count = $4, instalment_amount = $5::numeric
            WHERE id = $1`,
          [
            id,
            replan.first_due_period,
            replan.instalment_mode,
            replan.instalment_count,
            replan.instalment_amount,
          ],
        )

        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: advance.legal_entity_id,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'advance',
          entityId: id,
          action: 'update',
          before: {
            schedule: unpaid.map((row) => ({
              sequence: row.sequence,
              due_period: row.due_period,
              amount: row.amount,
            })),
          },
          after: {
            schedule: plan,
            first_due_period: replan.first_due_period,
            instalment_mode: replan.instalment_mode,
            instalment_count: replan.instalment_count,
            instalment_amount: replan.instalment_amount,
          },
          reason: input.note ?? null,
          reasonCodeId: input.reason_code_id ?? null,
          ip: ctx.ip ?? null,
          station: null,
          requestId: ctx.requestId,
        })

        const refreshed = await loadAdvance(tx, id, entityIdOf(ctx))
        return { advance: mapAdvanceRow(refreshed) }
      })
    },

    async installments(
      ctx: ScopeContext,
      advanceId: string,
      query: AdvanceInstallmentsQuery,
    ): Promise<AdvanceInstallmentsResponse> {
      const queryable = currentTx() ?? appPool()
      const found = scoped(
        { text: `SELECT id FROM advance WHERE id = $1`, values: [advanceId] },
        ctx,
        { legal_entity: 'legal_entity_id' },
      )
      const { rows: advances } = await queryable.query(found.text, found.values)
      if (!advances[0]) throw new Error(`advance ${advanceId} does not exist`)

      const rowsQuery = scoped(
        {
          // NOTE: no ORDER BY — `scoped()` appends its predicate at the END of the text, so
          // an ORDER BY here would swallow the scope clause into its expression. The outer
          // paged query applies the deterministic sequence order after the scope predicate.
          text: `SELECT ai.advance_id, ai.legal_entity_id, ai.sequence, trim(ai.due_period) AS due_period,
                        ai.amount::text AS amount, ai.posted_payslip_line_id, ai.migration_posted,
                        COALESCE((
                          SELECT jsonb_agg(jsonb_build_object(
                            'event_type', e.event_type,
                            'payroll_run_id', e.payroll_run_id,
                            'run_sequence', r.sequence,
                            'related_run_id', e.related_run_id,
                            'pay_cycle_id', e.pay_cycle_id,
                            'period_ref', trim(e.period_ref),
                            'target_period_ref', trim(e.target_period_ref),
                            'amount', e.amount::text,
                            'payslip_line_id', e.payslip_line_id,
                            'actor_id', e.actor_id,
                            'occurred_at', e.occurred_at
                          ) ORDER BY e.occurred_at, e.id)
                            FROM advance_instalment_allocation_event e
                            LEFT JOIN payroll_run r ON r.id = e.payroll_run_id
                           WHERE e.advance_id = ai.advance_id AND e.sequence = ai.sequence
                        ), '[]'::jsonb) AS recovery_events
                   FROM advance_installment ai
                  WHERE ai.advance_id = $1 AND ai.cancelled_at IS NULL`,
          values: [advanceId],
        },
        ctx,
        { legal_entity: 'ai.legal_entity_id' },
      )
      const result = await pagedList<AdvanceInstallmentsResponse['rows'][number], Record<string, never>>(
        queryable,
        {
          select: 'installments.*',
          from: '(' + rowsQuery.text + ') AS installments',
          values: rowsQuery.values,
          orderBy: ['sequence ASC'],
          mapRow: (raw) => mapInstallmentRow(raw as {
            advance_id: string
            legal_entity_id: string
            sequence: number
            due_period: string
            amount: string
            posted_payslip_line_id: string | null
            migration_posted: boolean
            recovery_events: AdvanceInstallmentRow['recovery_events']
          }),
          mapTotals: () => ({}),
          page: pageOf(query),
        },
      )
      return { advance_id: advanceId, ...result }
    },

    /**
     * P5-FIX-01 — `GET /advances?cycle=&person=` (PD-94): the scoped advance list, both
     * filters optional, ordered `created_at DESC, id`. `scoped()` appends its predicate at
     * the END of the text, so the ORDER BY is appended AFTER it, never before.
     */
    async list(ctx: ScopeContext, query: AdvanceListQuery): Promise<AdvanceListResponse> {
      const conditions: string[] = []
      const values: unknown[] = []
      values.push(ctx.principal.legalEntityId)
      conditions.push(`a.legal_entity_id = $${values.length}`)
      if (query.cycle !== undefined) {
        values.push(query.cycle)
        conditions.push(`a.pay_cycle_id = $${values.length}`)
      }
      if (query.person !== undefined) {
        values.push(query.person)
        conditions.push(`a.person_id = $${values.length}`)
      }
      // A read: an ex-employee's past advances stay listed for the site that employed
      // him (PD-776).
      const personScope = personInScopeClause(ctx, values, undefined, 'historical')
      if (personScope) conditions.push(personScope)
      const scopedQuery = scoped(
        {
          text: `SELECT ${ADVANCE_LIST_READ_COLUMNS}
                   FROM advance a
                   JOIN person p ON p.id = a.person_id
                   LEFT JOIN user_account reviewed ON reviewed.id = a.reviewed_by
                   LEFT JOIN user_account approved ON approved.id = a.approved_by${
            conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
          }`,
          values,
        },
        ctx,
        personScopeColumns(ctx),
      )
      const result = await pagedList<AdvanceListResponse['rows'][number], AdvanceListTotals>(appPool(), {
        select: 'advances.*',
        from: '(' + scopedQuery.text + ') AS advances',
        values: scopedQuery.values,
        orderBy: ['created_at DESC', 'id ASC'],
        aggregates: {
          by_status: "COALESCE((SELECT jsonb_object_agg(status, status_count) FROM (SELECT status, count(*)::int AS status_count FROM filtered GROUP BY status) status_totals), '{}'::jsonb)",
          outstanding_total: "to_char(COALESCE(sum(CASE WHEN status = 'disbursed' AND recovery_status NOT IN ('written_off', 'recovered') THEN COALESCE(approved_amount::numeric, requested_amount::numeric) - COALESCE((SELECT sum(ai.amount) FROM advance_installment ai WHERE ai.advance_id = filtered.id AND ai.legal_entity_id = filtered.legal_entity_id AND (ai.posted_payslip_line_id IS NOT NULL OR ai.migration_posted)), 0) ELSE 0 END), 0)::numeric(18,4), 'FM99999999999990.0000')",
        },
        mapRow: (raw) => {
          const row = raw as AdvanceDbRow & { recovered_amount: string; outstanding_amount: string }
          return {
            ...mapAdvanceRow(row),
            recovered_amount: Money.of(row.recovered_amount, 4).toString(),
            outstanding_amount: Money.of(row.outstanding_amount, 4).toString(),
          }
        },
        mapTotals: (raw) => ({
          by_status: raw.by_status && typeof raw.by_status === 'object'
            ? raw.by_status as AdvanceListTotals['by_status']
            : {},
          outstanding_total: String(raw.outstanding_total ?? '0.0000'),
        }),
        page: pageOf(query),
      })
      return result
    },

    async repaymentLines(
      input: PersonLevelPassInput,
      ctx: WriteContext,
    ): Promise<Array<EvaluatedLine & { advanceInstallmentIds: string[] }>> {
      const legalEntityId = (ctx as WriteContext & { legalEntityId?: string }).legalEntityId
      if (!legalEntityId) throw new Error('repaymentLines requires the payroll run legal entity')
      return inTransaction(async (tx) => {
        const runId = input.payrollRunId
        const payCycleId = input.slips.find((slip) => slip.payCycleId)?.payCycleId ?? null
        const primaryContractId = input.slips.find((slip) => slip.payslipId === input.primaryPayslipId)?.employmentContractId ?? null
        await ensureActor(tx, ctx.actorId, ctx.realm)
        const { rows: due } = await tx.query<{
          advance_id: string
          sequence: number
          due_period: string
          amount: string
          legal_entity_id: string
          recovery_status: string
          allocation_payroll_run_id: string | null
        }>(
          `SELECT ai.advance_id, ai.sequence, trim(ai.due_period) AS due_period,
                  ai.amount::text AS amount, a.legal_entity_id, a.recovery_status,
                  ai.allocation_payroll_run_id
             FROM advance_installment ai
             JOIN advance a ON a.id = ai.advance_id
             LEFT JOIN LATERAL (
               SELECT c.id
                 FROM pay_cycle c
                WHERE c.legal_entity_id = $3
                  AND c.kind = 'free_date'
                  AND c.status <> 'draft'
                  AND c.period_start <= (($2 || '-01')::date + interval '1 month - 1 day')::date
                  AND COALESCE(c.period_end,
                    (date_trunc('month', c.period_start)::date + interval '1 month - 1 day')::date
                  ) >= ($2 || '-01')::date
                  AND EXISTS (
                    WITH RECURSIVE participant_contracts AS (
                      SELECT ec.id, ARRAY[ec.id] AS path
                        FROM pay_cycle_participation pp
                        JOIN employment_contract ec
                          ON ec.id = pp.employment_contract_id
                         AND ec.legal_entity_id = pp.legal_entity_id
                       WHERE pp.pay_cycle_id = c.id
                         AND pp.legal_entity_id = c.legal_entity_id
                         AND pp.person_id = $1
                      UNION ALL
                      SELECT successor.id, participant_contracts.path || successor.id
                        FROM participant_contracts
                        JOIN employment_contract successor
                          ON successor.supersedes_contract_id = participant_contracts.id
                         AND successor.person_id = $1
                         AND successor.legal_entity_id = c.legal_entity_id
                         AND successor.effective_from <= COALESCE(c.period_end,
                           (date_trunc('month', c.period_start)::date + interval '1 month - 1 day')::date
                         )
                       WHERE NOT successor.id = ANY(participant_contracts.path)
                    )
                    SELECT 1
                      FROM participant_contracts pc
                      JOIN employment_contract ec ON ec.id = pc.id
                     WHERE pc.id = $6
                       AND ec.effective_from <= (($2 || '-01')::date + interval '1 month - 1 day')::date
                       AND (ec.effective_to IS NULL OR ec.effective_to > ($2 || '-01')::date)
                  )
                ORDER BY c.period_start ASC, c.id ASC
                LIMIT 1
              ) owner ON TRUE
            WHERE a.person_id = $1
              AND a.legal_entity_id = $3
              AND ai.legal_entity_id = $3
              AND a.status = 'disbursed'
              AND ai.posted_payslip_line_id IS NULL
              AND NOT ai.migration_posted
              AND ai.cancelled_at IS NULL
              AND ai.due_period <= $2
              AND (ai.allocation_payroll_run_id IS NULL OR (
                ai.allocation_payroll_run_id = $4
                AND ai.allocation_period_ref = $2
              ))
              AND ((owner.id IS NULL AND $5::text IS NULL) OR owner.id = $5)
            ORDER BY ai.due_period, ai.advance_id, ai.sequence
            FOR UPDATE OF ai SKIP LOCKED`,
          [input.personId, input.yearMonth, legalEntityId, runId, payCycleId, primaryContractId],
        )
        if (due.length === 0) return []

        // A non-primary pass reserves the person-month ledger for the primary slip's run,
        // but cannot own this allocation: that later pass is the one that can persist a line.
        if (input.primaryPayslipId === null) {
          await reserveAdvanceRepayment(tx, input, legalEntityId)
          return []
        }

        // Allocation is a persistent claim. It is written before pricing so a concurrent
        // monthly/cycle run cannot observe the same installment as available.
        for (const installment of due) {
          if (installment.allocation_payroll_run_id !== null) continue
          const { rows: claimed } = await tx.query<{ advance_id: string }>(
            `UPDATE advance_installment
                SET allocation_payroll_run_id = $4,
                    allocation_period_ref = $5,
                    allocation_pay_cycle_id = $6
              WHERE advance_id = $1 AND sequence = $2 AND legal_entity_id = $3
                AND allocation_payroll_run_id IS NULL
                AND posted_payslip_line_id IS NULL AND NOT migration_posted
              RETURNING advance_id`,
            [installment.advance_id, installment.sequence, legalEntityId, runId, input.yearMonth, payCycleId],
          )
          if (claimed.length === 1) {
            await tx.query(
              `INSERT INTO advance_instalment_allocation_event
                 (id, legal_entity_id, advance_id, sequence, event_type, payroll_run_id,
                  pay_cycle_id, period_ref, amount, actor_id)
               VALUES ($1, $2, $3, $4, 'allocation', $5, $6, $7, $8::numeric, $9)`,
              [ulid(), legalEntityId, installment.advance_id, installment.sequence, runId,
                payCycleId, input.yearMonth, installment.amount, ctx.actorId],
            )
          }
        }

        const net = netSoFarOf(input.slips)
        const sumDue = Money.sum(
          due.map((instalment) => Money.of(instalment.amount, 4)),
          4,
        )

        // BR-12: only WHOLE instalments can be marked POSTED, so the repayment is the
        // largest covered PREFIX in due order — never a partial that would leave the
        // balance and the withheld amount disagreeing.
        const selected: typeof due = []
        let repayment = Money.zero(4)
        for (const instalment of due) {
          const next = repayment.add(Money.of(instalment.amount, 4))
          if (next.cmp(net) > 0) break
          selected.push(instalment)
          repayment = next
        }

        // INV-20 / PD-388: reserve or re-own the person-month ledger row. When the primary
        // slip is not in this run the deduction is RESERVED and nothing posts here; the
        // primary's run posts it. When it is, the row is this run's (a later version of the
        // primary's period re-owns and re-posts) and the line may post.
        const deferred = sumDue.sub(repayment)
        if (deferred.cmp(Money.zero(4)) > 0) {
          const targetPeriod = nextYearMonth(input.yearMonth)
          for (const installment of due.slice(selected.length)) {
            await tx.query(
              `UPDATE advance_installment
                  SET due_period = $4,
                      allocation_payroll_run_id = NULL,
                      allocation_period_ref = NULL,
                      allocation_pay_cycle_id = NULL
                WHERE advance_id = $1 AND sequence = $2 AND legal_entity_id = $3
                  AND allocation_payroll_run_id = $5 AND posted_payslip_line_id IS NULL`,
              [installment.advance_id, installment.sequence, legalEntityId, targetPeriod, runId],
            )
            await tx.query(
              `INSERT INTO advance_instalment_allocation_event
                 (id, legal_entity_id, advance_id, sequence, event_type, payroll_run_id,
                  pay_cycle_id, period_ref, target_period_ref, amount, actor_id)
               VALUES ($1, $2, $3, $4, 'carried_forward', $5, $6, $7, $8, $9::numeric, $10)`,
              [ulid(), legalEntityId, installment.advance_id, installment.sequence, runId,
                payCycleId, input.yearMonth, targetPeriod, installment.amount, ctx.actorId],
            )
            await tx.query(
              `INSERT INTO advance_instalment_allocation_event
                 (id, legal_entity_id, advance_id, sequence, event_type, payroll_run_id,
                  pay_cycle_id, period_ref, amount, actor_id)
               VALUES ($1, $2, $3, $4, 'released', $5, $6, $7, $8::numeric, $9)`,
              [ulid(), legalEntityId, installment.advance_id, installment.sequence, runId,
                payCycleId, input.yearMonth, installment.amount, ctx.actorId],
            )
          }
        }
        if (selected.length === 0) return []
        await reserveAdvanceRepayment(tx, input, legalEntityId)

        if (due.some((instalment) => instalment.recovery_status === 'in_recovery')) {
          await closeRecoveriesOnReentry(tx, input.personId, ctx)
        }

        const steps: ResolutionTraceStep[] = [
          {
            kind: 'input',
            label: 'due_installments',
            value: String(due.length),
            from:
              `advance_installment with due_period <= ${input.yearMonth} and ` +
              'posted_payslip_line_id IS NULL AND NOT migration_posted, in due order (BR-12)',
            unit: 'count',
          },
          {
            kind: 'formula',
            label: 'sum_due',
            expr: due.map((instalment) => instalment.amount).join(' + '),
            value: traceMoney(sumDue),
            from: `Σ instalments due by ${input.yearMonth}`,
            unit: 'money',
          },
          {
            kind: 'input',
            label: 'net_so_far',
            value: traceMoney(net),
            from: 'Σ person-level net before advances (PersonLevelPassInput.slips[].netSoFar)',
            unit: 'money',
          },
          {
            kind: 'formula',
            label: 'repayment',
            expr: `min(Σ due, net so far) over whole instalments = ${traceMoney(repayment)}`,
            value: traceMoney(repayment),
            from: 'spec §2.12 repayment = MIN(instalment due, person summed net before advance)',
            unit: 'money',
          },
        ]
        if (deferred.cmp(Money.zero(4)) > 0) {
          // BR-9e: the shortfall is deferred with a stated reason, never an unexplained cut.
          steps.push({
            kind: 'formula',
            label: 'deferred',
            value: traceMoney(deferred),
            from:
              'BR-9e: the net so far cannot cover the remaining instalments; they stay ' +
              'unposted and are due next period',
            unit: 'money',
          })
        }
        steps.push({
          kind: 'rounding',
          label: 'line_amount',
          value: traceMoney(repayment),
          from: 'INV-6: the line truncates to its NUMERIC(18,4) scale — toward zero, never rounding',
          unit: 'money',
        })

        return [
          {
            lineType: 'advance_repayment',
            hourClass: null,
            quantitySeconds: null,
            quantity: null,
            unitRate: null,
            exactAmount: repayment.toString(),
            ruleId: null,
            sequence: 1,
            trace: steps,
            advanceInstallmentIds: selected.map((instalment) =>
              encodeInstalmentId(instalment.advance_id, instalment.sequence),
            ),
          },
        ]
      })
    },

    async markPosted(
      rows: Array<{ advanceInstallmentIds: string[]; payslipLineId: string }>,
      ctx: WriteContext,
    ): Promise<void> {
      if (rows.length === 0) return
      const legalEntityId = (ctx as WriteContext & { legalEntityId?: string }).legalEntityId
      if (!legalEntityId) throw new Error('markPosted requires the payroll run legal entity')
      const contextPayrollRunId = (ctx as WriteContext & { payrollRunId?: string }).payrollRunId
      await inTransaction(async (tx) => {
        await ensureActor(tx, ctx.actorId, ctx.realm)
        const advanceIds = new Set<string>()
        for (const row of rows) {
          const { rows: lineRuns } = await tx.query<{ payroll_run_id: string }>(
            `SELECT p.payroll_run_id
               FROM payslip_line pl JOIN payslip p ON p.id = pl.payslip_id
              WHERE pl.id = $1 AND p.legal_entity_id = $2`,
            [row.payslipLineId, legalEntityId],
          )
          const payrollRunId = lineRuns[0]?.payroll_run_id
          if (!payrollRunId || (contextPayrollRunId && contextPayrollRunId !== payrollRunId)) {
            throw new Error('markPosted payslip line does not belong to the payroll run legal entity/context')
          }
          for (const encoded of row.advanceInstallmentIds) {
            const { advanceId, sequence } = decodeInstalmentId(encoded)
            advanceIds.add(advanceId)
            const { rows: posted } = await tx.query<{
              allocation_period_ref: string
              allocation_pay_cycle_id: string | null
              amount: string
            }>(
              `UPDATE advance_installment
                  SET posted_payslip_line_id = $3
                WHERE advance_id = $1 AND sequence = $2
                  AND legal_entity_id = $4
                  AND allocation_payroll_run_id = $5
                  AND posted_payslip_line_id IS NULL AND NOT migration_posted
                RETURNING allocation_period_ref, allocation_pay_cycle_id, amount::text AS amount`,
              [advanceId, sequence, row.payslipLineId, legalEntityId, payrollRunId],
            )
            if (!posted[0]) {
              const { rows: migrationMarker } = await tx.query<{ migration_posted: boolean }>(
                `SELECT migration_posted FROM advance_installment
                  WHERE advance_id = $1 AND sequence = $2 AND legal_entity_id = $3`,
                [advanceId, sequence, legalEntityId],
              )
              if (migrationMarker[0]?.migration_posted) continue
              throw new Error(`advance installment ${advanceId}/${sequence} is not allocated to payroll run ${payrollRunId}`)
            }
            await tx.query(
              `INSERT INTO advance_instalment_allocation_event
                 (id, legal_entity_id, advance_id, sequence, event_type, payroll_run_id,
                  pay_cycle_id, period_ref, amount, payslip_line_id, actor_id)
               VALUES ($1, $2, $3, $4, 'recovered', $5, $6, $7, $8::numeric, $9, $10)`,
              [ulid(), legalEntityId, advanceId, sequence, payrollRunId,
                posted[0].allocation_pay_cycle_id, posted[0].allocation_period_ref,
                posted[0].amount, row.payslipLineId, ctx.actorId],
            )
          }
        }
        // BR-12 / §2.12: an advance whose instalments are ALL posted is completed.
        for (const advanceId of advanceIds) {
          await tx.query(
            `UPDATE advance a
              SET status = 'completed'
              WHERE a.id = $1 AND a.status = 'disbursed'
                AND a.legal_entity_id = $2
                AND NOT EXISTS (
                  SELECT 1 FROM advance_installment ai
                   WHERE ai.advance_id = a.id AND ai.legal_entity_id = a.legal_entity_id
                     AND ai.posted_payslip_line_id IS NULL AND NOT ai.migration_posted
                     AND ai.cancelled_at IS NULL)`,
            [advanceId, legalEntityId],
          )
        }
      })
    },
  }
}

function nextYearMonth(value: string): string {
  const [rawYear, rawMonth] = value.split('-')
  const year = Number(rawYear)
  const month = Number(rawMonth)
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`invalid advance allocation period ${value}`)
  }
  return month === 12
    ? `${String(year + 1).padStart(4, '0')}-01`
    : `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}`
}

/** The INV-20 ledger row, mirroring `tax/calculator.ts`'s `reserveIncomeTax` (PD-388). */
async function reserveAdvanceRepayment(
  tx: Pick<Tx, 'query'>,
  input: PersonLevelPassInput,
  legalEntityId: string,
): Promise<boolean> {
  if (input.primaryPayslipId !== null) {
    await tx.query(
      `INSERT INTO person_month_deduction
         (id, legal_entity_id, person_id, year_month, line_type, payroll_run_id, status, reserved_at)
       VALUES ($1, $2, $3, $4, 'advance_repayment', $5,
               'reserved', now())
       ON CONFLICT ON CONSTRAINT person_month_deduction_one_per_person_month_type DO UPDATE
         SET payroll_run_id = EXCLUDED.payroll_run_id,
             status = 'reserved', reserved_at = now(),
             payslip_line_id = NULL, posted_at = NULL`,
      [ulid(), legalEntityId, input.personId, input.yearMonth, input.payrollRunId],
    )
    return true
  }
  await tx.query(
    `INSERT INTO person_month_deduction
       (id, legal_entity_id, person_id, year_month, line_type, payroll_run_id, status, reserved_at)
     VALUES ($1, $2, $3, $4, 'advance_repayment', $5,
             'reserved', now())
     ON CONFLICT ON CONSTRAINT person_month_deduction_one_per_person_month_type DO NOTHING`,
    [ulid(), legalEntityId, input.personId, input.yearMonth, input.payrollRunId],
  )
  return false
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === '23505' &&
    (error as { constraint?: string }).constraint === constraint
  )
}

/**
 * Gap E2E-R02-007 — validate an instalment plan before it is stored: the arithmetic must
 * be fundable (`buildAdvanceSchedule` throws on a non-fundable split) and none of the
 * months it lands in may be closed or proposed. A 422, never a 500, so the P-6 modal can
 * surface the field.
 */
async function assertPlanMonthsOpen(
  tx: Pick<Tx, 'query'>,
  legalEntityId: string | null,
  amount: string,
  plan: AdvanceSchedulePlan,
): Promise<void> {
  let months: string[]
  try {
    months = buildAdvanceSchedule({ amount, ...plan }).map((row) => row.due_period)
  } catch (error) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'جدول الأقساط غير صالح — تحقق من المبلغ وطريقة الجدولة وأول شهر استقطاع',
      messageEn: `invalid instalment plan: ${(error as Error).message}`,
      details: { fields: [{ path: 'first_due_period', code: 'custom' }] },
    })
  }
  const closed = await closedOrProposedMonths(tx, legalEntityId, months)
  if (closed.length > 0) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: `شهر استقطاع مقفل أو مقترح للإقفال: ${closed.join('، ')} — اختر شهراً مفتوحاً`,
      messageEn: `the plan falls in closed/proposed months: ${closed.join(', ')}`,
      details: {
        fields: [{ path: 'first_due_period', code: 'custom', message_ar: closed[0] }],
        months: closed,
      },
    })
  }
}

/** A stored schedule plan: first month + mode + exactly that mode's figure. */
type AdvanceSchedulePlan = {
  first_due_period: string
  instalment_mode: 'count' | 'amount'
  instalment_count: number | null
  instalment_amount: string | null
}

/**
 * Normalise what `POST /advances` received into a plan, or null when it carries none.
 * A plan is all-or-nothing AND consistent (first month + mode + that mode's figure); a
 * half-plan or a count-and-amount together is a 422, never a silently-repaired row.
 */
function normalizePlan(input: {
  first_due_period: string | null
  instalment_mode: string | null
  instalment_count: number | null
  instalment_amount: string | null
}): AdvanceSchedulePlan | null {
  const { first_due_period, instalment_mode, instalment_count, instalment_amount } = input
  const anyField =
    first_due_period !== null ||
    instalment_mode !== null ||
    instalment_count !== null ||
    instalment_amount !== null
  if (!anyField) return null
  const consistent =
    (instalment_mode === 'count' &&
      first_due_period !== null &&
      instalment_count !== null &&
      instalment_amount === null) ||
    (instalment_mode === 'amount' &&
      first_due_period !== null &&
      instalment_amount !== null &&
      instalment_count === null)
  if (!consistent) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr:
        'جدول الأقساط غير مكتمل — حدّد أول شهر استقطاع وطريقة الجدولة (عدد الأقساط أو مبلغ القسط)',
      messageEn:
        'an instalment plan needs first_due_period and exactly one of instalment_count / instalment_amount',
      details: { fields: [{ path: 'first_due_period', code: 'custom' }] },
    })
  }
  return {
    first_due_period,
    instalment_mode,
    instalment_count: instalment_mode === 'count' ? instalment_count : null,
    instalment_amount: instalment_mode === 'amount' ? instalment_amount : null,
  }
}

/**
 * The plan an `advance` row stores, or null for a legacy/default advance (one instalment
 * on the disbursement month). Only called once the row is known to be disbursable.
 */
function planFromAdvance(
  advance: Pick<
    AdvanceDbRow,
    'first_due_period' | 'instalment_mode' | 'instalment_count' | 'instalment_amount'
  >,
): AdvanceSchedulePlan | null {
  if (advance.first_due_period === null || advance.instalment_mode === null) return null
  if (advance.instalment_mode === 'amount' && advance.instalment_amount !== null) {
    return {
      first_due_period: advance.first_due_period,
      instalment_mode: 'amount',
      instalment_count: null,
      instalment_amount: advance.instalment_amount,
    }
  }
  if (advance.instalment_mode === 'count' && advance.instalment_count !== null) {
    return {
      first_due_period: advance.first_due_period,
      instalment_mode: 'count',
      instalment_count: advance.instalment_count,
      instalment_amount: null,
    }
  }
  return null
}
