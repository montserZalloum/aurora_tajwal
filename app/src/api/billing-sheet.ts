import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import type {
  BillingSheetListQuery,
  BillingSheetListResponse,
  BillingSheetSourceQuery,
  BillingSheetSourceResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { BILLING_QUERY_ROOT } from './billing'
import { qs, useAmbientClient } from './query-plumbing'

/** Recorded classification rules for B-5, scoped by contract and period in the key. */
export function useBillingSheetSource(
  query: BillingSheetSourceQuery | undefined,
): UseQueryResult<BillingSheetSourceResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const contract = query?.contract
  const period = query?.period
  const search = qs({ contract, period })
  return useQuery(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'sheet', 'source', contract ?? null, period ?? null],
      queryFn: () => api.get<BillingSheetSourceResponse>(`/billing/sheet/source${search}`),
      enabled: hasProvider && !!contract && !!period,
    },
    client,
  )
}

export type BillingSheetParams = Pick<BillingSheetListQuery, 'contract' | 'period' | 'page' | 'limit'> & {
  enabled?: boolean
}

/** A person page and server totals over the complete contract-period population (R-40). */
export function useBillingSheet(
  params: BillingSheetParams,
): UseQueryResult<BillingSheetListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const { enabled = true, ...queryParams } = params
  const page = { page: queryParams.page ?? 1, limit: queryParams.limit ?? 25 }
  const query = qs({ contract: params.contract, period: params.period }, page)
  return useQuery(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'sheet', params.contract, params.period, page.page, page.limit],
      queryFn: () => api.get<BillingSheetListResponse>(`/billing/sheet${query}`),
      enabled: hasProvider && enabled && !!params.contract && !!params.period,
    },
    client,
  )
}
