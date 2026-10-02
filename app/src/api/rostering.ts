import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import {
  ADJUST_KINDS,
  BILLING_TREATMENTS,
  BOUNDARY_ROLES,
  DAY_KINDS,
  FLIP_SCOPE_KINDS,
  PERIOD_KINDS,
  patternDaysResponseSchema,
  patternRowSchema,
  flipPreviewReportSchema,
  SPECIAL_PERIOD_SCOPE_KINDS,
  TRANSITION_DAY_RULES,
  type AdjustKind,
  type AssignmentOverlapDetails,
  type AssignmentRow,
  type BillingTreatment,
  type BoundaryRole,
  type BreakdownEntry,
  type CloseAssignmentInput,
  type ConfirmFlipInput,
  type CoverageExceptionDraft,
  type CoverageExceptionPreview,
  type CoverageExceptionRow,
  type CreateCoverageExceptionInput,
  type ListCoverageExceptionsQuery,
  type ProposeCoverageExceptionInput,
  type CreateCycleInput,
  type CreateHolidayCalendarInput,
  type CreateHolidayInput,
  type CreatePatternInput,
  type CreateShiftTypeInput,
  type CreateSpecialPeriodInput,
  type CycleRow,
  type CycleSegment,
  type DayKind,
  type DeclarationImportPreview,
  type DeclarationRow,
  type DuplicateCandidate,
  type FlipEventRow,
  type FlipHoursDelta,
  type FlipPayImpact,
  type FlipPreviewInput,
  type FlipPreviewReport,
  type FlipScopeKind,
  type GenerateInput,
  type GenerateSummary,
  type GeneratedCyclePattern,
  type HolidayCalendarRow,
  type HolidayConfirmationInput,
  type HolidayConfirmationResponse,
  type HolidayImpact,
  type HolidayImpactTier,
  type HolidayRow,
  type ImportDeclarationInput,
  type ListAssignmentsQuery,
  type ListFlipsQuery,
  type ListPatternsQuery,
  type ListTransitionDaysQuery,
  type MarkDuplicateInput,
  type PatternDayRow,
  type PatternRow,
  type PeriodKind,
  type StoredPeriodKind,
  type PutAssignmentInput,
  type PutAssignmentResult,
  type PutDeclarationMappingInput,
  type PutHolidayRecognitionInput,
  type PutPatternDaysInput,
  type RequiredHoursQuery,
  type RequiredHoursResponse,
  type RosterHoursQuery,
  type RosterHoursResponse,
  type ShiftTypeRow,
  type SliceInput,
  type SpecialPeriodOverlapDetails,
  type SpecialPeriodRow,
  type SpecialPeriodScopeKind,
  type TransitionDayPreview,
  type TransitionDayRow,
  type TransitionDayRule,
  type UpdateCycleInput,
  type UpdateHolidayInput,
  type UpdatePatternInput,
  type UpdateShiftTypeInput,
  type UpdateSpecialPeriodInput,
  type VarianceQuery,
  type VarianceRow,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, keepPreviousWithin } from './query-plumbing'
import type { ListResponse } from './query-plumbing'
import type {
  AssignmentListTotals,
  PatternListTotals,
  SpecialPeriodListTotals,
  TransitionDayListTotals,
} from '@tajwal/contracts'

/**
 * Hooks over `operations/rostering` — shift types, cycles and the generator, patterns and
 * their days, dated assignment segments, the flip, holidays, special periods, the client's
 * declared roster and its variance, and the two read-only projections (spec §4 and §5;
 * R-1 … R-11, A-8).
 *
 * Same shape as `./rules.ts`, THE REFERENCE MODULE. Two conventions from there are
 * load-bearing enough to repeat here rather than only at the call sites:
 *
 *   **Money and decimal values stay STRINGS end to end.** The API sends "576.9230";
 *   nothing in this file (or a caller) runs `Number()` / `parseFloat()` over one (INV-5,
 *   CONVENTIONS §6). `special_period.adjust_value` and `billing_adjust_value` are the
 *   decimal strings here — `Hours` durations (INTEGER SECONDS, `{ seconds }`) are not
 *   money and stay plain numbers, exactly as `packages/contracts` types them.
 *
 *   **Every hook survives being called with NO `<QueryClientProvider>` above it.**
 *   `app/test/render.test.tsx` mounts all 81 screens bare, so a wired screen must not
 *   crash. `useAmbientClient()` comes from `./query-plumbing.ts` — an explicit
 *   client is passed as the second argument to `useQuery`/`useMutation`, and every query
 *   is gated on `enabled: hasProvider` so a bare mount fires no fetch.
 *
 * Three things this module additionally exists to hold down:
 *
 *   **PRD-INV-2.** `/required-hours`, `/roster-hours` and `/transition-days` are GET-ONLY
 *   BY CONSTRUCTION — there is no mutation hook for any of the three anywhere below, and
 *   no function in this file takes a `RequiredHoursResponse`/`RosterHoursResponse` as an
 *   argument. `app/test/r07-has-no-mutations.spec.ts` scans this file's source for exactly
 *   that. المطلوب and `roster_hours` are DIFFERENT QUANTITIES (see `useRequiredHours` and
 *   `useRosterHours` below) and the API answers each under a different key from a
 *   different endpoint — never derive one from the other client-side.
 *
 *   **The list envelope is `{ rows, total_row_count, totals }` EVERYWHERE** (CONVENTIONS
 *   §4, INV-9) — including the three projections above, which answer ONE ROW PER
 *   CONTRACT-AND-PERIOD inside that envelope, never a bare object. The one exception on
 *   this whole surface is `POST /patterns/{id}/slices`, which answers a BARE ARRAY
 *   (`PatternSliceController.slices` returns `Promise<PatternRow[]>`) — see
 *   `useSlicePattern` for why, and do not unwrap `.rows` off it.
 *
 *   **Neither projection response carries a name or a job number, and there is no
 *   id-batch read for persons on this surface.** Joining a projection row or an
 *   assignment to a person's display name is the wiring lane's job, against whatever
 *   `GET /persons` (out of this module) actually offers — this file does not invent a
 *   batch endpoint that does not exist.
 */

// ── shapes (CONVENTIONS §4 envelope; rows are the contracts' own row types) ──

export type { ListResponse }

