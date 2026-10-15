import { useEffect } from 'react'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import {
  dryRunJobResponseSchema,
  dryRunProgressEventSchema,
  dryRunReportResponseSchema,
  dryRunStartInputSchema,
  dryRunStartResponseSchema,
  type DryRunJobResponse,
  type DryRunStartResponse,
} from '@tajwal/contracts'
import type {
  RuleKind,
  RuleSetListTotals,
  ScopeLevel,
  Targeting,
  TargetingSubject,
  ResolutionTrace,
} from '@tajwal/contracts'
import { api, type ApiError } from './client'
import { OPTION_PAGE, qs, truncatedOf, useAmbientClient, keepPreviousWithin } from './query-plumbing'
import type { ListResponse } from './query-plumbing'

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
 *   must not crash that smoke test. See `./query-plumbing.ts` for how.
 */

// ── shapes (CONVENTIONS §4 envelope; camelCase mirrors kernel/rules/index.ts) ─

export type { ListResponse }

export type RuleSetKind = 'system' | 'site_profile'
export type StaffRoleOption = { id: string; code: string; name_ar: string }

export function useStaffRoleOptions() {
  const { client, hasProvider } = useAmbientClient()
  return useQuery({
    queryKey: ['rules', 'staff-role-options'],
    queryFn: () => api.get<StaffRoleOption[]>('/rule-sets/staff-role-options'),
    enabled: hasProvider,
  }, client)
}
export type RuleSetStatus = 'draft' | 'dry_run_ready' | 'active' | 'superseded' | 'retired'

/** Rule-set status → Arabic label — A-9/A-10's one shared map. */
export const RULE_SET_STATUS_AR: Record<RuleSetStatus, string> = {
  draft: 'مسوّدة',
  dry_run_ready: 'جاهزة للتفعيل',
  active: 'نشط',
  superseded: 'مؤرشف',
  retired: 'مسحوب',
}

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
  /** Classification freshness (30 Sep 2026): durable work committed by activation. */
  reprocessing?: {
    departmentMonthsQueued: number
    contractMonthsQueued: number
    proposedPeriodsSkipped: number
    closedPeriodsSkipped: number
  }
  /**
   * RE-013 follow-up (coordinator, 26 Sep 2026) — present on `GET /rule-sets/{id}`
   * (never on `activate()`'s own response, where it is meaningless). `null` when
   * not stale; computed server-side by `computeStaleAgainst()`
   * (`kernel/rules/rule-set.service.ts`) — the SAME function `activate()`'s 409
   * `RuleSetStale` guardrail calls, so A-9's warning and the server's refusal can
   * never disagree about what "stale" means. Deliberately NOT derived from
   * whatever page of `GET /rule-sets` happens to be loaded.
   */
  staleAgainst?: { activeId: string; activeVersion: number; activeName: string } | null
}

/**
 * `GET /rule-sets/{id}/activation-preview` (owner ruling 27 Sep 2026, E2E-R02-006) —
 * what A-9's activation dialog reads for a candidate «يسري من» date: whether a past
 * date is allowed and which open months it would recompute. Never writes.
 */
export type ActivationPreview = {
  effectiveFrom: string
  isPast: boolean
  reasonRequired: boolean
  allowed: boolean
  refusalCondition: string | null
  /** PD-582: the first affected month that is proposed/closed and blocks the date. */
  blockingMonth: string | null
  recomputeMonths: string[]
  /** Classified employee-days kept as client-approved, keyed by affected open month. */
  clientFinalPreservedByMonth: Record<string, number>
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
  employment_contract_id?: string
  person_name_ar?: string | null
  before: string
  after: string
  delta: string
  traceBeforeId?: string
  traceAfterId?: string
}

/**
 * RE-008/PD-568 — one rule kind's own outcome, always present for all 26 kinds. A
 * `status: 'computed'` outcome is shaped per kind family (see `kind-preview.ts`'s own
 * comment for the exact shapes); `not_previewable` is refused unless `reason` names a
 * real, specific obstacle — NEVER a stand-in for "0 changed".
 */
export type DryRunKindOutcome = {
  kind: string
  changed: boolean
  status: 'computed' | 'not_previewable'
  outcome?: Record<string, unknown>
  reason?: string
}

