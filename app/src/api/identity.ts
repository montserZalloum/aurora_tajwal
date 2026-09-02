import { useContext } from 'react'
import {
  QueryClient,
  QueryClientContext,
  useMutation,
  useQueries,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  AttendanceType,
  CreateContractInput,
  DisbursementProfile,
  EmploymentContractRow,
  MaskablePersonField,
  MaskedMap,
  MergeCandidateRow,
  MergeCandidateStatus,
  MergeMatchSignal,
  MergePreviewResult,
  PersonDocument,
  PersonIdentifierRow,
  PersonListRow,
  PersonRow,
  PersonStatus,
  SiteRow,
  UnresolvedBadgeSighting,
  UpsertDisbursementProfileInput,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { api, ApiError } from './client'

/**
 * Hooks over `kernel/identity` — E-1 … E-6 (spec §4, §5). The shape is
 * `app/src/api/rules.ts`'s, the phase-0 reference module, including the two
 * conventions that are load-bearing enough to repeat:
 *
 *   Money, rates, scores and leave days stay STRINGS end to end. The API sends
 *   `"1.2500"` and `"0.9000"`; nothing here (or in a caller) may run `Number()` over
 *   one (INV-5, CONVENTIONS §6). `<Num>` renders a string without ever parsing it.
 *
 *   Every hook survives being called with NO `<QueryClientProvider>` above it.
 *   `app/test/render.test.tsx` mounts all 81 screens bare, so a wired screen must not
 *   crash that smoke test — see `useAmbientClient`.
 *
 * A third convention belongs to this module in particular. PD-26: a MASKED field
 * arrives as the literal `'•••'` with its key named in `_masked`; a HIDDEN field's key
 * is ABSENT and named nowhere. Neither is repaired here — no default, no `?? null`, no
 * coercion — because the projection is the server's answer and the client's only job is
 * to carry it to the pixel unchanged.
 */

// ── the provider-less render-smoke-test escape hatch (mirrors ./rules.ts) ────

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

// ── shapes (CONVENTIONS §4 envelope) ────────────────────────────────────────

export type ListResponse<T> = { rows: T[]; total_row_count: number; totals: Record<string, unknown> }

export type {
  AttendanceType,
  DisbursementProfile,
  EmploymentContractRow,
  MergeCandidateRow,
  MergeCandidateStatus,
  MergeMatchSignal,
  MergePreviewResult,
  PersonDocument,
  PersonIdentifierRow,
  PersonListRow,
  PersonRow,
  PersonStatus,
  SiteRow,
  UnresolvedBadgeSighting,
}

/** PD-26's sentinel. A masked value IS this string; it is never re-encoded. */
export const MASK = '•••'

/** True when the server masked this field for this caller (never a client decision). */
export function isMasked(value: unknown): boolean {
  return value === MASK
}

/**
 * A projected profile: `project()` adds `_masked` on the way out, per caller, so the
 * read type is widened exactly as far as the projector widens it.
 */
export type ProjectedDisbursement = DisbursementProfile & {
  _masked?: { iban?: true; wallet_phone?: true }
}

export type PersonMaskedMap = MaskedMap<MaskablePersonField>

/**
 * `warnings[]` on a contract write (`kernel/identity/index.ts`). ADVISORY, never a
 * refusal: a cross-site or cross-title overlap is legal (A2, A3) and the amber strip
 * exists so the reviewer knows which OTHER contract the server saw.
 */
export type ContractWarning = {
  code: 'overlap_same_site' | 'overlap_other_site'
  contract_id: string
  site_id: string
  message_ar: string
}

export type ContractWriteResult = { contract: EmploymentContractRow; warnings: ContractWarning[] }

/** `POST /contracts/{id}/amend` — close PLUS successor, out of one transaction (A8). */
export type ContractAmendResult = {
  closed: EmploymentContractRow
  successor: EmploymentContractRow
  warnings: ContractWarning[]
}

/** `POST /persons/merge` — `MergeResult`. `moved` is the JSONB the transaction wrote. */
export type MergeResult = {
  id: string
  survivor: PersonRow
  merged: PersonRow
  moved: Record<string, number>
}

/** `POST /persons/merge-candidates/scan` — what the scan DID, so an empty queue reads
 *  as «لا يوجد تطابق» rather than as a job that never ran. */
export type MergeScanReport = {
  scanned: number
  created: number
  updated: number
  rows: MergeCandidateRow[]
}

export type ReasonCodeRow = {
  id: string
  domain: string
  code: string
  name_ar: string
  name_en: string | null
  requires_note: boolean
  requires_approval: boolean
  created_at: string
  retired_at: string | null
}

// ── E-6's financial account (spec §4, §8) ───────────────────────────────────
//
// A REAL endpoint whose ledgers are empty for the whole of phase 1. Every member is
// the shape spec §4's row names, filled out from the phase-5 tables that will one day
// populate it; every decimal — days included — is a string, because INV-5 does not
// stop at the network boundary.

export type AccountListEnvelope<T> = {
  rows: T[]
  total_row_count: number
  totals: Record<string, string>
}

export type AdvanceStatus =
  | 'requested' | 'under_review' | 'approved' | 'disbursed' | 'completed' | 'rejected' | 'cancelled'

export type AdvanceRow = {
  id: string
  person_id: string
  status: AdvanceStatus
  requested_amount: string
  approved_amount: string
  voucher_no: string
  requested_at: string
  closed_at: string | null
  installment_count: number
  posted_installment_count: number
  outstanding_balance: string
}

export type InstallmentRow = {
  advance_id: string
  sequence: number
  due_period: string
  due_date: string
  amount: string
  /** POSTED, not due — BR-12. A scheduled deduction is not a recovered one (case H6). */
  posted: boolean
  posted_payslip_line_id: string | null
}

export type LedgerRow = {
  entry_date: string
  kind: 'advance_disbursed' | 'advance_installment_posted' | 'suspense_opened' | 'suspense_released'
  description_ar: string
  reference: string | null
  debit: string
  credit: string
  balance: string
}

export type LeaveBalanceRow = {
  leave_type_id: string
  leave_type_name_ar: string
  anchor_from: string
  anchor_to: string
  opening_days: string
  accrued_days: string
  taken_days: string
  adjusted_days: string
  available_days: string
}

export type CurrentAdvance = {
  id: string
  voucher_no: string
  status: AdvanceStatus
  requested_amount: string
  approved_amount: string
  requested_at: string
  outstanding_balance: string
  withheld_to_date: string
  vouchered_to_date: string
  /** FR-PAY-10's reconciliation, computed SERVER-side — a float subtraction in the
   *  browser is how a gap of 225 becomes 224.99999999999997 in front of an accountant. */
  undocumented_gap: string
  installments: AccountListEnvelope<InstallmentRow>
}

export type FinancialAccount = {
  person_id: string
  person_name_ar: string
  master_job_number: string
  /** The business date the balances are stated at (Asia/Amman). A balance without a
   *  date is not a balance. */
  as_of: string
  current_advance: CurrentAdvance | null
  advances: AccountListEnvelope<AdvanceRow>
  ledger: AccountListEnvelope<LedgerRow>
  leave: AccountListEnvelope<LeaveBalanceRow>
  suspense: {
    balance: string
    opened_at: string | null
    reason: string | null
    held: boolean
  }
  _masked?: { suspense_balance?: true }
  trace_id: string
}

// ── query keys ──────────────────────────────────────────────────────────────

export type PersonListParams = {
  q?: string
  site?: string
  attendance_type?: string
  status?: string
  tag?: string
}

const KEYS = {
  persons: (params: PersonListParams) => ['persons', 'list', params] as const,
  person: (id: string | undefined) => ['persons', 'detail', id] as const,
  byJobNumber: (n: string | undefined) => ['persons', 'by-job-number', n] as const,
  identifiers: (id: string | undefined) => ['persons', id, 'identifiers'] as const,
  contracts: (id: string | undefined, asOf: string | undefined) =>
    ['persons', id, 'contracts', asOf ?? 'today'] as const,
  disbursement: (id: string | undefined) => ['persons', id, 'disbursement'] as const,
  documents: (id: string | undefined) => ['persons', id, 'documents'] as const,
  financialAccount: (id: string | undefined) => ['persons', id, 'financial-account'] as const,
  sites: () => ['sites', 'list'] as const,
  reasonCodes: (domain: string | undefined) => ['reason-codes', domain ?? 'all'] as const,
  mergeCandidates: (status: string | undefined) => ['merge-candidates', status ?? 'all'] as const,
  unresolvedBadges: (siteId: string | undefined, status: string) =>
    ['unresolved-badges', siteId ?? 'all', status] as const,
}

function queryString(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') qs.set(key, value)
  }
  const text = qs.toString()
  return text ? `?${text}` : ''
}

