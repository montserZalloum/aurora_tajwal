import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  CreatePaymentFileInput,
  CreatePaymentFileResponse,
  CreateSettlementInput,
  HeldPaymentsQuery,
  HeldPaymentsResponse as ContractHeldPaymentsResponse,
  HoldPaymentInstructionInput,
  PaymentFileResponse,
  PaymentInstructionRow,
  PaymentScopesResponse,
  PaymentsQuery,
  PaymentsResponse as ContractPaymentsResponse,
  PutPaymentChannelDataInput,
  RecallPaymentFileInput,
  SettleSettlementResponse,
  SettlementResponse,
  VoidPaymentFileInput,
} from '@tajwal/contracts'
import type { PaymentListTotals } from '@tajwal/contracts'
import { api, type ApiError, type DownloadedFile } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'
import type { PageParams } from './query-plumbing'

/**
 * Hooks over `/settlements` and `/payments` (phase-5 spec §4, §5 «P-12»/«P-10»;
 * FR-PAY-17, PD-398, INV-13/INV-14) — the settlement assembly P-12 owns and the
 * disbursement surface T23 (P-10) imports from THIS module, against the landed
 * `api/src/money/disbursement/disbursement.controller.ts`.
 *
 * Same shape as `./payroll.ts` / `./advances.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * PD-398: an `assembled` settlement carries NO `net_payable`; `POST
 * /settlements/{id}/settle` is the ONE cut and answers
 * `{settlement, payment_instruction_id}`. `net_payable` and every instruction
 * `amount` are 2-dp money STRINGS (PRD-INV-6), handed back untouched. The hold
 * reason is mandatory (a موقف names who/why); release by the holder is a 409
 * `SameActor` (INV-14). Every list answer declares `total_row_count` (PD-94) and
 * a missing/foreign id is the same 404 (PD-191).
 */

// ── the contracts' payload shapes, re-exported so consumers import one module ─

export type {
  CreatePaymentFileInput,
  CreatePaymentFileResponse,
  CreateSettlementInput,
  HeldPaymentRow,
  HeldPaymentsQuery,
  HoldPaymentInstructionInput,
  PaymentFileResponse,
  PaymentFileRow,
  PaymentInstructionRow,
  PaymentScopesResponse,
  PaymentsQuery,
  PutPaymentChannelDataInput,
  RecallPaymentFileInput,
  SettleSettlementResponse,
  SettlementResponse,
  SettlementRow,
  VoidPaymentFileInput,
} from '@tajwal/contracts'

export type PaymentsResponse = ContractPaymentsResponse & { totals: PaymentListTotals }
export type HeldPaymentsResponse = ContractHeldPaymentsResponse & { totals: Record<string, unknown> }
export type PaymentsListParams = Omit<PaymentsQuery, 'page' | 'limit'> & { page?: number; limit?: number }
export type HeldPaymentsListParams = Omit<HeldPaymentsQuery, 'page' | 'limit'> & { page?: number; limit?: number }

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  settlement: (id: string | null | undefined) => ['disbursement', 'settlement', id ?? null] as const,
  payments: (params: PaymentsListParams) =>
    [
      'disbursement',
      'payments',
      params.scope ?? null,
      params.channel ?? null,
      params.status ?? null,
      params.page ?? 1,
      params.limit ?? 50,
    ] as const,
  held: (params: HeldPaymentsListParams) =>
    ['disbursement', 'held', params.scope ?? null, params.channel ?? null, params.page ?? 1, params.limit ?? 50] as const,
  /** The prefix every disbursement read shares — a write invalidates them together. */
  all: () => ['disbursement'] as const,
  scopes: () => ['disbursement', 'payment-scopes'] as const,
}

// ── the settlement read + assembly ───────────────────────────────────────────

/** `GET /settlements/{id}` → `{settlement}` (404 for a foreign-entity id, PD-191). */
export function useSettlement(
  id: string | null | undefined,
): UseQueryResult<SettlementResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.settlement(id),
      queryFn: () => api.get<SettlementResponse>(`/settlements/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/**
 * `POST /settlements` (`createSettlementInputSchema` `{pay_cycle_id | period,
 * person_id}`) → `{settlement}` — assembles the person's slips across a cycle's
 * monthly halves and sibling contracts, with `net_payable` NULL until settled
 * (PD-398).
 */
export function useAssembleSettlement(): UseMutationResult<
  SettlementResponse,
  ApiError,
  CreateSettlementInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateSettlementInput) =>
        api.post<SettlementResponse>('/settlements', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /settlements/{id}/settle` — the ONE `TRUNC(net, 2)` cut; makes one instruction. */
export function useSettleSettlement(): UseMutationResult<
  SettleSettlementResponse,
  ApiError,
  string
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<SettleSettlementResponse>(`/settlements/${id}/settle`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

// ── the instruction list + held list (P-10, T23 imports these) ───────────────

/** `GET /payments/scopes` → settlement months that have at least one instruction. */
export function usePaymentScopes(): UseQueryResult<PaymentScopesResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.scopes(),
      queryFn: () => api.get<PaymentScopesResponse>('/payments/scopes'),
      enabled: hasProvider,
    },
    client,
  )
}

