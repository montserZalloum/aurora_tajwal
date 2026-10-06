import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  AssembledPayslipResponse,
  FreezePayrollRunResponse,
  FreezePayrollRunInput,
  PayrollPeriodsQuery as ContractPayrollPeriodsQuery,
  PayrollPeriodRow,
  PayrollRunDiffResponse,
  PayrollRunResponse,
  PayrollRunRow,
  PayrollRunsQuery as ContractPayrollRunsQuery,
  PayrollVersionKind,
  PayslipResponse,
  PayslipRow,
  PayslipTraceResponse,
  StartPayrollRunInput,
  StartPayrollRunResponse,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, keepPreviousWithin } from './query-plumbing'
import type { ListResponse, PageParams } from './query-plumbing'
import type { PayslipListTotals, PayrollPeriodListTotals } from '@tajwal/contracts'
import { currentPeriod, shiftPeriod } from '../lib/business-date'

/**
 * Hooks over the payroll run, the period matrix and the payslip reads (phase-5 spec
 * §4, §5) — P-1/P-2/P-3's server surface, and the source P-4 (T20) imports its
 * payslip hooks from (`usePayslip` · `usePayslipTrace` · `useAssembledPayslip`).
 *
 * Same shape as `./queues.ts`, `./classification.ts` and `./imports.ts`, THE
 * REFERENCE MODULES — `useAmbientClient` comes from `./query-plumbing.ts` so every hook
 * survives `app/test/render.test.tsx`'s bare mount (no `<QueryClientProvider>`, and
 * `enabled: hasProvider` keeps a bare mount from firing any fetch).
 *
 * PROGRESS IS POLLING, NOT SSE. `imports.ts`'s PD-292 ruling is the app-wide one:
 * there is no `EventSource` anywhere in `app/src`, and `app/test/pages/p02.spec.tsx`
 * asserts the run is read back through `GET /payroll/runs/{id}`. `usePayrollRun`
 * therefore polls while the last answer's `status` is non-terminal and stops on the
 * terminal statuses (`completed | failed | halted | frozen`) — a run that is still
 * `queued`/`running` is «still running»; an error answer is not.
 *
 * MONEY STAYS A STRING. Every amount the API sends (`gross`, `net`, the diff's
 * `before`/`after`/`delta`, `totals`) is handed back exactly as it arrived and
 * rendered through `<Num kind="money">`; nothing in this module parses, sums or
 * re-prices it (INV-5). Every list read declares the server's `total_row_count`
 * (INV-9) — the pages render the envelope's count, never `rows.length`.
 */

// ── the contracts' payload shapes, re-exported so consumers import one module ─

export type {
  AssembledPayslipResponse,
  AssembledPayslipVersion,
  FreezePayrollRunResponse,
  PayrollPeriodBlocking,
  PayrollPeriodRow,
  PayrollRunCounts,
  PayrollRunDiffResponse,
  PayrollRunDiffRow,
  PayrollRunHalt,
  PayrollRunResponse,
  PayrollRunRow,
  PayrollVersionKind,
  PayslipLineWire,
  PayslipResponse,
  PayslipRow,
  PayslipTraceResponse,
  StartPayrollRunInput,
  StartPayrollRunResponse,
} from '@tajwal/contracts'

export type PayrollPeriodsQuery = Omit<ContractPayrollPeriodsQuery, 'page' | 'limit'> & {
  page?: number
  limit?: number
  late?: boolean
}
export type PayrollPeriodsResponse = ListResponse<PayrollPeriodRow, PayrollPeriodListTotals> & {
  /**
   * R02-008: the entity's earliest month holding payroll-relevant data — the floor
   * P-1/P-2 navigation may reach (see `resolveEarliestYearMonth` on the server; not the
   * OT gate date). The server falls back to the current month − 2 when no such month
   * exists; an absent field is treated the same way by the screens.
   */
  earliest_year_month?: string | null
}
export type PayrollRunsQuery = Omit<ContractPayrollRunsQuery, 'page' | 'limit'> & { page?: number; limit?: number }
export type PayrollRunsResponse = ListResponse<PayrollRunRow>
export type PayrollRunPayslipsResponse = ListResponse<PayslipRow, PayslipListTotals>

/** Payroll-run version kind → Arabic label — P-2/P-3's one shared map. */
export const PAYROLL_VERSION_KIND_AR: Record<PayrollVersionKind, string> = {
  audit: 'تدقيق',
  post_audit: 'ما بعد التدقيق',
  payment: 'الصرف',
}

// ── the terminal statuses the run poll stops on ─────────────────────────────

const TERMINAL_RUN_STATUSES: ReadonlySet<PayrollRunResponse['run']['status']> = new Set([
  'completed',
  'failed',
  'halted',
  'frozen',
])

