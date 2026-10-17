import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  AdvanceInstallmentsResponse,
  AdvanceListResponse as ContractAdvanceListResponse,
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
  RescheduleAdvanceInput,
  ReviewAdvanceInput,
  VoucherAdvanceInput,
} from '@tajwal/contracts'

// E2E-R02-007: the schedule the P-6 modal previews is the SAME pure function the API
// materialises at disbursement (exact 4-dp split, last instalment absorbs the remainder).
export {
  buildAdvanceSchedule,
  countForFixedInstalment,
  shiftPeriodMonths,
} from '@tajwal/contracts'
export type { AdvanceScheduleRow } from '@tajwal/contracts'
import type { AdvanceListTotals } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'
import type { PageParams } from './query-plumbing'


/**
 * Hooks over the advance lifecycle (phase-5 spec §4, §6.5 «P-6»; FR-PAY-10, BR-12,
 * INV-17) — P-6's server surface, against the landed
 * `api/src/money/payroll/payroll-advance.controller.ts`.
 *
 * Same shape as `./payroll.ts` / `./leave.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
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

// ── the contracts' payload shapes, re-exported so a page imports one module ──

export type {
  AdvanceInstallmentInput,
  AdvanceInstallmentRow,
  AdvanceInstallmentsResponse,
  AdvanceListQuery,
  AdvanceListRow,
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
  RescheduleAdvanceInput,
  ReviewAdvanceInput,
  VoucherAdvanceInput,
} from '@tajwal/contracts'

/** `POST /advance-windows` answers the new window's id. */
export type AdvanceWindowResponse = { id: string }
export type AdvanceListResponse = ContractAdvanceListResponse & { totals: AdvanceListTotals }

// ── query keys ───────────────────────────────────────────────────────────────

export type AdvanceListParams = {
  cycle?: string
  person?: string
  status?: string
  page?: number
  limit?: number
}

const KEYS = {
  list: (params: AdvanceListParams) =>
    ['advances', 'list', params.cycle ?? null, params.person ?? null, params.status ?? null, params.page ?? 1, params.limit ?? 50] as const,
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
): UseQueryResult<AdvanceListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page: PageParams = {
    page: paged ? params.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params.limit ?? 50 : OPTION_PAGE.limit,
  }
  const result = useQuery<AdvanceListResponse, ApiError>(
    {
      queryKey: KEYS.list(params),
      queryFn: () => api.get<AdvanceListResponse>(`/advances${qs({ cycle: params.cycle, person: params.person }, page)}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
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

/** Explicit, permissioned reconciliation action. Loading the P-6 GET never invokes this write. */
export function useRaiseAdvanceReconciliation(
  cycle?: string,
): UseMutationResult<AdvanceReconciliationResponse, ApiError, void> {
  const { client } = useAmbientClient()
  const query = cycle ? `?cycle=${encodeURIComponent(cycle)}` : ''
  return useMutation(
    {
      mutationFn: () => api.post<AdvanceReconciliationResponse>(`/advances/reconciliation${query}`, {}),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.reconciliation(cycle) })
      },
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
  params: Partial<PageParams> = {},
): UseQueryResult<AdvanceInstallmentsResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page: PageParams = paged
    ? { page: params.page ?? 1, limit: params.limit ?? 50 }
    : OPTION_PAGE
  const result = useQuery<AdvanceInstallmentsResponse, ApiError>(
    {
      queryKey: [...KEYS.installments(id), page.page, page.limit],
      queryFn: () => api.get<AdvanceInstallmentsResponse>(`/advances/${id}/installments${qs({}, page)}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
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

/**
 * Gap E2E-R02-007 — `POST /advances/{id}/reschedule`, moving the unpaid instalments to
 * future open months (reason mandatory, audited).
 */
export function useRescheduleAdvance(): UseMutationResult<
  AdvanceResponse,
  ApiError,
  { id: string; body: RescheduleAdvanceInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: RescheduleAdvanceInput }) =>
        api.post<AdvanceResponse>(`/advances/${id}/reschedule`, body),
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
