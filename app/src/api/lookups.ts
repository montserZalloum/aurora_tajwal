import { useContext } from 'react'
import {
  QueryClient,
  QueryClientContext,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import { LOOKUP_KINDS } from '@tajwal/contracts'
import type {
  CreateGradeInput,
  CreateJobTitleGradeRateInput,
  CreateJobTitleInput,
  GradeRow,
  JobTitleGradeRateRow,
  JobTitleRow,
  PayRateKind,
  UpdateJobTitleInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over `kernel/lookups` (spec §1.4, §4 and §5's A-5/A-6 bullets) — the six A-6
 * lookup tables, the job titles and grades under them, and the effective-dated DEFAULT
 * rates A-5's matrix reads.
 *
 * The shape is `api/rules.ts`'s, deliberately and to the letter, including the
 * `useAmbientClient` escape hatch: `app/test/render.test.tsx` mounts all 81 screens with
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

// ── the provider-less render-smoke-test escape hatch ────────────────────────

/**
 * A private, otherwise-inert `QueryClient`. `useQuery`/`useMutation` take an explicit
 * client as their SECOND argument in TanStack Query v5, which bypasses `useContext`
 * entirely — so a hook below always has a client to call, provider or no provider. When a
 * real one is mounted (the app's `main.tsx`, or a spec's own wrapper) that is what gets
 * used and invalidation works normally; this fallback is reached only in
 * `render.test.tsx`'s bare mount, where `enabled: hasProvider` additionally keeps every
 * query from firing a real `fetch`.
 */
const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

// ── shapes (CONVENTIONS §4 envelope; snake_case, straight off the controllers) ─

export type ListResponse<T> = { rows: T[]; total_row_count: number; totals: Record<string, unknown> }

export type LookupKind = (typeof LOOKUP_KINDS)[number]

export { LOOKUP_KINDS }

/** What every lookup read row carries beyond its own columns (`lookupRowMetaSchema`). */
export type LookupRowMeta = {
  id: string
  code: string
  name_ar: string
  /** An ISO-8601 instant, `null` while the row is live. INV-10: archived, never deleted. */
  archived_at: string | null
  /** Live rows pointing at this one, counted server-side over the reference registry. */
  usage_count: number
}

export type NationalityRow = LookupRowMeta & { name_en: string | null }
export type ContractTypeRow = LookupRowMeta & { name_en: string | null }
export type BankRow = LookupRowMeta & { name_en: string | null; swift: string | null }

/**
 * PD-47 / migration `0109_allowance_type_deduction.sql` added `deduction` as the fourth
 * member: five of the customer's ten rows are استقطاعات (social security, the advance
 * instalment, absence, an administrative deduction, health insurance) and 0102's closed
 * CHECK had no home for half of the catalogue.
 *
 * `packages/contracts`' own `ALLOWANCE_TYPE_KINDS` still lists three — the migration
 * landed, the Zod enum did not follow — so this union is written out here rather than
 * imported. That gap is the API's to close; importing the stale enum would make A-6
 * unable to name half of what the server sends it.
 */
export type AllowanceTypeKind = 'allowance' | 'reimbursement' | 'bonus' | 'deduction'

export type AllowanceTypeRow = LookupRowMeta & {
  kind: AllowanceTypeKind
  /** Whether the amount enters the income-tax base. */
  taxable: boolean
  /** Whether a partial month earns a partial amount; a lump-sum bonus does not. */
  prorated: boolean
}

/** `+1` adds to the settlement, `-1` deducts — a signed int, never a boolean. */
export type SettlementSign = 1 | -1
export type SettlementCategoryRow = LookupRowMeta & { sign: SettlementSign }
export type NonLaborKindRow = LookupRowMeta

/** Segment → the exact row that segment serves. */
export type LookupRowByKind = {
  nationalities: NationalityRow
  'contract-types': ContractTypeRow
  banks: BankRow
  'allowance-types': AllowanceTypeRow
  'settlement-categories': SettlementCategoryRow
  'non-labor-kinds': NonLaborKindRow
}

/**
 * The widest lookup row: the shared meta plus every kind's own columns, each OPTIONAL.
 *
 * A-6 renders one table over a kind chosen at runtime, so it cannot narrow a six-way
 * union at every cell; and a field the server did not send is an ABSENT key, not `null`
 * (spec §4's projection filtering — PD-26), which is exactly what `?:` says and what a
 * renderer has to survive without printing "undefined".
 */
export type LookupRow = LookupRowMeta & {
  name_en?: string | null
  swift?: string | null
  kind?: AllowanceTypeKind
  taxable?: boolean
  prorated?: boolean
  sign?: SettlementSign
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
 * `POST /lookups/{kind}/{id}/archive`. The reason is OPTIONAL — §5.8 does not list a
 * lookup archive among the sensitive actions, and `archiveLookupSchema` is
 * `{reason: reasonText.nullable().default(null)}` — but it is recorded when given: "who
 * retired «موسمي» and why" is the question asked six months later, not six minutes later.
 * A blank reason crosses the wire as `null`, never as an empty string the audit trail keeps.
 */
export type ArchiveLookupInput = { reason: string | null }

export type { GradeRow, JobTitleGradeRateRow, JobTitleRow, PayRateKind }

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

export type LookupListParams = { includeArchived?: boolean; q?: string }
export type JobTitleListParams = { includeArchived?: boolean; billingOnly?: boolean; q?: string }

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

/** `?a=1&b=true`, or `''` — a `false`/blank parameter is OMITTED, never sent as `false`. */
function qs(params: Record<string, string | boolean | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === false || value === '') continue
    search.set(key, value === true ? 'true' : value)
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

// ── the six lookups (spec §4, `GET|POST|PUT /lookups/{kind}[/{id}]`) ────────

/**
 * `GET /lookups/{kind}` — one hook for all six segments (spec §5's A-6 bullet: *one
 * `SideTabs` entry per lookup → `useLookup(kind)`*), because the six differ by three or
 * four columns and share every rule that matters. A seventh lookup is a row in
 * `LOOKUP_KINDS`, not a seventh hook.
 *
 * Archived rows are EXCLUDED unless `includeArchived` is set (PD-43): the default list is
 * the set of values a form may still offer, and a screen that keeps offering a bank nobody
 * may be paid through is the screen that created the problem archiving exists to solve.
 */
export function useLookup(
  kind: LookupKind,
  params?: LookupListParams,
): UseQueryResult<ListResponse<LookupRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ include_archived: params?.includeArchived, q: params?.q })
  return useQuery(
    {
      queryKey: KEYS.lookup(kind, params),
      queryFn: () => api.get<ListResponse<LookupRow>>(`/lookups/${kind}${query}`),
      enabled: hasProvider,
    },
    client,
  )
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
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, reason }: { id: string; reason: string | null }) =>
        api.post<LookupRow>(`/lookups/${kind}/${id}/archive`, { reason } satisfies ArchiveLookupInput),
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
): UseQueryResult<ListResponse<JobTitleRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({
    q: params?.q,
    include_archived: params?.includeArchived,
    billing_only: params?.billingOnly,
  })
  return useQuery(
    {
      queryKey: KEYS.jobTitles(params),
      queryFn: () => api.get<ListResponse<JobTitleRow>>(`/job-titles${query}`),
      enabled: hasProvider,
    },
    client,
  )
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
): UseQueryResult<ListResponse<GradeRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ include_archived: params?.includeArchived, q: params?.q })
  return useQuery(
    {
      queryKey: [...KEYS.grades(jobTitleId), params ?? {}],
      queryFn: () => api.get<ListResponse<GradeRow>>(`/job-titles/${jobTitleId}/grades${query}`),
      enabled: hasProvider && !!jobTitleId,
    },
    client,
  )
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
): UseQueryResult<ListResponse<JobTitleGradeRateRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ as_of: asOf })
  return useQuery(
    {
      queryKey: KEYS.rates(jobTitleId, asOf),
      queryFn: () =>
        api.get<ListResponse<JobTitleGradeRateRow>>(`/job-titles/${jobTitleId}/rates${query}`),
      enabled: hasProvider && !!jobTitleId,
    },
    client,
  )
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
