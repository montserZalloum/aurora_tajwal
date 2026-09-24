import { queryOptions, useMutation, useQueries, useQuery, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
import type {
  CoverageReadQuery,
  CoverageReadResponse,
  ProfitabilityComputeRequest,
  ProfitabilityComputeResponse,
  ProfitabilityDecompositionRow,
  ProfitabilityReadQuery,
  ProfitabilityReadResponse,
  ProfitabilityScopeKind,
  ProfitabilitySnapshotRow,
} from '@tajwal/contracts'
import { invalidateBilling } from './billing'
import { api, type ApiError } from './client'
import { OPTION_PAGE, useAmbientClient } from './query-plumbing'
import { shiftPeriod } from '../lib/business-date'

export type {
  CoverageReadQuery,
  CoverageReadResponse,
  ProfitabilityComputeRequest,
  ProfitabilityComputeResponse,
  ProfitabilityDecompositionRow,
  ProfitabilityReadQuery,
  ProfitabilityReadResponse,
  ProfitabilityScopeKind,
  ProfitabilitySnapshotRow,
}

const KEYS = {
  profitability: (query: ProfitabilityReadQuery) => ['billing', 'profitability', 'read', query] as const,
  coverage: (contract: string, period: string) => ['billing', 'profitability', 'coverage', contract, period] as const,
}

/** Bound monthly fan-out to B-4's default one-year window (spec §2.10). */
const MAX_COVERAGE_PERIODS = 12

function coveragePeriods(from: string, to: string): string[] | null {
  if (from > to) return []
  const periods: string[] = []
  for (let period = from; period <= to; period = shiftPeriod(period, 1)) {
    if (periods.length === MAX_COVERAGE_PERIODS) return null
    periods.push(period)
  }
  return periods
}

export type CoverageWindowResult = {
  data: CoverageReadResponse | undefined
  error: ApiError | null
  isPending: boolean
  rangeTooLarge: boolean
  truncated: boolean
}

/** `GET /profitability` requires every scope and window field (spec §4, R-29). */
export function useProfitability(
  query: ProfitabilityReadQuery,
): UseQueryResult<ProfitabilityReadResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams({
    scope_kind: query.scope_kind,
    scope_ref: query.scope_ref,
    from: query.from,
    to: query.to,
  })
  return useQuery<ProfitabilityReadResponse, ApiError>(
    {
      queryKey: KEYS.profitability(query),
      queryFn: () => api.get<ProfitabilityReadResponse>(`/profitability?${search.toString()}`),
      enabled: hasProvider && !!query.scope_ref && query.from <= query.to,
    },
    client,
  )
}

/** Spec §2.10's month filter keeps each INV-9 count honest without omitting periods. */
export function useCoverageCommitment(
  contract: string,
  from: string,
  to: string,
): CoverageWindowResult {
  const { client, hasProvider } = useAmbientClient()
  const periods = coveragePeriods(from, to)
  const rangeTooLarge = periods === null
  const requests = useQueries(
    {
      queries: (periods ?? []).map((period) => queryOptions<CoverageReadResponse, ApiError>({
        queryKey: KEYS.coverage(contract, period),
        queryFn: () => {
          const search = new URLSearchParams({
            contract,
            period,
            page: String(OPTION_PAGE.page),
            limit: String(OPTION_PAGE.limit),
          })
          return api.get<CoverageReadResponse>(`/coverage-commitment?${search.toString()}`)
        },
        enabled: hasProvider && !!contract,
      })),
    },
    client,
  )

  const error = requests.find((request) => request.error)?.error ?? null
  const responses = requests.map((request) => request.data)
  const isPending = !rangeTooLarge && requests.some((request) => request.isPending)
  const hasAllResponses = requests.length > 0 && responses.every((response) => response !== undefined)
  if (!hasAllResponses) {
    return { data: undefined, error, isPending, rangeTooLarge, truncated: false }
  }

  const data = responses as CoverageReadResponse[]
  const byDepartment: Record<string, number> = {}
  for (const response of data) {
    for (const [department, count] of Object.entries(response.totals.by_department)) {
      byDepartment[department] = (byDepartment[department] ?? 0) + count
    }
  }
  return {
    data: {
      rows: data.flatMap((response) => response.rows),
      total_row_count: data.reduce((count, response) => count + response.total_row_count, 0),
      totals: { by_department: byDepartment },
    },
    error,
    isPending,
    rangeTooLarge,
    truncated: data.some((response) => response.total_row_count > response.rows.length),
  }
}

/** Recompute runs inline; the POST response is its progress (R-34). */
export function useComputeProfitability(): UseMutationResult<
  ProfitabilityComputeResponse,
  ApiError,
  ProfitabilityComputeRequest
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: ProfitabilityComputeRequest) =>
        api.post<ProfitabilityComputeResponse>('/profitability/compute', body),
      onSuccess: () => {
        void invalidateBilling(client)
      },
    },
    client,
  )
}
