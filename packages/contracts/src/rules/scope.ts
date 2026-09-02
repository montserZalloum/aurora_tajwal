/**
 * The scope chain (PRD §4.2).
 *
 * A rule's scope_level is DECLARED by its author and VALIDATED on save: it must
 * equal the most specific scope attribute present in its targeting. That validation
 * is the whole reason resolution can be deterministic — without it an author could
 * file a person-specific rule at system level to duck a conflict, and the resolver
 * would hand back the wrong number with a straight face.
 */

export const SCOPE_LEVELS = {
  system: 0,
  client: 1,
  commercial_contract: 2,
  site: 3,
  department: 4,
  period: 5,
  person: 6,
  record: 7,
} as const

export type ScopeName = keyof typeof SCOPE_LEVELS
export type ScopeLevel = (typeof SCOPE_LEVELS)[ScopeName]

export const SCOPE_NAME_BY_LEVEL: Record<ScopeLevel, ScopeName> = {
  0: 'system',
  1: 'client',
  2: 'commercial_contract',
  3: 'site',
  4: 'department',
  5: 'period',
  6: 'person',
  7: 'record',
}
