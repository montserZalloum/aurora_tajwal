import type { RuleSetService, TemplateRegistry } from './index.js'
import { PgRuleSetService } from './rule-set.service.js'
import { PgTemplateRegistry } from './template.service.js'

/**
 * Rule-set and template authoring. Bodies landed in P0-T08.
 *
 * Both services connect as the least-privileged app role (platform/db/pool.ts):
 * the registry is read-only because migration 0006 grants the app role SELECT only
 * on `rule_template`, and the rule-set service's edits are backstopped by the
 * INV-15 freeze triggers even for roles that may write.
 */
export function createTemplateRegistry(): TemplateRegistry {
  return new PgTemplateRegistry()
}

export function createRuleSetService(): RuleSetService {
  return new PgRuleSetService()
}
