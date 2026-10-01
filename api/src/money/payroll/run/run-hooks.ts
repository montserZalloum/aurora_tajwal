import type { WriteContext } from '../../../platform/db/repository.js'
import type { Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'

/**
 * E2E-R02-014 — payroll's OWN registry for a run reaching a finished status (CONVENTIONS
 * §1: the arrow is `WFL → PAY`/`WFL → DIS`, never the reverse; `money/disbursement`'s own
 * header: "money/disbursement imports money/payroll ... and NEVER the reverse"). A newer
 * completed (or halted — PD-406: a halted run is a finished run) run and a newly frozen
 * payment run can refresh the month's settlements, but `money/payroll/run` cannot import `money/disbursement` to do
 * it directly, so it fires this event and lets `surfaces/workflow` (which is allowed to
 * import both) register the disbursement-side reaction — the identical shape
 * `close/close-hooks.ts` already uses for the close.
 *
 * `compute.ts`'s `computeRun` fires this AFTER its own transaction commits, in a SEPARATE
 * transaction (`tx` below is that follow-up transaction, not the run's own): a defect in a
 * registered consumer must never roll back — or, worse, relabel via the caller's
 * `catch { markRunFailed }` — a run that has already, correctly, finished.
 */
export type RunFinishedEvent = {
  tx: Tx
  runId: string
  legalEntityId: string
  accountingPeriodId: string | null
  payCycleId: string | null
  status: 'completed' | 'halted' | 'frozen'
  actor: WriteContext
}

export const runFinishedHooks = createHookRegistry<RunFinishedEvent, void>('payroll_run_finished')
