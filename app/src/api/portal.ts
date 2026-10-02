import {
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  ActInput,
  ActResponse,
  BatchInput,
  BatchResponse,
  ClientDepartmentsResponse,
  ClientSheetResponse,
  HistoryResponse,
  RejectInput,
  RejectResponse,
} from '@tajwal/contracts'
import {
  actResponseSchema,
  actSchema,
  batchResponseSchema,
  batchSchema,
  clientDepartmentsResponseSchema,
  clientSheetDailyQuerySchema,
  clientSheetMonthlyQuerySchema,
  clientSheetResponseSchema,
  historyResponseSchema,
  rejectResponseSchema,
  rejectSchema,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, type PageParams, keepPreviousWithin } from './query-plumbing'

/**
 * Hooks over the client portal's departments/sheet reads (C-1/C-2, spec §2.10) and the
 * shared approval actions they post through (`/approvals/{station}/act|batch`,
 * `/approvals/{subject_kind}/{subject_ref}/reject|history` — spec §4, the same routes
 * A-14's queue posts to).
 *
 * Same shape as `./payroll.ts`/`./users.ts`, THE REFERENCE MODULES — `useAmbientClient`
 * comes from `./query-plumbing.ts` so every hook survives `app/test/render.test.tsx`'s bare mount (no
 * `<QueryClientProvider>`, `enabled: hasProvider` keeps it from firing any fetch).
 *
 * INV-9: `useClientSheet`'s response carries the server's OWN `total_row_count` and
 * `flagged_count` — the primary button states THOSE, never `rows.length`. A 409
 * `CountMismatch` on the batch post still invalidates the sheet (`onSettled`, not
 * `onSuccess` alone) so a stale screen re-reads before it can retry (spec §2.5 step 4).
 *
 * `useClientDepartments` (PD-473, a review delta on this task): `GET
 * /portal/client/departments` — the department picker's server source. The session's
 * own scope is decided SERVER-SIDE and served already narrowed; this module never
 * infers it from `GET /auth/me` + `./org.ts`'s `useDepartments`, and never hard-codes a
 * site (CONVENTIONS §6) — the earlier draft of this file and of the two pages did both,
 * and PD-473 is the correction. A department whose chain has no client station serves
 * `client_approval_enabled: false`; the SHEET that department's rows come from then
 * carries `station_id: null` (PD-472) and the pages already render that read-only
 * (`!stationId` disables every act/reject/batch control).
 */

export type ClientSheetKind = 'daily' | 'monthly'

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  departments: () => ['portal', 'client-departments', OPTION_PAGE.page, OPTION_PAGE.limit] as const,
  sheet: (kind: ClientSheetKind, departmentId: string | undefined, dateOrPeriod: string | undefined) =>
    ['portal', 'client-sheet', kind, departmentId ?? null, dateOrPeriod ?? null] as const,
  history: (subjectKind: string, subjectRef: string | undefined, page: PageParams) =>
    ['portal', 'history', subjectKind, subjectRef ?? null, page.page, page.limit] as const,
  /** The prefix every read in this module shares — a write invalidates them together,
   *  which is what makes a batch/act/reject re-read the sheet it just changed. */
  all: () => ['portal'] as const,
}

// ── the department picker's server source (PD-473) ──────────────────────────

/** `GET /portal/client/departments` — the session's own departments, already narrowed
 *  server-side (no `/auth/me` scopes, no `GET /sites/{id}/departments`, no hard-coded
 *  site). `client_approval_enabled` on a row tells the picker a read-only sheet ahead
 *  of the sheet read itself. */
export function useClientDepartments(enabled = true): UseQueryResult<ClientDepartmentsResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const query = useQuery<ClientDepartmentsResponse, ApiError>(
    {
      queryKey: KEYS.departments(),
      queryFn: async () => clientDepartmentsResponseSchema.parse(await api.get<unknown>(`/portal/client/departments${qs({}, OPTION_PAGE)}`)),
      enabled: hasProvider && enabled,
      staleTime: 60_000,
    },
    client,
  )
  return { ...query, truncated: truncatedOf(query.data) }
}

// ── the two sheet reads ───────────────────────────────────────────────────────

/**
 * `GET /portal/client/sheets/daily?department_id=&date=` ·
 * `GET /portal/client/sheets/monthly?department_id=&period=` (spec §2.10, §4).
 * `dateOrPeriod` is the daily sheet's `date` or the monthly sheet's `period` — the two
 * query schemas differ only in that one field's name. Parked (no request) until both
 * `departmentId` and `dateOrPeriod` are chosen.
 */
