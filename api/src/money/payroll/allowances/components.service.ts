import { payrollVersionKey, payrollVersionOrder } from '../version-order.js'
import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  Dec,
  DomainError,
  PeriodClosed,
  SameActor,
  createSettlementComponentInputSchema,
  updateSettlementComponentInputSchema,
  settlementComponentDecisionSchema,
  type ResolutionTraceStep,
  type SettlementComponentRow,
  type SettlementComponentListTotals,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { rederiveSlipTotals } from '../slip-totals.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { createTraceStore } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { today } from '../../../platform/time.js'
import type { SettlementComponentService } from '../index.js'

/**
 * P5-T09 — فروقات as typed, signed `settlement_component` lines (spec §2.13, §4;
 * FR-PAY-8, PRD §5.5.7).
 *
 * G-19: POST proposes a general employee adjustment; its initial monetary effect is
 * zero. PUT proposes an edit while preserving the last approved effect. A different
 * actor approves through the existing payroll.override.approve permission / SameActor
 * pattern. Approval re-derives totals and supersedes downstream settlement assembly.
 * Cancellation leaves a zero-effect tombstone and uses the existing audit verb `void`.
 * Every transition records actor, reason and before/after in the same transaction.
 *
 * The A-6 category is an id with a sign; amount and target period are validated. New
 * versions carry both approved effects and pending proposals with their maker/checker
 * identity, without mutating the historical lines. Only the latest computed slip is
 * writable, outside an active computation and before close; frozen history remains
 * immutable (PD-374). Later-period corrections use a new proposal on an open slip.
 *
 * TENANCY. A `WriteContext` (`platform/db/repository.ts`) carries no legal entity; the
 * controller passes one OPTIONALLY (the `QueueWriteContext` precedent), and every read
 * that addresses a row by id is scoped by it through `scoped()`. A hand-built context
 * without one — the in-process service gate spec — reads unscoped, which is what that
 * spec's own fixture world is.
 */

export type SettlementComponentWriteContext = WriteContext & { legalEntityId?: string }

/** The categories whose lines DEDUCT from the slip's gross (everything else earns). */

function validationError(message: string, details: Record<string, unknown>): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'فشل التحقق من بيانات التعديل المالي',
    messageEn: message,
    details,
  })
}

function transmittedDifferenceLinkConflict(differenceId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'هذا الفرق مرتبط ببند فروقات آخر أو استُبدل بفرق أحدث',
    messageEn: 'this transmitted difference is already linked or was superseded',
    details: { reason: 'payroll_transmitted_difference_link_conflict', id: differenceId },
  })
}

async function mapTransmittedDifferenceLinkConflict<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    const databaseError = error as { code?: unknown; constraint?: unknown }
    if (databaseError.code === '23505' && databaseError.constraint === 'payslip_line_one_transmitted_difference_link') {
      throw transmittedDifferenceLinkConflict('linked-row')
    }
    throw error
  }
}

/** PD-374: a frozen run is immutable. 409, the same answer the trigger gives (P5004). */
function frozenRunError(payslipId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'تشغيل الرواتب المجمّد غير قابل للتعديل — التصحيح عبر فروقات في فترة لاحقة',
    messageEn:
      `payslip ${payslipId} belongs to a frozen payroll_run; a settled line is corrected ` +
      'through a settlement component in a later period, never edited (PD-374)',
    details: { payslip_id: payslipId },
  })
}

/** The line is not a `settlement_component` — PUT edits nothing else (spec §2.13). */
function notAComponentError(lineId: string, lineType: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'لا يمكن تعديل هذا النوع من البنود — المخالصة تقبل بند المخالصة فقط',
    messageEn: `payslip_line ${lineId} is ${lineType}, not a settlement_component`,
    details: { payslip_line_id: lineId, line_type: lineType },
  })
}

function scopeContext(entityId: string, ctx: WriteContext): ScopeContext {
  return {
    principal: {
      userAccountId: ctx.actorId,
      realm: ctx.realm,
      roles: [],
      permissions: [],
      legalEntityId: entityId,
    },
    scopes: [{ kind: 'legal_entity', ref: entityId }],
    asOf: today(),
  }
}

type PayslipRow = {
  id: string
  legal_entity_id: string
  person_id: string
  payroll_run_id: string
  period_ref: string
  employment_contract_id: string
  frozen: boolean
  accounting_period_id: string | null
  pay_cycle_id: string | null
}

