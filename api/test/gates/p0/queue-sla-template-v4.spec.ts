import {
  NOT_IMPLEMENTED_TEMPLATE,
  SCOPE_LEVELS,
  TEMPLATE_CURRENT_VERSION,
  queueSlaParameters,
} from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import {
  HISTORICAL_TEMPLATE_SCHEMAS,
  templateIdFor,
} from '../../../db/seed/templates.js'
import { seedId } from '../../../db/seed/ids.js'
import {
  activateSeededRuleSet,
  seedDraftRuleSet,
  target,
} from '../../fixtures/p0/index.js'
import {
  createRuleSetService,
  createTemplateRegistry,
} from '../../../src/kernel/rules/index.js'
import { assertParametersValid } from '../../../src/kernel/rules/rule.service.js'
import { ownerPool } from '../../setup.js'

/**
 * The exact `z.toJSONSchema()` output of queue_sla v3 at 8d596d00^ (before PD-661).
 * This is the row an already-seeded database still has because template inserts are immutable.
 */
const PRE_PD661_QUEUE_SLA_V3_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  properties: {
    enabled: { default: true, type: 'boolean' },
    due_after_hours: { default: 48, type: 'integer', minimum: 1, maximum: 720 },
    escalates_to_role: { default: 'department_head', type: 'string', minLength: 1 },
    blocks_close: { default: false, type: 'boolean' },
    by_kind: {
      default: {
        unauthorised_overtime: { blocks_close: true },
        negative_rest_gap: { blocks_close: true },
        negative_net: { blocks_close: true },
        tax_brackets_missing: { blocks_close: true },
        roster_exceeds_nominal: { blocks_close: true },
        classification_missing: {
          escalates_to_role: 'payroll_accountant',
          due_after_hours: 24,
          blocks_close: true,
          notify_role: 'project_manager',
        },
      },
      type: 'object',
      propertyNames: {
        type: 'string',
        enum: [
          'unpaired_punch',
          'orphan_out',
          'over_20h_span',
          'over_16h_person_day',
          'over_24h_person_day',
          'attribution_ambiguous',
          'unknown_badge',
          'ambiguous_badge',
          'foreign_candidate',
          'department_string_mismatch',
          'roster_mismatch',
          'punch_state_breach',
          'geographic_implausibility',
          'sync_conflict',
          'stale_reference_disagreement',
          'midnight_ph_choice',
          'unauthorised_overtime',
          'cross_statement_duplicate',
          'negative_rest_gap',
          'advance_recovery',
          'negative_net',
          'tax_brackets_missing',
          'roster_exceeds_nominal',
          'cycle_window_breach',
          'ss_pot_divergence',
          'advance_reconciliation_gap',
          'billing_no_rate',
          'billing_correction_choice',
          'classification_missing',
        ],
      },
      additionalProperties: {
        type: 'object',
        properties: {
          due_after_hours: { type: 'integer', minimum: 1, maximum: 720 },
          escalates_to_role: { type: 'string', minLength: 1 },
          blocks_close: { type: 'boolean' },
          notify_role: { type: 'string', minLength: 1 },
        },
        additionalProperties: false,
      },
    },
  },
  required: ['enabled', 'due_after_hours', 'escalates_to_role', 'blocks_close', 'by_kind'],
  additionalProperties: false,
}

async function insertTemplateVersion(
  version: number,
  parameterSchema: unknown,
  supersedesId: string | null,
): Promise<void> {
  await ownerPool().query(
    `INSERT INTO rule_template
       (id, kind, code, name_ar, template_version, parameter_schema, implementation_key,
        supersedes_template_id)
     VALUES ($1, 'queue_sla', 'default', 'مدة الطابور', $2, $3::jsonb, $4, $5)
     ON CONFLICT (id) DO NOTHING`,
    [
      templateIdFor('queue_sla', version),
      version,
      JSON.stringify(parameterSchema),
      NOT_IMPLEMENTED_TEMPLATE,
      supersedesId,
    ],
  )
}