/** Re-exported so a caller wiring a screen does not also have to import `@tajwal/contracts`. */
export {
  ADJUST_KINDS,
  BILLING_TREATMENTS,
  BOUNDARY_ROLES,
  DAY_KINDS,
  FLIP_SCOPE_KINDS,
  PERIOD_KINDS,
  SPECIAL_PERIOD_SCOPE_KINDS,
  TRANSITION_DAY_RULES,
}
export type {
  AdjustKind,
  AssignmentOverlapDetails,
  AssignmentRow,
  BillingTreatment,
  BoundaryRole,
  BreakdownEntry,
  CloseAssignmentInput,
  ConfirmFlipInput,
  CoverageExceptionDraft,
  CoverageExceptionPreview,
  CoverageExceptionRow,
  CreateCoverageExceptionInput,
  ProposeCoverageExceptionInput,
  CreateCycleInput,
  CreateHolidayCalendarInput,
  CreateHolidayInput,
  CreatePatternInput,
  CreateShiftTypeInput,
  CreateSpecialPeriodInput,
  CycleRow,
  CycleSegment,
  DayKind,
  DeclarationImportPreview,
  DeclarationRow,
  DuplicateCandidate,
  FlipEventRow,
  FlipHoursDelta,
  FlipPayImpact,
  FlipPreviewInput,
  FlipPreviewReport,
  FlipScopeKind,
  GenerateInput,
  GenerateSummary,
  GeneratedCyclePattern,
  HolidayCalendarRow,
  HolidayConfirmationInput,
  HolidayConfirmationResponse,
  HolidayImpact,
  HolidayImpactTier,
  HolidayRow,
  ImportDeclarationInput,
  ListAssignmentsQuery,
  ListFlipsQuery,
  ListPatternsQuery,
  ListTransitionDaysQuery,
  MarkDuplicateInput,
  PatternDayRow,
  PatternRow,
  PeriodKind,
  StoredPeriodKind,
  PutAssignmentInput,
  PutAssignmentResult,
  PutDeclarationMappingInput,
  PutHolidayRecognitionInput,
  PutPatternDaysInput,
  RequiredHoursQuery,
  RequiredHoursResponse,
  RosterHoursQuery,
  RosterHoursResponse,
  ShiftTypeRow,
  SliceInput,
  SpecialPeriodOverlapDetails,
  SpecialPeriodRow,
  SpecialPeriodScopeKind,
  TransitionDayPreview,
  // The union behind `TRANSITION_DAY_RULES`. Re-exported because two screens type a control's
  // value with it (R-2's rule picker, R-6's per-flip override) and a page reaching past this
  // module straight into `@tajwal/contracts` is the coupling this file exists to prevent —
  // CONVENTIONS §1's «one public surface» read on the app side. Found by `tsc -b`, which is
  // what `pnpm typecheck` runs; `tsc -p tsconfig.json --noEmit` cannot see it, because
  // `app/tsconfig.json` carries `"files": []` and exits 0 on anything.
  TransitionDayRule,
  TransitionDayRow,
  UpdateCycleInput,
  UpdateHolidayInput,
  UpdatePatternInput,
  UpdateShiftTypeInput,
  UpdateSpecialPeriodInput,
  VarianceQuery,
  VarianceRow,
}

/** `DayKind` → Arabic label — R-4/R-7's one shared map (their `DAY_KIND_TONE` twins
 *  stay page-local; tone maps never live in `src/api`). */
export const DAY_KIND_AR: Record<DayKind, string> = { work: 'عمل', rest: 'راحة', public_holiday: 'عطلة رسمية' }

/** One warning per (holiday, commercial contract) with no `client_holiday_recognition`
 *  row (`PgHolidayService.list`'s own `RecognitionWarning`, not exported by the contracts
 *  package). Riding on `GET /holidays`'s envelope — case B7's "warns about nobody who
 *  answered" is what this carries. */
export type HolidayRecognitionWarning = {
  code: 'HolidayRecognitionMissing'
  holiday_id: string
  date: string
  commercial_contract_id: string
  rule_kind: 'billing_recognition'
  resolved_recognised: boolean
  decision: 'DD-8'
}

export type ShiftTypeListParams = { site?: string; includeRetired?: boolean; page?: number; limit?: number }
export type CycleListParams = { site?: string; department?: string; page?: number; limit?: number }

/**
 * BR-14 in the type: `period` has no `?` because a bare code is not a key, and the API
 * refuses a period-less query with `422 PatternScopeRequired`.
 *
 * `period_kind` and `cycle` are CLIENT-SIDE ONLY. `listPatternsQuerySchema` filters on
 * `site`, `department`, `period`, `person` and `include_retired` and NOTHING ELSE — R-4's
 * yearly-plan list and R-2's "patterns generated from this cycle" both need one of these
 * two, and the server has neither today. Sending either on the query string would not
 * even 422: Zod silently strips unknown keys, so the request would look like it worked
 * and return every period-matching pattern regardless. `usePatterns` filters `rows` after
 * the fetch instead, and never puts either on the wire.
 */
export type PatternListParams = Omit<ListPatternsQuery, 'include_retired'> & {
  include_retired?: boolean
  period_kind?: PeriodKind
  cycle?: string
  page?: number
  limit?: number
}
export type PatternDuplicatesParams = { site?: string; period: string; page?: number; limit?: number }
export type PatternDaysParams = { from?: string; to?: string }
export type HolidayListParams = { id?: string; year?: number; calendarId?: string; page?: number; limit?: number }
export type SpecialPeriodListParams = {
  id?: string
  scopeRef?: string
  site?: string
  period?: string
  page?: number
  limit?: number
}
export type DeclarationListParams = {
  department?: string
  period?: string
  contract?: string
  page?: number
  limit?: number
}
export type AssignmentListParams = ListAssignmentsQuery & {
  page?: number
  limit?: number
}
export type FlipListParams = ListFlipsQuery & { page?: number; limit?: number }
export type CoverageExceptionListParams = Omit<ListCoverageExceptionsQuery, 'page' | 'limit'> & { page?: number; limit?: number }
export type TransitionDayListParams = ListTransitionDaysQuery & {
  rule?: TransitionDayRule
  page?: number
  limit?: number
}
export type RosterVarianceParams = VarianceQuery & { page?: number; limit?: number }

/**
 * `face` carries `.default('payroll')` in `requiredHoursQuerySchema`, which makes it a
 * REQUIRED key on the contracts package's own `RequiredHoursQuery` (the server's parsed,
 * post-default shape) — this widens it back to optional for a caller that wants the
 * server's own default rather than typing `'payroll'` at every call site.
 */
export type RequiredHoursParams = Omit<RequiredHoursQuery, 'face'> & { face?: RequiredHoursQuery['face'] }

// ── query keys ────────────────────────────────────────────────────────────

