import { ulid } from 'ulid'
import type { NotificationRouter } from '../index.js'
import { asOf, today } from '../../../platform/time.js'
import { publishEvent } from '../../../platform/sse.js'
import { onCommit, withTransaction, type Tx } from '../../../platform/db/tx.js'

/**
 * P6-T08 — the notification router (spec §2.11, PD-456).
 *
 * `notify()` resolves recipients, inserts the dedupe row FIRST (skipping the whole
 * write on conflict, PD-456's own ordering), inserts the `notification` row for every
 * recipient that survived the dedupe check, and pushes `{type: 'notification', id,
 * kind, title_ar, recipient_user_id, created_at}` on the phase-0 SSE transport — but
 * only AFTER the caller's transaction actually COMMITS (spec §2.11's own "a rolled-back
 * batch must not push"). See `schedulePostCommitPush` below for how that is done
 * without a commit hook on `Tx` (`Tx` is a bare `pg.PoolClient`, `platform/db/tx.ts`).
 *
 * RECIPIENT RESOLUTION, the two branches of `NotificationRouter['notify']`'s own
 * `recipients` union:
 *
 *   `{userIds}`   — the given ids, deduplicated, joined to `user_account` for their
 *                   `legal_entity_id`. No activity/status filter: the caller already
 *                   named exactly who (an actor who just acted, a supervisor a chain
 *                   fixture already resolved) — CASE 3 of M10 uses this branch with one
 *                   id.
 *   `{roleCode,   — every ACTIVE account (`user_account.status = 'active'`) holding a
 *    scope}`        LIVE grant of that role (`user_role`, dated `valid_from <= today <
 *                   coalesce(valid_to, 'infinity')`, `withdrawn_at IS NULL` — 0005/0110)
 *                   whose `data_scope` covers `scope`, dated the same way. THE COVERING
 *                   RULE (documented once, here, because nothing else in the landed
 *                   surface states it): a `data_scope` row covers a target scope when it
 *                   names the SAME (kind, ref) OR an ANCESTOR of it in the org hierarchy
 *                   `legal_entity ⊇ client ⊇ site ⊇ department` (department and
 *                   `work_package` are both leaves under `client`/`site` respectively —
 *                   `work_package.client_id`, 0101 — so a `work_package` target's
 *                   ancestors are `{work_package, client, legal_entity}`, never `site`).
 *                   `coveringScopesFor` below walks that chain through `department`/
 *                   `site`/`client`/`work_package` and returns the (kind, ref) pairs a
 *                   `data_scope` row may match; `resolveActiveRoleHoldersInScope` joins
 *                   on all of them at once via `unnest`.
 *
 * DEDUPE KEY SHAPE. spec §1.4's own PLAN comment: "key = kind + entity + recipient +
 * day". A role-expanded call cannot embed the recipient in `input.dedupeKey` before
 * calling `notify` (the recipients are not known yet), so the router appends
 * `:<recipient>` — UNLESS the caller already named this exact recipient somewhere in
 * the key (M10 case 2a passes `assignment:<station>:<supervisor id>:<hour>`, where the
 * recipient sits BEFORE the trailing hour segment, not after it — a plain "ends with"
 * check would append a second copy and break the case's own byte-for-byte assertion on
 * `dedupe_key`). `dedupeKeyForRecipient` therefore checks membership among the `:`
 * -delimited segments, not the suffix, and is applied uniformly to both recipient
 * branches (harmless for `{userIds}`, whose caller-supplied keys already name the one
 * recipient in every landed case).
 */

type NotifyInput = Parameters<NotificationRouter['notify']>[0]

type NotificationRecipient = { userAccountId: string; legalEntityId: string }

export type ScopeRef = { kind: string; ref: string }

/* ───────────────────────────────────────────────────────── post-commit push */

/**
 * The push happens only once the caller's transaction has COMMITTED (spec §2.11: a
 * rolled-back batch pushes nothing) — `onCommit` (`platform/db/tx.ts`) is the hook
 * `withTransaction` runs after its `COMMIT` returns and drops on `ROLLBACK`.
 */
function schedulePostCommitPush(tx: Tx, push: () => void): void {
  onCommit(tx, push)
}

