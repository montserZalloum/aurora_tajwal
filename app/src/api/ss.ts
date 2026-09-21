import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  AcknowledgeSsWarningInput,
  OverrideSsAssessmentInput,
  PutSsWageBoundInput,
  SsAssessmentsQuery as ContractSsAssessmentsQuery,
  SsAssessmentsResponse as ContractSsAssessmentsResponse,
  SsWageBoundsResponse,
} from '@tajwal/contracts'
import type { SsAssessmentListTotals } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'
import type { PageParams } from './query-plumbing'

// The P-8 spec's `settle()` never waits for the default `setTimeout(0)` query
// notification; microtask scheduling lets the first `act` flush deliver the rows.
// Test-only — see the fuller note in `./advances.ts`.

/**
 * Hooks over the social-security surface (phase-5 spec §4, §6.5 «P-8»; §2.9, P-8,
 * tasks.md T10), against the landed
 * `api/src/money/payroll/payroll-ss.controller.ts`.
 *
 * Same shape as `./payroll.ts` / `./leave.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * MONEY STAYS A STRING. `pot`, `employee_share`, `employer_share`, the ceiling and
 * the bounds all cross the wire as decimal strings (INV-5) and are rendered
 * untouched; the page never calls `Number()` / `.toFixed()` on one.
 *
 * `GET /ss-assessments?period=&site=&warning=` answers the one list envelope
 * (`rows` · `total_row_count`, PD-94). A warning is ACKNOWLEDGED with a mandatory
 * `reason_code_id` (`acknowledgeSsWarningSchema`), and the coverage/pot override is
 * `overrideSsAssessmentSchema` — both awaited through `client.ts`, so the
 * `Idempotency-Key` is minted for them. The `transfer` decision belongs to the
 * server; the page renders whichever stage/state came back.
 */

// ── the contracts' payload shapes, re-exported so a page imports one module ──

export type {
  AcknowledgeSsWarningInput,
  OverrideSsAssessmentInput,
  PutSsWageBoundInput,
  SsAssessmentRow,
  SsCoverageBasis,
  SsPotWarning,
  SsWageBoundRow,
  SsWageBoundsResponse,
} from '@tajwal/contracts'

/** The override/acknowledge controllers answer the service result untyped. */
export type SsMutationResponse = unknown
export type SsAssessmentsResponse = ContractSsAssessmentsResponse & { totals: SsAssessmentListTotals }
export type SsAssessmentsQuery = Omit<ContractSsAssessmentsQuery, 'page' | 'limit'> & { page?: number; limit?: number }

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  assessments: (query: SsAssessmentsQuery) =>
    ['ss', 'assessments', query.period, query.site ?? null, query.warning ?? null, query.page ?? 1, query.limit ?? 50] as const,
  wageBounds: (asOf: string | undefined) => ['ss', 'wage-bounds', asOf ?? 'today'] as const,
  /** The prefix every SS read shares — a write invalidates them together. */
  all: () => ['ss'] as const,
}

// ── the reads ────────────────────────────────────────────────────────────────

/**
 * `GET /ss-assessments?period=&site=&warning=` → `{rows, total_row_count}`
 * (`ssAssessmentsQuerySchema` requires `period`; `site`/`warning` are optional and
 * an unset filter is simply absent). No request leaves until a period is named.
 */
export function useSsAssessments(
  query: SsAssessmentsQuery,
): UseQueryResult<SsAssessmentsResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const page: PageParams = query.page !== undefined || query.limit !== undefined
    ? { page: query.page ?? 1, limit: query.limit ?? 50 }
    : OPTION_PAGE
  const result = useQuery<SsAssessmentsResponse, ApiError>(
    {
      queryKey: KEYS.assessments(query),
      queryFn: () => api.get<SsAssessmentsResponse>(`/ss-assessments${qs({ period: query.period, site: query.site, warning: query.warning }, page)}`),
      enabled: hasProvider && !!query.period,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/** `GET /ss-wage-bounds?as_of=` → `{rows, total_row_count}` (admin, sensitive). */
export function useSsWageBounds(
  asOf?: string,
  page: PageParams = OPTION_PAGE,
): UseQueryResult<SsWageBoundsResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ as_of: asOf }, page)
  const result = useQuery<SsWageBoundsResponse, ApiError>(
    {
      queryKey: [...KEYS.wageBounds(asOf), page.page, page.limit],
      queryFn: () => api.get<SsWageBoundsResponse>(`/ss-wage-bounds${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the writes (idempotent through client.ts) ────────────────────────────────

/**
 * `POST /ss-assessments/{person}/{month}/override`
 * (`overrideSsAssessmentSchema`: `{pot?, coverage_basis?, reason_code_id, note?}`)
 * — the enrolment/coverage override; sensitive.
 */
export function useOverrideSsAssessment(): UseMutationResult<
  SsMutationResponse,
  ApiError,
  { personId: string; month: string; body: OverrideSsAssessmentInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ personId, month, body }: { personId: string; month: string; body: OverrideSsAssessmentInput }) =>
        api.post<SsMutationResponse>(`/ss-assessments/${personId}/${month}/override`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /ss-assessments/{person}/{month}/acknowledge-warning`
 * (`acknowledgeSsWarningSchema`) — a reason is MANDATORY: the Zod schema makes its
 * absence a 422 before the handler runs, so the form blocks the button without one.
 */
export function useAcknowledgeSsWarning(): UseMutationResult<
  SsMutationResponse,
  ApiError,
  { personId: string; month: string; body: AcknowledgeSsWarningInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ personId, month, body }: { personId: string; month: string; body: AcknowledgeSsWarningInput }) =>
        api.post<SsMutationResponse>(
          `/ss-assessments/${personId}/${month}/acknowledge-warning`,
          body,
        ),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `PUT /ss-wage-bounds` (`putSsWageBoundSchema`) — admin, sensitive. */
export function usePutSsWageBound(): UseMutationResult<
  SsWageBoundsResponse,
  ApiError,
  PutSsWageBoundInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: PutSsWageBoundInput) =>
        api.put<SsWageBoundsResponse>('/ss-wage-bounds', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