// ── query keys ───────────────────────────────────────────────────────────────

const KEYS = {
  periods: (query: PayrollPeriodsQuery) =>
    ['payroll', 'periods', query.site ?? null, query.from ?? null, query.to ?? null, query.late ?? null, query.page ?? null, query.limit ?? null] as const,
  runs: (query: PayrollRunsQuery) =>
    ['payroll', 'runs', query.period ?? null, query.cycle ?? null, query.page ?? null, query.limit ?? null] as const,
  run: (id: string | null | undefined) => ['payroll', 'run', id ?? null] as const,
  runPayslips: (id: string | null | undefined, halted: boolean, page: PageParams) =>
    ['payroll', 'run-payslips', id ?? null, halted, page.page, page.limit] as const,
  diff: (a: string | null | undefined, b: string | null | undefined) =>
    ['payroll', 'diff', a ?? null, b ?? null] as const,
  payslip: (id: string | null | undefined) => ['payroll', 'payslip', id ?? null] as const,
  payslipTrace: (id: string | null | undefined) => ['payroll', 'payslip-trace', id ?? null] as const,
  assembled: (person: string | null | undefined, period: string | null | undefined, runId?: string | null) =>
    ['payroll', 'assembled', person ?? null, period ?? null, runId ?? null] as const,
  /** The prefix every payroll read shares — a write invalidates them together. */
  all: () => ['payroll'] as const,
}

/**
 * The root of every payroll query key. Exported so a CROSS-MODULE write — an override
 * apply/void changes a payslip line and re-derives its slip totals — invalidates the
 * payslip and assembly reads (`./overrides.ts`), not only its own list.
 */
export const PAYROLL_QUERY_ROOT = KEYS.all()

// ── the period matrix (P-1) ──────────────────────────────────────────────────

/**
 * `GET /payroll/periods?site=&from=&to=` (spec §4) → `{rows, total_row_count}`. The
 * rows are department × month cells with the close state, the blocking counts BY
 * KIND AND OWNER (A-19) and the target-day alert (never a lock, §5.5.9); the screen
 * resolves department names through the phase-1 catalogue (`useSites` /
 * `useDepartments`, `./org.ts`).
 */
/**
 * The picker window a payroll screen offers: the current month and the `count − 1`
 * months before it (P-2, P-11 — FIX-17: P-11 read the server's default, the current
 * month only, so a department whose open month was August was unreachable).
 */
export function payrollMonthsBack(count: number): { from: string; to: string } {
  const to = currentPeriod()
  return { from: shiftPeriod(to, -(count - 1)), to }
}

/**
 * R02-008: every `yyyy-MM` from `from` to `to` inclusive — the option list a bounded
 * month picker renders (P-1's window stops, P-2's month control). Returned in ascending
 * order; a reversed range yields `[]` rather than throwing.
 */
export function monthsBetween(from: string, to: string): string[] {
  if (from > to) return []
  const months: string[] = []
  let cursor = from
  while (cursor <= to) {
    months.push(cursor)
    cursor = shiftPeriod(cursor, 1)
  }
  return months
}