describe('phase-0 gate · queue_sla template drift after PD-661', () => {
  it('keeps an existing v3 row and active rule intact while p0 authors profiles on v4', async () => {
    const v1Id = templateIdFor('queue_sla', 1)
    const v2Id = templateIdFor('queue_sla', 2)
    const v3Id = templateIdFor('queue_sla', 3)
    const v1Schema = HISTORICAL_TEMPLATE_SCHEMAS.queue_sla?.[1]
    const v2Schema = HISTORICAL_TEMPLATE_SCHEMAS.queue_sla?.[2]
    expect(v1Schema, 'the published v1 shape remains frozen').toBeDefined()
    expect(v2Schema, 'the published v2 shape remains frozen').toBeDefined()

    // Model the rows created by the pre-PD-661 seed, using its same immutable insert shape.
    await insertTemplateVersion(1, v1Schema, null)
    await insertTemplateVersion(2, v2Schema, v1Id)
    await insertTemplateVersion(3, PRE_PD661_QUEUE_SLA_V3_SCHEMA, v2Id)

    const legacyParameters = structuredClone(queueSlaParameters.parse({}))
    delete legacyParameters.by_kind.cross_contract_overlap
    const systemRuleSetId = seedId('rule_set', 'system-v1')
    const systemQueueRuleId = seedId('rule', 'system-v1:queue_sla')
    await seedDraftRuleSet({
      id: systemRuleSetId,
      kind: 'system',
      name: 'existing active system set with queue_sla v3',
      versionHash: 'pre-pd661-v3',
      rules: [
        {
          id: systemQueueRuleId,
          kind: 'queue_sla',
          targeting: target('legal_entity', 'eq', 'TAJWAL'),
          scopeLevel: SCOPE_LEVELS.system,
          templateId: v3Id,
          parameters: legacyParameters as unknown as Record<string, unknown>,
        },
      ],
    })
    await activateSeededRuleSet(systemRuleSetId, {
      effectiveFrom: '2026-01-01',
      versionHash: 'pre-pd661-v3',
    })

    const readSystemQueueRule = async () => {
      const { rows } = await ownerPool().query<{
        template_id: string
        parameters: Record<string, unknown>
      }>(
        'SELECT template_id, parameters FROM rule WHERE id = $1',
        [systemQueueRuleId],
      )
      return rows[0]
    }
    const systemRuleBeforeSeed = await readSystemQueueRule()

    // Existing active system sets are frozen and skipped; this reaches the exact site-profile
    // re-authoring path that failed when it tried to put the new default into the old v3 row.
    await seedThrough('p0')

    expect(await readSystemQueueRule()).toEqual(systemRuleBeforeSeed)
    expect(systemRuleBeforeSeed).toEqual({
      template_id: v3Id,
      parameters: legacyParameters,
    })

    const currentVersion = TEMPLATE_CURRENT_VERSION.queue_sla
    expect(currentVersion).toBe(4)
    const { rows: versions } = await ownerPool().query<{
      id: string
      template_version: number
      supersedes_template_id: string | null
      parameter_schema: Record<string, unknown>
    }>(
      `SELECT id, template_version, supersedes_template_id, parameter_schema
         FROM rule_template
        WHERE kind = 'queue_sla'
        ORDER BY template_version`,
    )
    expect(versions.map((row) => row.template_version)).toEqual([1, 2, 3, 4])
    expect(versions[2]?.parameter_schema).toEqual(PRE_PD661_QUEUE_SLA_V3_SCHEMA)
    expect(HISTORICAL_TEMPLATE_SCHEMAS.queue_sla?.[3]).toEqual(PRE_PD661_QUEUE_SLA_V3_SCHEMA)
    expect(versions[3]).toMatchObject({
      id: templateIdFor('queue_sla', 4),
      supersedes_template_id: v3Id,
    })
    const currentByKind = (versions[3]?.parameter_schema.properties as Record<string, unknown>)
      .by_kind as Record<string, unknown>
    expect((currentByKind.default as Record<string, unknown>).cross_contract_overlap).toEqual({
      blocks_close: true,
    })

    // The site-profile seed authors this same generated default through saveRule(), so it
    // validates against the newly inserted v4 schema while the active system rule stays v3.
    const currentParameters = queueSlaParameters.parse({})
    const profileRuleId = seedId('rule', 'PHOSPHATE:queue_sla')
    const { rows: profileRuleRows } = await ownerPool().query<{
      template_id: string
      parameters: Record<string, unknown>
    }>(
      'SELECT template_id, parameters FROM rule WHERE id = $1',
      [profileRuleId],
    )
    expect(profileRuleRows[0]).toEqual({
      template_id: templateIdFor('queue_sla', currentVersion),
      parameters: currentParameters,
    })

    const profileSetId = seedId('rule_set', 'site_profile:PHOSPHATE')
    const saved = await createRuleSetService().saveRule(profileSetId, {
      id: profileRuleId,
      kind: 'queue_sla',
      targeting: target('site', 'not_in', ['$PROFILE']),
      priority: 0,
      scopeLevel: SCOPE_LEVELS.site,
      templateId: templateIdFor('queue_sla', currentVersion),
      parameters: currentParameters as unknown as Record<string, unknown>,
    })
    expect(saved.templateId).toBe(templateIdFor('queue_sla', currentVersion))

    const registry = createTemplateRegistry()
    const v3 = (await registry.byKind('queue_sla')).find((row) => row.templateVersion === 3)
    expect(v3).toBeDefined()
    if (!v3) throw new Error('queue_sla v3 was not retained')
    assertParametersValid(v3, legacyParameters)
  })
})
