import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import {
  auditExplorerActorsResponseSchema,
  auditExplorerDiffResponseSchema,
  auditExplorerEntitiesResponseSchema,
  auditExplorerTimelineResponseSchema,
  fixedReportResultSchema,
  type AuditExplorerActorsResponse,
  type AuditExplorerDiffResponse,
  type AuditExplorerEntitiesResponse,
  type AuditExplorerKind,
  type AuditExplorerTimelineResponse,
  type FixedReportResult,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import {
  OPTION_PAGE,
  qs,
  truncatedOf,
  useAmbientClient,
  type ListResponse,
  type PageParams,
  keepPreviousWithin,
} from './query-plumbing'

export type AuditListParams = {
  entity_type?: string
  entity_id?: string
  actor_id?: string
  from?: string
  to?: string
  page?: number
  limit?: number
}

export type AuditEventRow = {
  id: string
  at: string
  actor_id: string | null
  actor_role: string | null
  realm: string | null
  entity_type: string
  entity_id: string | null
  action: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  reason: string | null
  reason_code_id: string | null
}

export type AuditResponse = ListResponse<AuditEventRow, Record<string, never>>

type RawAuditRow = Record<string, unknown>

function stringValue(row: RawAuditRow, ...keys: string[]): string | null {
  for (const key of keys) {
    if (typeof row[key] === 'string') return row[key] as string
  }
  return null
}

function objectValue(row: RawAuditRow, ...keys: string[]): Record<string, unknown> | null {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
  }
  return null
}

function normalizeRow(raw: unknown): AuditEventRow {
  const row: RawAuditRow = typeof raw === 'object' && raw !== null ? raw as RawAuditRow : {}
  return {
    id: stringValue(row, 'id') ?? '',
    at: stringValue(row, 'at') ?? '',
    actor_id: stringValue(row, 'actor_id', 'actorId'),
    actor_role: stringValue(row, 'actor_role', 'actorRole'),
    realm: stringValue(row, 'realm'),
    entity_type: stringValue(row, 'entity_type', 'entityType') ?? '',
    entity_id: stringValue(row, 'entity_id', 'entityId'),
    action: stringValue(row, 'action') ?? '',
    before: objectValue(row, 'before'),
    after: objectValue(row, 'after'),
    reason: stringValue(row, 'reason'),
    reason_code_id: stringValue(row, 'reason_code_id', 'reasonCodeId'),
  }
}

function effectivePage(params: AuditListParams): PageParams {
  if (params.page === undefined) return OPTION_PAGE
  return { page: params.page, limit: params.limit ?? 50 }
}

/**
 * `GET /audit` — the phase-0 base list kept for P-11's period audit and the
 * option-source contract (`page=1&limit=500`). RP-4 uses `useAuditTimeline`
 * below, which parses the explorer's own wire contract.
 */
