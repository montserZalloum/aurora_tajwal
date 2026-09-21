import { rederiveSlipTotals } from '../slip-totals.js'
import { Dec, Money } from '@tajwal/contracts'
import type { DecimalValue, InternalTransferRow } from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import type { Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'

/**
 * P5-T14 — the transfers lane's shared shapes and the move's database primitives
 * (spec §2.15, §2.20; IR-8, BR-18, INV-4, INV-6, INV-10, PD-374).
 *
 * THE MOVE'S FOUR FACTS, in one place:
 *   · the source's affected lines keep their row and their amount and become
 *     `payable = false` with `source_status = 'transferred'` (visible, never deleted —
 *     INV-10 gives the app role no DELETE);
 *   · a `transfer_out` line on the source and a `transfer_in` line on the target carry
 *     the `transfer_id` (0511);
 *   · both slips' totals are re-derived over ALL their lines — a moved source line is
 *     still on the slip, so it still counts in `gross` and a `transfer_out` (a
 *     deduction, `run/compute.ts`'s `DEDUCTION_LINE_TYPES`) is what drops the net;
 *   · any settlement holding either slip is moved to `superseded` so T13 re-assembles.
 *
 * NO TRUNCATION HERE. The line builder (`templates/line-builder.ts`,
 * `toPayslipLine`) is INV-6's first and only truncation site; a transfer line goes
 * through it exactly as the run's lines do. This file never calls `trunc`/`round`.
 */

export type EntityWriteContext = WriteContext & { legalEntityId?: string }

export function entityIdOf(ctx: WriteContext): string | null {
  return (ctx as EntityWriteContext).legalEntityId ?? null
}

export function instantOrNull(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

/** A `NUMERIC(18,4)` value as its exact 4-dp string (the wire carries strings). */
export function moneyStr(value: string | Money): string {
  return value instanceof Money ? value.toString() : Money.of(value, 4).toString()
}

/**
 * The actor FK floor. `internal_transfer.decided_by`/`voided_by` reference
 * `user_account`; the route's actor is a real session, but a direct service call in a
 * test carries a plain string. The same ON CONFLICT DO NOTHING shape the run uses.
 */
export async function ensureActor(
  tx: Pick<Tx, 'query'>,
  actorId: string,
  realm: 'staff' | 'external',
): Promise<void> {
  await tx.query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, $2, $1, $1, 'active', 'p5-t14')
     ON CONFLICT (id) DO NOTHING`,
    [actorId, realm],
  )
}

export const TRANSFER_COLUMNS = `
  id, legal_entity_id, person_id, from_ref, to_ref, kind,
  hours_seconds, amount::text AS amount, source_attendance_record_ids,
  source_payslip_id, target_payslip_id, decided_by, decided_at, reason, status,
  applied_at, voided_by, voided_at, void_reason`

export const TRANSFER_READ_COLUMNS = `
  it.*, p.name_ar AS person_name_ar, p.master_job_number,
  decided.display_name AS decided_by_display_name, voided.display_name AS voided_by_display_name,
  source_person.name_ar AS source_payslip_person_name_ar, trim(source_p.period_ref) AS source_payslip_period_ref,
  target_person.name_ar AS target_payslip_person_name_ar, trim(target_p.period_ref) AS target_payslip_period_ref`

export type TransferDbRow = {
  id: string
  legal_entity_id: string
  person_id: string
  from_ref: Record<string, unknown>
  to_ref: Record<string, unknown>
  kind: string
  hours_seconds: number | null
  amount: string | null
  source_attendance_record_ids: string[]
  source_payslip_id: string | null
  target_payslip_id: string | null
  decided_by: string
  decided_at: Date | string
  reason: string
  status: string
  applied_at: Date | string | null
  voided_by: string | null
  voided_at: Date | string | null
  void_reason: string | null
  person_name_ar?: string | null
  master_job_number?: string | null
  decided_by_display_name?: string | null
  voided_by_display_name?: string | null
  source_payslip_person_name_ar?: string | null
  source_payslip_period_ref?: string | null
  target_payslip_person_name_ar?: string | null
  target_payslip_period_ref?: string | null
}

export function mapTransferRow(row: TransferDbRow): InternalTransferRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    person_id: row.person_id,
    from_ref: row.from_ref,
    to_ref: row.to_ref,
    kind: row.kind as InternalTransferRow['kind'],
    hours_seconds: row.hours_seconds,
    amount: row.amount === null ? null : moneyStr(row.amount),
    source_attendance_record_ids: row.source_attendance_record_ids,
    source_payslip_id: row.source_payslip_id,
    target_payslip_id: row.target_payslip_id,
    decided_by: row.decided_by,
    decided_at: instantOrNull(row.decided_at)!,
    reason: row.reason,
    status: row.status as InternalTransferRow['status'],
    applied_at: instantOrNull(row.applied_at),
    voided_by: row.voided_by,
    voided_at: instantOrNull(row.voided_at),
    void_reason: row.void_reason,
    person_name_ar: row.person_name_ar ?? null,
    master_job_number: row.master_job_number ?? null,
    decided_by_display_name: row.decided_by_display_name ?? null,
    voided_by_display_name: row.voided_by_display_name ?? null,
    source_payslip_person_name_ar: row.source_payslip_person_name_ar ?? null,
    source_payslip_period_ref: row.source_payslip_period_ref ?? null,
    target_payslip_person_name_ar: row.target_payslip_person_name_ar ?? null,
    target_payslip_period_ref: row.target_payslip_period_ref ?? null,
  }
}

/**
 * Loads a transfer by id. `legalEntityId` scopes the read when the caller has one
 * (the route), so a foreign-entity row is the SAME does-not-exist a missing id is
 * (CONVENTIONS §5, PD-164). A hand-built `WriteContext` (the in-process service
 * specs) carries none and reads unscoped, which is that world.
 */
export async function loadTransfer(
  tx: Tx,
  id: string,
  legalEntityId: string | null,
  ctx: WriteContext,
): Promise<TransferDbRow | undefined> {
  const base = {
    text: `SELECT ${TRANSFER_READ_COLUMNS}
             FROM internal_transfer it
             JOIN person p ON p.id = it.person_id
             LEFT JOIN user_account decided ON decided.id = it.decided_by
             LEFT JOIN user_account voided ON voided.id = it.voided_by
             LEFT JOIN payslip source_p ON source_p.id = it.source_payslip_id
             LEFT JOIN person source_person ON source_person.id = source_p.person_id
             LEFT JOIN payslip target_p ON target_p.id = it.target_payslip_id
             LEFT JOIN person target_person ON target_person.id = target_p.person_id
            WHERE it.id = $1`,
    values: [id] as unknown[],
  }
  const query =
    legalEntityId === null
      ? base
      : scoped(base, scopeContext(legalEntityId, ctx), {
          legal_entity: 'it.legal_entity_id',
        })
  const { rows } = await tx.query<TransferDbRow>(query.text, query.values)
  return rows[0]
}

/** A minimal `ScopeContext` for `scoped()` from a write context's entity (T09's form). */
export function scopeContext(entityId: string, ctx: WriteContext): ScopeContext {
  return {
    principal: {
      userAccountId: ctx.actorId,
      realm: ctx.realm,
      roles: [],
      permissions: [],
      legalEntityId: entityId,
    },
    scopes: [{ kind: 'legal_entity', ref: entityId }],
    asOf: new Date().toISOString().slice(0, 10),
  }
}

export type PayslipRow = {
  id: string
  legal_entity_id: string
  payroll_run_id: string
  person_id: string
  employment_contract_id: string
  period_ref: string
  frozen: boolean
  accounting_period_id: string | null
}

export async function loadPayslip(tx: Tx, id: string): Promise<PayslipRow | undefined> {
  const { rows } = await tx.query<PayslipRow>(
    `SELECT p.id, p.legal_entity_id, p.payroll_run_id, p.person_id,
            p.employment_contract_id, p.period_ref, r.frozen, r.accounting_period_id
       FROM payslip p
       JOIN payroll_run r ON r.id = p.payroll_run_id
      WHERE p.id = $1`,
    [id],
  )
  return rows[0]
}

/** One slip of `personId` in `period`, in the department's accounting period. */
export async function findSlipInDepartmentPeriod(
  tx: Tx,
  personId: string,
  departmentId: string,
  period: string,
): Promise<PayslipRow | undefined> {
  const { rows } = await tx.query<PayslipRow>(
    `SELECT p.id, p.legal_entity_id, p.payroll_run_id, p.person_id,
            p.employment_contract_id, p.period_ref, r.frozen, r.accounting_period_id
       FROM payslip p
       JOIN payroll_run r ON r.id = p.payroll_run_id
       LEFT JOIN accounting_period ap ON ap.id = r.accounting_period_id
      WHERE p.person_id = $1 AND p.period_ref = $2 AND ap.department_id = $3
      ORDER BY p.id
      LIMIT 1`,
    [personId, period, departmentId],
  )
  return rows[0]
}

/**
 * Resolves a typed `from_ref`/`to_ref` (0511): `{payslip_id}` names the slip directly;
 * `{department_id, period}` names the department × month the slip belongs to. Anything
 * else (a period-only ref, the INV-4 spec's synthetic `{period, direction}`) resolves
 * no slip — the caller decides what that means.
 */
export async function resolveRefSlip(
  tx: Tx,
  ref: Record<string, unknown>,
  personId: string,
): Promise<PayslipRow | undefined> {
  const payslipId = typeof ref.payslip_id === 'string' ? ref.payslip_id : null
  if (payslipId !== null) return loadPayslip(tx, payslipId)
  const departmentId = typeof ref.department_id === 'string' ? ref.department_id : null
  const period = typeof ref.period === 'string' ? ref.period : null
  const namedPerson = typeof ref.person_id === 'string' ? ref.person_id : personId
  if (departmentId !== null && period !== null && namedPerson !== '') {
    return findSlipInDepartmentPeriod(tx, namedPerson, departmentId, period)
  }
  return undefined
}

/** The person a ref names explicitly (`{person_id}`), or null. */
export function refPersonId(ref: Record<string, unknown>): string | null {
  return typeof ref.person_id === 'string' ? ref.person_id : null
}

/** The ref's period, whichever way it is spelled (`{payslip_id}` handled by the caller). */
export function refPeriod(ref: Record<string, unknown>): string | null {
  return typeof ref.period === 'string' ? ref.period : null
}

/** Whether a ref names a department × month target (the only ref shape that can be «missing»). */
export function refNamesDepartmentPeriod(ref: Record<string, unknown>): boolean {
  return typeof ref.department_id === 'string' && typeof ref.period === 'string'
}

export type MovedLine = {
  id: string
  line_type: string
  attendance_record_id: string | null
  quantity_seconds: number | null
  amount: string
}

/**
 * The source lines an apply MOVES. When the transfer names
 * `source_attendance_record_ids` these are exactly those lines; otherwise the source
 * slip's own payable, non-transfer lines are the affected set (an amount transfer
 * carries no record ids and moves the payable remainder of the slip). Lines the
 * transfer has already written are never re-moved.
 */
export async function affectedSourceLines(
  tx: Tx,
  payslipId: string,
  attendanceRecordIds: readonly string[],
): Promise<MovedLine[]> {
  const base = `SELECT id, line_type, attendance_record_id, quantity_seconds, amount::text AS amount
                  FROM payslip_line
                 WHERE payslip_id = $1 AND payable = true
                   AND line_type NOT IN ('transfer_in', 'transfer_out')`
  const params: unknown[] = [payslipId]
  const filter =
    attendanceRecordIds.length > 0
      ? ` AND attendance_record_id = ANY($2::text[])`
      : ''
  if (attendanceRecordIds.length > 0) params.push([...attendanceRecordIds])
  const { rows } = await tx.query<MovedLine>(
    `${base}${filter} ORDER BY sequence`,
    params,
  )
  return rows
}

/**
 * The target contract's own BASIC HOURLY, read from the target slip's priced basic
 * line (`basicLine.exact_amount ÷ its own hours`) — the rate the target department's
 * own payroll actually paid, so a transfer into a differently-priced department
 * arrives at that department's rate, never the source's. Derived from the slip rather
 * than re-resolving a rule, because the slip IS the priced statement (PD-363's reader
 * boundary); `null` when the target slip prices no basic hour-class line.
 */
export async function targetBasicHourly(
  tx: Tx,
  payslipId: string,
): Promise<DecimalValue | null> {
  // P5-FIX-15: the basic line's `unit_rate` IS the per-hour rate (PD-405), stated even
  // when the line carries no hours yet (a department the person has not worked in this
  // month); exact ÷ hours is the fallback for a line written without a rate.
  const { rows } = await tx.query<{ quantity_seconds: number | null; exact_amount: string; unit_rate: string | null }>(
    `SELECT quantity_seconds, exact_amount::text AS exact_amount, unit_rate::text AS unit_rate
       FROM payslip_line
      WHERE payslip_id = $1 AND hour_class = 'basic'
      ORDER BY sequence`,
    [payslipId],
  )
  for (const line of rows) {
    if (line.unit_rate !== null && !new Dec(line.unit_rate).isZero()) return new Dec(line.unit_rate)
  }
  for (const line of rows) {
    if (line.quantity_seconds !== null && line.quantity_seconds > 0) {
      return new Dec(line.exact_amount).div(new Dec(line.quantity_seconds).div(3600))
    }
  }
  return null
}

/** The next line sequence on a slip. */
export async function nextSequence(tx: Tx, payslipId: string): Promise<number> {
  const { rows } = await tx.query<{ next: number }>(
    `SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM payslip_line WHERE payslip_id = $1`,
    [payslipId],
  )
  return rows[0]?.next ?? 1
}

/** PD-397: the slip's totals under the ONE shared rule (`slip-totals.ts`). */
export async function rederiveTransferTotals(tx: Tx, payslipId: string): Promise<void> {
  await rederiveSlipTotals(tx, payslipId)
}

/**
 * A settled/assembled settlement that holds either slip is SUPERSEDED, so T13
 * re-assembles it from the re-derived slips (T09's `supersedeSettlement`, extended to
 * two slips). Never a delete (INV-10).
 */
export async function supersedeSettlements(
  tx: Tx,
  payslipIds: readonly string[],
): Promise<void> {
  if (payslipIds.length === 0) return
  const { rows } = await tx.query<{ payslip_ids: string[] }>(
    `UPDATE settlement SET status = 'superseded'
      WHERE status <> 'superseded'
        AND payslip_ids && $1::text[]
      RETURNING payslip_ids`,
    [[...payslipIds]],
  )
  // P5-FIX-09: every slip of a superseded settlement is free to assemble again (status
  // only, PD-374), so the transfer's re-assembly is a fresh settlement, not a 409.
  const freed = rows.flatMap((row) => row.payslip_ids ?? [])
  if (freed.length > 0) {
    await tx.query(
      `UPDATE payslip SET status = 'computed' WHERE id = ANY($1::text[]) AND status = 'settled'`,
      [freed],
    )
  }
}

/**
 * «على راتبه» (spec §2.15): the cycle slip's net moves to the person's monthly
 * settlement. When a payment instruction already exists for the source cycle's
 * settlement it moves to `transferred_على_راتبه`; otherwise the superseded settlement
 * is the record (T13 re-assembles).
 */
export async function markCycleInstructionTransferred(
  tx: Tx,
  sourcePayslipId: string,
): Promise<void> {
  await tx.query(
    `UPDATE payment_instruction pi
        SET status = 'transferred_على_راتبه'
       FROM settlement s
      WHERE pi.settlement_id = s.id
        AND $1 = ANY(s.payslip_ids)
        AND pi.status <> 'transferred_على_راتبه'`,
    [sourcePayslipId],
  )
}
