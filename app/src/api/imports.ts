import { useContext } from 'react'
import {
  QueryClient,
  QueryClientContext,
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
 * Same shape as `./attendance.ts`, THE REFERENCE MODULE — `useAmbientClient` is
 * copied from it verbatim so every hook survives a bare mount with no
 * `<QueryClientProvider>`.
 *
 * PD-292 (the owner's ruling): T-5 reports import progress by POLLING
 * `GET /imports/{id}/cleaning-report` every 2s until `status` is terminal
 * (`completed | completed_with_warnings | failed | superseded`), never SSE — no
 * `EventSource` anywhere in `app/src`.
 */

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

export type {
  CleaningActionRow,
  CleaningReportResponse,
  CleaningRuleGroup,
  CleaningSummary,
  ImportBatchListResponse,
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
    ] as const,
  all: () => ['imports'] as const,
  report: (id: string | undefined) => ['imports', 'cleaning-report', id ?? null] as const,
}

// ── the batch list (T-5) ─────────────────────────────────────────────────────

/** `GET /imports?site=&device=&status=&source_kind=&from=&to=&page=` — `listImportsQuerySchema`. */
export function useImports(
  params: ImportListParams = {},
): UseQueryResult<ImportBatchListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.site) search.set('site', params.site)
  if (params.device) search.set('device', params.device)
  if (params.status) search.set('status', params.status)
  if (params.sourceKind) search.set('source_kind', params.sourceKind)
  if (params.from) search.set('from', params.from)
  if (params.to) search.set('to', params.to)
  if (params.page) search.set('page', String(params.page))
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.list(params),
      queryFn: () => api.get<ImportBatchListResponse>(`/imports${query ? `?${query}` : ''}`),
      enabled: hasProvider,
    },
    client,
  )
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