const KEYS = {
  shiftTypes: (params?: ShiftTypeListParams) => ['rostering', 'shift-types', 'list', params ?? {}] as const,
  shiftTypesAll: () => ['rostering', 'shift-types'] as const,
  shiftType: (id: string | undefined) => ['rostering', 'shift-types', 'detail', id] as const,

  cycles: (params?: CycleListParams) => ['rostering', 'cycles', 'list', params ?? {}] as const,
  cyclesAll: () => ['rostering', 'cycles'] as const,
  cycle: (id: string | undefined) => ['rostering', 'cycles', 'detail', id] as const,
  cycleGenerated: (id: string | undefined) => ['rostering', 'cycles', 'generated', id] as const,

  patterns: (params: PatternListParams) => ['rostering', 'patterns', 'list', params] as const,
  patternsAll: () => ['rostering', 'patterns'] as const,
  patternDuplicates: (params: PatternDuplicatesParams) =>
    ['rostering', 'patterns', 'duplicates', params] as const,
  pattern: (id: string | undefined) => ['rostering', 'patterns', 'detail', id] as const,
  patternDays: (id: string | undefined, params?: PatternDaysParams) =>
    ['rostering', 'patterns', 'days', id, params ?? {}] as const,

  assignments: (params?: AssignmentListParams) => ['rostering', 'assignments', 'list', params ?? {}] as const,
  assignmentsAll: () => ['rostering', 'assignments'] as const,

  flips: (params?: FlipListParams) => ['rostering', 'flips', 'list', params ?? {}] as const,
  flipsAll: () => ['rostering', 'flips'] as const,
  flip: (id: string | undefined) => ['rostering', 'flips', 'detail', id] as const,

  coverageExceptions: (params?: CoverageExceptionListParams) =>
    ['rostering', 'coverage-exceptions', 'list', params ?? {}] as const,
  coverageExceptionsAll: () => ['rostering', 'coverage-exceptions'] as const,
  coverageException: (id: string | undefined) => ['rostering', 'coverage-exceptions', 'detail', id] as const,

  holidayCalendars: (year: number | undefined) => ['rostering', 'holiday-calendars', 'list', year ?? null] as const,
  holidayCalendarsAll: () => ['rostering', 'holiday-calendars'] as const,

  holidays: (params?: HolidayListParams) => ['rostering', 'holidays', 'list', params ?? {}] as const,
  holidaysAll: () => ['rostering', 'holidays'] as const,
  holiday: (id: string | undefined) => ['rostering', 'holidays', 'detail', id] as const,
  /** Sits under `holidaysAll()` so the list/confirm/unconfirm invalidations already cover it. */
  holidayImpact: (id: string | undefined) => ['rostering', 'holidays', 'impact', id] as const,
  holidayDateImpact: (calendarId: string | undefined, dates: readonly string[]) =>
    ['rostering', 'holidays', 'impact', 'dates', calendarId ?? null, dates.join(',')] as const,

  specialPeriods: (params?: SpecialPeriodListParams) =>
    ['rostering', 'special-periods', 'list', params ?? {}] as const,
  specialPeriodsAll: () => ['rostering', 'special-periods'] as const,
  specialPeriod: (id: string | undefined) => ['rostering', 'special-periods', 'detail', id] as const,

  declarations: (params?: DeclarationListParams) =>
    ['rostering', 'client-roster-declarations', 'list', params ?? {}] as const,
  declarationsAll: () => ['rostering', 'client-roster-declarations'] as const,

  rosterVariance: (params: RosterVarianceParams) => ['rostering', 'roster-variance', 'list', params] as const,
  rosterVarianceAll: () => ['rostering', 'roster-variance'] as const,

  requiredHours: (params: RequiredHoursParams) => ['rostering', 'required-hours', 'list', params] as const,
  requiredHoursAll: () => ['rostering', 'required-hours'] as const,

  rosterHours: (params: RosterHoursQuery) => ['rostering', 'roster-hours', 'list', params] as const,
  rosterHoursAll: () => ['rostering', 'roster-hours'] as const,

  transitionDays: (params?: TransitionDayListParams) =>
    ['rostering', 'transition-days', 'list', params ?? {}] as const,
  transitionDaysAll: () => ['rostering', 'transition-days'] as const,
}

// ── shift types (R-1) ────────────────────────────────────────────────────

/**
 * `GET /shift-types` answers `window_start` / `window_end` / `handover_moment` as
 * `HH:MM:SS` (`ShiftTypeController`'s `::text` cast on a Postgres `time` column), while
 * `createShiftTypeSchema` — which IS `updateShiftTypeSchema` — accepts only `HH:MM`
 * (`timeString`, `packages/contracts/src/common.ts`). A row read straight off the list and
 * handed back to `useUpdateShiftType` unchanged therefore 422s on a field nobody touched.
 * Normalised HERE, on the way out of every read, so a `ShiftTypeRow` from this module
 * always already holds a value its own `PUT` will accept.
 */
function trimSeconds(value: string): string
function trimSeconds(value: string | null): string | null
function trimSeconds(value: string | null): string | null {
  return value === null ? null : value.slice(0, 5)
}

function normaliseShiftType(row: ShiftTypeRow): ShiftTypeRow {
  return {
    ...row,
    window_start: trimSeconds(row.window_start),
    window_end: trimSeconds(row.window_end),
    handover_moment: trimSeconds(row.handover_moment),
  }
}

export function useShiftTypes(params?: ShiftTypeListParams): UseQueryResult<ListResponse<ShiftTypeRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const page = paged ? params?.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params?.limit ?? 50 : OPTION_PAGE.limit
  const query = qs(
    { site: params?.site, include_retired: params?.includeRetired ? 'true' : undefined },
    { page, limit },
  )
  const result = useQuery<ListResponse<ShiftTypeRow>, ApiError>(
    {
      queryKey: KEYS.shiftTypes({ ...params, page, limit }),
      queryFn: async () => {
        const data = await api.get<ListResponse<ShiftTypeRow>>(`/shift-types${query}`)
        return { ...data, rows: data.rows.map(normaliseShiftType) }
      },
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useShiftType(id: string | undefined): UseQueryResult<ShiftTypeRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.shiftType(id),
      queryFn: async () => normaliseShiftType(await api.get<ShiftTypeRow>(`/shift-types/${id}`)),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

export function useCreateShiftType(): UseMutationResult<ShiftTypeRow, ApiError, CreateShiftTypeInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateShiftTypeInput) => api.post<ShiftTypeRow>('/shift-types', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.shiftTypesAll() })
      },
    },
    client,
  )
}

