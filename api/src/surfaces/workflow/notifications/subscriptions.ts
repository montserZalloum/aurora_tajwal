import { onboardingSubmittedHooks, type OnboardingSubmittedEvent } from '../../../kernel/identity/index.js'
import { deviceAlertHooks, type DeviceAlertEvent } from '../../../operations/attendance/index.js'
import {
  classificationCoverageHooks,
  type ClassificationCoverageOpenedEvent,
} from '../../../operations/classification/index.js'
import type { Tx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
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
  classificationCoverageHooks.register(
    'workflow_notifications_classification_coverage',
    async (event: ClassificationCoverageOpenedEvent) => {
      const { rows } = await event.tx.query<{ name_ar: string }>(
        'SELECT name_ar FROM department WHERE id = $1 AND legal_entity_id = $2',
        [event.departmentId, event.legalEntityId],
      )
      const departmentName = rows[0]?.name_ar ?? event.departmentId
      const link = `/payroll/close?department=${encodeURIComponent(event.departmentId)}&period=${encodeURIComponent(event.period)}`
      const dedupeKey = `classification_missing:${event.departmentId}:${event.period}:${today()}`
      const base = {
        kind: 'classification_missing' as const,
        entity: { type: 'review_queue_item' as const, id: event.itemId },
        link,
        dedupeKey,
      }
      const router = createNotificationRouter()
      await router.notify(
        {
          ...base,
          severity: 'warning',
          recipients: {
            roleCode: 'payroll_accountant',
            scope: { kind: 'department', ref: event.departmentId },
          },
          titleAr: 'تصنيف الشهر غير مكتمل',
          bodyAr: `لم يكتمل تصنيف سجلات الحضور لقسم «${departmentName}» عن شهر ${event.period}. يلزم استكماله قبل إقفال الرواتب.`,
        },
        event.tx,
      )
      await router.notify(
        {
          ...base,
          severity: 'info',
          recipients: {
            roleCode: 'project_manager',
            scope: { kind: 'department', ref: event.departmentId },
          },
          titleAr: 'تنبيه: تصنيف الشهر غير مكتمل',
          bodyAr: `التصنيف غير مكتمل لقسم «${departmentName}» عن شهر ${event.period}. يتولى محاسب الرواتب استكماله.`,
        },
        event.tx,
      )
    },
  )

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

  /**
   * E-7 — an onboarding draft SUBMITTED is an assignment into HR's review queue
   * (spec §2.4; `assignment` is the `NOTIFICATION_KINDS` member `notifyLeaveDecider`
   * in `employee-portal.service.ts` also reads a submission as, since there is no
   * dedicated "waiting for a person" kind).
   *
   * THE ARROW IS WORKFLOW → IDENTITY, never the reverse (CONVENTIONS §1):
   * `kernel/identity`'s `submit()` runs `onboardingSubmittedHooks` inside its own
   * transaction and this module registers the consumer at boot, so identity never
   * imports `surfaces/workflow`. The `tx` travels on the event, so the
   * `notification` row commits or rolls back with the draft that caused it.
   *
   * THE DEDUPE KEY CARRIES `submitted_at` ON PURPOSE. A draft HR rejected is
   * RE-submitted by the engineer — that is the whole point of telling him what to
   * re-photograph — and the second submission must notify HR AGAIN, so the key has
   * to differ between two submissions of one draft. It must not differ for the SAME
   * submission, so a retry is skipped by the router's own dedupe
   * (`notification_dedupe`, PD-456). `id + submitted_at` is exactly that pair.
   *
   * `link` is the app's E-7 review destination: `/employee/field-onboarding?draft=`.
   * This file is the first producer to write one.
   */
  onboardingSubmittedHooks.register(
    'workflow_notifications_onboarding',
    async (event: OnboardingSubmittedEvent) => {
      const { draft } = event
      const personNameAr =
        draft.person_name_ar ?? (await readPersonNameAr(event.tx, draft.person_id))
      const siteNameAr = await readSiteNameAr(event.tx, draft.site_id)
      await createNotificationRouter().notify(
        {
          kind: 'assignment',
          severity: 'info',
          entity: { type: 'onboarding_draft', id: draft.id },
          recipients: { roleCode: 'hr', scope: { kind: 'site', ref: draft.site_id } },
          titleAr: 'تسجيل ميداني جديد بانتظار اعتماد الموارد البشرية',
          bodyAr: `سُجّل «${personNameAr}» في موقع «${siteNameAr}» ميدانياً وبانتظار الاعتماد ومنح الرقم الوظيفي`,
          dedupeKey: `assignment:onboarding_draft:${draft.id}:${draft.submitted_at}`,
          link: `/employee/field-onboarding?draft=${draft.id}`,
        },
        event.tx,
      )
    },
  )
}

/** `site.name_ar` for the notification body. The site is NOT NULL on the draft
 *  (0104), so a miss here is a defect; the id is a last resort that still names a
 *  place rather than dropping the alert. */
async function readSiteNameAr(tx: Tx, siteId: string): Promise<string> {
  const { rows } = await tx.query<{ name_ar: string }>(
    'SELECT name_ar FROM site WHERE id = $1',
    [siteId],
  )
  return rows[0]?.name_ar ?? siteId
}

/** `person.name_ar` — the DRAFT's `person_name_ar` snapshot is the primary
 *  source; this is the fallback for a row whose label snapshot came back empty. */
async function readPersonNameAr(tx: Tx, personId: string): Promise<string> {
  const { rows } = await tx.query<{ name_ar: string }>(
    'SELECT name_ar FROM person WHERE id = $1',
    [personId],
  )
  return rows[0]?.name_ar ?? personId
}
