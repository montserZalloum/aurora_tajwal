import type { TargetingSubject } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { seedId } from '../../../db/seed/ids.js'
import { templateIdFor } from '../../../db/seed/templates.js'
import { createResolver } from '../../../src/kernel/rules/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase 4, P4-T02 (delta) — the `classification_source` template upgrade WITHOUT a reset.
 *
 * Phase 4 added `standard_day_hours` (BR-20) and the phase-7 reserves to a template that
 * phase 0 had already published. The first draft widened the v1 Zod schema in place, which
 * works on a clean database and fails on every existing one: the stored v1 row keeps the old
 * `parameter_schema`, the seed authors profile rules from the new Zod schema, and `saveRule`
 * rejects the new keys as `unknown_parameter` — `pnpm db:seed` dies halfway through
 * `seedSiteProfiles`.
 *
 * The fix is migration 0006's own model: a template change is a NEW version row that
 * `supersedes_template_id` links to the old one, the old row is never mutated, and the seed
 * authors DRAFT rules against the CURRENT version. An ACTIVE set from an older database keeps
 * its own version (INV-15) and is not re-pointed.
 *
 * The first case builds an ISOLATED PRE-P4-SHAPED database — the frozen v1, the four
 * deterministic profile drafts whose classification_source rules point at v1 with the old
 * parameters, and an ACTIVE system set whose rule points at v1 — then runs the real
 * `seedThrough('p0')` and proves the existing deterministic rule rows converge to the
 * CURRENT version (v3 since phase 7, after v2 was frozen) while the active history stays
 * on v1. No `db:reset` anywhere.
 *
 * The pre-P4 HEAD is `fc06555`: v1 carried exactly `{enabled, source}`.
 */

const KIND = 'classification_source'
const V1_ID = templateIdFor(KIND, 1)
const V2_ID = templateIdFor(KIND, 2)
const V3_ID = templateIdFor(KIND, 3)
const PROFILES = ['PHOSPHATE', 'MAINT', 'GOLDEN', 'SHUTDOWN'] as const
const SYSTEM_SET_ID = seedId('rule_set', 'system-v1')
const OLD_PARAMS = { enabled: true, source: 'roster_comparison' }

const PRE_P4_V1_SCHEMA = {
  type: 'object',
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  required: ['enabled', 'source'],
  properties: {
    source: {
      enum: ['roster_comparison', 'checkout_threshold', 'calendar'],
      type: 'string',
      default: 'roster_comparison',
    },
    enabled: { type: 'boolean', default: true },
  },
  additionalProperties: false,
} as const

const PROFILE_TARGETING = { all: [{ attr: 'site', op: 'not_in', value: ['$PROFILE'] }] }
const SYSTEM_TARGETING = { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] }

/** The deterministic rule id the seed uses for a profile's or the system's kind. */
const profileRuleId = (code: string): string => seedId('rule', `${code}:${KIND}`)
const SYSTEM_RULE_ID = seedId('rule', `system-v1:${KIND}`)

/**
 * The pre-P4 database, written with raw SQL through the same deterministic ids the seed uses:
 * v1 (frozen), four draft profile rule sets + their classification_source rules on v1, and an
 * ACTIVE system set whose classification_source rule is on v1.
 */
