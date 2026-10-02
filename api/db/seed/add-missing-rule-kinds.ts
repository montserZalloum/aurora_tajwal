import { RULE_KINDS, type RuleKind, type Targeting } from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool, closePool } from '../../src/platform/db/pool.js'
import { loadEnv } from '../../src/platform/env.js'
import { today } from '../../src/platform/time.js'
import { createContractCohortSource } from '../../src/kernel/identity/index.js'
import {
  createActivationService,
  createCompletenessChecker,
  createDryRunner,
  createMonthlyEvaluator,
  createRuleSetService,
} from '../../src/kernel/rules/index.js'
import { registerPayrollDryRunEvaluator } from '../../src/money/payroll/index.js'
import { buildRuleParameters } from './rule-parameters.js'
import { seedRuleTemplates, templateId } from './templates.js'

/**
 * Brings an EXISTING database's active system rule set up to the current rule-kind list —
 * for a kind added after that set was activated (the attendance-policy review added
 * `lateness_policy` and `absence_policy`, 24 Sep 2026).
 *
 *   pnpm -C api exec tsx db/seed/add-missing-rule-kinds.ts            # report only
 *   pnpm -C api exec tsx db/seed/add-missing-rule-kinds.ts --activate # fork, add, check, activate
 *
 * An active set is frozen (INV-15), so a kind cannot be inserted into it. This takes the
 * ONE sanctioned path: seed the new template rows, fork the active set into a successor
 * draft, author a system-scope rule at the template's own defaults for every missing kind,
 * run the real completeness check and dry run against the real contract cohorts, and — only
 * when asked, and only when the check has no errors — activate it as `system` (the fork is
 * authored by `seed`, so the author ≠ activator rule holds).
 *
 * THE NEW RULES APPLY FROM THE ACTIVATION DAY FORWARD. Activation stamps `effective_from =
 * today`; dates governed by the older set keep resolving it, and so keep answering «no
 * policy in effect» for the new kinds. That is the rule engine's decision-time law, not a
 * limitation of this script: a policy adopted today does not rewrite how last month was
 * judged. A fresh database (`pnpm db:seed`) authors every kind in its v1 already.
 *
 * Without `--activate` nothing is written except the template rows; the report says which
 * kinds are missing. With it, a completeness error leaves the draft in place for a human in
 * A-9/A-12 and exits non-zero — it never activates a set with errors.
 */

async function activeSystemSet(): Promise<{ id: string; legalEntityCode: string } | undefined> {
  const { rows } = await appPool().query<{ id: string; code: string }>(
    `SELECT s.id, le.code
       FROM rule_set s
       JOIN legal_entity le ON le.id = s.legal_entity_id
      WHERE s.kind = 'system' AND s.status = 'active' AND le.is_default`,
  )
  const row = rows[0]
  return row ? { id: row.id, legalEntityCode: row.code } : undefined
}

async function kindsIn(ruleSetId: string): Promise<Set<string>> {
  const { rows } = await appPool().query<{ kind: string }>(
    'SELECT DISTINCT kind FROM rule WHERE rule_set_id = $1 AND archived_at IS NULL',
    [ruleSetId],
  )
  return new Set(rows.map((row) => row.kind))
}

export async function addMissingRuleKinds(options: { activate: boolean }): Promise<RuleKind[]> {
  await seedRuleTemplates()
  const active = await activeSystemSet()
  if (!active) {
    console.log('no active system rule set — run `pnpm db:seed`, which authors every kind in v1')
    return []
  }
  const present = await kindsIn(active.id)
  const missing = RULE_KINDS.filter((kind) => !present.has(kind))
  if (missing.length === 0) {
    console.log(`active system set ${active.id} already carries all ${RULE_KINDS.length} kinds`)
    return []
  }
  console.log(`active system set ${active.id} is missing: ${missing.join(', ')}`)
  if (!options.activate) {
    console.log('report only — re-run with --activate to fork, add them at their defaults and activate')
    return missing
  }

  registerPayrollDryRunEvaluator()
  const ruleSetService = createRuleSetService()
  const draft = await ruleSetService.fork(active.id, 'seed')
  const targeting: Targeting = { all: [{ attr: 'legal_entity', op: 'eq', value: active.legalEntityCode }] }
  for (const kind of missing) {
    const { parameters, notes } = buildRuleParameters(kind, 'system', targeting)
    await ruleSetService.saveRule(draft.id, {
      id: ulid(),
      kind,
      targeting,
      priority: 0,
      scopeLevel: 0,
      templateId: templateId(kind),
      parameters,
      notes: notes ?? `added at the template defaults by add-missing-rule-kinds (${today()})`,
    })
  }

  const period = today().slice(0, 7)
  const cohorts = createContractCohortSource()
  const checker = createCompletenessChecker({ cohorts })
  const completeness = await checker.check(draft.id, period, 'seed')
  if (completeness.errorCount > 0) {
    console.error(
      `draft ${draft.id} fails its completeness check with ${completeness.errorCount} error(s); ` +
        'left as a draft for A-9/A-12 — not activated',
    )
    process.exitCode = 1
    return missing
  }
  const warningCodes = [...new Set(completeness.rows.filter((row) => row.severity === 'warning').map((row) => row.code))]
  if (warningCodes.length > 0) await checker.acknowledge(completeness.id, warningCodes, 'seed')
  await createDryRunner({ evaluator: createMonthlyEvaluator(), cohorts }).run(draft.id, period, 'seed')
  await createActivationService().activate(
    draft.id,
    'system',
    `adds ${missing.join(', ')} at their template defaults (add-missing-rule-kinds)`,
  )
  console.log(`activated ${draft.id} (successor of ${active.id}), effective ${today()}`)
  return missing
}

if (import.meta.url === `file://${process.argv[1]}`) {
  loadEnv()
  addMissingRuleKinds({ activate: process.argv.includes('--activate') })
    .catch((error: unknown) => {
      console.error(error)
      process.exitCode = 1
    })
    .finally(() => closePool())
}
