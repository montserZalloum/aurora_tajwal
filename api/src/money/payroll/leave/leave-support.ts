import { Dec, type DecimalValue } from '@tajwal/contracts'
import type {
  LeaveAccrualRule,
  LeaveAccrualWindow,
  LeaveBalanceRow,
  LeaveBalanceSource,
  LeaveRequestRow,
  LeaveTierRow,
  LeaveTypeRow,
} from '@tajwal/contracts'
import type { ScopeKind } from '../../../kernel/iam/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { Tx } from '../../../platform/db/tx.js'

/**
 * Shared plumbing for the phase-5 leave engine (P5-T08, spec §1.4, §2.7; BR-10a/b).
 *
 * Everything money-or-days here is a `Dec`; a day is `NUMERIC(8,2)` on the wire and a
 * decimal string in code, never a JS float (INV-5). Durations are integer seconds.
 *
 * `WriteContext` carries no legal entity (CONVENTIONS §4 names that gap), so the
 * controller threads the session's own entity through `LeaveWriteContext` — the same
 * widening `travel-matrix.service.ts` and `queue-support.ts` use — and every by-id
 * write checks it, so a foreign entity's id answers 404, never 403 (PD-164/PD-191).
 */
export type LeaveWriteContext = WriteContext & { legalEntityId?: string }

/** The scope column every leave table carries (CONVENTIONS §3). */
export const LEAVE_SCOPE_COLUMNS: Partial<Record<ScopeKind, string>> = {
  legal_entity: 'legal_entity_id',
}

/** Every look-up by id scopes on this; a miss is «does not exist», which the route maps to 404. */
export function missingRow(what: string, id: string): Error {
  return new Error(`${what} ${id} does not exist`)
}

/** A NUMERIC/timestamptz from pg rendered the way the strict row schemas demand. */
export function isoInstant(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  const parsed = new Date(String(value))
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

export function isoInstantRequired(value: unknown): string {
  return isoInstant(value) ?? new Date(0).toISOString()
}

/** `yyyy-MM-dd` from a DATE column, without node-pg's local-midnight Date shifting it. */
export function isoDate(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).slice(0, 10)
}

/* ───────────────────────────────────────────────── the row mappers (rows.ts) */

export type LeaveTypeDbRow = {
  id: string
  legal_entity_id: string
  kind: 'annual' | 'sick' | 'bereavement' | 'unpaid' | 'other'
  name_ar: string
  annual_entitlement_days: string
  accrual_rule: LeaveAccrualRule
  carries_over: boolean
  expires_with_contract_year: boolean
  balance_cap_days: string | null
  requires_document: boolean
  direct_grant: boolean
  counts_toward_rest_week: boolean
  archived_at: unknown
  created_at: unknown
}

/** The statutory accrual already projected by the balance list for this type/date. */
export function projectedAccrualDays(
  type: Pick<LeaveTypeDbRow, 'annual_entitlement_days' | 'accrual_rule' | 'direct_grant'>,
  anchor: string,
  asOf: string,
): DecimalValue | null {
  if (type.direct_grant || type.accrual_rule === 'none') return null
  if (type.accrual_rule === 'annual_grant') return days(type.annual_entitlement_days)
  if (type.accrual_rule === 'annual_grant_prorated_first_year') {
    const firstLeaveYearBoundary = `${Number(anchor.slice(0, 4)) + 1}-01-01`
    if (asOf >= firstLeaveYearBoundary) return days(type.annual_entitlement_days)
    return days(type.annual_entitlement_days)
      .mul(wholeMonthsBetween(anchor, firstLeaveYearBoundary))
      .div(12)
  }
  return days(type.annual_entitlement_days).mul(wholeMonthsBetween(anchor, asOf)).div(12)
}

/** The active contract's start date used by the balance list's fresh projection. */
export async function currentContractAnchor(tx: Tx, personId: string, asOf: string): Promise<string> {
  const { rows } = await tx.query<{ effective_from: string }>(
    `SELECT effective_from::text AS effective_from
       FROM employment_contract
      WHERE person_id = $1 AND effective_from <= $2::date
        AND (effective_to IS NULL OR effective_to > $2::date)
      ORDER BY effective_from DESC
      LIMIT 1`,
    [personId, asOf],
  )
  return rows[0]?.effective_from ?? asOf
}

export function mapLeaveTypeRow(row: LeaveTypeDbRow): LeaveTypeRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    kind: row.kind,
    name_ar: row.name_ar,
    annual_entitlement_days: row.annual_entitlement_days,
    accrual_rule: row.accrual_rule,
    carries_over: row.carries_over,
    expires_with_contract_year: row.expires_with_contract_year,
    balance_cap_days: row.balance_cap_days,
    requires_document: row.requires_document,
    direct_grant: row.direct_grant,
    counts_toward_rest_week: row.counts_toward_rest_week,
    archived_at: isoInstant(row.archived_at),
    created_at: isoInstantRequired(row.created_at),
  }
}