/** `PUT /shift-types/{id}` — a full-body replacement, like every other `PUT` in this package. */
export function useUpdateShiftType(): UseMutationResult<
  ShiftTypeRow,
  ApiError,
  { id: string; body: UpdateShiftTypeInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdateShiftTypeInput }) =>
        api.put<ShiftTypeRow>(`/shift-types/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.shiftTypesAll() })
      },
    },
    client,
  )
}

/** `POST /shift-types/{id}/retire` — archival, never a delete (INV-10). */
export function useRetireShiftType(): UseMutationResult<ShiftTypeRow, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<ShiftTypeRow>(`/shift-types/${id}/retire`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.shiftTypesAll() })
      },
    },
    client,
  )
}

/** `POST /shift-types/{id}/unretire` — the way back from `retire`, same permission. */
export function useUnretireShiftType(): UseMutationResult<ShiftTypeRow, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<ShiftTypeRow>(`/shift-types/${id}/unretire`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.shiftTypesAll() })
      },
    },
    client,
  )
}

// ── cycles and the generator (R-2) ───────────────────────────────────────

export function useCycles(params?: CycleListParams): UseQueryResult<ListResponse<CycleRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const page = paged ? params?.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params?.limit ?? 50 : OPTION_PAGE.limit
  const query = qs({ site: params?.site, department: params?.department }, { page, limit })
  const result = useQuery<ListResponse<CycleRow>, ApiError>(
    {
      queryKey: KEYS.cycles({ ...params, page, limit }),
      queryFn: () => api.get<ListResponse<CycleRow>>(`/cycles${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useCycle(id: string | undefined): UseQueryResult<CycleRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.cycle(id),
      queryFn: () => api.get<CycleRow>(`/cycles/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

export function useCreateCycle(): UseMutationResult<CycleRow, ApiError, CreateCycleInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateCycleInput) => api.post<CycleRow>('/cycles', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.cyclesAll() })
      },
    },
    client,
  )
}

export function useUpdateCycle(): UseMutationResult<CycleRow, ApiError, { id: string; body: UpdateCycleInput }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdateCycleInput }) =>
        api.put<CycleRow>(`/cycles/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.cyclesAll() })
        // PD-628: a saved edit re-derives the generated snapshots (R-3) and the roster of
        // every contract assigned to the cycle, outside locked months.
        void client.invalidateQueries({ queryKey: KEYS.patternsAll() })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

/**
 * `POST /cycles/{id}/generate` — CONVENTIONS §4's "no bulk change without a preview",
 * satisfied by the response BEING the preview: `GenerateSummary` carries the per-pattern,
 * per-month المطلوب the dialog shows before it closes, and `unchanged` says whether a
 * re-run of the same request found the plan already there. Generating creates or updates
 * `roster_pattern` rows, so every pattern query is invalidated on success.
 */
export function useGenerateCycle(): UseMutationResult<
  GenerateSummary,
  ApiError,
  { id: string; body: GenerateInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: GenerateInput }) =>
        api.post<GenerateSummary>(`/cycles/${id}/generate`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.patternsAll() })
        // R-2's «generated» state (count, last generation, the snapshot list).
        void client.invalidateQueries({ queryKey: KEYS.cyclesAll() })
        // The generated year's days feed straight into المطلوب and `roster_hours` for any
        // contract already assigned onto one of its patterns.
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

/** PD-628: `GET /cycles/{id}/generated-patterns` — the cycle's live generated snapshots (R-2). */
export function useCycleGeneratedPatterns(id: string | undefined): UseQueryResult<GeneratedCyclePattern[], ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.cycleGenerated(id),
      queryFn: () => api.get<GeneratedCyclePattern[]>(`/cycles/${id}/generated-patterns`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

// ── patterns and their days (R-3, R-4) ───────────────────────────────────

export function usePatterns(
  params: PatternListParams,
): UseQueryResult<ListResponse<PatternRow, PatternListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page = paged ? params.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params.limit ?? 50 : OPTION_PAGE.limit
  const query = qs({
    site: params.site,
    department: params.department,
    period: params.period,
    period_to: params.period_to,
    person: params.person,
    include_retired: params.include_retired ? 'true' : undefined,
  }, { page, limit })
  const result = useQuery<ListResponse<PatternRow, PatternListTotals>, ApiError>(
    {
      queryKey: KEYS.patterns({ ...params, page, limit }),
      queryFn: async () => {
        const data = await api.get<ListResponse<PatternRow, PatternListTotals>>(`/patterns${query}`)
        if (params.period_kind === undefined && params.cycle === undefined) return data
        const rows = data.rows.filter(
          (row) =>
            (params.period_kind === undefined || row.period_kind === params.period_kind) &&
            (params.cycle === undefined || row.generated_from_cycle_id === params.cycle),
        )
        return { ...data, rows, total_row_count: rows.length }
      },
      enabled: hasProvider && !!params.period,
      ...keepPreviousWithin(params.site, params.department, params.period, params.period_to, params.person),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * The patterns of ONE site across SEVERAL months — R-8's picker, where a window may span
 * months and `GET /patterns` answers one `period` at a time (BR-14). One request per month,
 * merged by id: a slice that crosses a month boundary is listed under both months.
 */
export function usePatternsForMonths(params: { site: string; months: readonly string[] }): {
  rows: PatternRow[]
  truncated: boolean
  isLoading: boolean
} {
  const { client, hasProvider } = useAmbientClient()
  const limit = 500
  const results = useQueries(
    {
      queries: params.months.map((period) => ({
        queryKey: KEYS.patterns({ site: params.site, period, page: 1, limit }),
        queryFn: () =>
          api.get<ListResponse<PatternRow, PatternListTotals>>(
            `/patterns${qs({ site: params.site, period }, { page: 1, limit })}`,
          ),
        enabled: hasProvider && !!params.site && !!period,
      })),
    },
    client,
  )
  const byId = new Map<string, PatternRow>()
  for (const result of results) for (const row of result.data?.rows ?? []) byId.set(row.id, row)
  return {
    rows: [...byId.values()],
    truncated: results.some((result) => truncatedOf(result.data)),
    isLoading: results.some((result) => result.isLoading),
  }
}

/** `GET /patterns/duplicates?site=&period=` — FR-ROS-9. `period` is required the same way
 *  it is on the list (`findDuplicateCandidates`, `dedup.ts`). */
export function usePatternDuplicates(
  params: PatternDuplicatesParams,
): UseQueryResult<ListResponse<DuplicateCandidate>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page = paged ? params.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params.limit ?? 50 : OPTION_PAGE.limit
  const query = qs({ site: params.site, period: params.period }, { page, limit })
  const result = useQuery<ListResponse<DuplicateCandidate>, ApiError>(
    {
      queryKey: KEYS.patternDuplicates({ ...params, page, limit }),
      queryFn: () => api.get<ListResponse<DuplicateCandidate>>(`/patterns/duplicates${query}`),
      enabled: hasProvider && !!params.period,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function usePattern(id: string | undefined): UseQueryResult<PatternRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.pattern(id),
      queryFn: async () => patternRowSchema.parse(await api.get<unknown>(`/patterns/${id}`)),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/** `GET /patterns/{id}/days?from=&to=` — half-open `[from, to)`, both optional. */
export function usePatternDays(
  id: string | undefined,
  params: PatternDaysParams = {},
): UseQueryResult<ListResponse<PatternDayRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ from: params.from, to: params.to })
  return useQuery(
    {
      queryKey: KEYS.patternDays(id, params),
      queryFn: async () => patternDaysResponseSchema.parse(await api.get<unknown>(`/patterns/${id}/days${query}`)),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

export function useCreatePattern(): UseMutationResult<PatternRow, ApiError, CreatePatternInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (body: CreatePatternInput) => patternRowSchema.parse(await api.post<unknown>('/patterns', body)),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.patternsAll() })
      },
    },
    client,
  )
}

export function useUpdatePattern(): UseMutationResult<
  PatternRow,
  ApiError,
  { id: string; body: UpdatePatternInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ id, body }: { id: string; body: UpdatePatternInput }) =>
        patternRowSchema.parse(await api.put<unknown>(`/patterns/${id}`, body)),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.patternsAll() })
      },
    },
    client,
  )
}

