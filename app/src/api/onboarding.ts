import { useContext } from 'react'
import {
  QueryClient,
  QueryClientContext,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import { ulid } from 'ulid'
import type {
  AttendanceType,
  DocumentKind,
  MobilizationInvalidReason,
  MobilizationMatchKey,
  MobilizationOutcome,
  OcrSuggestionField,
  OnboardingStatus,
} from '@tajwal/contracts'
import { ApiError, api } from './client'

/**
 * Hooks over `kernel/identity/onboarding` — E-7 «التسجيل الميداني» and E-8 «كشف
 * المباشرات» (spec §2.4, §4, §5). Shaped exactly like `./rules.ts`, which is the
 * reference module; three things are worth stating once, at the top.
 *
 *   Every hook survives being called with NO `<QueryClientProvider>` above it.
 *   `app/test/render.test.tsx` mounts all 81 screens directly — no provider, no
 *   session — so a wired screen must not crash that smoke test. See
 *   `useAmbientClient` below, copied from `rules.ts` for the same reason it exists
 *   there.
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

// ── the provider-less render-smoke-test escape hatch ────────────────────────

/**
 * A private, otherwise-inert `QueryClient`. `useQuery`/`useMutation` accept an explicit
 * client as their SECOND argument in TanStack Query v5, which bypasses `useContext`
 * entirely — so a hook below always has a client to call, whether or not an ancestor
 * mounted `<QueryClientProvider>`. When one is mounted (the real app's `main.tsx`, or a
 * test's own wrapper) that REAL client is what gets used. This fallback is reached only
 * in `render.test.tsx`'s bare `<C screen={s} />` mount, where `enabled: hasProvider`
 * additionally keeps every query from ever firing a real `fetch`.
 */
const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

// ── multipart, which `client.ts` deliberately does not do ───────────────────

/**
 * `POST` a `FormData` body.
 *
 * `client.ts` sets `content-type: application/json` and `JSON.stringify`s whatever it is
 * given, and a `File` has no enumerable properties — `JSON.stringify(file)` is `{}`, so
 * routing a photograph through `api.post()` uploads an empty document and gets a 200 for
 * it. `POST /onboarding/{id}/documents` is multipart (`FileInterceptor('file')` reads the
 * part named `file`, `uploadDocumentSchema` reads `kind` beside it), so the boundary has
 * to be the browser's to choose and the content type has to be left unset.
 *
 * This duplicates `client.ts`'s envelope handling rather than extending it because
 * `client.ts` is outside this task's change list; it should grow a `postForm` and this
 * should collapse into it (flagged in the P1-T16 handover). Everything else is kept
 * identical on purpose: same base, same cookie credentials, same `Idempotency-Key` on
 * every non-GET (CONVENTIONS §4), same typed `ApiError`.
 */
const BASE_URL = '/api'

async function postMultipart<T>(path: string, form: FormData, idempotencyKey?: string): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method: 'POST',
      credentials: 'include',
      // No `content-type`: the browser adds `multipart/form-data; boundary=…` itself,
      // and a hand-set one produces a part the server cannot split.
      headers: { 'Idempotency-Key': idempotencyKey ?? ulid() },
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
    parsed = raw ? (JSON.parse(raw) as unknown) : undefined
  } catch {
    parsed = undefined
  }

  if (!response.ok) {
    const envelope =
      typeof parsed === 'object' && parsed !== null && 'code' in parsed
        ? (parsed as Record<string, unknown>)
        : undefined
    throw new ApiError({
      status: response.status,
      code: typeof envelope?.['code'] === 'string' ? envelope['code'] : `HttpError${response.status}`,
      messageAr: typeof envelope?.['message_ar'] === 'string' ? envelope['message_ar'] : '',
      messageEn:
        typeof envelope?.['message_en'] === 'string'
          ? envelope['message_en']
          : response.statusText || 'request failed',
      details:
        typeof envelope?.['details'] === 'object' && envelope?.['details'] !== null
          ? (envelope['details'] as Record<string, unknown>)
          : undefined,
      traceId: typeof envelope?.['trace_id'] === 'string' ? envelope['trace_id'] : undefined,
    })
  }

  return parsed as T
}

// ── shapes (CONVENTIONS §4 envelope; snake_case off the Zod schemas) ────────

/** The list envelope every list endpoint returns. Same shape as `rules.ts`'s. */
export type ListResponse<T> = { rows: T[]; total_row_count: number; totals: Record<string, unknown> }

/** `OcrSuggestion` — `packages/contracts/src/onboarding.ts`. */
export type OcrSuggestion = {
  field: OcrSuggestionField
  value: string
  /** Whole percent, 0–100. A suggestion is never a verdict, whatever the number says. */
  confidence: number
  /** Never true from a provider: `accepted` is what a HUMAN sets by confirming. */
  accepted: boolean
}

/** `OcrSuggestions` — the `ocr_suggestions` jsonb, and `POST …/ocr`'s whole response. */
export type OcrSuggestions = {
  document_id: string
  provider: string
  fields: OcrSuggestion[]
}

/**
 * An `onboarding_draft` row as `mapOnboardingDraft` sends it.
 *
 * Note what is NOT on it: no name, no national id, no birth date. Those columns live on
 * the `person` the draft created and `GET /onboarding/{id}` does not project them — a
 * screen that renders `draft.name_ar` shows a blank card.
 */
