import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  QuotationAcceptPreviewResponse,
  QuotationAcceptRequest,
  QuotationCreateRequest,
  QuotationResponse,
  QuotationRow,
  QuotationsListQuery,
  QuotationsListResponse,
  QuotationSupersedeRequest,
  QuotationTransitionRequest,
  QuotationUpdateRequest,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { BILLING_QUERY_ROOT, invalidateBilling } from './billing'
import { qs, useAmbientClient, type ListResponse } from './query-plumbing'

export type QuotationsListParams = Pick<QuotationsListQuery, 'client' | 'status' | 'page' | 'limit'> & {
  enabled?: boolean
}
export type QuotationsEnvelope = ListResponse<QuotationRow, QuotationsListResponse['totals']>

const KEYS = {
  list: (params: QuotationsListParams) => [...BILLING_QUERY_ROOT, 'quotations', 'list', params] as const,
  detail: (id: string | undefined) => [...BILLING_QUERY_ROOT, 'quotations', 'detail', id ?? null] as const,
}

/** The B-7 list — row counts and status totals are the server's envelope. */
export function useQuotations(
  params: QuotationsListParams,
): UseQueryResult<QuotationsListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const { enabled = true, ...listParams } = params
  const page = { page: params.page ?? 1, limit: params.limit ?? 50 }
  const query = qs({ client: params.client, status: params.status }, page)
  return useQuery(
    {
      queryKey: KEYS.list({ ...listParams, ...page }),
      queryFn: () => api.get<QuotationsListResponse>(`/quotations${query}`),
      enabled: hasProvider && enabled,
      placeholderData: keepPreviousData,
    },
    client,
  )
}

/** `GET /quotations/{id}` loads a draft's persisted lines before editing. */
export function useQuotation(id: string | undefined): UseQueryResult<QuotationResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.detail(id),
      queryFn: () => api.get<QuotationResponse>(`/quotations/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

function useQuotationWrite<TVariables>(
  mutationFn: (variables: TVariables) => Promise<QuotationResponse>,
): UseMutationResult<QuotationResponse, ApiError, TVariables> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn,
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

export function useCreateQuotation(): UseMutationResult<QuotationResponse, ApiError, QuotationCreateRequest> {
  return useQuotationWrite((body) => api.post<QuotationResponse>('/quotations', body))
}

export function useUpdateQuotation(): UseMutationResult<
  QuotationResponse,
  ApiError,
  { id: string; body: QuotationUpdateRequest }
> {
  return useQuotationWrite(({ id, body }) => api.put<QuotationResponse>(`/quotations/${id}`, body))
}

export function useSendQuotation(): UseMutationResult<
  QuotationResponse,
  ApiError,
  { id: string; body: QuotationTransitionRequest }
> {
  return useQuotationWrite(({ id, body }) => api.post<QuotationResponse>(`/quotations/${id}/send`, body))
}

export function useRejectQuotation(): UseMutationResult<
  QuotationResponse,
  ApiError,
  { id: string; body: QuotationTransitionRequest }
> {
  return useQuotationWrite(({ id, body }) => api.post<QuotationResponse>(`/quotations/${id}/reject`, body))
}

export function useSupersedeQuotation(): UseMutationResult<
  QuotationResponse,
  ApiError,
  { id: string; body: QuotationSupersedeRequest }
> {
  return useQuotationWrite(({ id, body }) => api.post<QuotationResponse>(`/quotations/${id}/supersede`, body))
}

/** Preview is a read-only POST and deliberately does not invalidate billing data. */
export function useQuotationAcceptPreview(): UseMutationResult<QuotationAcceptPreviewResponse, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id) => api.post<QuotationAcceptPreviewResponse>(`/quotations/${id}/accept/preview`, {}),
    },
    client,
  )
}

export function useAcceptQuotation(): UseMutationResult<
  QuotationResponse,
  ApiError,
  { id: string; body: QuotationAcceptRequest }
> {
  return useQuotationWrite(({ id, body }) => api.post<QuotationResponse>(`/quotations/${id}/accept`, body))
}

export type {
  QuotationAcceptPreviewResponse,
  QuotationAcceptRequest,
  QuotationCreateRequest,
  QuotationResponse,
  QuotationRow,
  QuotationStatus,
  QuotationSupersedeRequest,
  QuotationTransitionRequest,
  QuotationUpdateRequest,
} from '@tajwal/contracts'
