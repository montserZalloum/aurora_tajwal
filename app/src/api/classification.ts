import {
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  ClassificationDayResponse,
  ClassificationCoverageResponse,
  ClassificationRequestListQuery,
  ClassificationRequestListResponse,
  ClassificationRequestRow,
  ClassificationSummaryResponse,
  DecideMidnightPhInput,
  DecideMidnightPhResponse,
  EnqueueClassificationRequestQuery,
  PersonDayResponse,
  ReclassifyInput,
  ReclassifyResponse,
  RunClassificationQuery,
  RunClassificationResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { useAmbientClient } from './query-plumbing'

/**
 * Hooks over the classification endpoints (phase-4 spec §4, §5) — T-1/T-4/T-7's
 * server surface. Same shape as `./queues.ts`, `./attendance.ts` and `./imports.ts`,
 * THE REFERENCE MODULES — `useAmbientClient` comes from `./query-plumbing.ts` so every
 * hook survives `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`,
 * and `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * MONEY-FREE BY CONSTRUCTION. The summary's totals are bucket sums; every duration
 * is integer seconds on the wire and its decimal-hours twin is a string
 * (`{seconds, hours}`) rendered through `<Num kind="hours">`, never reparsed. There
 * is no `Money` in this module — `priced_delta` stays opaque until phase 5.
 *
 * The decide write (`POST /classification/midnight-ph/{item}/decide`) is sensitive
 * (reason mandatory, 422 without it; 409 for a closed item or a locked period) and
 * CLOSES the queue item, so its success invalidates the `['review-queue']` prefix
 * T-7 reads as well as this module's own keys.
 */

// ── the contracts' payload shapes, re-exported so consumers import one module ─

export type {
  ClassificationDayResponse,
  ClassificationRequestListQuery,
  ClassificationRequestListResponse,
  ClassificationRequestRow,
  ClassificationSummaryBuckets,
  ClassificationSummaryResponse,
  ClassificationSummaryRow,
  DecideMidnightPhInput,
  DecideMidnightPhResponse,
  EnqueueClassificationRequestQuery,
  PersonDayClassificationRow,
  PersonDayResponse,
  ReclassifyInput,
  ReclassifyResponse,
  RunClassificationQuery,
  RunClassificationResponse,
} from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

/** The one-of three scopes `classificationSummaryQuerySchema` accepts (spec §4). */
export type ClassificationSummaryScope = {
  department?: string
  contract?: string
  site?: string
  period: string
}

const KEYS = {
  day: (recordId: string | null | undefined) => ['classification', 'day', recordId ?? null] as const,
  personDay: (person: string | null | undefined, dateOrPeriod: string | null | undefined) =>
    ['classification', 'person-day', person ?? null, dateOrPeriod ?? null] as const,
  summary: (scope: ClassificationSummaryScope) =>
    [
      'classification',
      'summary',
      scope.department ?? null,
      scope.contract ?? null,
      scope.site ?? null,
      scope.period,
    ] as const,
  requests: (query: ClassificationRequestListQuery) =>
    ['classification', 'requests', query.department ?? null, query.period ?? null, query.batch ?? null] as const,
  /** The prefix every classification read shares — a write invalidates them together. */
  all: () => ['classification'] as const,
}

// ── the reads ────────────────────────────────────────────────────────────────

/**
 * `GET /classification/day?record=` (spec §4) — the day's row, its open queue items
 * and its trace. No request leaves while no record is chosen.
 */
export function useDayClassification(
  recordId: string | null,
): UseQueryResult<ClassificationDayResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.day(recordId),
      queryFn: () => api.get<ClassificationDayResponse>(`/classification/day?record=${recordId}`),
      enabled: hasProvider && !!recordId,
    },
    client,
  )
}

/**
 * `GET /classification/person-day?person=&date=` or `?person=&period=` (spec §4) — the
 * caller passes a `YYYY-MM` for the month or a `YYYY-MM-DD` for one day; the two are
 * mutually exclusive in the contract, so the shape of the string picks the parameter.
 */
export function usePersonDay(
  person: string | null,
  dateOrPeriod: string | null,
): UseQueryResult<PersonDayResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (person) search.set('person', person)
  if (dateOrPeriod) {
    if (/^\d{4}-\d{2}$/.test(dateOrPeriod)) search.set('period', dateOrPeriod)
    else search.set('date', dateOrPeriod)
  }
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.personDay(person, dateOrPeriod),
      queryFn: () => api.get<PersonDayResponse>(`/classification/person-day${query ? `?${query}` : ''}`),
      enabled: hasProvider && !!person && !!dateOrPeriod,
    },
    client,
  )
}

/**
 * `GET /classification/summary?department=|contract=|site=&period=` (spec §4). Totals
 * are computed server-side over the FULL set (`INV-9`) — T-1's totals row and T-4 read
 * this and never sum the rendered rows themselves. Exactly one scope is required by the
 * contract; a request with none (or more than one) never leaves.
 */
