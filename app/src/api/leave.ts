import {
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  CreateLeaveBalanceOpeningInput,
  CreateLeaveCorrectionInput,
  CreateLeaveRequestInput,
  CreateLeaveTypeInput,
  DecideLeaveRequestInput,
  DecideLeaveCorrectionInput,
  DocumentKind,
  LeaveBalanceOpeningResponse,
  LeaveCorrectionPreview,
  LeaveCorrectionResponse,
  LeaveCorrectionsResponse,
  LeaveBalancesResponse as ContractLeaveBalancesResponse,
  LeaveRequestApproveResponse,
  LeaveRequestResponse,
  LeaveRequestsResponse as ContractLeaveRequestsResponse,
  LeaveTypeResponse,
  LeaveTypesResponse,
  PersonDocument,
  ReasonListItemRow,
  UpdateLeaveTypeInput,
} from '@tajwal/contracts'
import type { LeaveRequestListTotals } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, keepPreviousWithin } from './query-plumbing'
import type { PageParams } from './query-plumbing'

/**
 * Hooks over `/leave-types`, `/leave-balances` and `/leave-requests` (phase-5
 * spec §4; A-7, P-5). The shapes are `packages/contracts/src/payroll/leave.ts`'s
 * and `rows.ts`'s verbatim — leave days and percentages cross the wire as decimal
 * STRINGS (INV-5) and are never reparsed here or in a caller.
 *
 * Same shape as `./classification.ts` / `./queues.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * Every list is the CONVENTIONS §4 envelope (`{rows, total_row_count}`); a screen
 * renders `total_row_count`, never `rows.length` (PD-94).
 *
 * Two reads the landing controller does not yet expose are served under
 * P5-FIX-01 and are targeted here anyway: `GET /leave-types/{id}` (the A-7 tier
 * editor's single-type read — the landed controller has list/POST/PUT only) and
 * `GET /leave-requests?person=&as_of=` (P-5's worklist — the landed controller has
 * POST plus the three decisions only). `LeaveRequestsResponse` is the envelope
 * CONVENTIONS §4 prescribes for that read; no Zod schema for it exists in
 * `packages/contracts` yet, so the type lives here and is reported.
 *
 * The evidence document rides the PHASE-0 object store: the only HTTP surface
 * over it is `POST /persons/{id}/documents` (multipart, `packages/contracts`'s
 * `uploadDocumentSchema` metadata beside the `file` part), which answers a
 * `PersonDocument` whose `object_key` is the key the approval states in its
 * `document_key`. `useUploadLeaveDocument` wraps exactly that route through the
 * shared `client.ts` `postMultipart` (same Idempotency-Key / ApiError handling).
 */

// ── the contracts' payload shapes, re-exported so the page imports one module ─

export type {
  CreateLeaveBalanceOpeningInput,
  CreateLeaveCorrectionInput,
  CreateLeaveRequestInput,
  CreateLeaveTypeInput,
  DecideLeaveRequestInput,
  DecideLeaveCorrectionInput,
  DocumentKind,
  LeaveAccrualRule,
  LeaveAccrualWindow,
  LeaveBalanceOpeningResponse,
  LeaveBalanceRow,
  LeaveCorrectionRow,
  LeaveCorrectionPreview,
  LeaveCorrectionResponse,
  LeaveCorrectionsResponse,
  LeaveContiguityError,
  LeaveRequestApproveResponse,
  LeaveRequestResponse,
  LeaveRequestRow,
  LeaveRequestStatus,
  LeaveTierInput,
  LeaveTierRow,
  LeaveTypeResponse,
  LeaveTypeRow,
  LeaveTypesResponse,
  PersonDocument,
  UpdateLeaveTypeInput,
} from '@tajwal/contracts'

export type LeaveBalancesResponse = ContractLeaveBalancesResponse & { totals: Record<string, unknown> }
export type LeaveRequestsResponse = ContractLeaveRequestsResponse & { totals: LeaveRequestListTotals }

