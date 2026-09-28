import {
  useMutation,
  useQuery,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import {
  applyOpeningBalancePasteResponseSchema,
  approveStandingOverrideMigrationResponseSchema,
  explainControlTotalResponseSchema,
  migrationControlTotalRowSchema,
  openingBalanceBatchDetailResponseSchema,
  openingBalanceBatchRowSchema,
  openingBalanceBatchesResponseSchema,
  openingBalancePasteDiffResponseSchema,
  openingBalancePlanRowSchema,
  openingBalanceReconciliationResponseSchema,
  overrideListResponseSchema,
  postOpeningBalanceBatchResponseSchema,
  reportRunEnqueueRequestSchema,
  reportRunEnqueueResponseSchema,
  reportRunRowSchema,
  standingOverrideMigrationResponseSchema,
  type ApplyOpeningBalancePasteRequest,
  type ApplyOpeningBalancePasteResponse,
  type ApproveStandingOverrideMigrationResponse,
  type CloseOpeningBalanceBatchRequest,
  type CreateOpeningBalanceBatchRequest,
  type ExplainControlTotalRequest,
  type MigrationControlTotalRow,
  type OpeningBalanceBatchDetailResponse,
  type OpeningBalanceBatchRow,
  type OpeningBalanceBatchesResponse,
  type OpeningBalancePasteDiffResponse,
  type OpeningBalancePasteRequest,
  type OpeningBalancePlanCreate,
  type OpeningBalancePlanRow,
  type OpeningBalanceReconciliationResponse,
  type OverrideListResponse,
  type PostOpeningBalanceBatchResponse,
  type ReportRunEnqueueResponse,
  type ReportRunRow,
  type StandingOverrideMigrationRequest,
  type StandingOverrideMigrationResponse,
  type SupplyControlTotalsRequest,
  type VoidOpeningBalancePlanRequest,
  type VoidOverrideInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { qs, useAmbientClient } from './query-plumbing'

/**
 * Hooks over the opening-balance / migration surface (phase-8 spec §2.5, §2.8, §4; E-9).
 *
 * Routes (every one declared on `api/src/surfaces/migration/opening-balance.controller.ts`
 * and `override-migration.controller.ts`):
 *
 *   GET    /opening-balances/batches                              → the batch list
 *   POST   /opening-balances/batches                              → open a batch (as-of)
 *   GET    /opening-balances/batches/{id}                         → batch + plans + control totals
 *   POST   /opening-balances/batches/{id}/plans                   → enter a plan
 *   PUT    /opening-balances/plans/{id}                           → edit a plan (A-6: a PUT on a
 *                                                                    verified plan resets it)
 *   POST   /opening-balances/plans/{id}/verify                    → four eyes (A-5)
 *   POST   /opening-balances/plans/{id}/void                      → void a plan
 *   POST   /opening-balances/batches/{id}/paste                   → the SERVER's stored diff (A-7)
 *   POST   /opening-balances/batches/{id}/paste/{diffId}/apply    → apply it
 *   PUT    /opening-balances/batches/{id}/control-totals          → supply the customer figures
 *   POST   /opening-balances/batches/{id}/reconcile               → zero tolerance (R-9)
 *   POST   /opening-balances/batches/{id}/control-totals/{key}/explain
 *   POST   /opening-balances/batches/{id}/post                    → the one transaction
 *   POST   /opening-balances/batches/{id}/void
 *   GET    /overrides?…                                           → the migrated-override list (A-10)
 *   POST   /overrides/{id}/void                                   → the EXISTING phase-5 void
 *   POST   /overrides/migrate                                     → one-row migration (R-16 step 1)
 *   POST   /overrides/migrate/{migrationId}/approve               → second hand (R-16 step 2)
 *
 * Same shape as `./overrides.ts` and `./eos.ts`: `useAmbientClient` so a provider-less
 * smoke mount fires no request. Money/hours are never parsed into numbers here — the
 * read paths re-parse the response with the shared Zod schema (screen law) and hand the
 * decimal strings straight to `<Num>`.
 */

// ── the contracts' payload shapes, re-exported so the page imports one module ─

export type {
  ApplyOpeningBalancePasteResponse,
  MigrationControlTotalRow,
  OpeningBalanceBatchDetailResponse,
  OpeningBalanceBatchRow,
  OpeningBalanceBatchesResponse,
  OpeningBalancePasteDiffResponse,
  OpeningBalancePasteRequest,
  OpeningBalancePlanCreate,
  OpeningBalancePlanRow,
  OpeningBalanceReconciliationResponse,
  OverrideListResponse,
  PostOpeningBalanceBatchResponse,
  StandingOverrideMigrationResponse,
}

// ── query keys ───────────────────────────────────────────────────────────────

/** The A-24 panel's server page size (W3-9); the Pager shares this number. */
export const OVERRIDE_PAGE_SIZE = 25

const KEYS = {
  batches: () => ['opening-balances', 'batches'] as const,
  batch: (id: string | null | undefined) => ['opening-balances', 'batch', id ?? null] as const,
  workbench: (requestedId: string | null | undefined) => ['opening-balances', 'workbench', requestedId ?? null] as const,
  reconciliation: (id: string | null | undefined) => ['opening-balances', 'reconciliation', id ?? null] as const,
  overrides: (page: number) => ['opening-balances', 'migrated-overrides', page] as const,
  all: () => ['opening-balances'] as const,
}

export type OpeningBalanceWorkbench = {
  batches: OpeningBalanceBatchesResponse
  /** The selected batch's detail, or null when the entity has no batch to open yet. */
  detail: OpeningBalanceBatchDetailResponse | null
}

/**
 * The list and the selected batch's detail in ONE read. The workbench is a single
 * surface — header, cards, controls — and splitting it across two queries made the
 * page render a header whose plans/controls arrived a tick later. One query means one
 * transition and one row-count-consistent view.
 */
export function useOpeningBalanceWorkbench(
  requestedId: string | null | undefined,
  enabled = true,
): UseQueryResult<OpeningBalanceWorkbench, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.workbench(requestedId),
      queryFn: async () => {
        const batches = openingBalanceBatchesResponseSchema.parse(
          await api.get<unknown>('/opening-balances/batches'),
        )
        const selected =
          (requestedId ? batches.rows.find((row) => row.id === requestedId) : undefined) ??
          batches.rows.find((row) => row.status !== 'void')
        if (!selected) return { batches, detail: null }
        const detail = openingBalanceBatchDetailResponseSchema.parse(
          await api.get<unknown>(`/opening-balances/batches/${selected.id}`),
        )
        return { batches, detail }
      },
      enabled: hasProvider && enabled,
    },
    client,
  )
}

