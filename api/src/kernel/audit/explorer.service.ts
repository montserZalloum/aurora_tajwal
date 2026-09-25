import type {
  AuditExplorerDiffResponse,
  AuditExplorerEntitiesResponse,
  AuditExplorerKind,
  AuditExplorerTimelineResponse,
} from '@tajwal/contracts'
import type { ScopeContext } from '../iam/index.js'
import { owedBy } from '../../operations/attendance/not-implemented.js'

export interface AuditExplorerService {
  entities(input: { type?: AuditExplorerKind; q?: string; legalEntityId: string }): Promise<AuditExplorerEntitiesResponse>
  timeline(input: { entityType?: string; entityId?: string; actorId?: string; action?: string; from?: string; to?: string; includeReads?: boolean; legalEntityId: string }): Promise<AuditExplorerTimelineResponse>
  diff(eventId: string, ctx: ScopeContext): Promise<AuditExplorerDiffResponse>
}

export function createAuditExplorerService(): AuditExplorerService {
  return owedBy('AuditExplorerService', 'P8-T07')
}
