import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  CleaningReportResponse,
  ImportBatchListResponse,
  ImportRerunResult,
  ImportResult,
  ImportSourceKind,
  ImportStatus,
  RerunImportInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient } from './query-plumbing'

/**
 * Hooks over `operations/imports` — T-5's console (P3-T16). All five `/imports*`
 * routes are served as of P3-T32 (PD-316…PD-318): `GET /imports` (PD-317 — ordered
 * `imported_at DESC`, paged at 50, `from`/`to` inclusive Amman dates; `page` is coerced
 * server-side, so this hook keeps sending the string), `GET /imports/{id}`,
 * `POST /imports/{id}/rerun` (200 `{batch, job_id, reparsed}`; a `superseded` or in-flight
 * batch answers 409 `ImportBatchNotRerunnable`), `POST /imports` and
 * `GET /imports/{id}/cleaning-report`. T05ImportConsole.tsx renders an `ApiError` as a
 * callout, never a crash — the 409 travels that path.
 *
 * Same shape as `./attendance.ts`, THE REFERENCE MODULE — `useAmbientClient`
 * comes from `./query-plumbing.ts` so every hook survives a bare mount with no
 * `<QueryClientProvider>`.
 *
 * PD-292 (the owner's ruling): T-5 reports import progress by POLLING
 * `GET /imports/{id}/cleaning-report` every 2s until `status` is terminal
 * (`completed | completed_with_warnings | failed | superseded`), never SSE — no
 * `EventSource` anywhere in `app/src`.
 */

export type {
  CleaningActionRow,
  CleaningReportResponse,
  CleaningRuleGroup,
  CleaningSummary,
  ImportBatchListResponse,
  ImportBatchClassificationSummary,
  ImportBatchRow,
  ImportRerunResult,
  ImportResult,
  ImportSourceKind,
  ImportStatus,
  ImportWarning,
  QuarantinedPunch,
  ResolutionStatus,
  RerunImportInput,
} from '@tajwal/contracts'

// ── the terminal statuses PD-292's poll stops on ────────────────────────────

const TERMINAL_IMPORT_STATUSES: ReadonlySet<ImportStatus> = new Set([
  'completed',
  'completed_with_warnings',
  'failed',
  'superseded',
])

// ── query keys ───────────────────────────────────────────────────────────────

export type ImportListParams = {
  site?: string
  device?: string
  status?: ImportStatus
  sourceKind?: ImportSourceKind
  from?: string
  to?: string
  page?: number
  limit?: number
}

const KEYS = {
  list: (params: ImportListParams) =>
    [
      'imports',
      'list',
      params.site ?? null,
      params.device ?? null,
      params.status ?? null,
      params.sourceKind ?? null,
      params.from ?? null,
      params.to ?? null,
      params.page ?? null,
      params.limit ?? null,
    ] as const,
  all: () => ['imports'] as const,
  report: (id: string | undefined) => ['imports', 'cleaning-report', id ?? null] as const,
}

// ── the batch list (T-5) ─────────────────────────────────────────────────────

/** `GET /imports?site=&device=&status=&source_kind=&from=&to=&page=&limit=` — `listImportsQuerySchema`. */
export function useImports(
  params: ImportListParams = {},
): UseQueryResult<ImportBatchListResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const request = {
    site: params.site,
    device: params.device,
    status: params.status,
    source_kind: params.sourceKind,
    from: params.from,
    to: params.to,
    page: params.page !== undefined || params.limit !== undefined ? params.page ?? 1 : OPTION_PAGE.page,
    limit: params.page !== undefined || params.limit !== undefined ? params.limit ?? 50 : OPTION_PAGE.limit,
  }
  const query = qs(
    {
      site: request.site,
      device: request.device,
      status: request.status,
      source_kind: request.source_kind,
      from: request.from,
      to: request.to,
    },
    { page: request.page, limit: request.limit },
  )
  const result = useQuery<ImportBatchListResponse, ApiError>(
    {
      queryKey: KEYS.list({ ...params, page: request.page, limit: request.limit }),
      queryFn: () => api.get<ImportBatchListResponse>(`/imports${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
      refetchInterval: (query) => {
        if (query.state.status === 'error') return false
        const rows = query.state.data?.rows ?? []
        return rows.some((batch) => batch.classification?.status === 'pending' || batch.classification?.status === 'running')
          ? 2000
          : false
      },
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the cleaning report (PD-292's poll target) ──────────────────────────────

/**
 * `GET /imports/{id}/cleaning-report`. `opts.poll` keeps `refetchInterval` at 2s
 * while the last answer's `status` is non-terminal; once it lands on a terminal
 * status (or before any answer has arrived), the caller decides whether to keep
 * polling through `opts.poll` itself — this hook only ever stops early, never
 * starts a poll `opts.poll` did not ask for.
 */
export function useCleaningReport(
  id: string | undefined,
  opts: { poll?: boolean } = {},
): UseQueryResult<CleaningReportResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.report(id),
      queryFn: () => api.get<CleaningReportResponse>(`/imports/${id}/cleaning-report`),
      enabled: hasProvider && !!id,
      refetchInterval: (query) => {
        if (!opts.poll) return false
        // An error answer (a 404 for a batch that is not ours, a 5xx) is not «still running»: stop, and
        // let the callout say so — a 2 s loop against a missing route is the failure PD-292's
        // poll was chosen to avoid, not to reproduce.
        if (query.state.status === 'error') return false
        const status = query.state.data?.status
        return status && TERMINAL_IMPORT_STATUSES.has(status) ? false : 2000
      },
    },
    client,
  )
}

// ── the writes ───────────────────────────────────────────────────────────────

/**
 * The one explicit imports-list invalidation, for the console's own poll-completion effect
 * (PD-292: once the polled cleaning report lands on a terminal status, the batch's row in
 * the list is stale until asked for again). Mirrors `./attendance.ts`'s `useInvalidateGrid`
 * — a plain `useQueryClient()` throws outside a `<QueryClientProvider>`, which is exactly
 * the bare mount `app/test/render.test.tsx` does for every screen.
 */
export function useInvalidateImports(): () => void {
  const { client } = useAmbientClient()
  return () => void client.invalidateQueries({ queryKey: KEYS.all() })
}

/** `POST /imports` — multipart `{file, source_kind, device_id?, site_id?}` (`createImportSchema`). */
export function useUploadImport(): UseMutationResult<ImportResult, ApiError, FormData> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (form: FormData) => api.postMultipart<ImportResult>('/imports', form),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /imports/{id}/rerun` — `rerunImportSchema`, `{reason, reparse}`. */
export function useRerunImport(): UseMutationResult<
  ImportRerunResult,
  ApiError,
  { id: string; body: RerunImportInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: RerunImportInput }) =>
        api.post<ImportRerunResult>(`/imports/${id}/rerun`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
