import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { SyncReferenceSliceResponse, SyncStatusResponse } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'

/**
 * Hooks over `surfaces/sync` — the two GETs T-10 and T-11 read (spec §2.15, §4;
 * `packages/contracts/src/attendance/sync.ts:180-382, 644-710`). P3-T19.
 *
 * `POST /sync/outbox` is NOT a hook: the replay is `app/src/pwa/replay.ts`, which posts
 * through `api.post` from outside React so it can run from a background trigger as well as
 * from T-11's button.
 *
 * `GET /sync/reference-data` LANDED under P3-T26 (8 Sep 2026, guard = T-10's
 * `attendance_record.manage` OR T-11's `sync_status.read`, PD-305). `GET /sync/status`
 * LANDED under P3-T27 (9 Sep 2026, guard = `sync_status.read` alone, PD-322/PD-327).
 *
 * Same shape as `./attendance.ts`, THE REFERENCE MODULE.
 */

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
  /**
   * PD-445: the tablet's own install id (`pwa/device.ts`). The server enrols the device on
   * first contact and issues the fresh slice TO it (`issued_to = device_client_id`) — without
   * it PD-306's unissued slice stands and every offline capture against it 404s on replay.
   */
  deviceClientId?: string
  /** Omitted = the server defaults it to the id itself (PD-445). Never invented client-side. */
  label?: string
}

export type SyncStatusParams = {
  deviceClientId?: string
  since?: string
  page?: number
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
      params.deviceClientId ?? null,
      params.label ?? null,
    ] as const,
  status: (params: SyncStatusParams) =>
    [
      'sync',
      'status',
      params.deviceClientId ?? null,
      params.since ?? null,
      params.page ?? null,
      params.limit ?? null,
    ] as const,
  all: () => ['sync'] as const,
}

export const SYNC_KEYS = KEYS

// ── GET /sync/reference-data ─────────────────────────────────────────────────

/**
 * `GET /sync/reference-data?site=&department=&as_of=&covers_days=` —
 * `syncReferenceDataQuerySchema` (`sync.ts:192-199`). Disabled until a site is named.
 *
 * `covers_days` travels as the string `'7'`, and the schema's own `z.preprocess` (PD-300,
 * added by P3-T26 before the route was registered) coerces it — this client keeps sending the
 * string, exactly as `gridQuerySchema.exceptions_only`'s callers do. Every call cuts a FRESH
 * slice row on the server (PD-306), so ask only when the screen needs one. The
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
  if (params.deviceClientId) search.set('device_client_id', params.deviceClientId)
  if (params.label) search.set('label', params.label)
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
 * `GET /sync/status?device_client_id=&since=&page=&limit=` — `syncStatusQuerySchema`
 * (`sync.ts:653-660`). Disabled until the device id is known (`pwa/device.ts`).
 *
 * `limit`'s `z.preprocess` (PD-300, added by P3-T27 before the route was registered)
 * coerces the URL string the same way `covers_days` above does; this hook never sends it
 * today, but may now.
 */
export function useSyncStatus(
  params: SyncStatusParams,
  options: { enabled?: boolean } = {},
): UseQueryResult<SyncStatusResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page = paged ? params.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params.limit ?? 50 : OPTION_PAGE.limit
  const search = qs(
    {
      device_client_id: params.deviceClientId,
      since: params.since,
    },
    { page, limit },
  )
  const result = useQuery<SyncStatusResponse, ApiError>(
    {
      queryKey: KEYS.status({ ...params, page, limit }),
      queryFn: () => api.get<SyncStatusResponse>(`/sync/status${search}`),
      enabled: hasProvider && !!params.deviceClientId && (options.enabled ?? true),
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}
