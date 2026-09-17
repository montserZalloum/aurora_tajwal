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
  CreatePaymentFileInput,
  CreatePaymentFileResponse,
  CreateSettlementInput,
  HeldPaymentsQuery,
  HeldPaymentsResponse,
  HoldPaymentInstructionInput,
  PaymentFileResponse,
  PaymentInstructionRow,
  PaymentsQuery,
  PaymentsResponse,
  PutPaymentChannelDataInput,
  RecallPaymentFileInput,
  SettleSettlementResponse,
  SettlementResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over `/settlements` and `/payments` (phase-5 spec §4, §5 «P-12»/«P-10»;
 * FR-PAY-17, PD-398, INV-13/INV-14) — the settlement assembly P-12 owns and the
 * disbursement surface T23 (P-10) imports from THIS module, against the landed
 * `api/src/money/disbursement/disbursement.controller.ts`.
 *
 * Same shape as `./payroll.ts` / `./advances.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` is copied from them verbatim so every hook survives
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

// ── the provider-less render-smoke-test escape hatch (mirrors ./payroll.ts) ──

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

// ── the contracts' payload shapes, re-exported so consumers import one module ─

export type {
  CreatePaymentFileInput,
  CreatePaymentFileResponse,
  CreateSettlementInput,
  HeldPaymentRow,
  HeldPaymentsQuery,
  HeldPaymentsResponse,
  HoldPaymentInstructionInput,
  PaymentFileResponse,
  PaymentFileRow,
  PaymentInstructionRow,
  PaymentsQuery,
  PaymentsResponse,
  PutPaymentChannelDataInput,
  RecallPaymentFileInput,
  SettleSettlementResponse,
  SettlementResponse,
  SettlementRow,
} from '@tajwal/contracts'

/** `GET /payments/files/{id}/export` — the storage key and the file's hash. */
export type PaymentFileExportResponse = { storageKey: string; sha256: string }

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  settlement: (id: string | null | undefined) => ['disbursement', 'settlement', id ?? null] as const,
  payments: (params: PaymentsQuery) =>
    [
      'disbursement',
      'payments',
      params.scope ?? null,
      params.channel ?? null,
      params.status ?? null,
    ] as const,
  held: (params: HeldPaymentsQuery) =>
    ['disbursement', 'held', params.scope ?? null, params.channel ?? null] as const,
  /** The prefix every disbursement read shares — a write invalidates them together. */
  all: () => ['disbursement'] as const,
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

/**
 * `GET /payments?scope=&channel=&status=` (PD-94) → `{rows, total_row_count}`.
 * Every filter is optional; only defined ones reach the query string.
 */
export function usePaymentInstructions(
  params: PaymentsQuery = {},
): UseQueryResult<PaymentsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.scope) search.set('scope', params.scope)
  if (params.channel) search.set('channel', params.channel)
  if (params.status) search.set('status', params.status)
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.payments(params),
      queryFn: () => api.get<PaymentsResponse>(`/payments${query ? `?${query}` : ''}`),
      enabled: hasProvider,
    },
    client,
  )
}

/**
 * `GET /payments/held?scope=&channel=` (P-10) → held instructions with their
 * suspense balances and `total_row_count`.
 */
export function useHeldPayments(
  params: HeldPaymentsQuery = {},
): UseQueryResult<HeldPaymentsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.scope) search.set('scope', params.scope)
  if (params.channel) search.set('channel', params.channel)
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.held(params),
      queryFn: () => api.get<HeldPaymentsResponse>(`/payments/held${query ? `?${query}` : ''}`),
      enabled: hasProvider,
    },
    client,
  )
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

/** `GET /payments/files/{id}/export` → `{storageKey, sha256}`. */
export function usePaymentFileExport(): UseMutationResult<
  PaymentFileExportResponse,
  ApiError,
  string
> {
  const { client } = useAmbientClient()
  return useMutation({
    mutationFn: (id: string) =>
      api.get<PaymentFileExportResponse>(`/payments/files/${id}/export`),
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