async function loadPayslip(
  q: Tx,
  payslipId: string,
  legalEntityId: string | undefined,
  ctx: WriteContext,
): Promise<PayslipRow | undefined> {
  const base = {
    text: `SELECT p.id, p.legal_entity_id, p.person_id, p.payroll_run_id, p.period_ref,
                  p.employment_contract_id, r.frozen, r.accounting_period_id, r.pay_cycle_id
             FROM payslip p
             JOIN payroll_run r ON r.id = p.payroll_run_id
            WHERE p.id = $1`,
    values: [payslipId] as unknown[],
  }
  const query =
    legalEntityId === undefined
      ? base
      : scoped(base, scopeContext(legalEntityId, ctx), { legal_entity: 'p.legal_entity_id' })
  const found = await q.query<PayslipRow>(query.text, query.values)
  const slip = found.rows[0]
  if (!slip) return undefined
  // Close/start take the scope lock first. Keep that order before locking the run/slip.
  await assertPeriodOpen(q, slip)
  const { rows } = await q.query<PayslipRow>(`${query.text} FOR UPDATE OF r, p`, query.values)
  return rows[0]
}

async function assertPeriodOpen(q: Tx, slip: PayslipRow): Promise<void> {
  if (slip.pay_cycle_id) await q.query('SELECT id FROM pay_cycle WHERE id=$1 FOR UPDATE', [slip.pay_cycle_id])
  const { rows } = await q.query<{ id: string; year_month: string; status: string }>(
    `SELECT ap.id, ap.year_month, ap.status FROM accounting_period ap
      WHERE ap.id = $1 OR ($1::text IS NULL AND ap.year_month = $2
        AND ap.department_id = (SELECT department_id FROM employment_contract WHERE id=$3))
      FOR UPDATE OF ap`,
    [slip.accounting_period_id, slip.period_ref, slip.employment_contract_id],
  )
  const period = rows[0]
  if (period && ['closed', 'proposed'].includes(period.status)) {
    throw new PeriodClosed({ periodId: period.id, yearMonth: period.year_month, status: period.status })
  }
}

/**
 * The line's trace records the target period and the reason — the two halves of a فروقات
 * that have no column of their own (§2.13). `resolution_trace` requires a rule set
 * (0006), so the trace is written against the active system set when one exists; a
 * database with no active set (the in-process route probes) simply records none.
 */
async function recordComponentTrace(
  q: Tx,
  args: {
    lineId: string
    payslipId: string
    categoryId: string
    amount: string
    targetPeriod: string
    reason: string
  },
): Promise<string | null> {
  const { rows } = await q.query<{ id: string; version: number }>(
    `SELECT id, version FROM rule_set WHERE status = 'active' ORDER BY version DESC LIMIT 1`,
  )
  const set = rows[0]
  if (!set) return null
  const steps: ResolutionTraceStep[] = [
    {
      kind: 'input',
      label: 'target_period',
      value: args.targetPeriod,
      from: `settlement_component ${args.lineId}`,
    },
    {
      kind: 'input',
      label: 'reason',
      value: args.reason,
      from: 'the فروقات request (spec §2.13: a target period and a reason)',
    },
    {
      kind: 'parameter',
      label: 'settlement_category',
      value: args.categoryId,
      from: 'A-6 settlement_category lookup (0102) — never free text',
    },
    {
      kind: 'formula',
      label: 'amount',
      value: args.amount,
      from: 'FR-PAY-8: typed, signed فروقات — the amount is the body’s own sign',
      unit: 'money',
    },
  ]
  return createTraceStore().record({
    subject: { payslip_line: args.lineId, payslip_id: args.payslipId },
    producedValue: {
      amount: args.amount,
      settlement_category_id: args.categoryId,
      target_period: args.targetPeriod,
    },
    steps,
    ruleSetId: set.id,
    ruleSetVersion: set.version,
  })
}

/** Re-derives the slip's totals from its payable lines (T13 re-assembles the settlement). */
/** PD-397: the slip's totals under the ONE shared rule (`slip-totals.ts`). */
async function rederiveTotals(q: Tx, payslipId: string): Promise<void> {
  await rederiveSlipTotals(q, payslipId)
}

