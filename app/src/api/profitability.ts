import { useMutation, useQuery, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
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
  coverage: (query: Pick<CoverageReadQuery, 'contract'>) => ['billing', 'profitability', 'coverage', query.contract] as const,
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
  return useQuery(
    {
      queryKey: KEYS.profitability(query),
      queryFn: () => api.get<ProfitabilityReadResponse>(`/profitability?${search.toString()}`),
      enabled: hasProvider && !!query.scope_ref && query.from <= query.to,
    },
    client,
  )
}

/** The coverage read is contract-scoped by its API schema; rows carry their own period. */
export function useCoverageCommitment(
  contract: string,
): UseQueryResult<CoverageReadResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  search.set('contract', contract)
  search.set('page', String(OPTION_PAGE.page))
  search.set('limit', String(OPTION_PAGE.limit))
  return useQuery(
    {
      queryKey: KEYS.coverage({ contract }),
      queryFn: () => api.get<CoverageReadResponse>(`/coverage-commitment?${search.toString()}`),
      enabled: hasProvider && !!contract,
    },
    client,
  )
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
