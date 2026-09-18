import type { Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'

/**
 * The device-alert hook point (P6-T08, spec §2.11 "device-silent subscribes to the
 * phase-3 device-health event"; §7.7/0304's own comment: "Rows plus SSE in this phase;
 * phase 6 routes them into the notification centre").
 *
 * `silence.job.ts` runs this INSIDE its own transaction, once per `device_alert` row it
 * actually raises (never on one an `ON CONFLICT` skipped), and the workflow module
 * registers the one consumer at boot — the same shape `attendanceRecordWriteHooks`
 * (`records/write-hooks.ts`) uses for classification, and the same reason: the allowed
 * import direction is workflow → attendance (CONVENTIONS §1), so attendance must never
 * import `surfaces/workflow` to notify anyone, and this registry is how it doesn't have
 * to. `tx` travels on the event so the subscriber's own `notification`/
 * `notification_dedupe` writes commit or roll back together with the alert row that
 * caused them.
 */
export type DeviceAlertEvent = {
  /** The job's own transaction — the hook joins it, never opens one. */
  tx: Tx
  deviceId: string
  deviceLabel?: string
  siteId: string
  /** `device_alert.notified_role_id` — nullable (`device_alert_rule.escalates_to_role_id`
   *  is nullable, 0304): a rule with no escalation target raises the alert but names
   *  nobody to notify, and the subscriber does nothing for it. */
  notifiedRoleId: string | null
  /** ISO instant — the job's own `asOf`, never the wall clock (silence.job.ts's header). */
  raisedAt: string
}

export const deviceAlertHooks = createHookRegistry<DeviceAlertEvent>('device_alert')
