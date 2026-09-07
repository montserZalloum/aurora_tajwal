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
  AssignQueueItemInput,
  DeferQueueItemInput,
  EscalateQueueItemInput,
  QueueKind,
  ResolveQueueItemInput,
  ReviewQueueActionResult,
  ReviewQueueItemDetail,
  ReviewQueueListResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over the review queue — T-7 «إجراءات تحت التحقق» (P3-T17), against
 * `packages/contracts/src/attendance/queue.ts`'s real types.
 *
 * Same shape as `./attendance.ts` and `./imports.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` is copied from them verbatim so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * THE TWO READS HAVE NO SERVER ROUTE YET. `GET /review-queue?…` and
 * `GET /review-queue/{id}` are P3-T26's (PD-179: a route ships only where an
 * api spec asserts it); in the real app they answer 404 until that task lands,
 * and the screen renders that as an `ApiError` callout with `messageAr` +
 * trace id, never a crash. The four POST actions
 * (`{id}/assign|defer|escalate|resolve`) are real routes today, all audited
 * and all behind the `Idempotency-Key` the client already sends on every POST
 * (queue.ts:496-507, CONVENTIONS §4).
 *
 * Three rulings this module exists under, stated once here rather than at each
 * call site:
 *
 *   PD-146 — the kind rail is the `kinds` field of the LIST response, in the
 *   contract's `QUEUE_KINDS` order, never a second fetch and never a
 *   client-side table; `due_after_hours` / `escalates_to_role_name_ar` /
 *   `blocks_close` arrive ON the rail entry from the resolved `queue_sla`
 *   rule, and a `null queue_sla_rule_id` is drawn as «لا توجد قاعدة».
 *
 *   PD-116 — the detail's `admissible_resolutions` is the ONLY source of
 *   resolve buttons; `resolution_ref_field` decides whether one opens a
 *   picker (non-null) or resolves outright (null). A server may NARROW the
 *   list per item; the screen never widens it.
 *
 *   PD-155 — a deferral never moves `due_at`, so the overdue mark stays after
 *   deferring; the screen shows `overdue` from the row and never recomputes
 *   it. No write here ever patches the cache — every mutation invalidates the
 *   `['review-queue']` prefix (list AND item keys share it) and the server
 *   re-answers.
 */

// ── the provider-less render-smoke-test escape hatch (mirrors ./imports.ts) ──

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

// ── the contracts' payload shapes, re-exported so the page imports one module ─

export type {
  AssignQueueItemInput,
  DeferQueueItemInput,
  EscalateQueueItemInput,
  QueueCandidate,
  QueueEvidence,
  QueueKind,
  QueueSeverity,
  QueueStatus,
  ResolutionKind,
  ResolutionRef,
  ResolveQueueItemInput,
  ReviewQueueActionResult,
  ReviewQueueItemDetail,
  ReviewQueueItemRow,
  ReviewQueueKindRailEntry,
  ReviewQueueListResponse,
} from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

/** `queueQuerySchema`'s filters (queue.ts:472-493) — only defined params are sent. */
export type ReviewQueueParams = {
  kind?: QueueKind
  /** Minimum age in HOURS (the query parameter is hours; the item's own `age` stays
   *  `{ seconds }` — the one boundary where the two units meet, queue.ts:474-479). */
  age?: number
  overdue?: boolean
  assigned?: string
  site?: string
  department?: string
  page?: number
}

const KEYS = {
  list: (params: ReviewQueueParams) =>
    [
      'review-queue',
      'list',
      params.kind ?? null,
      params.age ?? null,
      params.overdue ?? null,
      params.assigned ?? null,
      params.site ?? null,
      params.department ?? null,
      params.page ?? null,
    ] as const,
  item: (id: string | null | undefined) => ['review-queue', 'item', id ?? null] as const,
  /** The prefix list AND item keys share — a write invalidates both together. */
  all: () => ['review-queue'] as const,
}

