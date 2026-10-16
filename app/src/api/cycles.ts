import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  AddPayCycleParticipantInput,
  PayCycleAdvanceWindowsQuery,
  PayCycleAdvanceWindowsResponse,
  ClosePayCycleByDecisionInput,
  CreatePayCycleInput,
  PayCycleHalvesResponse,
  PayCycleParticipantsResponse,
  PayCycleResponse,
  PayCyclesQuery as ContractPayCyclesQuery,
  PayCyclesResponse as ContractPayCyclesResponse,
  UpdatePayCycleInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'
import type { PageParams } from './query-plumbing'

/**
 * Hooks over `/pay-cycles` (phase-5 spec §4, §5 «P-9»; FR-PAY-16, §2.14) — P-9's
 * server surface, against the landed
 * `api/src/money/payroll/pay-cycle.controller.ts`.
 *
 * Same shape as `./payroll.ts` / `./advances.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * `personal_daily_rate` is a 4-dp money STRING on the wire (INV-5) and is handed
 * back untouched; the page never calls `Number()`/`.toFixed()` on it. Every list
 * answer declares `total_row_count` (PD-94) — the page renders the envelope's
 * count, never `rows.length`. A foreign-entity or missing id is the SAME 404
 * (PD-191), never a permission message.
 */

// ── the contracts' payload shapes, re-exported so a page imports one module ──

export type {
  AddPayCycleParticipantInput,
  PayCycleAdvanceWindow,
  PayCycleAdvanceWindowsQuery,
  PayCycleAdvanceWindowsResponse,
  ClosePayCycleByDecisionInput,
  CreatePayCycleInput,
  PayCycleHalf,
  PayCycleHalvesResponse,
  PayCycleParticipantsResponse,
  PayCycleParticipationRow,
  PayCycleResponse,
  PayCycleRow,
  UpdatePayCycleInput,
} from '@tajwal/contracts'

export type PayCyclesQuery = Omit<ContractPayCyclesQuery, 'page' | 'limit'> & { page?: number; limit?: number }
export type PayCyclesResponse = ContractPayCyclesResponse

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  list: (query: PayCyclesQuery) =>
    ['pay-cycles', 'list', query.status ?? null, query.from ?? null, query.to ?? null, query.page ?? 1, query.limit ?? 50] as const,
  halves: (id: string | null | undefined) => ['pay-cycles', 'halves', id ?? null] as const,
  advanceWindows: (query: PayCycleAdvanceWindowsQuery) => ['pay-cycles', 'advance-windows', query.period_start, query.period_end ?? null] as const,
  /** The prefix every cycle read shares — a write invalidates them together. */
  all: () => ['pay-cycles'] as const,
}

/** P-9's optional P-6 batch picker; only same-entity windows overlapping these dates arrive. */
export function usePayCycleAdvanceWindows(
  query: PayCycleAdvanceWindowsQuery,
): UseQueryResult<PayCycleAdvanceWindowsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.advanceWindows(query),
      queryFn: () => api.get<PayCycleAdvanceWindowsResponse>(`/pay-cycles/advance-windows${qs({
        period_start: query.period_start,
        period_end: query.period_end ?? undefined,
      })}`),
      enabled: hasProvider && !!query.period_start,
    },
    client,
  )
}

// ── the reads ────────────────────────────────────────────────────────────────

/**
 * `GET /pay-cycles?status=&from=&to=` (PD-421, PD-94) → `{rows, total_row_count}`.
 * Only defined filters reach the query string (`payCyclesQuerySchema` is a
 * `strictObject`). This is the read the three screens — P-2's picker, P-9's list,
 * P-12's selector — all hang off.
 */
export function usePayCycles(
  query: PayCyclesQuery = {},
): UseQueryResult<PayCyclesResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = query.page !== undefined || query.limit !== undefined
  const page: PageParams = paged
    ? { page: query.page ?? 1, limit: query.limit ?? 50 }
    : OPTION_PAGE
  const result = useQuery<PayCyclesResponse, ApiError>(
    {
      queryKey: KEYS.list(query),
      queryFn: () => api.get<PayCyclesResponse>(`/pay-cycles${qs({ status: query.status, from: query.from, to: query.to }, page)}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /pay-cycles/{id}/halves` (spec §4) → the two monthly halves of a free-date
 * cycle with their accounting-period and payslip refs and `total_row_count`
 * (PD-94). No request leaves while no cycle is declared.
 */
export function usePayCycleHalves(
  id: string | null | undefined,
): UseQueryResult<PayCycleHalvesResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.halves(id),
      queryFn: () => api.get<PayCycleHalvesResponse>(`/pay-cycles/${id}/halves`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

// ── the writes (all idempotent through client.ts) ────────────────────────────

/** `POST /pay-cycles` (`createPayCycleSchema`) → `{cycle}`. */
export function useCreatePayCycle(): UseMutationResult<
  PayCycleResponse,
  ApiError,
  CreatePayCycleInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreatePayCycleInput) => api.post<PayCycleResponse>('/pay-cycles', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `PUT /pay-cycles/{id}` (`updatePayCycleSchema` — the mutable half; `kind` is fixed). */
export function useUpdatePayCycle(): UseMutationResult<
  PayCycleResponse,
  ApiError,
  { id: string; body: UpdatePayCycleInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdatePayCycleInput }) =>
        api.put<PayCycleResponse>(`/pay-cycles/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /pay-cycles/{id}/participants` (`addPayCycleParticipantSchema`) — the
 * routing, the personal daily rate and its المباشرات memo key (§1.1 BR-18) →
 * `{rows, total_row_count}`.
 */
export function useAddPayCycleParticipant(): UseMutationResult<
  PayCycleParticipantsResponse,
  ApiError,
  { id: string; body: AddPayCycleParticipantInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: AddPayCycleParticipantInput }) =>
        api.post<PayCycleParticipantsResponse>(`/pay-cycles/${id}/participants`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /pay-cycles/{id}/close-by-decision` (`closePayCycleByDecisionSchema`) — the
 * explicit close of an `open_closed_by_decision` cycle (BR-19) → `{cycle}`.
 */
export function useClosePayCycleByDecision(): UseMutationResult<
  PayCycleResponse,
  ApiError,
  { id: string; body: ClosePayCycleByDecisionInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: ClosePayCycleByDecisionInput }) =>
        api.post<PayCycleResponse>(`/pay-cycles/${id}/close-by-decision`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