async function seedPreP4State(): Promise<void> {
  await ownerPool().query(
    `INSERT INTO rule_template
       (id, kind, code, name_ar, template_version, parameter_schema, implementation_key)
     VALUES ($1, $2, 'default', 'مصدر التصنيف', 1, $3::jsonb, 'NotImplementedTemplate')`,
    [V1_ID, KIND, JSON.stringify(PRE_P4_V1_SCHEMA)],
  )

  for (const code of PROFILES) {
    const ruleSetId = seedId('rule_set', `site_profile:${code}`)
    await ownerPool().query(
      `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
       VALUES ($1, default_legal_entity_id(), $2, 'site_profile', 'draft', 1, 'seed')`,
      [ruleSetId, `Site profile — ${code}`],
    )
    await ownerPool().query(
      `INSERT INTO rule
         (id, rule_set_id, kind, targeting, priority, scope_level, template_id, parameters)
       VALUES ($1, $2, $3, $4::jsonb, 0, 3, $5, $6::jsonb)`,
      [profileRuleId(code), ruleSetId, KIND, JSON.stringify(PROFILE_TARGETING), V1_ID, JSON.stringify(OLD_PARAMS)],
    )
  }

  // The ACTIVE system set, built as a draft then moved through the lifecycle columns the
  // trigger allows — the same shape `seedSystemRuleSet` would have left behind pre-P4.
  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ($1, default_legal_entity_id(), 'Tajwal — system rule set v1', 'system', 'draft', 1, 'seed')`,
    [SYSTEM_SET_ID],
  )
  await ownerPool().query(
    `INSERT INTO rule
       (id, rule_set_id, kind, targeting, priority, scope_level, template_id, parameters)
     VALUES ($1, $2, $3, $4::jsonb, 0, 0, $5, $6::jsonb)`,
    [SYSTEM_RULE_ID, SYSTEM_SET_ID, KIND, JSON.stringify(SYSTEM_TARGETING), V1_ID, JSON.stringify(OLD_PARAMS)],
  )
  await ownerPool().query(
    `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by)
     VALUES ('DRR-PRE-P4', $1, 'pre-p4-hash', '2026-05', 'seed')`,
    [SYSTEM_SET_ID],
  )
  await ownerPool().query(
    `UPDATE rule_set
        SET status = 'active', effective_from = '2026-01-01'::date, activated_by = 'system',
            activated_at = now(), dry_run_report_id = 'DRR-PRE-P4'
      WHERE id = $1`,
    [SYSTEM_SET_ID],
  )
}

async function templateRows(): Promise<
  Array<{ id: string; version: number; supersedes: string | null; properties: string[] }>
> {
  const { rows } = await ownerPool().query<{
    id: string
    template_version: number
    supersedes_template_id: string | null
    parameter_schema: { properties?: Record<string, unknown> }
  }>(
    `SELECT id, template_version, supersedes_template_id, parameter_schema
       FROM rule_template WHERE kind = $1 ORDER BY template_version`,
    [KIND],
  )
  return rows.map((row) => ({
    id: row.id,
    version: row.template_version,
    supersedes: row.supersedes_template_id,
    properties: Object.keys(row.parameter_schema.properties ?? {}).toSorted(),
  }))
}

async function profileClassificationRules(): Promise<
  Array<{ id: string; template_id: string; parameters: Record<string, unknown> }>
> {
  const { rows } = await ownerPool().query<{
    id: string
    template_id: string
    parameters: Record<string, unknown>
  }>(
    `SELECT p.id, r.template_id, r.parameters
       FROM site_profile p
       JOIN rule r ON r.rule_set_id = p.rule_set_id AND r.kind = $1
      WHERE r.archived_at IS NULL
      ORDER BY p.id`,
    [KIND],
  )
  return rows
}

async function systemRule(): Promise<{ template_id: string; parameters: Record<string, unknown> } | undefined> {
  const { rows } = await ownerPool().query<{ template_id: string; parameters: Record<string, unknown> }>(
    'SELECT template_id, parameters FROM rule WHERE id = $1',
    [SYSTEM_RULE_ID],
  )
  return rows[0]
}

describe('P4-T02 · classification_source upgrades an existing pre-P4 database, without a reset', () => {
  beforeEach(async () => {
    // The harness truncated every business table; `seedThrough` needs only the
    // migration-owned legal entity, which survives truncation.
  })

  it('converges existing deterministic profile rules to the current version, leaving the ACTIVE system set on v1', async () => {
    await seedPreP4State()

    // The real seed path. Before the versioned evolution this threw
    // `ValidationFailed: parameter "standard_day_hours" is not declared by template
    // classification_source.default v1` inside `seedSiteProfiles`.
    await seedThrough('p0')

    const rows = await templateRows()
    expect(rows.map((row) => row.version)).toEqual([1, 2, 3])
    // v1 is the SAME row, with the SAME schema — never mutated into v2.
    expect(rows[0]?.id).toBe(V1_ID)
    expect(rows[0]?.properties).toEqual(['enabled', 'source'])
    expect(rows[0]?.supersedes).toBeNull()
    // v2 is a new row that supersedes v1 and carries the phase-4 parameters.
    expect(rows[1]?.id).toBe(V2_ID)
    expect(rows[1]?.supersedes).toBe(V1_ID)
    expect(rows[1]?.properties).toContain('standard_day_hours')
    // v3 is the phase-7 current version, superseding the frozen v2 and pinning the shapes
    // phase 4 reserved.
    expect(rows[2]?.id).toBe(V3_ID)
    expect(rows[2]?.supersedes).toBe(V2_ID)
    expect(rows[2]?.properties).toContain('night_bands')
    expect(rows[2]?.properties).toContain('date_overrides')

    // The EXISTING deterministic profile rule rows (same ids) now point at the CURRENT version.
    const rules = await profileClassificationRules()
    expect(rules.map((rule) => rule.id).toSorted()).toEqual(
      PROFILES.map((profile) => seedId('site_profile', profile)).toSorted(),
    )
    for (const rule of rules) {
      expect(rule.template_id, `${rule.id} must converge to the current version`).toBe(V3_ID)
    }
    // BR-20 (§2.5): Shutdown declares 12 h; the other three keep the template's own null.
    expect(
      rules.find((rule) => rule.id === seedId('site_profile', 'SHUTDOWN'))?.parameters
        .standard_day_hours,
    ).toBe('12.0000')
    for (const rule of rules.filter((candidate) => candidate.id !== seedId('site_profile', 'SHUTDOWN'))) {
      expect(rule.parameters.standard_day_hours, `${rule.id} keeps null`).toBeNull()
    }

    // The ACTIVE system set is history: its rule stays on frozen v1 with its old parameters,
    // and the seed did not reauthor or re-point it (INV-15).
    const system = await systemRule()
    expect(system?.template_id, 'the active system rule stays on its own published version').toBe(
      V1_ID,
    )
    expect(system?.parameters).toEqual(OLD_PARAMS)

    // And its EFFECTIVE default behaviour is unchanged: resolution merges v1's defaults, so
    // the new parameter is not silently introduced through the template.
    const resolver = createResolver()
    const subject: TargetingSubject = {
      legal_entity: 'TAJWAL',
      tags: [],
      date: '2026-05-15',
    }
    const resolution = await resolver.resolve(KIND, subject, '2026-05-15')
    expect(resolution.rule.templateId).toBe(V1_ID)
    expect(Object.keys(resolution.parameters)).not.toContain('standard_day_hours')
    expect(resolution.parameters).toMatchObject(OLD_PARAMS)
  })

  it('is idempotent: a second run leaves the same two versions and the same rule pointers', async () => {
    await seedPreP4State()
    await seedThrough('p0')
    const before = {
      templates: await templateRows(),
      rules: await profileClassificationRules(),
      system: await systemRule(),
    }

    await seedThrough('p0')
    const after = {
      templates: await templateRows(),
      rules: await profileClassificationRules(),
      system: await systemRule(),
    }

    expect(after).toEqual(before)
  })

  it('does not re-derive v1 from today’s schema — the frozen id/schema survives a re-seed', async () => {
    await seedPreP4State()
    await seedThrough('p0')
    await seedThrough('p0')

    const { rows } = await ownerPool().query<{ parameter_schema: Record<string, unknown> }>(
      'SELECT parameter_schema FROM rule_template WHERE id = $1',
      [V1_ID],
    )
    expect(rows[0]?.parameter_schema).toEqual(PRE_P4_V1_SCHEMA)
    expect(V1_ID).toBe(seedId('rule_template', KIND))
  })
})