// ── reads ────────────────────────────────────────────────────────────────────

export function useOpeningBalanceBatches(enabled = true): UseQueryResult<OpeningBalanceBatchesResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.batches(),
      queryFn: async () =>
        openingBalanceBatchesResponseSchema.parse(await api.get<unknown>('/opening-balances/batches')),
      enabled: hasProvider && enabled,
    },
    client,
  )
}

export function useOpeningBalanceBatch(
  batchId: string | null | undefined,
  enabled = true,
): UseQueryResult<OpeningBalanceBatchDetailResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.batch(batchId),
      queryFn: async () =>
        openingBalanceBatchDetailResponseSchema.parse(await api.get<unknown>(`/opening-balances/batches/${batchId}`)),
      enabled: hasProvider && enabled && !!batchId,
    },
    client,
  )
}

/**
 * `GET /overrides?migrated=true` (W3-9) — the server filters to the migrated rows itself,
 * paged by the server. The route has no migration filter in the client: the panel never
 * pages through ordinary overrides to find the migrated ones.
 */
export function useMigratedOverrides(
  page = 1,
  limit = OVERRIDE_PAGE_SIZE,
  enabled = true,
): UseQueryResult<OverrideListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.overrides(page),
      queryFn: async () =>
        overrideListResponseSchema.parse(
          await api.get<unknown>(`/overrides${qs({ migrated: true }, { page, limit })}`),
        ),
      enabled: hasProvider && enabled,
    },
    client,
  )
}

/**
 * `GET /opening-balances/batches/{id}/reconciliation` (W3-13) — the server's control rows,
 * the keys the batch must reconcile on (with their unit and Arabic label), and the counts
 * the KPI cards and the post-confirm state. Nothing on E-9 derives a count.
 */
