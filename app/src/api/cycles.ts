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
  AddPayCycleParticipantInput,
  ClosePayCycleByDecisionInput,
  CreatePayCycleInput,
  PayCycleHalvesResponse,
  PayCycleParticipantsResponse,
  PayCycleResponse,
  UpdatePayCycleInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over `/pay-cycles` (phase-5 spec §4, §5 «P-9»; FR-PAY-16, §2.14) — P-9's
 * server surface, against the landed
 * `api/src/money/payroll/pay-cycle.controller.ts`.
 *
 * Same shape as `./payroll.ts` / `./advances.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` is copied from them verbatim so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * `personal_daily_rate` is a 4-dp money STRING on the wire (INV-5) and is handed
 * back untouched; the page never calls `Number()`/`.toFixed()` on it. Every list
 * answer declares `total_row_count` (PD-94) — the page renders the envelope's
 * count, never `rows.length`. A foreign-entity or missing id is the SAME 404
 * (PD-191), never a permission message.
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
  AddPayCycleParticipantInput,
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

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  halves: (id: string | null | undefined) => ['pay-cycles', 'halves', id ?? null] as const,
  /** The prefix every cycle read shares — a write invalidates them together. */
  all: () => ['pay-cycles'] as const,
}

// ── the read ─────────────────────────────────────────────────────────────────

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