export function useAudit(
  params: AuditListParams = {},
): UseQueryResult<AuditResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const page = effectivePage(params)
  const query = qs({
    entity_type: params.entity_type,
    entity_id: params.entity_id,
    actor_id: params.actor_id,
    from: params.from,
    to: params.to,
  }, page)
  const result = useQuery<AuditResponse, ApiError>(
    {
      queryKey: ['audit', params.entity_type, params.entity_id, params.actor_id, params.from, params.to, page.page, page.limit],
      queryFn: async () => {
        const reply = await api.get<{ rows?: unknown[]; total_row_count?: number; totals?: Record<string, never> }>(`/audit${query}`)
        const rows = Array.isArray(reply.rows) ? reply.rows.map(normalizeRow) : []
        return {
          rows,
          total_row_count: typeof reply.total_row_count === 'number' ? reply.total_row_count : rows.length,
          totals: reply.totals ?? {},
        }
      },
      enabled: hasProvider,
      ...keepPreviousWithin(params.entity_type, params.entity_id),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── RP-4 explorer (spec §2.7, A-22) ─────────────────────────────────────────

/** `GET /audit/actors` — names actors with events in the caller's legal entity. */
export function useAuditActors(enabled = true): UseQueryResult<AuditExplorerActorsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<AuditExplorerActorsResponse, ApiError>(
    {
      queryKey: ['audit', 'actors'],
      queryFn: async () => auditExplorerActorsResponseSchema.parse(await api.get<unknown>('/audit/actors')),
      enabled: hasProvider && enabled,
    },
    client,
  )
}

/**
 * `GET /audit/entities?type=&q=` — the picker's instance search over the seven
 * A-22 kinds, `rule_set` included (A-22 wins over the old `/rule-sets` catalogue
 * read). The server scopes the rows to the caller's data grants, so the screen
 * never widens the list.
 */
export function useAuditEntities(
  kind: AuditExplorerKind,
  q: string,
  enabled = true,
): UseQueryResult<AuditExplorerEntitiesResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const term = q.trim()
  const query = qs({ type: kind, q: term || undefined }, OPTION_PAGE)
  const result = useQuery<AuditExplorerEntitiesResponse, ApiError>(
    {
      queryKey: ['audit', 'entities', kind, term],
      queryFn: async () => auditExplorerEntitiesResponseSchema.parse(await api.get<unknown>(`/audit/entities${query}`)),
      enabled: hasProvider && enabled,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export type AuditTimelineParams = {
  entity_type?: string
  entity_id?: string
  actor_id?: string
  action?: string
  from?: string
  to?: string
  include_reads?: boolean
  page?: number
  limit?: number
  /** RP-4 enables entity-free reads only after actor and action are selected. */
  enabled?: boolean
}

/**
 * `GET /audit?entity_type=&entity_id=&actor_id=&action=&from=&to=&include_reads=`
 * — the server-projected timeline (R-12: reads are hidden until `include_reads`).
 * The response is the §4 list envelope; the contract reads it in full.
 */
export function useAuditTimeline(
  params: AuditTimelineParams,
): UseQueryResult<AuditExplorerTimelineResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const page: PageParams = params.page !== undefined
    ? { page: params.page, limit: params.limit ?? 50 }
    : OPTION_PAGE
  const includeReads = params.include_reads === true
  const query = qs({
    entity_type: params.entity_type,
    entity_id: params.entity_id,
    actor_id: params.actor_id,
    action: params.action,
    from: params.from,
    to: params.to,
    include_reads: includeReads ? true : undefined,
  }, page)
  const result = useQuery<AuditExplorerTimelineResponse, ApiError>(
    {
      queryKey: [
        'audit', 'timeline', params.entity_type, params.entity_id, params.actor_id,
        params.action, params.from, params.to, includeReads, page.page, page.limit,
      ],
      queryFn: async () => auditExplorerTimelineResponseSchema.parse(await api.get<unknown>(`/audit${query}`)),
      enabled: hasProvider && params.enabled !== false,
      ...keepPreviousWithin(params.entity_type, params.entity_id),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /audit/{event_id}/diff` — the SERVER's changed-fields diff over two
 * projected JSONB documents (spec §2.7). The screen renders exactly these
 * before/after values; it never compares the documents itself.
 */
export function useAuditDiff(
  eventId: string | null | undefined,
): UseQueryResult<AuditExplorerDiffResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<AuditExplorerDiffResponse, ApiError>(
    {
      queryKey: ['audit', 'diff', eventId],
      queryFn: async () => auditExplorerDiffResponseSchema.parse(await api.get<unknown>(`/audit/${eventId}/diff`)),
      enabled: hasProvider && !!eventId,
    },
    client,
  )
}

// ── RP-3 exceptions ledger (spec §2.4, R-11/A-11/W2-15) ─────────────────────

export type ExceptionsLedgerParams = {
  domain?: string
  reason?: string
  actor?: string
  site?: string
  period?: string
  unexplained?: boolean
}

/**
 * `GET /reports/exceptions-ledger` — the read-only RP-3 projection. The server
 * owns the reasoned share (MIG-UNEXPLAINED counts as unreasoned) and the row
 * counts; the ledger deliberately sums nothing (W2-15: `delta` mixes units).
 */
export function useExceptionsLedger(
  params: ExceptionsLedgerParams,
): UseQueryResult<FixedReportResult, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({
    domain: params.domain,
    reason: params.reason,
    actor: params.actor,
    site: params.site,
    period: params.period,
    unexplained: params.unexplained ? true : undefined,
  })
  return useQuery<FixedReportResult, ApiError>(
    {
      queryKey: [
        'reports', 'exceptions-ledger', params.domain ?? '', params.reason ?? '',
        params.actor ?? '', params.site ?? '', params.period ?? '', params.unexplained === true,
      ],
      queryFn: async () => fixedReportResultSchema.parse(await api.get<unknown>(`/reports/exceptions-ledger${query}`)),
      enabled: hasProvider,
      // No placeholder: a filter change must not show the previous set's KPIs as current.
    },
    client,
  )
}
