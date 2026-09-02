import { useContext } from 'react'
import {
  QueryClient,
  QueryClientContext,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type { RuleKind, ScopeLevel, Targeting, TargetingSubject, ResolutionTrace } from '@tajwal/contracts'
import { api, type ApiError } from './client'

/**
 * Hooks over `kernel/rules` (spec §5, §4) — the REFERENCE module every later
 * screen-wiring task copies the shape of. Two conventions here are load-bearing
 * enough to repeat once, at the top, rather than at each call site:
 *
 *   Money and decimal template parameters stay STRINGS end to end. The API sends
 *   "576.9230", never a JS number, and nothing in this file (or a caller) may run
 *   `Number()` / `parseFloat()` over one (INV-5, CONVENTIONS §6). `<Num>` renders a
 *   string without ever parsing it.
 *
 *   Every hook survives being called with NO `<QueryClientProvider>` above it.
 *   `app/test/render.test.tsx` mounts all 81 screens directly — no provider, no
 *   session, "the demo the client clicks through" — so a screen that has been wired
 *   must not crash that smoke test. See `useAmbientClient` below for how.
 */

// ── the provider-less render-smoke-test escape hatch ────────────────────────

/**
 * A private, otherwise-inert `QueryClient`. `useQuery`/`useMutation` accept an
 * explicit client as their SECOND argument in TanStack Query v5, which bypasses
 * `useContext` entirely — so a hook below always has a client to call, whether or
 * not an ancestor mounted `<QueryClientProvider>`. When one is mounted (the real
 * app's `main.tsx`, or a test's own wrapper — `a09.spec.tsx`, `a12.spec.tsx`) that
 * REAL client is what gets used, and mutations invalidate on it correctly. This
 * fallback is reached only in `render.test.tsx`'s bare `<C screen={s} />` mount,
 * where `enabled: hasProvider` below additionally keeps every query from ever
 * firing a real `fetch` — a screen rendered outside the real app shows its own
 * loading state and nothing else, never a crash and never a stray network call.
 */
const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})

function useAmbientClient(): { client: QueryClient; hasProvider: boolean } {
  const ctx = useContext(QueryClientContext)
  return { client: ctx ?? FALLBACK_QUERY_CLIENT, hasProvider: ctx !== undefined }
}

// ── shapes (CONVENTIONS §4 envelope; camelCase mirrors kernel/rules/index.ts) ─

export type ListResponse<T> = { rows: T[]; total_row_count: number; totals: Record<string, unknown> }

export type RuleSetKind = 'system' | 'site_profile'
export type RuleSetStatus = 'draft' | 'dry_run_ready' | 'active' | 'superseded' | 'retired'

/** `GET /rule-sets` row — snake_case, straight off `RuleSetController.list`'s SELECT. */
export type RuleSetListRow = {
  id: string
  legal_entity_id: string
  name: string
  kind: RuleSetKind
  status: RuleSetStatus
  version: number
  version_hash: string | null
  effective_from: string | null
  effective_to: string | null
  forked_from_id: string | null
  superseded_by: string | null
  created_by: string
  activated_by: string | null
}

export type RuleRow = {
  id: string
  ruleSetId: string
  kind: RuleKind
  targeting: Targeting
  priority: number
  scopeLevel: ScopeLevel
  templateId: string
  parameters: Record<string, unknown>
  notes?: string
}

/** `GET /rule-sets/{id}` — `RuleSetService.get()`'s object, camelCase, plus its rules. */
export type RuleSetDetail = {
  id: string
  legalEntityId: string
  name: string
  kind: RuleSetKind
  status: RuleSetStatus
  version: number
  versionHash: string | null
  effectiveFrom: string | null
  forkedFromId: string | null
  supersededBy: string | null
  createdBy: string
  activatedBy: string | null
  dryRunReportId: string | null
  completenessReportId: string | null
  rules: RuleRow[]
}

/** `GET /rule-sets/{a}/diff/{b}` — `RuleSetDiff` (kernel/rules/index.ts). */
export type RuleSetDiff = {
  added: RuleRow[]
  removed: RuleRow[]
  changed: Array<{
    ruleId: string
    targeting?: { before: Targeting; after: Targeting }
    priority?: { before: number; after: number }
    templateVersion?: { before: number; after: number }
    parameters: Array<{ name: string; before: unknown; after: unknown }>
  }>
}

export type TemplateRow = {
  id: string
  kind: RuleKind
  code: string
  templateVersion: number
  parameterSchema: Record<string, unknown>
  implementationKey: string
}

/** A `dry_run_report` row's per-subject line — money fields are strings (INV-5). */
export type DryRunRow = {
  subject: Partial<TargetingSubject>
  before: string
  after: string
  delta: string
  traceBeforeId?: string
  traceAfterId?: string
}

/** `GET /dry-run-reports/{id}` and the (synchronous, see `useDryRun` below) response of `POST .../dry-run`. */
export type DryRunReport = {
  id: string
  rule_set_id: string
  version_hash: string
  period: string
  status: string
  rows: DryRunRow[]
  /** Kinds with no evaluator yet — reported as skipped, never as a zero delta (spec §3). */
  skipped: Array<{ kind: string; reason: string }>
  /** INV-9: computed by the server over the FULL population, never the page. */
  total_row_count: number
  totals: { delta?: string } & Record<string, unknown>
  trace_id: string
}

