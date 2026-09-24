import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  AssignQueueItemInput,
  DeferQueueItemInput,
  EscalateQueueItemInput,
  QueueKind,
  ResolveQueueItemInput,
  ReviewQueueActionResult,
  ReviewQueueItemDetail,
  ReviewQueueListResponse,
} from '@tajwal/contracts'
import type { ReviewQueueListTotals } from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'

/**
 * Hooks over the review queue — T-7 «إجراءات تحت التحقق» (P3-T17), against
 * `packages/contracts/src/attendance/queue.ts`'s real types.
 *
 * Same shape as `./attendance.ts` and `./imports.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * BOTH READS LANDED under P3-T26 (8 Sep 2026; PD-179's «spec first» satisfied by
 * `api/test/gates/p3/review-queue-reads.spec.ts`), behind `attendance.queue.manage`
 * (PD-304). The URL strings this client sends (`page`, `age`, `overdue`) are coerced by
 * `queueQuerySchema`'s own preprocessors (PD-303). An error still renders as an
 * `ApiError` callout with `messageAr` + trace id, never a crash. The four POST actions
 * (`{id}/assign|defer|escalate|resolve`) are real routes today, all audited
 * and all behind the `Idempotency-Key` the client already sends on every POST
 * (queue.ts:496-507, CONVENTIONS §4).
 *
 * Three rulings this module exists under, stated once here rather than at each
 * call site:
 *
 *   PD-146 — the kind rail is the `kinds` field of the LIST response, in the
 *   contract's `QUEUE_KINDS` order, never a second fetch and never a
 *   client-side table; `due_after_hours` / `escalates_to_role_name_ar` /
 *   `blocks_close` arrive ON the rail entry from the resolved `queue_sla`
 *   rule, and a `null queue_sla_rule_id` is drawn as «لا توجد قاعدة».
 *
 *   PD-116 — the detail's `admissible_resolutions` is the ONLY source of
 *   resolve buttons; `resolution_ref_field` decides whether one opens a
 *   picker (non-null) or resolves outright (null). A server may NARROW the
 *   list per item; the screen never widens it.
 *
 *   PD-155 — a deferral never moves `due_at`, so the overdue mark stays after
 *   deferring; the screen shows `overdue` from the row and never recomputes
 *   it. No write here ever patches the cache — every mutation invalidates the
 *   `['review-queue']` prefix (list AND item keys share it) and the server
 *   re-answers.
 */

// ── the contracts' payload shapes, re-exported so the page imports one module ─

export type {
  AssignQueueItemInput,
  DeferQueueItemInput,
  EscalateQueueItemInput,
  QueueCandidate,
  QueueEvidence,
  QueueKind,
  QueueSeverity,
  QueueStatus,
  ResolutionKind,
  ResolutionRef,
  ResolveQueueItemInput,
  ReviewQueueActionResult,
  ReviewQueueItemDetail,
  ReviewQueueItemRow,
  ReviewQueueKindRailEntry,
  ReviewQueueListResponse,
} from '@tajwal/contracts'

// ── the queue-kind vocabulary in Arabic, labelled once ───────────────────────

/** The closed queue-kind vocabulary in Arabic — an EXHAUSTIVE `Record<QueueKind, string>`
 *  (T-7's rail, A-19's SLA table, P-1's blocking badges): a kind the contract adds
 *  without a label here is a compile error, never a raw server value printed at a clerk
 *  (a `?? kind` fallback would be exactly that). */
export const QUEUE_KIND_AR: Record<QueueKind, string> = {
  unpaired_punch: 'بصمات غير مقترنة',
  orphan_out: 'بصمة يتيمة',
  over_20h_span: 'امتداد يتجاوز 20 ساعة',
  over_16h_person_day: 'يوم شخص يتجاوز 16 ساعة',
  over_24h_person_day: 'يوم شخص يتجاوز 24 ساعة',
  attribution_ambiguous: 'إسناد ملتبس بين قسمين',
  unknown_badge: 'بطاقة مجهولة',
  ambiguous_badge: 'بطاقة ملتبسة',
  foreign_candidate: 'مرشّح من موقع آخر',
  department_string_mismatch: 'عدم تطابق اسم القسم',
  roster_mismatch: 'عدم تطابق مع الروستر',
  punch_state_breach: 'خرق تسلسل حالات البصمة',
  geographic_implausibility: 'استحالة جغرافية',
  sync_conflict: 'تعارض مزامنة',
  stale_reference_disagreement: 'اختلاف بيانات مرجعية قديمة',
  midnight_ph_choice: 'اختيار منتصف الليل / العطلة',
  unauthorised_overtime: 'عمل إضافي غير مفوَّض',
  cross_statement_duplicate: 'تكرار عبر الكشوف',
  negative_rest_gap: 'فجوة راحة سالبة',
  advance_recovery: 'استرداد سلفة معلّق',
  // phase 5 (spec §3) — raised by the payroll run and its services
  negative_net: 'صافي سالب',
  tax_brackets_missing: 'شرائح الضريبة مفقودة',
  roster_exceeds_nominal: 'الروستر يتجاوز اليوم الاسمي',
  cycle_window_breach: 'حضور خارج نافذة الدورة',
  ss_pot_divergence: 'فارق وعاء الضمان عن الأجر',
  advance_reconciliation_gap: 'فجوة مطابقة السلف',
  // phase 7 (spec §2.2 step 5, §2.7) — raised by the billing run
  billing_no_rate: 'بند بلا سعر بيع',
  billing_correction_choice: 'تصحيح فاتورة بانتظار اختيار العميل',
  classification_missing: 'تصنيف الشهر غير مكتمل',
}

