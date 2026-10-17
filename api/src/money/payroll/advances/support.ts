import { ulid } from 'ulid'
import {
  Money,
  type AdvanceInstallmentRow,
  type AdvanceRecoveryRow,
  type AdvanceRow,
} from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'

/**
 * P5-T11 — the advances lane's shared shapes (spec §1.5, §2.12; BR-12, INV-17, INV-20).
 *
 * `advance_installment` has NO `id` column (0507:102-115): its natural key is
 * `(advance_id, sequence)`. `repaymentLines` therefore names an instalment with the
 * composite string `${advance_id}:${sequence}` and `markPosted` decodes it. The row
 * schemas on the wire carry the two columns, never the composite.
 */

export type EntityWriteContext = WriteContext & { legalEntityId?: string }

export function entityIdOf(ctx: WriteContext): string | null {
  return (ctx as EntityWriteContext).legalEntityId ?? null
}

/**
 * The actor FK floor. `advance_recovery.opened_by`, `advance_reviewed_by` and the
 * write-off pair all reference `user_account`; the route's actor is a real session,
 * but a direct service call in a test carries a plain string. The same ON CONFLICT
 * DO NOTHING shape `run/compute.ts` uses, copied rather than imported so this lane
 * never reaches into the run (which imports the advances factories — a cycle).
 */