/** `GET /dry-run-reports/{id}` — the completed durable report. */
export type DryRunReport = {
  id: string
  rule_set_id: string
  version_hash: string
  period: string
  status: string
  rows: DryRunRow[]
  /** Kinds with no evaluator yet — reported as skipped, never as a zero delta (spec §3). */
  skipped: Array<{ kind: string; reason: string }>
  /** RE-008/PD-568 — every one of the 26 kinds, always; the headline never reads as a bare 0. */
  kind_outcomes: DryRunKindOutcome[]
  /** RE-008/PD-568 — true when the affected-contract computation hit its cost bound. */
  truncated: boolean
  /** RE-008/PD-568 — evaluated/affected/unaffected counts, net delta, reprocessing, etc. */
  summary?: Record<string, unknown>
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

export type RuleSetListParams = { page?: number; limit?: number; status?: RuleSetStatus; kind?: RuleSetKind }
export type RuleSetDetailParams = { order?: 'scope_priority' }
export type RuleTemplateListParams = { page?: number; limit?: number; kind?: RuleKind }

const KEYS = {
  ruleSets: (params?: RuleSetListParams) => ['rule-sets', 'list', params ?? {}] as const,
  ruleSet: (id: string | undefined, params?: RuleSetDetailParams) => ['rule-sets', 'detail', id, params ?? {}] as const,
  diff: (a: string | undefined, b: string | undefined) => ['rule-sets', 'diff', a, b] as const,
  templates: (params: RuleTemplateListParams) => ['rule-templates', params] as const,
  dryRunReport: (id: string | undefined) => ['dry-run-reports', id] as const,
  activationPreview: (id: string | undefined, effectiveFrom: string | undefined) =>
    ['rule-sets', 'activation-preview', id, effectiveFrom] as const,
  trace: (id: string | undefined) => ['traces', id] as const,
}

// ── reads ─────────────────────────────────────────────────────────────────

export function useRuleSets(
  params?: RuleSetListParams,
): UseQueryResult<ListResponse<RuleSetListRow, RuleSetListTotals>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const paged = params?.page !== undefined || params?.limit !== undefined
  const request = {
    page: paged ? params?.page ?? 1 : OPTION_PAGE.page,
    limit: paged ? params?.limit ?? 50 : OPTION_PAGE.limit,
    status: params?.status,
    kind: params?.kind,
  }
  const query = qs({ status: request.status, kind: request.kind }, request)
  const result = useQuery<ListResponse<RuleSetListRow, RuleSetListTotals>, ApiError>(
    {
      queryKey: KEYS.ruleSets(request),
      queryFn: () => api.get<ListResponse<RuleSetListRow, RuleSetListTotals>>(`/rule-sets${query}`),
      enabled: hasProvider,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) }
}

export function useRuleSet(
  id: string | undefined,
  params?: RuleSetDetailParams,
): UseQueryResult<RuleSetDetail, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  // `/rule-sets/:id` is an exempt detail route with no query schema. The bounded
  // sibling ordering belongs to the editor, so an order hint must never cross the
  // wire and become an unknown-key 422.
  void params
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

export function useRuleTemplates(
  paramsOrKind: RuleTemplateListParams | RuleKind = { ...OPTION_PAGE },
): UseQueryResult<ListResponse<TemplateRow>, ApiError> & { truncated: boolean } {
  const { client, hasProvider } = useAmbientClient()
  const params = typeof paramsOrKind === 'string' ? { kind: paramsOrKind, ...OPTION_PAGE } : paramsOrKind
  const request = {
    page: params.page ?? OPTION_PAGE.page,
    limit: params.limit ?? OPTION_PAGE.limit,
    kind: params.kind,
  }
  const result = useQuery(
    {
      queryKey: KEYS.templates(request),
      queryFn: () => api.get<ListResponse<TemplateRow>>(`/rule-templates${qs({ kind: request.kind }, request)}`),
      enabled: hasProvider,
      ...keepPreviousWithin(request.kind),
    },
    client,
  )
  return { ...result, truncated: truncatedOf(result.data) } as UseQueryResult<
    ListResponse<TemplateRow>,
    ApiError
  > & { truncated: boolean }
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
      queryFn: async () => dryRunReportResponseSchema.parse(await api.get<unknown>(`/dry-run-reports/${id}`)) as unknown as DryRunReport,
      enabled: hasProvider && !!id,
    },
    client,
  )
}

/**
 * `GET /rule-sets/{id}/activation-preview?effective_from=` — E2E-R02-006. A-9 reads
 * this while the clerk chooses «يسري من», so the dialog can say which open months a
 * backdate would recompute before anything is confirmed.
 */