// ── reads: the person register (E-1) ────────────────────────────────────────

/**
 * `GET /persons` — E-1's register. `q` is the SERVER's three-clause match (job number
 * by prefix, national id exactly, name by contains) and is never reproduced in the
 * browser: the national id is not a member of `PersonListRow` at all, so a client
 * filtering the rows it already holds could not answer the search box's own question
 * (INV-8, case A5).
 *
 * `include_drafts` is deliberately never sent. A person field onboarding created and
 * HR has not approved is not a member of the workforce this screen lists (FR-EMP-8);
 * the server excludes him and the client does not switch that off.
 */
export function usePersons(
  params: PersonListParams = {},
  options: { enabled?: boolean } = {},
): UseQueryResult<ListResponse<PersonListRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.persons(params),
      queryFn: () => api.get<ListResponse<PersonListRow>>(`/persons${queryString(params)}`),
      enabled: hasProvider && options.enabled !== false,
    },
    client,
  )
}

/**
 * `GET /persons/by-job-number/{n}` — E-1's F3 lookup, and the one endpoint that
 * FOLLOWS the merge redirect: a merged number is never a 404, because it is printed on
 * paper the client is still holding (FR-EMP-5). The answer carries `merged: true` to
 * say the lookup did not land where it was pointed.
 */
