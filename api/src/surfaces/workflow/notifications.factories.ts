import type { NotificationRouter, NotificationService } from './index.js'
import { PgNotificationRouter } from './notifications/router.js'
import { PgNotificationService } from './notifications/service.js'

/**
 * P6-T08 — the notification router, the read/mark-read surface, SSE on
 * `/api/events`, and the phase-3 device-silent subscription (`tasks.md` wave 1,
 * spec §2.11). `NotificationRouter.notify` is the seam every OTHER phase-6 lane
 * (escalation, close policy, delegation, external lifecycle) calls across the
 * module boundary — `notifications/router.ts`/`notifications/service.ts` carry the
 * real bodies; this file is the factory seam the rest of the module (and every
 * other lane) imports.
 */
export function createNotificationRouter(): NotificationRouter {
  return new PgNotificationRouter()
}

export function createNotificationService(): NotificationService {
  return new PgNotificationService()
}
