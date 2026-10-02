import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  ManualPairInput,
  ManualPairResult,
  PunchListResponse,
  ReplacePunchPairInput,
  ResolveSegmentConflictInput,
  SegmentOrigin,
  SourceFlag,
  UnresolvedPunchesQuery,
  UnresolvedPunchListResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'

/**
 * Hooks over `operations/punches` — T-6's inspector (P3-T16). Both routes are served:
 * `GET /punches?person=&date=&include_cleaned=` as of P3-T32 (PD-319 — `date` is the ENTRY
 * day, BR-5; `include_cleaned` is coerced server-side, PD-294/PD-316, so this hook keeps
 * sending `'true'`) and `POST /punches/pair` since wave 1A.
 *
 * Same shape as `./attendance.ts`, THE REFERENCE MODULE.
 */

export type {
  ManualPairInput,
  ManualPairResult,
  PunchEventRow,
  PunchListResponse,
  PunchPairRow,
  ReplacePunchPairInput,
  ResolveSegmentConflictInput,
  UnresolvedPunchListResponse,
  UnresolvedPunchesQuery,
} from '@tajwal/contracts'

/**
 * PD-673 §15.3's and §14's RESULT shapes. They are server-side TypeScript types
 * (`segments/conflict-resolution.service.ts:460-470` and `:835-839`), not contract
 * types — the wire schema is only on the REQUEST, so these are declared here to keep
 * the screen's reads typed rather than `any`.
 */
export type SegmentConflictResolutionResult = {
  resolution: 'adopt_device' | 'keep_approved' | 'edited'
  queue_item_id: string
  segment: { punch_pair_id: string; in_at: string; out_at: string; origin: SegmentOrigin }
  superseded_pair_id: string | null
  record: { id: string; source_flag: SourceFlag; device_seconds: number; payable_seconds: number }
  /** The hour delta the act moved the day by — the number §15.2 promised the reviewer. */
  hour_delta_seconds: number
  /** Whether R8's ceiling re-check ran (it does when the base moved). */
  rechecked: boolean
}

export type ReplacePunchPairResult = {
  replaced: { punch_pair_id: string; in_at: string; out_at: string; origin: SegmentOrigin }
  replacement: { punch_pair_id: string; in_at: string; out_at: string; origin: SegmentOrigin }
  record: { id: string; source_flag: SourceFlag; device_seconds: number; payable_seconds: number }
}

// ── query keys ───────────────────────────────────────────────────────────────

export type PunchesParams = { person?: string; date?: string; includeCleaned?: boolean }
export type UnresolvedPunchesParams = Omit<UnresolvedPunchesQuery, 'page' | 'limit'> & {
  page?: number
  limit?: number
}

const KEYS = {
  list: (params: PunchesParams) =>
    ['punches', params.person ?? null, params.date ?? null, params.includeCleaned ?? false] as const,
  all: () => ['punches'] as const,
  unresolved: (params: UnresolvedPunchesParams) =>
    [
      'punches',
      'unresolved',
      params.device ?? null,
      params.site ?? null,
      params.period,
      params.status ?? null,
      params.page ?? null,
      params.limit ?? null,
    ] as const,
}

// ── the day's punches (T-6) ──────────────────────────────────────────────────

/**
 * `GET /punches?person=&date=&include_cleaned=` — `listPunchesQuerySchema`, both
 * `person` and `date` required by the server; this hook stays disabled until the
 * caller has both.
 */
export function usePunches(params: PunchesParams): UseQueryResult<PunchListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.person) search.set('person', params.person)
  if (params.date) search.set('date', params.date)
  if (params.includeCleaned) search.set('include_cleaned', 'true')
  return useQuery(
    {
      queryKey: KEYS.list(params),
      queryFn: () => api.get<PunchListResponse>(`/punches?${search.toString()}`),
      enabled: hasProvider && !!params.person && !!params.date,
    },
    client,
  )
}

// ── unresolved punches (T-6's queue) ────────────────────────────────────────

/** `GET /punches/unresolved?device=&site=&period=&status=&page=&limit=`.
 * The one-day person table above stays bounded by its required person/date scope. */
export function useUnresolvedPunches(
  params: UnresolvedPunchesParams,
): UseQueryResult<UnresolvedPunchListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page = paged ? params.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params.limit ?? 50 : OPTION_PAGE.limit
  const query = qs(
    {
      device: params.device,
      site: params.site,
      period: params.period,
      status: params.status,
    },
    { page, limit },
  )
  const result = useQuery<UnresolvedPunchListResponse, ApiError>(
    {
      queryKey: KEYS.unresolved({ ...params, page, limit }),
      queryFn: () => api.get<UnresolvedPunchListResponse>(`/punches/unresolved${query}`),
      enabled: hasProvider && !!params.period,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the manual repair (T-6 — pair existing evidence or complete one missing side) ─

/** `POST /punches/pair` — `manualPairSchema`. */
export function useManualPair(): UseMutationResult<ManualPairResult, ApiError, ManualPairInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: ManualPairInput) => api.post<ManualPairResult>('/punches/pair', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
        void client.invalidateQueries({ queryKey: ['attendance'] })
        void client.invalidateQueries({ queryKey: ['review-queue'] })
      },
    },
    client,
  )
}

// ── PD-673: the conflict panel's one audited act (§15.3) ─────────────────────

/**
 * `POST /punches/conflicts/{item_id}/resolve` — `resolveSegmentConflictSchema`, the
 * discriminated union on `resolution` (`segment.ts:320-338`). The three choices are
 * three DIFFERENT structural outcomes, not three labels on one write, which is why
 * `segments` belongs to `edited` alone: the body cannot express a request whose two
 * halves disagree.
 *
 * The item id is the PATH segment, never a body field, and the queue item the
 * resolution closes is why `['review-queue']` is invalidated alongside the punches —
 * the act settles a ticket the inspector did not open.
 */
export function useResolveSegmentConflict(): UseMutationResult<
  SegmentConflictResolutionResult,
  ApiError,
  { itemId: string; body: ResolveSegmentConflictInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ itemId, body }: { itemId: string; body: ResolveSegmentConflictInput }) =>
        api.post<SegmentConflictResolutionResult>(`/punches/conflicts/${itemId}/resolve`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
        void client.invalidateQueries({ queryKey: ['attendance'] })
        void client.invalidateQueries({ queryKey: ['review-queue'] })
      },
    },
    client,
  )
}

// ── PD-673 §14: superseding a wrong AUTOMATIC pair (a T-6 act only) ─────────

/**
 * `POST /punches/pairs/{id}/replace` — `replacePunchPairSchema` (`segment.ts:270-275`).
 *
 * R7 amended PD-256/618/619, so T-1's from-to may NO LONGER supersede device evidence:
 * this route is the one place a supervisor corrects what pairing produced, which is why
 * it lives here and not on the grid.
 *
 * The body is CLOCKS (`segments`), never event ids — a kept punch is kept by INSTANT, so
 * the server decides `device_repaired` vs `supervisor_typed` and a replacement that keeps
 * no real punch and carries no reason is refused before it is written.
 */
export function useReplacePunchPair(): UseMutationResult<
  ReplacePunchPairResult,
  ApiError,
  { pairId: string; body: ReplacePunchPairInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ pairId, body }: { pairId: string; body: ReplacePunchPairInput }) =>
        api.post<ReplacePunchPairResult>(`/punches/pairs/${pairId}/replace`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
        void client.invalidateQueries({ queryKey: ['attendance'] })
        void client.invalidateQueries({ queryKey: ['review-queue'] })
      },
    },
    client,
  )
}
