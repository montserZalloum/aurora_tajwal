/**
 * kernel/audit — the audit spine, reason codes, and the override / exceptions-ledger
 * split (PRD §3.2.8, third meeting §5.2; spec §2.7).
 *
 * Signatures fixed in P0-T04; bodies land in P0-T06.
 */

export type AuditAction =
  | 'create'
  | 'update'
  | 'archive'
  | 'read'
  | 'login'
  | 'logout'
  | 'login_failed'
  | 'activate'
  | 'fork'
  | 'approve'
  | 'reject'
  | 'apply'
  | 'void'
  | 'export'
  | 'import'

export type AuditEvent = {
  id: string
  at: string
  actorId: string | null
  actorRole: string | null
  realm: 'staff' | 'external' | null
  entityType: string
  entityId: string | null
  action: AuditAction
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  reason: string | null
  reasonCodeId: string | null
  ip: string | null
  station: string | null
  requestId: string | null
}

export interface AuditWriter {
  /**
   * Writes the event in the caller's transaction. `reason` is mandatory when the
   * permission being exercised is `is_sensitive`; the API returns 422 without it,
   * rather than recording a deviation nobody explained.
   */
  write(event: Omit<AuditEvent, 'id' | 'at'>): Promise<string>
  query(filter: {
    entityType?: string
    entityId?: string
    actorId?: string
    from?: string
    to?: string
    limit?: number
    offset?: number
  }): Promise<{ rows: AuditEvent[]; total_row_count: number }>
}

export type OverrideStatus = 'proposed' | 'approved' | 'applied' | 'rejected' | 'void'

export type Override = {
  id: string
  subjectRef: Record<string, unknown>
  computedValue: unknown
  appliedValue: unknown
  /** Computed and stored before approval, so the approver sees what it costs. */
  moneyEffect: string | null
  reasonCodeId: string
  note: string | null
  status: OverrideStatus
  proposedBy: string
  approvedBy: string | null
}

/**
 * The override is the ACTION; `exception_ledger_entry` is the immutable RECORD it
 * leaves (third meeting §5.2). Applying writes a ledger entry; voiding writes the
 * reversal. Neither is ever updated — RP-3 in phase 8 reports over them, and the
 * roughly two hundred untraceable adjustments the verification analysis found are
 * exactly what this table exists to make impossible to repeat.
 */
export interface OverrideService {
  propose(input: {
    subjectRef: Record<string, unknown>
    computedValue: unknown
    appliedValue: unknown
    /**
     * The money the deviation costs, as a Money string, computed by the module that
     * owns the subject and passed in HERE — at proposal time, not at approval time.
     * BR-16's whole point is that the approver sees the number before saying yes.
     * Null only where the subject is not monetary (an attendance correction, say).
     */
    moneyEffect: string | null
    reasonCodeId: string
    note?: string
    proposedBy: string
  }): Promise<Override>
  approve(id: string, by: string, reason: string): Promise<Override>
  reject(id: string, by: string, reason: string): Promise<Override>
  apply(id: string, by: string): Promise<Override>
  void(id: string, by: string, reasonCodeId: string): Promise<Override>
}

export type ExceptionLedgerEntry = {
  id: string
  overrideId: string
  kind: 'applied' | 'reversal'
  at: string
  actorId: string
  subjectRef: Record<string, unknown>
  computedValue: unknown
  appliedValue: unknown
  delta: string | null
  reasonCodeId: string
  note: string | null
}

// ------------------------------------------------------------------ factories
export function createAuditWriter(): AuditWriter {
  throw new Error('createAuditWriter() is implemented by P0-T06')
}

export function createOverrideService(): OverrideService {
  throw new Error('createOverrideService() is implemented by P0-T06')
}
