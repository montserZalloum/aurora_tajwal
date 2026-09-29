import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  AttendanceType,
  CreateMobilizationBatchInput,
  CreateOnboardingInput,
  DocumentKind,
  MobilizationBatchStatus,
  MobilizationCommitResult,
  MobilizationCommitRow,
  MobilizationInvalidReason,
  MobilizationMatchKey,
  MobilizationOutcome,
  MobilizationPreview,
  MobilizationPreviewCounts,
  MobilizationRow,
  MobilizationRowPreview,
  OcrSuggestion,
  OcrSuggestions,
  OnboardingDraft,
  OnboardingStatus,
  PersonDocument,
  Readiness,
  SiteRow,
  UpdateOnboardingInput,
  OnboardingCandidate,
} from '@tajwal/contracts'
import { onboardingCandidatesResponseSchema } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'
import type { ListResponse } from './query-plumbing'
import type { PageParams } from './query-plumbing'

/**
 * Hooks over `kernel/identity/onboarding` — E-7 «التسجيل الميداني» and E-8 «كشف
 * المباشرات» (spec §2.4, §4, §5). Shaped exactly like `./rules.ts`, which is the
 * reference module; three things are worth stating once, at the top.
 *
 *   Every hook survives being called with NO `<QueryClientProvider>` above it.
 *   `app/test/render.test.tsx` mounts all 81 screens directly — no provider, no
 *   session — so a wired screen must not crash that smoke test. See
 *   `./query-plumbing.ts`, which exists for the same reason it did in `rules.ts`.
 *
 *   A daily rate is a STRING end to end. `mobilizationRowSchema.daily_rate` is
 *   `positiveMoneyString` over a `NUMERIC(18,4)` column: "40.0000" leaves the tablet
 *   as "40.0000" and nothing in this file — or in a caller — runs `Number()` over it
 *   (INV-5). A9 is what happens when a number reaches a contract without a decision
 *   behind it.
 *
 *   A machine may present evidence and may not reach a verdict (INV-8). `useOcrSuggest`
 *   is a mutation that RETURNS suggestions; it writes nothing. The engineer's confirmed
 *   values travel afterwards on `useUpdateOnboarding`, with a human behind them.
 */

// ── shapes (CONVENTIONS §4 envelope; snake_case off the Zod schemas) ────────

/** The list envelope every list endpoint returns — re-exported from `./query-plumbing`. */
export type { ListResponse }

export type {
  AttendanceType,
  CreateMobilizationBatchInput,
  CreateOnboardingInput,
  DocumentKind,
  MobilizationBatchStatus,
  MobilizationCommitResult,
  MobilizationCommitRow,
  MobilizationInvalidReason,
  MobilizationMatchKey,
  MobilizationOutcome,
  MobilizationPreview,
  MobilizationPreviewCounts,
  MobilizationRow,
  MobilizationRowPreview,
  OcrSuggestion,
  OcrSuggestions,
  OnboardingDraft,
  OnboardingStatus,
  PersonDocument,
  Readiness,
  SiteRow,
  UpdateOnboardingInput,
}

/** Keep the API module's established names while sourcing their shapes from contracts. */
export type CreateOnboardingBody = CreateOnboardingInput
export type UpdateOnboardingBody = UpdateOnboardingInput
export type MobilizationReadiness = Readiness
export type MobilizationRowInput = MobilizationRow
export type MobilizationCounts = MobilizationPreviewCounts
export type CreateMobilizationBatchBody = CreateMobilizationBatchInput

/**
 * `POST /onboarding/{id}/approve`'s answer — `OnboardingApproval` from
 * `kernel/identity/onboarding/index.ts`. It is a plain service type and not a Zod schema,
 * so it is **camelCase** while everything around it is snake_case: a client that guesses
 * `master_job_number` renders an empty job number for a man who has one.
 */
export type OnboardingApproval = {
  draft: OnboardingDraft
  personId: string
  masterJobNumber: string
}

// ── query keys ────────────────────────────────────────────────────────────

const KEYS = {
  drafts: (status: OnboardingStatus | undefined, page: PageParams) =>
    ['onboarding', 'list', status ?? 'all', page.page, page.limit] as const,
  draft: (id: string | undefined) => ['onboarding', 'detail', id] as const,
  batch: (id: string | undefined) => ['mobilization', 'batch', id] as const,
  sites: () => ['sites', 'list'] as const,
}

/** E-7 checks the scoped, server-normalised name immediately before draft creation. */
export async function findOnboardingCandidates(nameAr: string): Promise<OnboardingCandidate[]> {
  const response = await api.get<unknown>(`/onboarding/candidates?name_ar=${encodeURIComponent(nameAr)}`)
  return onboardingCandidatesResponseSchema.parse(response).rows
}