/** A settled/assembled settlement is superseded so T13 re-assembles (never a delete). */
async function supersedeSettlement(q: Tx, payslipId: string): Promise<void> {
  const { rows } = await q.query<{ payslip_ids: string[] }>(
    `UPDATE settlement SET status = 'superseded'
      WHERE $1 = ANY(payslip_ids) AND status <> 'superseded'
      RETURNING payslip_ids`,
    [payslipId],
  )
  // P5-FIX-09: the superseded settlement's slips return to `computed` (status only) so
  // the month re-assembles with the component in it (spec §2.17, PD-374).
  const payslipIds = rows.flatMap((row) => row.payslip_ids ?? [])
  if (payslipIds.length > 0) {
    await q.query(
      `UPDATE payslip SET status = 'computed' WHERE id = ANY($1::text[]) AND status = 'settled'`,
      [payslipIds],
    )
  }
}

/**
 * P5-FIX-02(b): a فروقات line that names a `suspense_balance_id` clears that balance in
 * the SAME transaction as the line. This is the human P-7 half of runbook 4's recall:
 * the recall parks the money in a visible suspense row and writes no component (PD-379);
 * the operator's signed, categorised line is what closes it. `cleared_to_ref` is the new
 * `payslip_line` id, so the balance names the line that settled it.
 *
 * The refusals: a balance already cleared or belonging to a DIFFERENT person than the
 * payslip is a 409 with a code (CONVENTIONS §4); a balance outside the caller's legal
 * entity is the same does-not-exist a missing id is — 404 at the route, never a 403.
 */
async function clearSuspenseBalance(
  q: Tx,
  balanceId: string,
  slip: PayslipRow,
  lineId: string,
  legalEntityId: string | undefined,
  ctx: WriteContext,
  clear = true,
): Promise<void> {
  const base = {
    text: `SELECT id, person_id, cleared_at FROM suspense_balance WHERE id = $1`,
    values: [balanceId] as unknown[],
  }
  const query =
    legalEntityId === undefined
      ? base
      : scoped(base, scopeContext(legalEntityId, ctx), { legal_entity: 'legal_entity_id' })
  const { rows } = await q.query<{ id: string; person_id: string; cleared_at: Date | null }>(
    `${query.text} FOR UPDATE`,
    query.values,
  )
  const balance = rows[0]
  if (!balance) {
    // `notFoundOn404` reads the message: another entity's balance is a missing balance.
    throw new Error(`suspense_balance ${balanceId} does not exist`)
  }
  if (balance.cleared_at !== null) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'رصيد الأمانات مُقفَل مسبقاً — لا يُقفَل مرتين',
      messageEn: `suspense_balance ${balanceId} is already cleared; a balance is cleared once`,
      details: { suspense_balance_id: balanceId },
    })
  }
  if (balance.person_id !== slip.person_id) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'رصيد الأمانات يخص شخصاً آخر — لا يُقفَل على كشف مختلف',
      messageEn:
        `suspense_balance ${balanceId} belongs to person ${balance.person_id}, ` +
        `not the payslip's person ${slip.person_id}`,
      details: {
        suspense_balance_id: balanceId,
        balance_person_id: balance.person_id,
        payslip_person_id: slip.person_id,
      },
    })
  }
  if (!clear) return
  await q.query(
    `UPDATE suspense_balance
        SET cleared_at = now(), cleared_by = $2, cleared_to_ref = $3
      WHERE id = $1`,
    [balanceId, ctx.actorId, lineId],
  )
}

async function nextSequence(q: Tx, payslipId: string): Promise<number> {
  const { rows } = await q.query<{ next: number }>(
    'SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM payslip_line WHERE payslip_id = $1',
    [payslipId],
  )
  return rows[0]?.next ?? 1
}