// ── the list, with the rail embedded (PD-146 — one round-trip, never two) ────

/**
 * `GET /review-queue?kind=&age=&overdue=&assigned=&site=&department=&page=` →
 * `ReviewQueueListResponse` (`rows` · `total_row_count` · `totals` · `kinds`,
 * queue.ts:703-721). Only defined params reach the query string —
 * `queueQuerySchema` is a `strictObject`, so an unknown key is a 422, and an
 * unset filter is simply absent.
 */
export function useReviewQueue(
  params: ReviewQueueParams = {},
): UseQueryResult<ReviewQueueListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.kind) search.set('kind', params.kind)
  if (params.age !== undefined) search.set('age', String(params.age))
  if (params.overdue) search.set('overdue', 'true')
  if (params.assigned) search.set('assigned', params.assigned)
  if (params.site) search.set('site', params.site)
  if (params.department) search.set('department', params.department)
  if (params.page) search.set('page', String(params.page))
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.list(params),
      queryFn: () => api.get<ReviewQueueListResponse>(`/review-queue${query ? `?${query}` : ''}`),
      enabled: hasProvider,
    },
    client,
  )
}

// ── one item's detail (PD-116's admissible resolutions ride on it) ───────────

/**
 * `GET /review-queue/{id}` → `ReviewQueueItemDetail` (queue.ts:732-743) — the
 * row plus `admissible_resolutions` and `resolution_ref_field`, the two fields
 * the action bar renders from. No request leaves while no item is chosen.
 */
export function useReviewQueueItem(
  id: string | null,
): UseQueryResult<ReviewQueueItemDetail, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.item(id),
      queryFn: () => api.get<ReviewQueueItemDetail>(`/review-queue/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

// ── the four actions (all audited, all idempotent — queue.ts:496-507) ────────

/** `POST /review-queue/{id}/assign {assignee}` — `assignQueueItemSchema`. There is
 *  no un-assign (queue.ts:505-506): re-assigning to someone else is the move. */
export function useAssignQueueItem(): UseMutationResult<
  ReviewQueueActionResult,
  ApiError,
  { id: string; body: AssignQueueItemInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: AssignQueueItemInput }) =>
        api.post<ReviewQueueActionResult>(`/review-queue/${id}/assign`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /review-queue/{id}/defer {until, reason_code_id}` — `deferQueueItemSchema`.
 *  BOTH are required: a deferral is a decision with a date and a reason, and it
 *  never moves `due_at` (PD-155). */
export function useDeferQueueItem(): UseMutationResult<
  ReviewQueueActionResult,
  ApiError,
  { id: string; body: DeferQueueItemInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: DeferQueueItemInput }) =>
        api.post<ReviewQueueActionResult>(`/review-queue/${id}/defer`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /review-queue/{id}/escalate {}` — the EMPTY body is the contract
 *  (`escalateQueueItemSchema` rejects every key, queue.ts:545): WHO an item
 *  escalates to belongs to the resolved `queue_sla` rule, never to the client. */
export function useEscalateQueueItem(): UseMutationResult<
  ReviewQueueActionResult,
  ApiError,
  { id: string; body: EscalateQueueItemInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: EscalateQueueItemInput }) =>
        api.post<ReviewQueueActionResult>(`/review-queue/${id}/escalate`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /review-queue/{id}/resolve {resolution_kind, resolution_ref, reason_code_id?,
 *  note?}` — `resolveQueueItemSchema`'s superRefine (queue.ts:582-612) requires
 *  exactly the `RESOLUTION_REF_FIELD` key and nothing else; the server's 422
 *  (`InadmissibleResolutionDetails`) is what a wrong-for-the-kind resolution gets. */
export function useResolveQueueItem(): UseMutationResult<
  ReviewQueueActionResult,
  ApiError,
  { id: string; body: ResolveQueueItemInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: ResolveQueueItemInput }) =>
        api.post<ReviewQueueActionResult>(`/review-queue/${id}/resolve`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
