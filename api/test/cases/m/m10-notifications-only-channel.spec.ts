import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Subscription } from 'rxjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { notificationsResponseSchema } from '@tajwal/contracts'
import { EventsController } from '../../../src/platform/sse.js'
import { createNotificationRouter } from '../../../src/surfaces/workflow/index.js'
import { reconcileDeviceSilence } from '../../../src/operations/attendance/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { defaultLegalEntityId } from '../../fixtures/p1/index.js'
import { ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { seedChainWorld } from '../../fixtures/p6/index.js'
import {
  readNotifications,
  seedNotificationFixture,
} from '../../fixtures/p6/notifications.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gate.md` §2 (`docs/phases/phase-6-workflow-portals/gate.md:24`), row
 * `m10-notifications-only-channel.spec.ts`:
 *
 *   > `api/package.json` has no mail/SMS transport dependency (grep list:
 *   > `nodemailer`, `sendgrid`, `ses`, `twilio`, `mailgun`, `postmark`); every
 *   > producer in spec §2.11 writes a `notification` row (rejection, assignment,
 *   > escalation, close change, delegation start/end, invitation,
 *   > re-verification, batch completed, device-silent from a simulated phase-3
 *   > event); the SSE stream delivers `{id, kind}` to the connected recipient
 *   > within 2 s; `read` and `read-all` mutate only `read_at`; `notification` is
 *   > partitioned monthly.
 *
 * PD-450/spec §2.11: rejection (M1), escalation (M9), close change (M8),
 * delegation start/end (M4), invitation (M6), batch completed (M3) are each
 * asserted BY their own owning M file — cited here, not re-proven, per the
 * brief's own instruction ("assert the two you own here … the rest by
 * citation").
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** Case 1 is GREEN today (say so — the migration/
 *   dependency fact is already true). Every other case fails on `NotificationRouter
 *   .notify`'s `owedBy` throw, a bounded SSE timeout naming the missing transport,
 *   or a 404 on the notifications routes (`WorkflowModule` unregistered) — never a
 *   fixture error.
 * - **Reaches the writer.** `seedNotificationFixture` is the SUBJECT for cases
 *   4/5 (read/read-all/partitioning) ONLY, never used to fake a producer's row;
 *   the assignment/device-silent cases call the REAL barrel/job.
 * - **Golden not from the SUT.** The dependency grep list is `spec.md §2.11`'s
 *   own five names; the assignment dedupe-key SHAPE is this file's own pin
 *   (flagged below), never inferred from any output.
 * - **Negative control is reachable.** Case 3's second connected user V receiving
 *   nothing is checked against a stream that DID receive something for U in the
 *   same window — never against silence alone.
 * - **Pins sourced.** spec §2.11 (the producer list); `packages/contracts/src/
 *   workflow/notification.ts` (`notificationSseEventSchema`,
 *   `notificationsResponseSchema`); PD-456 (partitioning);
 *   `gates/p6/migration-shape.spec.ts` (T01a, cited for case 5).
 */

const API_PACKAGE_JSON = fileURLToPath(new URL('../../../package.json', import.meta.url))
const MAIL_TRANSPORT_RE = /nodemailer|sendgrid|@aws-sdk\/client-ses|twilio|mailgun|postmark|smtp/i

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

describe('M10 (authored) — notifications, the only channel (spec §2.11, requirements §4.11)', () => {
  it('case 1 — api/package.json has no mail/SMS transport dependency (GREEN today — say so)', () => {
    const pkg = JSON.parse(readFileSync(API_PACKAGE_JSON, 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const names = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]
    const offenders = names.filter((name) => MAIL_TRANSPORT_RE.test(name))
    expect(offenders, `no mail/SMS dependency — found: ${offenders.join(', ') || 'none'}`).toEqual([])
  })

  it("case 2a — assignment: the router expands a role-within-scope to its holders and writes one row per recipient with the dedupe key (dedupe_key shape is THIS FILE'S OWN pin; RED: P6-T08 owes the router)", async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1 })
    const station = world.chain.stations[0]!
    const record = world.records[0]!
    const hour = '2026-05-05T09'
    const dedupeKey = `assignment:${station.id}:${world.actors.supervisor.userAccountId}:${hour}`

    // Orchestrator correction (review of the red wave): the lane had written this case as
    // `rejects.toThrow(/owes it/)` — green today, RED the day T08 lands, the inverse of a
    // test. A red spec asserts tomorrow's behaviour: the router INSERTS.
    const result = await withTransaction((tx) =>
      createNotificationRouter().notify(
        {
          kind: 'assignment',
          severity: 'info',
          entity: { type: 'attendance_record', id: record.id },
          recipients: { roleCode: 'site_supervisor', scope: { kind: 'department', ref: world.org.openDepartmentId } },
          titleAr: 'دخل موضوع محطتك',
          bodyAr: 'سجل جديد دخل محطة الإشراف',
          dedupeKey,
        },
        tx,
      ),
    )
    expect(result.inserted, 'one row for the one supervisor holding the role in scope').toBe(1)

    const rows = await readNotifications(world.actors.supervisor.userAccountId)
    const assignments = rows.filter((r) => r.kind === 'assignment')
    expect(assignments).toHaveLength(1)
    expect(assignments[0]?.dedupe_key).toBe(dedupeKey)
    expect(assignments[0]?.entity_id).toBe(record.id)

    // The same key again in a second transaction → skipped, not duplicated (PD-456).
    const again = await withTransaction((tx) =>
      createNotificationRouter().notify(
        {
          kind: 'assignment',
          severity: 'info',
          entity: { type: 'attendance_record', id: record.id },
          recipients: { roleCode: 'site_supervisor', scope: { kind: 'department', ref: world.org.openDepartmentId } },
          titleAr: 'دخل موضوع محطتك',
          bodyAr: 'سجل جديد دخل محطة الإشراف',
          dedupeKey,
        },
        tx,
      ),
    )
    expect(again.skipped, 'the dedupe side table refuses the second write').toBe(1)
    expect((await readNotifications(world.actors.supervisor.userAccountId)).filter((r) => r.kind === 'assignment')).toHaveLength(1)
  })

  it('case 2b — device-silent: OWNED here, from a REAL phase-3 silence.job run (device_alert + notification) (RED: P6-T08 unimplemented)', async () => {
    const device = await ensureDeviceFixture('P6T02C-M10-DEVICE-01', { connection: 'pull' })
    // enrolled_at is relative to `asOf` below (2026-05-10T12:00+03:00), never to the real
    // wall clock — `silenceFor` measures `asOf - enrolled_at`, and a real-now-relative
    // timestamp would sit AFTER a May-2026 `asOf`, producing a negative (non-breaching) gap.
    await ownerPool().query(
      `UPDATE device SET has_credentials = true,
                          enrolled_at = '2026-05-10T12:00:00+03:00'::timestamptz - interval '40 hours'
        WHERE id = $1`,
      [device.id],
    )
    // Orchestrator correction (review of the red wave): the lane inserted a bare role row
    // that NO user held, so the notification the case asserts had no possible recipient —
    // «reaches the writer» (ORCHESTRATION §2.5 A) needs a holder of `escalates_to_role_id`
    // within scope. One staff account holds the role over the whole entity.
    const holder = await seedUser({
      login: 'm10-2b-holder',
      roles: [{ code: 'p6t02c_m10_role', permissions: [] }],
      scopes: [{ kind: 'legal_entity', ref: await defaultLegalEntityId() }],
    })
    const roleId = holder.roleIds[0]
    expect(roleId, 'the holder carries the escalation role').toBeTruthy()
    await ownerPool().query(
      `INSERT INTO device_alert_rule (id, site_id, silent_hours, escalates_to_role_id, enabled)
       VALUES ('DARP6T02CM10', NULL, 6, $1, true)
       ON CONFLICT (id) DO NOTHING`,
      [roleId],
    )

    const asOf = '2026-05-10T12:00:00+03:00'
    const { raised } = await withTransaction((tx) => reconcileDeviceSilence(tx, asOf))
    expect(raised, 'phase 3\'s real silence job (already implemented, P3-T31)').toBe(1)
    const { rows: alertRows } = await ownerPool().query<{ id: string; notified_role_id: string | null }>(
      `SELECT id, notified_role_id FROM device_alert WHERE device_id = $1 AND kind = 'silent'`,
      [device.id],
    )
    expect(alertRows).toHaveLength(1)

    // NEW (P6-T08): a notification(kind = 'device_silent') to the rule's
    // escalates_to_role_id holders — nothing in the landed job or barrel writes this yet.
    const { rows: notificationRows } = await ownerPool().query<{ recipient_user_id: string; entity_id: string | null }>(
      `SELECT recipient_user_id, entity_id FROM notification WHERE kind = 'device_silent'`,
    )
    expect(
      notificationRows,
      'spec §2.11: device-silent subscribes to the phase-3 device-health event — P6-T08 owes it',
    ).toHaveLength(1)
    expect(notificationRows[0]?.recipient_user_id, 'to the holder of escalates_to_role_id').toBe(holder.id)
    expect(notificationRows[0]?.entity_id, 'naming the device').toBe(device.id)
  })

  it('case 3 — SSE delivers {type: notification, id, kind} to the connected recipient within 2 s; a stream opened by another user sees nothing for it (RED: P6-T08 owes the router and the per-recipient stream)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1 })
    const controller = app.nest.get(EventsController)
    const U = world.actors.supervisor.userAccountId
    const V = world.actors.hr.userAccountId

    // Orchestrator correction (review of the red wave): the lane had written this case as
    // `rejects.toThrow(/owes it/)` on the router AND on the event — green today, red the
    // day T08 lands. A red spec asserts tomorrow: the router inserts and pushes; the
    // stream a session opens carries only ITS OWN notifications. `stream()` takes no
    // request today; T08 gives it one (`@Req()`), so the call is typed loosely here and
    // the principal is what `SessionGuard` puts on the request (`scopeContext.principal`).
    type StreamFor = (request?: { scopeContext: { principal: { userAccountId: string; realm: 'staff' } } }) =>
      import('rxjs').Observable<MessageEvent>
    const streamFor = (userAccountId: string) =>
      (controller.stream as unknown as StreamFor).call(controller, {
        scopeContext: { principal: { userAccountId, realm: 'staff' } },
      })

    function firstNotification(userAccountId: string, boundMs: number): Promise<Record<string, unknown> | null> {
      return new Promise((resolve) => {
        let subscription: Subscription | undefined
        const timer = setTimeout(() => {
          subscription?.unsubscribe()
          resolve(null)
        }, boundMs)
        subscription = streamFor(userAccountId).subscribe({
          next: (message) => {
            const data = (message as { data?: unknown }).data
            if (data && typeof data === 'object' && (data as { type?: unknown }).type === 'notification') {
              clearTimeout(timer)
              subscription?.unsubscribe()
              resolve(data as Record<string, unknown>)
            }
          },
        })
      })
    }

    const uEvent = firstNotification(U, 2000)
    const vEvent = firstNotification(V, 1500)

    const result = await withTransaction((tx) =>
      createNotificationRouter().notify(
        {
          kind: 'batch_completed',
          severity: 'info',
          entity: { type: 'attendance_record', id: world.records[0]!.id },
          recipients: { userIds: [U] },
          titleAr: 'اكتملت الدفعة',
          bodyAr: 'اكتملت دفعة الاعتماد الجماعي',
          dedupeKey: `batch_completed:${world.records[0]!.id}:${U}`,
        },
        tx,
      ),
    )
    expect(result.inserted).toBe(1)

    const received = await uEvent
    expect(received, 'the recipient must see {type: notification, id, kind, title_ar} within the 2 s budget (spec §7)').not.toBeNull()
    expect(received?.kind).toBe('batch_completed')
    expect(typeof received?.id).toBe('string')
    expect(received?.title_ar).toBe('اكتملت الدفعة')
    const row = (await readNotifications(U)).find((r) => r.kind === 'batch_completed')
    expect(row?.id, 'the pushed id IS the inserted row').toBe(received?.id)

    expect(await vEvent, "the OTHER user's stream must never carry U's notification").toBeNull()
  })

  it('case 4 — POST /notifications/{id}/read mutates only read_at; U cannot mark V\'s (404); read-all touches only U\'s; unread_count/total_row_count (RED: route unregistered)', async () => {
    const u = await app.asStaff()
    const v = await app.asStaff()
    const n1 = await seedNotificationFixture({ recipientUserId: u.userAccountId, kind: 'sla_breach' })
    const n2 = await seedNotificationFixture({ recipientUserId: u.userAccountId, kind: 'sla_breach' })
    const vNotification = await seedNotificationFixture({ recipientUserId: v.userAccountId, kind: 'sla_breach' })
    const before = (await readNotifications(u.userAccountId)).find((r) => r.id === n1.id)!

    await expectPagedList(u.agent, '/api/notifications', {
      query: { unread: true },
      limit: 1,
      orderKey: 'id',
      totalsKeys: ['unread_count'],
    })

    const read = await u.agent.post(`/api/notifications/${n1.id}/read`).send({})
    expect(read.status, `mark-read — got ${read.status} (${read.text})`).toBe(200)
    const after = (await readNotifications(u.userAccountId)).find((r) => r.id === n1.id)!
    expect(after.read_at, 'read_at is now set').not.toBeNull()
    for (const key of Object.keys(before) as Array<keyof typeof before>) {
      if (key === 'read_at') continue
      expect(after[key], `only read_at may change — ${String(key)} moved`).toEqual(before[key])
    }

    const cannotMarkOthers = await u.agent.post(`/api/notifications/${vNotification.id}/read`).send({})
    expect(cannotMarkOthers.status, 'the recipient predicate — never 403, a 404 (the row is not U\'s)').toBe(404)

    const readAll = await u.agent.post('/api/notifications/read-all').send({})
    expect(readAll.status).toBe(200)
    const uAfterAll = await readNotifications(u.userAccountId)
    expect(uAfterAll.every((r) => r.read_at !== null), 'all of U\'s are read').toBe(true)
    const vAfterAll = await readNotifications(v.userAccountId)
    expect(vAfterAll.find((r) => r.id === vNotification.id)?.read_at, 'none of V\'s moved').toBeNull()

    const list = await u.agent.get('/api/notifications?unread=true')
    expect(list.status).toBe(200)
    const listBody = notificationsResponseSchema.parse(list.body)
    expect(listBody.totals.unread_count, 'INV-9: over the WHOLE set, never the page').toBe(0)
    expect(listBody.total_row_count).toBeGreaterThanOrEqual(2)
    void n2
  })

  it('case 5 — notification is partitioned monthly on created_at (cited — T01a already asserts this; one line here)', async () => {
    // CITED, GREEN: `gates/p6/migration-shape.spec.ts` ("ensure_month_partitions('notification',
    // …) has created this month's partition") already proves this at the migration level
    // (a1d4345). This is the gate.md-named row's own one-line restatement, not a duplicate
    // suite.
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM pg_class WHERE relname = 'notification' AND relkind = 'p'`,
    )
    expect(Number(rows[0]?.n), 'notification is a partitioned table (relkind p) — 0601-adjacent, 0606').toBe(1)
  })
})