/** `PUT /patterns/{id}/days` — authored patterns only; a generated pattern's days answer
 *  `409 GeneratedPattern`. Rewriting a day's `day_kind`/`seconds` changes what its date
 *  contributes to المطلوب and `roster_hours` for any contract assigned onto it. */
export function usePutPatternDays(): UseMutationResult<
  ListResponse<PatternDayRow>,
  ApiError,
  { id: string; body: PutPatternDaysInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ id, body }: { id: string; body: PutPatternDaysInput }) =>
        patternDaysResponseSchema.parse(await api.put<unknown>(`/patterns/${id}/days`, body)),
      onSuccess: (_data, { id }) => {
        void client.invalidateQueries({ queryKey: KEYS.patternsAll() })
        // R-3 details requests a bounded month; invalidate every range for this pattern.
        void client.invalidateQueries({ queryKey: ['rostering', 'patterns', 'days', id] })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

/** `POST /patterns/{id}/mark-duplicate-of/{other}` — sets `dedup_of_pattern_id` and moves
 *  nothing else: no assignment is rewritten (FR-ROS-9). */
export function useMarkPatternDuplicate(): UseMutationResult<
  PatternRow,
  ApiError,
  { id: string; otherId: string; reason?: string | null }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, otherId, reason }: { id: string; otherId: string; reason?: string | null }) =>
        api.post<PatternRow>(`/patterns/${id}/mark-duplicate-of/${otherId}`, { reason: reason ?? null }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.patternsAll() })
      },
    },
    client,
  )
}

/**
 * `POST /patterns/{id}/slices` — the ONE write on this whole surface that answers a BARE
 * ARRAY (`PatternSliceController.slices` returns `Promise<PatternRow[]>`, not the
 * `{rows, total_row_count, totals}` envelope every read and every other write on this
 * module uses). A caller that unwraps `.rows` off this response gets `undefined`.
 */
export function useSlicePattern(): UseMutationResult<PatternRow[], ApiError, { id: string; body: SliceInput }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: SliceInput }) =>
        api.post<PatternRow[]>(`/patterns/${id}/slices`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.patternsAll() })
      },
    },
    client,
  )
}

// ── assignments (R-5) ────────────────────────────────────────────────────