/**
 * `GET /leave-requests?person=&as_of=` — P-5's worklist, added under P5-FIX-01.
 * The list envelope is the contract's `LeaveRequestsResponse` (CONVENTIONS §4).
 */

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  types: (page?: PageParams) => ['leave', 'types', page?.page ?? null, page?.limit ?? null] as const,
  type: (id: string | null | undefined) => ['leave', 'type', id ?? null] as const,
  balances: (person: string | null | undefined, asOf: string | null | undefined, page: PageParams) =>
    ['leave', 'balances', person ?? null, asOf ?? null, page.page, page.limit] as const,
  requests: (person: string | null | undefined, asOf: string | null | undefined, status: string | undefined, page: PageParams) =>
    ['leave', 'requests', person ?? null, asOf ?? null, status ?? null, page.page, page.limit] as const,
  corrections: (person: string | null | undefined, page: PageParams = OPTION_PAGE) =>
    ['leave', 'corrections', person ?? null, page.page, page.limit] as const,
  correctionsAll: (person: string | null | undefined) => ['leave', 'corrections-all', person ?? null] as const,
  correctionPreview: (requestId: string | null | undefined, draft?: Pick<CreateLeaveCorrectionInput, 'kind' | 'ranges'>) =>
    ['leave', 'correction-preview', requestId ?? null, draft?.kind ?? null, JSON.stringify(draft?.ranges ?? [])] as const,
  correctionReasons: () => ['leave', 'correction-reasons'] as const,
  /** The prefix every leave read shares — a write invalidates them together. */
  all: () => ['leave'] as const,
}

export function useLeaveCorrections(
  person: string | null | undefined,
  page: PageParams = OPTION_PAGE,
): UseQueryResult<LeaveCorrectionsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.corrections(person, page),
      queryFn: () => api.get<LeaveCorrectionsResponse>(`/leave-corrections${qs({ person: person ?? undefined }, page)}`),
      enabled: hasProvider && !!person,
      ...keepPreviousWithin(person),
    },
    client,
  )
}

export function useAllLeaveCorrections(person: string | null | undefined): UseQueryResult<LeaveCorrectionsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.correctionsAll(person),
      queryFn: async () => {
        const limit = 100
        const fetchPage = (page: number) => api.get<LeaveCorrectionsResponse>(
          `/leave-corrections${qs({ person: person ?? undefined }, { page, limit })}`,
        )
        const first = await fetchPage(1)
        const pages = Math.ceil(first.total_row_count / limit)
        if (pages <= 1) return first
        const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, index) => fetchPage(index + 2)))
        return { ...first, rows: [
          ...first.rows,
          ...rest.flatMap((response) => response.rows),
        ] }
      },
      enabled: hasProvider && !!person,
    },
    client,
  )
}

export function useLeaveCorrectionPreview(
  requestId: string | null | undefined,
  draft?: Pick<CreateLeaveCorrectionInput, 'kind' | 'ranges'>,
): UseQueryResult<LeaveCorrectionPreview, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.correctionPreview(requestId, draft),
      queryFn: () => api.get<LeaveCorrectionPreview>(
        `/leave-requests/${requestId}/correction-preview${qs({
          kind: draft?.kind,
          ranges: draft?.kind === 'replace' ? JSON.stringify(draft.ranges) : undefined,
        })}`,
      ),
      enabled: hasProvider && !!requestId,
    },
    client,
  )
}

export function useLeaveCorrectionReasons(): UseQueryResult<{ rows: ReasonListItemRow[] }, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.correctionReasons(),
      queryFn: () => api.get<{ rows: ReasonListItemRow[] }>(`/lookups/leave-correction-reasons${qs({}, OPTION_PAGE)}`),
      enabled: hasProvider,
    },
    client,
  )
}