/** A `payslip_line` joined to its payslip, rendered as the list's row (PD-94). */
function mapComponentListRow(row: Record<string, unknown>): SettlementComponentRow {
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    payslip_id: String(row['payslip_id']),
    line_type: row['line_type'] as SettlementComponentRow['line_type'],
    // This list is filtered to line_type = 'settlement_component' (never leave_pay).
    leave_type_id: null,
    unpaid_days: '0.00',
    description_ar: null,
    leave_request_id: null,
    hour_class: (row['hour_class'] ?? null) as SettlementComponentRow['hour_class'],
    quantity_seconds:
      row['quantity_seconds'] === null || row['quantity_seconds'] === undefined
        ? null
        : Number(row['quantity_seconds']),
    quantity: row['quantity'] === null || row['quantity'] === undefined ? null : String(row['quantity']),
    unit_rate: row['unit_rate'] === null || row['unit_rate'] === undefined ? null : String(row['unit_rate']),
    exact_amount: String(row['exact_amount']),
    amount: String(row['amount']),
    rule_id: (row['rule_id'] ?? null) as string | null,
    rule_set_id: (row['rule_set_id'] ?? null) as string | null,
    rule_set_version:
      row['rule_set_version'] === null || row['rule_set_version'] === undefined
        ? null
        : Number(row['rule_set_version']),
    trace_id: (row['trace_id'] ?? null) as string | null,
    is_override: Boolean(row['is_override']),
    override_id: (row['override_id'] ?? null) as string | null,
    override_reason_code_id: (row['override_reason_code_id'] ?? null) as string | null,
    override_actor_id: (row['override_actor_id'] ?? null) as string | null,
    settlement_category_id: (row['settlement_category_id'] ?? null) as string | null,
    transfer_id: (row['transfer_id'] ?? null) as string | null,
    attendance_record_id: (row['attendance_record_id'] ?? null) as string | null,
    payable: Boolean(row['payable']),
    source_status: (row['source_status'] ?? null) as SettlementComponentRow['source_status'],
    sequence: Number(row['sequence']),
    read_only: Boolean(row['read_only']),
    adjustment_id: (row['adjustment_id'] ?? null) as string | null,
    adjustment_status: (row['adjustment_status'] ?? null) as SettlementComponentRow['adjustment_status'],
    adjustment_request: (row['adjustment_request'] ?? null) as SettlementComponentRow['adjustment_request'],
    adjustment_proposed_by: (row['adjustment_proposed_by'] ?? null) as string | null,
    adjustment_approved_by: (row['adjustment_approved_by'] ?? null) as string | null,
    adjustment_reason: (row['adjustment_reason'] ?? null) as string | null,
    payroll_transmitted_difference_id: (row['payroll_transmitted_difference_id'] ?? null) as string | null,
    person_id: String(row['person_id']),
    period_ref: String(row['period_ref']).trim(),
  }
}

