import { useContext, useEffect } from 'react'
import {
  QueryClient,
  QueryClientContext,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type { NotificationsQuery, NotificationsResponse } from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * P6-T14 — notifications (N-1) and the status-bar bell over SSE (spec §2.11, §4,
 * §5; DECISIONS.md PD-469).
 *
 * `useNotifications` / `useUnreadCount` / `useMarkRead` / `useMarkAllRead` wrap
 * `/notifications*` (`notifications.controller.ts`) — the recipient is always the
 * session's own user server-side, so no route here ever names one.
 *
 * `useNotificationStream` is the bell's own transport: ONE `EventSource` on
 * `/api/events` for the whole shell (PD-469 — "the app's first and only
 * `EventSource`; job progress stays polling, PD-292"). It is a REF-COUNTED
 * MODULE-LEVEL SINGLETON: however many components call the hook, exactly one
 * connection is ever open — opened when the first caller mounts, closed when the
 * last caller unmounts. Today's only caller is `src/shell/StatusBar.tsx`, so in
 * practice this reads as "opened once for the shell, closed once when it
 * unmounts" — the ref-count is what keeps that true even if a second consumer is
 * ever added, rather than true only by convention.
 *
 * A pushed message's envelope is the LANDED `notificationSseEventSchema`
 * (`notification.ts:67-73`): `{type: 'notification', id, kind, title_ar,
 * created_at}` — no `recipient_user_id` on the payload; the SSE connection
 * itself is already per-recipient (`platform/sse.ts`'s own filter, spec §2.11:
 * "pushes ... to connected recipients"). A `{type: 'heartbeat'}` message (and
 * anything else) is inert — PD-469's own words.
 *
 * Same shape as `./workflow.ts` / `./leave.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` is copied from them verbatim so every hook survives
 * `app/test/render.test.tsx`'s bare mount.
 */

// ── the provider-less render-smoke-test escape hatch (mirrors ./workflow.ts) ──

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

// ── the contracts' payload shapes, re-exported so a page imports one module ──

export { NOTIFICATION_KINDS } from '@tajwal/contracts'
export type {
  NotificationKind,
  NotificationRow,
  NotificationsQuery,
  NotificationsResponse,
} from '@tajwal/contracts'

/** The subset of `NotificationsQuery` a caller actually varies (`page`/`limit`
 *  keep their contract defaults when omitted — the server applies those). */
export type NotificationsListQuery = Partial<
  Pick<NotificationsQuery, 'unread' | 'kind' | 'page' | 'limit'>
>

// ── query keys ────────────────────────────────────────────────────────────

const KEYS = {
  list: (query: NotificationsListQuery) =>
    ['notifications', 'list', query.unread ?? null, query.kind ?? null, query.page ?? null, query.limit ?? null] as const,
  /** The prefix every read in this module shares — a write, or a pushed SSE
   *  notification, invalidates them together (the bell's badge AND N-1's list). */
  all: () => ['notifications'] as const,
}

// ── the reads ────────────────────────────────────────────────────────────

/** `GET /notifications?unread=&kind=&page=&limit=` → `{rows, total_row_count,
 *  unread_count}` — both counts are always the WHOLE set, never the page (INV-9). */
export function useNotifications(
  query: NotificationsListQuery = {},
): UseQueryResult<NotificationsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (query.unread !== undefined) search.set('unread', String(query.unread))
  if (query.kind) search.set('kind', query.kind)
  if (query.page !== undefined) search.set('page', String(query.page))
  if (query.limit !== undefined) search.set('limit', String(query.limit))
  const qs = search.toString()
  return useQuery(
    {
      queryKey: KEYS.list(query),
      queryFn: () => api.get<NotificationsResponse>(qs ? `/notifications?${qs}` : '/notifications'),
      enabled: hasProvider,
    },
    client,
  )
}

/** The status bar's own read — `GET /notifications?unread=true` — whose
 *  `unread_count` is the bell's badge (spec §5; never `rows.length`, INV-9). */
export function useUnreadCount(): UseQueryResult<NotificationsResponse, ApiError> {
  return useNotifications({ unread: true })
}

/** `POST /notifications/{id}/read` — marks one row read. */
export function useMarkRead(): UseMutationResult<Record<string, never>, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<Record<string, never>>(`/notifications/${id}/read`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /notifications/read-all` — marks every currently-unread row read; the
 *  list/badge re-read on success so the count comes from the server again. */
export function useMarkAllRead(): UseMutationResult<Record<string, never>, ApiError, void> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: () => api.post<Record<string, never>>('/notifications/read-all'),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

// ── the bell's own transport (PD-469) ─────────────────────────────────────

const EVENTS_PATH = '/api/events'

type StreamListener = (data: unknown) => void

let sharedSource: EventSource | null = null
let refCount = 0
const listeners = new Set<StreamListener>()

function handleMessage(ev: MessageEvent): void {
  let data: unknown
  try {
    data = JSON.parse(ev.data as string)
  } catch {
    // Not JSON — never this module's envelope; drop it rather than throw mid-stream.
    return
  }
  listeners.forEach((fn) => fn(data))
}

function acquireSource(): void {
  if (refCount === 0) {
    sharedSource = new EventSource(EVENTS_PATH)
    sharedSource.onmessage = handleMessage
  }
  refCount += 1
}

function releaseSource(): void {
  refCount = Math.max(0, refCount - 1)
  if (refCount === 0 && sharedSource) {
    sharedSource.close()
    sharedSource = null
  }
}

/** `{type: 'notification', ...}` per the landed `notificationSseEventSchema` — a
 *  narrow runtime check (not a full parse) so the badge still reacts if the
 *  server ever adds a field this client does not know about yet. */
function isNotificationPush(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'notification'
}

/**
 * The status-bar bell's transport: opens (ref-counts) the shared `EventSource`
 * on mount, invalidates every notifications query on a pushed `{type:
 * 'notification'}` message, ignores `heartbeat`, and releases (closing when the
 * last caller has gone) on unmount. Call this once per component that needs the
 * live badge/list — `StatusBar.tsx` today.
 */
export function useNotificationStream(): void {
  const { client, hasProvider } = useAmbientClient()
  useEffect(() => {
    if (!hasProvider) return undefined
    acquireSource()
    const onMessage: StreamListener = (data) => {
      if (isNotificationPush(data)) {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      }
      // heartbeat, or anything else: inert (PD-469).
    }
    listeners.add(onMessage)
    return () => {
      listeners.delete(onMessage)
      releaseSource()
    }
  }, [client, hasProvider])
}
