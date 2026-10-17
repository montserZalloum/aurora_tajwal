import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type pg from 'pg'

export const STALE_ALLOWANCE_REASON = 'payroll_run_stale_allowance' as const
export const STALE_ALLOWANCE_MESSAGE_AR =
  'تغيّرت بيانات البدلات بعد آخر احتساب. أعد احتساب الرواتب قبل المتابعة.'

type Queryable = Pick<pg.Pool, 'query'>

export type PayrollRunAllowanceFreshness = {
  run_id: string
  frozen: boolean
  allowance_stale_at: string | null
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

/** Use the same ordered per-contract transaction locks as migration 1295's trigger. */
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

export async function payrollRunAllowanceFreshness(
  tx: Queryable,
  runId: string,
): Promise<PayrollRunAllowanceFreshness | null> {
  const { rows } = await tx.query<{
    id: string
    frozen: boolean
    allowance_stale_at: Date | string | null
  }>(
    `SELECT id, frozen, allowance_stale_at FROM payroll_run WHERE id = $1`,
    [runId],
  )
  const row = rows[0]
  if (!row) return null
  return {
    run_id: row.id,
    frozen: row.frozen,
    allowance_stale_at: row.allowance_stale_at instanceof Date
      ? row.allowance_stale_at.toISOString()
      : row.allowance_stale_at,
  }
}

export function staleAllowanceRunError(runId: string, staleAt?: string | null): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: STALE_ALLOWANCE_MESSAGE_AR,
    messageEn: 'recurring allowances changed after this payroll calculation; recompute payroll before proceeding',
    details: {
      reason: STALE_ALLOWANCE_REASON,
      run_id: runId,
      ...(staleAt ? { allowance_stale_at: staleAt } : {}),
    },
  })
}

/** The shared service guard; frozen snapshots are historical and deliberately bypass it. */
export async function assertPayrollRunAllowanceFresh(
  tx: Queryable,
  runId: string,
): Promise<PayrollRunAllowanceFreshness> {
  const freshness = await payrollRunAllowanceFreshness(tx, runId)
  if (!freshness) throw new Error(`payroll run ${runId} does not exist`)
  if (!freshness.frozen && freshness.allowance_stale_at !== null) {
    throw staleAllowanceRunError(runId, freshness.allowance_stale_at)
  }
  return freshness
}

export async function assertPayrollRunsAllowanceFresh(
  tx: Queryable,
  runIds: readonly string[],
): Promise<void> {
  for (const runId of [...new Set(runIds)].toSorted()) {
    await assertPayrollRunAllowanceFresh(tx, runId)
  }
}
