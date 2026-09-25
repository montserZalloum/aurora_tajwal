import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  CreateDeviceInput,
  DeviceBadgeListResponse,
  DeviceConnection,
  DeviceHealthResponse,
  DeviceHealthQuery,
  DeviceHealthListTotals,
  DeviceListResponse,
  DevicePullRow,
  DeviceRow,
  PutTravelMatrixInput,
  RetireDeviceInput,
  TravelMatrixResponse,
  TravelMatrixWriteResult,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, keepPreviousWithin } from './query-plumbing'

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
export type { DeviceBadgeListResponse, DeviceBadgeRow } from '@tajwal/contracts'
export type { TravelMatrixResponse, TravelMatrixRow, TravelMatrixWriteResult } from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

export type DeviceListParams = {
  page?: number
  limit?: number
  site?: string
  connection?: DeviceConnection
  includeRetired?: boolean
}
export type DeviceBadgeParams = {
  page?: number
  limit?: number
  /** A device SERIAL — the join `person_identifier` actually keys on. */
  device?: string
  site?: string
  /** An exact badge value — E-4's «who already holds this here» (PD-527). Rows only. */
  value?: string
}
export type DeviceHealthParams = {
  page?: number
  limit?: number
  site?: string
  status?: DeviceHealthQuery['status']
  breachingOnly?: boolean
}
export type DeviceHealthListResponse = Omit<DeviceHealthResponse, 'totals'> & {
  totals: DeviceHealthListTotals
}

const KEYS = {
  list: (params: DeviceListParams) =>
    ['devices', 'list', params] as const,
  listAll: () => ['devices', 'list'] as const,
  badges: (params: DeviceBadgeParams) => ['devices', 'badges', params] as const,
  badgesAll: () => ['devices', 'badges'] as const,
  health: (params: DeviceHealthParams) => ['devices', 'health', params] as const,
  healthAll: () => ['devices', 'health'] as const,
  travelMatrix: (site: string | undefined) => ['travel-matrix', site ?? null] as const,
  travelMatrixAll: () => ['travel-matrix'] as const,
}

// ── the registry ──────────────────────────────────────────────────────────────

/** `GET /devices?site=&connection=&include_retired=` — `listDevicesQuerySchema`. Served as of
 *  P3-T32 (PD-320), behind `attendance.device.manage` OR `attendance.import.run` (PD-316) so
 *  T-5's picker works for an import operator; `include_retired` is coerced server-side. */
export function useDevices(
  params: DeviceListParams = {},
  options: { enabled?: boolean } = {},
): UseQueryResult<DeviceListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const request = {
    page: paged ? params.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params.limit ?? 50 : OPTION_PAGE.limit,
    site: params.site,
    connection: params.connection,
    includeRetired: params.includeRetired,
  }
  const queryString = qs(
    { site: request.site, connection: request.connection, include_retired: request.includeRetired },
    request,
  )
  const query = useQuery<DeviceListResponse, ApiError>(
    {
      queryKey: KEYS.list(request),
      queryFn: () => api.get<DeviceListResponse>(`/devices${queryString}`),
      enabled: hasProvider && options.enabled !== false,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...query, truncated: truncatedOf(query.data) }
}

/**
 * `GET /devices/badges?device=&site=` — A-15's enrolled badges. ONE query answers three
 * questions, which is why `device` is a parameter and not a path segment: `rows` are the
 * selected device's badges, and `totals` span the site-narrowed estate whatever `device`
 * says (INV-9, `device.ts`'s own note on this schema) — so `totals.by_device_serial` fills
 * the «عدد البطاقات» column for every row on the page, and `live + ended` is the KPI.
 *
 * Before this landed, all three read `packages/seed-data`'s `EMPLOYEES`, which is why the
 * panel showed plausible people who had nothing to do with the registry on screen.
 */
export function useDeviceBadges(
  params: DeviceBadgeParams = {},
  options: { enabled?: boolean } = {},
): UseQueryResult<DeviceBadgeListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const request = {
    page: paged ? params.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params.limit ?? 50 : OPTION_PAGE.limit,
    device: params.device,
    site: params.site,
    value: params.value,
  }
  const queryString = qs({ device: request.device, site: request.site, value: request.value }, request)
  const query = useQuery<DeviceBadgeListResponse, ApiError>(
    {
      queryKey: KEYS.badges(request),
      queryFn: () => api.get<DeviceBadgeListResponse>(`/devices/badges${queryString}`),
      enabled: hasProvider && options.enabled !== false,
      ...keepPreviousWithin(params.device, params.site, params.value),
    },
    client,
  )
  return { ...query, truncated: truncatedOf(query.data) }
}

// ── the fleet's health (T-12) ────────────────────────────────────────────────

/**
 * `GET /devices/health?site=&breaching_only=` — `deviceHealthQuerySchema`
 * (device.ts:317-326) is a strictObject: `site` and `breaching_only` are its only
 * keys, and `breaching_only` rides the URL only when the «what is wrong» filter is
 * on (its preprocess maps 'true'/'1' → true; the default is false).
 */
export function useDeviceHealth(
  params: DeviceHealthParams = {},
): UseQueryResult<DeviceHealthListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const request = {
    page: paged ? params.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params.limit ?? 50 : OPTION_PAGE.limit,
    site: params.site,
    status: params.status,
    breachingOnly: params.breachingOnly,
  }
  const query = qs(
    {
      site: request.site,
      status: request.status,
      breaching_only: request.breachingOnly,
    },
    { page: request.page, limit: request.limit },
  )
  const queryResult = useQuery<DeviceHealthListResponse, ApiError>(
    {
      queryKey: KEYS.health(request),
      queryFn: () => api.get<DeviceHealthListResponse>(`/devices/health${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...queryResult, truncated: truncatedOf(queryResult.data) }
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
        void client.invalidateQueries({ queryKey: KEYS.badgesAll() })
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
