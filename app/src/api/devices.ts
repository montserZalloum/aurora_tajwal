import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  CreateDeviceInput,
  DeviceConnection,
  DeviceHealthResponse,
  DeviceListResponse,
  DevicePullRow,
  DeviceRow,
  PutTravelMatrixInput,
  RetireDeviceInput,
  TravelMatrixResponse,
  TravelMatrixWriteResult,
} from '@tajwal/contracts'
import type { DeviceHealthListTotals } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { qs, useAmbientClient } from './query-plumbing'

/**
 * Hooks over `operations/devices` — the registry T-5's upload dialogue and (later,
 * T17/T18) A-15/T-12 read (P3-T16 lands `useDevices`; P3-T17 adds `useDeviceHealth`
 * and `usePullDevice` for T-12 «صحة الأجهزة», spec §2.16/§5). P3-T18 adds the two
 * registry writes A-15 owns (`useCreateDevice`, `useRetireDevice`) and the travel
 * matrix A-20 edits (`useTravelMatrix`, `useSaveTravelMatrix`).
 *
 * Same shape as `./attendance.ts`, THE REFERENCE MODULE.
 */

export type { DeviceHealthResponse, DeviceHealthRow, DeviceListResponse, DevicePullRow, DeviceRow, DeviceSilence } from '@tajwal/contracts'
export type { TravelMatrixResponse, TravelMatrixRow, TravelMatrixWriteResult } from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

export type DeviceListParams = { site?: string; connection?: DeviceConnection; includeRetired?: boolean }
export type DeviceHealthParams = { site?: string; breachingOnly?: boolean }

const KEYS = {
  list: (params: DeviceListParams) =>
    ['devices', 'list', params.site ?? null, params.connection ?? null, params.includeRetired ?? false] as const,
  listAll: () => ['devices', 'list'] as const,
  health: (params: DeviceHealthParams) => ['devices', 'health', params.site ?? null, params.breachingOnly ?? false] as const,
  healthAll: () => ['devices', 'health'] as const,
  travelMatrix: (site: string | undefined) => ['travel-matrix', site ?? null] as const,
  travelMatrixAll: () => ['travel-matrix'] as const,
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
export function useDeviceHealth(
  params: DeviceHealthParams & { status?: string; page?: number; limit?: number } = {},
): UseQueryResult<Omit<DeviceHealthResponse, 'totals'> & { totals: DeviceHealthListTotals }, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const page = params.page ?? 1
  const limit = params.limit ?? 50
  const query = qs(
    {
      site: params.site,
      status: params.status,
      breaching_only: params.breachingOnly ? 'true' : undefined,
    },
    { page, limit },
  )
  return useQuery(
    {
      queryKey: ['devices', 'health', { ...params, page, limit }],
      queryFn: () => api.get<Omit<DeviceHealthResponse, 'totals'> & { totals: DeviceHealthListTotals }>(`/devices/health${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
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

// ── the registry writes (A-15) ───────────────────────────────────────────────

/**
 * `POST /devices` — enrol a device and bind its serial to a site (FR-ATT-10).
 * `createDeviceSchema` is a strictObject on snake_case `deviceFields`: the caller
 * sends `site_id`, never the form's own `siteId`. A write invalidates and
 * refetches the registry — the row the server enrolled is the row A-15 shows.
 */
export function useCreateDevice(): UseMutationResult<DeviceRow, ApiError, CreateDeviceInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateDeviceInput) => api.post<DeviceRow>('/devices', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.listAll() })
      },
    },
    client,
  )
}

/**
 * `POST /devices/{id}/retire` — the ONLY way a device leaves the registry
 * (INV-10: the app role has no DELETE grant). `reason` is required
 * (`retireDeviceSchema`): the serial stays live and keeps resolving punches, so
 * the recorded reason is the only thing that later explains the silence.
 */
export function useRetireDevice(): UseMutationResult<DeviceRow, ApiError, { id: string; body: RetireDeviceInput }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: RetireDeviceInput }) =>
        api.post<DeviceRow>(`/devices/${id}/retire`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.listAll() })
        void client.invalidateQueries({ queryKey: KEYS.healthAll() })
      },
    },
    client,
  )
}

// ── the travel-time matrix (A-20) ────────────────────────────────────────────

/**
 * `GET /travel-matrix[?site=]` — the full matrix by default; `site` narrows to the
 * pairs touching one site (`travelMatrixQuerySchema` has no other filter). The
 * response's `totals` (`pairs_possible`, `pairs_not_evaluated`, `sites_without_geo`)
 * are the coverage A-20 reports — never recomputed client-side.
 */
export function useTravelMatrix(site?: string): UseQueryResult<TravelMatrixResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (site) search.set('site', site)
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.travelMatrix(site),
      queryFn: () => api.get<TravelMatrixResponse>(`/travel-matrix${query ? `?${query}` : ''}`),
      enabled: hasProvider,
    },
    client,
  )
}

/**
 * `PUT /travel-matrix` — A-20's save, and it is a BULK write, so it obeys the
 * preview rule (CONVENTIONS §4, `device.ts:551-557`): the same `pairs` go out
 * twice, `preview: true` first and `preview: false` only after the diff comes
 * back. Each call is one payload with the flag flipped — never recomputed
 * between the two. `putTravelMatrixSchema` carries the pair unordered (the writer
 * sorts) and refuses both directions of one pair in one body, so the caller
 * sends each edited pair exactly once. On commit the matrix read invalidates:
 * the mirrored cell comes from the server, not from local state.
 */
export function useSaveTravelMatrix(): UseMutationResult<
  TravelMatrixWriteResult,
  ApiError,
  PutTravelMatrixInput['pairs']
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (pairs: PutTravelMatrixInput['pairs']) => {
        await api.put<TravelMatrixWriteResult>('/travel-matrix', { pairs, preview: true })
        return api.put<TravelMatrixWriteResult>('/travel-matrix', { pairs, preview: false })
      },
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.travelMatrixAll() })
      },
    },
    client,
  )
}