/* ─────────────────────────────────────────────────────── recipient resolution */

function dedupeKeyForRecipient(dedupeKey: string, recipientUserId: string): string {
  const segments = dedupeKey.split(':')
  return segments.includes(recipientUserId) ? dedupeKey : `${dedupeKey}:${recipientUserId}`
}

async function resolveRecipientsByIds(tx: Tx, userIds: readonly string[]): Promise<NotificationRecipient[]> {
  const uniqueIds = [...new Set(userIds)]
  if (uniqueIds.length === 0) return []
  const { rows } = await tx.query<{ id: string; legal_entity_id: string }>(
    `SELECT id, legal_entity_id FROM user_account WHERE id = ANY($1::text[]) AND is_system = false`,
    [uniqueIds],
  )
  return rows.map((r) => ({ userAccountId: r.id, legalEntityId: r.legal_entity_id }))
}

/**
 * The (kind, ref) pairs a `data_scope` row may name and still cover `scope` — `scope`
 * itself plus every ancestor up to `legal_entity` (see this file's header for the
 * hierarchy). Throws when `scope.ref` names no row: a role-within-scope call with a bad
 * ref is a caller defect, not "nobody happens to hold this role today".
 */
async function coveringScopesFor(tx: Tx, scope: ScopeRef): Promise<ScopeRef[]> {
  switch (scope.kind) {
    case 'legal_entity':
      return [{ kind: 'legal_entity', ref: scope.ref }]

    case 'client': {
      const { rows } = await tx.query<{ legal_entity_id: string }>(
        'SELECT legal_entity_id FROM client WHERE id = $1',
        [scope.ref],
      )
      const row = rows[0]
      if (!row) throw new Error(`NotificationRouter: no client row for scope.ref ${scope.ref}`)
      return [
        { kind: 'client', ref: scope.ref },
        { kind: 'legal_entity', ref: row.legal_entity_id },
      ]
    }

    case 'site': {
      const { rows } = await tx.query<{ client_id: string; legal_entity_id: string }>(
        'SELECT client_id, legal_entity_id FROM site WHERE id = $1',
        [scope.ref],
      )
      const row = rows[0]
      if (!row) throw new Error(`NotificationRouter: no site row for scope.ref ${scope.ref}`)
      return [
        { kind: 'site', ref: scope.ref },
        { kind: 'client', ref: row.client_id },
        { kind: 'legal_entity', ref: row.legal_entity_id },
      ]
    }

    case 'department': {
      const { rows } = await tx.query<{ site_id: string; client_id: string; legal_entity_id: string }>(
        `SELECT d.site_id, s.client_id, s.legal_entity_id
           FROM department d JOIN site s ON s.id = d.site_id
          WHERE d.id = $1`,
        [scope.ref],
      )
      const row = rows[0]
      if (!row) throw new Error(`NotificationRouter: no department row for scope.ref ${scope.ref}`)
      return [
        { kind: 'department', ref: scope.ref },
        { kind: 'site', ref: row.site_id },
        { kind: 'client', ref: row.client_id },
        { kind: 'legal_entity', ref: row.legal_entity_id },
      ]
    }

    case 'work_package': {
      const { rows } = await tx.query<{ client_id: string; legal_entity_id: string }>(
        'SELECT client_id, legal_entity_id FROM work_package WHERE id = $1',
        [scope.ref],
      )
      const row = rows[0]
      if (!row) throw new Error(`NotificationRouter: no work_package row for scope.ref ${scope.ref}`)
      return [
        { kind: 'work_package', ref: scope.ref },
        { kind: 'client', ref: row.client_id },
        { kind: 'legal_entity', ref: row.legal_entity_id },
      ]
    }

    default:
      throw new Error(`NotificationRouter: unknown scope.kind ${scope.kind}`)
  }
}

/**
 * Every ACTIVE account holding a live grant of `roleCode` whose `data_scope` covers
 * `scope` (this file's header). Exported so `notifications/subscriptions.ts` (the
 * device-silent producer) can pre-resolve recipients and build a fully-formed,
 * caller-ordered dedupe key per recipient — the same resolver `notify()`'s own
 * `{roleCode, scope}` branch uses.
 */