export function useProposeLeaveCorrection(): UseMutationResult<
  LeaveCorrectionResponse,
  ApiError,
  { leaveRequestId: string; body: CreateLeaveCorrectionInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ leaveRequestId, body }) => api.post<LeaveCorrectionResponse>(`/leave-requests/${leaveRequestId}/corrections`, body),
      onSuccess: () => { void client.invalidateQueries({ queryKey: KEYS.all() }) },
    },
    client,
  )
}

export type LeaveCorrectionDecision = 'approve' | 'reject' | 'withdraw'

export function useDecideLeaveCorrection(): UseMutationResult<
  LeaveCorrectionResponse,
  ApiError,
  { correctionId: string; decision: LeaveCorrectionDecision; body: DecideLeaveCorrectionInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ correctionId, decision, body }) =>
        decision === 'approve'
          ? api.post<LeaveCorrectionResponse>(`/leave-corrections/${correctionId}/approve`, body)
          : decision === 'reject'
            ? api.post<LeaveCorrectionResponse>(`/leave-corrections/${correctionId}/reject`, body)
            : api.post<LeaveCorrectionResponse>(`/leave-corrections/${correctionId}/withdraw`, body),
      onSuccess: () => { void client.invalidateQueries({ queryKey: KEYS.all() }) },
    },
    client,
  )
}

// ── the reads ────────────────────────────────────────────────────────────────

/** `GET /leave-types` → `{rows, total_row_count}` (spec §4; A-7). */
export function useLeaveTypes(page?: PageParams): UseQueryResult<LeaveTypesResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const requestPage = page ?? OPTION_PAGE
  const query = useQuery<LeaveTypesResponse, ApiError>(
    {
      queryKey: KEYS.types(requestPage),
      queryFn: () => api.get<LeaveTypesResponse>(`/leave-types${qs({}, requestPage)}`),
      enabled: hasProvider,
    },
    client,
  )
  return { ...query, truncated: truncatedOf(query.data) }
}

/**
 * `GET /leave-types/{id}` → `{leave_type, tiers, window_kind, contiguity_errors}`
 * (P5-FIX-01; the PUT sibling's schema). A-7's tier editor reads its ladder from
 * here — the list carries no tiers. No request leaves while no type is chosen.
 */
