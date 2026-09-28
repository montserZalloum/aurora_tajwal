import {
  useMutation,
  useQuery,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  ApplyOverrideInput,
  ApproveOverrideInput,
  OverrideListQuery as ContractOverrideListQuery,
  OverrideListResponse,
  OverridePreviewResponse,
  ProposeOverrideInput,
  VoidOverrideInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { PAYROLL_QUERY_ROOT } from './payroll'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, keepPreviousWithin } from './query-plumbing'
import type { PageParams } from './query-plumbing'

/**
 * Hooks over the payroll override surface (phase-5 spec §4, §2.18; P-4) —
 * `GET /overrides?subject=` (PD-425, the line's override list), `GET /overrides/preview?subject=&applied_value=`,
 * `POST /overrides`, and the three actions `POST /overrides/{id}/approve|apply|void`, against
 * `packages/contracts/src/payroll/overrides.ts`.
 *
 * The preview is the whole point of the route: `money_effect` is computed from
 * `applied_value` BEFORE any approval and shown to the operator (spec §2.18), so
 * the P-4 line offers it before the proposal exists. `subject` is the JSON string
 * both the read and the preview use, e.g. `{"payslip_line":"…"}`.
 *
 * `useLineOverrides` feeds the P-4 strip: each line shows its pending/applied overrides
 * with the status, the proposer, the applied value and the money effect, and the action
 * the status allows. Every action invalidates the override keys AND the payroll root —
 * an apply re-prices the line and re-derives its slip totals, so the payslip/assembly
 * reads must refetch too. Approval by the proposer (`SameActor`) and apply after close
 * (`PeriodClosed`) arrive as 409 `ApiError`s the strip shows VERBATIM (`messageAr`).
 *
 * Same shape as `./payroll.ts` and `./eos.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so the hook survives a provider-less
 * mount. Money (`line_delta`, `slip_net_delta`, `settlement_net_payable_delta`, and the
 * row's `applied_value` / `money_effect`) stays the string the server sent (INV-5).
 */

// ── the contracts' payload shapes, re-exported so the page imports one module ─

export type {
  ApplyOverrideInput,
  ApproveOverrideInput,
  OverrideListResponse,
  OverrideMoneyEffect,
  OverridePreviewResponse,
  OverrideStatus,
  PayrollOverrideRow,
  ProposeOverrideInput,
  VoidOverrideInput,
} from '@tajwal/contracts'

export type OverrideListQuery = Omit<ContractOverrideListQuery, 'page' | 'limit'> & { type?: string; page?: number; limit?: number }

/** The subject the line list and the preview both address. */
export function lineSubject(lineId: string): string {
  return JSON.stringify({ payslip_line: lineId })
}

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  preview: (subject: string | null | undefined, appliedValue: string | null | undefined) =>
    ['overrides', 'preview', subject ?? null, appliedValue ?? null] as const,
  list: (subject: string | null | undefined, params: OverrideListQuery) =>
    ['overrides', 'list', subject ?? null, params.status ?? null, params.type ?? null, params.page ?? 1, params.limit ?? 50] as const,
  /** The prefix list AND preview keys share — a proposal invalidates them together. */
  all: () => ['overrides'] as const,
}

// ── the money effect, before approval ────────────────────────────────────────

/**
 * `GET /overrides/preview?subject=&applied_value=` (spec §4, §2.18). No request
 * leaves until both the subject and an applied value are named; `enabled` lets the
 * caller keep it dark while the proposal dialog is closed.
 */
export function useOverridePreview(
  subject: string | null | undefined,
  appliedValue: string | null | undefined,
  enabled = true,
): UseQueryResult<OverridePreviewResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (subject) search.set('subject', subject)
  if (appliedValue) search.set('applied_value', appliedValue)
  return useQuery(
    {
      queryKey: KEYS.preview(subject, appliedValue),
      queryFn: () => api.get<OverridePreviewResponse>(`/overrides/preview?${search.toString()}`),
      enabled: hasProvider && enabled && !!subject && !!appliedValue,
    },
    client,
  )
}

