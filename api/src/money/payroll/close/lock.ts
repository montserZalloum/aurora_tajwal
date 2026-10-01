import type { PeriodLock } from '../../../operations/classification/index.js'
import { appPool } from '../../../platform/db/pool.js'

/**
 * P5-T15 — the `accounting_period` `PeriodLock` (spec §2.9; migration 0502; P4-FIX-12b).
 *
 * Phase 4 declares the shape (`PeriodLockShape`, `runner.ts:87`) and ships `NeverLocked`;
 * this is the real lock a closed/proposed month installs. A contract-day is locked when the
 * contract's DEPARTMENT has an `accounting_period` for the date's calendar month whose
 * status is `closed` or `proposed` — the classification runner reports `locked_skipped` and
 * writes no `day_classification` row. A proposal stays frozen until withdrawn; after close
 * the change routes through فروقات, spec §2.9.
 *
 * `install()` runs once per process from `PayrollPeriodModule`'s constructor, on BOTH the
 * payroll barrel's registry and classification's process-level `setPeriodLock`, so the
 * runner, the trigger dispatcher and the attendance write hook all see it.
 */
export function createAccountingPeriodLock(): PeriodLock {
  return {
    async isLocked(contractId: string, entryDate: string): Promise<boolean> {
      const { rows } = await appPool().query(
        `SELECT 1
           FROM employment_contract ec
           JOIN accounting_period ap ON ap.department_id = ec.department_id
          WHERE ec.id = $1
            AND ap.status IN ('closed', 'proposed')
            AND ap.year_month = to_char($2::date, 'YYYY-MM')
          LIMIT 1`,
        [contractId, entryDate],
      )
      return rows.length > 0
    },
  }
}
