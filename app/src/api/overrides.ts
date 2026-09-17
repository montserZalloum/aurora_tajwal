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
  OverridePreviewResponse,
  ProposeOverrideInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over the payroll override surface (phase-5 spec §4, §2.18; P-4) —
 * `GET /overrides/preview?subject=&applied_value=` and `POST /overrides`, against
 * `packages/contracts/src/payroll/overrides.ts`.
 *
 * The preview is the whole point of the route: `money_effect` is computed from
 * `applied_value` BEFORE any approval and shown to the operator (spec §2.18), so
 * the P-4 line offers it before the proposal exists. `subject` is the JSON string
 * the controller parses (`payroll-override.controller.ts:437`), e.g.
 * `{"payslip_line":"…"}`.
 *
 * Same shape as `./payroll.ts` and `./eos.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` is copied verbatim so the hook survives a provider-less
 * mount. Money (`line_delta`, `slip_net_delta`, `settlement_net_payable_delta`)
 * stays the string the server sent (INV-5).
 */

// ── the provider-less render-smoke-test escape hatch (mirrors ./payroll.ts) ──

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

// ── the contracts' payload shapes, re-exported so the page imports one module ─

export type {
  OverrideMoneyEffect,
  OverridePreviewResponse,
  ProposeOverrideInput,
} from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  preview: (subject: string | null | undefined, appliedValue: string | null | undefined) =>
    ['overrides', 'preview', subject ?? null, appliedValue ?? null] as const,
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