/**
 * `GET /payments?scope=&channel=&status=` (PD-94) → `{rows, total_row_count}`.
 * Every filter is optional; only defined ones reach the query string.
 */
export function usePaymentInstructions(
  params: PaymentsListParams = {},
): UseQueryResult<PaymentsResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page: PageParams = paged
    ? { page: params.page ?? 1, limit: params.limit ?? 50 }
    : OPTION_PAGE
  const result = useQuery<PaymentsResponse, ApiError>(
    {
      queryKey: KEYS.payments(params),
      queryFn: () => api.get<PaymentsResponse>(`/payments${qs({ scope: params.scope, channel: params.channel, status: params.status }, page)}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /payments/held?scope=&channel=` (P-10) → held instructions with their
 * suspense balances and `total_row_count`.
 */
export function useHeldPayments(
  params: HeldPaymentsListParams = {},
): UseQueryResult<HeldPaymentsResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page: PageParams = paged
    ? { page: params.page ?? 1, limit: params.limit ?? 50 }
    : OPTION_PAGE
  const result = useQuery<HeldPaymentsResponse, ApiError>(
    {
      queryKey: KEYS.held(params),
      queryFn: () => api.get<HeldPaymentsResponse>(`/payments/held${qs({ scope: params.scope, channel: params.channel }, page)}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the instruction writes (T23 imports these) ───────────────────────────────

/** `POST /payments/{id}/hold` (`holdPaymentInstructionSchema` — the reason is mandatory). */
export function useHoldPayment(): UseMutationResult<
  PaymentInstructionRow,
  ApiError,
  { id: string; body: HoldPaymentInstructionInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: HoldPaymentInstructionInput }) =>
        api.post<PaymentInstructionRow>(`/payments/${id}/hold`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /payments/{id}/release` — a DIFFERENT actor; the holder gets 409 `SameActor`. */
export function useReleasePayment(): UseMutationResult<PaymentInstructionRow, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<PaymentInstructionRow>(`/payments/${id}/release`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `PUT /payments/{id}/channel-data` (`putPaymentChannelDataSchema` — validated per channel). */
export function usePutPaymentChannelData(): UseMutationResult<
  PaymentInstructionRow,
  ApiError,
  { id: string; body: PutPaymentChannelDataInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: PutPaymentChannelDataInput }) =>
        api.put<PaymentInstructionRow>(`/payments/${id}/channel-data`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

// ── the payment file writes (T23 imports these) ──────────────────────────────

/** `POST /payments/files` (`createPaymentFileSchema` `{scope, channel}`) → counts + total. */
export function useGeneratePaymentFile(): UseMutationResult<
  CreatePaymentFileResponse,
  ApiError,
  CreatePaymentFileInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreatePaymentFileInput) =>
        api.post<CreatePaymentFileResponse>('/payments/files', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `GET /payments/files/{id}/export` → the file's BYTES as a `DownloadedFile`.
 *
 * A MUTATION although it reads, and deliberately: taking the payment file is an act
 * somebody performs on the generated row, and it must not be cached or retried on focus.
 * The bytes come through `api.getFile` rather than a link so a refusal (a 403, or the
 * server's 409 when the stored object is missing or its hash no longer matches) arrives as
 * the typed `ApiError` the screen already knows how to render, instead of the raw error
 * envelope opening in a new browser tab.
 */
export function usePaymentFileExport(): UseMutationResult<DownloadedFile, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: (id: string) => api.getFile(`/payments/files/${id}/export`),
  }, client)
}

/** `POST /payments/files/{id}/transmit` → `{file}`. */
export function useTransmitPaymentFile(): UseMutationResult<PaymentFileResponse, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<PaymentFileResponse>(`/payments/files/${id}/transmit`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /payments/files/{id}/recall` (`recallPaymentFileSchema` `{reason_code_id}`). */
export function useRecallPaymentFile(): UseMutationResult<
  PaymentFileResponse,
  ApiError,
  { id: string; body: RecallPaymentFileInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: RecallPaymentFileInput }) =>
        api.post<PaymentFileResponse>(`/payments/files/${id}/recall`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /payments/files/{id}/void` (`voidPaymentFileSchema` `{reason_code_id}`) — cancels a
 * generated file and frees its instructions for edit and regeneration (E2E-R02-011). The
 * server refuses a transmitted file (recall is that path) with a typed 409 the screen shows.
 */
export function useVoidPaymentFile(): UseMutationResult<
  PaymentFileResponse,
  ApiError,
  { id: string; body: VoidPaymentFileInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: VoidPaymentFileInput }) =>
        api.post<PaymentFileResponse>(`/payments/files/${id}/void`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
