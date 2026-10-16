import {
  keepPreviousData,
  type QueryClient,
  useMutation,
  useQueries,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  AttendanceType,
  ContractAllowanceReadRow,
  ContractAllowanceScopeType,
  CreateContractInput,
  CorrectContractDeviceWorkCodeInput,
  CreateIdentifierInput,
  DocumentKind,
  DisbursementProfile,
  EmploymentContractRow,
  EmploymentContractWorkPackageOption,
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
  PersonContractListTotals,
  PersonIdentifierListTotals,
  SiteRow,
  UnresolvedBadgeSighting,
  UpsertDisbursementProfileInput,
  BadgeReprocessOutcome,
  CreatedIdentifierRow,
  MapBadgeSightingResult,
} from '@tajwal/contracts'
import { PAY_RATE_KIND_LABEL_AR } from '@tajwal/contracts'
import { exemptConflictListResponseSchema, type ExemptConflictListResponse } from '@tajwal/contracts'
import { api, ApiError, type DownloadedFile } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, keepPreviousWithin } from './query-plumbing'
import type { ListResponse } from './query-plumbing'
import type { PageParams } from './query-plumbing'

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
 *   crash that smoke test — see `./query-plumbing.ts`.
 *
 * A third convention belongs to this module in particular. PD-26: a MASKED field
 * arrives as the literal `'•••'` with its key named in `_masked`; a HIDDEN field's key
 * is ABSENT and named nowhere. Neither is repaired here — no default, no `?? null`, no
 * coercion — because the projection is the server's answer and the client's only job is
 * to carry it to the pixel unchanged.
 */

// ── shapes (CONVENTIONS §4 envelope) ────────────────────────────────────────

export type { ListResponse }

export type {
  AttendanceType,
  ContractAllowanceReadRow,
  ContractAllowanceScopeType,
  CreateIdentifierInput,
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
  BadgeReprocessOutcome,
  CreatedIdentifierRow,
  MapBadgeSightingResult,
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

export type DeviceWorkCodeHistoryRow = {
  audit_id: string
  previous_code: string | null
  new_code: string | null
  actor_id: string | null
  actor_display_name: string | null
  corrected_at: string
  reason: string
}

export type DeviceWorkCodeCorrectionResult = {
  kind: 'device_work_code_correction'
  before: EmploymentContractRow
  corrected: EmploymentContractRow
  reprocessing: {
    candidates: number
    attributed: number
    attributed_by_step: Partial<Record<'work_code' | 'roster_window' | 'sole_active_contract', number>>
    protected: number
    pending: number
  }
}

/** `POST /contracts/{id}/amend`: ordinary A8 successor or N-6 first-day correction. */
export type ContractAmendResult =
  | {
      kind: 'correction'
      before: EmploymentContractRow
      corrected: EmploymentContractRow
      warnings: ContractWarning[]
    }
  | {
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
  system_key: string | null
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
  approved_amount: string | null
  voucher_no: string | null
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
  migration_posted: boolean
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
    reason_name_ar: string | null
    held: boolean
  }
  _masked?: { suspense_balance?: true }
  trace_id: string
}

// ── query keys ──────────────────────────────────────────────────────────────

export type PersonListParams = {
  page?: number
  limit?: number
  q?: string
  site?: string
  department?: string
  contract_window_from?: string
  contract_window_to?: string
  attendance_type?: string
  status?: string
  tag?: string
}