export async function ensureActor(
  tx: Pick<Tx, 'query'>,
  actorId: string,
  realm: 'staff' | 'external',
): Promise<void> {
  await tx.query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, $2, $1, $1, 'active', 'p5-t11')
     ON CONFLICT (id) DO NOTHING`,
    [actorId, realm],
  )
}

export function instantOrNull(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

/** A `NUMERIC(18,4)` value as its exact 4-dp string. */
export function moneyStr(value: string | Money): string {
  return value instanceof Money ? value.toString() : Money.of(value, 4).toString()
}

/** PD-390: `Money` at its declared scale, the only string a trace may carry. */
export function traceMoney(value: Money): string {
  return value.toString()
}

export const ADVANCE_COLUMNS = `
  id, legal_entity_id, person_id, requested_amount::text AS requested_amount,
  approved_amount::text AS approved_amount, voucher_no, pay_cycle_id, channel,
  disbursed_at, status, recovery_status, recovery_opened_at, requested_at,
  reviewed_by, approved_by, statement_ref, request_window_id, created_at,
  issue_date::text AS issue_date, first_due_period, instalment_mode,
  instalment_count, instalment_amount::text AS instalment_amount`

export const ADVANCE_READ_COLUMNS = `
  a.id, a.legal_entity_id, a.person_id, a.requested_amount::text AS requested_amount,
  a.approved_amount::text AS approved_amount, a.voucher_no, a.pay_cycle_id, a.channel,
  a.disbursed_at, a.status, a.recovery_status, a.recovery_opened_at, a.requested_at,
  a.reviewed_by, a.approved_by, a.statement_ref, a.request_window_id, a.created_at,
  a.issue_date::text AS issue_date, a.first_due_period, a.instalment_mode,
  a.instalment_count, a.instalment_amount::text AS instalment_amount,
  p.name_ar AS person_name_ar, p.master_job_number,
  reviewed.display_name AS reviewed_by_display_name,
  approved.display_name AS approved_by_display_name`

/** P-6 list-only balance projection; mutation responses keep the advance row schema unchanged. */
export const ADVANCE_LIST_READ_COLUMNS = `
  ${ADVANCE_READ_COLUMNS},
  to_char(COALESCE((
    SELECT sum(ai.amount)
      FROM advance_installment ai
     WHERE ai.advance_id = a.id AND ai.legal_entity_id = a.legal_entity_id
       AND (ai.posted_payslip_line_id IS NOT NULL OR ai.migration_posted)
  ), 0)::numeric(18,4), 'FM99999999999990.0000') AS recovered_amount,
  to_char(CASE
    WHEN a.status = 'disbursed' AND a.recovery_status NOT IN ('written_off', 'recovered')
      THEN GREATEST(COALESCE(a.approved_amount, a.requested_amount) - COALESCE((
        SELECT sum(ai.amount)
          FROM advance_installment ai
         WHERE ai.advance_id = a.id AND ai.legal_entity_id = a.legal_entity_id
           AND (ai.posted_payslip_line_id IS NOT NULL OR ai.migration_posted)
      ), 0), 0)::numeric(18,4)
    ELSE 0::numeric(18,4)
  END, 'FM99999999999990.0000') AS outstanding_amount`

export type AdvanceDbRow = {
  id: string
  legal_entity_id: string
  person_id: string
  requested_amount: string
  approved_amount: string | null
  voucher_no: string | null
  pay_cycle_id: string | null
  channel: string | null
  disbursed_at: Date | string | null
  status: string
  recovery_status: string
  recovery_opened_at: Date | string | null
  requested_at: Date | string
  reviewed_by: string | null
  approved_by: string | null
  statement_ref: string | null
  request_window_id: string | null
  created_at: Date | string
  issue_date: string | null
  first_due_period: string | null
  instalment_mode: string | null
  instalment_count: number | null
  instalment_amount: string | null
  person_name_ar?: string | null
  master_job_number?: string | null
  reviewed_by_display_name?: string | null
  approved_by_display_name?: string | null
}

export function mapAdvanceRow(row: AdvanceDbRow): AdvanceRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    person_id: row.person_id,
    requested_amount: moneyStr(row.requested_amount),
    approved_amount: row.approved_amount === null ? null : moneyStr(row.approved_amount),
    voucher_no: row.voucher_no,
    pay_cycle_id: row.pay_cycle_id,
    channel: row.channel as AdvanceRow['channel'],
    disbursed_at: instantOrNull(row.disbursed_at),
    status: row.status as AdvanceRow['status'],
    recovery_status: row.recovery_status as AdvanceRow['recovery_status'],
    recovery_opened_at: instantOrNull(row.recovery_opened_at),
    requested_at: instantOrNull(row.requested_at)!,
    reviewed_by: row.reviewed_by,
    approved_by: row.approved_by,
    statement_ref: row.statement_ref,
    request_window_id: row.request_window_id,
    created_at: instantOrNull(row.created_at)!,
    issue_date: row.issue_date,
    first_due_period: row.first_due_period,
    instalment_mode: row.instalment_mode as AdvanceRow['instalment_mode'],
    instalment_count: row.instalment_count,
    instalment_amount: row.instalment_amount === null ? null : moneyStr(row.instalment_amount),
    person_name_ar: row.person_name_ar ?? null,
    master_job_number: row.master_job_number ?? null,
    reviewed_by_display_name: row.reviewed_by_display_name ?? null,
    approved_by_display_name: row.approved_by_display_name ?? null,
  }
}

export function mapInstallmentRow(row: {
  advance_id: string
  legal_entity_id: string
  sequence: number
  due_period: string
  amount: string
  posted_payslip_line_id: string | null
  migration_posted: boolean
  recovery_events?: AdvanceInstallmentRow['recovery_events']
}): AdvanceInstallmentRow {
  return {
    advance_id: row.advance_id,
    legal_entity_id: row.legal_entity_id,
    sequence: row.sequence,
    due_period: row.due_period,
    amount: moneyStr(row.amount),
    posted_payslip_line_id: row.posted_payslip_line_id,
    migration_posted: row.migration_posted,
    recovery_events: (row.recovery_events ?? []).map((event) => ({
      ...event,
      period_ref: event.period_ref.trim(),
      target_period_ref: event.target_period_ref?.trim() ?? null,
      occurred_at: String(event.occurred_at),
    })),
  }
}

export type RecoveryDbRow = {
  id: string
  legal_entity_id: string
  advance_id: string
  opened_at: Date | string
  opened_by: string | null
  last_known_contact: string | null
  stage: string
  next_action_due: string | null
  actor_id: string | null
  outcome: string | null
  written_off_by: string | null
  write_off_reason_code_id: string | null
  write_off_approved_by: string | null
}

export const RECOVERY_COLUMNS = `
  id, legal_entity_id, advance_id, opened_at, opened_by, last_known_contact, stage,
  next_action_due::text AS next_action_due, actor_id, outcome, written_off_by,
  write_off_reason_code_id, write_off_approved_by`

export function mapRecoveryRow(row: RecoveryDbRow): AdvanceRecoveryRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    advance_id: row.advance_id,
    opened_at: instantOrNull(row.opened_at)!,
    opened_by: row.opened_by,
    last_known_contact: row.last_known_contact,
    stage: row.stage as AdvanceRecoveryRow['stage'],
    next_action_due: row.next_action_due,
    actor_id: row.actor_id,
    outcome: row.outcome as AdvanceRecoveryRow['outcome'],
    written_off_by: row.written_off_by,
    write_off_reason_code_id: row.write_off_reason_code_id,
    write_off_approved_by: row.write_off_approved_by,
  }
}

export async function loadAdvance(
  tx: Pick<Tx, 'query'>,
  id: string,
  legalEntityId: string | null,
): Promise<AdvanceDbRow> {
  const { rows } = await tx.query<AdvanceDbRow>(
    `SELECT ${ADVANCE_READ_COLUMNS}
       FROM advance a
       JOIN person p ON p.id = a.person_id
       LEFT JOIN user_account reviewed ON reviewed.id = a.reviewed_by
       LEFT JOIN user_account approved ON approved.id = a.approved_by
      WHERE a.id = $1 AND a.legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
    [id, legalEntityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`advance ${id} does not exist`)
  return row
}

