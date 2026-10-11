import { ulid } from 'ulid'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { inTransaction } from '../../platform/db/tx.js'
import { createAuditWriter } from '../audit/index.js'

/**
 * `POST /site-profiles/{id}/clone` (spec §4, guardrail 4) — the endpoint A-11 has
 * always called and phase 0 never routed (E2E-R02-001: the UI's write returned 404 and
 * created nothing).
 *
 * A site profile IS a `rule_set` of `kind = 'site_profile'` (spec §1.4), so a clone is
 * two rows that must appear together: a new `rule_set` in DRAFT carrying a copy of
 * every rule, and a new `site_profile` catalogue row pointing at it. The catalogue row
 * records `cloned_from_id`, so «where did this profile come from» is answerable from
 * the row alone and not only from the audit trail.
 *
 * Guardrail 4 is why clone, not «new profile»: configuring a site is *pick the nearest
 * of the ready-made profiles and adjust*, never forty empty fields. The copy is a
 * DEEP copy — new rule ids, new rule-set id — because the clone and its source diverge
 * from the moment it is made, and the same reasoning `RuleSetService.fork()` uses
 * applies here: a shared id is a rule two authors are editing at once.
 *
 * The caller's legal entity is the clone's legal entity (the controller resolves the
 * source under that same entity, so a foreign-entity profile is a 404 before this runs).
 */

/** What the catalogue read and the clone response return — snake_case, straight off SQL. */
export type SiteProfileCatalogRow = {
  id: string
  name_ar: string
  description: string | null
  rule_set_id: string
  cloned_from_id: string | null
  created_at: string
}

/** The source catalogue row the controller resolved, already scoped to the caller's entity. */
export type SiteProfileCloneSource = {
  id: string
  ruleSetId: string
  legalEntityId: string
}

const RULE_COLUMNS = 'kind, targeting, priority, scope_level, template_id, parameters, notes'

const CATALOG_COLUMNS =
  'id, name_ar, description, rule_set_id, cloned_from_id, created_at::text AS created_at'

type SourceRule = {
  kind: string
  targeting: unknown
  priority: number
  scope_level: number
  template_id: string
  parameters: Record<string, unknown>
  notes: string | null
  sort_order: number
}

export async function siteProfileClone(
  source: SiteProfileCloneSource,
  input: { nameAr: string; description?: string | null },
  by: string,
): Promise<SiteProfileCatalogRow> {
  try {
    return await inTransaction(async (tx) => {
    const { rows: rules } = await tx.query<SourceRule>(
      `SELECT ${RULE_COLUMNS}, sort_order FROM rule
        WHERE rule_set_id = $1 AND archived_at IS NULL
        ORDER BY sort_order, id`,
      [source.ruleSetId],
    )

    const ruleSetId = ulid()
    const profileId = ulid()
    const description = input.description ?? null

    // Version 1, `forked_from_id` NULL: the clone is a fresh catalogue entry, not a
    // successor version of the source. `cloned_from_id` on the catalogue row is where
    // provenance lives (matching the seed's own four profiles).
    await tx.query(
      `INSERT INTO rule_set
         (id, legal_entity_id, name, kind, status, version, created_by)
       VALUES ($1, $2, $3, 'site_profile', 'draft', 1, $4)`,
      [ruleSetId, source.legalEntityId, input.nameAr, by],
    )

    for (const rule of rules) {
      await tx.query(
        `INSERT INTO rule
           (id, rule_set_id, kind, targeting, priority, scope_level, template_id, parameters, notes, sort_order)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::jsonb, $9, $10)`,
        [
          ulid(),
          ruleSetId,
          rule.kind,
          JSON.stringify(rule.targeting),
          rule.priority,
          rule.scope_level,
          rule.template_id,
          JSON.stringify(rule.parameters),
          rule.notes,
          rule.sort_order,
        ],
      )
    }

    const { rows: created } = await tx.query<SiteProfileCatalogRow>(
      `INSERT INTO site_profile (id, legal_entity_id, name_ar, description, rule_set_id, cloned_from_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${CATALOG_COLUMNS}`,
      [profileId, source.legalEntityId, input.nameAr, description, ruleSetId, source.id],
    )
    const row = created[0]
    if (!row) throw new Error(`site profile ${profileId} vanished after insert`)

    // One event for the whole act. `entity_type = 'site_profile'` names the row that
    // came into existence; `after` carries the rule-set id and the source so a reader
    // can follow the clone to its rules without a second query.
    await createAuditWriter().write({
      actorId: by,
      legalEntityId: source.legalEntityId,
      actorRole: null,
      realm: 'staff',
      entityType: 'site_profile',
      entityId: profileId,
      action: 'create',
      before: null,
      after: {
        name_ar: input.nameAr,
        rule_set_id: ruleSetId,
        cloned_from_id: source.id,
        copied_rule_count: rules.length,
      },
      reason: null,
      reasonCodeId: null,
      ip: null,
      station: null,
      requestId: null,
    })

    return row
    })
  } catch (error) {
    const pgError = error as { code?: string; constraint?: string }
    if (pgError.code === '23505' && pgError.constraint === 'site_profile_name_ar_key') {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.SiteProfileNameExists,
        status: 409,
        messageAr: `اسم الملف «${input.nameAr}» مستخدم من قبل`,
        messageEn: `profile name "${input.nameAr}" is already in use`,
        details: { name: input.nameAr },
      })
    }
    throw error
  }
}
