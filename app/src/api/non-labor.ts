import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  NonLaborItemResponse,
  NonLaborItemRow,
  NonLaborItemWrite,
  NonLaborItemsListResponse,
  NonLaborUsageCreateRequest,
  NonLaborUsageListQuery,
  NonLaborUsageListResponse,
  NonLaborUsageResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { BILLING_QUERY_ROOT, invalidateBilling } from './billing'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'
import type { PageParams } from './query-plumbing'

export type {
  NonLaborItemResponse,
  NonLaborItemRow,
  NonLaborItemWrite,
  NonLaborItemsListResponse,
  NonLaborUsageCreateRequest,
  NonLaborUsageListResponse,
  NonLaborUsageResponse,
}

export type NonLaborUsageQuery = Omit<NonLaborUsageListQuery, 'page' | 'limit'> & Partial<PageParams>

const KEYS = {
  items: (contractId: string | undefined, asOf: string | undefined, page: PageParams) =>
    [...BILLING_QUERY_ROOT, 'non-labor-items', contractId ?? null, asOf ?? null, page.page, page.limit] as const,
  usage: (query: NonLaborUsageQuery, page: PageParams) =>
    [...BILLING_QUERY_ROOT, 'non-labor-usage', query.package ?? null, query.period ?? null, page.page, page.limit] as const,
}

/** `GET /non-labor-items?contract=` — the catalogue is always contract-scoped. */
export function useNonLaborItems(
  contractId: string | undefined,
  page?: Partial<PageParams>,
  asOf?: string,
): UseQueryResult<NonLaborItemsListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const requestPage = {
    page: page?.page ?? OPTION_PAGE.page,
    limit: page?.limit ?? OPTION_PAGE.limit,
  }
  const query = qs({ contract: contractId, as_of: asOf }, requestPage)
  const result = useQuery<NonLaborItemsListResponse, ApiError>(
    {
      queryKey: KEYS.items(contractId, asOf, requestPage),
      queryFn: () => api.get<NonLaborItemsListResponse>(`/non-labor-items${query}`),
      enabled: hasProvider && !!contractId,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/** `GET /non-labor-usage?package=&period=` — the envelope owns its row count and amount. */
export function useNonLaborUsage(
  query: NonLaborUsageQuery = {},
): UseQueryResult<NonLaborUsageListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const requestPage = {
    page: query.page ?? OPTION_PAGE.page,
    limit: query.limit ?? OPTION_PAGE.limit,
  }
  const search = qs({ package: query.package, period: query.period }, requestPage)
  const result = useQuery<NonLaborUsageListResponse, ApiError>(
    {
      queryKey: KEYS.usage(query, requestPage),
      queryFn: () => api.get<NonLaborUsageListResponse>(`/non-labor-usage${search}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/** `POST /non-labor-items` */
export function useCreateNonLaborItem(): UseMutationResult<NonLaborItemResponse, ApiError, NonLaborItemWrite> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body) => api.post<NonLaborItemResponse>('/non-labor-items', body),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

export type UpdateNonLaborItemInput = { id: string; body: NonLaborItemWrite }

/** `PUT /non-labor-items/{id}` — a started item can only be changed by a dated successor. */
export function useUpdateNonLaborItem(): UseMutationResult<
  NonLaborItemResponse,
  ApiError,
  UpdateNonLaborItemInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }) => api.put<NonLaborItemResponse>(`/non-labor-items/${id}`, body),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

/** `POST /non-labor-usage` */
export function useRecordNonLaborUsage(): UseMutationResult<
  NonLaborUsageResponse,
  ApiError,
  NonLaborUsageCreateRequest
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body) => api.post<NonLaborUsageResponse>('/non-labor-usage', body),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}