export function useActivationPreview(
  id: string | undefined,
  effectiveFrom: string | undefined,
): UseQueryResult<ActivationPreview, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ effective_from: effectiveFrom })
  return useQuery(
    {
      queryKey: KEYS.activationPreview(id, effectiveFrom),
      queryFn: () => api.get<ActivationPreview>(`/rule-sets/${id}/activation-preview${query}`),
      enabled: hasProvider && !!id && !!effectiveFrom,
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

/**
 * `POST /rule-sets/{id}/rules` — 409 if the set is not a draft (INV-15), 422 per-field
 * from the template's schema. One endpoint does both create and edit: pass `id` (an
 * existing rule already on this set) to update it in place, or omit it for a new
 * rule — `RuleSetService.saveRule()`'s own same-set-ownership check decides which.
 *
 * spec §4's endpoint table writes the payload in snake_case (`scope_level`,
 * `template_id`) — confirmed live by `envelope.spec.ts`'s HTTP-level 422 cases, which
 * send exactly that shape — while `RuleRow` here (and the service's own type) is
 * camelCase, since that is what a GET response and the rest of this file already
 * are. This hook is therefore the one place that translates: RE-001 was every save
 * failing 422 because nothing did.
 */
export function useSaveRule(): UseMutationResult<
  RuleRow,
  ApiError,
  { ruleSetId: string; rule: Omit<RuleRow, 'id' | 'ruleSetId'> & { id?: string }; reasonCodeId?: string | null }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({
        ruleSetId,
        rule,
        reasonCodeId,
      }: {
        ruleSetId: string
        rule: Omit<RuleRow, 'id' | 'ruleSetId'> & { id?: string }
        reasonCodeId?: string | null
      }) =>
        api.post<RuleRow>(`/rule-sets/${ruleSetId}/rules`, {
          id: rule.id,
          kind: rule.kind,
          targeting: rule.targeting,
          priority: rule.priority,
          scope_level: rule.scopeLevel,
          template_id: rule.templateId,
          parameters: rule.parameters,
          notes: rule.notes,
          /*
           * PD-673 R9 / §12.0b A-9/A-10: the MANDATORY reason for saving a
           * `fingerprint_exempt_policy` of `standard` over the exempt cohort. The server
           * reads it off the body (`rule-set.controller.ts`) and refuses the save without
           * it (`ReasonRequired`) — and until this hook sent it, the one configuration
           * that warning exists to permit was impossible to save at all: the operator was
           * refused with a request to give a reason the screen had nowhere to give.
           *
           * Omitted rather than sent as `null` for every other rule, so a rule that needs
           * no reason does not carry an empty one.
           */
          ...(reasonCodeId ? { reason_code_id: reasonCodeId } : {}),
        }),
      onSuccess: (_saved, { ruleSetId }) => {
        void client.invalidateQueries({ queryKey: KEYS.ruleSet(ruleSetId) })
      },
    },
    client,
  )
}

/** `POST /rule-sets/{id}/dry-run` accepts a job; the report is read on completion. */
export function useDryRun(
  ruleSetId: string | undefined,
): UseMutationResult<DryRunStartResponse, ApiError, { period: string; effective_from?: string }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: async (input: { period: string; effective_from?: string }) =>
        dryRunStartResponseSchema.parse(
          await api.post<unknown>(`/rule-sets/${ruleSetId}/dry-run`, dryRunStartInputSchema.parse(input)),
        ),
    },
    client,
  )
}

