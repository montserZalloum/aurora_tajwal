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
  DailySheetPrintView,
  DailySheetRow,
  DailySheetStatus,
  ListDailySheetsResponse,
  SignSheetInput,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over the daily-sheet surface — T-9's signed print view now, T-2's
 * signing act in lane B (P3-T15), all against `sync.ts`'s contracts
 * (`listDailySheetsQuerySchema`, `DailySheetListRow`, `DailySheetPrintView`,
 * `signSheetSchema`).
 *
 * Same shape as `./attendance.ts` and `./rules.ts`, THE REFERENCE MODULES —
 * `useAmbientClient` below is copied from them verbatim so every hook survives
 * `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * THE SERVER SIDE OF THESE ROUTES DOES NOT EXIST YET. `GET /api/daily-sheets`,
 * `GET /api/daily-sheets/{id}/print` and `POST /api/daily-sheets/{id}/sign` are
 * P3-T27's (PD-179: a route ships only where an api spec asserts it, and none
 * does yet — `createDailySheetService()` still throws). These hooks are wired
 * against the CONTRACTS, so in the real app every call answers 404 until T27
 * lands; the screens render that as an `ApiError` callout with `messageAr` +
 * trace id, never a crash.
 *
 * `hours` on the print view are STRINGS or null (INV-7 crosses the print
 * boundary too: `null` is no record, `"0.0"` is a recorded zero), and
 * `DailySheetListRow.actual` is integer `{ seconds }` — neither is ever parsed
 * into a float here (CONVENTIONS §6; `pnpm lint:money` enforces).
 */

// ── the provider-less render-smoke-test escape hatch (mirrors ./attendance.ts) ──

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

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
  department?: string
  site?: string
  /** One day. Mutually exclusive with the range (sync.ts:731-746) — `date` wins. */
  date?: string
  fromDate?: string
  toDate?: string
  status?: DailySheetStatus
}

const KEYS = {
  list: (params: DailySheetListParams) =>
    [
      'daily-sheets',
      'list',
      params.department ?? null,
      params.site ?? null,
      params.date ?? null,
      params.fromDate ?? null,
      params.toDate ?? null,
      params.status ?? null,
    ] as const,
  print: (id: string | undefined) => ['daily-sheets', 'print', id ?? null] as const,
  /** The prefix every sheet query sits under — a write invalidates list and print together. */
  all: () => ['daily-sheets'] as const,
}

// ── the list (T-9's picker, lane B's T-2) ────────────────────────────────────

/**
 * `GET /daily-sheets?department=&site=&date=|from_date=&to_date=&status=` —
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
): UseQueryResult<ListDailySheetsResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (params.department) search.set('department', params.department)
  if (params.site) search.set('site', params.site)
  if (params.date) {
    search.set('date', params.date)
  } else {
    if (params.fromDate) search.set('from_date', params.fromDate)
    if (params.toDate) search.set('to_date', params.toDate)
  }
  if (params.status) search.set('status', params.status)
  const query = search.toString()
  return useQuery(
    {
      queryKey: KEYS.list(params),
      queryFn: () => api.get<ListDailySheetsResponse>(`/daily-sheets${query ? `?${query}` : ''}`),
      enabled: hasProvider && (!!params.date || !!params.fromDate),
    },
    client,
  )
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
