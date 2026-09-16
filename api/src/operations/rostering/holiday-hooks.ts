import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import { createHookRegistry } from '../../platform/hooks.js'

/**
 * P4-FIX-12c — the holiday recognition hook point (spec §2.9, PD-349).
 *
 * A CLIENT RECOGNITION CHANGE IS NOT A ROSTER CHANGE, so it does not ride the refresh queue:
 * `setRecognition()` writes `client_holiday_recognition` only (no `pattern_day`, no
 * `pattern_assignment`), so 0201's triggers never fire and there is no (contract, period)
 * pair to enqueue. It is still a classification trigger — spec §2.9's «holiday calendar or
 * client recognition change (the affected contracts × dates)» — so the writer DECLARES the
 * hook point here and the classification module REGISTERS the one consumer at boot, the same
 * shape as P4-FIX-12a's `attendanceRecordWriteHooks` and P4-FIX-12b's
 * `ruleSetActivationHooks` (PD-335).
 *
 * THE EVENT CARRIES THE WRITE'S OWN TRANSACTION. A hook runs ON `event.tx` — the same
 * connection `inTransaction` will join — so the recognition upsert, its audit event and
 * every `classification_run` the hook opens commit together or not at all. Nothing under
 * `operations/rostering` imports `operations/classification`: the allowed direction is
 * classification → rostering, and this registry keeps it.
 *
 * BY PD-349 (`operations/classification/day-input.ts`) this changes NO phase-4 input: a
 * `public_holiday` roster cover IS this phase's recognition evidence, and the billing-level
 * `client_holiday_recognition` is what phase 7's calendar source will consume. The consumer
 * still dispatches `holiday_change` with the exact commercial-contract × date selection, and
 * the run reports the affected records `unchanged` — a run that exists and says so, rather
 * than a writer that stays silent.
 */
export type HolidayRecognitionEvent = {
  /** The writer's own transaction — the hook joins it, never opens one. */
  tx: Tx
  legalEntityId: string
  holidayId: string
  /** The holiday's own `yyyy-MM-dd`; the affected date the recognition answers for. */
  date: string
  /** The commercial contracts whose recognition this write set. */
  commercialContractIds: readonly string[]
  ctx: WriteContext
}

export const holidayRecognitionHooks = createHookRegistry<HolidayRecognitionEvent>(
  'holiday_recognition',
)