export function usePersonByJobNumber(
  jobNumber: string | undefined,
): UseQueryResult<PersonRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.byJobNumber(jobNumber),
      queryFn: () => api.get<PersonRow>(`/persons/by-job-number/${jobNumber}`),
      enabled: hasProvider && !!jobNumber,
    },
    client,
  )
}

/** `GET /persons/{id}` — audited (§2.7). One read per file opened, not one per tab. */
export function usePerson(id: string | undefined): UseQueryResult<PersonRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.person(id),
      queryFn: () => api.get<PersonRow>(`/persons/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/**
 * Several files at once — E-5's queue names two people per row and there is no batch
 * person endpoint, so each is its own audited read. `useQueries` rather than a hook in
 * a loop, which React forbids.
 */
export function usePersonFiles(ids: readonly string[]): Array<UseQueryResult<PersonRow, ApiError>> {
  const { client, hasProvider } = useAmbientClient()
  return useQueries(
    {
      queries: ids.map((id) => ({
        queryKey: KEYS.person(id),
        queryFn: () => api.get<PersonRow>(`/persons/${id}`),
        enabled: hasProvider && !!id,
      })),
    },
    client,
  ) as Array<UseQueryResult<PersonRow, ApiError>>
}

/**
 * `GET /persons/{id}/identifiers` — a BARE ARRAY, not an envelope
 * (`PersonController.listIdentifiers` returns `PersonIdentifierRow[]`). One row per
 * chain per PERIOD: the same digits on two devices are two rows, and collapsing them
 * is what makes last January's punches resolve to whoever holds the card today (A1).
 */
export function useIdentifiers(
  personId: string | undefined,
): UseQueryResult<PersonIdentifierRow[], ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.identifiers(personId),
      queryFn: () => api.get<PersonIdentifierRow[]>(`/persons/${personId}/identifiers`),
      enabled: hasProvider && !!personId,
    },
    client,
  )
}

/**
 * `GET /persons/{id}/contracts?as_of=` — every contract live on THAT date. The date is
 * always sent: leaving the server to assume today is right until somebody reopens May,
 * and then the screen cannot ask the question it exists to answer.
 */
export function useContracts(
  personId: string | undefined,
  asOf: string,
): UseQueryResult<ListResponse<EmploymentContractRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.contracts(personId, asOf),
      queryFn: () =>
        api.get<ListResponse<EmploymentContractRow>>(
          `/persons/${personId}/contracts${queryString({ as_of: asOf })}`,
        ),
      enabled: hasProvider && !!personId,
    },
    client,
  )
}

/**
 * `GET /persons/{id}/disbursement` — the profile live today, or `null` (never a 404)
 * for a man mobilized this morning who has no channel yet. That is a real state of a
 * real file, and the empty render is not an error render.
 */
export function useDisbursement(
  personId: string | undefined,
): UseQueryResult<ProjectedDisbursement | null, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.disbursement(personId),
      queryFn: () => api.get<ProjectedDisbursement | null>(`/persons/${personId}/disbursement`),
      enabled: hasProvider && !!personId,
    },
    client,
  )
}

/** `GET /persons/{id}/documents` — a bare array again (`documents().list`). */
export function useDocuments(
  personId: string | undefined,
): UseQueryResult<PersonDocument[], ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.documents(personId),
      queryFn: () => api.get<PersonDocument[]>(`/persons/${personId}/documents`),
      enabled: hasProvider && !!personId,
    },
    client,
  )
}

/**
 * `GET /persons/{id}/financial-account` — E-6. A real endpoint that answers with a
 * complete, well-formed account whose ledgers are empty until phase 5 (spec §8): not a
 * 404, not a 501, not an empty body. `total_row_count: 0` stated three times over is
 * an ANSWER, and the screen's job is to render it as one.
 */
export function useFinancialAccount(
  personId: string | undefined,
): UseQueryResult<FinancialAccount, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.financialAccount(personId),
      queryFn: () => api.get<FinancialAccount>(`/persons/${personId}/financial-account`),
      enabled: hasProvider && !!personId,
    },
    client,
  )
}

/**
 * `GET /sites` — the site CATALOGUE, read here rather than through `org.ts` so this
 * module carries no dependency on another lane's file. A person row and a badge
 * sighting both carry `site_id` and nothing else, so without this join every row on
 * E-1 and E-4 would have to print a 26-character digest at a payroll clerk — or, worse,
 * resolve through the prototype's `siteById()`, which answers `SITES[0]` for an id it
 * does not know and labels the whole page «سمنترا», confidently and wrongly.
 */
export function useSiteCatalogue(): UseQueryResult<ListResponse<SiteRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.sites(),
      queryFn: () => api.get<ListResponse<SiteRow>>('/sites'),
      enabled: hasProvider,
    },
    client,
  )
}

/** `GET /reason-codes` — the closed vocabulary (migration 0004). Free text cannot be
 *  counted across two hundred exceptions, which is the whole point of the table. */
export function useReasonCodes(domain?: string): UseQueryResult<ListResponse<ReasonCodeRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.reasonCodes(domain),
      queryFn: () => api.get<ListResponse<ReasonCodeRow>>(`/reason-codes${queryString({ domain })}`),
      enabled: hasProvider,
    },
    client,
  )
}

/**
 * `GET /identity/unresolved-badges?site_id=&status=` — E-4's queue.
 *
 * TWO details that are not cosmetic. The path is `identity/…` (spec §4), and the site
 * parameter is `site_id`, not spec §4's prose `site`: `UnresolvedBadgeController.list`
 * reads `query['site_id']` and `unresolvedBadgeListQuerySchema` is a `strictObject`, so
 * `?site=` is dropped silently and the screen renders the WHOLE queue under a filter
 * chip that names one site.
 */
export function useUnresolvedBadges(
  siteId: string | undefined,
  status: 'open' | 'mapped' | 'foreign_candidate' | 'dismissed' = 'open',
): UseQueryResult<ListResponse<UnresolvedBadgeSighting>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.unresolvedBadges(siteId, status),
      queryFn: () =>
        api.get<ListResponse<UnresolvedBadgeSighting>>(
          `/identity/unresolved-badges${queryString({ site_id: siteId, status })}`,
        ),
      enabled: hasProvider,
    },
    client,
  )
}

/**
 * `GET /identity/merge-candidates?status=` — E-5's queue, and NOT
 * `/persons/merge-candidates` (PD-51). `PersonController.@Get(':id')` is registered
 * before `MergeModule`, so Express matches the second path as a person lookup and
 * answers 404 «person merge-candidates does not exist» — which a client reads as «no
 * duplicates», the most expensive wrong answer this screen can give.
 */
export function useMergeCandidates(
  status?: MergeCandidateStatus,
): UseQueryResult<ListResponse<MergeCandidateRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.mergeCandidates(status),
      queryFn: () =>
        api.get<ListResponse<MergeCandidateRow>>(
          `/identity/merge-candidates${queryString({ status })}`,
        ),
      enabled: hasProvider,
    },
    client,
  )
}

// ── mutations: contracts (E-3) ──────────────────────────────────────────────

/**
 * `POST /persons/{id}/contracts`. Many concurrent contracts per person is the NORMAL
 * case (FR-EMP-2): only the same (site, department, title) overlap is refused, by the
 * database, with a 409 naming the other row. Everything wider is legal and comes back
 * in `warnings[]`. Nothing here pre-empts either — a browser that refuses an overlap
 * has re-implemented a rule the schema deliberately does not have, and A2 and A3 both
 * become unsaveable through the screen.
 */
export function useCreateContract(
  personId: string | undefined,
): UseMutationResult<ContractWriteResult, ApiError, CreateContractInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateContractInput) =>
        api.post<ContractWriteResult>(`/persons/${personId}/contracts`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['persons', personId, 'contracts'] })
      },
    },
    client,
  )
}

export type AmendContractVars = {
  contractId: string
  effective_from: string
  changes: Record<string, unknown>
  reason: string
}

/**
 * `POST /contracts/{id}/amend` — close PLUS successor in ONE transaction (A8,
 * FR-EMP-6). `effective_from` is the FIRST DAY AT THE NEW VALUE, and an undated
 * amendment is a 422 naming the field rather than a silent split at today's date.
 * There is deliberately no `PUT /contracts/{id}`: the absence of the verb is the
 * refusal (A9, س59).
 */
export function useAmendContract(
  personId: string | undefined,
): UseMutationResult<ContractAmendResult, ApiError, AmendContractVars> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ contractId, ...body }: AmendContractVars) =>
        api.post<ContractAmendResult>(`/contracts/${contractId}/amend`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['persons', personId, 'contracts'] })
      },
    },
    client,
  )
}

export type CloseContractVars = {
  contractId: string
  effective_to: string
  reason_code_id: string
  note: string | null
}

/** `POST /contracts/{id}/close`. `effective_to` is the first day the contract is NOT
 *  live (PD-39), and the reason is a CODE so offboarding reasons stay countable. */
export function useCloseContract(
  personId: string | undefined,
): UseMutationResult<EmploymentContractRow, ApiError, CloseContractVars> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ contractId, ...body }: CloseContractVars) =>
        api.post<EmploymentContractRow>(`/contracts/${contractId}/close`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['persons', personId, 'contracts'] })
      },
    },
    client,
  )
}

/**
 * `POST /contracts/{id}/set-primary`. Exactly one live contract carries it
 * (`employment_contract_one_primary`), and phase 5's SS allocation and advance
 * instalments come off THAT contract exclusively (PRD-INV-20) — so the list is
 * re-read rather than a local flag flipped, or the star on screen and the contract the
 * money comes out of become two different answers.
 */
export function useSetPrimaryContract(
  personId: string | undefined,
): UseMutationResult<EmploymentContractRow, ApiError, { contractId: string; note?: string | null }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ contractId, note }: { contractId: string; note?: string | null }) =>
        api.post<EmploymentContractRow>(`/contracts/${contractId}/set-primary`, {
          note: note ?? null,
        }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['persons', personId, 'contracts'] })
      },
    },
    client,
  )
}

// ── mutations: the employee file (E-2) ──────────────────────────────────────

/**
 * `PUT /persons/{id}` — the editable half of the employee file. `hire_date` may be
 * CORRECTED but never cleared (A10, FR-MIG-2), and a name carrying a `d-m-yyyy` token
 * is refused by the same schema the API validates with.
 *
 * The caller builds the payload out of the fields it was actually GIVEN: a masked
 * field arrived as `'•••'` and a hidden one did not arrive at all, so neither can be
 * in a body that leaves this screen. Writing the mask back over the value it was
 * standing in for is the un-masking bug nobody designs on purpose.
 */
export function useUpdatePerson(
  personId: string | undefined,
): UseMutationResult<PersonRow, ApiError, Record<string, unknown>> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: Record<string, unknown>) => api.put<PersonRow>(`/persons/${personId}`, body),
      onSuccess: (updated) => {
        client.setQueryData(KEYS.person(personId), updated)
      },
    },
    client,
  )
}

/**
 * `PUT /persons/{id}/disbursement` — a dated SUCCESSOR from `valid_from`, closing the
 * predecessor at that same date so `[from, to)` leaves zero overlapping days and zero
 * gap. There is no `valid_to` on the payload: an operator who could set one could also
 * leave a gap, and a gap is a settlement with no payment channel.
 */
export function useUpsertDisbursement(
  personId: string | undefined,
): UseMutationResult<ProjectedDisbursement, ApiError, UpsertDisbursementProfileInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: UpsertDisbursementProfileInput) =>
        api.put<ProjectedDisbursement>(`/persons/${personId}/disbursement`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.disbursement(personId) })
      },
    },
    client,
  )
}

/**
 * `POST /persons/{id}/documents` — MULTIPART, because the bytes go to the ObjectStore
 * and the metadata to `person_document` in one call (`FileInterceptor('file')`). A JSON
 * body cannot carry the file and a base64 field would push a 10 MB scan through the
 * database connection the row is written on.
 *
 * `client.ts` JSON-encodes every body it is given, so this one request goes through
 * `fetch` directly — with the same `credentials`, the same `Idempotency-Key`
 * (CONVENTIONS §4) and the same `ApiError` envelope, and deliberately WITHOUT a
 * `content-type` header so the browser writes the multipart boundary itself.
 */
async function postMultipart<T>(path: string, form: FormData): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Idempotency-Key': ulid() },
      body: form,
    })
  } catch {
    throw new ApiError({
      status: 0,
      code: 'NetworkError',
      messageAr: 'تعذّر الاتصال بالخادم',
      messageEn: 'the network request failed before a response arrived',
    })
  }

  const raw = await response.text()
  let parsed: unknown
  try {
    parsed = raw ? JSON.parse(raw) : undefined
  } catch {
    parsed = undefined
  }

  if (!response.ok) {
    const envelope = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as {
      code?: unknown
      message_ar?: unknown
      message_en?: unknown
      details?: unknown
      trace_id?: unknown
    }
    throw new ApiError({
      status: response.status,
      code: typeof envelope.code === 'string' ? envelope.code : `HttpError${response.status}`,
      messageAr: typeof envelope.message_ar === 'string' ? envelope.message_ar : '',
      messageEn:
        typeof envelope.message_en === 'string' ? envelope.message_en : response.statusText || 'request failed',
      details:
        typeof envelope.details === 'object' && envelope.details !== null
          ? (envelope.details as Record<string, unknown>)
          : undefined,
      traceId: typeof envelope.trace_id === 'string' ? envelope.trace_id : undefined,
    })
  }

  return parsed as T
}

export function useUploadDocument(
  personId: string | undefined,
): UseMutationResult<PersonDocument, ApiError, { file: File; kind: string; expires_on?: string | null }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ file, kind, expires_on }: { file: File; kind: string; expires_on?: string | null }) => {
        const form = new FormData()
        form.append('file', file)
        form.append('kind', kind)
        if (expires_on) form.append('expires_on', expires_on)
        return postMultipart<PersonDocument>(`/persons/${personId}/documents`, form)
      },
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.documents(personId) })
      },
    },
    client,
  )
}

// ── mutations: identifiers and the badge queue (E-4) ────────────────────────

/**
 * `PUT /identifiers/{id}` — VALIDITY ONLY. A badge's kind, value or scope are never
 * edited in place: doing so rewrites the history of every punch already resolved
 * through this row. Reassigning a badge is closing this period and opening a new one,
 * and that is what makes the previous holder's 07-31 → 08-01 night shift keep
 * resolving to him. Zod strips extra keys silently, so a screen that sends them gets a
 * 200 and an operator who believes he changed the badge number — hence the payload is
 * built here from exactly two fields and nothing else.
 */
export function useUpdateIdentifierValidity(
  personId: string | undefined,
): UseMutationResult<
  PersonIdentifierRow,
  ApiError,
  { identifierId: string; valid_from: string; valid_to: string | null }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({
        identifierId,
        valid_from,
        valid_to,
      }: { identifierId: string; valid_from: string; valid_to: string | null }) =>
        api.put<PersonIdentifierRow>(`/identifiers/${identifierId}`, { valid_from, valid_to }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.identifiers(personId) })
      },
    },
    client,
  )
}

function invalidateBadgeQueues(client: QueryClient, personId: string | undefined) {
  void client.invalidateQueries({ queryKey: ['unresolved-badges'] })
  if (personId) void client.invalidateQueries({ queryKey: KEYS.identifiers(personId) })
}

/**
 * `POST /identity/unresolved-badges/{id}/map {person_id, valid_from}` — the badge is
 * identified by the SIGHTING and never by its digits, and `valid_from` is the HUMAN's
 * choice and not `first_seen_at`: back-dating a reassigned card to its first sighting
 * is a one-line convenience that pays 41 punches to the wrong man.
 */
export function useMapBadgeSighting(
  personId: string | undefined,
): UseMutationResult<
  UnresolvedBadgeSighting,
  ApiError,
  { sightingId: string; person_id: string; valid_from: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({
        sightingId,
        person_id,
        valid_from,
      }: { sightingId: string; person_id: string; valid_from: string }) =>
        api.post<UnresolvedBadgeSighting>(`/identity/unresolved-badges/${sightingId}/map`, {
          person_id,
          valid_from,
        }),
      onSuccess: () => invalidateBadgeQueues(client, personId),
    },
    client,
  )
}

/** `POST …/mark-foreign` — another company's badge on our device. The row STAYS
 *  `foreign_candidate`: the same badge is back tomorrow, and the count is what gets a
 *  device moved. `{note}` and nothing else — there is no person to name. */
export function useMarkBadgeForeign(
  personId: string | undefined,
): UseMutationResult<UnresolvedBadgeSighting, ApiError, { sightingId: string; note: string | null }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ sightingId, note }: { sightingId: string; note: string | null }) =>
        api.post<UnresolvedBadgeSighting>(`/identity/unresolved-badges/${sightingId}/mark-foreign`, {
          note,
        }),
      onSuccess: () => invalidateBadgeQueues(client, personId),
    },
    client,
  )
}

/** `POST …/dismiss` — the one action that ENDS the evidence, so the reason is
 *  mandatory (PD-44). «تم» on a badge that punched forty times is the kind of record
 *  that is questioned a year later with nobody left to ask. */
export function useDismissBadgeSighting(
  personId: string | undefined,
): UseMutationResult<UnresolvedBadgeSighting, ApiError, { sightingId: string; reason: string }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ sightingId, reason }: { sightingId: string; reason: string }) =>
        api.post<UnresolvedBadgeSighting>(`/identity/unresolved-badges/${sightingId}/dismiss`, {
          reason,
        }),
      onSuccess: () => invalidateBadgeQueues(client, personId),
    },
    client,
  )
}

// ── mutations: the merge (E-5) ──────────────────────────────────────────────

/**
 * `POST /persons/merge/preview` — MANDATORY before an execute, and the reason E-5
 * exists. `merge.service.ts` recomputes the hash at execute time and compares, so the
 * screen may never execute from a picture it drew itself. What moves depends entirely
 * on which file survives, which is why the survivor is part of the request and why
 * flipping it has to re-preview.
 */
export function useMergePreview(): UseMutationResult<
  MergePreviewResult,
  ApiError,
  { a: string; b: string; survivor: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: { a: string; b: string; survivor: string }) =>
        api.post<MergePreviewResult>('/persons/merge/preview', body),
    },
    client,
  )
}

export type MergeExecuteVars = {
  a: string
  b: string
  survivor: string
  reason_code_id: string
  note: string | null
  preview_hash: string
}

/** `POST /persons/merge` — sensitive, audited, irreversible, one transaction. The
 *  `preview_hash` is the client's statement that the screen the operator approved is
 *  the merge the server is about to perform. */
export function useMerge(): UseMutationResult<MergeResult, ApiError, MergeExecuteVars> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: MergeExecuteVars) => api.post<MergeResult>('/persons/merge', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['merge-candidates'] })
        void client.invalidateQueries({ queryKey: ['persons'] })
      },
    },
    client,
  )
}

/** `POST /persons/merge-candidates/{id}/dismiss` — «ليسا نفس الشخص», with a reason.
 *  The row is kept rather than deleted (INV-10): a dismissal is a decision somebody
 *  owns, and deleting the row deletes the decision. */
export function useDismissMergeCandidate(): UseMutationResult<
  MergeCandidateRow,
  ApiError,
  { candidateId: string; reason: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ candidateId, reason }: { candidateId: string; reason: string }) =>
        api.post<MergeCandidateRow>(`/persons/merge-candidates/${candidateId}/dismiss`, { reason }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['merge-candidates'] })
      },
    },
    client,
  )
}

/**
 * `POST /persons/merge-candidates/scan` — a WRITE (it upserts one candidate per
 * unordered pair), which is why it is a mutation and never something a page load does
 * on the operator's behalf. The report says what the scan DID so an empty queue reads
 * as «لا يوجد تطابق» rather than as a job that never ran.
 */
export function useScanMergeCandidates(): UseMutationResult<MergeScanReport, ApiError, void> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: () => api.post<MergeScanReport>('/persons/merge-candidates/scan'),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['merge-candidates'] })
      },
    },
    client,
  )
}

// ── shared vocabulary: the API's closed sets, in Arabic ──────────────────────
//
// Every closed set in `packages/contracts` is English at rest — `hourly`, `client_badge`,
// `disbursed`, `active`. None of them is a word a payroll clerk in Amman reads, and none
// of them may reach a page (DS-50, PRD §6.0(4)). Translated once, here, so five screens
// cannot disagree about what `مقطوع` or `مدموج` means.

export const PERSON_STATUS_AR: Record<PersonStatus, string> = {
  draft: 'مسوّدة',
  probation: 'تحت التجربة',
  active: 'نشط',
  suspended: 'موقوف',
  archived: 'مؤرشف',
}

export const IDENTIFIER_KIND_AR: Record<string, string> = {
  internal_reference: 'الرقم الوظيفي الموحد',
  client_badge: 'كود كرت العميل (Client Badge)',
  biotime_id: 'معرّف ساعة البصمة (BioTime)',
  statement_serial: 'مسلسل كشف خارجي',
  national_id: 'الرقم الوطني',
}

export const PAY_RATE_KIND_AR: Record<string, string> = {
  monthly: 'شهر',
  daily: 'يوم',
  hourly: 'ساعة',
}

export const DISBURSEMENT_CHANNEL_AR: Record<string, string> = {
  bank: 'حوالة بنكية',
  cash: 'نقداً — أمين الصندوق',
  exchange_house: 'شركة صرافة',
  wallet: 'محفظة إلكترونية',
  cheque: 'شيك',
}

export const DOCUMENT_KIND_AR: Record<string, string> = {
  id_passport: 'هوية / جواز',
  photo: 'صورة شخصية',
  birth_cert: 'شهادة ميلاد',
  certificate: 'شهادة مهنية',
  contract_scan: 'نسخة العقد',
  other: 'أخرى',
}

export const MERGE_CANDIDATE_STATUS_AR: Record<MergeCandidateStatus, string> = {
  pending: 'بانتظار المراجعة',
  weak: 'مرشّح ضعيف',
  confirmed: 'مؤكَّد',
  dismissed: 'مستبعَد',
  merged: 'مدموج',
}

/**
 * The four admissible match signals (INV-8). A NAME is not among them and cannot be:
 * `merge_candidate_matched_on_is_evidence` refuses it at the schema, because eleven
 * pairs in the A6 corpus were merged by somebody reading names off a screen.
 */
export const MERGE_SIGNAL_AR: Record<MergeMatchSignal, string> = {
  national_id: 'الرقم الوطني',
  passport_no: 'رقم الجواز',
  birth_date_phone: 'تاريخ الميلاد والهاتف',
  identifier_value: 'قيمة معرّف مشترك',
}

export const MERGE_ENTITY_AR: Record<string, string> = {
  identifiers: 'معرّفات',
  contracts: 'عقود',
  documents: 'وثائق',
  tag_memberships: 'عضويات التاغات',
  badge_sightings: 'مشاهدات بطاقات',
  disbursement_profiles: 'ملفات الصرف',
  mobilization_rows: 'صفوف حشد',
  onboarding_drafts: 'مسودات إدخال ميداني',
  user_accounts: 'حسابات مستخدمين',
}

export const ADVANCE_STATUS_AR: Record<AdvanceStatus, string> = {
  requested: 'مطلوبة',
  under_review: 'قيد المراجعة',
  approved: 'معتمدة',
  disbursed: 'مصروفة',
  completed: 'مكتملة',
  rejected: 'مرفوضة',
  cancelled: 'ملغاة',
}

export const SIGHTING_STATUS_AR: Record<string, string> = {
  open: 'مفتوحة',
  mapped: 'مُسندة',
  foreign_candidate: 'بطاقة شركة أخرى',
  dismissed: 'مستبعَدة',
}

// ── dates, as strings ───────────────────────────────────────────────────────

/** Today as `yyyy-MM-dd`. Business dates are Asia/Amman on the SERVER; this is only
 *  the default the operator sees before he chooses one. */
export function todayIso(): string {
  const now = new Date()
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * The day after `iso`, computed on the STRING's own calendar (UTC arithmetic on a
 * date-only value, never local time, which shifts across a DST boundary).
 *
 * DD-9: the memo day is paid at the OLD value, so a memo dated 2026-04-29 means the
 * new value starts on 2026-04-30 — the predecessor closes AT the 30th and the
 * successor opens ON it, and `[from, to)` leaves the two rows zero shared days (A8).
 */
export function dayAfter(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
  const at = new Date(`${iso}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + 1)
  return at.toISOString().slice(0, 10)
}

/**
 * The per-field errors a 422 carries (`packages/contracts/src/errors.ts`):
 * `details.fields[].path` is a dotted path into the payload precisely so a form can
 * bind the refusal without parsing prose.
 */
export type FieldError = { path: string; code?: string; message_ar?: string; message_en?: string }

export function fieldErrorsOf(error: ApiError | null | undefined): FieldError[] {
  if (!error) return []
  const fields = (error.details as { fields?: unknown } | undefined)?.fields
  if (!Array.isArray(fields)) return []
  return fields.filter(
    (entry): entry is FieldError => typeof entry === 'object' && entry !== null && 'path' in entry,
  )
}

export function fieldErrorFor(error: ApiError | null | undefined, path: string): FieldError | undefined {
  return fieldErrorsOf(error).find((entry) => entry.path === path || entry.path.endsWith(`.${path}`))
}

/** The Arabic the server sent, whichever half of the envelope carries it. */
export function messageOf(error: ApiError | null | undefined): string {
  if (!error) return ''
  return error.messageAr || error.messageEn || ''
}

export { ApiError }
