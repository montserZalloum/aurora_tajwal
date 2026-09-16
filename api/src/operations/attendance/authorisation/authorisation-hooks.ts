import type { OtScopeKind } from '@tajwal/contracts'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'

/**
 * P4-FIX-12c — the overtime authorisation hook point (spec §2.9).
 *
 * AN AUTHORISATION CREATE/REVOKE IS NOT A ROSTER CHANGE, so it does not ride the refresh
 * queue: `overtime_authorization` is not one of 0201's five enqueue tables, and the affected
 * records are a SCOPE × DATE RANGE the queue's (contract, period) grain cannot express (a
 * `department_period` authorisation covers every contract in the department; a
 * `person_period` one a single person across months). Spec §2.9 names it as its own trigger,
 * so the writer DECLARES the hook point here and the classification module REGISTERS the one
 * consumer at boot — the same shape as P4-FIX-12a's `attendanceRecordWriteHooks` and
 * P4-FIX-12b's `ruleSetActivationHooks` (PD-335).
 *
 * THE EVENT CARRIES THE WRITE'S OWN TRANSACTION AND THE REAL SCOPE. A hook runs ON
 * `event.tx`, so the row, its audit event and the `classification_run` the hook opens commit
 * together or not at all. `scope` is the REAL `OtScopeKind` vocabulary and `fromDate`/`toDate`
 * the exact window — `triggers.ts`'s `authorisation_change` mapping turns them into the run's
 * `scope_kind` and one run per month the window spans, so a month-crossing authorisation is
 * not flattened here.
 *
 * Nothing under `operations/attendance` imports `operations/classification`: the allowed
 * direction is classification → attendance.
 *
 * BY SPEC §2.14 an authorisation changes what a record's overtime MEANS (authorised vs
 * unauthorised) but never the roster, so the run re-classifies the covered records through
 * the ordinary split — that is what resolves an open `unauthorised_overtime` item and moves
 * the bucket on a revoke.
 */
export type OvertimeAuthorisationEvent = {
  /** The writer's own transaction — the hook joins it, never opens one. */
  tx: Tx
  legalEntityId: string
  authorisationId: string
  change: 'created' | 'revoked'
  scope: { kind: OtScopeKind; ref: string }
  fromDate: string
  toDate: string
  ctx: WriteContext
}

export const overtimeAuthorisationHooks = createHookRegistry<OvertimeAuthorisationEvent>(
  'overtime_authorisation',
)