export function useOpeningReconciliation(
  batchId: string | null | undefined,
  enabled = true,
): UseQueryResult<OpeningBalanceReconciliationResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.reconciliation(batchId),
      queryFn: async () =>
        openingBalanceReconciliationResponseSchema.parse(
          await api.get<unknown>(`/opening-balances/batches/${batchId}/reconciliation`),
        ),
      enabled: hasProvider && enabled && !!batchId,
    },
    client,
  )
}

// ── batch + plan writes ──────────────────────────────────────────────────────

function invalidateBatch(client: QueryClient, batchId?: string): void {
  void client.invalidateQueries({ queryKey: KEYS.batches() })
  if (batchId) void client.invalidateQueries({ queryKey: KEYS.batch(batchId) })
  void client.invalidateQueries({ queryKey: KEYS.all() })
}

export function useOpenOpeningBatch(): UseMutationResult<
  OpeningBalanceBatchRow,
  ApiError,
  CreateOpeningBalanceBatchRequest
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (body) =>
        openingBalanceBatchRowSchema.parse(await api.post<unknown>('/opening-balances/batches', body)),
      onSuccess: () => invalidateBatch(client),
    },
    client,
  )
}

export function useCreateOpeningPlan(
  batchId: string,
): UseMutationResult<OpeningBalancePlanRow, ApiError, OpeningBalancePlanCreate> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (body) =>
        openingBalancePlanRowSchema.parse(
          await api.post<unknown>(`/opening-balances/batches/${batchId}/plans`, body),
        ),
      onSuccess: () => invalidateBatch(client, batchId),
    },
    client,
  )
}

export function useUpdateOpeningPlan(
  batchId: string,
): UseMutationResult<OpeningBalancePlanRow, ApiError, { planId: string; body: OpeningBalancePlanCreate }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ planId, body }) =>
        openingBalancePlanRowSchema.parse(await api.put<unknown>(`/opening-balances/plans/${planId}`, body)),
      onSuccess: () => invalidateBatch(client, batchId),
    },
    client,
  )
}

export function useVerifyOpeningPlan(
  batchId: string,
): UseMutationResult<OpeningBalancePlanRow, ApiError, { planId: string; note?: string }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ planId, note }) =>
        openingBalancePlanRowSchema.parse(
          await api.post<unknown>(`/opening-balances/plans/${planId}/verify`, note ? { note } : {}),
        ),
      onSuccess: () => invalidateBatch(client, batchId),
    },
    client,
  )
}

export function useVoidOpeningPlan(
  batchId: string,
): UseMutationResult<OpeningBalancePlanRow, ApiError, { planId: string; body: VoidOpeningBalancePlanRequest }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ planId, body }) =>
        openingBalancePlanRowSchema.parse(await api.post<unknown>(`/opening-balances/plans/${planId}/void`, body)),
      onSuccess: () => invalidateBatch(client, batchId),
    },
    client,
  )
}

// ── the paste path ───────────────────────────────────────────────────────────

export function usePasteOpeningDiff(
  batchId: string,
): UseMutationResult<OpeningBalancePasteDiffResponse, ApiError, OpeningBalancePasteRequest> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (body) =>
        openingBalancePasteDiffResponseSchema.parse(
          await api.post<unknown>(`/opening-balances/batches/${batchId}/paste`, body),
        ),
    },
    client,
  )
}

export function useApplyOpeningPaste(
  batchId: string,
): UseMutationResult<
  ApplyOpeningBalancePasteResponse,
  ApiError,
  { diffId: string; body?: ApplyOpeningBalancePasteRequest }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ diffId, body }) =>
        applyOpeningBalancePasteResponseSchema.parse(
          await api.post<unknown>(`/opening-balances/batches/${batchId}/paste/${diffId}/apply`, body ?? {}),
        ),
      onSuccess: () => invalidateBatch(client, batchId),
    },
    client,
  )
}

// ── control totals, reconciliation, post ─────────────────────────────────────

export function useSupplyControlTotals(
  batchId: string,
): UseMutationResult<MigrationControlTotalRow[], ApiError, SupplyControlTotalsRequest> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (body) =>
        migrationControlTotalRowSchema.array().parse(
          await api.put<unknown>(`/opening-balances/batches/${batchId}/control-totals`, body),
        ),
      onSuccess: () => invalidateBatch(client, batchId),
    },
    client,
  )
}

