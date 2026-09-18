import { deviceAlertHooks, type DeviceAlertEvent } from '../../../operations/attendance/index.js'
import { createNotificationRouter } from '../notifications.factories.js'
import { resolveActiveRoleHoldersInScope } from './router.js'

/**
 * P6-T08 — the device-silent subscription (spec §2.11 "device-silent subscribes to the
 * phase-3 device-health event"; §7.7/0304's own comment "phase 6 routes them into the
 * notification centre").
 *
 * Registers ON `operations/attendance`'s `deviceAlertHooks` — never the other way
 * around (CONVENTIONS §1: the allowed arrow is workflow → attendance, the same
 * direction `operations/classification` registers on attendance's write hooks). Called
 * once, at boot, by `WorkflowModule.onModuleInit` — name-keyed, so a second
 * `AppModule` construction (`createTestApp()` per spec file) REPLACES this consumer
 * rather than duplicating it (`platform/hooks.ts`'s own reasoning, PD-335's
 * precedent).
 *
 * RECIPIENTS ARE RESOLVED HERE, not inside `NotificationRouter.notify`'s role-expansion
 * branch, so the dedupe key can be built in spec §1.4's own canonical shape — "key =
 * kind + entity + recipient + day" — with the recipient in the middle:
 * `device_silent:<device_id>:<recipient>:<YYYY-MM-DD>`. `resolveActiveRoleHoldersInScope`
 * is the exact resolver `notify()`'s own `{roleCode, scope}` branch uses, so the two
 * never answer "who holds this role in this scope" differently.
 *
 * SCOPE: always `{kind: 'site', ref: event.siteId}` — `device.site_id` is NOT NULL
 * (0304), so every device has one. The covering-scope rule `router.ts` documents
 * already climbs site → client → legal_entity, so a holder scoped at the ENTITY level
 * is found the same way whether the alert rule that fired was site-specific or
 * entity-wide (`device_alert_rule.site_id IS NULL`) — no separate branch is needed for
 * "the rule was entity-wide" (an earlier reading of this task's own brief; see this
 * task's structured report).
 */
export function registerNotificationSubscriptions(): void {
  deviceAlertHooks.register('workflow_notifications', async (event: DeviceAlertEvent) => {
    if (!event.notifiedRoleId) return

    const { rows } = await event.tx.query<{ code: string }>('SELECT code FROM role WHERE id = $1', [
      event.notifiedRoleId,
    ])
    const roleCode = rows[0]?.code
    if (!roleCode) return

    const day = event.raisedAt.slice(0, 10)
    const recipients = await resolveActiveRoleHoldersInScope(event.tx, roleCode, {
      kind: 'site',
      ref: event.siteId,
    })
    const router = createNotificationRouter()
    const label = event.deviceLabel ?? event.deviceId

    for (const recipient of recipients) {
      await router.notify(
        {
          kind: 'device_silent',
          severity: 'critical',
          entity: { type: 'device', id: event.deviceId },
          recipients: { userIds: [recipient.userAccountId] },
          titleAr: `الجهاز ${label} صامت`,
          bodyAr: `توقف الجهاز ${label} عن الإرسال منذ ما يتجاوز الحد المسموح`,
          dedupeKey: `device_silent:${event.deviceId}:${recipient.userAccountId}:${day}`,
          sourceRef: { site_id: event.siteId },
        },
        event.tx,
      )
    }
  })
}