export function useAssignments(
  params?: AssignmentListParams,
): UseQueryResult<ListResponse<AssignmentRow, AssignmentListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const page = paged ? params?.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params?.limit ?? 50 : OPTION_PAGE.limit
  const query = qs({
    contract: params?.contract,
    person: params?.person,
    department: params?.department,
    period: params?.period,
    pattern_code: params?.pattern_code,
    q: params?.q,
  }, { page, limit })
  const result = useQuery<ListResponse<AssignmentRow, AssignmentListTotals>, ApiError>(
    {
      queryKey: KEYS.assignments({ ...params, page, limit }),
      queryFn: () => api.get<ListResponse<AssignmentRow, AssignmentListTotals>>(`/assignments${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `PUT /assignments` — no id in the path: a `valid_from` inside a standing segment SPLITS
 * it (R-5's drag), and the result carries BOTH segments plus `outcome`. `409
 * AssignmentOverlap` on a colliding range, translated from the database's own `EXCLUDE`.
 */
export function usePutAssignment(): UseMutationResult<PutAssignmentResult, ApiError, PutAssignmentInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: PutAssignmentInput) => api.put<PutAssignmentResult>('/assignments', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.assignmentsAll() })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

/** `POST /assignments/{id}/close` — sets `valid_to` and keeps the row (INV-10). */
export function useCloseAssignment(): UseMutationResult<
  AssignmentRow,
  ApiError,
  { id: string; body: CloseAssignmentInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: CloseAssignmentInput }) =>
        api.post<AssignmentRow>(`/assignments/${id}/close`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.assignmentsAll() })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

// ── the flip (R-6) ────────────────────────────────────────────────────────

/**
 * `POST /flips?preview=true` and `POST /flips` are ONE ROUTE on the same verb —
 * `FlipController.post` dispatches on the `preview` query flag, because Nest routes on
 * path and verb and never on the query string. Two hooks here, one path: `usePreviewFlip`
 * always carries `?preview=true` and writes nothing (rolled back server-side in a scratch
 * connection), so it invalidates nothing; `useConfirmFlip` carries neither the flag nor
 * anything the preview already decided — just `{preview_id, reason}` — and it is the one
 * mutation on this whole surface that changes assignments, transition days AND both
 * projections in one step.
 *
 * Error codes worth knowing on the way back through `ApiError.code`: `409 BackdatedFlip`
 * (forward-only from today, Asia/Amman) on the preview, and `409 PreviewStale` — not
 * `StalePreview` — on a confirm whose inputs hash has moved since the preview was taken.
 */
export function usePreviewFlip(): UseMutationResult<FlipPreviewReport, ApiError, FlipPreviewInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (body: FlipPreviewInput) =>
        flipPreviewReportSchema.parse(await api.post<unknown>('/flips?preview=true', body)),
    },
    client,
  )
}

export function useConfirmFlip(): UseMutationResult<FlipEventRow, ApiError, ConfirmFlipInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: ConfirmFlipInput) => api.post<FlipEventRow>('/flips', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.flipsAll() })
        void client.invalidateQueries({ queryKey: KEYS.assignmentsAll() })
        void client.invalidateQueries({ queryKey: KEYS.transitionDaysAll() })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

export function useFlips(params?: FlipListParams): UseQueryResult<ListResponse<FlipEventRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const page = paged ? params?.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params?.limit ?? 50 : OPTION_PAGE.limit
  const query = qs(
    { scope_kind: params?.scope_kind, scope_ref: params?.scope_ref, period: params?.period },
    { page, limit },
  )
  const result = useQuery<ListResponse<FlipEventRow>, ApiError>(
    {
      queryKey: KEYS.flips({ ...params, page, limit }),
      queryFn: () => api.get<ListResponse<FlipEventRow>>(`/flips${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useFlip(id: string | undefined): UseQueryResult<FlipEventRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.flip(id),
      queryFn: () => api.get<FlipEventRow>(`/flips/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

// ── the temporary coverage exception (R-12) ─────────────────────────────────

/**
 * `POST /coverage-exceptions/propose` and `/preview` compute a before/after picture and
 * write nothing, so neither invalidates. `POST /coverage-exceptions` files a PENDING request
 * — the roster is untouched until a different user approves it — so it invalidates only
 * this module's own list. Approve and revoke are the two that change what the roster walk
 * reads for those dates (approval also reruns classification and reopens the touched
 * approved days), so they invalidate both projections, the variance, and every
 * attendance read (T-1 grid, T-4 person-month, …) under the `['attendance']` root.
 *
 * Refusals worth knowing through `ApiError.code`: `422 CoverageExceptionUnbalanced`,
 * `422 CoverageExceptionNotApplicable`, `409 CoverageExceptionTooOld`,
 * `409 CoverageExceptionOverlap`, `409 PeriodClosed`, `409 SegregationOfDuties` (the
 * approver is the requester).
 */
function invalidateCoverageExceptions(client: ReturnType<typeof useAmbientClient>['client']) {
  void client.invalidateQueries({ queryKey: KEYS.coverageExceptionsAll() })
}

function invalidateRosterReads(client: ReturnType<typeof useAmbientClient>['client']) {
  invalidateCoverageExceptions(client)
  void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
  void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
  void client.invalidateQueries({ queryKey: KEYS.rosterVarianceAll() })
  // `app/src/api/attendance.ts` keys every read under `['attendance', …]` (grid,
  // person-month, mismatch, roster-vs-actual) — the approval reclassifies those days.
  void client.invalidateQueries({ queryKey: ['attendance'] })
}

export function useCoverageExceptions(
  params?: CoverageExceptionListParams,
): UseQueryResult<ListResponse<CoverageExceptionRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const page = params?.page ?? 1
  const limit = params?.limit ?? 50
  const query = qs(
    { status: params?.status, contract: params?.contract, period: params?.period },
    { page, limit },
  )
  const result = useQuery<ListResponse<CoverageExceptionRow>, ApiError>(
    {
      queryKey: KEYS.coverageExceptions({ ...params, page, limit }),
      queryFn: () => api.get<ListResponse<CoverageExceptionRow>>(`/coverage-exceptions${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useCoverageException(id: string | undefined): UseQueryResult<CoverageExceptionRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.coverageException(id),
      queryFn: () => api.get<CoverageExceptionRow>(`/coverage-exceptions/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

export function useProposeCoverageException(): UseMutationResult<
  CoverageExceptionPreview,
  ApiError,
  ProposeCoverageExceptionInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: ProposeCoverageExceptionInput) =>
        api.post<CoverageExceptionPreview>('/coverage-exceptions/propose', body),
    },
    client,
  )
}

export function usePreviewCoverageException(): UseMutationResult<
  CoverageExceptionPreview,
  ApiError,
  CoverageExceptionDraft
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CoverageExceptionDraft) =>
        api.post<CoverageExceptionPreview>('/coverage-exceptions/preview', body),
    },
    client,
  )
}

export function useCreateCoverageException(): UseMutationResult<
  CoverageExceptionRow,
  ApiError,
  CreateCoverageExceptionInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateCoverageExceptionInput) => api.post<CoverageExceptionRow>('/coverage-exceptions', body),
      onSuccess: () => invalidateCoverageExceptions(client),
    },
    client,
  )
}

export function useApproveCoverageException(): UseMutationResult<
  CoverageExceptionRow,
  ApiError,
  { id: string; note: string | null }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, note }: { id: string; note: string | null }) =>
        api.post<CoverageExceptionRow>(`/coverage-exceptions/${id}/approve`, { note }),
      onSuccess: () => invalidateRosterReads(client),
    },
    client,
  )
}

export function useRejectCoverageException(): UseMutationResult<
  CoverageExceptionRow,
  ApiError,
  { id: string; reason: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, reason }: { id: string; reason: string }) =>
        api.post<CoverageExceptionRow>(`/coverage-exceptions/${id}/reject`, { reason }),
      onSuccess: () => invalidateCoverageExceptions(client),
    },
    client,
  )
}

export function useRevokeCoverageException(): UseMutationResult<
  CoverageExceptionRow,
  ApiError,
  { id: string; reason: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, reason }: { id: string; reason: string }) =>
        api.post<CoverageExceptionRow>(`/coverage-exceptions/${id}/revoke`, { reason }),
      onSuccess: () => invalidateRosterReads(client),
    },
    client,
  )
}

export function useCancelCoverageException(): UseMutationResult<CoverageExceptionRow, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<CoverageExceptionRow>(`/coverage-exceptions/${id}/cancel`, {}),
      onSuccess: () => invalidateCoverageExceptions(client),
    },
    client,
  )
}

// ── holidays (A-8) ────────────────────────────────────────────────────────

export function useHolidayCalendars(year?: number): UseQueryResult<ListResponse<HolidayCalendarRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const page = { page: 1, limit: 500 }
  const query = qs({ year: year === undefined ? undefined : String(year) }, page)
  const result = useQuery<ListResponse<HolidayCalendarRow>, ApiError>(
    {
      queryKey: [...KEYS.holidayCalendars(year), page],
      queryFn: () => api.get<ListResponse<HolidayCalendarRow>>(`/holiday-calendars${query}`),
      enabled: hasProvider,
      placeholderData: (previous) => previous,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useCreateHolidayCalendar(): UseMutationResult<
  HolidayCalendarRow,
  ApiError,
  CreateHolidayCalendarInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateHolidayCalendarInput) => api.post<HolidayCalendarRow>('/holiday-calendars', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.holidayCalendarsAll() })
      },
    },
    client,
  )
}

/**
 * `GET /holidays?id=&year=&calendar_id=` — the envelope PLUS `warnings`
 * (`HolidayRecognitionWarning[]`), a field `HolidayController.list` widens onto the plain
 * list envelope for case B7's "warns about nobody who answered". Riding on THIS read
 * rather than a second endpoint because the warning is a property of the holidays being
 * shown, not of a separate resource.
 */
export function useHolidays(
  params?: HolidayListParams,
  options?: { enabled?: boolean },
): UseQueryResult<ListResponse<HolidayRow> & { warnings: HolidayRecognitionWarning[] }, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  // A-8's annual calendar is a bounded child projection. The page asks for it with
  // this sentinel so the main holiday register can stay paged without rendering only
  // the current page into the year grid; the sentinel is never sent to the API.
  const boundedCalendar = params?.calendarId === '__calendar_projection__'
  const paged = params?.page !== undefined || params?.limit !== undefined
  const request = {
    page: boundedCalendar ? OPTION_PAGE.page : paged ? params?.page ?? 1 : OPTION_PAGE.page,
    limit: boundedCalendar ? OPTION_PAGE.limit : paged ? params?.limit ?? 50 : OPTION_PAGE.limit,
  }
  const query = qs(
    {
      id: boundedCalendar ? undefined : params?.id,
      year: params?.year === undefined ? undefined : String(params.year),
      calendar_id: boundedCalendar ? undefined : params?.calendarId,
    },
    { page: request.page, limit: request.limit },
  )
  const result = useQuery<ListResponse<HolidayRow> & { warnings: HolidayRecognitionWarning[] }, ApiError>(
    {
      queryKey: [...KEYS.holidays(params), request],
      queryFn: () =>
        api.get<ListResponse<HolidayRow> & { warnings: HolidayRecognitionWarning[] }>(`/holidays${query}`),
      enabled: hasProvider && (options?.enabled ?? true),
      placeholderData: (previous) => previous,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useHoliday(id: string | undefined): UseQueryResult<HolidayRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.holiday(id),
      queryFn: () => api.get<HolidayRow>(`/holidays/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/** `POST /holidays` — PD-66: a holiday change touches `day_kind` and nothing else, on
 *  every pattern day it converts, which is why it also invalidates the two projections. */
export function useCreateHoliday(): UseMutationResult<HolidayRow, ApiError, CreateHolidayInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateHolidayInput) => api.post<HolidayRow>('/holidays', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.holidaysAll() })
        void client.invalidateQueries({ queryKey: KEYS.holidayCalendarsAll() })
        void client.invalidateQueries({ queryKey: KEYS.patternsAll() })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

export function useUpdateHoliday(): UseMutationResult<
  HolidayRow,
  ApiError,
  { id: string; body: UpdateHolidayInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdateHolidayInput }) =>
        api.put<HolidayRow>(`/holidays/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.holidaysAll() })
        void client.invalidateQueries({ queryKey: KEYS.patternsAll() })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

/** `PUT /holidays/{id}/recognition` — the A-8 matrix, one row per contract. Billing
 *  recognition, never `day_kind`, so only the billing face of المطلوب moves. */
export function useSetHolidayRecognition(): UseMutationResult<
  HolidayRow,
  ApiError,
  { id: string; body: PutHolidayRecognitionInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: PutHolidayRecognitionInput }) =>
        api.put<HolidayRow>(`/holidays/${id}/recognition`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.holidaysAll() })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
      },
    },
    client,
  )
}

/** `POST /holidays/{id}/archive` — PD-86: archival, never deletion (INV-10); reverts the
 *  same pattern days a create converted back to `work`. */
export function useArchiveHoliday(): UseMutationResult<HolidayRow, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<HolidayRow>(`/holidays/${id}/archive`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.holidaysAll() })
        void client.invalidateQueries({ queryKey: KEYS.holidayCalendarsAll() })
        void client.invalidateQueries({ queryKey: KEYS.patternsAll() })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

/**
 * `POST /holidays/{id}/unarchive` — the way back from archival, and the ONLY one:
 * `holiday_one_per_date` is not partial, so an archived date cannot be re-created. The
 * payroll effect returns with the row (the date's pattern days are re-converted), which is
 * why it invalidates exactly what `useArchiveHoliday` does. 409 `HolidayInPaidPayroll`
 * when the date's month has since been paid.
 */
export function useUnarchiveHoliday(): UseMutationResult<HolidayRow, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<HolidayRow>(`/holidays/${id}/unarchive`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.holidaysAll() })
        void client.invalidateQueries({ queryKey: KEYS.holidayCalendarsAll() })
        void client.invalidateQueries({ queryKey: KEYS.patternsAll() })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

/**
 * `GET /holidays/{id}/impact` — the warning A-8 shows before an unconfirm, an archive or an unarchive,
 * computed live over the WHOLE block of `{id}` (any member id selects its block). Nothing
 * is stored: the tier moves the moment a roster, a classification or a payslip does.
 * `staleTime: 0` because a dialog that reopens must re-ask rather than show a stale lock.
 */
export function useHolidayImpact(id: string | undefined): UseQueryResult<HolidayImpact, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.holidayImpact(id),
      queryFn: () => api.get<HolidayImpact>(`/holidays/${id}/impact`),
      enabled: hasProvider && !!id,
      staleTime: 0,
    },
    client,
  )
}

/**
 * `GET /holidays/impact?calendar_id=&dates=` — the impact of the dates a block WOULD occupy,
 * before any row exists. The new-holiday form asks it as it is typed, so a date inside PAID
 * payroll is refused on screen, for the whole block at once, before `POST /holidays`
 * refuses the first day with `HolidayInPaidPayroll`.
 */
export function useHolidayDateImpact(
  calendarId: string | undefined,
  dates: readonly string[],
): UseQueryResult<HolidayImpact, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ calendar_id: calendarId, dates: dates.length ? dates.join(',') : undefined })
  return useQuery(
    {
      queryKey: KEYS.holidayDateImpact(calendarId, dates),
      queryFn: () => api.get<HolidayImpact>(`/holidays/impact${query}`),
      enabled: hasProvider && !!calendarId && dates.length > 0,
      staleTime: 0,
    },
    client,
  )
}

/**
 * `POST /holidays/confirm` — the block-level confirmation act. Bulk-native: every id in
 * `holiday_ids` selects its WHOLE block, so the screen can send one id per selected block.
 * Confirmation touches no projection (`day_kind` is bound on create, not by confirming)
 * and is never refused, which is why nothing but the holiday reads is invalidated.
 */
export function useConfirmHolidays(): UseMutationResult<
  HolidayConfirmationResponse,
  ApiError,
  HolidayConfirmationInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: HolidayConfirmationInput) =>
        api.post<HolidayConfirmationResponse>('/holidays/confirm', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.holidaysAll() })
        void client.invalidateQueries({ queryKey: KEYS.holidayCalendarsAll() })
      },
    },
    client,
  )
}

/**
 * `POST /holidays/unconfirm` — the reverse act, refused with `409 HolidayInPaidPayroll`
 * (details = the block's `HolidayImpact`) when a block month is already paid. Same
 * invalidation surface as confirm: a governance flag, not a payroll input.
 */
export function useUnconfirmHolidays(): UseMutationResult<
  HolidayConfirmationResponse,
  ApiError,
  HolidayConfirmationInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: HolidayConfirmationInput) =>
        api.post<HolidayConfirmationResponse>('/holidays/unconfirm', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.holidaysAll() })
        void client.invalidateQueries({ queryKey: KEYS.holidayCalendarsAll() })
      },
    },
    client,
  )
}

// ── special periods (R-8) ────────────────────────────────────────────────

/** `GET /special-periods?id=&scope_ref=` — `PgSpecialPeriodService.list` filters on
 *  exactly these two; anything else on the query string is silently ignored server-side. */
export function useSpecialPeriods(
  params?: SpecialPeriodListParams,
): UseQueryResult<ListResponse<SpecialPeriodRow, SpecialPeriodListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const page = paged ? params?.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params?.limit ?? 50 : OPTION_PAGE.limit
  const query = qs(
    { id: params?.id, scope_ref: params?.scopeRef },
    { page, limit },
  )
  const result = useQuery<ListResponse<SpecialPeriodRow, SpecialPeriodListTotals>, ApiError>(
    {
      queryKey: KEYS.specialPeriods({ ...params, page, limit }),
      queryFn: () => api.get<ListResponse<SpecialPeriodRow, SpecialPeriodListTotals>>(`/special-periods${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useSpecialPeriod(id: string | undefined): UseQueryResult<SpecialPeriodRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.specialPeriod(id),
      queryFn: () => api.get<SpecialPeriodRow>(`/special-periods/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

export function useCreateSpecialPeriod(): UseMutationResult<SpecialPeriodRow, ApiError, CreateSpecialPeriodInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateSpecialPeriodInput) => api.post<SpecialPeriodRow>('/special-periods', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.specialPeriodsAll() })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

export function useUpdateSpecialPeriod(): UseMutationResult<
  SpecialPeriodRow,
  ApiError,
  { id: string; body: UpdateSpecialPeriodInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdateSpecialPeriodInput }) =>
        api.put<SpecialPeriodRow>(`/special-periods/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.specialPeriodsAll() })
        void client.invalidateQueries({ queryKey: KEYS.requiredHoursAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterHoursAll() })
      },
    },
    client,
  )
}

// ── the client's declared roster and its variance (R-9, R-10) ───────────

/**
 * `POST /client-roster-declarations/import[?confirm=true]` — CONVENTIONS §4's
 * preview-before-bulk law. The first call (`confirm: false`, the default here) always
 * PARSES and returns the diff plus the unmapped codes and WRITES NOTHING; a second call
 * with `confirm: true` is the one that writes, and only that call invalidates the list.
 * One hook with an explicit flag, matching how `r09.spec.tsx` drives the screen: the same
 * `body` posted twice, `confirm` the only thing that differs between the two calls.
 */
export function useImportDeclaration(): UseMutationResult<
  DeclarationImportPreview,
  ApiError,
  { body: ImportDeclarationInput; confirm: boolean }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ body, confirm }: { body: ImportDeclarationInput; confirm: boolean }) =>
        api.post<DeclarationImportPreview>(
          `/client-roster-declarations/import${confirm ? '?confirm=true' : ''}`,
          body,
        ),
      onSuccess: (_preview, { confirm }) => {
        if (!confirm) return
        void client.invalidateQueries({ queryKey: KEYS.declarationsAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterVarianceAll() })
      },
    },
    client,
  )
}

