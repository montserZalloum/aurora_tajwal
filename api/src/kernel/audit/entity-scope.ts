import type { AuditExplorerKind } from '@tajwal/contracts'
import type { ScopeContext, ScopeKind } from '../iam/index.js'

export type AuditEntityScopeResolver = (
  ctx: ScopeContext,
  alias: string,
) => Partial<Record<ScopeKind, string>>

const resolvers = new Map<AuditExplorerKind, AuditEntityScopeResolver>()

/** Modules register their own entity scope columns without a kernel-to-domain import. */
export function registerAuditEntityScope(
  kind: AuditExplorerKind,
  resolver: AuditEntityScopeResolver,
): void {
  const existing = resolvers.get(kind)
  if (existing && existing !== resolver) {
    throw new Error(`an audit scope resolver is already registered for ${kind}`)
  }
  resolvers.set(kind, resolver)
}

export function resolveAuditEntityScope(
  kind: AuditExplorerKind,
  ctx: ScopeContext,
  alias: string,
): Partial<Record<ScopeKind, string>> | undefined {
  return resolvers.get(kind)?.(ctx, alias)
}
