import type { NotificationRouter, NotificationService } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P6-T08 — the notification router, the read/mark-read surface, SSE on
 * `/api/events`, and the phase-3 device-silent subscription (`tasks.md` wave 1,
 * spec §2.11). `NotificationRouter.notify` is the seam every OTHER phase-6 lane
 * (escalation, close policy, delegation, external lifecycle) calls across the
 * module boundary once T08 lands — it throws like the rest until then.
 */
export function createNotificationRouter(): NotificationRouter {
  return {
    notify: () => owedBy('NotificationRouter.notify', 'P6-T08'),
  }
}

export function createNotificationService(): NotificationService {
  return {
    list: () => owedBy('NotificationService.list', 'P6-T08'),
    markRead: () => owedBy('NotificationService.markRead', 'P6-T08'),
    markAllRead: () => owedBy('NotificationService.markAllRead', 'P6-T08'),
  }
}
