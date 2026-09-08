import { useContext } from 'react'
import { QueryClient, QueryClientContext, useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { SyncReferenceSliceResponse, SyncStatusResponse } from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over `surfaces/sync` — the two GETs T-10 and T-11 read (spec §2.15, §4;
 * `packages/contracts/src/attendance/sync.ts:180-382, 644-710`). P3-T19.
 *
 * `POST /sync/outbox` is NOT a hook: the replay is `app/src/pwa/replay.ts`, which posts
 * through `api.post` from outside React so it can run from a background trigger as well as
 * from T-11's button.
 *
 * BOTH ROUTES ARE UNLANDED (P3-T26 owns `reference-data`; `sync.service.ts:958` names T27 for
 * `status`; `tasks.md`'s T26 row lists both) — every call answers a 404 in the error envelope
 * today. The screens render a callout naming the owing task, exactly as T-7 does for its
 * queue GETs, and T-10 renders from the CACHE regardless (that is the whole point of it).
 *
 * Same shape as `./attendance.ts`, THE REFERENCE MODULE.
 */

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

export type {
  SliceContract,
  SliceEmployee,
  SliceLeaveDay,
  SliceReasonCode,
  SliceRosterDay,
  SyncOutboxReceiptRow,
  SyncReferenceSliceResponse,
  SyncStatusResponse,
} from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

export type ReferenceSliceParams = {
  site?: string
  /** Omitted = the whole site (`sync.ts:194-195`). */
  department?: string
  asOf?: string
  /** 1–31 (`sync.ts:198`); a tablet leaving for a week asks for 7. */
  coversDays?: number
}

export type SyncStatusParams = {
  deviceClientId?: string
  since?: string
  limit?: number
}

const KEYS = {
  slice: (params: ReferenceSliceParams) =>
    [
      'sync',
      'reference-data',
      params.site ?? null,
      params.department ?? null,
      params.asOf ?? null,
      params.coversDays ?? null,
    ] as const,
  status: (params: SyncStatusParams) =>
    ['sync', 'status', params.deviceClientId ?? null, params.since ?? null, params.limit ?? null] as const,
  all: () => ['sync'] as const,
}

export const SYNC_KEYS = KEYS

// ── GET /sync/reference-data ─────────────────────────────────────────────────

/**
 * `GET /sync/reference-data?site=&department=&as_of=&covers_days=` —
 * `syncReferenceDataQuerySchema` (`sync.ts:192-199`). Disabled until a site is named.
 *
 * PD-294 PRECONDITION FOR P3-T26 (the route owner): `covers_days` is `z.int()` with no
 * `z.preprocess`, and a URL can only carry `'7'` — `safeParse({site, covers_days: '7'})` fails
 * today. The schema (or the controller) must coerce BEFORE the route is registered, exactly as
 * `gridQuerySchema.exceptions_only` does; this client keeps sending the string. The
 * caller decides when to ask (T-10 on mount and on «تحديث»; T-11 on its one-tap refresh) and
 * stores the answer in the cache (`pwa/cache.ts`) — this hook stores nothing itself.
 */
export function useReferenceSlice(
  params: ReferenceSliceParams,
  options: { enabled?: boolean } = {},
): UseQueryResult<SyncReferenceSliceResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.site) search.set('site', params.site)
  if (params.department) search.set('department', params.department)
  if (params.asOf) search.set('as_of', params.asOf)
  if (params.coversDays !== undefined) search.set('covers_days', String(params.coversDays))
  return useQuery(
    {
      queryKey: KEYS.slice(params),
      queryFn: () => api.get<SyncReferenceSliceResponse>(`/sync/reference-data?${search.toString()}`),
      enabled: hasProvider && !!params.site && (options.enabled ?? true),
    },
    client,
  )
}

// ── GET /sync/status ─────────────────────────────────────────────────────────

/**
 * `GET /sync/status?device_client_id=&since=&limit=` — `syncStatusQuerySchema`
 * (`sync.ts:653-660`). Disabled until the device id is known (`pwa/device.ts`).
 *
 * PD-294 PRECONDITION FOR P3-T27: `limit` is `z.int()` with no coercion; this hook never
 * sends it today, but the day it does the route must already coerce it.
 */
export function useSyncStatus(
  params: SyncStatusParams,
  options: { enabled?: boolean } = {},
): UseQueryResult<SyncStatusResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.deviceClientId) search.set('device_client_id', params.deviceClientId)
  if (params.since) search.set('since', params.since)
  if (params.limit !== undefined) search.set('limit', String(params.limit))
  return useQuery(
    {
      queryKey: KEYS.status(params),
      queryFn: () => api.get<SyncStatusResponse>(`/sync/status?${search.toString()}`),
      enabled: hasProvider && !!params.deviceClientId && (options.enabled ?? true),
    },
    client,
  )
}
