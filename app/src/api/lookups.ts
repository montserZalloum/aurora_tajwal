import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import { LOOKUP_KINDS } from '@tajwal/contracts'
import type {
  AllowanceTypeKind,
  AllowanceTypeRow,
  ArchiveLookupInput,
  BankRow,
  ContractTypeRow,
  ExchangeHouseRow,
  CreateGradeInput,
  CreateJobTitleGradeRateInput,
  CreateJobTitleInput,
  GradeRow,
  JobTitleGradeRateRow,
  JobTitleRow,
  LookupListTotals,
  LookupKind,
  LookupRowMeta,
  NationalityRow,
  NonLaborKindRow,
  PayRateKind,
  ReasonListItemRow,
  SettlementCategoryRow,
  SettlementSign,
  UpdateJobTitleInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, type PageParams, keepPreviousWithin } from './query-plumbing'
import type { ListResponse } from './query-plumbing'

/**
 * Hooks over `kernel/lookups` (spec §1.4, §4 and §5's A-5/A-6 bullets) — the seven A-6
 * lookup tables, the job titles and grades under them, and the effective-dated DEFAULT
 * rates A-5's matrix reads.
 *
 * The shape is `api/rules.ts`'s, deliberately and to the letter, including the
 * `useAmbientClient` escape hatch (now in `./query-plumbing.ts`):
 * `app/test/render.test.tsx` mounts all 81 screens with
 * NO `<QueryClientProvider>` above them, so a hook that throws at render breaks the smoke
 * test for every screen at once.
 *
 * Three rules carry the rest:
 *
 *   **Money is a STRING end to end (INV-5).** `default_pay_rate` and
 *   `default_billing_rate` arrive as "48.0000" and leave as whatever the operator typed.
 *   Nothing in this file — or in a caller — runs `Number()` or `.toFixed()` over one; the
 *   scale a rate was declared at is part of what was agreed, and `48.000` is not `48.0000`.
 *
 *   **Archive replaces delete (INV-10).** There is no `delete` hook below and there never
 *   will be one: `archive()` sets `archived_at` and KEEPS the row, so every historical
 *   reference still resolves and only the NEXT one is blocked. The default list is the set
 *   of values a form may still OFFER, which is why `includeArchived` is opt-in per query
 *   (PD-43) rather than the default.
 *
 *   **A rate is a succession, never an edit.** `POST /job-titles/{id}/rates` closes the row
 *   that was open on the new `valid_from` and opens a successor from it — 0102's exclusion
 *   constraint on `(job_title_id, grade_id, daterange)` refuses an overlap outright — so
 *   the mutation invalidates the rate queries rather than splicing its own response in: a
 *   screen that only knows about the row it just added still shows the predecessor as open.
 */

// ── shapes (CONVENTIONS §4 envelope; snake_case, straight off the controllers) ─

export type { ListResponse }

export type {
  AllowanceTypeKind,
  AllowanceTypeRow,
  ArchiveLookupInput,
  BankRow,
  ContractTypeRow,
  ExchangeHouseRow,
  GradeRow,
  JobTitleGradeRateRow,
  JobTitleRow,
  LookupKind,
  LookupRowMeta,
  NationalityRow,
  NonLaborKindRow,
  PayRateKind,
  ReasonListItemRow,
  SettlementCategoryRow,
  SettlementSign,
  UpdateJobTitleInput,
}

export { LOOKUP_KINDS }

/**
 * The widest lookup row: the contract's shared meta (`lookupRowMetaSchema` — id,
 * archived_at, usage_count) plus the code and Arabic name every kind carries, plus
 * every kind's own columns, each OPTIONAL. The per-kind rows (`NationalityRow`,
 * `BankRow`, …) are the contract's own; this one exists because A-6 renders one table
 * over a kind chosen at runtime, so it cannot narrow a six-way union at every cell;
 * and a field the server did not send is an ABSENT key, not `null` (spec §4's
 * projection filtering — PD-26), which is exactly what `?:` says and what a renderer
 * has to survive without printing "undefined".
 */
