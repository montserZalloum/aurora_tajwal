import type {
  AttendanceDayFact,
  Money,
  ResolutionTrace,
  ResolutionTraceStep,
  RuleKind,
  RuleSetStatus as ContractRuleSetStatus,
  ScopeLevel,
  ScopeName,
  Targeting,
  TargetingSubject,
} from '@tajwal/contracts'
import type { Tx } from '../../platform/db/tx.js'

/**
 * kernel/rules — the engine every later phase resolves against (PRD §4).
 *
 * Signatures fixed in P0-T04; bodies land in P0-T08 (tables, templates, versioning),
 * P0-T09 (targeting, resolution, trace), P0-T12 (completeness) and P0-T13 (dry run,
 * activation, the monthly evaluator).
 */

export type RuleSetStatus = ContractRuleSetStatus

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

export type RuleSetRow = {
  id: string
  legalEntityId: string
  name: string
  kind: 'system' | 'site_profile'
  status: RuleSetStatus
  version: number
  versionHash: string | null
  effectiveFrom: string | null
  /** Where a fork came from — the provenance A-9 renders in the version list. */
  forkedFromId: string | null
  supersededBy: string | null
  /**
   * `user_account.id`, or one of the two reserved system actors `'seed'` and
   * `'system'`. Untyped TEXT with no foreign key precisely because of those two:
   * the migration and the seed both write rule sets before any account exists.
   */
  createdBy: string
  createdByDisplayName?: string | null
  activatedBy: string | null
  activatedByDisplayName?: string | null
  dryRunReportId: string | null
  completenessReportId: string | null
  /** Classification freshness (30 Sep 2026): queue totals, only on activate()'s return. */
  reprocessing?: {
    departmentMonthsQueued: number
    contractMonthsQueued: number
    proposedPeriodsSkipped: number
    closedPeriodsSkipped: number
  }
  /** Durable department/contract-month work committed with this activation. */
  /**
   * RE-013 follow-up (coordinator, 26 Sep 2026) — populated on `get()` (never on
   * `activate()`'s own return, where it is meaningless — an activated set just
   * became the active one). `null` when the set is not stale, is not `kind =
   * 'system'`, has no `forked_from_id`, or no active system set exists yet.
   * Computed by `computeStaleAgainst()` (`rule-set.service.ts`) — the SAME
   * function `activation.service.ts`'s guardrail 0 calls, so the two can never
   * disagree about what "stale" means.
   */
  staleAgainst?: StaleAgainst
}

/** See `RuleSetRow.staleAgainst`. */
export type StaleAgainst = { activeId: string; activeVersion: number; activeName: string } | null

export type TemplateRow = {
  id: string
  kind: RuleKind
  code: string
  templateVersion: number
  parameterSchema: Record<string, unknown>
  implementationKey: string
}

/** What `resolve()` hands back: the winning rule, its merged parameters, and the trace step. */
export type Resolution = {
  rule: RuleRow
  /** The rule's parameters merged over the template's defaults (guardrail 1). */
  parameters: Record<string, unknown>
  step: ResolutionTraceStep
}

/**
 * One targeting-matched candidate the resolver considered (P4-FIX-04), in the
 * resolver's deterministic order (scope_level DESC, priority DESC, rule_id ASC).
 * This is the audit evidence a classification `MatchedRule` (spec §2.10) is built
 * from: `ruleId`, the winning scope vocabulary (`ScopeName`, the same `scopeName`
 * `ResolvedRule` uses), the candidate's declared `priority` (the second sort key,
 * PRD §4.2), a nonempty `because` explanation, and `won` — exactly one entry per
 * resolution is the winner.
 *
 * The winner's `because` is the scope comparison that decided it
 * (`scope=person(…) > scope=site(…)`, spec §2.6); a runner-up's is the scope it was
 * found at (`scope=site(…)`). Both are nonempty, so no consumer has to invent one.
 */
export type RuleMatchEvidence = {
  ruleId: string
  scope: ScopeName
  /** The rule's declared priority — the sort key below scope level (PRD §4.2). */
  priority: number
  because: string
  won: boolean
}