export type CompletenessSeverity = 'error' | 'warning'

export type CompletenessCode =
  | 'gap'
  | 'ambiguous'
  | 'missing_default'
  | 'denominator_inversion'
  | 'premium_below_basic'
  | 'leave_tiers_not_contiguous'
  | 'missing_accrual_window'
  | 'missing_price_list_item'
  | 'missing_correction_policy'
  | 'missing_queue_sla'
  | 'ss_allocation_not_unique'
  | 'missing_ot_authorization'

/** A `completeness_report.rows[]` entry (spec §2.4, third meeting §4.3). */
export type CompletenessRow = {
  severity: CompletenessSeverity
  code: CompletenessCode
  kind: RuleKind | null
  cohort: Partial<TargetingSubject>
  rules: string[]
  parameter?: string
  message_ar: string
  /** The A-10 deep link the SERVER built — never reassembled client-side. */
  fix_link: string
}

export type CompletenessReport = {
  id: string
  ruleSetId: string
  versionHash: string
  cohortCount: number
  errorCount: number
  warningCount: number
  rows: CompletenessRow[]
  acknowledgedWarnings: string[]
  acknowledgedBy: string | null
  acknowledgedAt: string | null
}

// ── query keys ────────────────────────────────────────────────────────────

export type RuleSetListParams = { status?: RuleSetStatus; kind?: RuleSetKind }

const KEYS = {
  ruleSets: (params?: RuleSetListParams) => ['rule-sets', 'list', params ?? {}] as const,
  ruleSet: (id: string | undefined) => ['rule-sets', 'detail', id] as const,
  diff: (a: string | undefined, b: string | undefined) => ['rule-sets', 'diff', a, b] as const,
  templates: (kind?: RuleKind) => ['rule-templates', kind ?? 'all'] as const,
  dryRunReport: (id: string | undefined) => ['dry-run-reports', id] as const,
  trace: (id: string | undefined) => ['traces', id] as const,
}

// ── reads ─────────────────────────────────────────────────────────────────

export function useRuleSets(params?: RuleSetListParams): UseQueryResult<ListResponse<RuleSetListRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const qs = new URLSearchParams()
  if (params?.status) qs.set('status', params.status)
  if (params?.kind) qs.set('kind', params.kind)
  const query = qs.toString()
  return useQuery(
    {
      queryKey: KEYS.ruleSets(params),
      queryFn: () => api.get<ListResponse<RuleSetListRow>>(query ? `/rule-sets?${query}` : '/rule-sets'),
      enabled: hasProvider,
    },
    client,
  )
}

export function useRuleSet(id: string | undefined): UseQueryResult<RuleSetDetail, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.ruleSet(id),
      queryFn: () => api.get<RuleSetDetail>(`/rule-sets/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/**
 * `GET /rule-sets/{a}/diff/{b}` — per-rule added/removed/changed. Argument order is
 * load-bearing: `a` is the set diffed FROM (a draft's `forkedFromId`), `b` is the
 * set diffed TO (the draft itself). Reversing them turns every new rule into a
 * deleted one.
 */
export function useRuleSetDiff(a: string | undefined, b: string | undefined): UseQueryResult<RuleSetDiff, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.diff(a, b),
      queryFn: () => api.get<RuleSetDiff>(`/rule-sets/${a}/diff/${b}`),
      enabled: hasProvider && !!a && !!b,
    },
    client,
  )
}

export function useRuleTemplates(kind?: RuleKind): UseQueryResult<ListResponse<TemplateRow>, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.templates(kind),
      queryFn: () => api.get<ListResponse<TemplateRow>>(kind ? `/rule-templates?kind=${kind}` : '/rule-templates'),
      enabled: hasProvider,
    },
    client,
  )
}

/**
 * `GET /dry-run-reports/{id}` — the report a rule set's `dryRunReportId` points at.
 * Separate from `useDryRun` (below) on purpose: reading the ALREADY-ATTACHED report
 * (what A-9 shows for the active set) is a query; RUNNING a new one is an action.
 */
export function useDryRunReport(id: string | undefined): UseQueryResult<DryRunReport, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.dryRunReport(id),
      queryFn: () => api.get<DryRunReport>(`/dry-run-reports/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/** `GET /traces/{id}` — `{subject, produced_value, steps}` (PRD §4.5, "لماذا هذا الرقم؟"). */
export function useTrace(id: string | undefined): UseQueryResult<ResolutionTrace, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  return useQuery(
    {
      queryKey: KEYS.trace(id),
      queryFn: () => api.get<ResolutionTrace>(`/traces/${id}`),
      enabled: hasProvider && !!id,
    },
    client,
  )
}

// ── mutations ─────────────────────────────────────────────────────────────

/**
 * `POST /rule-sets/{id}/fork` — guardrail 2: a change to an activated set is a new
 * VERSION, never an edit. The list is the source of truth (CONVENTIONS §6): on
 * success this invalidates it rather than splicing the response into local state,
 * so the draft on screen never drifts from the draft on the server.
 */