export type LeaveTierDbRow = {
  leave_type_id: string
  legal_entity_id: string
  sequence: number
  from_day: number
  to_day: number | null
  pay_percentage: string
  condition_kind: string
  condition_evidence_required: boolean
}

export function mapLeaveTierRow(row: LeaveTierDbRow): LeaveTierRow {
  return {
    leave_type_id: row.leave_type_id,
    legal_entity_id: row.legal_entity_id,
    sequence: row.sequence,
    from_day: row.from_day,
    to_day: row.to_day,
    pay_percentage: row.pay_percentage,
    condition_kind: row.condition_kind,
    condition_evidence_required: row.condition_evidence_required,
  }
}

export type LeaveBalanceDbRow = {
  id: string
  legal_entity_id: string
  person_id: string
  leave_type_id: string
  as_of: unknown
  opening_days: string
  accrued: string
  taken: string
  unpaid_days: string
  adjusted: string
  available: string
  contract_year_anchor: unknown
  source: LeaveBalanceSource
  reason_code_id: string | null
  created_at: unknown
}

export function mapLeaveBalanceRow(row: LeaveBalanceDbRow): LeaveBalanceRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    person_id: row.person_id,
    leave_type_id: row.leave_type_id,
    as_of: isoDate(row.as_of) ?? '',
    opening_days: row.opening_days,
    accrued: row.accrued,
    taken: row.taken,
    unpaid_days: row.unpaid_days,
    adjusted: row.adjusted,
    available: row.available,
    contract_year_anchor: isoDate(row.contract_year_anchor) ?? '',
    source: row.source,
    reason_code_id: row.reason_code_id,
    created_at: isoInstantRequired(row.created_at),
  }
}

export type LeaveRequestDbRow = {
  id: string
  legal_entity_id: string
  person_id: string
  employment_contract_id: string
  leave_type_id: string
  from_date: string
  to_date: string
  days: string
  entitlement_days_taken: string
  unpaid_days: string
  status: LeaveRequestRow['status']
  document_key: string | null
  approved_by: string | null
  capped_at_balance: boolean
  tier_applied: unknown[]
  requested_at: unknown
  decided_at: unknown
  counts_toward_rest_week: boolean | null
  root_leave_request_id?: string | null
  supersedes_leave_request_id?: string | null
  created_by_correction_id?: string | null
  person_name_ar?: string | null
  master_job_number?: string | null
  job_title_ar?: string | null
  site_name_ar?: string | null
  department_name_ar?: string | null
  start_date?: string | null
  approved_by_display_name?: string | null
  document_filename?: string | null
}

export function mapLeaveRequestRow(row: LeaveRequestDbRow): LeaveRequestRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    person_id: row.person_id,
    employment_contract_id: row.employment_contract_id,
    leave_type_id: row.leave_type_id,
    from_date: isoDate(row.from_date) ?? '',
    to_date: isoDate(row.to_date) ?? '',
    days: row.days,
    entitlement_days_taken: row.entitlement_days_taken,
    unpaid_days: row.unpaid_days,
    status: row.status,
    document_key: row.document_key,
    approved_by: row.approved_by,
    capped_at_balance: row.capped_at_balance,
    tier_applied: Array.isArray(row.tier_applied) ? row.tier_applied : [],
    requested_at: isoInstantRequired(row.requested_at),
    decided_at: isoInstant(row.decided_at),
    counts_toward_rest_week: row.counts_toward_rest_week,
    person_name_ar: row.person_name_ar ?? null,
    master_job_number: row.master_job_number ?? null,
    job_title_ar: row.job_title_ar ?? null,
    site_name_ar: row.site_name_ar ?? null,
    department_name_ar: row.department_name_ar ?? null,
    start_date: row.start_date ?? null,
    approved_by_display_name: row.approved_by_display_name ?? null,
    document_filename: row.document_filename ?? null,
  }
}

/* ───────────────────────────────────────────────────────────────── dates */

/** `yyyy-MM-dd` for every day in `[from, to]`, inclusive. */
export function dateRange(from: string, to: string): string[] {
  const dates: string[] = []
  const start = new Date(`${from}T00:00:00Z`)
  const end = new Date(`${to}T00:00:00Z`)
  for (let cursor = start.getTime(); cursor <= end.getTime(); cursor += 86_400_000) {
    dates.push(new Date(cursor).toISOString().slice(0, 10))
  }
  return dates
}

