import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  CreateSettlementComponentInput,
  SettlementComponentsListResponse as ContractSettlementComponentsListResponse,
  UpdateSettlementComponentInput,
  PayrollTransmittedDifferencesResponse,
  AcknowledgeTransmittedDifferenceInput,
} from '@tajwal/contracts'
import type { SettlementComponentListTotals } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'
import { PAYROLL_QUERY_ROOT } from './payroll'
import type { PageParams } from './query-plumbing'

// The P-7 spec's `settle()` never waits for the default `setTimeout(0)` query
// notification; microtask scheduling lets the first `act` flush deliver the rows.
// Test-only — see the fuller note in `./advances.ts`.

/**
 * Hooks over `/settlement-components` (phase-5 spec §4, §6.5 «P-7»; §2.13, FR-PAY-8)
 * — P-7's typed, signed فروقات, against the landed
 * `api/src/money/payroll/payroll-component.controller.ts`.
 *
 * Same shape as `./payroll.ts` / `./leave.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * `amount` is a SIGNED 4-dp money STRING (INV-5): a deduction crosses the wire as
 * `'-40.0000'`, never as the JS number `-40`. The page never parses it.
 *
 * The list read is `GET /settlement-components?person=&period=` (P5-FIX-01, PD-94)
 * with the `{rows, total_row_count}` envelope; both filters are optional. The two
 * mutations are all spec §4 guarantees — `POST /settlement-components` and
 * `PUT /settlement-components/{id}` — and each answers the row's `{id}`.
 */

// ── the contracts' payload shapes, re-exported so a page imports one module ──

export type {
  CreateSettlementComponentInput,
  SettlementComponentRow,
  SettlementComponentsListQuery,
  UpdateSettlementComponentInput,
} from '@tajwal/contracts'

/**
 * The two mutations answer the created/edited row's id — the controller's
 * `Promise<{id: string}>`. No Zod response schema exists in `packages/contracts`
 * yet, so this type is written here and reported.
 */
export type SettlementComponentMutationResponse = { id: string }
export type SettlementComponentsListResponse = ContractSettlementComponentsListResponse & { totals: SettlementComponentListTotals }

// ── query keys ───────────────────────────────────────────────────────────────

export type SettlementComponentListParams = { person?: string; period?: string; page?: number; limit?: number }

const KEYS = {
  list: (params: SettlementComponentListParams) =>
    ['settlement-components', 'list', params.person ?? null, params.period ?? null, params.page ?? 1, params.limit ?? 50] as const,
  /** The prefix this module's reads share — a write invalidates it. */
  all: () => ['settlement-components'] as const,
  transmittedDifferences: () => ['payroll-transmitted-differences'] as const,
}

/** Entity-scoped carried differences (open, acknowledged and linked) for P-7/P-11. */
export function usePayrollTransmittedDifferences(): UseQueryResult<PayrollTransmittedDifferencesResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<PayrollTransmittedDifferencesResponse, ApiError>(
    {
      queryKey: KEYS.transmittedDifferences(),
      queryFn: () => api.get<PayrollTransmittedDifferencesResponse>('/payroll/transmitted-differences'),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
}

export function useAcknowledgeTransmittedDifference() {
  const { client } = useAmbientClient()
  return useMutation<{ id: string }, ApiError, { id: string; body: AcknowledgeTransmittedDifferenceInput }>(
    {
      mutationFn: ({ id, body }) =>
        api.post<{ id: string }>(`/payroll/transmitted-differences/${id}/acknowledge`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.transmittedDifferences() })
        void client.invalidateQueries({ queryKey: ['close'] })
        void client.invalidateQueries({ queryKey: PAYROLL_QUERY_ROOT })
      },
    },
    client,
  )
}

// ── the reads ────────────────────────────────────────────────────────────────

/**
 * `GET /settlement-components?person=&period=` (P5-FIX-01, PD-94) →
 * `{rows, total_row_count}`. Only defined filters reach the query string
 * (`settlementComponentsListQuerySchema` is a `strictObject`).
 */
export function useSettlementComponents(
  params: SettlementComponentListParams = {},
): UseQueryResult<SettlementComponentsListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page: PageParams = paged
    ? { page: params.page ?? 1, limit: params.limit ?? 50 }
    : OPTION_PAGE
  const result = useQuery<SettlementComponentsListResponse, ApiError>(
    {
      queryKey: KEYS.list(params),
      queryFn: () =>
        api.get<SettlementComponentsListResponse>(
          `/settlement-components${qs({ person: params.person, period: params.period }, page)}`,
      ),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the writes (idempotent through client.ts) ────────────────────────────────

/** `POST /settlement-components` (`createSettlementComponentInputSchema`) → `{id}`. */
export function useCreateSettlementComponent(): UseMutationResult<
  SettlementComponentMutationResponse,
  ApiError,
  CreateSettlementComponentInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateSettlementComponentInput) =>
        api.post<SettlementComponentMutationResponse>('/settlement-components', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
        void client.invalidateQueries({ queryKey: KEYS.transmittedDifferences() })
      },
    },
    client,
  )
}

/**
 * `PUT /settlement-components/{id}` (`updateSettlementComponentInputSchema` — the
 * create body MINUS `payslip_id`) → `{id}`.
 */
export function useUpdateSettlementComponent(): UseMutationResult<
  SettlementComponentMutationResponse,
  ApiError,
  { id: string; body: UpdateSettlementComponentInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdateSettlementComponentInput }) =>
        api.put<SettlementComponentMutationResponse>(`/settlement-components/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** Approval applies the proposed amount; cancellation records a zero-effect tombstone. */
export function useSettlementComponentDecision(action: 'approve' | 'cancel') {
  const { client } = useAmbientClient()
  return useMutation<SettlementComponentMutationResponse, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      // Literal paths, not `${action}`: the wired-routes gate resolves each called path statically.
      api.post<SettlementComponentMutationResponse>(
        action === 'approve' ? `/settlement-components/${id}/approve` : `/settlement-components/${id}/cancel`,
        { reason },
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: KEYS.all() })
      void client.invalidateQueries({ queryKey: PAYROLL_QUERY_ROOT })
    },
  }, client)
}