export function createSettlementComponentService(): SettlementComponentService {
  return {
    async list(ctx, query) {
      const conditions = [`pl.line_type = 'settlement_component'`]
      const values: unknown[] = []
      if (query.person !== undefined) {
        values.push(query.person)
        conditions.push(`p.person_id = $${values.length}`)
      }
      if (query.period !== undefined) {
        values.push(query.period)
        conditions.push(`p.period_ref = $${values.length}`)
      }
      const scopedQuery = scoped(
        {
          text: `SELECT pl.id, pl.legal_entity_id, pl.payslip_id, pl.line_type, pl.hour_class,
                        pl.quantity_seconds, pl.quantity::text AS quantity,
                        pl.unit_rate::text AS unit_rate, pl.exact_amount::text AS exact_amount,
                        pl.amount::text AS amount, pl.rule_id, pl.rule_set_id,
                        pl.rule_set_version, pl.trace_id, pl.is_override, pl.override_id,
                        pl.override_reason_code_id, pl.override_actor_id,
                        pl.settlement_category_id, pl.transfer_id, pl.attendance_record_id,
                        pl.payable, pl.source_status, pl.sequence, p.person_id, p.period_ref,
                        pl.adjustment_id, pl.adjustment_status, pl.adjustment_request,
                        pl.adjustment_proposed_by, pl.adjustment_approved_by, pl.adjustment_reason,
                        CASE WHEN pl.adjustment_status = 'cancelled' THEN NULL
                             ELSE pl.payroll_transmitted_difference_id END AS payroll_transmitted_difference_id,
                        (r.frozen OR EXISTS (
                          SELECT 1 FROM payroll_run newer JOIN payslip np ON np.payroll_run_id=newer.id
                           WHERE newer.accounting_period_id IS NOT DISTINCT FROM r.accounting_period_id
                             AND newer.pay_cycle_id IS NOT DISTINCT FROM r.pay_cycle_id
                             AND ${payrollVersionKey('newer')} > ${payrollVersionKey('r')}
                             AND newer.status IN ('completed','halted','frozen')
                             AND np.person_id=p.person_id AND np.employment_contract_id=p.employment_contract_id
                             AND np.period_ref=p.period_ref
                             AND EXISTS (SELECT 1 FROM payslip_line nl WHERE nl.payslip_id=np.id)
                        )) AS read_only
                   FROM payslip_line pl
                   JOIN payslip p ON p.id = pl.payslip_id
                   JOIN payroll_run r ON r.id = p.payroll_run_id
                  WHERE ${conditions.join(' AND ')}`,
          values,
        },
        ctx,
        { legal_entity: 'pl.legal_entity_id' },
      )
      const result = await pagedList<SettlementComponentRow, SettlementComponentListTotals>(appPool(), {
        select: 'components.*',
        from: '(' + scopedQuery.text + ') AS components',
        values: scopedQuery.values,
        orderBy: ['id DESC'],
        aggregates: {
          positive_count: "count(*) FILTER (WHERE (CASE WHEN adjustment_status='pending' THEN adjustment_request->>'amount' ELSE amount::text END)::numeric > 0)::int",
          negative_count: "count(*) FILTER (WHERE (CASE WHEN adjustment_status='pending' THEN adjustment_request->>'amount' ELSE amount::text END)::numeric < 0)::int",
        },
        mapRow: (raw) => mapComponentListRow(raw),
        mapTotals: (raw) => ({
          positive_count: Number(raw.positive_count ?? 0),
          negative_count: Number(raw.negative_count ?? 0),
        }),
        page: pageOf(query),
      })
      return result
    },

    async create(rawInput, ctx) {
      const input = parseInput(createSettlementComponentInputSchema, rawInput)
      const legalEntityId = (ctx as SettlementComponentWriteContext).legalEntityId
      return mapTransmittedDifferenceLinkConflict(() => inTransaction(async (tx) => {
        // The category FIRST: a free-text name is not a lookup id and is refused 422
        // before any payslip is looked at (the route spec pins the free-text answer).
        const category = await tx.query<{ id: string; sign: number }>(
          'SELECT id, sign FROM settlement_category WHERE id = $1',
          [input.settlement_category_id],
        )
        const sign = category.rows[0]?.sign
        if (sign === undefined) {
          throw validationError(
            `settlement_category_id ${JSON.stringify(input.settlement_category_id)} is not an ` +
              'A-6 settlement_category row',
            { settlement_category_id: input.settlement_category_id },
          )
        }
        const amount = new Dec(input.amount)
        if ((sign > 0 && amount.isNegative()) || (sign < 0 && amount.isPositive())) {
          throw validationError(
            `amount ${input.amount} contradicts the category sign ${sign} (a −1 category ` +
              'carries the observed clawback; a +1 category adds)',
            { settlement_category_id: input.settlement_category_id, sign, amount: input.amount },
          )
        }

        const slip = await loadPayslip(tx, input.payslip_id, legalEntityId, ctx)
        if (!slip) {
          throw new Error(`payslip ${input.payslip_id} does not exist`)
        }
        if (slip.frozen) throw frozenRunError(slip.id)
        await assertCurrentSlip(tx, slip)
        await validateProposal(tx, input, slip)
        if (input.payroll_transmitted_difference_id) {
          await assertTransmittedDifferenceLink(tx, input.payroll_transmitted_difference_id, input, slip)
        }

        const lineId = ulid()
        const sequence = await nextSequence(tx, slip.id)
        const traceId = await recordComponentTrace(tx, {
          lineId,
          payslipId: slip.id,
          categoryId: input.settlement_category_id,
          amount: input.amount,
          targetPeriod: input.target_period,
          reason: input.reason,
        })
        await tx.query(
          `INSERT INTO payslip_line
             (id, legal_entity_id, payslip_id, line_type, hour_class, quantity_seconds,
              quantity, unit_rate, exact_amount, amount, settlement_category_id, sequence,
              trace_id, leave_type_id, payable, adjustment_id, adjustment_status,
              adjustment_request, adjustment_proposed_by, adjustment_reason, adjustment_suspense_balance_id,
              payroll_transmitted_difference_id)
           VALUES ($1, $2, $3, 'settlement_component', NULL, NULL, $4::numeric, NULL,
                   ($5::numeric * 0), ($5::numeric * 0), $6, $7, $8, NULL, false, $1, 'pending', $9::jsonb, $10, $11, $12, $13)`,
          [
            lineId,
            slip.legal_entity_id,
            slip.id,
            '1.0000',
            input.amount,
            input.settlement_category_id,
            sequence,
            traceId,
            JSON.stringify({ settlement_category_id: input.settlement_category_id, amount: input.amount, target_period: input.target_period, reason: input.reason, ...(input.payroll_transmitted_difference_id ? { payroll_transmitted_difference_id: input.payroll_transmitted_difference_id } : {}) }),
            ctx.actorId,
            input.reason,
            input.suspense_balance_id ?? null,
            input.payroll_transmitted_difference_id ?? null,
          ],
        )

        if (input.suspense_balance_id) await clearSuspenseBalance(tx, input.suspense_balance_id, slip, lineId, legalEntityId, ctx, false)
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: slip.legal_entity_id,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'payslip_line',
          entityId: lineId,
          action: 'create',
          before: null,
          after: {
            id: lineId,
            payslip_id: slip.id,
            line_type: 'settlement_component',
            settlement_category_id: input.settlement_category_id,
            exact_amount: '0.0000',
            adjustment_status: 'pending',
            adjustment_request: { amount: input.amount, settlement_category_id: input.settlement_category_id, target_period: input.target_period, reason: input.reason },
            target_period: input.target_period,
            reason: input.reason,
            payroll_transmitted_difference_id: input.payroll_transmitted_difference_id ?? null,
          },
          reason: input.reason,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
        return { id: lineId }
      }))
    },

    async update(id, rawInput, ctx) {
      const input = parseInput(updateSettlementComponentInputSchema, rawInput)
      return mapTransmittedDifferenceLinkConflict(() => inTransaction(async (tx) => {
        const { line, slip } = await mutableComponent(tx, id, ctx)
        if (line.adjustment_status === 'cancelled') throw validationError('a cancelled adjustment cannot be edited', { id })
        await validateProposal(tx, input, slip)
        const differenceId = input.payroll_transmitted_difference_id ?? line.payroll_transmitted_difference_id
        if (line.payroll_transmitted_difference_id && input.payroll_transmitted_difference_id
          && line.payroll_transmitted_difference_id !== input.payroll_transmitted_difference_id) {
          throw validationError('a linked transmitted difference cannot be reassigned', { id })
        }
        if (differenceId) {
          await assertTransmittedDifferenceLink(tx, differenceId, { ...input, payroll_transmitted_difference_id: differenceId }, slip, line.id)
        }
        await tx.query(
          `UPDATE payslip_line SET adjustment_id = COALESCE(adjustment_id, id),
                  adjustment_status = 'pending', adjustment_request = $2::jsonb,
                  adjustment_proposed_by = $3, adjustment_approved_by = NULL,
                  payroll_transmitted_difference_id = COALESCE($5, payroll_transmitted_difference_id),
                  adjustment_reason = $4 WHERE id = $1`,
          [id, JSON.stringify({ ...input, ...(differenceId ? { payroll_transmitted_difference_id: differenceId } : {}) }), ctx.actorId, input.reason, differenceId ?? null],
        )
        await auditComponent(tx, id, 'update', line, input.reason, slip, ctx)
        return { id }
      }))
    },

    async approve(id, rawInput, ctx) {
      const input = parseInput(settlementComponentDecisionSchema, rawInput)
      return mapTransmittedDifferenceLinkConflict(() => inTransaction(async (tx) => {
        const { line, slip } = await mutableComponent(tx, id, ctx)
        if (line.adjustment_status !== 'pending' || !line.adjustment_request) {
          throw validationError('only a pending adjustment can be approved', { id })
        }
        if (line.adjustment_proposed_by === ctx.actorId) throw new SameActor({ subjectId: id, actorId: ctx.actorId })
        const request = parseInput(updateSettlementComponentInputSchema, line.adjustment_request)
        await validateProposal(tx, request, slip)
        const differenceId = request.payroll_transmitted_difference_id ?? line.payroll_transmitted_difference_id
        if (differenceId) {
          await assertTransmittedDifferenceLink(tx, differenceId, { ...request, payroll_transmitted_difference_id: differenceId }, slip, line.id)
        }
        const traceId = await recordComponentTrace(tx, { lineId: id, payslipId: slip.id, categoryId: request.settlement_category_id, amount: request.amount, targetPeriod: request.target_period, reason: request.reason })
        await tx.query(
          `UPDATE payslip_line SET exact_amount = $2::numeric, amount = $2::numeric,
                  settlement_category_id = $3, trace_id = $4, payable = true,
                  adjustment_status = 'approved', adjustment_approved_by = $5,
                  adjustment_reason = $6 WHERE id = $1`,
          [id, request.amount, request.settlement_category_id, traceId, ctx.actorId, request.reason],
        )
        if (line.adjustment_suspense_balance_id) {
          await clearSuspenseBalance(tx, line.adjustment_suspense_balance_id, slip, id, (ctx as SettlementComponentWriteContext).legalEntityId, ctx)
        }
        await rederiveTotals(tx, slip.id)
        await supersedeSettlement(tx, slip.id)
        await auditComponent(tx, id, 'approve', line, input.reason, slip, ctx)
        return { id }
      }))
    },

    async cancel(id, rawInput, ctx) {
      const input = parseInput(settlementComponentDecisionSchema, rawInput)
      return inTransaction(async (tx) => {
        const { line, slip } = await mutableComponent(tx, id, ctx)
        if (line.adjustment_status === 'cancelled') throw validationError('adjustment is already cancelled', { id })
        if (line.adjustment_suspense_balance_id && line.adjustment_status === 'approved') {
          throw validationError('a cleared suspense adjustment needs a later correcting entry', { id })
        }
        await tx.query(
          `UPDATE payslip_line SET exact_amount = 0, amount = 0, payable = false,
                  adjustment_id = COALESCE(adjustment_id, id), adjustment_status = 'cancelled',
                  adjustment_reason = $2 WHERE id = $1`, [id, input.reason],
        )
        await rederiveTotals(tx, slip.id)
        await supersedeSettlement(tx, slip.id)
        await auditComponent(tx, id, 'void', line, input.reason, slip, ctx)
        return { id }
      })
    },
  }
}

