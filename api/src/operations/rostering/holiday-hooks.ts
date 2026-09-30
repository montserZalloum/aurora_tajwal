import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import { createHookRegistry } from '../../platform/hooks.js'

/**
 * P4-FIX-12c / PD-619 — the holiday classification hook point (spec §2.9).
 *
 * A CLIENT RECOGNITION CHANGE IS NOT A ROSTER CHANGE, so it does not ride the refresh queue:
 * `setRecognition()` writes `client_holiday_recognition` only. Confirmation and archival
 * also leave a REST `pattern_day` unchanged. All are classification triggers, so the writer DECLARES the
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
 * PD-619: a recognised holiday on a REST cover is a phase-4 input even though that
 * cover keeps its kind. Recognition events select one client's contracts; confirmation
 * and archival events omit that restriction and select the holiday date for all clients.
 */
export type HolidayRecognitionEvent = {
  /** The writer's own transaction — the hook joins it, never opens one. */
  tx: Tx
  legalEntityId: string
  holidayId: string
  /** The holiday's own `yyyy-MM-dd`; the affected date the recognition answers for. */
  date: string
  /** The commercial contracts whose recognition this write set. */
  /** Absent for confirmation/archive: every client on the date can be affected. */
  commercialContractIds?: readonly string[]
  ctx: WriteContext
}

export const holidayRecognitionHooks = createHookRegistry<HolidayRecognitionEvent>(
  'holiday_recognition',
)