export function usePayrollPeriods(
  query: PayrollPeriodsQuery = {},
): UseQueryResult<PayrollPeriodsResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = query.page !== undefined || query.limit !== undefined
  const request = {
    page: paged ? query.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? query.limit ?? 50 : OPTION_PAGE.limit,
    site: query.site,
    from: query.from,
    to: query.to,
    late: query.late,
  }
  const result = useQuery<PayrollPeriodsResponse, ApiError>(
    {
      queryKey: KEYS.periods(request),
      queryFn: () => api.get<PayrollPeriodsResponse>(`/payroll/periods${qs({
        site: request.site,
        from: request.from,
        to: request.to,
      }, { page: request.page, limit: request.limit })}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

// ── the run list, the run and its payslips (P-2/P-3) ─────────────────────────

/** `GET /payroll/runs?period=&cycle=` (spec §4) → `{rows, total_row_count}`. */
export function usePayrollRuns(
  query: PayrollRunsQuery = {},
  opts: { enabled?: boolean } = {},
): UseQueryResult<PayrollRunsResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = query.page !== undefined || query.limit !== undefined
  const request = {
    page: paged ? query.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? query.limit ?? 50 : OPTION_PAGE.limit,
    period: query.period,
    cycle: query.cycle,
  }
  const result = useQuery<PayrollRunsResponse, ApiError>(
    {
      queryKey: KEYS.runs(request),
      queryFn: () => api.get<PayrollRunsResponse>(`/payroll/runs${qs({
        period: request.period,
        cycle: request.cycle,
      }, { page: request.page, limit: request.limit })}`),
      enabled: hasProvider && (opts.enabled ?? true),
      ...keepPreviousWithin(request.period, request.cycle),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /payroll/runs/{id}` → run, halts by reason, counts and the snapshot ids.
 * `opts.poll` (default true) keeps a 500 ms `refetchInterval` while the last
 * answer's status is non-terminal — PD-292's polling, not SSE.
 */
export function usePayrollRun(
  id: string | null,
  opts: { poll?: boolean } = {},
): UseQueryResult<PayrollRunResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const poll = opts.poll ?? true
  return useQuery(
    {
      queryKey: KEYS.run(id),
      queryFn: () => api.get<PayrollRunResponse>(`/payroll/runs/${id}`),
      enabled: hasProvider && !!id,
      refetchInterval: (query) => {
        if (!poll) return false
        if (query.state.status === 'error') return false
        const status = query.state.data?.run.status
        return status && TERMINAL_RUN_STATUSES.has(status) ? false : 500
      },
    },
    client,
  )
}

/** `GET /payroll/runs/{id}/payslips?halted=` → slips with `total_row_count` (INV-9). */
export function usePayrollRunPayslips(
  id: string | null,
  halted = false,
  page: PageParams = OPTION_PAGE,
): UseQueryResult<PayrollRunPayslipsResponse, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<PayrollRunPayslipsResponse, ApiError>(
    {
      queryKey: KEYS.runPayslips(id, halted, page),
      queryFn: () =>
        api.get<PayrollRunPayslipsResponse>(
          `/payroll/runs/${id}/payslips${qs({ halted: halted || undefined }, page)}`,
        ),
      enabled: hasProvider && !!id,
      ...keepPreviousWithin(id, halted),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

/**
 * `GET /payroll/runs/{a}/diff/{b}` (spec §4, §2.17) → per person per line
 * `{before, after, delta, reason}` with the `reason_ref` evidence. No request
 * leaves until two DIFFERENT runs are named.
 */
export function usePayrollRunDiff(
  a: string | null | undefined,
  b: string | null | undefined,
): UseQueryResult<PayrollRunDiffResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.diff(a, b),
      queryFn: () => api.get<PayrollRunDiffResponse>(`/payroll/runs/${a}/diff/${b}`),
      enabled: hasProvider && !!a && !!b && a !== b,
    },
    client,
  )
}

// ── the payslip reads (P-4, T20 imports these) ──────────────────────────────

/** `GET /payslips/{id}` → the slip and its ordered lines (`quantity_twin` per line). */
export function usePayslip(
  id: string | null | undefined,
): UseQueryResult<PayslipResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.payslip(id),
      queryFn: () => api.get<PayslipResponse>(`/payslips/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/** `GET /payslips/{id}/trace` → per line, the ordered steps behind its amount. */
export function usePayslipTrace(
  id: string | null | undefined,
): UseQueryResult<PayslipTraceResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.payslipTrace(id),
      queryFn: () => api.get<PayslipTraceResponse>(`/payslips/${id}/trace`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/** `GET /persons/{id}/payslip?period=` → the ASSEMBLED السلب (siblings, halves, person lines). */
export function useAssembledPayslip(
  personId: string | null | undefined,
  period: string | null | undefined,
  /** E2E-010: an earlier run version from the response's `versions`; omitted ⇒ the current one. */
  runId?: string | null,
): UseQueryResult<AssembledPayslipResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const search = new URLSearchParams()
  if (period) search.set('period', period)
  if (runId) search.set('run_id', runId)
  return useQuery(
    {
      queryKey: KEYS.assembled(personId, period, runId),
      queryFn: () => api.get<AssembledPayslipResponse>(`/persons/${personId}/payslip?${search.toString()}`),
      enabled: hasProvider && !!personId && !!period,
    },
    client,
  )
}

// ── the writes (both idempotent through client.ts) ──────────────────────────

/**
 * `POST /payroll/runs {accounting_period_id | pay_cycle_id, version_kind}` →
 * `{run_id, job_id}` (spec §4). A closed period is a 409 `PeriodClosed`; the
 * `Idempotency-Key` is minted by `client.ts` so a retry is a retry.
 */
export function useStartPayrollRun(): UseMutationResult<
  StartPayrollRunResponse,
  ApiError,
  StartPayrollRunInput
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: StartPayrollRunInput) =>
        api.post<StartPayrollRunResponse>('/payroll/runs', body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}

/** `POST /payroll/runs/{id}/freeze` — the payment version only (spec §2.17). */
export function useFreezePayrollRun(): UseMutationResult<
  FreezePayrollRunResponse,
  ApiError,
  { id: string; body: FreezePayrollRunInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }) => api.post<FreezePayrollRunResponse>(`/payroll/runs/${id}/freeze`, body),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: KEYS.all() })
      },
    },
    client,
  )
}