export function useForkRuleSet(): UseMutationResult<RuleSetDetail, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (ruleSetId: string) => api.post<RuleSetDetail>(`/rule-sets/${ruleSetId}/fork`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['rule-sets'] })
      },
    },
    client,
  )
}

/** `POST /rule-sets/{id}/rules` — 409 if the set is not a draft (INV-15), 422 per-field from the template's schema. */
export function useSaveRule(): UseMutationResult<
  RuleRow,
  ApiError,
  { ruleSetId: string; rule: Omit<RuleRow, 'id' | 'ruleSetId'> }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ ruleSetId, rule }: { ruleSetId: string; rule: Omit<RuleRow, 'id' | 'ruleSetId'> }) =>
        api.post<RuleRow>(`/rule-sets/${ruleSetId}/rules`, rule),
      onSuccess: (_saved, { ruleSetId }) => {
        void client.invalidateQueries({ queryKey: KEYS.ruleSet(ruleSetId) })
      },
    },
    client,
  )
}

/**
 * `POST /rule-sets/{id}/dry-run` — runs a NEW dry run for `period`. The landed
 * controller answers synchronously with the finished report (not a job id — spec
 * §4's table describes an eventual SSE job, but `rule-set.controller.ts` as landed
 * returns the report directly, so that is what this hook types and what callers get
 * back from `onSuccess`/`mutateAsync`).
 */
export function useDryRun(
  ruleSetId: string | undefined,
): UseMutationResult<DryRunReport, ApiError, { period: string }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ period }: { period: string }) =>
        api.post<DryRunReport>(`/rule-sets/${ruleSetId}/dry-run`, { period }),
      onSuccess: (report) => {
        client.setQueryData(KEYS.dryRunReport(report.id), report)
        if (ruleSetId) void client.invalidateQueries({ queryKey: KEYS.ruleSet(ruleSetId) })
      },
    },
    client,
  )
}

/**
 * `POST /rule-sets/{id}/completeness-check` — runs the check and returns the
 * report. A mutation, not a query: the report is not something a screen loads on
 * mount, it is something a payroll accountant explicitly asks for (A-12's «فحص»
 * button) — running it on every visit to the screen would persist a
 * `completeness_report` row and repoint `rule_set.completeness_report_id` at it
 * every time someone merely opened the page.
 */
export function useCompleteness(
  ruleSetId: string | undefined,
): UseMutationResult<CompletenessReport, ApiError, { period?: string } | undefined> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (vars: { period?: string } | undefined) =>
        api.post<CompletenessReport>(
          `/rule-sets/${ruleSetId}/completeness-check`,
          vars?.period ? { period: vars.period } : undefined,
        ),
      onSuccess: () => {
        if (ruleSetId) void client.invalidateQueries({ queryKey: KEYS.ruleSet(ruleSetId) })
      },
    },
    client,
  )
}

/**
 * Records that a human accepted these warnings (spec §2.4; `checker.ts`'s
 * `acknowledge(reportId, warningKeys, by)`), and now reachable at
 * POST /api/completeness-reports/{id}/acknowledge. Previously NOT behind a route in the
 * landed API — no controller exposes it (`rule-set.controller.ts` and
 * `dry-run-report.controller.ts` are the only two kernel/rules controllers
 * registered in `app.module.ts`). This calls the route the endpoint is documented
 * to land at (`a12.spec.tsx`'s own comment: "Expected route: POST
 * /api/completeness-reports/{id}/acknowledge") so A-12 is correct the moment it
 * ships; until then this 404s against a real server. Flagged in the task report.
 *
 * `warningKeys` REPLACES the acknowledged set on the server (it is not additive —
 * `checker.ts` does `SET acknowledged_warnings = $2::jsonb`), so a caller
 * acknowledging one more warning must pass the union of what was already
 * acknowledged plus the new code, not the new code alone.
 */
export function useAcknowledgeCompletenessWarnings(): UseMutationResult<
  CompletenessReport,
  ApiError,
  { reportId: string; warningKeys: string[] }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ reportId, warningKeys }: { reportId: string; warningKeys: string[] }) =>
        api.post<CompletenessReport>(`/completeness-reports/${reportId}/acknowledge`, { warningKeys }),
    },
    client,
  )
}

/**
 * `POST /rule-sets/{id}/activate` — `{reason}` → the activated set, or 409
 * `DryRunRequired` / `CompletenessErrors` / `WarningsUnacknowledged` /
 * `AuthorActivatorSame`. Sensitive and audited (spec §2.7): a non-empty `reason` is
 * required or the API answers 422 — this hook sends whatever the caller passes
 * through unchanged, it never defaults a blank reason to satisfy the shape.
 */
export function useActivate(
  ruleSetId: string | undefined,
): UseMutationResult<RuleSetDetail, ApiError, { reason: string }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ reason }: { reason: string }) =>
        api.post<RuleSetDetail>(`/rule-sets/${ruleSetId}/activate`, { reason }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['rule-sets'] })
      },
    },
    client,
  )
}