/**
 * The explainable resolution (P4-FIX-04): the base `Resolution` plus every
 * targeting-matched candidate, so a caller can name the rules that did NOT win
 * without re-running the resolver's candidate query. `matched` is nonempty, in
 * deterministic resolver order, and `matched[0].ruleId` is `rule.id`.
 */
export type ExplainableResolution = Resolution & {
  matched: RuleMatchEvidence[]
}

// ------------------------------------------------------------------ P0-T09
export interface TargetingCompiler {
  /** Does this subject match? Used by the resolver. */
  matches(targeting: Targeting, subject: TargetingSubject): boolean
  /**
   * The same predicate as SQL over the cohort view, used by the completeness check.
   * A property test asserts the two agree on a thousand random subjects — because a
   * completeness check that disagrees with the resolver reports the wrong gaps.
   */
  toSql(targeting: Targeting, alias: string): { text: string; values: unknown[] }
}

export interface Resolver {
  /**
   * PRD §4.2, verbatim in behaviour: candidates ordered by
   * (scope_level DESC, priority DESC); no candidates raises NoRuleResolves; a tie on
   * the top two raises AmbiguousRuleResolution naming both. There is no rule_id
   * tiebreak.
   */
  resolve(kind: RuleKind, subject: TargetingSubject, date: string): Promise<Resolution>
}

/**
 * The additive explainable resolver surface (P4-FIX-04). It narrows `resolve`'s
 * return type to `ExplainableResolution` — a subtype of `Resolution` — so an
 * `ExplainableResolver` stays assignable wherever a `Resolver` is accepted, while an
 * inferred caller (e.g. `const r = createResolver()`) sees the candidate evidence.
 * The base `Resolver` interface and every existing resolution behaviour are
 * unchanged: winner selection, ambiguity/no-rule errors, merged parameters,
 * effective-date logic and the legacy trace step are the same; `matched` is
 * additional.
 */
export interface ExplainableResolver extends Resolver {
  resolve(kind: RuleKind, subject: TargetingSubject, date: string): Promise<ExplainableResolution>
}

/**
 * P4-FIX-15 — a fully-specified trace row for the batched path. The caller mints the ULID
 * and its `computedAt` from ONE instant (spec §2.3: the id's time prefix IS `computed_at`,
 * so `get()` reaches one partition), because the day row it is about to write needs the
 * trace id before the batch INSERT can run.
 */
export type TraceInsert = {
  id: string
  computedAt: string
  subject: Record<string, unknown>
  producedValue: unknown
  steps: ResolutionTraceStep[]
  ruleSetId: string
  ruleSetVersion: number
}

export interface TraceStore {
  record(trace: Omit<ResolutionTrace, 'id' | 'computedAt'>): Promise<string>
  /**
   * P4-FIX-15 — ONE `INSERT INTO resolution_trace` over `jsonb_to_recordset` for many
   * rows, with ids/`computed_at` supplied by the caller so a row can name its trace
   * before the batch runs. `record` is the one-row case, so the two cannot drift.
   */
  insertMany(traces: readonly TraceInsert[]): Promise<void>
  get(id: string): Promise<ResolutionTrace | undefined>
}

// ------------------------------------------------------------------ P0-T08
export interface TemplateRegistry {
  all(): Promise<TemplateRow[]>
  byKind(kind: RuleKind): Promise<TemplateRow[]>
  /** Every kind has at least one template, and every parameter has a default. */
  assertComplete(): Promise<void>
  /**
   * Withdraws a template version from use by new drafts. It is REFUSED while any
   * non-draft rule set still references it, because an activated set must keep
   * resolving against the version it was activated against (AD-2). The row is never
   * deleted — INV-10 applies here as everywhere.
   */
  retire(templateId: string, by: string): Promise<TemplateRow>
}