export function encodeInstalmentId(advanceId: string, sequence: number): string {
  return `${advanceId}:${sequence}`
}

export function decodeInstalmentId(value: string): { advanceId: string; sequence: number } {
  const separator = value.lastIndexOf(':')
  const advanceId = value.slice(0, separator)
  const sequence = Number(value.slice(separator + 1))
  if (separator <= 0 || !Number.isInteger(sequence)) {
    throw new Error(`advance instalment id ${JSON.stringify(value)} is not <advance_id>:<sequence>`)
  }
  return { advanceId, sequence }
}

/**
 * The balance of one advance (BR-12): `approved − Σ POSTED`. Always the value the
 * voucher RELEASED, never the requested figure (K-4's «سلم لم توزع» reconciliation is
 * computed against what actually left the company).
 */
export function advanceAmountOf(row: Pick<AdvanceDbRow, 'approved_amount' | 'requested_amount'>): Money {
  return Money.of(row.approved_amount ?? row.requested_amount, 4)
}

/** A stable, Asia/Amman `yyyy-MM` for an instant the caller holds (or `now`). */
export async function ammanMonthOf(
  queryable: Pick<Tx, 'query'>,
  instant: string | null,
): Promise<string> {
  const { rows } = await queryable.query<{ month: string }>(
    `SELECT to_char(COALESCE($1::timestamptz, now()) AT TIME ZONE 'Asia/Amman', 'YYYY-MM') AS month`,
    [instant],
  )
  return rows[0]?.month ?? ''
}

/**
 * Gap E2E-R02-007 — the months among `months` whose `accounting_period` is closed or
 * proposed for the entity: a schedule may not be planned or moved into one. A month with
 * no row is open, and `reopened` is open by definition (BR-19 allows edits to reach it).
 * Entity-wide rather than per-department: an advance is person-scoped and the person's
 * department at request time is not the ledger's only reader.
 */
export async function closedOrProposedMonths(
  queryable: Pick<Tx, 'query'>,
  legalEntityId: string | null,
  months: readonly string[],
): Promise<string[]> {
  if (months.length === 0) return []
  const { rows } = await queryable.query<{ year_month: string }>(
    `SELECT DISTINCT year_month FROM accounting_period
      WHERE legal_entity_id = COALESCE($1::text, default_legal_entity_id())
        AND year_month = ANY($2::text[])
        AND status IN ('closed', 'proposed')
      ORDER BY year_month`,
    [legalEntityId, months],
  )
  return rows.map((row) => row.year_month)
}

