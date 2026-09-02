import type { RuleSetService, TemplateRegistry } from './index.js'

/** Rule-set and template authoring. Bodies land in P0-T08. */

export function createTemplateRegistry(): TemplateRegistry {
  throw new Error('createTemplateRegistry() is implemented by P0-T08')
}

export function createRuleSetService(): RuleSetService {
  throw new Error('createRuleSetService() is implemented by P0-T08')
}