export interface RuleSetService {
  get(id: string): Promise<RuleSetRow & { rules: RuleRow[] }>
  activeFor(legalEntityId: string, date: string): Promise<RuleSetRow>
  /** A new draft at version + 1 with every rule copied, pointing at the same template versions. */
  fork(id: string, by: string): Promise<RuleSetRow>
  diff(a: string, b: string): Promise<RuleSetDiff>
  saveRule(
    ruleSetId: string,
    rule: Omit<RuleRow, 'ruleSetId'>,
    by?: string,
    /** PD-673 R9 / §12.0b A-9/A-10: the mandatory reason for a `standard` exempt-cohort policy. */
    reasonCodeId?: string | null,
  ): Promise<RuleRow>
  /** The hash activation reports are bound to. */
  versionHash(id: string): Promise<string>
  /**
   * RE-005: withdraws a `draft`/`dry_run_ready` set that nobody activated — a soft
   * delete onto the `retired` status the schema already reserved (0006_rules.sql),
   * never a hard DELETE (rule/report FKs reference the row, and INV-15's own
   * freeze trigger applies to `retired` exactly as it does to `active`/`superseded`:
   * once retired, the set is done changing, forever). Refuses on anything but a
   * draft/dry_run_ready (RuleSetFrozen).
   */
  retire(id: string, by: string): Promise<RuleSetRow>
  /**
   * RE-005: archives one rule within a DRAFT/dry_run_ready set (`archived_at`) —
   * the `rules.rule.archive` permission already existed with no route to reach it.
   * Refuses if the rule does not belong to `ruleSetId` (a clean 422, never a
   * cross-set write) or the set is not writable (RuleSetFrozen).
   */
  archiveRule(ruleSetId: string, ruleId: string, by: string): Promise<void>
  /**
   * RE-013's rebase: forks the CURRENT active system set and replays `staleDraftId`'s
   * OWN rule-level edits (relative to `staleDraftId.forkedFromId`, computed the same
   * way `diff()` does) onto it. Refuses with `RuleSetRebaseConflict` (409) the moment
   * a rule identity was touched by BOTH the stale draft and the current active set
   * since their common ancestor — neither edit is silently discarded.
   */
  rebase(staleDraftId: string, by: string): Promise<RebaseResult>
}

/** One rule identity (kind, targeting, priority — never a rule id, which a fork always reissues) that `rebase()` found edited on both sides of the same fork. */
export type RebaseConflict = {
  kind: RuleKind
  targeting: Targeting
  priority: number
  staleAction: 'changed' | 'removed' | 'added'
  currentAction: 'changed' | 'removed' | 'added'
}

export type RebaseResult = {
  /** The new draft `rebase()` created — a fork of the current active set with the replay applied. */
  ruleSetId: string
  /** Rules added, unchanged, from the stale draft's own additions. */
  addedCount: number
  /** Rules removed (archived) on the new draft, mirroring the stale draft's own removals. */
  removedCount: number
  /** Rules whose parameters/template were replayed from the stale draft onto the new draft. */
  changedCount: number
}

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

// ------------------------------------------------------------------ P0-T12
export type CompletenessSeverity = 'error' | 'warning'

export type CompletenessCode =
  | 'gap'
  | 'ambiguous'
  | 'missing_default'
  | 'denominator_inversion'
  | 'premium_below_basic'
  | 'leave_tiers_missing'
  | 'leave_tiers_not_contiguous'
  // Phase 0: the winning leave_policy rule's window; phase 5 (T08): a `leave_type` with
  // no `leave_accrual_window` row (spec §3, DD-15) — one code, `parameter` says which.
  | 'missing_accrual_window'
  | 'missing_price_list_item'
  | 'missing_correction_policy'
  | 'missing_queue_sla'
  | 'ss_allocation_not_unique'
  | 'missing_ot_authorization'
  | 'classification_billing_ot_mismatch'
  | 'checkout_threshold_regular_hours_missing'

export type CompletenessRow = {
  severity: CompletenessSeverity
  code: CompletenessCode
  kind: RuleKind | null
  /** The attribute vector the finding is about — named, so it can be acted on. */
  cohort: Partial<TargetingSubject>
  /** Person labels are projected because a report consumer cannot rely on person-list access. */
  cohort_names?: { person_name_ar: string | null }
  rules: string[]
  parameter?: string
  message_ar: string
  /** The A-10 deep link (third meeting §4.3): a finding you cannot navigate to is noise. */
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
  /**
   * Warnings a human has looked at and accepted, by `code:cohortKey`. Activation is
   * refused while any warning is unacknowledged (WarningsUnacknowledged) — a warning
   * nobody has to answer for is a warning nobody reads.
   */
  acknowledgedWarnings: string[]
  acknowledgedBy: string | null
  acknowledgedAt: string | null
}

