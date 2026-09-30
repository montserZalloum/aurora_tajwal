import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  ApprovalChainWithStations,
  ApprovalStationRow,
  ApprovalStatsResponse,
  ChainsQuery,
  CreateApprovalChainInput,
  QueueSlasResponse,
  ResolveChainQuery,
  StationKind,
  UpdateApprovalChainInput,
  UpdateStationInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, type ListResponse } from './query-plumbing'

/**
 * P6-T12 — the approval-chain half of the phase-6 workflow surface (spec §5's
 * `app/src/api/workflow.ts`): A-14 «سلاسل الاعتماد» and A-19 «مدد الطوابير والتصعيد»
 * against `api/src/surfaces/workflow/{approval,escalation}.controller.ts`.
 *
 * THIS MODULE OWNS ONLY the chain/station/stats/queue-sla hooks — `useChains`,
 * `useResolveChain`, `useCreateChain`, `useForkChain`, `useUpdateStation`,
 * `useApprovalStats`, `useQueueSlas`. Spec §5 lists more hooks on `workflow.ts`
 * (`useStationQueue`, `useAct`, `useBatchApprove`, `useReject`, `useHistory`,
 * `useCloseBlockers`, `useDelegations`, `useNotifications`) — those belong to OTHER
 * phase-6 lanes' OWN modules (`./portal.ts`, `./delegations.ts`, `./notifications.ts`,
 * `./employee.ts`, `./close.ts`) and are never added here (P6-T12's brief, "Change").
 * The role catalogue A-14 resolves station names through (`GET /roles`) is
 * `useRoles()` in `./users.ts` — already landed, reused rather than duplicated.
 *
 * Same shape as `./periods.ts` / `./queues.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * Three rulings this module is built against (pinned by `app/test/pages/a14.spec.tsx` /
 * `a19.spec.tsx`):
 *
 *   `PUT /approval-chains/{id}` never edits `client_approval_enabled` in place — it
 *   FORKS a new dated chain (`updateApprovalChainSchema` — EXACTLY
 *   `{client_approval_enabled, valid_from}`, never a PATCH, chain.ts:104-116). A-14's
 *   client-approval toggle is `useForkChain`, not a field on some other mutation.
 *
 *   `PUT /approval-chains/{id}/stations/{sid}` (`updateStationSchema` — EXACTLY
 *   `{role_id, allows_dual, rotating, turnaround_sla_hours, escalates_to_role_id}`,
 *   chain.ts:122-138) is the ONE station-edit route both A-14's station editor and
 *   A-19's station-SLA table post to — `useUpdateStation` is shared between them.
 *
 *   `GET /queue-slas` (`queueSlasResponseSchema`, chain.ts:195-215) answers the
 *   queue-kind SLA rules (A-19's locked DS-59 table — edits go through A-9/A-10, never
 *   a write on this module) and every station's own SLA columns. Its `stations` rows
 *   are the narrower `queueSlaStationRowSchema` projection (`station_id`, `chain_id`,
 *   `station_kind`, `turnaround_sla_hours`, `escalates_to_role_id`) — it carries no
 *   `role_id`/`allows_dual`/`rotating`, so A-19 cross-references `useChains()`'s full
 *   `ApprovalStationRow` for those three fields when building a station-SLA PUT body
 *   (falling back to safe defaults if that read has not landed — see
 *   `A19QueueSlas.tsx`'s own comment; PD-190: the contract cannot serve those three
 *   fields from `GET /queue-slas` alone).
 */

// ── the contracts' payload shapes, re-exported so a page imports one module ──

export type {
  ApprovalChainWithStations,
  ApprovalStationRow,
  ApprovalStatsQuery,
  ApprovalStatsResponse,
  ChainsQuery,
  CreateApprovalChainInput,
  QueueSlasResponse,
  ResolveChainQuery,
  StationKind,
  UpdateApprovalChainInput,
  UpdateStationInput,
} from '@tajwal/contracts'

export type ChainsListParams = Omit<ChainsQuery, 'page' | 'limit'> & { page?: number; limit?: number }

/** Approval-station kind → Arabic label — A-14/A-19's one shared map (tones and icons
 *  stay page-local). */
export const STATION_KIND_AR: Record<StationKind, string> = {
  preparer: 'مُعِدّ',
  supervisor: 'مشرف',
  client_rep: 'ممثل العميل',
  hr: 'موارد بشرية',
  payroll_intake: 'استلام الرواتب',
  custom: 'محطة مخصَّصة',
}

// ── query keys ────────────────────────────────────────────────────────────

const KEYS = {
  chains: (params: ChainsListParams) => ['workflow', 'chains', params] as const,
  resolve: (query: ResolveChainQuery) =>
    ['workflow', 'chains', 'resolve', query.department_id, query.date] as const,
  stats: (departmentId: string | undefined) => ['workflow', 'stats', departmentId ?? null] as const,
  queueSlas: () => ['workflow', 'queue-slas'] as const,
  /** The prefix every read in this module shares — a write invalidates them together. */
  all: () => ['workflow'] as const,
}

// ── the chain list (spec §4 — unfiltered is A-14's own list) ────────────────

