import { useContext } from 'react'
import {
  QueryClient,
  QueryClientContext,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type { DeviceConnection, DeviceHealthResponse, DeviceListResponse, DevicePullRow } from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over `operations/devices` — the registry T-5's upload dialogue and (later,
 * T17/T18) A-15/T-12 read (P3-T16 lands `useDevices`; P3-T17 adds `useDeviceHealth`
 * and `usePullDevice` for T-12 «صحة الأجهزة», spec §2.16/§5).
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

export type { DeviceHealthResponse, DeviceHealthRow, DeviceListResponse, DevicePullRow, DeviceRow, DeviceSilence } from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

export type DeviceListParams = { site?: string; connection?: DeviceConnection; includeRetired?: boolean }
export type DeviceHealthParams = { site?: string; breachingOnly?: boolean }

const KEYS = {
  list: (params: DeviceListParams) =>
    ['devices', 'list', params.site ?? null, params.connection ?? null, params.includeRetired ?? false] as const,
  health: (params: DeviceHealthParams) => ['devices', 'health', params.site ?? null, params.breachingOnly ?? false] as const,
  healthAll: () => ['devices', 'health'] as const,
}

// ── the registry ──────────────────────────────────────────────────────────────

/** `GET /devices?site=&connection=&include_retired=` — `listDevicesQuerySchema`. Served as of
 *  P3-T32 (PD-320), behind `attendance.device.manage` OR `attendance.import.run` (PD-316) so
 *  T-5's picker works for an import operator; `include_retired` is coerced server-side. */
export function useDevices(params: DeviceListParams = {}): UseQueryResult<DeviceListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.site) search.set('site', params.site)
  if (params.connection) search.set('connection', params.connection)
  if (params.includeRetired) search.set('include_retired', 'true')
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.list(params),
      queryFn: () => api.get<DeviceListResponse>(`/devices${query ? `?${query}` : ''}`),
      enabled: hasProvider,
    },
    client,
  )
}

// ── the fleet's health (T-12) ────────────────────────────────────────────────

/**
 * `GET /devices/health?site=&breaching_only=` — `deviceHealthQuerySchema`
 * (device.ts:317-326) is a strictObject: `site` and `breaching_only` are its only
 * keys, and `breaching_only` rides the URL only when the «what is wrong» filter is
 * on (its preprocess maps 'true'/'1' → true; the default is false).
 */
export function useDeviceHealth(params: DeviceHealthParams = {}): UseQueryResult<DeviceHealthResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.site) search.set('site', params.site)
  if (params.breachingOnly) search.set('breaching_only', 'true')
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.health(params),
      queryFn: () => api.get<DeviceHealthResponse>(`/devices/health${query ? `?${query}` : ''}`),
      enabled: hasProvider,
    },
    client,
  )
}

/**
 * `POST /devices/{id}/pull` — T-12's manual pull (spec §5). A write like any
 * other: the health read invalidates and refetches on success, never a row
 * patched in place — the pull it just triggered is exactly what the response
 * will not show yet.
 */
export function usePullDevice(): UseMutationResult<DevicePullRow, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (deviceId: string) => api.post<DevicePullRow>(`/devices/${deviceId}/pull`, {}),  // `triggerDevicePullSchema` is a strictObject — a bodyless POST is «expected object, received undefined» (422)
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.healthAll() })
      },
    },
    client,
  )
}