/**
 * Where cohorts come from. Seed-backed in P0 (no employment contracts exist yet),
 * contract-backed in phase 1. The interface is the point: the completeness check
 * must never be quietly narrowed to the attributes that happen to be convenient —
 * that is precisely the previous vendor's failure (third meeting §5.3).
 */
export interface CohortSource {
  /** DISTINCT attribute vectors over the live population, projected on EVERY
   *  targetable attribute including tags and person_id, reduced to equivalence classes. */
  enumerate(period: string): Promise<TargetingSubject[]>
  /** Optional source-side labels for compatibility cohorts whose key is not a person UUID. */
  personNameOf?(personId: string): string | null
}

export interface CompletenessChecker {
  check(ruleSetId: string, period: string, by: string): Promise<CompletenessReport>
  /** Records that a human accepted these warnings, with who and when. Errors cannot be acknowledged. */
  acknowledge(reportId: string, warningKeys: string[], by: string): Promise<CompletenessReport>
}

// ------------------------------------------------------------------ P0-T13
/** One payroll line's before/after (RE-008, PD-568) — a `DryRunRow`'s own breakdown. */
export type DryRunLineDelta = {
  lineType: string
  hourClass: string | null
  before: string
  after: string
  delta: string
}

export type DryRunRow = {
  subject: Partial<TargetingSubject>
  employment_contract_id?: string
  person_name_ar?: string | null
  before: string
  after: string
  delta: string
  traceBeforeId?: string
  traceAfterId?: string
  /** RE-008/PD-568: the payslip's own line-by-line before/after, when the subject priced. */
  lines?: DryRunLineDelta[]
}

/**
 * RE-008 (PD-568): one rule kind's own outcome — the report's promise that EVERY kind
 * says something concrete, never a bare "0 changed" standing in for "not computed".
 * `status: 'computed'` always carries a non-empty `outcome` object shaped for that
 * kind's own family (payroll deltas, day-classification buckets, attendance records,
 * T-4 facts, queue items, affected subjects, billing lines — spec kind by kind);
 * `status: 'not_previewable'` is the ONLY escape, and it is refused unless `reason`
 * names a REAL, specific obstacle (never "not implemented" alone).
 */
export type DryRunKindOutcome = {
  kind: RuleKind
  /** Whether this kind's rules actually differ between the active set and the draft. */
  changed: boolean
  status: 'computed' | 'not_previewable'
  /** Present when `status: 'computed'` — the kind-shaped outcome object (spec PD-568). */
  outcome?: Record<string, unknown>
  /** Present when `status: 'not_previewable'` — a specific, named obstacle. */
  reason?: string
}

/** PD-563's own shape, reused here: what a REAL activation would reprocess right now. */
export type DryRunReprocessingSummary = {
  recordsRepaid: number
  clientFinalDaysSkipped: number
  recordsReclassified: number
  openPeriodsAffected: number
  closedPeriodsSkipped: number
  proposedPeriodsSkipped: number
}

export type DryRunReport = {
  id: string
  ruleSetId: string
  versionHash: string
  period: string
  /**
   * The service-layer count. The HTTP envelope calls the same number
   * `total_row_count` (CONVENTIONS §4, INV-9) because that name is a promise to the
   * client that the count spans the whole set and not the page. Both names are
   * correct at their own layer; do not "fix" one to match the other.
   */
  rowCount: number
  rows: DryRunRow[]
  /** Templates with no evaluator yet. Reported as skipped, never as a zero delta. */
  skipped: Array<{ kind: RuleKind; reason: string }>
  summary: Record<string, unknown>
  /** RE-008/PD-568: every one of the 26 kinds, always — never silently absent. */
  kindOutcomes?: DryRunKindOutcome[]
  /** RE-008/PD-568: a hard cap on affected-contract computation was hit. */
  truncated?: boolean
}

/**
 * What a dry run evaluates. P0 ships MonthlyEvaluator over seed inputs; phase 5
 * replaces it with the real payroll computation over the last closed period. The
 * report shape does not change, which is why it is fixed now.
 */