export function useLeaveType(
  id: string | null | undefined,
): UseQueryResult<LeaveTypeResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.type(id),
      queryFn: () => api.get<LeaveTypeResponse>(`/leave-types/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/**
 * `GET /leave-balances?person=&as_of=` → `{rows, total_row_count}` (spec §4; P-5).
 * Both parameters are required by `leaveBalancesQuerySchema`, so no request leaves
 * until both are named.
 */
export function useLeaveBalances(
  person: string | null | undefined,
  asOf: string | null | undefined,
  page: PageParams = OPTION_PAGE,
): UseQueryResult<LeaveBalancesResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<LeaveBalancesResponse, ApiError>(
    {
      queryKey: KEYS.balances(person, asOf, page),
      queryFn: () =>
        api.get<LeaveBalancesResponse>(`/leave-balances${qs({ person: person ?? undefined, as_of: asOf ?? undefined }, page)}`),
      enabled: hasProvider && !!person && !!asOf,
      ...keepPreviousWithin(person),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/** `GET /leave-requests?person=&as_of=` — the worklist (P5-FIX-01). */
export function useLeaveRequests(
  person: string | null | undefined,
  asOf: string | null | undefined,
  params: { status?: string; page?: number; limit?: number } = {},
): UseQueryResult<LeaveRequestsResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page: PageParams = {
    page: paged ? params.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params.limit ?? 50 : OPTION_PAGE.limit,
  }
  const result = useQuery<LeaveRequestsResponse, ApiError>(
    {
      queryKey: KEYS.requests(person, asOf, params.status, page),
      queryFn: () =>
        api.get<LeaveRequestsResponse>(`/leave-requests${qs({ person: person ?? undefined, as_of: asOf ?? undefined }, page)}`),
      enabled: hasProvider && !!person && !!asOf,
      ...keepPreviousWithin(person),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the writes ───────────────────────────────────────────────────────────────

/** `POST /leave-types` (`createLeaveTypeSchema`) → the saved type, tiers and window. */
export function useCreateLeaveType(): UseMutationResult<
  LeaveTypeResponse,
  ApiError,
  CreateLeaveTypeInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateLeaveTypeInput) =>
        api.post<LeaveTypeResponse>('/leave-types', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `PUT /leave-types/{id}` (`updateLeaveTypeSchema`: the full type minus the
 * immutable kind, its ladder and its window) → the saved type. A save is one
 * transaction; the server replaces the ladder as a set and answers 422 with
 * `details.errors[]` when a condition's days are not contiguous.
 */
export function useUpdateLeaveType(): UseMutationResult<
  LeaveTypeResponse,
  ApiError,
  { id: string; body: UpdateLeaveTypeInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdateLeaveTypeInput }) =>
        api.put<LeaveTypeResponse>(`/leave-types/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /leave-balances/opening` (`createLeaveBalanceOpeningSchema`) — phase 8. */
export function useCreateLeaveBalanceOpening(): UseMutationResult<
  LeaveBalanceOpeningResponse,
  ApiError,
  CreateLeaveBalanceOpeningInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateLeaveBalanceOpeningInput) =>
        api.post<LeaveBalanceOpeningResponse>('/leave-balances/opening', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /leave-requests` (`createLeaveRequestSchema`) → the created request. */
export function useCreateLeaveRequest(): UseMutationResult<
  LeaveRequestResponse,
  ApiError,
  CreateLeaveRequestInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateLeaveRequestInput) =>
        api.post<LeaveRequestResponse>('/leave-requests', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** The three decisions share one route shape and one body (`decideLeaveRequestSchema`). */
export type LeaveDecision = 'approve' | 'reject' | 'cancel'

/**
 * `POST /leave-requests/{id}/approve | reject | cancel`
 * (`decideLeaveRequestSchema`: `{note, document_key, condition_kind}`) → the
 * request, the tier applied PER DAY and the cap-at-balance flag. PD-372: an
 * approval STATES the `condition_kind` its evidence supports; an evidence-requiring
 * condition with no `document_key` is a 422 that the screen renders verbatim.
 */
export function useDecideLeaveRequest(): UseMutationResult<
  LeaveRequestApproveResponse,
  ApiError,
  { id: string; decision: LeaveDecision; body: DecideLeaveRequestInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      // Three literal routes (the router serves approve/reject/cancel by name, never a
      // dynamic verb segment), so the wired-routes gate can match each one.
      mutationFn: ({ id, decision, body }: { id: string; decision: LeaveDecision; body: DecideLeaveRequestInput }) =>
        decision === 'approve'
          ? api.post<LeaveRequestApproveResponse>(`/leave-requests/${id}/approve`, body)
          : decision === 'reject'
            ? api.post<LeaveRequestApproveResponse>(`/leave-requests/${id}/reject`, body)
            : api.post<LeaveRequestApproveResponse>(`/leave-requests/${id}/cancel`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * The evidence document: `POST /persons/{id}/documents` — multipart over the
 * PHASE-0 object store (`FileInterceptor('file')`, `uploadDocumentSchema`'s `kind`
 * beside it), answering the `PersonDocument` row whose `object_key` the approval
 * then states. This is the landed phase-0 upload surface; a leave-specific one
 * does not exist. The key is the SERVER's; the screen never guesses it.
 */
export function useUploadLeaveDocument(): UseMutationResult<
  PersonDocument,
  ApiError,
  { personId: string; file: File; kind?: DocumentKind }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ personId, file, kind }: { personId: string; file: File; kind?: DocumentKind }) => {
        const form = new FormData()
        form.append('file', file)
        form.append('kind', kind ?? 'other')
        return api.postMultipart<PersonDocument>(`/persons/${personId}/documents`, form)
      },
    },
    client,
  )
}