export type LookupRow = LookupRowMeta & {
  code: string
  name_ar: string
  name_en?: string | null
  swift?: string | null
  kind?: AllowanceTypeKind
  taxable?: boolean
  prorated?: boolean
  sign?: SettlementSign
}

/** Segment → the exact row that segment serves. */
export type LookupRowByKind = {
  nationalities: NationalityRow
  'contract-types': ContractTypeRow
  banks: BankRow
  'exchange-houses': ExchangeHouseRow
  'allowance-types': AllowanceTypeRow
  'settlement-categories': SettlementCategoryRow
  'non-labor-kinds': NonLaborKindRow
  'ss-reasons': ReasonListItemRow
  'advance-reasons': ReasonListItemRow
}

/**
 * The `POST` body, widened the same way. The CALLER builds the object for its kind and
 * sends nothing else — `allowance_type` has no `swift` column and `bank` has no
 * `taxable`, and a field the API has no column for is dropped silently, which is how an
 * operator types a value, watches it be accepted, and finds it was never stored.
 */
export type LookupCreateInput = {
  code: string
  name_ar: string
  name_en?: string | null
  swift?: string | null
  kind?: AllowanceTypeKind
  taxable?: boolean
  prorated?: boolean
  sign?: SettlementSign
}

/** `code` is absent from all six UPDATE schemas on purpose — see `archiveLookupSchema`'s note. */
export type LookupUpdateInput = Omit<LookupCreateInput, 'code'>

/**
 * `POST /job-titles/{id}/rates` — `DefaultRateSuccession` (`kernel/lookups/index.ts`).
 * Both rows come back because the PAIR is the assertion: a rate change that shows as one
 * row with a new number in it has destroyed the answer to "what were we paying in March?".
 */
export type DefaultRateSuccession = {
  /** `null` on the first rate ever set for this (title, grade). */
  predecessor: JobTitleGradeRateRow | null
  successor: JobTitleGradeRateRow
}

// ── query keys ────────────────────────────────────────────────────────────

export type LookupListParams = { page?: number; limit?: number; includeArchived?: boolean; q?: string }
export type JobTitleListParams = {
  page?: number
  limit?: number
  includeArchived?: boolean
  billingOnly?: boolean
  q?: string
}

const KEYS = {
  lookup: (kind: LookupKind, params?: LookupListParams) =>
    ['lookups', kind, 'list', params ?? {}] as const,
  jobTitles: (params?: JobTitleListParams) => ['job-titles', 'list', params ?? {}] as const,
  jobTitle: (id: string | undefined) => ['job-titles', 'detail', id] as const,
  grades: (id: string | undefined) => ['job-titles', id, 'grades'] as const,
  /** `as_of` is part of the key: the same title on two dates is two different answers. */
  rates: (id: string | undefined, asOf: string | undefined) =>
    ['job-titles', id, 'rates', asOf ?? 'history'] as const,
}

// ── the lookups (spec §4, `GET|POST|PUT /lookups/{kind}[/{id}]`) ───────────

/**
 * `GET /lookups/{kind}` — one hook for every segment (spec §5's A-6 bullet: *one
 * `SideTabs` entry per lookup → `useLookup(kind)`*), because they differ by three or
 * four columns and share every rule that matters. An eighth lookup is a row in
 * `LOOKUP_KINDS`, not an eighth hook — `exchange-houses` (0611) needed no hook at all.
 *
 * Called without `page`/`limit` it asks for `OPTION_PAGE`, which is what a form wants: a
 * picker reads the catalogue, not a page of it. E-2's bank and exchange-house selects are
 * exactly that caller.
 *
 * Archived rows are EXCLUDED unless `includeArchived` is set (PD-43): the default list is
 * the set of values a form may still offer, and a screen that keeps offering a bank nobody
 * may be paid through is the screen that created the problem archiving exists to solve.
 */
