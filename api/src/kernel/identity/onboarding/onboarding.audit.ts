import type { AuditAction } from '../../audit/index.js'
import { createAuditWriter } from '../../audit/index.js'
import type { Queryable } from '../person.repository.js'

/**
 * The audit write every service in this directory makes, in one place.
 *
 * `OnboardingService`, `DocumentService`, `DisbursementService` and
 * `UnresolvedBadgeService` take an ACTOR ID and not a `ScopeContext` — their own
 * declarations in `./index.ts` fix that, because E-7 runs on a tablet whose caller has
 * one identity and nothing else to say. So the realm the `audit_event` needs is looked
 * up from `user_account`, the way `rules/dry-run/activation.service.ts` looks it up for
 * the same reason, and stays NULL for an actor that is not an account (a seed, a fixture,
 * a job): a null realm is honest, and inventing `'staff'` for every writer would make the
 * column useless the first time an external one appeared.
 *
 * The lookup runs on the CALLER'S queryable so it joins the same transaction as the write
 * it describes — one round trip, one snapshot, and no chance of reading a realm from
 * outside the transaction that is about to roll back.
 */
export type AuditFacts = {
  entityType: string
  entityId: string
  action: AuditAction
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  /** Present only where the action carries one; `null` everywhere else. */
  reason?: string | null
}

export async function auditAs(
  queryable: Queryable,
  by: string,
  facts: AuditFacts,
): Promise<void> {
  const { rows } = await queryable.query<{ realm: 'staff' | 'external' }>(
    'SELECT realm FROM user_account WHERE id = $1',
    [by],
  )
  await createAuditWriter().write({
    actorId: by,
    actorRole: null,
    realm: rows[0]?.realm ?? null,
    entityType: facts.entityType,
    entityId: facts.entityId,
    action: facts.action,
    before: facts.before,
    after: facts.after,
    reason: facts.reason ?? null,
    reasonCodeId: null,
    ip: null,
    station: null,
    requestId: null,
  })
}