/**
 * The `advance_recovery` row for one advance, opening it at `detected` when absent.
 * `open()` and `detect()` share it so the two entry points cannot disagree about the
 * first stage, the queue item or the `recovery_status` flip (spec §2.12, H2).
 */
export async function openRecovery(
  tx: Pick<Tx, 'query'>,
  advance: Pick<AdvanceDbRow, 'id' | 'person_id' | 'legal_entity_id'>,
  input: { last_known_contact: string | null; note: string | null },
  ctx: WriteContext,
): Promise<RecoveryDbRow> {
  const { rows: open } = await tx.query<RecoveryDbRow>(
    `SELECT ${RECOVERY_COLUMNS} FROM advance_recovery
      WHERE advance_id = $1 AND stage <> 'closed' LIMIT 1`,
    [advance.id],
  )
  if (open[0]) return open[0]

  await ensureActor(tx, ctx.actorId, ctx.realm)
  const id = ulid()
  const { rows } = await tx.query<RecoveryDbRow>(
    `INSERT INTO advance_recovery
       (id, legal_entity_id, advance_id, opened_by, last_known_contact, stage, actor_id)
     VALUES ($1, $2, $3, $4, $5, 'detected', $4)
     RETURNING ${RECOVERY_COLUMNS}`,
    [id, advance.legal_entity_id, advance.id, ctx.actorId, input.last_known_contact],
  )
  await tx.query(
    `INSERT INTO advance_recovery_event
       (id, legal_entity_id, recovery_id, actor_id, from_stage, to_stage, note)
     VALUES ($1, $2, $3, $4, NULL, 'detected', $5)`,
    [ulid(), advance.legal_entity_id, id, ctx.actorId, input.note],
  )
  await tx.query(
    `UPDATE advance SET recovery_status = 'in_recovery', recovery_opened_at = now() WHERE id = $1`,
    [advance.id],
  )
  const row = rows[0]
  if (!row) throw new Error(`advance_recovery for advance ${advance.id} was not created`)
  return row
}

/**
 * Case H2 re-entry (spec §2.12): the person reappeared on a payroll, so every open
 * recovery on their advances closes `recovered` — the deduction resumes automatically.
 * Called by `repaymentLines` the moment it finds due instalments for an in-recovery
 * advance.
 */
export async function closeRecoveriesOnReentry(
  tx: Pick<Tx, 'query'>,
  personId: string,
  ctx: WriteContext,
): Promise<void> {
  const { rows } = await tx.query<{ id: string; advance_id: string; stage: string; legal_entity_id: string }>(
    `SELECT r.id, r.advance_id, r.stage, r.legal_entity_id
       FROM advance_recovery r
       JOIN advance a ON a.id = r.advance_id
      WHERE a.person_id = $1 AND r.stage <> 'closed' AND a.recovery_status = 'in_recovery'`,
    [personId],
  )
  for (const recovery of rows) {
    await tx.query(
      `UPDATE advance_recovery
          SET stage = 'closed', outcome = 'recovered', actor_id = $2
        WHERE id = $1`,
      [recovery.id, ctx.actorId],
    )
    await tx.query(
      `INSERT INTO advance_recovery_event
         (id, legal_entity_id, recovery_id, actor_id, from_stage, to_stage, note)
       VALUES ($1, $2, $3, $4, $5, 'closed', $6)`,
      [
        ulid(),
        recovery.legal_entity_id,
        recovery.id,
        ctx.actorId,
        recovery.stage,
        're-entry: the person reappeared on a payroll (spec §2.12)',
      ],
    )
    await tx.query(`UPDATE advance SET recovery_status = 'recovered' WHERE id = $1`, [
      recovery.advance_id,
    ])
  }
}

/** The person-level sum the run hands in, as the repayment cap (BR-9e). */
export function netSoFarOf(slips: readonly { netSoFar: string }[]): Money {
  return Money.sum(
    slips.map((slip) => Money.of(slip.netSoFar, 4)),
    4,
  )
}