export interface DryRunEvaluator {
  evaluate(
    ruleSetId: string,
    subject: TargetingSubject,
    period: string,
  ): Promise<{ amount: Money; steps: ResolutionTraceStep[] }>
}

export interface DryRunner {
  run(
    ruleSetId: string,
    period: string,
    by: string,
    options?: { effectiveFrom?: string; reportId?: string; expectedHash?: string },
  ): Promise<DryRunReport>
}

/**
 * RE-008 / PD-568 — one payroll line's before/after (a `PayrollPreviewer`'s own output
 * shape, mirrored 1:1 into `DryRunLineDelta` by the runner).
 */
export type PayrollPreviewLine = {
  lineType: string
  hourClass: string | null
  amount: string
  ruleId: string | null
  ruleSetId: string | null
}

/** One contract's slip as a preview run priced it. */
export type PayrollPreviewSlip = {
  personId: string
  employmentContractId: string
  personNameAr: string | null
  jobNo: string | null
  gross: string
  deductions: string
  net: string
  status: string
  haltReason: string | null
  lines: PayrollPreviewLine[]
}

export type PayrollPreviewResult = {
  accountingPeriodId: string
  departmentId: string | null
  slips: PayrollPreviewSlip[]
}

/**
 * RE-008 (PD-568) — the SECOND money seam, alongside `dryRunEvaluatorRegistry` (PD-362).
 * The kernel declares it and never imports `money/payroll`; `money/payroll` registers the
 * real implementation at boot (`PayrollRunModule`, the P4-FIX-12b pattern every seam here
 * follows). `preview()` runs the REAL `readPayrollInputs` + evaluator (`runComputeInline`,
 * `money/payroll/run/compute.ts`) against a THROWAWAY `payroll_run` row it inserts on the
 * CALLER's own transaction (`tx`) — it never opens its own transaction and never deletes
 * its own row: the caller (the dry-run engine) is the one guaranteeing the whole
 * transaction rolls back, always, so nothing this call writes can ever be committed.
 */
export interface PayrollPreviewer {
  preview(args: {
    tx: Tx
    accountingPeriodId: string
    ruleSnapshotId: string
    ruleSetVersion: number
    by: string
    realm: 'staff' | 'external'
  }): Promise<PayrollPreviewResult>
}

/**
 * RE-008 (PD-568/569, 27 Sep 2026 follow-up) — the THIRD money/facts seam, the same
 * `dryRunEvaluatorRegistry`/`payrollPreviewRegistry` pattern: the kernel declares it and
 * never imports `operations/attendance`; that module registers the real implementation
 * (`operations/attendance/facts/day-facts-preview.factories.ts`) at boot
 * (`AttendanceGridModule`). `preview()` runs `attendanceDayFacts()` — the SAME function
 * T-4 reads — which now reads through the ambient transaction (`currentTx() ??
 * appPool()`, `day-facts.ts`'s own `queryable()`) when one is in scope, so calling it from
 * inside the dry-run's own always-rolled-back transaction sees that transaction's own
 * uncommitted reprocessing rather than the last COMMITTED state on a second connection.
 */
export interface DayFactsPreviewer {
  preview(args: {
    employmentContractIds: readonly string[]
    from: string
    to: string
    asOf: string
    legalEntityId: string
    by: string
    realm: 'staff' | 'external'
  }): Promise<AttendanceDayFact[]>
}

export interface ActivationService {
  /**
   * Requires a dry-run report and a zero-error completeness report for the CURRENT
   * version hash, and an activator who is not the author when another staff account
   * exists (segregation of duties, PRD §7.3). Supersedes the previous active set in
   * the same transaction.
   *
   * `options.effectiveFrom` (owner ruling 27 Sep 2026, E2E-R02-006; PD-582, 28 Sep 2026)
   * backdates the activation: absent = today, the historical behaviour. A past date is
   * accepted only when every month from it through today is open (no `proposed`/`closed`
   * period; no row means open by convention), demands a reason, and replaces every
   * predecessor whose window intersects `[effectiveFrom, ∞)` — cutting it at the date, or
   * emptying it (`effective_from = effective_to`) when its whole window lay after the date.
   * The reprocessing window starts at that date — the existing `ruleSetActivationHooks`
   * receives it unchanged as `event.effectiveFrom`.
   */
  activate(
    ruleSetId: string,
    by: string,
    reason: string,
    options?: { effectiveFrom?: string | null },
  ): Promise<RuleSetRow>
  /**
   * The read A-9's activation dialog makes for a candidate `effectiveFrom`: whether a
   * past date is allowed and which open months it would recompute. Never writes.
   */
  preview(ruleSetId: string, effectiveFrom: string): Promise<ActivationPreviewRow>
}

