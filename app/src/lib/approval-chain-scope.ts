import type { ChainScopeKind } from '@tajwal/contracts'

/**
 * Arabic names of the three approval-chain levels (PD-720). A chain is named by the level it is set
 * on: a department or site chain overrides the one above it, the client chain is the default.
 */
export const CHAIN_SCOPE_LABEL_AR: Record<ChainScopeKind, string> = {
  client: 'العميل',
  site: 'الموقع',
  department: 'القسم',
}

/** The level phrase a daily sheet shows next to its chain name: «— خاصة بالقسم» and so on. */
export function chainLevelPhraseAr(kind: ChainScopeKind): string {
  return kind === 'client' ? 'سلسلة العميل' : kind === 'site' ? 'خاصة بالموقع' : 'خاصة بالقسم'
}

/** The name of the chain a less specific level holds, as the override text says it («يعود القسم إلى سلسلة الموقع»). */
export function inheritedChainNameAr(level: 'site' | 'client'): string {
  return level === 'site' ? 'سلسلة الموقع' : 'سلسلة العميل'
}

/**
 * The link into A-14 for one department. Callers pass the client when their row carries it (the
 * blocker rows and the billing departments do). Without it the link still names the department, and
 * A-14 finds the client from the coverage list.
 */
export function approvalChainsLinkFor(input: { departmentId?: string | null; clientId?: string | null }): string {
  const params = new URLSearchParams()
  if (input.clientId) params.set('client', input.clientId)
  if (input.departmentId) params.set('department', input.departmentId)
  const query = params.toString()
  return query ? `/admin/approval-chains?${query}` : '/admin/approval-chains'
}
