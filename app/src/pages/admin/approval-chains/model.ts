import type {
  ApprovalChainRef,
  ApprovalChainTreeResponse,
  ApprovalChainWithStations,
  ChainScopeKind,
  CreateApprovalChainInput,
} from '@tajwal/contracts'

/**
 * Pure reads of the inheritance tree (PD-720 §5). The server decides which chain applies; this file
 * only names it, so the screen never re-derives the ladder.
 */

export type TreeNode = { kind: 'client' } | { kind: 'site'; id: string } | { kind: 'department'; id: string }

/** A level the chain is set on: the client, a site or a department of the selected client. */
export type ScopeRef = { kind: ChainScopeKind; id: string; name: string }

export type TreeSite = ApprovalChainTreeResponse['sites'][number]
export type TreeDepartment = TreeSite['departments'][number]

// Specificity: the department level beats the site, which beats the client (PD-720 §1).
const SOURCE_RANK = { department: 3, site: 2, client: 1, none: 0 } as const
const SCOPE_RANK: Record<ChainScopeKind, number> = { department: 3, site: 2, client: 1 }

export function findSite(tree: ApprovalChainTreeResponse, siteId: string): TreeSite | undefined {
  return tree.sites.find((site) => site.id === siteId)
}

export function findDepartment(
  tree: ApprovalChainTreeResponse,
  departmentId: string,
): { site: TreeSite; department: TreeDepartment } | undefined {
  for (const site of tree.sites) {
    const department = site.departments.find((candidate) => candidate.id === departmentId)
    if (department) return { site, department }
  }
  return undefined
}

/**
 * The chain a node shows: its own chain, else the chain it inherits. A client node shows the client
 * chain; a site without its own chain inherits the client chain; a department shows the effective
 * chain the tree already resolved for it.
 */
export function nodeChainRef(tree: ApprovalChainTreeResponse, node: TreeNode): ApprovalChainRef | null {
  if (node.kind === 'client') return tree.client.chain
  if (node.kind === 'site') {
    const site = findSite(tree, node.id)
    return site ? (site.own_chain ?? tree.client.chain) : null
  }
  return findDepartment(tree, node.id)?.department.effective.chain ?? null
}

/** Whether the node's own chain exists (a site or department with its own chain). */
export function hasOwnChain(tree: ApprovalChainTreeResponse, node: TreeNode): boolean {
  if (node.kind === 'client') return tree.client.chain !== null
  if (node.kind === 'site') return findSite(tree, node.id)?.own_chain != null
  return findDepartment(tree, node.id)?.department.own_chain != null
}

/**
 * The less specific level a node's own chain replaces, from the tree's `overrides`. Null when the node
 * has no own chain or replaces nothing (then ending it leaves the scope with no chain).
 */
export function replacedLevel(tree: ApprovalChainTreeResponse, node: TreeNode): 'site' | 'client' | null {
  if (node.kind === 'site') return findSite(tree, node.id)?.overrides ?? null
  if (node.kind === 'department') return findDepartment(tree, node.id)?.department.overrides ?? null
  return null
}

/**
 * The departments a new chain at `scope` would start to govern from its date: the departments inside
 * the scope whose effective chain today is less specific than the scope. Display only; the server
 * stays authoritative.
 */
export function departmentsGovernedBy(tree: ApprovalChainTreeResponse, scope: { kind: ChainScopeKind; id: string }): TreeDepartment[] {
  const rows = tree.sites.flatMap((site) => site.departments.map((department) => ({ site, department })))
  return rows
    .filter(({ site, department }) => {
      const inScope = scope.kind === 'client'
        ? true
        : scope.kind === 'site' ? site.id === scope.id : department.id === scope.id
      return inScope && SOURCE_RANK[department.effective.source] < SCOPE_RANK[scope.kind]
    })
    .map(({ department }) => department)
}

/** The fully loaded chain for a ref, from the chain list (which carries the stations). */
export function chainById(chains: readonly ApprovalChainWithStations[], id: string | null | undefined): ApprovalChainWithStations | undefined {
  return id ? chains.find((chain) => chain.id === id) : undefined
}

/** The chains of one level, earliest first: the versions a scope has. */
export function versionsOf(chains: readonly ApprovalChainWithStations[], scope: { kind: ChainScopeKind; ref: string }): ApprovalChainWithStations[] {
  return chains
    .filter((chain) => chain.scope_kind === scope.kind && chain.scope_ref === scope.ref)
    .sort((a, b) => a.valid_from.localeCompare(b.valid_from))
}

export function scopeNameOf(tree: ApprovalChainTreeResponse, node: TreeNode): string {
  if (node.kind === 'client') return tree.client.name_ar
  if (node.kind === 'site') return findSite(tree, node.id)?.name_ar ?? ''
  return findDepartment(tree, node.id)?.department.name_ar ?? ''
}

/** Stations of a chain as editor drafts. `withIds` keeps the station ids a fork or live edit needs. */
export function stationDrafts(chain: ApprovalChainWithStations, withIds: boolean): StationDraft[] {
  return chain.stations.map((station) => ({
    ...(withIds ? { existingStationId: station.id } : {}),
    sequence: station.sequence,
    role_id: station.role_id,
    station_kind: station.station_kind,
    required: station.required,
    allows_dual: station.allows_dual,
    rotating: station.rotating,
    turnaround_sla_hours: station.turnaround_sla_hours,
    escalates_to_role_id: station.escalates_to_role_id,
  }))
}

export type StationPayload = CreateApprovalChainInput['stations'][number]
/** An editor row: a station payload, plus the existing station id a fork or live edit keeps. */
export type StationDraft = StationPayload & { existingStationId?: string }

/** The stations a station routes to next: everything after it, up to and including the first required one. */
export function routeDestinations(stations: readonly StationPayload[], from: number): StationPayload[] {
  const result: StationPayload[] = []
  for (const station of stations.slice(from + 1)) {
    result.push(station)
    if (station.required) break
  }
  return result
}