/** The anniversary `years` after `date` (`yyyy-MM-dd`), UTC — no local-midnight drift. */
export function addYears(date: string, years: number): string {
  const parsed = new Date(`${date}T00:00:00Z`)
  parsed.setUTCFullYear(parsed.getUTCFullYear() + years)
  return parsed.toISOString().slice(0, 10)
}

/**
 * Spec §2.7 / DD-15: sick lapses with the contract year. A balance whose anchor's
 * contract year ended at or before `asOf` belongs to a previous year.
 */
export function isPreviousContractYear(anchor: string, asOf: string): boolean {
  return asOf >= addYears(anchor, 1)
}

/** The whole months between two `yyyy-MM-dd` dates, clamped to `[0, 12]`. */
export function wholeMonthsBetween(from: string, to: string): number {
  const start = new Date(`${from}T00:00:00Z`)
  const end = new Date(`${to}T00:00:00Z`)
  if (end < start) return 0
  let months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + (end.getUTCMonth() - start.getUTCMonth())
  if (end.getUTCDate() < start.getUTCDate()) months -= 1
  if (months < 0) months = 0
  if (months > 12) months = 12
  return months
}

/** `Dec` days, so no JS float ever touches a balance (INV-5). */
export function days(value: string | number): DecimalValue {
  return new Dec(value)
}

/** A `Dec` rendered at the day column's two places, zero-padded — never a JS float. */
export function daysText(value: DecimalValue): string {
  const rendered = value.toDecimalPlaces(2, Dec.ROUND_DOWN).toString()
  const negative = rendered.startsWith('-')
  const digits = negative ? rendered.slice(1) : rendered
  const dot = digits.indexOf('.')
  const integer = dot === -1 ? digits : digits.slice(0, dot)
  const fraction = dot === -1 ? '' : digits.slice(dot + 1)
  return `${negative ? '-' : ''}${integer}.${fraction.padEnd(2, '0')}`
}

/** A window kind default when a type's window row is somehow absent. */
export const DEFAULT_WINDOW: LeaveAccrualWindow = 'per_contract_year'

/** One `leave_balance` opening row; `available` is computed in SQL from the CHECK's parts. */
export async function insertBalanceOpening(
  tx: Tx,
  row: {
    id: string
    legalEntityId: string
    personId: string
    leaveTypeId: string
    asOf: string
    openingDays: string
    anchor: string
    reasonCodeId: string | null
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO leave_balance
       (id, legal_entity_id, person_id, leave_type_id, as_of, opening_days, accrued, taken,
        adjusted, available, contract_year_anchor, source, reason_code_id)
     VALUES ($1, $2, $3, $4, $5::date, $6::numeric, 0, 0, 0,
             ($6::numeric + 0 - 0 + 0), $7::date, 'opening', $8)`,
    [row.id, row.legalEntityId, row.personId, row.leaveTypeId, row.asOf, row.openingDays, row.anchor, row.reasonCodeId],
  )
}

/**
 * One ledger MOVEMENT. `taken`/`adjusted` are signed deltas and `available` is that
 * row's own sum (0506's `leave_balance_arithmetic`), so the person-type balance is the
 * SUM over rows.
 */
export async function insertBalanceMovement(
  tx: Tx,
  row: {
    id: string
    legalEntityId: string
    personId: string
    leaveTypeId: string
    asOf: string
    anchor: string
    accrued: string
    taken: string
    unpaidDays?: string
    adjusted: string
    source: 'request' | 'adjustment' | 'accrual'
    reasonCodeId: string | null
    leaveRequestId?: string | null
    leaveCorrectionId?: string | null
    leaveEventId?: string | null
    reversesLeaveBalanceId?: string | null
    unpaidDaysReversed?: string
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO leave_balance
       (id, legal_entity_id, person_id, leave_type_id, as_of, opening_days, accrued, taken,
        adjusted, available, contract_year_anchor, source, reason_code_id, unpaid_days,
        leave_request_id, leave_correction_id, leave_event_id, reverses_leave_balance_id,
        unpaid_days_reversed)
     VALUES ($1, $2, $3, $4, $5::date, 0, $6::numeric, $7::numeric, $8::numeric,
             (0 + $6::numeric - $7::numeric + $8::numeric), $9::date, $10, $11, $12::numeric,
             $13, $14, $15, $16, $17::numeric)`,
    [
      row.id,
      row.legalEntityId,
      row.personId,
      row.leaveTypeId,
      row.asOf,
      row.accrued,
      row.taken,
      row.adjusted,
      row.anchor,
      row.source,
      row.reasonCodeId,
      row.unpaidDays ?? '0',
      row.leaveRequestId ?? null,
      row.leaveCorrectionId ?? null,
      row.leaveEventId ?? null,
      row.reversesLeaveBalanceId ?? null,
      row.unpaidDaysReversed ?? '0',
    ],
  )
}