// ── the proposal (a write with an Idempotency-Key) ───────────────────────────

/**
 * `POST /overrides` — proposes the override and returns its id (spec §4; third
 * meeting §5.2). The body is `proposeOverrideSchema`; `client.ts` mints the
 * `Idempotency-Key` so a retry is a retry (CONVENTIONS §4). A closed period is a
 * 409 `PeriodClosed` surfaced through the `ApiError`.
 */
export function useProposeOverride(): UseMutationResult<
  { id: string },
  ApiError,
  ProposeOverrideInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: ProposeOverrideInput) =>
        api.post<{ id: string }>('/overrides', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

// ── the line's overrides (PD-425, the P-4 strip) ─────────────────────────────

/**
 * `GET /overrides?subject={"payslip_line":"…"}` (PD-425) → `{rows, total_row_count, totals}`.
 * No request leaves until a line is named, so a line with no override strip costs
 * nothing until it is read. The subject is the JSON key the preview route shares
 * (`lineSubject`).
 */
export function useLineOverrides(
  lineId: string | null | undefined,
  params: OverrideListQuery = {},
): UseQueryResult<OverrideListResponse, ApiError> & { truncated: boolean } {
  const subject = lineId ? lineSubject(lineId) : null
  return useOverrideList(subject, params)
}

/** A subject-level list reader, also used by person-period decision overrides. */
export function useOverrideList(
  subject: string | null | undefined,
  params: OverrideListQuery = {},
  enabled = true,
): UseQueryResult<OverrideListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page: PageParams = {
    page: paged ? params.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params.limit ?? 50 : OPTION_PAGE.limit,
  }
  const result = useQuery<OverrideListResponse, ApiError>(
    {
      queryKey: KEYS.list(subject, params),
      queryFn: () => api.get<OverrideListResponse>(`/overrides${qs({ subject: subject ?? undefined, status: params.status }, page)}`),
      enabled: hasProvider && enabled && !!subject,
      ...keepPreviousWithin(subject),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the three actions ────────────────────────────────────────────────────────

/** A write that both moves a line and re-derives its slip: invalidate overrides AND payroll. */
function invalidateAfterAction(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: KEYS.all() })
  void client.invalidateQueries({ queryKey: PAYROLL_QUERY_ROOT })
  void client.invalidateQueries({ queryKey: ['review-queue'] })
}

/**
 * `POST /overrides/{id}/approve` — a DIFFERENT actor from the proposer (§7.3). The
 * server's 409 `SameActor` is carried by the `ApiError` and shown verbatim.
 */
export function useApproveOverride(): UseMutationResult<
  { id: string },
  ApiError,
  { id: string; body?: ApproveOverrideInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body?: ApproveOverrideInput }) =>
        api.post<{ id: string }>(`/overrides/${id}/approve`, body ?? {}),
      onSuccess: () => invalidateAfterAction(client),
    },
    client,
  )
}

/**
 * `POST /overrides/{id}/apply` — the only writer of `payslip_line.is_override` (PD-356).
 * A 409 `PeriodClosed` after the month closed is carried by the `ApiError` and shown
 * verbatim; the `Idempotency-Key` is minted by `client.ts` on every non-GET.
 */
export function useApplyOverride(): UseMutationResult<
  { id: string },
  ApiError,
  { id: string; body?: ApplyOverrideInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body?: ApplyOverrideInput }) =>
        api.post<{ id: string }>(`/overrides/${id}/apply`, body ?? {}),
      onSuccess: () => invalidateAfterAction(client),
    },
    client,
  )
}

/** `POST /overrides/{id}/void` — the reversal; `reason_code_id` is mandatory (422 without one). */
export function useVoidOverride(): UseMutationResult<
  { id: string },
  ApiError,
  { id: string; body: VoidOverrideInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: VoidOverrideInput }) =>
        api.post<{ id: string }>(`/overrides/${id}/void`, body),
      onSuccess: () => invalidateAfterAction(client),
    },
    client,
  )
}
