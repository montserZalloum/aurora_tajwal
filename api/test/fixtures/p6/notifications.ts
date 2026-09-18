import type { NotificationKind, NotificationSeverity } from '@tajwal/contracts'
import type { TestApp } from '../../support/app.js'
import type { RoleCode } from '../../authz/matrix.js'
import { ownerPool } from '../../setup.js'
import { fixtureId } from '../p0/index.js'
import { seedStationActor, type StationActorFixture } from './actors.js'

/**
 * P6-T02-C — `notification` fixtures (spec §1.4, §2.11; PD-456). `seedNotificationFixture`
 * writes the row DIRECTLY (`notification` + its `notification_dedupe` side table, in that
 * order — the router's own rule, 0606's header) as the SUBJECT of M10's read / read-all /
 * unread-count cases (ORCHESTRATION §2.5 A: a fixture creates the subject, never the
 * outcome — the PRODUCER side of M10 is asserted through the real barrel, never through
 * this file).
 */

let sequence = 0

export type SeedNotificationFixtureOptions = {
  recipientUserId: string
  kind: NotificationKind
  severity?: NotificationSeverity
  titleAr?: string
  bodyAr?: string
  entityType?: string | null
  entityId?: string | null
  link?: string | null
  /** ISO instant. Defaults to `now()`. */
  createdAt?: string
  readAt?: string | null
  dedupeKey?: string
  sourceRef?: Record<string, unknown>
}

export type NotificationFixture = {
  id: string
  createdAt: string
  dedupeKey: string
}

/** One `notification` row + its `notification_dedupe` row, inserted directly — never
 *  through `NotificationRouter.notify` (P6-T08 owes it; this is the fixture, not the SUT). */
export async function seedNotificationFixture(
  options: SeedNotificationFixtureOptions,
): Promise<NotificationFixture> {
  sequence += 1
  const id = fixtureId('NOTIFP6C', sequence)
  const createdAt = options.createdAt ?? new Date().toISOString()
  const dedupeKey = options.dedupeKey ?? `${options.kind}:${options.recipientUserId}:${id}`
  const pool = ownerPool()

  // PD-456: the dedupe row is inserted FIRST, in the same transaction the router uses —
  // this fixture mirrors that order even though it writes no transaction of its own,
  // because `notification_dedupe.dedupe_key` is the PRIMARY KEY a second call with the
  // same key must collide on, exactly as a real router skip would.
  await pool.query(
    `INSERT INTO notification_dedupe (dedupe_key, notification_id, created_at)
     VALUES ($1, $2, $3::timestamptz)`,
    [dedupeKey, id, createdAt],
  )
  await pool.query(
    `INSERT INTO notification
       (id, recipient_user_id, kind, severity, title_ar, body_ar, entity_type, entity_id,
        link, created_at, read_at, dedupe_key, source_ref)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz, $11::timestamptz, $12, $13::jsonb)`,
    [
      id,
      options.recipientUserId,
      options.kind,
      options.severity ?? 'info',
      options.titleAr ?? 'إشعار اختبار — P6-T02-C',
      options.bodyAr ?? 'نص إشعار الاختبار',
      options.entityType ?? null,
      options.entityId ?? null,
      options.link ?? null,
      createdAt,
      options.readAt ?? null,
      dedupeKey,
      JSON.stringify(options.sourceRef ?? {}),
    ],
  )
  return { id, createdAt, dedupeKey }
}

export type NotificationDbRow = {
  id: string
  recipient_user_id: string
  kind: NotificationKind
  severity: NotificationSeverity
  title_ar: string
  body_ar: string
  entity_type: string | null
  entity_id: string | null
  link: string | null
  created_at: Date
  read_at: Date | null
  dedupe_key: string
  source_ref: Record<string, unknown> | null
}

/** A read-back through the owner pool — the column is the thing under test, never the
 *  fixture's own in-memory return value (ORCHESTRATION §2.5 A). */
export async function readNotifications(recipientUserId: string): Promise<NotificationDbRow[]> {
  const { rows } = await ownerPool().query<NotificationDbRow>(
    `SELECT id, recipient_user_id, kind, severity, title_ar, body_ar, entity_type, entity_id,
            link, created_at, read_at, dedupe_key, source_ref
       FROM notification
      WHERE recipient_user_id = $1
      ORDER BY created_at, id`,
    [recipientUserId],
  )
  return rows
}

export type SeedRecipientsForOptions = {
  roleCode: RoleCode
  scopes: Array<{ kind: string; ref: string }>
  n?: number
}

/** `n` staff accounts holding `roleCode`'s matrix grants, scoped identically — the pool a
 *  role-within-scope notification (station SLA breach, close-state change, …) expands to.
 *  Thin wrapper over `seedStationActor` (P6-T02-A's own fixture), named for what M9/M10
 *  need it for: a recipient SET, not one actor. */
export async function seedRecipientsFor(
  app: TestApp,
  options: SeedRecipientsForOptions,
): Promise<StationActorFixture[]> {
  const n = options.n ?? 1
  const out: StationActorFixture[] = []
  for (let i = 0; i < n; i += 1) {
    out.push(
      await seedStationActor(app, {
        roleCode: options.roleCode,
        scopes: options.scopes,
        // No explicit `login`: `seedUser`'s own default (`user-${seededUsers}`, the
        // module-level counter every staff account shares) is SHORT and therefore
        // survives `fixtureId`'s 26-character slice intact. A long, role-code-
        // prefixed login here (this fixture's own earlier shape, found in review)
        // pushed the differentiating suffix — the loop index, timestamp, random
        // bytes — past character 26, so `fixtureId` sliced it away and every
        // recipient of the SAME long roleCode collided on `user_account_pkey`.
      }),
    )
  }
  return out
}
