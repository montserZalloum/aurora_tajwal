import { useContext } from 'react'
import {
  QueryClient,
  QueryClientContext,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  CreateInternalTransferInput,
  InternalTransferPreviewResponse,
  InternalTransferResponse,
  InternalTransfersResponse,
  VoidInternalTransferInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over `/internal-transfers` (phase-5 spec §4, §5 «P-13»; IR-8, BR-18,
 * PD-398) — P-13's server surface, against the landed
 * `api/src/money/payroll/payroll-transfer.controller.ts`.
 *
 * Same shape as `./payroll.ts` / `./advances.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` is copied from them verbatim so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * A transfer MOVES hours or money, never copies. `hours_seconds` is an INTEGER
 * QUANTITY (INV-5) and the preview's deltas are 4-dp money STRINGS; the page
 * renders them through `<Num>` and never re-prices them. The apply refusal for a
 * side that names no payslip is a 409 `source_slip_missing` / `target_slip_missing`
 * envelope (PD-398) surfaced verbatim as `ApiError.messageAr`.
 *
 * The list read `GET /internal-transfers?person=&period=` (P5-FIX-01, PD-94) is
 * owed by the parallel api lane; this hook targets it and the spec mocks its
 * `{rows, total_row_count}` envelope.
 */

// ── the provider-less render-smoke-test escape hatch (mirrors ./payroll.ts) ──

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

// ── the contracts' payload shapes, re-exported so a page imports one module ──

export type {
  CreateInternalTransferInput,
  InternalTransferPreviewResponse,
  InternalTransferResponse,
  InternalTransferRow,
  InternalTransfersQuery,
  InternalTransfersResponse,
  TransferKind,
  TransferPreviewLine,
  VoidInternalTransferInput,
} from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

export type InternalTransferListParams = { person?: string; period?: string }

const KEYS = {
  list: (params: InternalTransferListParams) =>
    ['internal-transfers', 'list', params.person ?? null, params.period ?? null] as const,
  /** The prefix every transfer read shares — a write invalidates it. */
  all: () => ['internal-transfers'] as const,
}

// ── the read ─────────────────────────────────────────────────────────────────

/**
 * `GET /internal-transfers?person=&period=` (P5-FIX-01, PD-94) →
 * `{rows, total_row_count}`. Both filters are optional; only defined ones reach
 * the query string (`internalTransfersQuerySchema` is a `strictObject`).
 */
export function useInternalTransfers(
  params: InternalTransferListParams = {},
): UseQueryResult<InternalTransfersResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.person) search.set('person', params.person)
  if (params.period) search.set('period', params.period)
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.list(params),
      queryFn: () =>
        api.get<InternalTransfersResponse>(`/internal-transfers${query ? `?${query}` : ''}`),
      enabled: hasProvider,
    },
    client,
  )
}

// ── the writes (all idempotent through client.ts) ────────────────────────────

/**
 * `POST /internal-transfers/preview` (`createInternalTransferSchema`) → BOTH
 * sides' `source_delta`/`target_delta` and the lines that carry them (spec
 * §2.15). The preview moves nothing; the deltas are served, never computed here.
 */
export function usePreviewInternalTransfer(): UseMutationResult<
  InternalTransferPreviewResponse,
  ApiError,
  CreateInternalTransferInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateInternalTransferInput) =>
        api.post<InternalTransferPreviewResponse>('/internal-transfers/preview', body),
    },
    client,
  )
}

/** `POST /internal-transfers` (`createInternalTransferSchema`) → `{transfer}` (draft). */
export function useCreateInternalTransfer(): UseMutationResult<
  InternalTransferResponse,
  ApiError,
  CreateInternalTransferInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateInternalTransferInput) =>
        api.post<InternalTransferResponse>('/internal-transfers', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /internal-transfers/{id}/apply` — SENSITIVE: it zeroes the source's payable
 * and is the one act that moves hours between payroll objects. A side whose ref names
 * no payslip is a 409 `target_slip_missing` / `source_slip_missing` (PD-398).
 */
export function useApplyInternalTransfer(): UseMutationResult<
  InternalTransferResponse,
  ApiError,
  string
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<InternalTransferResponse>(`/internal-transfers/${id}/apply`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /internal-transfers/{id}/void` (`voidInternalTransferSchema` `{reason}`) —
 * reverses both lines, so the reason is mandatory.
 */
export function useVoidInternalTransfer(): UseMutationResult<
  InternalTransferResponse,
  ApiError,
  { id: string; body: VoidInternalTransferInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: VoidInternalTransferInput }) =>
        api.post<InternalTransferResponse>(`/internal-transfers/${id}/void`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
