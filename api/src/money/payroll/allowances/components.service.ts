import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  Dec,
  DomainError,
  PeriodClosed,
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
 * POST creates a line on the named payslip; PUT edits a component line's
 * amount/category/reason only. The category is an A-6 `settlement_category` lookup id,
 * NEVER free text: a value that is not a row is refused 422, and a missing category is
 * refused 422 too (`payslip_line_settlement_needs_category`, 0504:145). The amount is
 * signed as the body gives it and validated against the category's `sign` (0102): a +1
 * category carrying a negative amount is 422, and the observed −40 clawback is a −1
 * category.
 *
 * PD-374. A frozen run's lines are immutable (0514, SQLSTATE P5004). The PUT refuses
 * with 409 — the same answer as the schema, because a line that must change after close
 * is a NEW line in the next period (a فروقات) or a reopen, never an edit.
 *
 * T13. Editing a slip's lines re-derives gross/deductions/net in the SAME transaction and
 * supersedes any settlement that has already assembled the slip (`status = superseded`),
 * so T13's settlement service re-assembles from the corrected lines. The supersede is a
 * status move, never a delete (INV-10).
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
    messageAr: 'فشل التحقق من صحة بيانات المخالصة',
    messageEn: message,
    details,
  })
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
}

async function loadPayslip(
  q: Tx,
  payslipId: string,
  legalEntityId: string | undefined,
  ctx: WriteContext,
): Promise<PayslipRow | undefined> {
  const base = {
    text: `SELECT p.id, p.legal_entity_id, p.person_id, p.payroll_run_id, p.period_ref,
                  p.employment_contract_id, r.frozen, r.accounting_period_id
             FROM payslip p
             JOIN payroll_run r ON r.id = p.payroll_run_id
            WHERE p.id = $1`,
    values: [payslipId] as unknown[],
  }
  const query =
    legalEntityId === undefined
      ? base
      : scoped(base, scopeContext(legalEntityId, ctx), { legal_entity: 'p.legal_entity_id' })
  const { rows } = await q.query<PayslipRow>(query.text, query.values)
  return rows[0]
}

async function assertPeriodOpen(q: Tx, slip: PayslipRow): Promise<void> {
  if (!slip.accounting_period_id) return
  const { rows } = await q.query<{ id: string; year_month: string; status: string }>(
    'SELECT id, year_month, status FROM accounting_period WHERE id = $1',
    [slip.accounting_period_id],
  )
  const period = rows[0]
  if (period && period.status === 'closed') {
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
    query.text,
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
                        pl.payable, pl.source_status, pl.sequence, p.person_id, p.period_ref
                   FROM payslip_line pl
                   JOIN payslip p ON p.id = pl.payslip_id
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
          positive_count: 'count(*) FILTER (WHERE amount::numeric > 0)::int',
          negative_count: 'count(*) FILTER (WHERE amount::numeric < 0)::int',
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

    async create(input, ctx) {
      const legalEntityId = (ctx as SettlementComponentWriteContext).legalEntityId
      return inTransaction(async (tx) => {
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
        await assertPeriodOpen(tx, slip)
        if (slip.frozen) throw frozenRunError(slip.id)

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
              trace_id, leave_type_id)
           VALUES ($1, $2, $3, 'settlement_component', NULL, NULL, $4::numeric, NULL,
                   $5::numeric, $5::numeric, $6, $7, $8, NULL)`,
          [
            lineId,
            slip.legal_entity_id,
            slip.id,
            '1.0000',
            input.amount,
            input.settlement_category_id,
            sequence,
            traceId,
          ],
        )

        // P5-FIX-02(b): the فروقات line clears the named suspense balance in this same
        // transaction, before any other side effect — a refusal rolls the line back too.
        if (input.suspense_balance_id) {
          await clearSuspenseBalance(tx, input.suspense_balance_id, slip, lineId, legalEntityId, ctx)
        }

        await rederiveTotals(tx, slip.id)
        await supersedeSettlement(tx, slip.id)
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
            exact_amount: input.amount,
            target_period: input.target_period,
            reason: input.reason,
          },
          reason: input.reason,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
        return { id: lineId }
      })
    },

    async update(id, input, ctx) {
      const legalEntityId = (ctx as SettlementComponentWriteContext).legalEntityId
      return inTransaction(async (tx) => {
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
            `amount ${input.amount} contradicts the category sign ${sign}`,
            { settlement_category_id: input.settlement_category_id, sign, amount: input.amount },
          )
        }

        const base = {
          text: `SELECT id, legal_entity_id, payslip_id, line_type
                   FROM payslip_line WHERE id = $1`,
          values: [id] as unknown[],
        }
        const query =
          legalEntityId === undefined
            ? base
            : scoped(base, scopeContext(legalEntityId, ctx), {
                legal_entity: 'payslip_line.legal_entity_id',
              })
        const { rows } = await tx.query<{
          id: string
          legal_entity_id: string
          payslip_id: string
          line_type: string
        }>(query.text, query.values)
        const line = rows[0]
        if (!line) throw new Error(`payslip_line ${id} does not exist`)
        if (line.line_type !== 'settlement_component') {
          throw notAComponentError(line.id, line.line_type)
        }

        const slip = await loadPayslip(tx, line.payslip_id, legalEntityId, ctx)
        if (!slip) throw new Error(`payslip ${line.payslip_id} does not exist`)
        await assertPeriodOpen(tx, slip)
        if (slip.frozen) throw frozenRunError(slip.id)

        try {
          await tx.query(
            `UPDATE payslip_line
                SET settlement_category_id = $2, exact_amount = $3::numeric, amount = $3::numeric
              WHERE id = $1`,
            [id, input.settlement_category_id, input.amount],
          )
        } catch (error) {
          // PD-374: the 0514 trigger raises P5004 on any frozen-run line UPDATE.
          if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P5004') {
            throw frozenRunError(slip.id)
          }
          throw error
        }

        await rederiveTotals(tx, slip.id)
        await supersedeSettlement(tx, slip.id)
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: slip.legal_entity_id,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'payslip_line',
          entityId: id,
          action: 'update',
          before: { id, line_type: 'settlement_component' },
          after: {
            id,
            payslip_id: slip.id,
            line_type: 'settlement_component',
            settlement_category_id: input.settlement_category_id,
            exact_amount: input.amount,
            target_period: input.target_period,
            reason: input.reason,
          },
          reason: input.reason,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })
        return { id }
      })
    },
  }
}