/** SSE makes progress immediate; the bounded status poll covers late subscriptions and reconnects. */
export function useDryRunJob(ruleSetId: string | undefined, jobId: string | undefined): UseQueryResult<DryRunJobResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const result = useQuery<DryRunJobResponse, ApiError>({
    queryKey: ['rule-sets', ruleSetId, 'dry-run-jobs', jobId],
    queryFn: async () => dryRunJobResponseSchema.parse(
      await api.get<unknown>(`/rule-sets/${ruleSetId}/dry-run-jobs/${jobId}`),
    ),
    enabled: hasProvider && Boolean(ruleSetId && jobId),
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === 'complete' || status === 'failed' ? false : 2_000
    },
  }, client)
  const terminal = result.data?.status === 'complete' || result.data?.status === 'failed'

  useEffect(() => {
    if (!jobId || !ruleSetId || !hasProvider || terminal || typeof EventSource === 'undefined') return undefined
    const source = new EventSource('/api/events')
    source.onmessage = (message) => {
      let payload: unknown
      try { payload = JSON.parse(message.data as string) } catch { return }
      const parsed = dryRunProgressEventSchema.safeParse(payload)
      if (!parsed.success || parsed.data.job_id !== jobId || parsed.data.rule_set_id !== ruleSetId) return
      void client.invalidateQueries({ queryKey: ['rule-sets', ruleSetId, 'dry-run-jobs', jobId] })
    }
    return () => source.close()
  }, [client, hasProvider, jobId, ruleSetId, terminal])

  useEffect(() => {
    if (result.data?.status === 'complete' && ruleSetId) {
      void client.invalidateQueries({ queryKey: KEYS.ruleSet(ruleSetId) })
    }
  }, [client, result.data?.status, ruleSetId])
  return result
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
 * `acknowledge(reportId, warningKeys, by)`), at
 * `POST /api/completeness-reports/{id}/acknowledge` — `CompletenessReportController`,
 * registered in `app.module.ts` alongside every other `kernel/rules` controller.
 *
 * `warningKeys` REPLACES the acknowledged set on the server (it is not additive —
 * `checker.ts` does `SET acknowledged_warnings = $2::jsonb`), so a caller
 * acknowledging one more warning must pass the union of what was already
 * acknowledged plus the new code, not the new code alone. RE-009: the controller
 * used to read `body.warnings` — a key this hook never sent — so every
 * acknowledgement silently stored an empty set; both sides now agree on
 * `warningKeys`, the name the service itself uses.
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
 * `POST /rule-sets/{id}/activate` — `{reason, effective_from?}` → the activated set,
 * or 409 `DryRunRequired` / `CompletenessErrors` / `WarningsUnacknowledged` /
 * `AuthorActivatorSame` / `RuleSetStale` (RE-013), or 422 for a refused backdate.
 * Sensitive and audited (spec §2.7): a non-empty `reason` is required or the API
 * answers 422 — this hook sends whatever the caller passes through unchanged, it
 * never defaults a blank reason to satisfy the shape. `effective_from` (E2E-R02-006)
 * is the day the rules take effect; absent = today.
 */
export function useActivate(
  ruleSetId: string | undefined,
): UseMutationResult<RuleSetDetail, ApiError, { reason: string; effective_from?: string }> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ reason, effective_from }: { reason: string; effective_from?: string }) =>
        api.post<RuleSetDetail>(`/rule-sets/${ruleSetId}/activate`, {
          reason,
          ...(effective_from ? { effective_from } : {}),
        }),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['rule-sets'] })
      },
    },
    client,
  )
}

/**
 * `POST /rule-sets/{id}/retire` (RE-005) — the only cleanup route for a draft or
 * dry_run_ready set nobody wants any more; refuses `RuleSetFrozen` on anything
 * else. A9 uses this behind a confirmation modal («حذف المسودة»).
 */
export function useRetireRuleSet(): UseMutationResult<RuleSetDetail, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (ruleSetId: string) => api.post<RuleSetDetail>(`/rule-sets/${ruleSetId}/retire`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['rule-sets'] })
      },
    },
    client,
  )
}

/**
 * `POST /rule-sets/{id}/rules/{ruleId}/archive` (RE-005) — the route
 * `rules.rule.archive` already existed for, with nothing reaching it. A10 uses
 * this behind a confirmation modal («أرشفة القاعدة»).
 */
export function useArchiveRule(): UseMutationResult<
  { ok: true },
  ApiError,
  { ruleSetId: string; ruleId: string }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ ruleSetId, ruleId }: { ruleSetId: string; ruleId: string }) =>
        api.post<{ ok: true }>(`/rule-sets/${ruleSetId}/rules/${ruleId}/archive`),
      onSuccess: (_result, { ruleSetId }) => {
        void client.invalidateQueries({ queryKey: KEYS.ruleSet(ruleSetId) })
      },
    },
    client,
  )
}

/**
 * `POST /rule-sets/{id}/rebase` (RE-013) — replays a stale draft's own edits onto
 * a fresh fork of the CURRENT active set. 409 `RuleSetRebaseConflict` when the
 * same rule identity changed on both sides since their common ancestor.
 */
export type RebaseResult = { ruleSetId: string; addedCount: number; removedCount: number; changedCount: number }

export function useRebaseRuleSet(): UseMutationResult<RebaseResult, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (staleDraftId: string) => api.post<RebaseResult>(`/rule-sets/${staleDraftId}/rebase`),
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ['rule-sets'] })
      },
    },
    client,
  )
}