export function useReconcileOpeningBatch(
  batchId: string,
): UseMutationResult<MigrationControlTotalRow[], ApiError, void> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async () =>
        migrationControlTotalRowSchema.array().parse(
          await api.post<unknown>(`/opening-balances/batches/${batchId}/reconcile`),
        ),
      onSuccess: () => invalidateBatch(client, batchId),
    },
    client,
  )
}

export function useExplainControlTotal(
  batchId: string,
): UseMutationResult<
  MigrationControlTotalRow,
  ApiError,
  { key: string; body: ExplainControlTotalRequest }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ key, body }) =>
        explainControlTotalResponseSchema.parse(
          await api.post<unknown>(
            `/opening-balances/batches/${batchId}/control-totals/${encodeURIComponent(key)}/explain`,
            body,
          ),
        ),
      onSuccess: () => invalidateBatch(client, batchId),
    },
    client,
  )
}

export function usePostOpeningBatch(
  batchId: string,
): UseMutationResult<PostOpeningBalanceBatchResponse, ApiError, CloseOpeningBalanceBatchRequest> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (body) =>
        postOpeningBalanceBatchResponseSchema.parse(
          await api.post<unknown>(`/opening-balances/batches/${batchId}/post`, body ?? {}),
        ),
      onSuccess: () => invalidateBatch(client, batchId),
    },
    client,
  )
}

// ── migrated overrides (A-10 / R-16) ─────────────────────────────────────────

export function useVoidMigratedOverride(): UseMutationResult<{ id: string }, ApiError, { id: string; body: VoidOverrideInput }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ id, body }) => api.post<{ id: string }>(`/overrides/${id}/void`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['opening-balances', 'migrated-overrides'] })
        void client.invalidateQueries({ queryKey: ['overrides'] })
      },
    },
    client,
  )
}

export function useMigrateOverrideRow(): UseMutationResult<
  StandingOverrideMigrationResponse,
  ApiError,
  StandingOverrideMigrationRequest
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (body) =>
        standingOverrideMigrationResponseSchema.parse(await api.post<unknown>('/overrides/migrate', body)),
      onSuccess: () => void client.invalidateQueries({ queryKey: ['opening-balances', 'migrated-overrides'] }),
    },
    client,
  )
}

export function useApproveOverrideMigration(): UseMutationResult<
  ApproveStandingOverrideMigrationResponse,
  ApiError,
  { migrationId: string; reason: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ migrationId, reason }) =>
        approveStandingOverrideMigrationResponseSchema.parse(
          await api.post<unknown>(`/overrides/migrate/${migrationId}/approve`, { reason }),
        ),
      onSuccess: () => void client.invalidateQueries({ queryKey: ['opening-balances', 'migrated-overrides'] }),
    },
    client,
  )
}

// ── the reconciliation export via the report runner (W3-12) ─────────────────

const REPORT_RUN_KEY = ['report-runs'] as const

/**
 * `POST /report-runs` with the fixed key `opening_balance_reconciliation` — the
 * reconciliation report is exported through the runner, not regenerated in the UI.
 */
export function useEnqueueReconciliationExport(): UseMutationResult<
  ReportRunEnqueueResponse,
  ApiError,
  { batchId: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async ({ batchId }) => {
        const body = reportRunEnqueueRequestSchema.parse({
          key: 'opening_balance_reconciliation',
          params: { batch_id: batchId },
          exports: ['pdf', 'xlsx'],
        })
        return reportRunEnqueueResponseSchema.parse(await api.post<unknown>('/report-runs', body))
      },
    },
    client,
  )
}

/** `GET /report-runs/{id}` — polled while the run is still queued or running. */
export function useReportRun(runId: string | null | undefined): UseQueryResult<ReportRunRow, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: [...REPORT_RUN_KEY, runId ?? null],
      queryFn: async () => reportRunRowSchema.parse(await api.get<unknown>(`/report-runs/${runId}`)),
      enabled: hasProvider && !!runId,
      refetchInterval: (query) => {
        const data = query.state.data
        return data && (data.status === 'queued' || data.status === 'running') ? 1500 : false
      },
    },
    client,
  )
}