/** See `ActivationService.preview` and `ActivationPreview` in `@tajwal/contracts`. */
export type ActivationPreviewRow = {
  effectiveFrom: string
  isPast: boolean
  reasonRequired: boolean
  allowed: boolean
  refusalCondition: string | null
  /** PD-582: the first affected month that is proposed/closed, when that is the refusal. */
  blockingMonth: string | null
  recomputeMonths: string[]
  /** Classified employee-days kept as client-approved, keyed by affected open month. */
  clientFinalPreservedByMonth: Record<string, number>
}

// ------------------------------------------------------------------ factories
//
// The gate specs call these; each implementer replaces the throwing body in ITS OWN
// file. They live apart rather than together so two lanes running at once never edit
// the same file — P0-T08 owns authoring, P0-T09 owns resolution, P0-T12 owns
// completeness, P0-T13 owns the dry run. Declaring them at all is what makes a failing test say "P0-T09 has not
// run" instead of "module not found".

export { createTemplateRegistry, createRuleSetService } from './authoring.factories.js'
/**
 * RE-013 follow-up: the shared staleness computation `RuleSetService.get()` and
 * `ActivationService.activate()`'s guardrail 0 both call, so a draft's
 * server-computed `staleAgainst` and the 409 it would actually get can never
 * disagree.
 */
export { computeStaleAgainst } from './rule-set.service.js'
export { createTargetingCompiler, createResolver, createTraceStore } from './resolution.factories.js'
export { createCompletenessChecker, createSeedCohortSource } from './completeness.factories.js'
// P5-T08: the leave-tier schedule validator, shared by the A-7 save path and the
// completeness assertion so the editor and the activation blocker cannot disagree.
export { leaveTierContiguityFindings, leaveTypeFindings } from './completeness/additional-checks.js'
export type {
  LeaveTierContiguityFinding,
  LeaveTierLike,
  LeaveTypeCompletenessInput,
} from './completeness/additional-checks.js'
export {
  createActivationService,
  createDryRunner,
  createMonthlyEvaluator,
} from './dry-run.factories.js'

/**
 * PD-362 — the dry-run evaluator registry. The kernel declares the seam;
 * `money/payroll` registers its evaluator at boot (or the seed, through
 * `registerPayrollDryRunEvaluator()`), so the kernel never imports money.
 */
export { dryRunEvaluatorRegistry } from './dry-run-evaluator-registry.js'
export type { DryRunEvaluatorFactory } from './dry-run-evaluator-registry.js'

/**
 * RE-008 / PD-568 — the payroll-preview registry, `dryRunEvaluatorRegistry`'s own
 * pattern: the kernel declares the seam, `money/payroll` registers the real
 * `PayrollPreviewer` at boot, and the new dry runner calls it inside its own
 * always-rolled-back transaction.
 */
export { payrollPreviewRegistry } from './payroll-preview-registry.js'
export type { PayrollPreviewerFactory } from './payroll-preview-registry.js'

/**
 * RE-008 / PD-568/569 — the day-facts preview registry. See `DayFactsPreviewer`'s own
 * comment (above) for why it exists.
 */
export { dayFactsPreviewRegistry } from './day-facts-preview-registry.js'
export type { DayFactsPreviewerFactory } from './day-facts-preview-registry.js'

/**
 * P4-FIX-12b — the activation hook point (spec §2.9). The kernel declares it; the
 * classification module registers its consumer at boot; `activate()` runs it inside the
 * activation's transaction and reports the run ids it returns.
 */
export { ruleSetActivationHooks } from './activation-hooks.js'
export type { RuleSetActivationEvent } from './activation-hooks.js'

/** PD-385: a subject the dry run's cohort form cannot price — recorded as skipped, never zeroed. */
export { DryRunNotPriceable } from './dry-run/dry-runner.js'
