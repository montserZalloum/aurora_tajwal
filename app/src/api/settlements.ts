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
  CreateSettlementComponentInput,
  SettlementComponentsListResponse,
  UpdateSettlementComponentInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'

// The P-7 spec's `settle()` never waits for the default `setTimeout(0)` query
// notification; microtask scheduling lets the first `act` flush deliver the rows.
// Test-only — see the fuller note in `./advances.ts`.

/**
 * Hooks over `/settlement-components` (phase-5 spec §4, §6.5 «P-7»; §2.13, FR-PAY-8)
 * — P-7's typed, signed فروقات, against the landed
 * `api/src/money/payroll/payroll-component.controller.ts`.
 *
 * Same shape as `./payroll.ts` / `./leave.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` is copied from them verbatim so every hook survives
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
  CreateSettlementComponentInput,
  SettlementComponentRow,
  SettlementComponentsListQuery,
  SettlementComponentsListResponse,
  UpdateSettlementComponentInput,
} from '@tajwal/contracts'

/**
 * The two mutations answer the created/edited row's id — the controller's
 * `Promise<{id: string}>`. No Zod response schema exists in `packages/contracts`
 * yet, so this type is written here and reported.
 */
export type SettlementComponentMutationResponse = { id: string }

// ── query keys ───────────────────────────────────────────────────────────────

export type SettlementComponentListParams = { person?: string; period?: string }

const KEYS = {
  list: (params: SettlementComponentListParams) =>
    ['settlement-components', 'list', params.person ?? null, params.period ?? null] as const,
  /** The prefix this module's reads share — a write invalidates it. */
  all: () => ['settlement-components'] as const,
}

// ── the reads ────────────────────────────────────────────────────────────────

/**
 * `GET /settlement-components?person=&period=` (P5-FIX-01, PD-94) →
 * `{rows, total_row_count}`. Only defined filters reach the query string
 * (`settlementComponentsListQuerySchema` is a `strictObject`).
 */
export function useSettlementComponents(
  params: SettlementComponentListParams = {},
): UseQueryResult<SettlementComponentsListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.person) search.set('person', params.person)
  if (params.period) search.set('period', params.period)
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.list(params),
      queryFn: () =>
        api.get<SettlementComponentsListResponse>(
          `/settlement-components${query ? `?${query}` : ''}`,
        ),
      enabled: hasProvider,
    },
    client,
  )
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