export function useLookup(
  kind: LookupKind,
  params?: LookupListParams,
): UseQueryResult<ListResponse<LookupRow, LookupListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const page: PageParams = paged
    ? { page: params?.page ?? 1, limit: params?.limit ?? 50 }
    : OPTION_PAGE
  const request = {
    page: page.page,
    limit: page.limit,
    includeArchived: params?.includeArchived,
    q: params?.q,
  }
  const query = useQuery<ListResponse<LookupRow, LookupListTotals>, ApiError>(
    {
      queryKey: KEYS.lookup(kind, request),
      queryFn: () => api.get<ListResponse<LookupRow, LookupListTotals>>(
        `/lookups/${kind}${qs({ include_archived: request.includeArchived, q: request.q }, page)}`,
      ),
      enabled: hasProvider,
      ...keepPreviousWithin(kind),
    },
    client,
  )
  return { ...query, truncated: truncatedOf(query.data) }
}

export function useCreateLookup(
  kind: LookupKind,
): UseMutationResult<LookupRow, ApiError, LookupCreateInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (input: LookupCreateInput) => api.post<LookupRow>(`/lookups/${kind}`, input),
      // The LIST is the source of truth (CONVENTIONS §6): invalidate rather than splice,
      // or the row on screen and the row on the server drift the moment anybody else adds one.
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['lookups', kind] })
      },
    },
    client,
  )
}

export function useUpdateLookup(
  kind: LookupKind,
): UseMutationResult<LookupRow, ApiError, { id: string; input: LookupUpdateInput }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, input }: { id: string; input: LookupUpdateInput }) =>
        api.put<LookupRow>(`/lookups/${kind}/${id}`, input),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['lookups', kind] })
      },
    },
    client,
  )
}

/**
 * `POST /lookups/{kind}/{id}/archive` — the only way a lookup value leaves a dropdown
 * (INV-10). There is no delete hook: no delete payload exists anywhere in
 * `packages/contracts/src/lookups.ts`, because a delete control on A-6 is an offer to
 * break last quarter's payment file.
 */
export function useArchiveLookup(
  kind: LookupKind,
): UseMutationResult<LookupRow, ApiError, { id: string; reason: string | null }> {
  return useLookupLifecycle(kind, 'archive')
}

/** `POST /lookups/{kind}/{id}/unarchive` — the way back (INV-10 cuts both ways). */
export function useUnarchiveLookup(
  kind: LookupKind,
): UseMutationResult<LookupRow, ApiError, { id: string; reason: string | null }> {
  return useLookupLifecycle(kind, 'unarchive')
}

function useLookupLifecycle(
  kind: LookupKind,
  verb: 'archive' | 'unarchive',
): UseMutationResult<LookupRow, ApiError, { id: string; reason: string | null }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, reason }: { id: string; reason: string | null }) =>
        // Two literal paths, not `/${verb}`: the wired-routes gate (api/test/gates/p1)
        // reads these templates statically and can only match a segment it can see.
        api.post<LookupRow>(
          verb === 'archive' ? `/lookups/${kind}/${id}/archive` : `/lookups/${kind}/${id}/unarchive`,
          { reason } satisfies ArchiveLookupInput,
        ),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['lookups', kind] })
      },
    },
    client,
  )
}

// ── job titles and grades (spec §4, `GET /job-titles`) ──────────────────────

/**
 * `GET /job-titles` — `q` is a SERVER-side filter (`job-title.service.ts`:
 * `code ILIKE $n OR name_ar ILIKE $n`) and has to stay one: a client that filters the page
 * it happens to be holding can only ever search what the last response contained, and it
 * cannot state a count for the rows it never received (INV-9).
 */