export function useDeclarations(
  params?: DeclarationListParams,
  options: { enabled?: boolean } = {},
): UseQueryResult<ListResponse<DeclarationRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const page = paged ? params?.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params?.limit ?? 50 : OPTION_PAGE.limit
  const query = qs({
    department: params?.department,
    period: params?.period,
    contract: params?.contract,
  }, { page, limit })
  const result = useQuery<ListResponse<DeclarationRow>, ApiError>(
    {
      queryKey: KEYS.declarations({ ...params, page, limit }),
      queryFn: () => api.get<ListResponse<DeclarationRow>>(`/client-roster-declarations${query}`),
      enabled: hasProvider && (options.enabled ?? true),
      ...keepPreviousWithin(params?.department, params?.contract),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/** `PUT /client-roster-declarations/{id}/mapping` — الترجمة سياسة (س62): mapped by a
 *  human, through this route alone. */
export function useSetDeclarationMapping(): UseMutationResult<
  DeclarationRow,
  ApiError,
  { id: string; body: PutDeclarationMappingInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: PutDeclarationMappingInput }) =>
        api.put<DeclarationRow>(`/client-roster-declarations/${id}/mapping`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.declarationsAll() })
        void client.invalidateQueries({ queryKey: KEYS.rosterVarianceAll() })
      },
    },
    client,
  )
}

