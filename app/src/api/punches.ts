import { useContext } from 'react'
import {
  QueryClient,
  QueryClientContext,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type { ManualPairInput, ManualPairResult, PunchListResponse } from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over `operations/punches` — T-6's inspector (P3-T16). `GET /punches` has a
 * contract (`packages/contracts/src/attendance/punch.ts:471-492`) but no route yet;
 * `POST /punches/pair` is real today.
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
  ManualPairInput,
  ManualPairResult,
  PunchEventRow,
  PunchListResponse,
  PunchPairRow,
} from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

export type PunchesParams = { person?: string; date?: string; includeCleaned?: boolean }

const KEYS = {
  list: (params: PunchesParams) =>
    ['punches', params.person ?? null, params.date ?? null, params.includeCleaned ?? false] as const,
  all: () => ['punches'] as const,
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

// ── the manual repair (PD-135 — writes manual_pair, never manual) ───────────

/** `POST /punches/pair` — `manualPairSchema`. */
export function useManualPair(): UseMutationResult<ManualPairResult, ApiError, ManualPairInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: ManualPairInput) => api.post<ManualPairResult>('/punches/pair', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