export async function resolveActiveRoleHoldersInScope(
  tx: Tx,
  roleCode: string,
  scope: ScopeRef,
): Promise<NotificationRecipient[]> {
  const covering = await coveringScopesFor(tx, scope)
  if (covering.length === 0) return []
  const { rows } = await tx.query<{ user_account_id: string; legal_entity_id: string }>(
    `SELECT DISTINCT ua.id AS user_account_id, ua.legal_entity_id
       FROM user_account ua
       JOIN user_role ur ON ur.user_account_id = ua.id
       JOIN role r ON r.id = ur.role_id
       JOIN data_scope ds ON ds.user_account_id = ua.id
       JOIN unnest($3::text[], $4::text[]) AS covering(scope_kind, scope_ref)
         ON ds.scope_kind = covering.scope_kind AND ds.scope_ref = covering.scope_ref
      WHERE r.code = $2
        AND ua.status = 'active'
        AND ua.is_system = false
        AND ur.withdrawn_at IS NULL
        AND ${asOf('ur')}
        AND ds.withdrawn_at IS NULL
        AND ${asOf('ds')}`,
    [today(), roleCode, covering.map((c) => c.kind), covering.map((c) => c.ref)],
  )
  return rows.map((r) => ({ userAccountId: r.user_account_id, legalEntityId: r.legal_entity_id }))
}

async function resolveRecipients(
  tx: Tx,
  recipients: NotifyInput['recipients'],
): Promise<NotificationRecipient[]> {
  if ('userIds' in recipients) {
    return resolveRecipientsByIds(tx, recipients.userIds)
  }
  return resolveActiveRoleHoldersInScope(tx, recipients.roleCode, recipients.scope)
}

/* ───────────────────────────────────────────────────────────────── the router */

export class PgNotificationRouter implements NotificationRouter {
  async notify(input: NotifyInput, tx?: Tx): Promise<{ inserted: number; skipped: number }> {
    if (tx === undefined) {
      // No ambient transaction: open one, insert inside it, and let the COMMIT this
      // function's own `withTransaction` call issues be the one `schedulePostCommitPush`
      // observes (below) — the recursive call re-enters with `tx` defined.
      return withTransaction((innerTx) => this.notify(input, innerTx))
    }

    const recipients = await resolveRecipients(tx, input.recipients)
    let inserted = 0
    let skipped = 0
    const pushes: Array<() => void> = []

    for (const recipient of recipients) {
      const dedupeKey = dedupeKeyForRecipient(input.dedupeKey, recipient.userAccountId)
      const notificationId = ulid()
      const createdAt = new Date().toISOString()

      // PD-456: the dedupe row FIRST, in the SAME transaction — a conflict skips the
      // whole write, never a partial one.
      const dedupeResult = await tx.query(
        `INSERT INTO notification_dedupe (dedupe_key, notification_id, created_at)
         VALUES ($1, $2, $3::timestamptz)
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [dedupeKey, notificationId, createdAt],
      )
      if (dedupeResult.rowCount === 0) {
        skipped += 1
        continue
      }

      await tx.query(
        `INSERT INTO notification
           (id, legal_entity_id, recipient_user_id, kind, severity, title_ar, body_ar,
            entity_type, entity_id, link, created_at, dedupe_key, source_ref)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::timestamptz,$12,$13::jsonb)`,
        [
          notificationId,
          recipient.legalEntityId,
          recipient.userAccountId,
          input.kind,
          input.severity,
          input.titleAr,
          input.bodyAr,
          input.entity.type,
          input.entity.id,
          input.link ?? null,
          createdAt,
          dedupeKey,
          input.sourceRef ? JSON.stringify(input.sourceRef) : null,
        ],
      )
      inserted += 1

      pushes.push(() =>
        publishEvent({
          type: 'notification',
          id: notificationId,
          kind: input.kind,
          title_ar: input.titleAr,
          recipient_user_id: recipient.userAccountId,
          created_at: createdAt,
        }),
      )
    }

    if (pushes.length > 0) {
      schedulePostCommitPush(tx, () => {
        for (const p of pushes) p()
      })
    }

    return { inserted, skipped }
  }
}