/** `GET /roster-variance?period=&client=&site=&department=&contract=` — heads and SECONDS, no
 *  `priced` field (phase 7). `period` is mandatory; the server 422s without it. */
export function useRosterVariance(
  params: RosterVarianceParams,
  options: { enabled?: boolean } = {},
): UseQueryResult<ListResponse<VarianceRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page = paged ? params.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params.limit ?? 50 : OPTION_PAGE.limit
  const query = qs({
    period: params.period,
    client: params.client,
    site: params.site,
    department: params.department,
    contract: params.contract,
  }, { page, limit })
  const result = useQuery<ListResponse<VarianceRow>, ApiError>(
    {
      queryKey: KEYS.rosterVariance({ ...params, page, limit }),
      queryFn: () => api.get<ListResponse<VarianceRow>>(`/roster-variance${query}`),
      enabled: hasProvider && !!params.period && (options.enabled ?? true),
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the two projections and transition days (R-7, R-11) — GET ONLY ──────
//
// PRD-INV-2. Nothing below this line accepts a `RequiredHoursResponse` or a
// `RosterHoursResponse` as a parameter, and no mutation hook anywhere in this file is
// named for either quantity or for transition days — `app/test/r07-has-no-mutations.spec.ts`
// scans this file's source for exactly that tripwire. المطلوب and `roster_hours` are
// DIFFERENT QUANTITIES (`RequiredHours`/`RosterHours`, `packages/contracts/src/rostering/
// hours.ts`): one excludes public holidays and carries the PH-adjacent absence reduction,
// the other includes them and carries neither, and the API answers each under its own key
// from its own endpoint. Both answer the LIST ENVELOPE, one row per (employment contract,
// period) — never a bare object, and never one row per day: the per-day trace is each
// row's own `breakdown`.

/** `GET /required-hours?person=&contract=&department=&site=&client=&period=&face=` — المطلوب. `face`
 *  defaults to `payroll` server-side when omitted. */
export function useRequiredHours(
  params: RequiredHoursParams,
): UseQueryResult<ListResponse<RequiredHoursResponse>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({
    person: params.person,
    contract: params.contract,
    department: params.department,
    site: params.site,
    client: params.client,
    period: params.period,
    face: params.face,
  })
  return useQuery(
    {
      queryKey: KEYS.requiredHours(params),
      queryFn: () => api.get<ListResponse<RequiredHoursResponse>>(`/required-hours${query}`),
      enabled: hasProvider && !!params.period,
    },
    client,
  )
}

/**
 * `GET /roster-hours?person=&contract=&department=&site=&client=&period=` — what the PATTERN demanded,
 * public-holiday-inclusive, no absence concession (BR-6a). `rosterHoursQuerySchema` has NO
 * `face` field, and Zod silently strips unknown query keys rather than refusing them — so
 * this hook offers no `face` argument at all, to keep a caller from believing one exists.
 */
export function useRosterHours(
  params: RosterHoursQuery,
): UseQueryResult<ListResponse<RosterHoursResponse>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({
    person: params.person,
    contract: params.contract,
    department: params.department,
    site: params.site,
    client: params.client,
    period: params.period,
  })
  return useQuery(
    {
      queryKey: KEYS.rosterHours(params),
      queryFn: () => api.get<ListResponse<RosterHoursResponse>>(`/roster-hours${query}`),
      enabled: hasProvider && !!params.period,
    },
    client,
  )
}

/** `GET /transition-days?contract=&department=&period=` — generated by the flip alone,
 *  read-only, and there is no endpoint that writes one (R-11). */
export function useTransitionDays(
  params?: TransitionDayListParams,
): UseQueryResult<ListResponse<TransitionDayRow, TransitionDayListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const page = paged ? params?.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params?.limit ?? 50 : OPTION_PAGE.limit
  const query = qs({
    contract: params?.contract,
    department: params?.department,
    period: params?.period,
  }, { page, limit })
  const result = useQuery<ListResponse<TransitionDayRow, TransitionDayListTotals>, ApiError>(
    {
      queryKey: KEYS.transitionDays({ ...params, page, limit }),
      queryFn: () => api.get<ListResponse<TransitionDayRow, TransitionDayListTotals>>(`/transition-days${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}
