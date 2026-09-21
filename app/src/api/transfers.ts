import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  CreateInternalTransferInput,
  InternalTransferPreviewResponse,
  InternalTransferResponse,
  InternalTransfersResponse as ContractInternalTransfersResponse,
  VoidInternalTransferInput,
} from '@tajwal/contracts'
import type { InternalTransferListTotals } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'
import type { PageParams } from './query-plumbing'

/**
 * Hooks over `/internal-transfers` (phase-5 spec §4, §5 «P-13»; IR-8, BR-18,
 * PD-398) — P-13's server surface, against the landed
 * `api/src/money/payroll/payroll-transfer.controller.ts`.
 *
 * Same shape as `./payroll.ts` / `./advances.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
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

// ── the contracts' payload shapes, re-exported so a page imports one module ──

export type {
  CreateInternalTransferInput,
  InternalTransferPreviewResponse,
  InternalTransferResponse,
  InternalTransferRow,
  InternalTransfersQuery,
  TransferKind,
  TransferPreviewLine,
  VoidInternalTransferInput,
} from '@tajwal/contracts'

export type InternalTransfersResponse = ContractInternalTransfersResponse & { totals: InternalTransferListTotals }

// ── query keys ───────────────────────────────────────────────────────────────

export type InternalTransferListParams = {
  person?: string
  period?: string
  kind?: string
  q?: string
  page?: number
  limit?: number
}

const KEYS = {
  list: (params: InternalTransferListParams) =>
    ['internal-transfers', 'list', params.person ?? null, params.period ?? null, params.kind ?? null, params.q ?? null, params.page ?? 1, params.limit ?? 50] as const,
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
): UseQueryResult<InternalTransfersResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page: PageParams = paged
    ? { page: params.page ?? 1, limit: params.limit ?? 50 }
    : OPTION_PAGE
  const result = useQuery<InternalTransfersResponse, ApiError>(
    {
      queryKey: KEYS.list(params),
      queryFn: () =>
        api.get<InternalTransfersResponse>(`/internal-transfers${qs({ person: params.person, period: params.period }, page)}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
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