export function useClientSheet(
  kind: ClientSheetKind,
  departmentId: string | undefined,
  dateOrPeriod: string | undefined,
  enabled = true,
  withReceipt = false,
): UseQueryResult<ClientSheetResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  const parsed = departmentId && dateOrPeriod
    ? kind === 'daily'
      ? { path: 'daily' as const, query: clientSheetDailyQuerySchema.parse({ department_id: departmentId, date: dateOrPeriod, ...(withReceipt ? { with_receipt: true } : {}) }) }
      : { path: 'monthly' as const, query: clientSheetMonthlyQuerySchema.parse({ department_id: departmentId, period: dateOrPeriod, ...(withReceipt ? { with_receipt: true } : {}) }) }
    : null
  if (parsed) Object.entries(parsed.query).forEach(([key, value]) => { if (value !== undefined) search.set(key, String(value)) })
  return useQuery(
    {
      queryKey: [...KEYS.sheet(kind, departmentId, dateOrPeriod), withReceipt],
      // The two paths are written out (not `sheets/${kind}`): the route is a static
      // segment, and gates/p1/wired-routes-exist reads an interpolated segment as a
      // path PARAMETER the server would have to serve as `sheets/:x`.
      queryFn: async () => clientSheetResponseSchema.parse(await api.get<unknown>(
        `${parsed!.path === 'daily' ? '/portal/client/sheets/daily' : '/portal/client/sheets/monthly'}?${search.toString()}`,
      )),
      enabled: hasProvider && enabled && parsed !== null,
    },
    client,
  )
}

// ── the writes (spec §4, §2.2, §2.5) ─────────────────────────────────────────

/** `POST /approvals/{station}/act` — one subject, `decision: 'approve'`; dual/rotating
 *  completion is resolved server-side (§2.2). */
export function useAct(): UseMutationResult<ActResponse, ApiError, { stationId: string; body: ActInput }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ stationId, body }) => {
        const parsed = actSchema.parse(body)
        return actResponseSchema.parse(await api.post<unknown>(`/approvals/${stationId}/act`, parsed))
      },
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `POST /approvals/{station}/batch` (spec §2.5). The caller posts `expected_count` from
 * the SERVED `total_row_count − flagged_count` — never the rendered rows' length
 * (INV-9) — `filter.exclude_flagged: true`, the served `view_receipt_id` and a reason.
 * `onSettled`, not `onSuccess`: a 409 `CountMismatch` means the screen was stale, and
 * the sheet must re-read on THAT path too, not only when the batch actually lands.
 */
export function useBatchApprove(): UseMutationResult<BatchResponse, ApiError, { stationId: string; body: BatchInput }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ stationId, body }) => {
        const parsed = batchSchema.parse(body)
        return batchResponseSchema.parse(await api.post<unknown>(`/approvals/${stationId}/batch`, parsed))
      },
      onSettled: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /approvals/{subject_kind}/{subject_ref}/reject` — one worker, one day, ONE
 *  station back; `reason_code_id` mandatory (FR-WFL-3). */
export function useReject(): UseMutationResult<
  RejectResponse,
  ApiError,
  { subjectKind: string; subjectRef: string; body: RejectInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ subjectKind, subjectRef, body }: { subjectKind: string; subjectRef: string; body: RejectInput }) => {
        const parsed = rejectSchema.parse(body)
        return rejectResponseSchema.parse(await api.post<unknown>(`/approvals/${subjectKind}/${subjectRef}/reject`, parsed))
      },
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `GET /approvals/{subject_kind}/{subject_ref}/history` — C-1's history drawer, RP-4's
 *  timeline. Parked until a subject is chosen. */
export function useHistory(
  subjectKind: string,
  subjectRef: string | undefined,
  page: PageParams = OPTION_PAGE,
  enabled = true,
): UseQueryResult<HistoryResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<HistoryResponse, ApiError>(
    {
      queryKey: KEYS.history(subjectKind, subjectRef, page),
      queryFn: async () => historyResponseSchema.parse(await api.get<unknown>(`/approvals/${subjectKind}/${subjectRef}/history${qs({}, page)}`)),
      enabled: hasProvider && enabled && !!subjectRef,
      ...keepPreviousWithin(subjectKind, subjectRef),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}
