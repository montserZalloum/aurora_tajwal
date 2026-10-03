import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import { ADJUSTMENT_KINDS, attendanceRecordDetailSchema } from '@tajwal/contracts'
import type {
  AcceptOutOfRosterInput,
  AdjustRecordInput,
  ApplyPasteInput,
  AttendanceWriteResult,
  AttendanceRecordDetailResponse,
  GridPersonAlert,
  GridResponse,
  ManualEntryInput,
  MismatchResponse,
  PasteApplyResult,
  PasteDiffPreview,
  PasteInput,
  PersonMonthResponse,
  PostAdjustmentInput,
  PutRecordSegmentsInput,
  RosterVsActualResponse,
  SuggestResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'

/**
 * Hooks over `operations/attendance` — T-1's monthly grid and its write paths
 * (spec §2.10–§2.12, §4; `packages/contracts/src/attendance/grid.ts` and
 * `record.ts`). Later tasks add T-2/T-4/T-7 hooks to this same module.
 *
 * Same shape as `./rules.ts`, THE REFERENCE MODULE — `useAmbientClient` comes
 * from `./query-plumbing.ts` so every hook survives `app/test/render.test.tsx`'s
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

// ── the contracts' payload shapes, re-exported so pages import one module ────

export type {
  AcceptOutOfRosterInput,
  AdjustRecordInput,
  ApplyPasteInput,
  AttendanceWriteResult,
  AttendanceRecordDetailResponse,
  GridCell,
  GridColumnTotal,
  GridContractRow,
  GridPersonAlert,
  GridPersonGroup,
  GridResponse,
  GridTotals,
  ManualEntryInput,
  MismatchResponse,
  MismatchRollupRow,
  MismatchRow,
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
  RosterVsActualDay,
  RosterVsActualResponse,
  RosterVsActualRow,
  SuggestResponse,
  SuggestedFillRow,
} from '@tajwal/contracts'

// ── the module's enum vocabularies, labelled in Arabic once ──────────────────

/** §2.9's person-day alert kinds → badge text (`GridPersonGroup.alerts`). The tone map
 *  lives in `src/pages/attendance/cell-styles.ts` — class/tone maps never live here. */
export const PERSON_DAY_ALERT_AR: Record<GridPersonAlert['kind'], string> = {
  over_16h_person_day: 'تجاوز 16س/يوم',
  over_24h_person_day: 'تجاوز 24س/يوم',
  attribution_ambiguous: 'إسناد ملتبس',
  geographic_implausibility: 'تعذّر جغرافي',
}

/**
 * The labels for the kinds a person may WRITE. `adjustRecordSchema.kind` excludes 'grace'
 * (record.ts:412) — grace is what the RULE does, never a person — and PD-673 R8 excludes
 * 'correction' too: a correction of what happened is a change of TIMES, which is
 * `PUT /attendance/{id}/segments`, not an hours act. A screen that still needs to name a
 * HISTORIC `correction` row in a ledger labels it in its own map (T-8's `STEP_KIND_LABEL`).
 */
export type AdjustmentWriteKind = AdjustRecordInput['kind']
export const ADJUSTMENT_WRITE_KINDS = ADJUSTMENT_KINDS.filter((k): k is AdjustmentWriteKind => k !== 'grace')
export const ADJUSTMENT_KIND_AR: Record<AdjustmentWriteKind, string> = {
  discretion: 'تقدير (BR-16)',
  repair: 'إصلاح',
  // PD-673 R8: an approved reduction is a reduction, with a reason and an approver, applied
  // ON TOP of the day's segments. It is not a `correction` — a correction of what happened is
  // a segment change — and the ceiling above it is a RAISE's, not this one's.
  approved_reduction: 'تخفيض معتمد',
}

// ── query keys ───────────────────────────────────────────────────────────────

export type GridParams = { department?: string; period: string; exceptionsOnly: boolean }
export type MismatchParams = {
  period: string
  site?: string
  department?: string
  person?: string
  contract?: string
  toleranceSeconds?: number
  mismatchOnly?: boolean
  page?: number
  limit?: number
}
/**
 * Re-exported so a screen reaches every wire type through THIS module rather than
 * importing `@tajwal/contracts` directly for attendance payloads — one boundary, and the
 * page's import list stays a list of things it actually uses.
 */
export type { PostAdjustmentInput, PutRecordSegmentsInput, SegmentInput } from '@tajwal/contracts'

export type RosterVsActualParams = { period: string; department?: string; person?: string; deviationsOnly?: boolean }

const KEYS = {
  grid: (params: GridParams) =>
    ['attendance', 'grid', params.department ?? null, params.period, params.exceptionsOnly] as const,
  gridsAll: () => ['attendance', 'grid'] as const,
  recordDetail: (id: string | undefined) => ['attendance', 'record-detail', id ?? null] as const,
  personMonth: (person: string | undefined, period: string, includeSuperseded: boolean) =>
    ['attendance', 'person-month', person ?? null, period, includeSuperseded] as const,
  mismatch: (params: MismatchParams) =>
    [
      'attendance',
      'mismatch',
      params.period,
      params.site ?? null,
      params.department ?? null,
      params.person ?? null,
      params.contract ?? null,
      params.toleranceSeconds ?? null,
      params.mismatchOnly ?? false,
      params.page ?? null,
      params.limit ?? null,
    ] as const,
  rosterVsActual: (params: RosterVsActualParams) =>
    [
      'attendance',
      'roster-vs-actual',
      params.period,
      params.department ?? null,
      params.person ?? null,
      params.deviationsOnly ?? false,
    ] as const,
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

/** PD-145: fetch the stored ledger only after a selected grid cell names a record.
 * The contracts schema parses the response at the wire boundary before T-8 renders it. */
export function useAttendanceRecordDetail(id: string | undefined): UseQueryResult<AttendanceRecordDetailResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.recordDetail(id),
      queryFn: async () => attendanceRecordDetailSchema.parse(await api.get<unknown>(`/attendance/${id}`)),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

// ── the person's month (T-4) ─────────────────────────────────────────────────

/**
 * `GET /attendance/person-month?person=&period=[&include_superseded=true]` —
 * `personMonthQuerySchema` (record.ts:1187-1194), no other query params. Enabled only
 * once a person id is known; T-4 resolves the typed job number through
 * `usePersonByJobNumber` (`identity.ts`) first and hands this hook the id it answers with.
 *
 * PD-673 R2's SUPERSEDED EVIDENCE rides `include_superseded`, and it is a parameter of
 * this call rather than a second endpoint because `PersonMonthDayCell.superseded_segments`
 * is `[]` — never `null` — unless the caller asked: a client branches on the flag it
 * SENT, not on the shape that came back. It is in the query key, so switching the flag
 * refetches instead of showing a month's worth of `[]` as «nothing was superseded».
 *
 * `placeholderData: keepPreviousData` — THE MONTH STAYS ON SCREEN while the next one loads.
 * Every totals figure T-4 renders is the server's, so there is nothing to dim, re-zero or
 * recompute from the outgoing month; the alternative is an empty strip and a blank totals card
 * for the length of the request, which reads as «this man has no days» (the same reason
 * `advances.ts`'s list hook does it). It reacts to the per-query key change and nothing else,
 * so it cannot show one person's month under another's name: the key carries `person` AND
 * `period`, and a person change re-keys the query outright.
 */
export function usePersonMonth(
  person: string | undefined,
  period: string,
  { includeSuperseded = false }: { includeSuperseded?: boolean } = {},
): UseQueryResult<PersonMonthResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (person) search.set('person', person)
  search.set('period', period)
  if (includeSuperseded) search.set('include_superseded', 'true')
  return useQuery(
    {
      queryKey: KEYS.personMonth(person, period, includeSuperseded),
      queryFn: () => api.get<PersonMonthResponse>(`/attendance/person-month?${search.toString()}`),
      enabled: hasProvider && !!person,
      placeholderData: keepPreviousData,
    },
    client,
  )
}

// ── the three-way mismatch (T-13) ────────────────────────────────────────────

/**
 * `GET /attendance/mismatch?period=&site=&department=&person=&contract=
 * &tolerance_seconds=&mismatch_only=` — `mismatchQuerySchema` (grid.ts:702-717) is
 * a strictObject: no `scope`, no bare `tolerance` (PD-159). `tolerance_seconds` is
 * integer SECONDS — T-13's slider is in hours and crosses the wire through
 * `Hours.fromDecimalHours(text).seconds`, never a bare `* 3600` (INV-5).
 * `mismatch_only` rides the URL only when «التعارضات فقط» is on.
 *
 * The URL can only carry STRINGS, and the schema carries the coercion itself since
 * P3-T30: `tolerance_seconds`, `mismatch_only` and `rosterVsActualQuerySchema`'s
 * `deviations_only` all have the `z.preprocess` PD-294 owed (`gridQuerySchema.exceptions_only`'s
 * sibling), so this client keeps sending `'21600'`/`'true'` unchanged.
 */
export function useMismatch(params: MismatchParams): UseQueryResult<MismatchResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page = paged ? params.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params.limit ?? 50 : OPTION_PAGE.limit
  const query = qs(
    {
      period: params.period,
      site: params.site,
      department: params.department,
      person: params.person,
      contract: params.contract,
      tolerance_seconds: params.toleranceSeconds === undefined ? undefined : String(params.toleranceSeconds),
      mismatch_only: params.mismatchOnly ? 'true' : undefined,
    },
    { page, limit },
  )
  const result = useQuery<MismatchResponse, ApiError>(
    {
      queryKey: KEYS.mismatch({ ...params, page, limit }),
      queryFn: () => api.get<MismatchResponse>(`/attendance/mismatch${query}`),
      enabled: hasProvider && !!params.period,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── roster vs actual, both levels (T-14) ─────────────────────────────────────

/**
 * `GET /attendance/roster-vs-actual?period=&department=|&person=[&deviations_only=true]`
 * — `rosterVsActualQuerySchema` (grid.ts:821-840) requires EXACTLY ONE of
 * `department` / `person` (its superRefine refuses both and neither), so no request
 * leaves until the caller names exactly one id. `deviations_only` rides the URL
 * only when «الانحرافات فقط» is on.
 */
export function useRosterVsActual(
  params: RosterVsActualParams,
): UseQueryResult<RosterVsActualResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  // `''` (an unpicked select) and `undefined` are ONE state — normalised here so the query key
  // and the `enabled` gate cannot disagree.
  const department = params.department || undefined
  const person = params.person || undefined
  const named = [department, person].filter((value) => value !== undefined).length
  const search = new URLSearchParams()
  search.set('period', params.period)
  if (department) search.set('department', department)
  if (person) search.set('person', person)
  if (params.deviationsOnly) search.set('deviations_only', 'true')
  return useQuery(
    {
      queryKey: KEYS.rosterVsActual(params),
      queryFn: () => api.get<RosterVsActualResponse>(`/attendance/roster-vs-actual?${search.toString()}`),
      enabled: hasProvider && !!params.period && named === 1,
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
 * `PUT /attendance/{id}/segments` and `POST /attendance/{id}/adjustments` answer with
 * shapes the package does not publish (they are `segment-write.service.ts`'s
 * `PutRecordSegmentsResult` and `conflict-resolution.service.ts`'s `PostAdjustmentResult`).
 * They are declared HERE, structurally and minimally, rather than invented per call site:
 * a screen that needs `record.version` after a segment write reads it from the one place
 * that says what the server sends back. T-1 reads NONE of it — it invalidates the grid
 * and lets the refetch carry the new truth — so no field is speculatively consumed.
 */
export type PutRecordSegmentsResult = {
  record: { id: string; entry_date: string; device_seconds: number; payable_seconds: number; version: number }
  segments: { added: string[]; superseded: string[] }
}

export type PostAdjustmentResult = {
  adjustment: {
    id: string
    attendance_record_id: string
    kind: string
    from_seconds: number
    to_seconds: number
    reason_code_id: string | null
    note: string | null
    at: string
  }
  record: { id: string; device_seconds: number; payable_seconds: number }
}

/**
 * `PUT /attendance/{id}/segments` (PD-673 R1/§14, WS-D) — THE act that changes WHICH
 * SEGMENTS an existing day holds. T-1's F2 editor calls it with 1..n IN/OUT rows; a
 * blank day uses `useManualEntry` with `segments` instead, because the create endpoint
 * is body-scoped and this one is by id.
 *
 * `attendance.adjustment.create` server-side — the same authority as `useAdjust`, and
 * the reason there is no separate «can edit segments» permission to gate in the UI.
 */
export function usePutRecordSegments(): UseMutationResult<
  PutRecordSegmentsResult,
  ApiError,
  { id: string; body: PutRecordSegmentsInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: PutRecordSegmentsInput }) =>
        api.put<PutRecordSegmentsResult>(`/attendance/${id}/segments`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.gridsAll() })
      },
    },
    client,
  )
}

/**
 * `POST /attendance/{id}/adjustments` (PD-673 R8, §14) — the ONLY way T-1 changes the
 * HOURS of a day without changing its TIMES. `useAdjust` stays for the deprecated
 * `PUT /attendance/{id}` arm, which WS-F removes.
 *
 * `discretion` is a RAISE and `approved_reduction` is a cut, and THE SERVER CHECKS WHICH
 * ONE THE NUMBERS ALLOW — a `approved_reduction` above the day's effective segment
 * seconds is refused rather than folded. `override_id` rides the same request a 422
 * refuses, or the operator would have no way to answer the refusal.
 */
export function usePostAdjustment(): UseMutationResult<
  PostAdjustmentResult,
  ApiError,
  { id: string; body: PostAdjustmentInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: PostAdjustmentInput }) =>
        api.post<PostAdjustmentResult>(`/attendance/${id}/adjustments`, body),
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
