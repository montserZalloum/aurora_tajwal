import type { AuditEvent } from './index.js'
import { owedBy } from '../../operations/attendance/not-implemented.js'

export interface AuditExplorerService {
  entities(input: { type?: string; q?: string; legalEntityId: string }): Promise<Array<Record<string, unknown>>>
  timeline(input: { entityType?: string; entityId?: string; actorId?: string; action?: string; from?: string; to?: string; includeReads?: boolean; legalEntityId: string }): Promise<{ rows: AuditEvent[]; total_row_count: number }>
  diff(eventId: string, legalEntityId: string): Promise<Record<string, unknown>>
}

export function createAuditExplorerService(): AuditExplorerService {
  return owedBy('AuditExplorerService', 'P8-T07')
}
