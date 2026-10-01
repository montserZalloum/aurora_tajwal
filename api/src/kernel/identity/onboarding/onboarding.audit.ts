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
  // The tablet services carry an actor ID only. Resolve attribution from the persisted
  // subject, since the actor can belong to a different legal entity.
  const subjectQuery = {
    person: 'SELECT legal_entity_id FROM person WHERE id = $1',
    person_document: 'SELECT p.legal_entity_id FROM person_document d JOIN person p ON p.id = d.person_id WHERE d.id = $1',
    person_disbursement_profile: 'SELECT p.legal_entity_id FROM person_disbursement_profile d JOIN person p ON p.id = d.person_id WHERE d.id = $1',
    onboarding_draft: 'SELECT p.legal_entity_id FROM onboarding_draft d JOIN person p ON p.id = d.person_id WHERE d.id = $1',
    unresolved_badge_sighting: 'SELECT COALESCE(s.legal_entity_id, p.legal_entity_id) AS legal_entity_id FROM unresolved_badge_sighting u LEFT JOIN site s ON s.id = u.site_id LEFT JOIN person p ON p.id = u.resolved_person_id WHERE u.id = $1',
  }[facts.entityType]
  const subjectRows = subjectQuery
    ? (await queryable.query<{ legal_entity_id: string | null }>(subjectQuery, [facts.entityId])).rows
    : []
  await createAuditWriter().write({
    ...(subjectRows[0]?.legal_entity_id ? { legalEntityId: subjectRows[0].legal_entity_id } : {}),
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
