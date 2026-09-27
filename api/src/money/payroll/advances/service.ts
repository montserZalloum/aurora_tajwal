import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  Money,
  voucherAdvanceSchema,
  type AdvanceInstallmentInput,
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
  type ResolutionTraceStep,
  type ReviewAdvanceInput,
  type VoucherAdvanceInput,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { scoped } from '../../../kernel/iam/index.js'
import { personInScopeClause, personScopeColumns } from '../../../kernel/identity/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { currentTx, inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { AdvanceService, EvaluatedLine, PersonLevelPassInput } from '../index.js'
import {
  ADVANCE_COLUMNS,
  ADVANCE_READ_COLUMNS,
  advanceAmountOf,
  ammanMonthOf,
  closeRecoveriesOnReentry,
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

        const id = ulid()
        const { rows } = await tx.query<AdvanceDbRow>(
          `INSERT INTO advance
             (id, legal_entity_id, person_id, requested_amount, pay_cycle_id, request_window_id,
              statement_ref, status)
           VALUES ($1, COALESCE($2::text, default_legal_entity_id()), $3, $4::numeric, $5, $6, $7,
                   'requested')
           RETURNING ${ADVANCE_COLUMNS}`,
          [
            id,
            entityIdOf(ctx),
            input.person_id,
            input.requested_amount,
            input.pay_cycle_id,
            input.request_window_id,
            input.statement_ref,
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

        const { rows } = await tx.query<AdvanceDbRow>(
          `UPDATE advance
              SET channel = $3, disbursed_at = COALESCE($4::timestamptz, now()), status = 'disbursed'
            WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())
            RETURNING ${ADVANCE_COLUMNS}`,
          [id, entityIdOf(ctx), input.channel, input.disbursed_at ?? null],
        )

        const approved = advanceAmountOf(advance)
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
          const month = await ammanMonthOf(tx, input.disbursed_at ?? null)
          await tx.query(
            `INSERT INTO advance_installment
               (advance_id, legal_entity_id, sequence, due_period, amount)
             VALUES ($1, $2, 1, $3, $4::numeric)`,
            [id, advance.legal_entity_id, month, approved.toString()],
          )
        }
        return { advance: mapAdvanceRow(rows[0]!) }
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
          text: `SELECT ai.advance_id, ai.legal_entity_id, ai.sequence, ai.due_period,
                        ai.amount::text AS amount, ai.posted_payslip_line_id, ai.migration_posted
                   FROM advance_installment ai
                  WHERE ai.advance_id = $1`,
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
      const personScope = personInScopeClause(ctx, values)
      if (personScope) conditions.push(personScope)
      const scopedQuery = scoped(
        {
          text: `SELECT ${ADVANCE_READ_COLUMNS}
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
        mapRow: (raw) => mapAdvanceRow(raw as AdvanceDbRow),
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
        const { rows: due } = await tx.query<{
          advance_id: string
          sequence: number
          due_period: string
          amount: string
          legal_entity_id: string
          recovery_status: string
        }>(
          `SELECT ai.advance_id, ai.sequence, ai.due_period, ai.amount::text AS amount,
                  a.legal_entity_id, a.recovery_status
             FROM advance_installment ai
             JOIN advance a ON a.id = ai.advance_id
            WHERE a.person_id = $1
              AND a.legal_entity_id = $3
              AND ai.legal_entity_id = $3
              AND a.status = 'disbursed'
              AND ai.posted_payslip_line_id IS NULL
              AND NOT ai.migration_posted
              AND ai.due_period <= $2
            ORDER BY ai.due_period, ai.advance_id, ai.sequence`,
          [input.personId, input.yearMonth, legalEntityId],
        )
        if (due.length === 0) return []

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
        if (selected.length === 0) return []
        await reserveAdvanceRepayment(tx, input, legalEntityId)
        if (input.primaryPayslipId === null) return []

        if (due.some((instalment) => instalment.recovery_status === 'in_recovery')) {
          await closeRecoveriesOnReentry(tx, input.personId, ctx)
        }

        const deferred = sumDue.sub(repayment)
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
      await inTransaction(async (tx) => {
        const advanceIds = new Set<string>()
        for (const row of rows) {
          for (const encoded of row.advanceInstallmentIds) {
            const { advanceId, sequence } = decodeInstalmentId(encoded)
            advanceIds.add(advanceId)
            await tx.query(
              `UPDATE advance_installment
                  SET posted_payslip_line_id = $3
                WHERE advance_id = $1 AND sequence = $2
                  AND legal_entity_id = $4
                  AND posted_payslip_line_id IS NULL AND NOT migration_posted`,
              [advanceId, sequence, row.payslipLineId, legalEntityId],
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
                     AND ai.posted_payslip_line_id IS NULL AND NOT ai.migration_posted)`,
            [advanceId, legalEntityId],
          )
        }
      })
    },
  }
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