export function useJobTitles(
  params?: JobTitleListParams,
): UseQueryResult<ListResponse<JobTitleRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const page: PageParams = paged
    ? { page: params?.page ?? 1, limit: params?.limit ?? 50 }
    : OPTION_PAGE
  const request = {
    page: page.page,
    limit: page.limit,
    q: params?.q,
    includeArchived: params?.includeArchived,
    billingOnly: params?.billingOnly,
  }
  const query = qs(
    {
      q: request.q,
      include_archived: request.includeArchived,
      billing_only: request.billingOnly,
    },
    page,
  )
  const result = useQuery<ListResponse<JobTitleRow>, ApiError>(
    {
      queryKey: KEYS.jobTitles(request),
      queryFn: () => api.get<ListResponse<JobTitleRow>>(`/job-titles${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useJobTitle(id: string | undefined): UseQueryResult<JobTitleRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.jobTitle(id),
      queryFn: () => api.get<JobTitleRow>(`/job-titles/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/**
 * `GET /job-titles/{id}/grades` — grades are PER TITLE, never global: an LP welder at
 * 40/day and an HP welder at 80/day are one title at two grades, and the same letter means
 * different things under two titles. `headcount` is live contracts at that grade.
 */
export function useJobTitleGrades(
  jobTitleId: string | undefined,
  params?: LookupListParams,
): UseQueryResult<ListResponse<GradeRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const request = {
    page: paged ? params?.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params?.limit ?? 50 : OPTION_PAGE.limit,
    includeArchived: params?.includeArchived,
    q: params?.q,
  }
  const query = qs(
    { include_archived: request.includeArchived, q: request.q },
    request,
  )
  const result = useQuery<ListResponse<GradeRow>, ApiError>(
    {
      queryKey: [...KEYS.grades(jobTitleId), request],
      queryFn: () => api.get<ListResponse<GradeRow>>(`/job-titles/${jobTitleId}/grades${query}`),
      enabled: hasProvider && !!jobTitleId,
      ...keepPreviousWithin(jobTitleId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /job-titles/{id}/rates?as_of=` — A-5's matrix when `asOf` is given, the whole
 * effective-dated HISTORY when it is not (`PgDefaultRateService.list()`'s own behaviour).
 *
 * The as-of filter is the SERVER's: one `WHERE valid_from <= $2 AND (valid_to IS NULL OR
 * $2 < valid_to)`, the same predicate `prefill()` uses to choose a rate for a contract. A
 * screen that fetches the history and picks a row in the browser has written a second
 * implementation of the half-open bound, and the two disagree on exactly one day — the day
 * a successor opens, which is case A8's whole point.
 */
export function useTitleRates(
  jobTitleId: string | undefined,
  asOf?: string,
  params?: PageParams,
): UseQueryResult<ListResponse<JobTitleGradeRateRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const request = params ?? OPTION_PAGE
  const query = qs({ as_of: asOf }, request)
  const result = useQuery<ListResponse<JobTitleGradeRateRow>, ApiError>(
    {
      queryKey: [...KEYS.rates(jobTitleId, asOf), request],
      queryFn: () =>
        api.get<ListResponse<JobTitleGradeRateRow>>(`/job-titles/${jobTitleId}/rates${query}`),
      enabled: hasProvider && !!jobTitleId,
      ...keepPreviousWithin(jobTitleId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useCreateJobTitle(): UseMutationResult<JobTitleRow, ApiError, CreateJobTitleInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (input: CreateJobTitleInput) => api.post<JobTitleRow>('/job-titles', input),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['job-titles'] })
      },
    },
    client,
  )
}

/**
 * `PUT /job-titles/{id}` — `updateJobTitleSchema` omits `code`, and the service filters it
 * out of the update columns as well: the code is the stable handle the seeds, the
 * customer's own sheets and every export join on. A bad code is fixed by archiving the row
 * and creating its replacement, never by an edit here.
 */
export function useUpdateJobTitle(): UseMutationResult<
  JobTitleRow,
  ApiError,
  { id: string; input: UpdateJobTitleInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, input }: { id: string; input: UpdateJobTitleInput }) =>
        api.put<JobTitleRow>(`/job-titles/${id}`, input),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['job-titles'] })
      },
    },
    client,
  )
}

/** `{ id, reason }` — the reason is optional and crosses the wire as `null` when blank. */
export type ArchiveArgs = { id: string; reason: string | null }

/**
 * `POST /job-titles/{id}/archive` and `/unarchive` — INV-10 both ways: a title leaves the
 * dropdowns by archive, never by delete, and a kept row can be brought back. Both go
 * through `archiveLookupSchema`'s `{ reason }`, and both invalidate every `job-titles`
 * query, because the list, the detail card and the grade counts all read `archived_at`.
 */
function useTitleLifecycle(verb: 'archive' | 'unarchive'): UseMutationResult<JobTitleRow, ApiError, ArchiveArgs> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, reason }: ArchiveArgs) =>
        api.post<JobTitleRow>(
          verb === 'archive' ? `/job-titles/${id}/archive` : `/job-titles/${id}/unarchive`,
          { reason } satisfies ArchiveLookupInput,
        ),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['job-titles'] })
      },
    },
    client,
  )
}

export function useArchiveJobTitle(): UseMutationResult<JobTitleRow, ApiError, ArchiveArgs> {
  return useTitleLifecycle('archive')
}

export function useUnarchiveJobTitle(): UseMutationResult<JobTitleRow, ApiError, ArchiveArgs> {
  return useTitleLifecycle('unarchive')
}

/**
 * `POST /job-titles/{id}/grades/{gradeId}/archive` and `/unarchive` — the title is in the
 * path for the reason it is on `useCreateGrade`: a grade under another title is that
 * route's 404, not this one's write.
 */
function useGradeLifecycle(
  jobTitleId: string | undefined,
  verb: 'archive' | 'unarchive',
): UseMutationResult<GradeRow, ApiError, ArchiveArgs> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, reason }: ArchiveArgs) =>
        api.post<GradeRow>(
          verb === 'archive'
            ? `/job-titles/${jobTitleId}/grades/${id}/archive`
            : `/job-titles/${jobTitleId}/grades/${id}/unarchive`,
          { reason } satisfies ArchiveLookupInput,
        ),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['job-titles'] })
      },
    },
    client,
  )
}

export function useArchiveGrade(jobTitleId: string | undefined): UseMutationResult<GradeRow, ApiError, ArchiveArgs> {
  return useGradeLifecycle(jobTitleId, 'archive')
}

export function useUnarchiveGrade(jobTitleId: string | undefined): UseMutationResult<GradeRow, ApiError, ArchiveArgs> {
  return useGradeLifecycle(jobTitleId, 'unarchive')
}

/**
 * `POST /job-titles/{id}/grades` — the title comes from the PATH and is never a field in
 * the payload (`createGradeSchema` has no `job_title_id`, and the repository supplies it
 * from the route): a body that carries its own title id is a second, disagreeing answer to
 * which title this grade belongs to.
 */
export function useCreateGrade(
  jobTitleId: string | undefined,
): UseMutationResult<GradeRow, ApiError, CreateGradeInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (input: CreateGradeInput) =>
        api.post<GradeRow>(`/job-titles/${jobTitleId}/grades`, input),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['job-titles'] })
      },
    },
    client,
  )
}

/**
 * `POST /job-titles/{id}/rates` — a SUCCESSION, never an edit. `create()` closes the
 * predecessor as a side effect, so both queries for this title are invalidated and re-read
 * from the server; a screen that only knows about the row it just added still shows the
 * rate it replaced as open beside it.
 *
 * `default_pay_rate` is passed through as the STRING it was typed as. A rate serialised as
 * a JS number has already been through a float by the time the server sees it, and `52.5`
 * is not `52.5000`.
 */
export function useCreateTitleRate(
  jobTitleId: string | undefined,
): UseMutationResult<DefaultRateSuccession, ApiError, CreateJobTitleGradeRateInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (input: CreateJobTitleGradeRateInput) =>
        api.post<DefaultRateSuccession>(`/job-titles/${jobTitleId}/rates`, input),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['job-titles', jobTitleId, 'rates'] })
      },
    },
    client,
  )
}
