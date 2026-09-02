import { RULE_KINDS, type RuleKind, type Targeting } from '@tajwal/contracts'
import { appPool } from '../../src/platform/db/pool.js'
import {
  createActivationService,
  createCompletenessChecker,
  createDryRunner,
  createMonthlyEvaluator,
  createRuleSetService,
  createSeedCohortSource,
} from '../../src/kernel/rules/index.js'
import { seedId } from './ids.js'
import { templateId } from './templates.js'
import { buildRuleParameters } from './rule-parameters.js'

/**
 * The system rule set v1, ACTIVE (spec §6 item 9, INV-15).
 *
 * Built as a draft, given a real completeness report and a real dry-run report,
 * then activated — the SAME path `POST /rule-sets/{id}/activate` takes, because
 * INV-15's freeze trigger applies to the seed exactly as it applies to the API and
 * working around it is not on the table. That is also what makes this idempotent
 * for free: once the set is `active`, the trigger refuses any further write to it
 * or its rules, so a second `pnpm db:seed` must — and does — stop before touching
 * either. Everything below only runs while the set is still a draft.
 *
 * Targeting: `{ legal_entity eq TAJWAL }`, `scope_level = 0` (system) — matches
 * every cohort `createSeedCohortSource()` enumerates, because v1 is the floor every
 * later rule inherits from (`seed-idempotent.spec.ts`: "every rule in it is
 * system-scope").
 */

const SYSTEM_RULE_SET_ID = seedId('rule_set', 'system-v1')
/** The P0 fixtures and the golden case's period (spec §2.6); as good a canonical
 *  choice for the seed's own completeness/dry-run reports as any other. */
const PERIOD = '2026-05'
const SYSTEM_TARGETING: Targeting = { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] }

async function ruleSetStatus(id: string): Promise<string | undefined> {
  const { rows } = await appPool().query<{ status: string }>('SELECT status FROM rule_set WHERE id = $1', [id])
  return rows[0]?.status
}

async function insertDraftIfAbsent(): Promise<void> {
  await appPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ($1, default_legal_entity_id(), 'Tajwal — system rule set v1', 'system', 'draft', 1, 'seed')
     ON CONFLICT (id) DO NOTHING`,
    [SYSTEM_RULE_SET_ID],
  )
}

async function authorRules(): Promise<void> {
  const ruleSetService = createRuleSetService()
  for (const kind of RULE_KINDS) {
    const { parameters, notes } = buildRuleParameters(kind, 'system')
    await ruleSetService.saveRule(SYSTEM_RULE_SET_ID, {
      id: seedId('rule', `system-v1:${kind}`),
      kind: kind as RuleKind,
      targeting: SYSTEM_TARGETING,
      priority: 0,
      scopeLevel: 0,
      templateId: templateId(kind),
      parameters,
      notes: notes ?? undefined,
    })
  }
}

export async function seedSystemRuleSet(): Promise<void> {
  await insertDraftIfAbsent()
  const status = await ruleSetStatus(SYSTEM_RULE_SET_ID)
  if (status === 'active') return // INV-15: already built and frozen — nothing left to do.

  await authorRules()

  const checker = createCompletenessChecker({ cohorts: createSeedCohortSource() })
  const completeness = await checker.check(SYSTEM_RULE_SET_ID, PERIOD, 'seed')
  if (completeness.errorCount > 0) {
    throw new Error(
      `seed: system rule set v1 fails its own completeness check with ${completeness.errorCount} ` +
        `error(s) — an active set must never be activated with errors: ` +
        JSON.stringify(completeness.rows.filter((row) => row.severity === 'error')),
    )
  }
  const warningCodes = [...new Set(completeness.rows.filter((row) => row.severity === 'warning').map((row) => row.code))]
  if (warningCodes.length > 0) {
    await checker.acknowledge(completeness.id, warningCodes, 'seed')
  }

  const dryRunner = createDryRunner({ evaluator: createMonthlyEvaluator(), cohorts: createSeedCohortSource() })
  await dryRunner.run(SYSTEM_RULE_SET_ID, PERIOD, 'seed')

  // Activated by 'system', not 'seed': PD-28's two reserved actors exist so the
  // seed can both author AND activate its own set without tripping
  // AuthorActivatorSame — activation refuses only when `by === createdBy`.
  await createActivationService().activate(SYSTEM_RULE_SET_ID, 'system', 'initial system rule set v1 (seed)')
}
