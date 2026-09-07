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
  AcceptOutOfRosterInput,
  AdjustRecordInput,
  ApplyPasteInput,
  AttendanceWriteResult,
  GridResponse,
  ManualEntryInput,
  PasteApplyResult,
  PasteDiffPreview,
  PasteInput,
  PersonMonthResponse,
  SuggestResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over `operations/attendance` — T-1's monthly grid and its write paths
 * (spec §2.10–§2.12, §4; `packages/contracts/src/attendance/grid.ts` and
 * `record.ts`). Later tasks add T-2/T-4/T-7 hooks to this same module.
 *
 * Same shape as `./rules.ts`, THE REFERENCE MODULE — `useAmbientClient` below is
 * copied from it verbatim so every hook survives `app/test/render.test.tsx`'s
 * bare mount (no `<QueryClientProvider>`, and `enabled: hasProvider` keeps a
 * bare mount from firing any fetch). Two module-specific points:
 *
 *   **The grid is ONE DEPARTMENT AT A TIME** (`grid.ts:79-83`). `useGrid` is
 *   `enabled` only when a department id is named — the «كل الأقسام» option has
 *   no server behind it and must never produce a request.
 *
 *   **A WRITE INVALIDATES AND REFETCHES, never patches a cell in place**
 *   (`grid.ts:26-31`): a write moves facts the client cannot recompute (a typed
 *   0 on a work day may become `غياب`; accepting an out-of-roster day changes
 *   payability). So `useManualEntry` / `useAdjust` / `useApplyPaste` invalidate
 *   every grid query on success. `useSuggest` and `usePasteDiff` are the two
 *   exceptions, because they are NOT writes — §2.10's suggestion "writes
 *   nothing" and `PasteDiffPreview.written` is `false` by construction; the
 *   writes that follow them (the Ctrl+D manual entries, the apply) invalidate.
 *
 * Hours on the grid are STRINGS (`"8.0"`, `null` = no record) and `{ seconds }`
 * objects on every write — callers convert typed decimal hours with
 * `Hours.fromDecimalHours(text).toJSON()`, never `Number()`/`parseFloat()`
 * (INV-5, CONVENTIONS §6; `pnpm lint:money` enforces).
 */

// ── the provider-less render-smoke-test escape hatch (mirrors ./rules.ts) ────

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

// ── the contracts' payload shapes, re-exported so pages import one module ────

export type {
  AcceptOutOfRosterInput,
  AdjustRecordInput,
  ApplyPasteInput,
  AttendanceWriteResult,
  GridCell,
  GridColumnTotal,
  GridContractRow,
  GridPersonAlert,
  GridPersonGroup,
  GridResponse,
  GridTotals,
  ManualEntryInput,
  PasteAnchor,
  PasteApplyResult,
  PasteDiffPreview,
  PasteDiffRow,
  PasteInput,
  PersonDayTotal,
  PersonMonthContractStrip,
  PersonMonthDayCell,
  PersonMonthResponse,
  PersonMonthTotals,
  SuggestResponse,
  SuggestedFillRow,
} from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

export type GridParams = { department?: string; period: string; exceptionsOnly: boolean }

const KEYS = {
  grid: (params: GridParams) =>
    ['attendance', 'grid', params.department ?? null, params.period, params.exceptionsOnly] as const,
  gridsAll: () => ['attendance', 'grid'] as const,
  personMonth: (person: string | undefined, period: string) =>
    ['attendance', 'person-month', person ?? null, period] as const,
}

// ── the grid (T-1) ───────────────────────────────────────────────────────────

/**
 * `GET /attendance/grid?department=&period=[&exceptions_only=true]` —
 * `gridQuerySchema` is a strictObject: `exceptions_only` rides the URL only when
 * the checkbox is on (its `preprocess` maps 'true'/'1' → true), and no request
 * leaves while `department` is empty.
 */
export function useGrid(params: GridParams): UseQueryResult<GridResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.department) search.set('department', params.department)
  search.set('period', params.period)
  if (params.exceptionsOnly) search.set('exceptions_only', 'true')
  return useQuery(
    {
      queryKey: KEYS.grid(params),
      queryFn: () => api.get<GridResponse>(`/attendance/grid?${search.toString()}`),
      enabled: hasProvider && !!params.department,
    },
    client,
  )
}

// ── the person's month (T-4) ─────────────────────────────────────────────────

/**
 * `GET /attendance/person-month?person=&period=` — `personMonthQuerySchema`
 * (record.ts:918-921), no other query params. Enabled only once a person id is
 * known; T-4 resolves the typed job number through `usePersonByJobNumber`
 * (`identity.ts`) first and hands this hook the id it answers with.
 */
