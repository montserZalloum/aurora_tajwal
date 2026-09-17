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
  EosAccrualResponse,
  TerminatePreviewInput,
  TerminatePreviewResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over the end-of-service surface (phase-5 spec §4, §5; E-10) —
 * `GET /eos/{person_id}?as_of=` and `POST /eos/{person_id}/terminate`, against
 * `packages/contracts/src/payroll/eos.ts`.
 *
 * Same shape as `./payroll.ts`, `./queues.ts` and `./imports.ts`, THE REFERENCE
 * MODULES — `useAmbientClient` is copied from them verbatim so the hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * MONEY STAYS A STRING. `accrued`, `last_basic_wage`, the template's `year_basis`
 * and the settlement preview's `net_payable` are handed back exactly as they
 * arrived and rendered through `<Num>`; nothing here parses or re-prices them
 * (INV-5). The 404/422 the controller raises arrives as an `ApiError` whose
 * `messageAr` the page shows verbatim — a foreign-entity person is «does not
 * exist», never a permission message (PD-191).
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
  EosAccrualResponse,
  EosAccrualRow,
  EosTemplateParameters,
  TerminatePreviewInput,
  TerminatePreviewResponse,
} from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  accrual: (personId: string | null | undefined, asOf: string | null | undefined) =>
    ['eos', 'accrual', personId ?? null, asOf ?? null] as const,
  /** The prefix every EOS read/write shares — a termination preview invalidates them. */
  all: () => ['eos'] as const,
}

// ── the accrual read ─────────────────────────────────────────────────────────

/**
 * `GET /eos/{person_id}?as_of=` (spec §4) → the accrual with its trace link and
 * the template's `unconfirmed` parameters. No request leaves until both the
 * person and the as-of date are named.
 */
export function useEosAccrual(
  personId: string | null | undefined,
  asOf: string | null | undefined,
): UseQueryResult<EosAccrualResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (asOf) search.set('as_of', asOf)
  return useQuery(
    {
      queryKey: KEYS.accrual(personId, asOf),
      queryFn: () => api.get<EosAccrualResponse>(`/eos/${personId}?${search.toString()}`),
      enabled: hasProvider && !!personId && !!asOf,
    },
    client,
  )
}

// ── the termination preview (a write with an Idempotency-Key) ────────────────

/**
 * `POST /eos/{person_id}/terminate` — the final-settlement PREVIEW (spec §4,
 * §2.11). The body is `terminatePreviewSchema`; the `Idempotency-Key` is minted
 * by `client.ts` so a retry is a retry, not a new intention (CONVENTIONS §4).
 */
export function useTerminate(): UseMutationResult<
  TerminatePreviewResponse,
  ApiError,
  { personId: string; body: TerminatePreviewInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ personId, body }: { personId: string; body: TerminatePreviewInput }) =>
        api.post<TerminatePreviewResponse>(`/eos/${personId}/terminate`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
