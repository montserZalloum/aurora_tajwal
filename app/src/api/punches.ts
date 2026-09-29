import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  ManualPairInput,
  ManualPairResult,
  PunchListResponse,
  UnresolvedPunchesQuery,
  UnresolvedPunchListResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'

/**
 * Hooks over `operations/punches` — T-6's inspector (P3-T16). Both routes are served:
 * `GET /punches?person=&date=&include_cleaned=` as of P3-T32 (PD-319 — `date` is the ENTRY
 * day, BR-5; `include_cleaned` is coerced server-side, PD-294/PD-316, so this hook keeps
 * sending `'true'`) and `POST /punches/pair` since wave 1A.
 *
 * Same shape as `./attendance.ts`, THE REFERENCE MODULE.
 */

export type {
  ManualPairInput,
  ManualPairResult,
  PunchEventRow,
  PunchListResponse,
  PunchPairRow,
  UnresolvedPunchListResponse,
  UnresolvedPunchesQuery,
} from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

export type PunchesParams = { person?: string; date?: string; includeCleaned?: boolean }
export type UnresolvedPunchesParams = Omit<UnresolvedPunchesQuery, 'page' | 'limit'> & {
  page?: number
  limit?: number
}

const KEYS = {
  list: (params: PunchesParams) =>
    ['punches', params.person ?? null, params.date ?? null, params.includeCleaned ?? false] as const,
  all: () => ['punches'] as const,
  unresolved: (params: UnresolvedPunchesParams) =>
    [
      'punches',
      'unresolved',
      params.device ?? null,
      params.site ?? null,
      params.period,
      params.status ?? null,
      params.page ?? null,
      params.limit ?? null,
    ] as const,
}

// ── the day's punches (T-6) ──────────────────────────────────────────────────

/**
 * `GET /punches?person=&date=&include_cleaned=` — `listPunchesQuerySchema`, both
 * `person` and `date` required by the server; this hook stays disabled until the
 * caller has both.
 */
export function usePunches(params: PunchesParams): UseQueryResult<PunchListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.person) search.set('person', params.person)
  if (params.date) search.set('date', params.date)
  if (params.includeCleaned) search.set('include_cleaned', 'true')
  return useQuery(
    {
      queryKey: KEYS.list(params),
      queryFn: () => api.get<PunchListResponse>(`/punches?${search.toString()}`),
      enabled: hasProvider && !!params.person && !!params.date,
    },
    client,
  )
}

// ── unresolved punches (T-6's queue) ────────────────────────────────────────

/** `GET /punches/unresolved?device=&site=&period=&status=&page=&limit=`.
 * The one-day person table above stays bounded by its required person/date scope. */
export function useUnresolvedPunches(
  params: UnresolvedPunchesParams,
): UseQueryResult<UnresolvedPunchListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page = paged ? params.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params.limit ?? 50 : OPTION_PAGE.limit
  const query = qs(
    {
      device: params.device,
      site: params.site,
      period: params.period,
      status: params.status,
    },
    { page, limit },
  )
  const result = useQuery<UnresolvedPunchListResponse, ApiError>(
    {
      queryKey: KEYS.unresolved({ ...params, page, limit }),
      queryFn: () => api.get<UnresolvedPunchListResponse>(`/punches/unresolved${query}`),
      enabled: hasProvider && !!params.period,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the manual repair (T-6 — pair existing evidence or complete one missing side) ─

/** `POST /punches/pair` — `manualPairSchema`. */
export function useManualPair(): UseMutationResult<ManualPairResult, ApiError, ManualPairInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: ManualPairInput) => api.post<ManualPairResult>('/punches/pair', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
        void client.invalidateQueries({ queryKey: ['attendance'] })
        void client.invalidateQueries({ queryKey: ['review-queue'] })
      },
    },
    client,
  )
}
