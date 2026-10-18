import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type pg from 'pg'
import type { Tx } from '../../../platform/db/tx.js'

export const STALE_ALLOWANCE_REASON = 'payroll_run_stale_allowance' as const
export const STALE_LEAVE_CORRECTION_REASON = 'payroll_run_stale_leave_correction' as const
export const OUTDATED_FROZEN_RUN_REASON = 'payroll_run_input_changed_after_freeze' as const
export const STALE_ALLOWANCE_MESSAGE_AR =
  'تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب قبل المتابعة.'
export const STALE_LEAVE_CORRECTION_MESSAGE_AR =
  'صُحّحت إجازة معتمدة بعد آخر احتساب. أعد احتساب الرواتب قبل المتابعة.'

type Queryable = Pick<pg.Pool, 'query'>

export type PayrollInputChangeSource = {
  kind: 'allowance' | 'leave_correction'
  id: string
  operation: string
}

export type PayrollRunAllowanceFreshness = {
  run_id: string
  frozen: boolean
  allowance_stale_at: string | null
  input_change_at: string | null
  input_change_kind: PayrollInputChangeSource['kind'] | null
}

/** Lock the run's period/cycle row before taking any contract allowance locks. */
export async function lockPayrollRunSubject(tx: Queryable, runId: string): Promise<void> {
  const { rows } = await tx.query<{
    accounting_period_id: string | null
    pay_cycle_id: string | null
  }>(
    'SELECT accounting_period_id, pay_cycle_id FROM payroll_run WHERE id = $1',
    [runId],
  )
  const subject = rows[0]
  if (!subject) throw new Error(`payroll run ${runId} does not exist`)
  if (subject.pay_cycle_id) {
    await tx.query('SELECT id FROM pay_cycle WHERE id = $1 FOR UPDATE', [subject.pay_cycle_id])
    return
  }
  if (subject.accounting_period_id) {
    await tx.query('SELECT id FROM accounting_period WHERE id = $1 FOR UPDATE', [subject.accounting_period_id])
    return
  }
  throw new Error(`payroll run ${runId} has no accounting period or pay cycle`)
}

/** Use the same ordered per-contract transaction locks as migration 1295/1297. */
export async function lockPayrollAllowanceContracts(
  tx: Queryable,
  contractIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(contractIds)].toSorted()
  if (ids.length === 0) return
  await tx.query(
    `WITH ordered_contracts AS MATERIALIZED (
       SELECT DISTINCT contract_id
         FROM unnest($1::text[]) AS candidates(contract_id)
        ORDER BY contract_id
     )
     SELECT pg_advisory_xact_lock(hashtextextended('payroll:allowance:' || contract_id, 0))
       FROM ordered_contracts
      ORDER BY contract_id`,
    [ids],
  )
}

export async function markPayrollRunsForInputChange(
  tx: Tx,
  input: {
    legalEntityId: string
    contractIds: readonly string[]
    from: string
    to: string
    source: PayrollInputChangeSource
    actorId: string | null
  },
): Promise<{ staleRunIds: string[]; outdatedFrozenRunIds: string[] }> {
  if (input.contractIds.length === 0) return { staleRunIds: [], outdatedFrozenRunIds: [] }
  const contracts = [...new Set(input.contractIds)].toSorted()
  await tx.query(
    `SELECT set_config('tajwal.payroll_input_actor_id', $1, true)`,
    [input.actorId ?? ''],
  )
  const { rows: changed } = await tx.query<{
    run_id: string
    frozen: boolean
  }>(
    `SELECT * FROM payroll_mark_runs_for_input_change(
       $1, $2::text[], $3::date, $4::date, $5, $6, $7, $8
     )`,
    [
      input.legalEntityId,
      contracts,
      input.from,
      input.to,
      input.source.kind,
      input.source.id,
      input.source.operation,
      null,
    ],
  )
  const unique = new Map(changed.map((row) => [row.run_id, row.frozen]))
  return {
    staleRunIds: [...unique].filter(([, frozen]) => !frozen).map(([id]) => id).toSorted(),
    outdatedFrozenRunIds: [...unique].filter(([, frozen]) => frozen).map(([id]) => id).toSorted(),
  }
}