/** `GET /approval-chains?scope_kind=&scope_ref=` → `{rows, total_row_count}` (INV-9),
 *  stations already ordered by `sequence` (chain.ts's own doc comment). Both filters
 *  optional; an unfiltered read is admitted. */
export function useChains(
  params: ChainsListParams = {},
): UseQueryResult<ListResponse<ApprovalChainWithStations>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const request = {
    page: params.page !== undefined || params.limit !== undefined ? params.page ?? 1 : OPTION_PAGE.page,
    limit: params.page !== undefined || params.limit !== undefined ? params.limit ?? 50 : OPTION_PAGE.limit,
    scope_kind: params.scope_kind,
    scope_ref: params.scope_ref,
  }
  const result = useQuery<ListResponse<ApprovalChainWithStations>, ApiError>(
    {
      queryKey: KEYS.chains(request),
      queryFn: () =>
        api.get<ListResponse<ApprovalChainWithStations>>(
          `/approval-chains${qs({ scope_kind: request.scope_kind, scope_ref: request.scope_ref }, request)}`,
        ),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/** `GET /approval-chains/resolve?department_id=&date=` (spec §2.1) — the chain that
 *  actually covers a subject entering on `date`, most-specific scope wins. `null`
 *  query keeps the read parked (no department chosen yet). */
export function useResolveChain(
  query: ResolveChainQuery | null,
): UseQueryResult<ApprovalChainWithStations, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.resolve(query ?? { department_id: '', date: '' }),
      queryFn: () => {
        const search = new URLSearchParams({
          department_id: (query as ResolveChainQuery).department_id,
          date: (query as ResolveChainQuery).date,
        })
        return api.get<ApprovalChainWithStations>(`/approval-chains/resolve?${search.toString()}`)
      },
      enabled: hasProvider && query !== null,
    },
    client,
  )
}

// ── the writes ────────────────────────────────────────────────────────────

/** `POST /approval-chains` (`createApprovalChainSchema`) — a brand-new chain, its
 *  full station list in one payload. */
export function useCreateChain(): UseMutationResult<
  ApprovalChainWithStations,
  ApiError,
  CreateApprovalChainInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateApprovalChainInput) =>
        api.post<ApprovalChainWithStations>('/approval-chains', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `PUT /approval-chains/{id}` — FORKS a new dated chain, never an in-place edit
 * (`updateApprovalChainSchema`, EXACTLY `{client_approval_enabled, valid_from}`).
 * A-14's client-approval toggle is this mutation; a 409 `ChainOverlap` surfaces on
 * `.error` for the page to show verbatim.
 */
export function useForkChain(): UseMutationResult<
  ApprovalChainWithStations,
  ApiError,
  { id: string; body: UpdateApprovalChainInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdateApprovalChainInput }) =>
        api.put<ApprovalChainWithStations>(`/approval-chains/${id}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/**
 * `PUT /approval-chains/{id}/stations/{sid}` (`updateStationSchema`) — the ONE
 * station-edit route A-14's station editor and A-19's station-SLA table both post
 * to. `sequence`/`station_kind` are not editable here (chain.ts's own comment: either
 * is a fork, not a station edit).
 */
export function useUpdateStation(): UseMutationResult<
  ApprovalStationRow,
  ApiError,
  { chainId: string; stationId: string; body: UpdateStationInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ chainId, stationId, body }: { chainId: string; stationId: string; body: UpdateStationInput }) =>
        api.put<ApprovalStationRow>(`/approval-chains/${chainId}/stations/${stationId}`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

// ── the KPI reads (spec §4/§5 — A-14/A-19) ───────────────────────────────────

/**
 * `GET /approvals/stats?department_id=` — A-14's in-flight/stuck KPIs (`stations[]`)
 * and A-19's «why this department is late» aggregate (`departments[]`). Unfiltered =
 * every department/station the caller's own entity resolves.
 *
 * `options.enabled` lets a caller that resolves its OWN `departmentId` from another
 * query (A-14 — the selected chain's `scope_ref`) hold this read off the wire until
 * that resolution has settled: firing it eagerly with `departmentId` still `undefined`
 * would send an unfiltered read as the FIRST call, which is never what a
 * department-scoped screen wants (and is not what `a14.spec.tsx` pins — the stats
 * read must carry `department_id` from its very first call).
 */
export function useApprovalStats(
  departmentId?: string,
  options?: { enabled?: boolean },
): UseQueryResult<ApprovalStatsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (departmentId) search.set('department_id', departmentId)
  const qs = search.toString()
  return useQuery(
    {
      queryKey: KEYS.stats(departmentId),
      queryFn: () => api.get<ApprovalStatsResponse>(qs ? `/approvals/stats?${qs}` : '/approvals/stats'),
      enabled: hasProvider && (options?.enabled ?? true),
    },
    client,
  )
}

/** `GET /queue-slas` — A-19's kind-table SLA rules (`queue_kinds[]`, DS-59 locked —
 *  edits go through A-9/A-10, never a write here) plus every station's own SLA
 *  columns (`stations[]`, the narrower `queueSlaStationRowSchema` projection). */
export function useQueueSlas(): UseQueryResult<QueueSlasResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.queueSlas(),
      queryFn: () => api.get<QueueSlasResponse>('/queue-slas'),
      enabled: hasProvider,
    },
    client,
  )
}
