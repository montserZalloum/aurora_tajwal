import {
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  DailySheetPrintView,
  DailySheetRow,
  DailySheetStatus,
  ListDailySheetsResponse,
  SignSheetInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, keepPreviousWithin } from './query-plumbing'

/**
 * Hooks over the daily-sheet surface — T-9's signed print view now, T-2's
 * signing act in lane B (P3-T15), all against `sync.ts`'s contracts
 * (`listDailySheetsQuerySchema`, `DailySheetListRow`, `DailySheetPrintView`,
 * `signSheetSchema`).
 *
 * Same shape as `./attendance.ts` and `./rules.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` comes from `./query-plumbing.ts` so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * THE SERVER SIDE OF THESE ROUTES LANDED under P3-T27 (9 Sep 2026): `GET
 * /api/daily-sheets`, `GET /api/daily-sheets/{id}/print` and `POST
 * /api/daily-sheets/{id}/sign` are registered on `DailySheetsController`
 * (PD-322…PD-326). These hooks were wired against the CONTRACTS ahead of the
 * route, so no client change was needed once it landed.
 *
 * `hours` on the print view are STRINGS or null (INV-7 crosses the print
 * boundary too: `null` is no record, `'0'` is a recorded zero — the grid's
 * Decimal rendering drops the trailing `.0`, PD-325), and
 * `DailySheetListRow.actual` is integer `{ seconds }` — neither is ever parsed
 * into a float here (CONVENTIONS §6; `pnpm lint:money` enforces).
 */

// ── the contracts' payload shapes, re-exported so pages import one module ────

export type {
  DailySheetListRow,
  DailySheetPrintRow,
  DailySheetPrintView,
  DailySheetRow,
  DailySheetSignature,
  DailySheetStatus,
  ListDailySheetsResponse,
  SignSheetInput,
} from '@tajwal/contracts'

// ── query keys ───────────────────────────────────────────────────────────────

export type DailySheetListParams = {
  client?: string
  department?: string
  site?: string
  /** One day. Mutually exclusive with the range (sync.ts:731-746) — `date` wins. */
  date?: string
  fromDate?: string
  toDate?: string
  status?: DailySheetStatus
  page?: number
  limit?: number
}

const KEYS = {
  list: (params: DailySheetListParams) =>
    [
      'daily-sheets',
      'list',
      params.client ?? null,
      params.department ?? null,
      params.site ?? null,
      params.date ?? null,
      params.fromDate ?? null,
      params.toDate ?? null,
      params.status ?? null,
      params.page ?? null,
      params.limit ?? null,
    ] as const,
  print: (id: string | undefined) => ['daily-sheets', 'print', id ?? null] as const,
  /** The prefix every sheet query sits under — a write invalidates list and print together. */
  all: () => ['daily-sheets'] as const,
}

// ── the list (T-9's picker, lane B's T-2) ────────────────────────────────────

/**
 * `GET /daily-sheets?department=&site=&date=|from_date=&to_date=&status=&page=&limit=` —
 * `listDailySheetsQuerySchema` (sync.ts:721-762) is a strictObject and sends
 * either `date` or the range, never both; when a caller hands over both, `date`
 * rides the URL and the range is dropped (the schema's own superRefine refuses
 * the combination, so this hook never emits it).
 *
 * Enabled only when at least one of `date`/`fromDate` is given: a sheet list
 * with no day named at all is a list of every department's every day — no
 * screen asks for that.
 */
export function useDailySheets(
  params: DailySheetListParams,
): UseQueryResult<ListDailySheetsResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params.page !== undefined || params.limit !== undefined
  const page = paged ? params.page ?? 1 : OPTION_PAGE.page
  const limit = paged ? params.limit ?? 50 : OPTION_PAGE.limit
  const query = qs(
    {
      client: params.client,
      department: params.department,
      site: params.site,
      date: params.date,
      from_date: params.date ? undefined : params.fromDate,
      to_date: params.date ? undefined : params.toDate,
      status: params.status,
    },
    { page, limit },
  )
  const result = useQuery<ListDailySheetsResponse, ApiError>(
    {
      queryKey: KEYS.list({ ...params, page, limit }),
      queryFn: () => api.get<ListDailySheetsResponse>(`/daily-sheets${query}`),
      enabled: hasProvider && (!!params.date || !!params.fromDate),
      ...keepPreviousWithin(params.department, params.site, params.date, params.fromDate, params.toDate),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the print view (T-9) ─────────────────────────────────────────────────────

/**
 * `GET /daily-sheets/{id}/print` → `DailySheetPrintView` (sync.ts:899-931) —
 * the signed artefact: rows, `GridTotals` + headcounts, BOTH signature blocks
 * (the client's pending through phase 3), and `generated_at`. No request
 * leaves while no sheet id is chosen.
 */
export function useDailySheetPrint(
  id: string | undefined,
): UseQueryResult<DailySheetPrintView, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.print(id),
      queryFn: () => api.get<DailySheetPrintView>(`/daily-sheets/${id}/print`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

// ── the signing act (lane B's T-2 uses this; built and exported here) ────────

/**
 * `POST /daily-sheets/{id}/sign` with `SignSheetInput` (`signSheetSchema`,
 * sync.ts:409-418: `{ signed_by: string | null, note }` — no `signed_at`;
 * online it is the server's `now()`, offline it is the command's
 * `captured_at`). The answer is typed as the updated `DailySheetRow` — the
 * route and its falsifying spec are P3-T27's (PD-179), so if T27's spec types
 * a different response this generic moves with it. On success the whole
 * `['daily-sheets']` prefix invalidates — list and print refetch together.
 */
export function useSignSheet(): UseMutationResult<
  DailySheetRow,
  ApiError,
  { id: string; body: SignSheetInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: SignSheetInput }) =>
        api.post<DailySheetRow>(`/daily-sheets/${id}/sign`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
