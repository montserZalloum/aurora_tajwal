import type { Subscription } from 'rxjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EventsController } from '../../../src/platform/sse.js'
import { createNotificationRouter } from '../../../src/surfaces/workflow/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { defaultLegalEntityId, seedOrgFixture } from '../../fixtures/p1/index.js'
import { readNotifications } from '../../fixtures/p6/notifications.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/p6/notification-router.spec.ts` — P6-T08's OWN gate for the three rules
 * `m10-notifications-only-channel.spec.ts` (M10) does not itself exercise, because M10's
 * cases 2a/3 each seed exactly one possible recipient:
 *
 *   1. THE SCOPE-COVERING RULE (spec §2.11 "the router expands roles to active users
 *      within scope"; documented in full on `notifications/router.ts`'s own header,
 *      since nothing in the landed spec states the org-hierarchy walk explicitly): a
 *      `legal_entity` scope covers every department under it; a `client` scope covers
 *      its own sites' departments; a scope on a DIFFERENT department, or an otherwise-
 *      matching but INACTIVE account, is excluded.
 *   2. THE DEDUPE-KEY SUFFIX RULE (spec §1.4 "key = kind + entity + recipient + day",
 *      PD-456) — specifically that the router detects the recipient ANYWHERE among the
 *      key's `:`-delimited segments, not only as a trailing suffix. This is a
 *      correction of this task's own brief, which described "ends with": M10 case 2a's
 *      own dedupe key is `assignment:<station>:<supervisor id>:<hour>`
 *      (`m10-notifications-only-channel.spec.ts:99`) — the recipient sits BEFORE the
 *      trailing `hour` segment, not after it, and the case's
 *      `expect(dedupe_key).toBe(dedupeKey)` (byte-for-byte, no appended suffix) is only
 *      satisfiable by a membership check. Reported in this task's structured output.
 *   3. THE POST-COMMIT PUSH (spec §2.11's own SSE push; "not inside it — a rolled-back
 *      batch must not push", this task's brief) — a transaction that inserts a
 *      `notification` row and then ROLLS BACK must push nothing on `/api/events`, and
 *      the row itself must not exist afterward.
 *
 * Sources: spec.md §1.4 (line ~127, dedupe PLAN comment), §2.11 (line 251); PD-456
 * (`docs/phases/DECISIONS.md`); `packages/contracts/src/workflow/notification.ts`
 * (`notificationSseEventSchema`). `seedOrgFixture` (`fixtures/p1/index.ts`) is the
 * SUBJECT every case below builds its org hierarchy from — never the outcome; the
 * router itself, reached through `surfaces/workflow/index.js`'s barrel, is the thing
 * under test (ORCHESTRATION §2.5 A).
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

type StreamFor = (
  request?: { scopeContext: { principal: { userAccountId: string; realm: 'staff' } } },
) => import('rxjs').Observable<MessageEvent>

function firstNotification(
  controller: EventsController,
  userAccountId: string,
  boundMs: number,
): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    let subscription: Subscription | undefined
    const timer = setTimeout(() => {
      subscription?.unsubscribe()
      resolve(null)
    }, boundMs)
    subscription = (controller.stream as unknown as StreamFor)
      .call(controller, { scopeContext: { principal: { userAccountId, realm: 'staff' } } })
      .subscribe({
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

describe('gates/p6 · notification-router (P6-T08, spec §1.4/§2.11, PD-456)', () => {
  it('the scope-covering rule: legal_entity and client scopes cover a department; another department and an inactive account do not', async () => {
    const org = await seedOrgFixture({ n: 1 })
    const roleCode = 'p6t08_gate_role'

    const entityHolder = await seedUser({
      login: 'p6t08-gate-entity',
      roles: [{ code: roleCode, permissions: [] }],
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    const wrongDepartmentHolder = await seedUser({
      login: 'p6t08-gate-wrong-dept',
      roles: [{ code: roleCode, permissions: [] }],
      // A DIFFERENT department under the SAME site — must not cover `openDepartmentId`.
      scopes: [{ kind: 'department', ref: org.closedDepartmentId }],
    })
    const inactiveHolder = await seedUser({
      login: 'p6t08-gate-inactive',
      status: 'suspended',
      roles: [{ code: roleCode, permissions: [] }],
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    })
    const clientHolder = await seedUser({
      login: 'p6t08-gate-client',
      roles: [{ code: roleCode, permissions: [] }],
      scopes: [{ kind: 'client', ref: org.clientId }],
    })

    const result = await withTransaction((tx) =>
      createNotificationRouter().notify(
        {
          kind: 'assignment',
          severity: 'info',
          entity: { type: 'attendance_record', id: 'P6T08-GATE-COVERING' },
          recipients: { roleCode, scope: { kind: 'department', ref: org.openDepartmentId } },
          titleAr: 'اختبار البوابة — تغطية النطاق',
          bodyAr: 'اختبار البوابة — تغطية النطاق',
          dedupeKey: 'p6t08-gate-covering-test',
        },
        tx,
      ),
    )

    // Exactly the entity-scoped and client-scoped holders — never the wrong-department
    // or inactive ones.
    expect(result.inserted, 'entity-scoped + client-scoped holders only').toBe(2)

    expect(await readNotifications(entityHolder.id), 'a legal_entity scope covers every department under it').toHaveLength(1)
    expect(await readNotifications(clientHolder.id), "a client scope covers its own site's department").toHaveLength(1)
    expect(await readNotifications(wrongDepartmentHolder.id), 'a DIFFERENT department does not cover the target').toHaveLength(0)
    expect(await readNotifications(inactiveHolder.id), 'an inactive (suspended) account is never a recipient').toHaveLength(0)
  })

  it('dedupe key: the recipient is detected anywhere among the `:` segments, not only as a trailing suffix (corrects this task\'s brief — see this file\'s header)', async () => {
    const legalEntityId = await defaultLegalEntityId()
    const holder = await seedUser({
      login: 'p6t08-gate-dedupe',
      roles: [{ code: 'p6t08_gate_dedupe_role', permissions: [] }],
      scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    })

    // The recipient sits BEFORE the trailing segment — the exact shape M10 case 2a
    // pins (`assignment:<station>:<recipient>:<hour>`).
    const dedupeKey = `p6t08-gate:mid:${holder.id}:trailer`

    const result = await withTransaction((tx) =>
      createNotificationRouter().notify(
        {
          kind: 'assignment',
          severity: 'info',
          entity: { type: 'attendance_record', id: 'P6T08-GATE-DEDUPE' },
          recipients: { roleCode: 'p6t08_gate_dedupe_role', scope: { kind: 'legal_entity', ref: legalEntityId } },
          titleAr: 'اختبار البوابة — مفتاح التكرار',
          bodyAr: 'اختبار البوابة — مفتاح التكرار',
          dedupeKey,
        },
        tx,
      ),
    )

    expect(result.inserted).toBe(1)
    const rows = await readNotifications(holder.id)
    expect(rows).toHaveLength(1)
    // Byte-for-byte — the router must NOT append a second copy of the recipient.
    expect(rows[0]?.dedupe_key).toBe(dedupeKey)
  })

  it('post-commit push: a rolled-back transaction pushes nothing on /api/events, and the row never lands', async () => {
    const legalEntityId = await defaultLegalEntityId()
    const holder = await seedUser({
      login: 'p6t08-gate-rollback',
      roles: [{ code: 'p6t08_gate_rollback_role', permissions: [] }],
      scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    })
    const controller = app.nest.get(EventsController)
    const captured = firstNotification(controller, holder.id, 1200)

    await expect(
      withTransaction(async (tx) => {
        await createNotificationRouter().notify(
          {
            kind: 'assignment',
            severity: 'info',
            entity: { type: 'attendance_record', id: 'P6T08-GATE-ROLLBACK' },
            recipients: { userIds: [holder.id] },
            titleAr: 'اختبار البوابة — تراجع',
            bodyAr: 'اختبار البوابة — تراجع',
            dedupeKey: `p6t08-gate-rollback:${holder.id}`,
          },
          tx,
        )
        throw new Error('P6T08-GATE deliberate rollback')
      }),
    ).rejects.toThrow('P6T08-GATE deliberate rollback')

    expect(await captured, 'a rolled-back transaction must push nothing').toBeNull()
    expect(await readNotifications(holder.id), 'and the row itself must not exist').toHaveLength(0)
  })

  it('post-commit push: a COMMITTED transaction pushes {type, id, kind, title_ar} to the recipient', async () => {
    const legalEntityId = await defaultLegalEntityId()
    const holder = await seedUser({
      login: 'p6t08-gate-commit',
      roles: [{ code: 'p6t08_gate_commit_role', permissions: [] }],
      scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    })
    const controller = app.nest.get(EventsController)
    const captured = firstNotification(controller, holder.id, 2000)

    const result = await withTransaction((tx) =>
      createNotificationRouter().notify(
        {
          kind: 'assignment',
          severity: 'info',
          entity: { type: 'attendance_record', id: 'P6T08-GATE-COMMIT' },
          recipients: { userIds: [holder.id] },
          titleAr: 'اختبار البوابة — تثبيت',
          bodyAr: 'اختبار البوابة — تثبيت',
          dedupeKey: `p6t08-gate-commit:${holder.id}`,
        },
        tx,
      ),
    )
    expect(result.inserted).toBe(1)

    const received = await captured
    expect(received, 'the recipient must see the push once the transaction commits').not.toBeNull()
    expect(received?.kind).toBe('assignment')
    expect(received?.title_ar).toBe('اختبار البوابة — تثبيت')
  })
})
