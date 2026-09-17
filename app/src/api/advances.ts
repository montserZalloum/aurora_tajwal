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
  AdvanceInstallmentsResponse,
  AdvanceListResponse,
  AdvanceReconciliationResponse,
  AdvanceRecoveryResponse,
  AdvanceRecoveryStageInput,
  AdvanceResponse,
  AdvanceWriteOffInput,
  ApproveAdvanceInput,
  CreateAdvanceInput,
  CreateAdvanceWindowInput,
  DisburseAdvanceInput,
  OpenAdvanceRecoveryInput,
  ReviewAdvanceInput,
  VoucherAdvanceInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'


/**
 * Hooks over the advance lifecycle (phase-5 spec §4, §6.5 «P-6»; FR-PAY-10, BR-12,
 * INV-17) — P-6's server surface, against the landed
 * `api/src/money/payroll/payroll-advance.controller.ts`.
 *
 * Same shape as `./payroll.ts` / `./leave.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` is copied from them verbatim so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * MONEY STAYS A STRING. `requested_amount`, `approved_amount`, the installment
 * `amount`s and every reconciliation total cross the wire as 4-dp decimal strings
 * (INV-5) and are handed back untouched; the page renders them through
 * `<Num kind="money">` and never calls `Number()` / `.toFixed()` on one.
 *
 * `GET /advances?cycle=&person=` and `GET /advances/{id}/installments` are the two
 * reads §6.5 names for P-6 (the LIST read is owed by P5-FIX-01 and is targeted
 * here; the spec mocks its `{rows, total_row_count}` envelope). Every list answer
 * declares `total_row_count` (PD-94) — the page renders the envelope's count, never
 * `rows.length`. The reconciliation read is `GET /advances/reconciliation?cycle=`
 * (H3: 25,750 withheld vs 19,280 vouchered ⇒ the 6,470 «سلم لم توزع» gap as served).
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
  AdvanceInstallmentInput,
  AdvanceInstallmentRow,
  AdvanceInstallmentsResponse,
  AdvanceListQuery,
  AdvanceListResponse,
  AdvanceRecoveryEventRow,
  AdvanceRecoveryResponse,
  AdvanceRecoveryRow,
  AdvanceRecoveryStage,
  AdvanceRecoveryStageInput,
  AdvanceRecoveryStatus,
  AdvanceReconciliationResponse,
  AdvanceReconciliationRow,
  AdvanceResponse,
  AdvanceRow,
  AdvanceStatus,
  AdvanceWriteOffInput,
  ApproveAdvanceInput,
  CreateAdvanceInput,
  CreateAdvanceWindowInput,
  DisburseAdvanceInput,
  OpenAdvanceRecoveryInput,
  ReviewAdvanceInput,
  VoucherAdvanceInput,
} from '@tajwal/contracts'

/** `POST /advance-windows` answers the new window's id. */
export type AdvanceWindowResponse = { id: string }

// ── query keys ───────────────────────────────────────────────────────────────

export type AdvanceListParams = { cycle?: string; person?: string }

const KEYS = {
  list: (params: AdvanceListParams) =>
    ['advances', 'list', params.cycle ?? null, params.person ?? null] as const,
  reconciliation: (cycle: string | null | undefined) =>
    ['advances', 'reconciliation', cycle ?? null] as const,
  installments: (id: string | null | undefined) =>
    ['advances', 'installments', id ?? null] as const,
  /** The prefix every advance read shares — a write invalidates them together. */
  all: () => ['advances'] as const,
}

// ── the reads ────────────────────────────────────────────────────────────────

/**
 * `GET /advances?cycle=&person=` (P5-FIX-01, PD-94) → `{rows, total_row_count}`.
 * Both filters are optional; only defined ones reach the query string
 * (`advanceListQuerySchema` is a `strictObject`).
 */
export function useAdvances(
  params: AdvanceListParams = {},
): UseQueryResult<AdvanceListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.cycle) search.set('cycle', params.cycle)
  if (params.person) search.set('person', params.person)
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.list(params),
      queryFn: () => api.get<AdvanceListResponse>(`/advances${query ? `?${query}` : ''}`),
      enabled: hasProvider,
    },
    client,
  )
}

/**
 * `GET /advances/reconciliation?cycle=` → Σ vouchers vs Σ withheld with the
 * unmatched rows and `total_row_count` (H3). The gap is served as the 4-dp string
 * the page renders — never recomputed from the rows (INV-5).
 */
