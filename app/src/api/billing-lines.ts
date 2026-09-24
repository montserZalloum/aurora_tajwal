import { useEffect } from 'react'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  BillingLineResponse,
  BillingLineSetBillableRequest,
  BillingLinesListQuery,
  BillingLinesListResponse,
  BillingRunCreateRequest,
  BillingRunCreateResponse,
  BillingRunResponse,
  BillingRunStatus,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { BILLING_QUERY_ROOT, invalidateBilling } from './billing'
import { OPTION_PAGE, qs, useAmbientClient } from './query-plumbing'
import type { ListResponse } from './query-plumbing'
import type { ReasonCodeRow } from './identity'

/**
 * The shared B-1 billing line read (R-32). T13 appends later billing-line hooks below this
 * read, and T16a imports it. Every filter is optional so the sheet can load before a
 * contract is selected. Reads use the shared billing invalidation root.
 */

const acceptedQueryKeys = [
  'contract',
  'package',
  'department',
  'period',
  'hour_class',
  'billable',
  'status',
  'invoice',
  'person',
  'page',
  'limit',
] as const satisfies readonly (keyof BillingLinesListQuery)[]

function queryString(query: BillingLinesListQuery): string {
  const params: Partial<BillingLinesListQuery> = {}
  for (const key of acceptedQueryKeys) {
    const value = query[key]
    if (value !== undefined) Object.assign(params, { [key]: value })
  }
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value))
  }
  const encoded = search.toString()
  return encoded ? `?${encoded}` : ''
}

export function useBillingLines(
  query: BillingLinesListQuery,
): UseQueryResult<BillingLinesListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = queryString(query)
  return useQuery(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'lines', query],
      queryFn: () => api.get<BillingLinesListResponse>(`/billing/lines${search}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
}

const TERMINAL_BILLING_RUN_STATUSES: ReadonlySet<BillingRunStatus> = new Set([
  'completed',
  'failed',
  'void',
])

/** `GET /billing/lines/{id}` — loaded only when the reader opens «لماذا هذا الرقم؟». */
export function useBillingLine(lineId: string | null): UseQueryResult<BillingLineResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'line', lineId],
      queryFn: () => api.get<BillingLineResponse>(`/billing/lines/${lineId}`),
      enabled: hasProvider && !!lineId,
    },
    client,
  )
}

export type SetBillingLineBillableInput = {
  lineId: string
  body: BillingLineSetBillableRequest
}

/** The reason code is mandatory on the API write (spec §4). */
export function useSetBillingLineBillable(): UseMutationResult<
  BillingLineResponse['line'],
  ApiError,
  SetBillingLineBillableInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ lineId, body }) =>
        api.put<BillingLineResponse['line']>(`/billing/lines/${lineId}/billable`, body),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

/** `GET /reason-codes?domain=billing`, enabled only while the billable modal is open. */
export function useBillingReasonCodes(enabled: boolean): UseQueryResult<ListResponse<ReasonCodeRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ domain: 'billing' }, OPTION_PAGE)
  return useQuery(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'reason-codes', 'billing'],
      queryFn: () => api.get<ListResponse<ReasonCodeRow>>(`/reason-codes${query}`),
      enabled: hasProvider && enabled,
    },
    client,
  )
}

/** `POST /billing/runs` — exactly one scope subject is required by the contract. */
export function useStartBillingRun(): UseMutationResult<
  BillingRunCreateResponse,
  ApiError,
  BillingRunCreateRequest
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body) => api.post<BillingRunCreateResponse>('/billing/runs', body),
      onSuccess: () => invalidateBilling(client),
    },
    client,
  )
}

/** `GET /billing/runs/{id}` polls while queued/running; PD-292 keeps progress off SSE. */
export function useBillingRun(runId: string | null): UseQueryResult<BillingRunResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = useQuery<BillingRunResponse, ApiError>(
    {
      queryKey: [...BILLING_QUERY_ROOT, 'run', runId],
      queryFn: () => api.get<BillingRunResponse>(`/billing/runs/${runId}`),
      enabled: hasProvider && !!runId,
      refetchInterval: (current) => {
        if (current.state.status === 'error') return false
        const status = current.state.data?.status
        return status && TERMINAL_BILLING_RUN_STATUSES.has(status) ? false : 500
      },
    },
    client,
  )

  const terminalRunId = query.data && TERMINAL_BILLING_RUN_STATUSES.has(query.data.status)
    ? query.data.run_id
    : null

  useEffect(() => {
    if (terminalRunId) void invalidateBilling(client)
  }, [client, terminalRunId])

  return query
}