// ── query keys ───────────────────────────────────────────────────────────────

/** `queueQuerySchema`'s filters (queue.ts:472-493) — only defined params are sent. */
export type ReviewQueueParams = {
  kind?: QueueKind
  /** Minimum age in HOURS (the query parameter is hours; the item's own `age` stays
   *  `{ seconds }` — the one boundary where the two units meet, queue.ts:474-479). */
  age?: number
  overdue?: boolean
  assigned?: string
  site?: string
  department?: string
  page?: number
  limit?: number
  /** T-7's aggregate rail selection; the server returns the filtered set. */
  blocksClose?: boolean
}

type ReviewQueueResponse = Omit<ReviewQueueListResponse, 'totals'> & { totals: ReviewQueueListTotals }

const KEYS = {
  list: (params: ReviewQueueParams) =>
    [
      'review-queue',
      'list',
      params.kind ?? null,
      params.age ?? null,
      params.overdue ?? null,
      params.assigned ?? null,
      params.site ?? null,
      params.department ?? null,
      params.page ?? null,
      params.limit ?? null,
      params.blocksClose ?? null,
    ] as const,
  item: (id: string | null | undefined) => ['review-queue', 'item', id ?? null] as const,
  /** The prefix list AND item keys share — a write invalidates both together. */
  all: () => ['review-queue'] as const,
}

// ── the list, with the rail embedded (PD-146 — one round-trip, never two) ────

/**
 * `GET /review-queue?kind=&age=&overdue=&assigned=&site=&department=&blocks_close=&page=&limit=` →
 * `ReviewQueueListResponse` (`rows` · `total_row_count` · `totals` · `kinds`,
 * queue.ts:703-721). Only defined params reach the query string —
 * `queueQuerySchema` is a `strictObject`, so an unknown key is a 422, and an
 * unset filter is simply absent.
 */
export function useReviewQueue(
  params: ReviewQueueParams = {},
): UseQueryResult<ReviewQueueResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page = paged ? params.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params.limit ?? 50 : OPTION_PAGE.limit
  const query = qs(
    {
      kind: params.kind,
      age: params.age === undefined ? undefined : String(params.age),
      overdue: params.overdue ? 'true' : undefined,
      assigned: params.assigned,
      site: params.site,
      department: params.department,
      blocks_close: params.blocksClose ? 'true' : undefined,
    },
    { page, limit },
  )
  const result = useQuery<ReviewQueueResponse, ApiError>(
    {
      queryKey: KEYS.list({ ...params, page, limit }),
      // A flat template, not a nested one: `wired-routes-exist.spec.ts`'s extractor reads the
      // literal and a nested `${…}` inside it hid this route from the p1 gate (P3-T26).
      queryFn: () => api.get<ReviewQueueResponse>(`/review-queue${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── one item's detail (PD-116's admissible resolutions ride on it) ───────────

/**
 * `GET /review-queue/{id}` → `ReviewQueueItemDetail` (queue.ts:732-743) — the
 * row plus `admissible_resolutions` and `resolution_ref_field`, the two fields
 * the action bar renders from. No request leaves while no item is chosen.
 */
export function useReviewQueueItem(
  id: string | null,
): UseQueryResult<ReviewQueueItemDetail, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.item(id),
      queryFn: () => api.get<ReviewQueueItemDetail>(`/review-queue/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

// ── the four actions (all audited, all idempotent — queue.ts:496-507) ────────

/** `POST /review-queue/{id}/assign {assignee}` — `assignQueueItemSchema`. There is
 *  no un-assign (queue.ts:505-506): re-assigning to someone else is the move. */
export function useAssignQueueItem(): UseMutationResult<
  ReviewQueueActionResult,
  ApiError,
  { id: string; body: AssignQueueItemInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: AssignQueueItemInput }) =>
        api.post<ReviewQueueActionResult>(`/review-queue/${id}/assign`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /review-queue/{id}/defer {until, reason_code_id}` — `deferQueueItemSchema`.
 *  BOTH are required: a deferral is a decision with a date and a reason, and it
 *  never moves `due_at` (PD-155). */
export function useDeferQueueItem(): UseMutationResult<
  ReviewQueueActionResult,
  ApiError,
  { id: string; body: DeferQueueItemInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: DeferQueueItemInput }) =>
        api.post<ReviewQueueActionResult>(`/review-queue/${id}/defer`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /review-queue/{id}/escalate {}` — the EMPTY body is the contract
 *  (`escalateQueueItemSchema` rejects every key, queue.ts:545): WHO an item
 *  escalates to belongs to the resolved `queue_sla` rule, never to the client. */
export function useEscalateQueueItem(): UseMutationResult<
  ReviewQueueActionResult,
  ApiError,
  { id: string; body: EscalateQueueItemInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: EscalateQueueItemInput }) =>
        api.post<ReviewQueueActionResult>(`/review-queue/${id}/escalate`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /review-queue/{id}/resolve {resolution_kind, resolution_ref, reason_code_id?,
 *  note?}` — `resolveQueueItemSchema`'s superRefine (queue.ts:582-612) requires
 *  exactly the `RESOLUTION_REF_FIELD` key and nothing else; the server's 422
 *  (`InadmissibleResolutionDetails`) is what a wrong-for-the-kind resolution gets. */
export function useResolveQueueItem(): UseMutationResult<
  ReviewQueueActionResult,
  ApiError,
  { id: string; body: ResolveQueueItemInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: ResolveQueueItemInput }) =>
        api.post<ReviewQueueActionResult>(`/review-queue/${id}/resolve`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