export function usePersonMonth(
  person: string | undefined,
  period: string,
): UseQueryResult<PersonMonthResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (person) search.set('person', person)
  search.set('period', period)
  return useQuery(
    {
      queryKey: KEYS.personMonth(person, period),
      queryFn: () => api.get<PersonMonthResponse>(`/attendance/person-month?${search.toString()}`),
      enabled: hasProvider && !!person,
    },
    client,
  )
}

// ── the write paths (grid.ts:26-31 — a write invalidates, never patches) ─────

/**
 * `POST /attendance/manual` — a record where none existed (F2 on a blank cell, Ctrl+D).
 *
 * `{ invalidate: false }` opts OUT of the per-write grid invalidation for batch
 * callers: T-1's Ctrl+D fill writes N entries in a row and must invalidate ONCE
 * at the end (`useInvalidateGrid`), not re-ask the grid after every entry.
 */
export function useManualEntry(
  { invalidate = true }: { invalidate?: boolean } = {},
): UseMutationResult<AttendanceWriteResult, ApiError, ManualEntryInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: ManualEntryInput) => api.post<AttendanceWriteResult>('/attendance/manual', body),
      onSuccess: () => {
        if (invalidate) void client.invalidateQueries({ queryKey: KEYS.gridsAll() })
      },
    },
    client,
  )
}

/** The one explicit grid invalidation, for flows that batch several writes (T-1's Ctrl+D). */
export function useInvalidateGrid(): () => void {
  const { client } = useAmbientClient()
  return () => void client.invalidateQueries({ queryKey: KEYS.gridsAll() })
}

/**
 * `PUT /attendance/{id}` — an adjustment on an EXISTING record, carrying the
 * `expected_version` the cell shipped (`GridCell.version`, grid.ts:202-214).
 */
export function useAdjust(): UseMutationResult<
  AttendanceWriteResult,
  ApiError,
  { id: string; body: AdjustRecordInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: AdjustRecordInput }) =>
        api.put<AttendanceWriteResult>(`/attendance/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.gridsAll() })
      },
    },
    client,
  )
}

/**
 * `POST /attendance/{id}/accept-out-of-roster` — §5.3.8(1)'s POSITIVE decision
 * (FR-ATT-6, record.ts:545-565): an out-of-roster day is captured and visible but
 * pays nothing until a station accepts it, and the payload is nearly empty because
 * the decision IS the payload (`{reason_code_id, note}`, both nullable). There is
 * no un-accept — reversing is a `correction` adjustment, never a flag flipped back.
 * A write like any other: the grid invalidates and refetches on success.
 */
export function useAcceptOutOfRoster(): UseMutationResult<
  AttendanceWriteResult,
  ApiError,
  { id: string; body: AcceptOutOfRosterInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: AcceptOutOfRosterInput }) =>
        api.post<AttendanceWriteResult>(`/attendance/${id}/accept-out-of-roster`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.gridsAll() })
      },
    },
    client,
  )
}

/**
 * `POST /attendance/suggest?department=&date=[&contract=]` — §2.10's «المقترح».
 * A POST with NO body; the query params ride the URL (`suggestQuerySchema` is a
 * strictObject, so nothing else may). IT WRITES NOTHING — no invalidation here;
 * accepting the suggestion is a manual entry and that path invalidates.
 */
export function useSuggest(): UseMutationResult<
  SuggestResponse,
  ApiError,
  { department: string; date: string; contract?: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (params: { department: string; date: string; contract?: string }) => {
        const search = new URLSearchParams()
        search.set('department', params.department)
        search.set('date', params.date)
        if (params.contract) search.set('contract', params.contract)
        return api.post<SuggestResponse>(`/attendance/suggest?${search.toString()}`)
      },
    },
    client,
  )
}

/**
 * `POST /attendance/paste` — the position-matched diff preview. THE FIRST CALL
 * WRITES NOTHING (`written: false` always, grid.ts:519-521), so nothing is
 * invalidated here; `useApplyPaste` is the write.
 */
export function usePasteDiff(): UseMutationResult<PasteDiffPreview, ApiError, PasteInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: PasteInput) => api.post<PasteDiffPreview>('/attendance/paste', body),
    },
    client,
  )
}

/**
 * `POST /attendance/paste/{diff_id}/apply` — writes ONLY the preview's `change`
 * rows, refused with a 409 when `expected_change_count` no longer matches.
 */
export function useApplyPaste(): UseMutationResult<
  PasteApplyResult,
  ApiError,
  { diffId: string; body: ApplyPasteInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ diffId, body }: { diffId: string; body: ApplyPasteInput }) =>
        api.post<PasteApplyResult>(`/attendance/paste/${diffId}/apply`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.gridsAll() })
      },
    },
    client,
  )
}