// ── reads ─────────────────────────────────────────────────────────────────

/**
 * `GET /onboarding?status=` — HR's review queue. `total_row_count` spans the set (INV-9).
 *
 * `options.enabled` lets E-7 keep the queue request off the wire until the
 * signed-in user actually holds `identity.onboarding.approve` and the capture flow
 * is closed; it is additive and defaults on, so the two-argument callers are
 * unchanged.
 */
export function useOnboardingDrafts(
  status?: OnboardingStatus,
  page: PageParams = OPTION_PAGE,
  options?: { enabled?: boolean },
): UseQueryResult<ListResponse<OnboardingDraft>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<ListResponse<OnboardingDraft>, ApiError>(
    {
      queryKey: KEYS.drafts(status, page),
      queryFn: () => api.get<ListResponse<OnboardingDraft>>(`/onboarding${qs({ status }, page)}`),
      enabled: hasProvider && (options?.enabled ?? true),
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/** `GET /onboarding/{id}` — the draft row. */
export function useOnboardingDraft(id: string | undefined): UseQueryResult<OnboardingDraft, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.draft(id),
      queryFn: () => api.get<OnboardingDraft>(`/onboarding/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/**
 * `GET /mobilization/batches/{id}` — the STORED preview and its hash, unchanged. The
 * service is explicit that it does not recompute: E-8 re-opens a batch on a tablet that
 * went offline mid-review, and a re-read that recomputed would hand back a hash the
 * operator never approved. It is also what a 409 `PreviewStale` sends the screen back to,
 * on the `details.batch_id` the refusal names.
 */
export function useMobilizationBatch(
  batchId: string | undefined,
): UseQueryResult<MobilizationPreview, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.batch(batchId),
      queryFn: () => api.get<MobilizationPreview>(`/mobilization/batches/${batchId}`),
      enabled: hasProvider && !!batchId,
    },
    client,
  )
}

/** `GET /sites` — the one assignment `createOnboardingSchema` carries (P1-T12's endpoint). */
export function useSites(): UseQueryResult<ListResponse<SiteRow>, ApiError> & { truncated: boolean } {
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

// ── E-7 mutations ─────────────────────────────────────────────────────────

/**
 * `POST /onboarding` — creates the draft AND `person(status = 'draft')` in one
 * transaction. The person has no master job number and, by the 0106 trigger, cannot hold
 * a contract until HR approves him.
 */
export function useCreateOnboarding(): UseMutationResult<OnboardingDraft, ApiError, CreateOnboardingBody> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateOnboardingBody) => api.post<OnboardingDraft>('/onboarding', body),
      onSuccess: (draft) => {
        client.setQueryData(KEYS.draft(draft.id), draft)
        void client.invalidateQueries({ queryKey: ['onboarding', 'list'] })
      },
    },
    client,
  )
}

/**
 * `PUT /onboarding/{id}` — the engineer's corrections after OCR: a SUBSET, not a
 * replacement. `updateOnboardingSchema` is a non-strict object, so a key it does not
 * carry is stripped IN SILENCE — the engineer picks a job title, the screen says saved,
 * and nothing anywhere recorded it. Callers send only the nine keys above.
 */
export function useUpdateOnboarding(): UseMutationResult<
  OnboardingDraft,
  ApiError,
  { draftId: string; body: UpdateOnboardingBody }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ draftId, body }: { draftId: string; body: UpdateOnboardingBody }) =>
        api.put<OnboardingDraft>(`/onboarding/${draftId}`, body),
      onSuccess: (draft) => {
        client.setQueryData(KEYS.draft(draft.id), draft)
      },
    },
    client,
  )
}

/**
 * `POST /onboarding/{id}/documents` — multipart, the part named `file`, `kind` beside it.
 * The bytes go to the ObjectStore and `person_document` keeps only the key (PD-2); the
 * row hangs off the draft's PERSON, so the documents survive approval without being moved.
 */
export function useUploadOnboardingDocument(): UseMutationResult<
  PersonDocument,
  ApiError,
  { draftId: string; kind: DocumentKind; file: File }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ draftId, kind, file }: { draftId: string; kind: DocumentKind; file: File }) => {
        const form = new FormData()
        form.append('file', file)
        form.append('kind', kind)
        return api.postMultipart<PersonDocument>(`/onboarding/${draftId}/documents`, form)
      },
    },
    client,
  )
}

/**
 * `POST /onboarding/{id}/ocr {document_id}` — runs the stub over an uploaded document and
 * stores the suggestions on the draft. It FILLS A FORM: not one person column is written
 * from it and `accepted` stays false until a human confirms the reading (INV-8). The
 * `document_id` is the SERVER's ULID, minted by the upload — a local index, a filename or
 * a tile key asks the server to read a document that does not exist.
 */
export function useOcrSuggest(): UseMutationResult<
  OcrSuggestions,
  ApiError,
  { draftId: string; documentId: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ draftId, documentId }: { draftId: string; documentId: string }) =>
        api.post<OcrSuggestions>(`/onboarding/${draftId}/ocr`, { document_id: documentId }),
    },
    client,
  )
}

/**
 * `POST /onboarding/{id}/submit` — NO body. `submitOnboardingSchema` is a strict empty
 * object: the draft's own fields ARE the payload, and sending the form again here is how
 * the last correction silently wins over the one before it.
 */
export function useSubmitOnboarding(): UseMutationResult<OnboardingDraft, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (draftId: string) => api.post<OnboardingDraft>(`/onboarding/${draftId}/submit`),
      onSuccess: (draft) => {
        client.setQueryData(KEYS.draft(draft.id), draft)
        void client.invalidateQueries({ queryKey: ['onboarding', 'list'] })
      },
    },
    client,
  )
}

/**
 * `POST /onboarding/{id}/approve` — NO body. Approval assigns the master job number and
 * moves the person to `probation`; neither is the client's to choose, and a job number
 * the caller could name is a job number two callers can name.
 */
export function useApproveOnboarding(): UseMutationResult<OnboardingApproval, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (draftId: string) => api.post<OnboardingApproval>(`/onboarding/${draftId}/approve`),
      onSuccess: (approval) => {
        client.setQueryData(KEYS.draft(approval.draft.id), approval.draft)
        void client.invalidateQueries({ queryKey: ['onboarding', 'list'] })
      },
    },
    client,
  )
}

/**
 * `POST /onboarding/{id}/reject {reason}` — 422 `ReasonRequired` without one (PD-44).
 * The reason is passed through unchanged: this hook never defaults a blank one to satisfy
 * the shape, because «مرفوض» sends the engineer on the far end nothing to act on.
 */
export function useRejectOnboarding(): UseMutationResult<
  OnboardingDraft,
  ApiError,
  { draftId: string; reason: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ draftId, reason }: { draftId: string; reason: string }) =>
        api.post<OnboardingDraft>(`/onboarding/${draftId}/reject`, { reason }),
      onSuccess: (draft) => {
        client.setQueryData(KEYS.draft(draft.id), draft)
        void client.invalidateQueries({ queryKey: ['onboarding', 'list'] })
      },
    },
    client,
  )
}

// ── E-8 mutations ─────────────────────────────────────────────────────────

/**
 * `POST /mobilization/batches` — the rows in, the PREVIEW out. It creates nobody
 * (CONVENTIONS §4: no bulk change without a preview, and the preview has to be OF the
 * thing that will actually be applied).
 */
export function useCreateMobilizationBatch(): UseMutationResult<
  MobilizationPreview,
  ApiError,
  CreateMobilizationBatchBody
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateMobilizationBatchBody) =>
        api.post<MobilizationPreview>('/mobilization/batches', body),
      onSuccess: (preview) => {
        client.setQueryData(KEYS.batch(preview.batch_id), preview)
      },
    },
    client,
  )
}

/**
 * `POST /mobilization/batches/{id}/commit {preview_hash}` — applies exactly the previewed
 * outcomes, or refuses with 409 `PreviewStale` and applies nothing.
 *
 * The body carries the hash the SERVER issued and nothing else:
 * `commitMobilizationBatchSchema` is a `strictObject` of one key, because anything else
 * in it would be a change nobody previewed. Case A6 is the argument — 456 rows is more
 * than anybody re-reads, and a bulk action that applies something other than what was
 * previewed is worse than one that fails.
 */
export function useCommitMobilizationBatch(): UseMutationResult<
  MobilizationCommitResult,
  ApiError,
  { batchId: string; previewHash: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ batchId, previewHash }: { batchId: string; previewHash: string }) =>
        api.post<MobilizationCommitResult>(`/mobilization/batches/${batchId}/commit`, {
          preview_hash: previewHash,
        }),
      onSuccess: (result) => {
        // The batch has moved to `committed`; the stored preview is no longer what a
        // re-read would show, so it is invalidated rather than patched from here.
        void client.invalidateQueries({ queryKey: KEYS.batch(result.batch_id) })
      },
    },
    client,
  )
}
