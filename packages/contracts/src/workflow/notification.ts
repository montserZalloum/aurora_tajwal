import { z } from 'zod'
import { id } from '../common.js'
import { instantString } from '../attendance/enums.js'
import { notificationKind, notificationSeverity } from './enums.js'

/**
 * Notifications — the only channel (spec §1.4, §2.11, N-1). `notification` (0606)
 * column for column, plus the list/read routes and the one SSE event `/api/events`
 * pushes (CONVENTIONS §4).
 */

const nonNegativeInt = z.int().nonnegative()

/** `notification` (0606), column for column. `read_at` is the only column the app role
 *  may UPDATE (PD-456, column-level GRANT) — this row schema still types it as an
 *  ordinary field, because the write PATH being narrow is a privilege fact, not a shape
 *  one. */
export const notificationRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  recipient_user_id: id,
  kind: notificationKind,
  severity: notificationSeverity,
  title_ar: z.string().min(1),
  body_ar: z.string().min(1),
  entity_type: z.string().nullable(),
  entity_id: id.nullable(),
  link: z.string().nullable(),
  created_at: instantString,
  read_at: instantString.nullable(),
  dedupe_key: z.string().min(1),
  source_ref: z.record(z.string(), z.unknown()).nullable(),
})
export type NotificationRow = z.infer<typeof notificationRowSchema>

/** `GET /notifications?unread=&kind=&page=&limit=` (spec §4). URL strings coerced the
 *  same way `action.ts`'s `queueQuerySchema` coerces its booleans and paging (PD-294/
 *  PD-300). */
export const notificationsQuerySchema = z.strictObject({
  unread: z.preprocess(
    (v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().optional(),
  ),
  kind: notificationKind.optional(),
  page: z.preprocess(
    (v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v),
    z.int().min(1).default(1),
  ),
  limit: z.preprocess(
    (v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v),
    z.int().min(1).max(200).default(50),
  ),
})
export type NotificationsQuery = z.infer<typeof notificationsQuerySchema>

export const notificationsResponseSchema = z.strictObject({
  rows: z.array(notificationRowSchema),
  total_row_count: nonNegativeInt,
  /** The status bar's bell count — always over the WHOLE set, never the page (INV-9). */
  unread_count: nonNegativeInt,
})
export type NotificationsResponse = z.infer<typeof notificationsResponseSchema>

/** The SSE event `/api/events` pushes on insert (spec §2.11's router, `< 2 s` §7). The
 *  connected client's own query cache invalidates and the bell animates — the full row
 *  is a follow-up `GET`, never carried on the event itself. */
export const notificationSseEventSchema = z.strictObject({
  type: z.literal('notification'),
  id,
  kind: notificationKind,
  title_ar: z.string().min(1),
  created_at: instantString,
})
export type NotificationSseEvent = z.infer<typeof notificationSseEventSchema>
