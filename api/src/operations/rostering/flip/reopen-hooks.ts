import type { Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'

/**
 * P6-T04 ADDITIVE — the flip's own re-open trigger (FR-ROS-6, spec §2.2's last bullet:
 * "phase 2's flip service calls workflow.reopen(records, reason = flip); the client item,
 * if any, is re-opened too").
 *
 * NOT `ApprovalReopenSource` (this barrel's `index.ts`). That seam is PINNED to
 * `NoApprovals` by a landed phase-2 gate (`gates/p2/g4-single-employee-midmonth-flip
 * .spec.ts`: "an empty re-open list … with `source = NoApprovals`", asserted against
 * `preview.reopen_source` and `flip_preview.preview_report.reopen_source` — a real
 * `ApprovalReopenSource` there would turn that gate red). This hook is therefore a
 * SEPARATE, additive registry `flip/confirm.ts` fires inside its own transaction — it
 * changes nothing about `preview`/`ApprovalReopenSource`, only what `confirm` does after
 * its own writes commit-or-rollback together — mirroring `operations/attendance`'s
 * `attendanceRecordWriteHooks` (`records/write-hooks.ts`, P4-FIX-12a) for the identical
 * reason: `surfaces/workflow` registers ONE consumer at boot
 * (`subscriptions/edits.ts`) without `operations/rostering` importing anything from
 * `surfaces/workflow` (CONVENTIONS §1 — the arrow is workflow → rostering, never the
 * reverse).
 */
export type FlipReopenEvent = {
  /** The confirm's own transaction — the hook joins it, never opens one. */
  tx: Tx
  legalEntityId: string
  contractId: string
  personId: string
  /** The confirming actor (`WriteContext.actorId`) — carried so a subscriber can write an
   *  `approval_action` row (`actor_id` is `NOT NULL`); not part of the flip's own domain
   *  data, just who to attribute a system-triggered reopen to. */
  actorId: string
  /** The date(s) from which the flip's pattern change is in effect — every EXISTING
   *  attendance_record for this contract on/after the EARLIEST of these is "touched"
   *  (the same open-ended "from" `ApprovalReopenSource.touchedApprovedDays` takes).
   *  Usually one element (`effective_from`). */
  dates: readonly string[]
}

export const flipHooks = createHookRegistry<FlipReopenEvent>('rostering_flip')
