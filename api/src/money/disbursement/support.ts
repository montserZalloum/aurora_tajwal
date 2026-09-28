import type {
  PaymentFileRow,
  PaymentInstructionRow,
  SettlementRow,
  SuspenseBalanceRow,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import type { WriteContext } from '../../platform/db/repository.js'

/**
 * Shared plumbing for the four disbursement services (P5-T13).
 *
 * Kept in one module because the row mappers and the scope predicate are the two
 * things all four services must spell IDENTICALLY: a settlement read by the settle
 * path and a settlement read by the instruction-create path disagreeing about a
 * timestamp is the kind of drift a per-service copy produces, silently.
 *
 * The write context is widened with an OPTIONAL `legalEntityId` — the shape
 * `payroll/run/service.ts` uses. The route fills it from the session's principal; an
 * in-process spec omits it and the default legal entity is assumed, exactly as the
 * fixtures seed (`default_legal_entity_id()`).
 */

export const DEFAULT_LEGAL_ENTITY_ID = '00000000000000000000000000'

export type DisbursementWriteContext = WriteContext & { legalEntityId?: string }

export const SETTLEMENT_READ_COLUMNS = `
  s.*, p.name_ar AS person_name_ar, p.master_job_number,
  settled.display_name AS settled_by_display_name`

/**
 * The `payment_instruction` read columns and its joins.
 *
 * `pf.status` rides a LEFT JOIN rather than a scalar subquery ON PURPOSE: `scoped()` picks
 * its connector with a bare `/\bwhere\b/i` over the whole query text, so a subquery spelling
 * `WHERE` inside the SELECT list made it append the legal-entity predicate with `AND` and no
 * `WHERE` — into the last LEFT JOIN's ON clause, which un-scoped the list. Every query using
 * these columns must carry `LEFT JOIN payment_file pf ON pf.id = pi.payment_file_id`.
 */
export const INSTRUCTION_READ_COLUMNS = `
  pi.*, p.name_ar AS person_name_ar, p.master_job_number,
  s.period_ref AS settlement_period_ref, s.status AS settlement_status,
  s.net_payable AS settlement_net_payable,
  pf.status AS payment_file_status,
  held.display_name AS held_by_display_name, released.display_name AS released_by_display_name`

export const FILE_READ_COLUMNS = `
  pf.*, so.original_name AS original_filename,
  generated.display_name AS generated_by_display_name, recalled.display_name AS recalled_by_display_name,
  voided.display_name AS voided_by_display_name`

export const SUSPENSE_READ_COLUMNS = `
  sb.*, p.name_ar AS person_name_ar, p.master_job_number,
  cleared.display_name AS cleared_by_display_name`

/** The transaction-scoped query helper: joins the ambient tx, or opens one statement. */
export function run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return inTransaction(fn)
}

