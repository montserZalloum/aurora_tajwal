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

/** Use the same per-contract transaction lock as migration 1295's allowance trigger. */
export async function lockPayrollAllowanceContracts(
  tx: Queryable,
  contractIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(contractIds)].toSorted()
  if (ids.length === 0) return
  for (const contractId of ids) {
    await tx.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('payroll:allowance:' || $1, 0))`,
      [contractId],
    )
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
