import { useContext } from 'react'
import { QueryClient, QueryClientContext, useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { DeviceConnection, DeviceListResponse } from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over `operations/devices` — the registry T-5's upload dialogue and (later,
 * T17/T18) A-15/T-12 read (P3-T16 lands `useDevices`; later tasks extend this file).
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

export type { DeviceListResponse, DeviceRow } from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

export type DeviceListParams = { site?: string; connection?: DeviceConnection; includeRetired?: boolean }

const KEYS = {
  list: (params: DeviceListParams) =>
    ['devices', 'list', params.site ?? null, params.connection ?? null, params.includeRetired ?? false] as const,
}

// ── the registry ──────────────────────────────────────────────────────────────

/** `GET /devices?site=&connection=&include_retired=` — `listDevicesQuerySchema`. */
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
