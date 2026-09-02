import type {
  Money,
  ResolutionTrace,
  ResolutionTraceStep,
  RuleKind,
  ScopeLevel,
  Targeting,
  TargetingSubject,
} from '@tajwal/contracts'

/**
 * kernel/rules — the engine every later phase resolves against (PRD §4).
 *
 * Signatures fixed in P0-T04; bodies land in P0-T08 (tables, templates, versioning),
 * P0-T09 (targeting, resolution, trace), P0-T12 (completeness) and P0-T13 (dry run,
 * activation, the monthly evaluator).
 */

export type RuleSetStatus = 'draft' | 'dry_run_ready' | 'active' | 'superseded' | 'retired'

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
  activatedBy: string | null
  dryRunReportId: string | null
  completenessReportId: string | null
}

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

export interface TraceStore {
  record(trace: Omit<ResolutionTrace, 'id' | 'computedAt'>): Promise<string>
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
  saveRule(ruleSetId: string, rule: Omit<RuleRow, 'ruleSetId'>): Promise<RuleRow>
  /** The hash activation reports are bound to. */
  versionHash(id: string): Promise<string>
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
  | 'leave_tiers_not_contiguous'
  | 'missing_accrual_window'
  | 'missing_price_list_item'
  | 'missing_correction_policy'
  | 'missing_queue_sla'
  | 'ss_allocation_not_unique'
  | 'missing_ot_authorization'

export type CompletenessRow = {
  severity: CompletenessSeverity
  code: CompletenessCode
  kind: RuleKind | null
  /** The attribute vector the finding is about — named, so it can be acted on. */
  cohort: Partial<TargetingSubject>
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
}

export interface CompletenessChecker {
  check(ruleSetId: string, period: string, by: string): Promise<CompletenessReport>
  /** Records that a human accepted these warnings, with who and when. Errors cannot be acknowledged. */
  acknowledge(reportId: string, warningKeys: string[], by: string): Promise<CompletenessReport>
}

// ------------------------------------------------------------------ P0-T13
export type DryRunRow = {
  subject: Partial<TargetingSubject>
  before: string
  after: string
  delta: string
  traceBeforeId?: string
  traceAfterId?: string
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
  run(ruleSetId: string, period: string, by: string): Promise<DryRunReport>
}

export interface ActivationService {
  /**
   * Requires a dry-run report and a zero-error completeness report for the CURRENT
   * version hash, and an activator who is not the author when another staff account
   * exists (segregation of duties, PRD §7.3). Supersedes the previous active set in
   * the same transaction.
   */
  activate(ruleSetId: string, by: string, reason: string): Promise<RuleSetRow>
}

// ------------------------------------------------------------------ factories
//
// The gate specs call these; the implementer replaces the throwing body. Declaring
// them here rather than letting each spec import a file that does not exist yet is
// what makes a failing test say "P0-T09 has not run" instead of "module not found".

export function createTargetingCompiler(): TargetingCompiler {
  throw new Error('createTargetingCompiler() is implemented by P0-T09')
}

export function createResolver(_deps: { compiler?: TargetingCompiler } = {}): Resolver {
  throw new Error('createResolver() is implemented by P0-T09')
}

export function createTraceStore(): TraceStore {
  throw new Error('createTraceStore() is implemented by P0-T09')
}

export function createTemplateRegistry(): TemplateRegistry {
  throw new Error('createTemplateRegistry() is implemented by P0-T08')
}

export function createRuleSetService(): RuleSetService {
  throw new Error('createRuleSetService() is implemented by P0-T08')
}

export function createCompletenessChecker(_deps: { cohorts: CohortSource }): CompletenessChecker {
  throw new Error('createCompletenessChecker() is implemented by P0-T12')
}

/** Cohorts from packages/seed-data in P0; phase 1 replaces it with the contract source. */
export function createSeedCohortSource(): CohortSource {
  throw new Error('createSeedCohortSource() is implemented by P0-T12')
}

export function createDryRunner(_deps: {
  evaluator: DryRunEvaluator
  cohorts: CohortSource
}): DryRunner {
  throw new Error('createDryRunner() is implemented by P0-T13')
}

/** The one evaluator phase 0 implements: pay_model.monthly (spec §2.6). */
export function createMonthlyEvaluator(): DryRunEvaluator {
  throw new Error('createMonthlyEvaluator() is implemented by P0-T13')
}

export function createActivationService(): ActivationService {
  throw new Error('createActivationService() is implemented by P0-T13')
}
