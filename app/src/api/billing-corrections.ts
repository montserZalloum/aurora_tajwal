import { keepPreviousData, useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query'
import type {
  BillingCorrectionChooseRequest,
  BillingCorrectionResponse,
  BillingCorrectionsListQuery,
  BillingCorrectionsListResponse,
  CreditNoteCreateRequest,
  CreditNoteResponse,
  CreditNoteTransitionRequest,
  CreditNotesListQuery,
  CreditNotesListResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { BILLING_QUERY_ROOT, invalidateBilling } from './billing'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'
import type { PageParams } from './query-plumbing'

export type BillingCorrectionsListParams = Omit<BillingCorrectionsListQuery, 'page' | 'limit'> & Partial<PageParams>
export type CreditNotesListParams = Omit<CreditNotesListQuery, 'page' | 'limit'> & Partial<PageParams>

/** Corrections are an auditable billing read shared by the B-6 decision list. */
export function useBillingCorrections(
  params: BillingCorrectionsListParams = {},
): UseQueryResult<BillingCorrectionsListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const page = { page: params.page ?? OPTION_PAGE.page, limit: params.limit ?? OPTION_PAGE.limit }
  const filters = { contract: params.contract, period: params.period, status: params.status }
  const query = qs(filters, page)
  const result = useQuery<BillingCorrectionsListResponse, ApiError>(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'corrections', 'list', { ...filters, ...page }],
      queryFn: () => api.get<BillingCorrectionsListResponse>(`/billing/corrections${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useCreditNotes(
  params: CreditNotesListParams = {},
  options: { enabled?: boolean } = {},
): UseQueryResult<CreditNotesListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const page = { page: params.page ?? OPTION_PAGE.page, limit: params.limit ?? OPTION_PAGE.limit }
  const filters = { invoice: params.invoice, status: params.status }
  const query = qs(filters, page)
  const result = useQuery<CreditNotesListResponse, ApiError>(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'credit-notes', 'list', { ...filters, ...page }],
      queryFn: () => api.get<CreditNotesListResponse>(`/credit-notes${query}`),
      enabled: hasProvider && options.enabled !== false,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useChooseBillingCorrection() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: BillingCorrectionChooseRequest }) =>
        api.post<BillingCorrectionResponse>(`/billing/corrections/${id}/choose`, body),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

export function useCreateCreditNote() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ invoiceId, body }: { invoiceId: string; body: CreditNoteCreateRequest }) =>
        api.post<CreditNoteResponse>(`/invoices/${invoiceId}/credit-notes`, body),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

export type CreditNoteTransition = 'approve' | 'issue' | 'void'

export function useTransitionCreditNote() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({
        id,
        action,
        body = {},
      }: {
        id: string
        action: CreditNoteTransition
        body?: CreditNoteTransitionRequest
      }) => api.post<CreditNoteResponse>(
        action === 'approve'
          ? `/credit-notes/${id}/approve`
          : action === 'issue'
            ? `/credit-notes/${id}/issue`
            : `/credit-notes/${id}/void`,
        body,
      ),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