/** A `ScopeContext` built from a write context — the predicate `scoped()` demands. */
export function scopeFor(ctx: DisbursementWriteContext): ScopeContext {
  const legalEntityId = ctx.legalEntityId ?? DEFAULT_LEGAL_ENTITY_ID
  return {
    principal: {
      userAccountId: ctx.actorId,
      realm: ctx.realm,
      roles: [ctx.actorRole],
      permissions: [],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: new Date().toISOString().slice(0, 10),
  }
}

/** The SQL for a scoped `id` read. `scoped()` appends the mandatory legal-entity predicate. */
export function scopedById(
  table: string,
  id: string,
  ctx: ScopeContext,
): { text: string; values: unknown[] } {
  return scoped(
    { text: `SELECT * FROM ${table} WHERE id = $1`, values: [id] },
    ctx,
    { legal_entity: 'legal_entity_id' },
  )
}

/**
 * The FK floor for the actor columns (`settled_by`, `held_by`, `released_by`,
 * `generated_by`, `recalled_by`): a spec's hand-built `WriteContext` names an actor that was
 * never seeded, and a NOT NULL FK is not the thing an in-process service test should trip on.
 * Same shape and same reason as `payroll/run/compute.ts`'s `ensureActor`.
 */
export async function ensureActor(
  tx: Tx,
  actorId: string,
  realm: 'staff' | 'external',
): Promise<void> {
  await tx.query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, $2, $1, $1, 'active', 'p5-t13')
     ON CONFLICT (id) DO NOTHING`,
    [actorId, realm],
  )
}

export function instant(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? (value as string[]) : []
}

export function mapSettlementRow(row: Record<string, unknown>): SettlementRow {
  const netPayable = row['net_payable']
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    pay_cycle_id: nullableString(row['pay_cycle_id']),
    person_id: String(row['person_id']),
    period_ref: String(row['period_ref']).trim(),
    payslip_ids: stringArray(row['payslip_ids']),
    gross: String(row['gross']),
    deductions: String(row['deductions']),
    net: String(row['net']),
    net_payable: netPayable === null || netPayable === undefined ? null : String(netPayable),
    settled_at: instant(row['settled_at']),
    settled_by: nullableString(row['settled_by']),
    work_package_ids: stringArray(row['work_package_ids']),
    status: row['status'] as SettlementRow['status'],
    superseded_by_settlement_id: nullableString(row['superseded_by_settlement_id']),
    person_name_ar: nullableString(row['person_name_ar']),
    master_job_number: nullableString(row['master_job_number']),
    settled_by_display_name: nullableString(row['settled_by_display_name']),
  }
}

export function mapInstructionRow(row: Record<string, unknown>): PaymentInstructionRow {
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    settlement_id: String(row['settlement_id']),
    person_id: String(row['person_id']),
    channel: row['channel'] as PaymentInstructionRow['channel'],
    status: row['status'] as PaymentInstructionRow['status'],
    amount: String(row['amount']),
    channel_data:
      row['channel_data'] && typeof row['channel_data'] === 'object'
        ? (row['channel_data'] as Record<string, unknown>)
        : {},
    held_by: nullableString(row['held_by']),
    held_at: instant(row['held_at']),
    held_reason_code_id: nullableString(row['held_reason_code_id']),
    released_by: nullableString(row['released_by']),
    released_at: instant(row['released_at']),
    suspense_balance_id: nullableString(row['suspense_balance_id']),
    payment_file_id: nullableString(row['payment_file_id']),
    payment_file_status: row['payment_file_status'] === null || row['payment_file_status'] === undefined
      ? null
      : (row['payment_file_status'] as PaymentInstructionRow['payment_file_status']),
    person_name_ar: nullableString(row['person_name_ar']),
    master_job_number: nullableString(row['master_job_number']),
    settlement_period_ref: nullableString(row['settlement_period_ref']),
    settlement_status: row['settlement_status'] as PaymentInstructionRow['settlement_status'],
    settlement_net_payable: nullableString(row['settlement_net_payable']),
    held_by_display_name: nullableString(row['held_by_display_name']),
    released_by_display_name: nullableString(row['released_by_display_name']),
  }
}

export function mapFileRow(row: Record<string, unknown>): PaymentFileRow {
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    channel: row['channel'] as PaymentFileRow['channel'],
    scope_ref: String(row['scope_ref']),
    generated_at: instant(row['generated_at']) ?? new Date().toISOString(),
    generated_by: String(row['generated_by']),
    storage_key: String(row['storage_key']),
    instruction_count: Number(row['instruction_count']),
    total: String(row['total']),
    status: row['status'] as PaymentFileRow['status'],
    recalled_at: instant(row['recalled_at']),
    recalled_by: nullableString(row['recalled_by']),
    recall_reason_code_id: nullableString(row['recall_reason_code_id']),
    transmitted_at: instant(row['transmitted_at']),
    sha256: String(row['sha256']),
    voided_at: instant(row['voided_at']),
    voided_by: nullableString(row['voided_by']),
    void_reason_code_id: nullableString(row['void_reason_code_id']),
    original_filename: nullableString(row['original_filename']),
    generated_by_display_name: nullableString(row['generated_by_display_name']),
    recalled_by_display_name: nullableString(row['recalled_by_display_name']),
    voided_by_display_name: nullableString(row['voided_by_display_name']),
  }
}

export function mapSuspenseRow(row: Record<string, unknown>): SuspenseBalanceRow {
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    person_id: String(row['person_id']),
    amount: String(row['amount']),
    opened_at: instant(row['opened_at']) ?? new Date().toISOString(),
    reason: String(row['reason']),
    source: row['source'] as SuspenseBalanceRow['source'],
    source_ref: nullableString(row['source_ref']),
    cleared_at: instant(row['cleared_at']),
    cleared_by: nullableString(row['cleared_by']),
    cleared_to_ref: nullableString(row['cleared_to_ref']),
    person_name_ar: nullableString(row['person_name_ar']),
    master_job_number: nullableString(row['master_job_number']),
    cleared_by_display_name: nullableString(row['cleared_by_display_name']),
  }
}

/**
 * The last day of a `yyyy-MM` as `yyyy-MM-dd`, computed in UTC (a business DATE, never an
 * instant — CONVENTIONS §3). This is the settlement's period end and the as-of date the
 * instruction reads the person's disbursement profile with (PD-375).
 */
export function lastDayOfMonth(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map((part) => Number(part))
  return new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10)
}

/** A scoped single-row read that throws the same does-not-exist a missing id is (never a 403). */
export async function loadScopedRow(
  table: string,
  id: string,
  ctx: ScopeContext,
): Promise<Record<string, unknown>> {
  const query = scopedById(table, id, ctx)
  const { rows } = await appPool().query(query.text, query.values)
  const row = rows[0]
  if (!row) throw new Error(`${table.replaceAll('_', ' ')} ${id} does not exist`)
  return row as Record<string, unknown>
}
