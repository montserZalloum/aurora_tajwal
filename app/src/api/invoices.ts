import { keepPreviousData, useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query'
import type {
  BillingLinesListResponse,
  InvoiceCancelRequest,
  InvoiceCreateRequest,
  InvoiceIssueRequest,
  InvoicePreviewRequest,
  InvoicePreviewResponse,
  InvoiceResponse,
  InvoiceSupersedeDecisionRequest,
  InvoiceSupersedeRequest,
  InvoiceSupersedeResponse,
  InvoiceTemplateRow,
  InvoiceTemplatesListQuery,
  InvoiceTemplatesListResponse,
  InvoicesListQuery,
  InvoicesListResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { BILLING_QUERY_ROOT, invalidateBilling } from './billing'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'
import type { PageParams } from './query-plumbing'

export type InvoiceListParams = Omit<InvoicesListQuery, 'page' | 'limit'> & Partial<PageParams>
export type InvoiceTemplateListParams = Omit<InvoiceTemplatesListQuery, 'page' | 'limit'> & Partial<PageParams>

/** Billing reads share the R-32 root so changes from B-6 refresh invoice state here too. */
export function useInvoices(
  params: InvoiceListParams = {},
  options: { enabled?: boolean } = {},
): UseQueryResult<InvoicesListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const page = { page: params.page ?? OPTION_PAGE.page, limit: params.limit ?? OPTION_PAGE.limit }
  const filters = {
    client: params.client,
    contract: params.contract,
    package: params.package,
    period: params.period,
    status: params.status,
  }
  const query = qs(filters, page)
  const result = useQuery<InvoicesListResponse, ApiError>(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'invoices', 'list', { ...filters, ...page }],
      queryFn: () => api.get<InvoicesListResponse>(`/invoices${query}`),
      enabled: hasProvider && options.enabled !== false,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/** `GET /invoices/{id}` returns the invoice and its aggregated, name-free lines. */
export function useInvoice(invoiceId: string | undefined): UseQueryResult<InvoiceResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<InvoiceResponse, ApiError>(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'invoices', 'detail', invoiceId ?? null],
      queryFn: () => api.get<InvoiceResponse>(`/invoices/${invoiceId}`),
      enabled: hasProvider && !!invoiceId,
    },
    client,
  )
}

/** The template catalog is optional for invoice readers (R-39); a 403 stays a page-level fallback. */
export function useInvoiceTemplates(
  contractId: string | undefined,
  options: { enabled?: boolean } = {},
): UseQueryResult<InvoiceTemplatesListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const params: InvoiceTemplateListParams = { contract: contractId, ...OPTION_PAGE }
  const query = qs({ contract: contractId }, OPTION_PAGE)
  const result = useQuery<InvoiceTemplatesListResponse, ApiError>(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'invoice-templates', 'list', params],
      queryFn: () => api.get<InvoiceTemplatesListResponse>(`/invoice-templates${query}`),
      enabled: hasProvider && !!contractId && options.enabled !== false,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/** Source rows for B-6's correction wizard; the request needs billing-line ids, not invoice-row ids. */
export function useInvoiceSourceLines(invoiceId: string | undefined): UseQueryResult<BillingLinesListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ invoice: invoiceId }, OPTION_PAGE)
  return useQuery<BillingLinesListResponse, ApiError>(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'invoice-source-lines', invoiceId ?? null],
      queryFn: () => api.get<BillingLinesListResponse>(`/billing/lines${query}`),
      enabled: hasProvider && !!invoiceId,
      placeholderData: keepPreviousData,
    },
    client,
  )
}

/** `POST /invoices/preview` is read-only, so it deliberately does not invalidate billing data. */
export function useInvoicePreview() {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: (body: InvoicePreviewRequest) =>
      api.post<InvoicePreviewResponse>('/invoices/preview', body),
  }, client)
}

export function useCreateInvoice() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: InvoiceCreateRequest) => api.post<InvoiceResponse>('/invoices', body),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

export function useRegenerateInvoice() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<InvoiceResponse>(`/invoices/${id}/regenerate`, {}),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

export function useIssueInvoice() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body = {} }: { id: string; body?: InvoiceIssueRequest }) =>
        api.post<InvoiceResponse>(`/invoices/${id}/issue`, body),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

export function useCancelInvoice() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: InvoiceCancelRequest }) =>
        api.post<InvoiceResponse>(`/invoices/${id}/cancel`, body),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

export function useRequestInvoiceSupersede() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: InvoiceSupersedeRequest }) =>
        api.post<InvoiceSupersedeResponse>(`/invoices/${id}/supersede`, body),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

export function useDecideInvoiceSupersede() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({
        id,
        decision,
        body = {},
      }: {
        id: string
        decision: 'approve' | 'reject'
        body?: InvoiceSupersedeDecisionRequest
      }) => api.post<InvoiceSupersedeResponse>(
        decision === 'approve'
          ? `/invoices/${id}/supersede/approve`
          : `/invoices/${id}/supersede/reject`,
        body,
      ),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

export type { InvoiceTemplateRow }