function parseInput<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false; error: unknown } }, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw validationError('invalid adjustment input', { validation: parsed.error })
  return parsed.data
}

async function assertTransmittedDifferenceLink(
  tx: Tx,
  differenceId: string,
  input: { amount: string; target_period: string; payroll_transmitted_difference_id?: string },
  slip: PayslipRow,
  linkedLineId?: string,
): Promise<void> {
  const { rows } = await tx.query<{
    legal_entity_id: string
    person_id: string
    period_ref: string
    signed_delta: string
    status: string
    linked_line_ids: string[] | null
  }>(
    `SELECT d.legal_entity_id, d.person_id, trim(d.period_ref) AS period_ref,
            d.signed_delta::text AS signed_delta, d.status,
            (SELECT array_agg(pl.id ORDER BY pl.id) FROM payslip_line pl
              WHERE pl.payroll_transmitted_difference_id = d.id
                AND pl.adjustment_status IS DISTINCT FROM 'cancelled') AS linked_line_ids
       FROM payroll_transmitted_difference d
      WHERE d.id = $1
      FOR UPDATE OF d`,
    [differenceId],
  )
  const difference = rows[0]
  const linkedLineIds = difference?.linked_line_ids ?? []
  if (difference?.status === 'superseded'
      || (linkedLineIds.length > 0 && (!linkedLineId || !linkedLineIds.includes(linkedLineId)))) {
    throw transmittedDifferenceLinkConflict(differenceId)
  }
  const invalid = !difference
    || difference.legal_entity_id !== slip.legal_entity_id
    || difference.person_id !== slip.person_id
    || difference.status !== 'acknowledged'
    || difference.period_ref >= String(slip.period_ref).trim()
    || !new Dec(input.amount).eq(new Dec(difference.signed_delta))
  if (invalid) {
    throw validationError(
      'a carried transmitted difference must be acknowledged, belong to this employee, be referenced from a later open-period slip, and be linked once for its exact signed delta',
      { payroll_transmitted_difference_id: differenceId },
    )
  }
}