const KEYS = {
  persons: (params: PersonListParams) => ['persons', 'list', params] as const,
  person: (id: string | undefined) => ['persons', 'detail', id] as const,
  byJobNumber: (n: string | undefined) => ['persons', 'by-job-number', n] as const,
  identifiers: (id: string | undefined) => ['persons', id, 'identifiers'] as const,
  contracts: (id: string | undefined, asOf: string | undefined, page: PageParams) =>
    ['persons', id, 'contracts', asOf ?? 'today', page.page, page.limit] as const,
  deviceWorkCodeHistory: (contractId: string | undefined) =>
    ['contracts', contractId, 'device-work-code-history'] as const,
  contractWorkPackageOptions: (siteId: string | undefined, effectiveFrom: string | undefined) =>
    ['employment-contracts', 'work-package-options', siteId ?? '', effectiveFrom ?? ''] as const,
  contractAllowances: (contractId: string | undefined) =>
    ['contracts', contractId, 'allowances'] as const,
  exemptConflicts: (on: string) => ['contracts', 'exempt-conflicts', on] as const,
  disbursement: (id: string | undefined) => ['persons', id, 'disbursement'] as const,
  documents: (id: string | undefined, page: PageParams) =>
    ['persons', id, 'documents', page.page, page.limit] as const,
  financialAccount: (id: string | undefined) => ['persons', id, 'financial-account'] as const,
  sites: () => ['sites', 'list'] as const,
  reasonCodes: (domain: string | undefined, page: PageParams) =>
    ['reason-codes', domain ?? 'all', page.page, page.limit] as const,
  mergeCandidates: (status: string | undefined, page: PageParams) =>
    ['merge-candidates', status ?? 'all', page.page, page.limit] as const,
  unresolvedBadges: (
    siteId: string | undefined,
    status: string,
    page: PageParams,
    rawBadge?: string,
    deviceSerial?: string,
  ) => ['unresolved-badges', siteId ?? 'all', status, rawBadge ?? 'all', deviceSerial ?? 'all', page.page, page.limit] as const,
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
): UseQueryResult<ListResponse<PersonListRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page: PageParams = paged
    ? { page: params.page ?? 1, limit: params.limit ?? 50 }
    : OPTION_PAGE
  const request: PersonListParams & { page: number; limit: number } = {
    page: page.page,
    limit: page.limit,
    q: params.q,
    site: params.site,
    attendance_type: params.attendance_type,
    status: params.status,
    tag: params.tag,
  }
  // Keep the established query-key and URL shape for every existing caller. A-17
  // opts into these additional filters explicitly.
  if (params.department !== undefined) request.department = params.department
  if (params.contract_window_from !== undefined) request.contract_window_from = params.contract_window_from
  if (params.contract_window_to !== undefined) request.contract_window_to = params.contract_window_to
  const query = useQuery<ListResponse<PersonListRow>, ApiError>(
    {
      queryKey: KEYS.persons(request),
      queryFn: () => api.get<ListResponse<PersonListRow>>(
        `/persons${qs({
          q: request.q,
          site: request.site,
          department: request.department,
          contract_window_from: request.contract_window_from,
          contract_window_to: request.contract_window_to,
          attendance_type: request.attendance_type,
          status: request.status,
          tag: request.tag,
        }, page)}`,
      ),
      enabled: hasProvider && options.enabled !== false,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...query, truncated: truncatedOf(query.data) }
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
 * `GET /persons/{id}/identifiers` — one row per
 * chain per PERIOD: the same digits on two devices are two rows, and collapsing them
 * is what makes last January's punches resolve to whoever holds the card today (A1).
 */
export function useIdentifiers(
  personId: string | undefined,
  page: PageParams = OPTION_PAGE,
): UseQueryResult<ListResponse<PersonIdentifierRow, PersonIdentifierListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<ListResponse<PersonIdentifierRow, PersonIdentifierListTotals>, ApiError>(
    {
      queryKey: [...KEYS.identifiers(personId), page.page, page.limit],
      queryFn: () => api.get<ListResponse<PersonIdentifierRow, PersonIdentifierListTotals>>(
        `/persons/${personId}/identifiers${qs({}, page)}`,
      ),
      enabled: hasProvider && !!personId,
      ...keepPreviousWithin(personId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /persons/{id}/contracts?as_of=` — every contract live on THAT date. The date is
 * always sent: leaving the server to assume today is right until somebody reopens May,
 * and then the screen cannot ask the question it exists to answer.
 */
export function useContracts(
  personId: string | undefined,
  asOf: string,
  page: PageParams = OPTION_PAGE,
): UseQueryResult<ListResponse<EmploymentContractRow, PersonContractListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<ListResponse<EmploymentContractRow, PersonContractListTotals>, ApiError>(
    {
      queryKey: KEYS.contracts(personId, asOf, page),
      queryFn: () =>
        api.get<ListResponse<EmploymentContractRow, PersonContractListTotals>>(
          `/persons/${personId}/contracts${qs({ as_of: asOf }, page)}`,
        ),
      enabled: hasProvider && !!personId,
      ...keepPreviousWithin(personId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/** Narrow, date-coherent options for E-3; unlike `/work-packages`, this omits budget data. */
export function useContractWorkPackageOptions(
  siteId: string | undefined,
  effectiveFrom: string | undefined,
): UseQueryResult<{ rows: EmploymentContractWorkPackageOption[] }, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.contractWorkPackageOptions(siteId, effectiveFrom),
      queryFn: () => api.get<{ rows: EmploymentContractWorkPackageOption[] }>(
        `/employment-contracts/work-package-options${qs({ site_id: siteId, effective_from: effectiveFrom })}`,
      ),
      enabled: hasProvider && !!siteId && !!effectiveFrom,
    },
    client,
  )
}

/**
 * `GET /contracts/exempt-conflicts?on=` — PD-673 R9 / study §12.0b **Detect**.
 *
 * ## Why E-3 fetches it rather than asking per contract
 * The verdict is the server's ONE dated, per-contract predicate (§12.0): flag AND
 * `pay_rate_kind = 'monthly'` AND a `fixed_salary_no_premiums` policy resolved ON the
 * date. Two of the three clauses cannot be evaluated in the browser at all — the policy
 * is a dated, rule-resolved lookup — so any client-side verdict would be a second
 * implementation agreeing with the server only by luck. The list is also the screen's
 * natural unit: §12.0b's remediation is per CONTRACT, which is why the endpoint sits
 * under `/contracts` and not under a person.
 *
 * ## The date is a real parameter, not a decoration
 * `on` is the same `as_of` the E-3 contract list is showing, so a row's badge and its
 * contract cannot disagree about which day they describe. It is always SENT rather than
 * left to the server's "today" default, because a screen and its spec disagreeing about
 * the default is a screen whose meaning changes at midnight.
 *
 * ## Parsed, never cast
 * `exemptConflictListResponseSchema` is a `strictObject`, so a row carrying an
 * undeclared field fails HERE rather than rendering `undefined` into an operator's table.
 */
export function useExemptConflicts(
  on: string,
  enabled = true,
): UseQueryResult<ExemptConflictListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<ExemptConflictListResponse, ApiError>(
    {
      queryKey: KEYS.exemptConflicts(on),
      queryFn: async () =>
        exemptConflictListResponseSchema.parse(
          await api.get<unknown>(`/contracts/exempt-conflicts${qs({ on })}`),
        ),
      enabled: hasProvider && enabled,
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
      // A person with no channel yet is `null`, and Nest sends that as an EMPTY body —
      // which `api.get` hands back as `undefined`, the one value react-query refuses.
      // Normalize it here so the screen's `data === null` empty state is reachable.
      queryFn: async () =>
        (await api.get<ProjectedDisbursement | null>(`/persons/${personId}/disbursement`)) ?? null,
      enabled: hasProvider && !!personId,
    },
    client,
  )
}

/** `GET /persons/{id}/documents` — the employee file's paged document table. */
export function useDocuments(
  personId: string | undefined,
  page: PageParams = OPTION_PAGE,
): UseQueryResult<ListResponse<PersonDocument>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<ListResponse<PersonDocument>, ApiError>(
    {
      queryKey: KEYS.documents(personId, page),
      queryFn: () => api.get<ListResponse<PersonDocument>>(
        `/persons/${personId}/documents${qs({}, page)}`,
      ),
      enabled: hasProvider && !!personId,
      ...keepPreviousWithin(personId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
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
export function useSiteCatalogue(): UseQueryResult<ListResponse<SiteRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const query = useQuery<ListResponse<SiteRow>, ApiError>(
    {
      queryKey: KEYS.sites(),
      queryFn: () => api.get<ListResponse<SiteRow>>(`/sites${qs({}, OPTION_PAGE)}`),
      enabled: hasProvider,
    },
    client,
  )
  return { ...query, truncated: truncatedOf(query.data) }
}

/** `GET /reason-codes` — the closed vocabulary (migration 0004). Free text cannot be
 *  counted across two hundred exceptions, which is the whole point of the table.
 *  `page` defaults to `OPTION_PAGE` (the "load it all for a picker" size) for every
 *  existing caller — a picker never paginates its own vocabulary — and is only
 *  overridden by A-21, the one screen that lists the WHOLE catalogue across domains
 *  and needs real pagination rather than the picker's 500-row ceiling. */
export function useReasonCodes(
  domain?: string,
  page: PageParams = OPTION_PAGE,
): UseQueryResult<ListResponse<ReasonCodeRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const query = useQuery<ListResponse<ReasonCodeRow>, ApiError>(
    {
      queryKey: KEYS.reasonCodes(domain, page),
      queryFn: () => api.get<ListResponse<ReasonCodeRow>>(`/reason-codes${qs({ domain }, page)}`),
      enabled: hasProvider,
    },
    client,
  )
  return { ...query, truncated: truncatedOf(query.data) }
}

/** `POST /reason-codes` body — `reason-code.controller.ts`'s own `createReasonCodeSchema`
 *  (not exported from `@tajwal/contracts`; mirrored here rather than duplicated as a
 *  second zod schema, since the client only ever sends it, never validates it locally
 *  before the server does). `domain` is deliberately a free string, not a closed enum
 *  (migration 0004 puts no `CHECK` on it, `db/seed/p5/reason-codes.ts`'s header records
 *  the same finding) — A-21's own domain field offers the known list plus «أخرى». */
export type ReasonCodeCreateInput = {
  domain: string
  name_ar: string
  name_en?: string | null
  requires_note?: boolean
  requires_approval?: boolean
}

/** `POST /reason-codes` (`audit.reason_code.create`, super_admin only) — A-21's only
 *  write. The list is the source of truth (CONVENTIONS §6): invalidate every
 *  `reason-codes` query rather than splice one row into whichever page/domain was
 *  showing, since a second domain's cached page must also learn the total grew. */
export function useCreateReasonCode(): UseMutationResult<ReasonCodeRow, ApiError, ReasonCodeCreateInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (input: ReasonCodeCreateInput) => api.post<ReasonCodeRow>('/reason-codes', input),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['reason-codes'] })
      },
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
  status: 'open' | 'mapped' | 'foreign_candidate' | 'dismissed' | 'all' = 'open',
  page: PageParams = OPTION_PAGE,
  filters: { rawBadge?: string; deviceSerial?: string } = {},
): UseQueryResult<ListResponse<UnresolvedBadgeSighting>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<ListResponse<UnresolvedBadgeSighting>, ApiError>(
    {
      queryKey: KEYS.unresolvedBadges(siteId, status, page, filters.rawBadge, filters.deviceSerial),
      queryFn: () =>
        api.get<ListResponse<UnresolvedBadgeSighting>>(
          `/identity/unresolved-badges${qs({
            site_id: siteId,
            status,
            raw_badge: filters.rawBadge,
            device_serial: filters.deviceSerial,
          }, page)}`,
      ),
      enabled: hasProvider,
      ...keepPreviousWithin(siteId),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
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
  page: PageParams = OPTION_PAGE,
): UseQueryResult<ListResponse<MergeCandidateRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<ListResponse<MergeCandidateRow>, ApiError>(
    {
      queryKey: KEYS.mergeCandidates(status, page),
      queryFn: () =>
        api.get<ListResponse<MergeCandidateRow>>(
          `/identity/merge-candidates${qs({ status }, page)}`,
        ),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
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
  correction_from_start?: true
}

/**
 * `POST /contracts/{id}/amend` — ordinary amendments create an A8 successor. N-6's
 * explicitly flagged correction may update only `pay_rate` from the original first day.
 * `effective_from` and a reason are required in both modes.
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

export function useCorrectContractDeviceWorkCode(
  personId: string | undefined,
): UseMutationResult<
  DeviceWorkCodeCorrectionResult,
  ApiError,
  CorrectContractDeviceWorkCodeInput & { contractId: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ contractId, ...body }) =>
        api.post<DeviceWorkCodeCorrectionResult>(
          `/contracts/${contractId}/device-work-code/correct`,
          body,
        ),
      onSuccess: (_result, vars) => {
        void client.invalidateQueries({ queryKey: ['persons', personId, 'contracts'] })
        void client.invalidateQueries({ queryKey: KEYS.deviceWorkCodeHistory(vars.contractId) })
      },
    },
    client,
  )
}

export function useContractDeviceWorkCodeHistory(
  contractId: string | undefined,
  enabled: boolean,
): UseQueryResult<{ rows: DeviceWorkCodeHistoryRow[] }, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<{ rows: DeviceWorkCodeHistoryRow[] }, ApiError>(
    {
      queryKey: KEYS.deviceWorkCodeHistory(contractId),
      queryFn: () =>
        api.get<{ rows: DeviceWorkCodeHistoryRow[] }>(
          `/contracts/${contractId}/device-work-code-history`,
        ),
      enabled: hasProvider && enabled && !!contractId,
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

// ── contract allowances (E-3, E2E-R02-003) ──────────────────────────────────
//
// A contract's recurring allowance: the operator's type is the §2.8 `scope`
// (general / personal / purpose), plus an amount, an effective window and a note.
// `reason` is mandatory on every write (§7/BR-16) and is audited; the write answers
// `PeriodClosed` for a term effective inside a closed month and `DatedRowStarted` for an
// overlapping window of the same scope.

export type ContractAllowanceListResponse = {
  rows: ContractAllowanceReadRow[]
  total_row_count: number
}

export type ContractAllowanceCreateVars = {
  contractId: string
  scope: ContractAllowanceScopeType
  amount: string
  valid_from: string
  valid_to?: string | null
  note?: string | null
  reason: string
}

export type ContractAllowanceAmendVars = {
  contractId: string
  allowanceId: string
  effective_from: string
  changes: { scope?: ContractAllowanceScopeType; amount?: string; note?: string | null }
  reason: string
}

export type ContractAllowanceEndVars = {
  contractId: string
  allowanceId: string
  effective_to: string
  reason: string
}

export type ContractAllowanceVoidVars = {
  contractId: string
  allowanceId: string
  reason: string
}

/** `GET /contracts/{id}/allowances` — every window, ended ones included. */
export function useContractAllowances(
  contractId: string | undefined,
  enabled: boolean,
): UseQueryResult<ContractAllowanceListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery<ContractAllowanceListResponse, ApiError>(
    {
      queryKey: KEYS.contractAllowances(contractId),
      queryFn: () =>
        api.get<ContractAllowanceListResponse>(`/contracts/${contractId}/allowances`),
      enabled: hasProvider && enabled && !!contractId,
    },
    client,
  )
}

/**
 * `POST /contracts/{id}/allowances` — add a recurring allowance. The customer's general
 * allowance must NOT be folded into the basic rate, which is why this is a separate
 * effective-dated row (PD-371) rather than a pay-rate edit.
 */
export function useCreateContractAllowance(): UseMutationResult<
  ContractAllowanceReadRow,
  ApiError,
  ContractAllowanceCreateVars
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ contractId, ...body }: ContractAllowanceCreateVars) =>
        api.post<ContractAllowanceReadRow>(`/contracts/${contractId}/allowances`, body),
      onSuccess: (_row, vars) => {
        void client.invalidateQueries({ queryKey: KEYS.contractAllowances(vars.contractId) })
      },
    },
    client,
  )
}

/** `POST /contracts/{id}/allowances/{allowanceId}/amend` — close plus successor (DD-9). */
export function useAmendContractAllowance(): UseMutationResult<
  { closed: ContractAllowanceReadRow; successor: ContractAllowanceReadRow },
  ApiError,
  ContractAllowanceAmendVars
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ contractId, allowanceId, ...body }: ContractAllowanceAmendVars) =>
        api.post<{ closed: ContractAllowanceReadRow; successor: ContractAllowanceReadRow }>(
          `/contracts/${contractId}/allowances/${allowanceId}/amend`,
          body,
        ),
      onSuccess: (_rows, vars) => {
        void client.invalidateQueries({ queryKey: KEYS.contractAllowances(vars.contractId) })
      },
    },
    client,
  )
}

/** `POST /contracts/{id}/allowances/{allowanceId}/end` — `effective_to` is the first day
 *  the allowance is NOT live (PD-39). */
export function useEndContractAllowance(): UseMutationResult<
  ContractAllowanceReadRow,
  ApiError,
  ContractAllowanceEndVars
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ contractId, allowanceId, ...body }: ContractAllowanceEndVars) =>
        api.post<ContractAllowanceReadRow>(
          `/contracts/${contractId}/allowances/${allowanceId}/end`,
          body,
        ),
      onSuccess: (_row, vars) => {
        void client.invalidateQueries({ queryKey: KEYS.contractAllowances(vars.contractId) })
      },
    },
    client,
  )
}

/** `POST /contracts/{id}/allowances/{allowanceId}/void` — audited, reason-required correction (PD-753). */
export function useVoidContractAllowance(): UseMutationResult<
  ContractAllowanceReadRow,
  ApiError,
  ContractAllowanceVoidVars
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ contractId, allowanceId, ...body }: ContractAllowanceVoidVars) =>
        api.post<ContractAllowanceReadRow>(
          `/contracts/${contractId}/allowances/${allowanceId}/void`,
          body,
        ),
      onSuccess: (_row, vars) => {
        void client.invalidateQueries({ queryKey: KEYS.contractAllowances(vars.contractId) })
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
 * database connection the row is written on. Goes through `api.postMultipart`
 * (`./client.ts`), which sends the FormData WITHOUT a `content-type` header so the
 * browser writes the multipart boundary itself.
 */
export type UploadDocumentVars = {
  file: File
  kind: DocumentKind
  /** What a human called it. Omitted when blank — the server stores null, never `''`. */
  title?: string | null
  expires_on?: string | null
}

export function useUploadDocument(
  personId: string | undefined,
): UseMutationResult<PersonDocument, ApiError, UploadDocumentVars> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ file, kind, title, expires_on }: UploadDocumentVars) => {
        const form = new FormData()
        form.append('file', file)
        form.append('kind', kind)
        // Appended only when they carry something. Every part of a multipart body is a
        // STRING, so an empty input sent as a part arrives as `''` and not as an absent
        // key — which is a blank title and a `''::date` where the caller meant «none».
        if (title) form.append('title', title)
        if (expires_on) form.append('expires_on', expires_on)
        return api.postMultipart<PersonDocument>(`/persons/${personId}/documents`, form)
      },
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['persons', personId, 'documents'] })
      },
    },
    client,
  )
}

/**
 * `GET /documents/{id}/content` — the bytes behind a row of the E-2 documents table.
 *
 * A MUTATION although it reads, and deliberately: it is an act somebody performs on a
 * row, it writes an `audit_event` naming who took a man's passport scan (§7.3), and it
 * must not be cached, retried on focus or re-run on a remount. `useQuery` would do all
 * three, and a 10 MB scan held in the query cache for every row a clerk has clicked is
 * the browser paying for an answer nobody asked twice.
 */
export function useDocumentDownload(): UseMutationResult<DownloadedFile, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    { mutationFn: (documentId: string) => api.getFile(`/documents/${documentId}/content`) },
    client,
  )
}

// ── mutations: identifiers and the badge queue (E-4) ────────────────────────

/** `POST /persons/{id}/identifiers` — the pre-import mapping action on E-4. A badge kind
 *  re-resolves the quarantined punches it covers once saved; `reprocess` says what it did. */
export function useCreateIdentifier(
  personId: string | undefined,
): UseMutationResult<CreatedIdentifierRow, ApiError, CreateIdentifierInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateIdentifierInput) => {
        if (!personId) return Promise.reject(new Error('a person is required to create an identifier'))
        return api.post<CreatedIdentifierRow>(`/persons/${personId}/identifiers`, body)
      },
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.identifiers(personId) })
      },
    },
    client,
  )
}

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
 * `POST /identity/unresolved-badges/{id}/map {person_id, valid_from, scope}` — the badge is
 * identified by the SIGHTING and never by its digits, and `valid_from` is the HUMAN's
 * choice and not `first_seen_at`: back-dating a reassigned card to its first sighting
 * is a one-line convenience that pays 41 punches to the wrong man. The answer carries what
 * the server's reprocess of the badge's quarantined punches did (`reprocess`).
 */
export function useMapBadgeSighting(
  personId: string | undefined,
): UseMutationResult<
  MapBadgeSightingResult,
  ApiError,
  { sightingId: string; person_id: string; valid_from: string; scope: 'site' | 'device' }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({
        sightingId,
        person_id,
        valid_from,
        scope,
      }: { sightingId: string; person_id: string; valid_from: string; scope: 'site' | 'device' }) =>
        api.post<MapBadgeSightingResult>(`/identity/unresolved-badges/${sightingId}/map`, {
          person_id,
          valid_from,
          scope,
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
  note: string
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
  client_badge: 'بطاقة دخول تابعة للعميل',
  biotime_id: 'معرّف جهاز البصمة',
  statement_serial: 'مسلسل كشف خارجي',
  national_id: 'الرقم الوطني',
}

/**
 * Re-exported, not re-typed. The API writes refusals in these same words («يُسعَّر لكل
 * شهر»), so the label the form draws and the sentence the server sends have to come out
 * of one object or the operator is corrected in vocabulary the screen never used.
 */
export const PAY_RATE_KIND_AR: Record<string, string> = PAY_RATE_KIND_LABEL_AR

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
  opening_balance_plans: 'خطط الأرصدة الافتتاحية',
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

export { ApiError }
