import { runFinishedHooks, type RunFinishedEvent } from '../../../money/payroll/index.js'
import { refreshSettlementsForRun } from '../../../money/disbursement/index.js'

/**
 * E2E-R02-014 (CONVENTIONS §1: the arrow is `WFL → PAY`/`WFL → DIS`, never the reverse) —
 * this subscriber is the ONLY place that legally imports both `money/payroll` (the event)
 * and `money/disbursement` (the reaction): `money/payroll/run` cannot import
 * `money/disbursement` directly (`money/disbursement`'s own header), so a newer completed
 * or halted payment run reaches the month's settlements through this registration on
 * `runFinishedHooks` (`money/payroll/run/run-hooks.ts`) — the identical shape
 * `subscriptions/close.ts` already uses for `closeHooks`.
 */
async function onRunFinished(event: RunFinishedEvent): Promise<void> {
  await refreshSettlementsForRun(
    event.tx,
    {
      legalEntityId: event.legalEntityId,
      accountingPeriodId: event.accountingPeriodId,
      payCycleId: event.payCycleId,
    },
    event.actor,
  )
}

export function registerDisbursementRefreshSubscriptions(): void {
  runFinishedHooks.register('workflow_disbursement_refresh', onRunFinished)
}