async function assertCurrentSlip(tx: Tx, slip: PayslipRow): Promise<void> {
  const { rows: active } = await tx.query<{ id: string }>(
    `SELECT r.id FROM payroll_run r JOIN payroll_run current_run ON current_run.id=$1
      WHERE r.accounting_period_id IS NOT DISTINCT FROM current_run.accounting_period_id
        AND r.pay_cycle_id IS NOT DISTINCT FROM current_run.pay_cycle_id
        AND r.status IN ('queued', 'running') LIMIT 1`, [slip.payroll_run_id],
  )
  if (active.length > 0) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'حساب الرواتب جارٍ — انتظر اكتمال النسخة قبل تسجيل التعديل المالي',
      messageEn: 'an adjustment cannot be changed while this payroll scope is computing',
      details: { payroll_run_id: active[0]!.id },
    })
  }
  const { rows } = await tx.query<{ id: string }>(
    `SELECT p.id FROM payslip p JOIN payroll_run r ON r.id = p.payroll_run_id
      JOIN payroll_run current_run ON current_run.id = $1
      WHERE r.accounting_period_id IS NOT DISTINCT FROM current_run.accounting_period_id
        AND r.pay_cycle_id IS NOT DISTINCT FROM current_run.pay_cycle_id
        AND p.person_id = $2 AND p.employment_contract_id = $3 AND p.period_ref = $4
        AND r.status IN ('completed', 'halted', 'frozen')
        AND (p.status <> 'halted' OR EXISTS (SELECT 1 FROM payslip_line l WHERE l.payslip_id = p.id))
      ORDER BY ${payrollVersionOrder('r')} LIMIT 1`,
    [slip.payroll_run_id, slip.person_id, slip.employment_contract_id, slip.period_ref],
  )
  if (rows[0]?.id !== slip.id) throw new DomainError({ code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409, messageAr: 'هذه قسيمة سابقة — افتح أحدث نسخة للتعديل', messageEn: 'adjustments must address the latest computed slip', details: { payslip_id: slip.id, latest_payslip_id: rows[0]?.id } })
}