export type OnboardingDraft = {
  id: string
  person_id: string
  site_id: string
  submitted_by: string
  submitted_at: string | null
  status: OnboardingStatus
  reviewed_by: string | null
  reviewed_at: string | null
  rejection_reason: string | null
  ocr_suggestions: OcrSuggestions | null
}

/** `PersonDocument` — the row `writePersonDocument` inserts; the bytes are on a volume. */
export type PersonDocument = {
  id: string
  person_id: string
  kind: DocumentKind
  object_key: string
  content_type: string
  uploaded_by: string
  uploaded_at: string
  verified_by: string | null
  verified_at: string | null
  ocr_fields: OcrSuggestions | null
  expires_on: string | null
  archived_at: string | null
}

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

/** `createOnboardingSchema`'s input. `site_id`, `name_ar` and `hire_date` are required. */
export type CreateOnboardingBody = {
  site_id: string
  name_ar: string
  /** `yyyy-MM-dd`, and nothing else — case A10 kept hire dates inside the name string. */
  hire_date: string
  name_en?: string | null
  national_id?: string | null
  passport_no?: string | null
  nationality_id?: string | null
  birth_date?: string | null
  phone?: string | null
}

/** `updateOnboardingSchema` = `createOnboardingSchema.partial()` — nine keys, no more. */
export type UpdateOnboardingBody = Partial<CreateOnboardingBody>

/** The three gates a man passes before he is on site. */
export type MobilizationReadiness = { medical: boolean; safety: boolean; equipment: boolean }

/** `mobilizationRowSchema` — one row of «كشف المباشرات» as it is pasted or typed. */
export type MobilizationRowInput = {
  /** 1-based, the OPERATOR's own row number; `(batch_id, row_no)` is the primary key. */
  row_no: number
  name_ar: string
  national_id: string | null
  id_or_passport: string | null
  job_title_id: string | null
  grade_id: string | null
  /** A decimal STRING, never a JS number (INV-5). */
  daily_rate: string | null
  start_date: string | null
  readiness: MobilizationReadiness
  notes: string | null
}

/** `mobilizationRowPreviewSchema` — the submitted row plus what the SERVER decided. */
export type MobilizationRowPreview = MobilizationRowInput & {
  outcome: MobilizationOutcome
  invalid_reasons: MobilizationInvalidReason[]
  /** Which id key decided the row. There is no `name` member and never will be (INV-8). */
  matched_on: MobilizationMatchKey | null
  person_id: string | null
  candidate_person_id: string | null
  contract_id: string | null
}

/** One count per `MOBILIZATION_OUTCOMES` member; they account for every row (INV-9). */
export type MobilizationCounts = Record<MobilizationOutcome, number>

export type MobilizationPreview = {
  batch_id: string
  site_id: string
  work_package_id: string | null
  department_id: string | null
  attendance_type: AttendanceType
  status: 'previewed' | 'committed' | 'abandoned'
  rows: MobilizationRowPreview[]
  counts: MobilizationCounts
  /** INV-9: over the whole batch, not over what fitted on the screen. */
  total_row_count: number
  /** The operator's receipt. Commit sends it back; a stale one is refused with 409. */
  preview_hash: string
}

/** `createMobilizationBatchSchema` — the sheet plus where it lands. */
export type CreateMobilizationBatchBody = {
  site_id: string
  work_package_id: string | null
  department_id: string | null
  /** Required with NO default: a silent one is how a crew of شفتات becomes يوميات. */
  attendance_type: AttendanceType
  rows: MobilizationRowInput[]
}

/** `mobilizationCommitRowSchema` — what commit did with one row. */
export type MobilizationCommitRow = {
  row_no: number
  outcome: MobilizationOutcome
  /** False for `duplicate_candidate` and `invalid`: the row stays for a human to settle. */
  committed: boolean
  person_id: string | null
  contract_id: string | null
}

export type MobilizationCommitResult = {
  batch_id: string
  preview_hash: string
  rows: MobilizationCommitRow[]
  counts: MobilizationCounts
  total_row_count: number
}

/**
 * `GET /sites` — `SiteRow` (`contracts/src/org.ts`), narrowed to what E-7's site select
 * needs. The org lookups are P1-T12's brief; this reads the endpoint rather than
 * inventing a second copy of it, and the extra columns simply come along in the JSON.
 */
export type SiteRow = {
  id: string
  code: string
  name_ar: string
  name_en: string | null
}

// ── query keys ────────────────────────────────────────────────────────────

const KEYS = {
  drafts: (status?: OnboardingStatus) => ['onboarding', 'list', status ?? 'all'] as const,
  draft: (id: string | undefined) => ['onboarding', 'detail', id] as const,
  batch: (id: string | undefined) => ['mobilization', 'batch', id] as const,
  sites: () => ['sites', 'list'] as const,
}

// ── reads ─────────────────────────────────────────────────────────────────

/** `GET /onboarding?status=` — HR's review queue. `total_row_count` spans the set (INV-9). */
export function useOnboardingDrafts(
  status?: OnboardingStatus,
): UseQueryResult<ListResponse<OnboardingDraft>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.drafts(status),
      queryFn: () => api.get<ListResponse<OnboardingDraft>>(status ? `/onboarding?status=${status}` : '/onboarding'),
      enabled: hasProvider,
    },
    client,
  )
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
export function useSites(): UseQueryResult<ListResponse<SiteRow>, ApiError> {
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
        return postMultipart<PersonDocument>(`/onboarding/${draftId}/documents`, form)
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
