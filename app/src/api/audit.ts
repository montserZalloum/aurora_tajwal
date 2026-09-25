import { useQuery, type UseQueryResult } from '@tanstack/react-query'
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