type ComponentState = Record<string, unknown> & {
  id: string; payslip_id: string; line_type: string;
  adjustment_status: string | null; adjustment_request: unknown;
  adjustment_proposed_by: string | null; adjustment_suspense_balance_id: string | null;
  payroll_transmitted_difference_id: string | null;
}
async function mutableComponent(tx: Tx, id: string, ctx: WriteContext) {
  const entityId = (ctx as SettlementComponentWriteContext).legalEntityId
  const { rows } = await tx.query<ComponentState>(
    `SELECT * FROM payslip_line WHERE id = $1 AND ($2::text IS NULL OR legal_entity_id = $2)`, [id, entityId ?? null],
  )
  const line = rows[0]
  if (!line) throw new Error(`payslip_line ${id} does not exist`)
  if (line.line_type !== 'settlement_component') throw notAComponentError(id, line.line_type)
  const slip = await loadPayslip(tx, line.payslip_id, entityId, ctx)
  if (!slip) throw new Error(`payslip ${line.payslip_id} does not exist`)
  if (slip.frozen) throw frozenRunError(slip.id)
  await assertCurrentSlip(tx, slip)
  const locked = await tx.query<ComponentState>('SELECT * FROM payslip_line WHERE id = $1 FOR UPDATE', [id])
  return { line: locked.rows[0]!, slip }
}

async function validateProposal(tx: Tx, input: { settlement_category_id: string; amount: string; target_period: string }, slip: PayslipRow) {
  if (input.target_period !== slip.period_ref.trim()) throw validationError('target period must match the target payslip', { target_period: input.target_period, period_ref: slip.period_ref })
  const { rows } = await tx.query<{ sign: number }>('SELECT sign FROM settlement_category WHERE id = $1', [input.settlement_category_id])
  const sign = rows[0]?.sign
  const amount = new Dec(input.amount)
  if (sign === undefined || (sign > 0 && amount.isNegative()) || (sign < 0 && amount.isPositive()) || amount.isZero()) {
    throw validationError('a nonzero amount must match the category sign', { settlement_category_id: input.settlement_category_id, amount: input.amount })
  }
}

async function auditComponent(tx: Tx, id: string, action: 'update' | 'approve' | 'void', before: ComponentState, reason: string, slip: PayslipRow, ctx: WriteContext) {
  const { rows: [after] } = await tx.query<ComponentState>('SELECT * FROM payslip_line WHERE id=$1', [id])
  await createAuditWriter().write({ actorId: ctx.actorId, legalEntityId: slip.legal_entity_id, actorRole: ctx.actorRole, realm: ctx.realm, entityType: 'payslip_line', entityId: id, action, before, after: after ?? null, reason, reasonCodeId: null, ip: ctx.ip ?? null, station: ctx.station ?? null, requestId: ctx.requestId })
}