export function useAdvanceReconciliation(
  cycle?: string,
): UseQueryResult<AdvanceReconciliationResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = cycle ? `cycle=${encodeURIComponent(cycle)}` : ''
  return useQuery(
    {
      queryKey: KEYS.reconciliation(cycle),
      queryFn: () => api.get<AdvanceReconciliationResponse>(`/advances/reconciliation${query ? `?${query}` : ''}`),
      enabled: hasProvider,
    },
    client,
  )
}

/**
 * `GET /advances/{id}/installments` → `{advance_id, rows, total_row_count}`. No
 * request leaves while no advance is chosen (the installments modal).
 */
export function useAdvanceInstallments(
  id: string | null | undefined,
): UseQueryResult<AdvanceInstallmentsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.installments(id),
      queryFn: () => api.get<AdvanceInstallmentsResponse>(`/advances/${id}/installments`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

// ── the writes (all idempotent through client.ts) ────────────────────────────

/** `POST /advance-windows` (`createAdvanceWindowSchema`) → `{id}`. */
export function useOpenAdvanceWindow(): UseMutationResult<
  AdvanceWindowResponse,
  ApiError,
  CreateAdvanceWindowInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateAdvanceWindowInput) =>
        api.post<AdvanceWindowResponse>('/advance-windows', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /advances` (`createAdvanceSchema`) → the requested advance. */
export function useRequestAdvance(): UseMutationResult<
  AdvanceResponse,
  ApiError,
  CreateAdvanceInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateAdvanceInput) => api.post<AdvanceResponse>('/advances', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /advances/{id}/review` — the amount may be ADJUSTED (50→40 observed). */
export function useReviewAdvance(): UseMutationResult<
  AdvanceResponse,
  ApiError,
  { id: string; body: ReviewAdvanceInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: ReviewAdvanceInput }) =>
        api.post<AdvanceResponse>(`/advances/${id}/review`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /advances/{id}/approve` (`approveAdvanceSchema` — a nullable note). */
export function useApproveAdvance(): UseMutationResult<
  AdvanceResponse,
  ApiError,
  { id: string; body: ApproveAdvanceInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: ApproveAdvanceInput }) =>
        api.post<AdvanceResponse>(`/advances/${id}/approve`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /advances/{id}/voucher` (`voucherAdvanceSchema`) — INV-17: `voucher_no`
 * is `min(1)`, so the form refuses an empty number before any call and a route 422
 * is surfaced verbatim (PD-178).
 */
export function useVoucherAdvance(): UseMutationResult<
  AdvanceResponse,
  ApiError,
  { id: string; body: VoucherAdvanceInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: VoucherAdvanceInput }) =>
        api.post<AdvanceResponse>(`/advances/${id}/voucher`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /advances/{id}/disburse` (`disburseAdvanceSchema` — a channel). */
export function useDisburseAdvance(): UseMutationResult<
  AdvanceResponse,
  ApiError,
  { id: string; body: DisburseAdvanceInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: DisburseAdvanceInput }) =>
        api.post<AdvanceResponse>(`/advances/${id}/disburse`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /advances/{id}/recovery` (`openAdvanceRecoverySchema`) — case H2. */
export function useOpenAdvanceRecovery(): UseMutationResult<
  AdvanceRecoveryResponse,
  ApiError,
  { id: string; body: OpenAdvanceRecoveryInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: OpenAdvanceRecoveryInput }) =>
        api.post<AdvanceRecoveryResponse>(`/advances/${id}/recovery`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /advances/{id}/recovery/stage` (`advanceRecoveryStageSchema`). */
export function useAdvanceRecoveryStage(): UseMutationResult<
  AdvanceRecoveryResponse,
  ApiError,
  { id: string; body: AdvanceRecoveryStageInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: AdvanceRecoveryStageInput }) =>
        api.post<AdvanceRecoveryResponse>(`/advances/${id}/recovery/stage`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /advances/{id}/recovery/write-off` (`advanceWriteOffSchema`) — a reason code
 * AND a second approver (§7.3). Sensitive (`payroll.advance.write_off`).
 */
export function useWriteOffAdvance(): UseMutationResult<
  AdvanceRecoveryResponse,
  ApiError,
  { id: string; body: AdvanceWriteOffInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: AdvanceWriteOffInput }) =>
        api.post<AdvanceRecoveryResponse>(`/advances/${id}/recovery/write-off`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