export function useClassificationSummary(
  scope: ClassificationSummaryScope,
): UseQueryResult<ClassificationSummaryResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const scopes = [scope.department, scope.contract, scope.site].filter(
    (value): value is string => value !== undefined && value !== '',
  )
  const search = new URLSearchParams()
  if (scope.department) search.set('department', scope.department)
  if (scope.contract) search.set('contract', scope.contract)
  if (scope.site) search.set('site', scope.site)
  if (scope.period) search.set('period', scope.period)
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.summary(scope),
      queryFn: () => api.get<ClassificationSummaryResponse>(`/classification/summary?${query}`),
      enabled: hasProvider && scopes.length === 1 && !!scope.period,
    },
    client,
  )
}

/** `GET /classification/requests?department=&period=` or `?batch=` — latest queue state. */
export function useClassificationRequests(
  query: ClassificationRequestListQuery = {},
  options: { enabled?: boolean } = {},
): UseQueryResult<ClassificationRequestListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (query.department) search.set('department', query.department)
  if (query.period) search.set('period', query.period)
  if (query.batch) search.set('batch', query.batch)
  const suffix = search.toString()
  return useQuery(
    {
      queryKey: KEYS.requests(query),
      queryFn: () => api.get<ClassificationRequestListResponse>(`/classification/requests${suffix ? `?${suffix}` : ''}`),
      enabled: hasProvider && (options.enabled ?? true),
    },
    client,
  )
}

/**
 * `GET /classification/coverage?department=&period=` — P-11's scoped readiness read
 * (PD-542). This stays under the shared `['classification']` prefix so the
 * manual enqueue mutation invalidates it with the request and attendance views.
 */
export function useClassificationCoverage(
  department: string | undefined,
  period: string | undefined,
): UseQueryResult<ClassificationCoverageResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (department) search.set('department', department)
  if (period) search.set('period', period)
  const suffix = search.toString()
  return useQuery(
    {
      queryKey: ['classification', 'coverage', department ?? null, period ?? null],
      queryFn: () => api.get<ClassificationCoverageResponse>(`/classification/coverage?${suffix}`),
      enabled: hasProvider && !!department && !!period,
    },
    client,
  )
}

// ── the writes ───────────────────────────────────────────────────────────────

/** `POST /classification/run?scope=&ref=&period=` → `{run_id}` (spec §4) — async; the
 *  progress and summary follow on `/classification/runs/{id}` and the SSE stream. */
export function useRunClassification(): UseMutationResult<
  RunClassificationResponse,
  ApiError,
  RunClassificationQuery
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (query: RunClassificationQuery) => {
        const search = new URLSearchParams({ scope: query.scope, ref: query.ref, period: query.period })
        return api.post<RunClassificationResponse>(`/classification/run?${search.toString()}`)
      },
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /classification/reclassify {attendance_record_id}` — the synchronous
 *  single-record path phase 3's grid edit calls (< 300 ms). */
export function useReclassify(): UseMutationResult<ReclassifyResponse, ApiError, ReclassifyInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: ReclassifyInput) => api.post<ReclassifyResponse>('/classification/reclassify', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /classification/requests?scope=&ref=&period=` — queue one manual classification. */
export function useEnqueueClassification(): UseMutationResult<
  ClassificationRequestRow,
  ApiError,
  EnqueueClassificationRequestQuery
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (query: EnqueueClassificationRequestQuery) => {
        const search = new URLSearchParams({ scope: query.scope, ref: query.ref, period: query.period })
        return api.post<ClassificationRequestRow>(`/classification/requests?${search.toString()}`)
      },
      onSuccess: async () => {
        // PD-542: attendance owns the coverage displayed on T-1/T-4, so the
        // queued request must refresh those responses as well as classification reads.
        await Promise.all([
          client.invalidateQueries({ queryKey: KEYS.all() }),
          client.invalidateQueries({ queryKey: ['imports'] }),
          client.invalidateQueries({ queryKey: ['attendance'] }),
        ])
      },
    },
    client,
  )
}

/**
 * `POST /classification/midnight-ph/{queue_item_id}/decide {chosen_source,
 * reason_code_id, note}` (spec §4, §5). The reason is mandatory and the write is
 * audited as sensitive; on success the item is closed, so the review-queue prefix
 * is invalidated too — T-7's list drops the row from the refetch, never a patched
 * cache.
 */
export function useDecideMidnightPh(): UseMutationResult<
  DecideMidnightPhResponse,
  ApiError,
  { id: string; body: DecideMidnightPhInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: DecideMidnightPhInput }) =>
        api.post<DecideMidnightPhResponse>(`/classification/midnight-ph/${id}/decide`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
        void client.invalidateQueries({ queryKey: ['review-queue'] })
      },
    },
    client,
  )
}