export async function payrollRunAllowanceFreshness(
  tx: Queryable,
  runId: string,
): Promise<PayrollRunAllowanceFreshness | null> {
  const { rows } = await tx.query<{
    id: string
    frozen: boolean
    allowance_stale_at: Date | string | null
    input_change_at: Date | string | null
    input_change_kind: PayrollInputChangeSource['kind'] | null
  }>(
    `SELECT r.id, r.frozen, r.allowance_stale_at, r.input_change_at,
            (SELECT e.source_kind FROM payroll_run_input_change_event e
              WHERE e.payroll_run_id = r.id
              ORDER BY e.recorded_at DESC, e.id DESC LIMIT 1) AS input_change_kind
       FROM payroll_run r WHERE r.id = $1`,
    [runId],
  )
  const row = rows[0]
  if (!row) return null
  const instant = (value: Date | string | null) =>
    value instanceof Date ? value.toISOString() : value
  return {
    run_id: row.id,
    frozen: row.frozen,
    allowance_stale_at: instant(row.allowance_stale_at),
    input_change_at: instant(row.input_change_at),
    input_change_kind: row.input_change_kind,
  }
}

export function staleAllowanceRunError(runId: string, staleAt?: string | null): DomainError {
  return stalePayrollRunError(runId, 'P-2', 'allowance', staleAt)
}

export function stalePayrollRunError(
  runId: string,
  screen: 'P-2' | 'P-10' | 'P-11' | 'P-12',
  kind: PayrollInputChangeSource['kind'] | null,
  changedAt?: string | null,
): DomainError {
  const screenName = payrollInputScreenNameAr(screen)
  const leave = kind === 'leave_correction'
  const causeAr = leave
    ? 'صُحّحت إجازة معتمدة'
    : 'تغيّرت علاوة'
  const reason = leave ? STALE_LEAVE_CORRECTION_REASON : STALE_ALLOWANCE_REASON
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: `${causeAr} بعد آخر احتساب. افتح شاشة «${screenName}» وأعد احتساب الرواتب قبل المتابعة.`,
    messageEn: leave
      ? 'an approved leave was corrected after this payroll calculation; recompute payroll before proceeding'
      : 'recurring allowances changed after this payroll calculation; recompute payroll before proceeding',
    details: {
      reason,
      run_id: runId,
      ...(changedAt ? { input_change_at: changedAt } : {}),
    },
  })
}

export function outdatedFrozenRunError(runId: string, screen: 'P-2' | 'P-12' | 'P-10' | 'P-11'): DomainError {
  const screenName = payrollInputScreenNameAr(screen)
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: `تغيّرت بيانات الرواتب بعد تجميد النسخة. افتح شاشة «${screenName}»: أعد احتساب نسخة دفع جديدة وجمّدها قبل المتابعة.`,
    messageEn:
      'a financially relevant payroll input changed after this payment run was frozen; recompute and freeze a new payment sequence before proceeding',
    details: { reason: OUTDATED_FROZEN_RUN_REASON, run_id: runId },
  })
}

function payrollInputScreenNameAr(screen: 'P-2' | 'P-10' | 'P-11' | 'P-12'): string {
  switch (screen) {
    case 'P-2': return 'تشغيل الرواتب'
    case 'P-10': return 'الصرف وتعليمات الدفع'
    case 'P-11': return 'إقفال الفترة'
    case 'P-12': return 'تجميع التسوية'
  }
}

/** Shared guards for P-2 freeze, P-12 assembly/settlement and P-10 file operations. */
export async function assertPayrollRunAllowanceFresh(
  tx: Queryable,
  runId: string,
  screen: 'P-2' | 'P-12' | 'P-10' | 'P-11' = 'P-2',
): Promise<PayrollRunAllowanceFreshness> {
  const freshness = await payrollRunAllowanceFreshness(tx, runId)
  if (!freshness) throw new Error(`payroll run ${runId} does not exist`)
  if (freshness.frozen && freshness.input_change_at !== null) {
    throw outdatedFrozenRunError(runId, screen)
  }
  if (!freshness.frozen && (freshness.input_change_at !== null || freshness.allowance_stale_at !== null)) {
    throw stalePayrollRunError(
      runId,
      screen,
      freshness.input_change_kind ?? 'allowance',
      freshness.input_change_at ?? freshness.allowance_stale_at,
    )
  }
  return freshness
}

export async function assertPayrollRunsAllowanceFresh(
  tx: Queryable,
  runIds: readonly string[],
  screen: 'P-12' | 'P-10' = 'P-12',
): Promise<void> {
  for (const runId of [...new Set(runIds)].toSorted()) {
    await assertPayrollRunAllowanceFresh(tx, runId, screen)
  }
}
