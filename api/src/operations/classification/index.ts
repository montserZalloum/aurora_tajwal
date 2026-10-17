import type {
  BucketDistribution,
  Buckets,
  ClassificationDayResponse,
  ClassificationSourceKey,
  ClassificationSourceParameters,
  ClassificationSummaryQuery,
  ClassificationSummaryResponse,
  ClassificationRunRow,
  ClassificationTraceStep,
  CoverageSubject,
  DayClassificationRow,
  DayInput,
  DecideMidnightPhInput,
  DecideMidnightPhResponse,
  FirstPassResult,
  MatchedRule,
  MidnightSplitSource,
  OtCoverageReason,
  OtPolicyMode,
  OtScopeKind,
  OvertimeCoverageReader,
  PersonDayClassificationRow,
  PersonDayQuery,
  PersonDayResponse,
  ReclassifyResponse,
  ResolvedMultipliers,
  ResolvedRule,
  RunClassificationQuery,
  RunClassificationResponse,
  TargetingSubject,
  WeightedHoursDelta,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { ExplainableResolver } from '../../kernel/rules/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { buildContinuityGuard } from './continuity-guard.js'
export { lockClassificationContracts } from './subject-lock.js'
import { buildClassificationDayService, buildPersonDayQueryService } from './day.query.js'
import { buildMidnightPhDecisionService } from './midnight-decision.service.js'
import { buildMultiplierResolver } from './multipliers.js'
import { buildPersonDayClassificationService } from './person-day.js'
import { buildClassificationRunner, type ClassificationRunnerPort } from './runner.js'
import {
  readClassificationCoverage,
  readClassificationCoverageForScope,
  readClassificationCoverageGaps,
} from './coverage.js'
import {
  capturePayrollClassificationRefreshPairs,
  markPayrollClassificationRefreshPairsConsumed,
} from './payroll-refresh.js'
import { buildMidnightPhSecondPass } from './second-pass-midnight-ph.js'
import { buildClassificationSourceRegistry } from './sources/index.js'
import {
  buildClassificationRunsQueryService,
  buildClassificationSummaryService,
} from './summary.query.js'
import { buildAuthorisationSplitService } from './third-pass-authorisation.js'
import { buildClassificationTraceBuilder } from './trace-builder.js'
import { buildClassificationTriggerDispatcher } from './triggers.js'
export { classificationCoverageHooks, type ClassificationCoverageOpenedEvent } from './coverage-hooks.js'
export {
  classificationCompletionHooks,
  type ClassificationCompletionEvent,
} from './completion-hooks.js'
export {
  CLASSIFICATION_MISSING_DEFAULTS,
  reconcileClassificationCoverage,
  sweepClassificationCoverageGaps,
} from './coverage-reconcile.js'

/**
 * operations/classification — the module's PUBLIC API (PRD §2.3, CONVENTIONS §1,
 * phase-4 spec §7: the runner, summary query and read contracts form this module's
 * public boundary. Phase 5 also consumes the shared coverage reader and refresh
 * consumer adapter here; neither exposes implementation files across module law.
 *
 * THE DEPENDENCY LAW IS THE FIRST THING SAID HERE because everything downstream
 * inherits a defect made in this module: classification NEVER imports
 * `api/src/money/**` — payroll and billing are SIBLINGS reading this module's
 * output (BR-15, AD-6) — and there is no `Money` anywhere in it. The midnight
 * choice is priced in multiplier-weighted hours here; JOD arrives through the
 * `ClassificationPricer` interface that phase 5 implements, never through an
 * import (spec §8). `api/test/gates/p4/dependency-law.spec.ts` scans this
 * directory so the law is a red gate, not a comment.
 *
 * WHY THE SIGNATURES ARE HERE BEFORE THE IMPLEMENTATIONS (the phase-3 barrel's
 * rationale, restated): the orchestrator writes the contracts and the failing
 * tests; the lanes make them green. The interfaces and factory signatures land
 * with P4-T02 so every phase-4 spec is red because the behaviour is missing and
 * never because the file does not compile. Until a lane lands, its factory
 * THROWS and names the task that owes it (`not-implemented.ts`) — a stub that
 * returned a plausible empty object would be a control that is present, green
 * and dead.
 *
 * What is NOT here: the runner's ORCHESTRATION (P4-T09). The second and third
 * passes, the multiplier resolution, the person-day layer and the trace builder
 * are its INTERNALS — but their PURE, task-owned seams ARE exposed below, because
 * P4-T03's specs reach the unit under test through this barrel rather than a
 * private module (ORCHESTRATION §2.3). Each seam's factory throws `owedBy` naming
 * its owner until the owning lane (P4-T05…T08) replaces the body; the signature is
 * the test API and does not change when it does. The HTTP surface is P4-T10's
 * controllers, which import the factories below. Nothing in a wave has a reason
 * to edit the declarations above the factories.
 */

/* ─────────────────────────────────── T04 · the source interface and the guard */

/**
 * A classification source (spec §2.2): `roster_comparison` in this phase;
 * `checkout_threshold` and `calendar` register in phase 7 WITHOUT new branches
 * here — the interface is the seam. `firstPass` is PURE: no DB access, no clock,
 * no rounding (PD-697: input already reflects station D; it is exact by default and may
 * reflect an explicitly configured rounding policy). The `DayInput` builder
 * (`day-input.ts`, T04) reads `transition_day_override` FIRST (§5.2.3) and hands
 * the result in.
 */
export interface ClassificationSource {
  readonly key: ClassificationSourceKey
  firstPass(input: DayInput, params: ClassificationSourceParameters): Buckets
}

/**
 * The registry the runner resolves the `classification_source` rule into
 * (spec §2.2, §3): the winning parameter's `source` names the implementation,
 * and the row stores the key. Only `roster_comparison` is registered in this
 * phase; an unregistered key is a halt, never a fallback.
 */
export interface ClassificationSourceRegistry {
  forKey(key: ClassificationSourceKey): ClassificationSource
}

/**
 * Thrown by the continuity guard — PRD-INV-1 in code. NEVER persisted, always a
 * defect (spec §2.2, §4): the API maps it to a 500 with the run halted and the
 * record left at its previous classification. The database CHECK
 * (`day_classification_continuity`, 0400) is the last line behind it.
 */
export class ContinuityViolation extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ContinuityViolation'
  }
}

/**
 * Runs after EVERY source and before any persist (spec §2.2): the buckets must
 * sum to the input's actual seconds. Common to all three sources, so phase 7
 * cannot register a source that skips it.
 */
export interface ContinuityGuard {
  check(input: DayInput, buckets: Buckets): void
}

/* ─────────────────────── T05 · the midnight choice and the pricer interface */

/**
 * What phase 5's pricer is handed to attach JOD to a midnight choice: both
 * distributions and the classification-side weighted-hours delta (spec §2.3).
 * Built from the queue item's payload; no Money type crosses this way — the
 * returned delta is stored on `midnight_ph_decision.priced_delta` as an OPAQUE
 * jsonb payload this module never reads.
 */
export type MidnightPhPricingInput = {
  firstPass: FirstPassResult
  computedOvertimeFirst: BucketDistribution
  computedBasicFirst: BucketDistribution
  weightedHoursDelta: WeightedHoursDelta
}

/**
 * The dependency-law seam for pricing (spec §8): phase 5 registers the real
 * pricer; until then T-7 shows the weighted-hours delta and says so.
 */
export interface ClassificationPricer {
  /** The JOD delta as an opaque payload for `priced_delta`, or null when unpriced. */
  priceMidnightPhChoice(input: MidnightPhPricingInput): Promise<unknown | null>
}

/** The default until phase 5 registers: every choice is unpriced, and says so. */
export class NoPricer implements ClassificationPricer {
  priceMidnightPhChoice(_input: MidnightPhPricingInput): Promise<null> {
    return Promise.resolve(null)
  }
}

/**
 * The write context the decision writer accepts: the shared `WriteContext` plus the
 * caller's legal entity. T10's controller MUST supply `legalEntityId` from the
 * session principal (the same scope discipline every entity-scoped write follows);
 * the field stays OPTIONAL only so the existing in-process fixtures that predate it
 * keep compiling, and a caller WITHOUT it resolves the transaction's
 * `default_legal_entity_id()` — the entity those fixtures seed into. Caller scope is
 * never inferred from the row being addressed.
 */
export type MidnightPhDecisionWriteContext = WriteContext & { legalEntityId?: string }

/**
 * The mandatory per-occurrence choice (PRD §5.4.3), settled:
 * `POST /classification/midnight-ph/{queue_item_id}/decide` (spec §4). The
 * reason is mandatory (422 without it), the item must be open and the period
 * unlocked (409 otherwise), and the write is audited as sensitive. INSERTS a new current
 * `midnight_ph_decision`, stamps the previous current row `superseded_at`/`superseded_by`
 * (append-only, PD-348 — exactly one current decision per day_classification),
 * reclassifies the record with the chosen source, closes the item, and repoints
 * `day_classification.midnight_decision_id` at the new current decision.
 *
 * `ctx` carries the CALLER's legal entity (`MidnightPhDecisionWriteContext`); the
 * item, day, decision and reason relations are all scoped to it.
 */
export interface MidnightPhDecisionService {
  decide(
    queueItemId: string,
    input: DecideMidnightPhInput,
    ctx: MidnightPhDecisionWriteContext,
  ): Promise<DecideMidnightPhResponse>
}

/**
 * The decision writer's injectable dependencies — the composition seam phase 5
 * registers through: its real `ClassificationPricer` attaches JOD to the choice and
 * its real `PeriodLock` replaces phase 4's honest `NeverLocked`. Both are OPTIONAL,
 * the `createClassificationRunner({ periodLock })` pattern, so every zero-argument
 * caller keeps working and the defaults (`NoPricer`, `NeverLocked`) are unchanged.
 */
export type MidnightPhDecisionDependencies = {
  pricer?: ClassificationPricer
  periodLock?: PeriodLock
}

/**
 * The entry-day covers the midnight/PH second pass can legally read (spec §2.3):
 * a `work` cover, or the `public_holiday` cover a converted work day produces and
 * which carries that day's scheduled seconds (PD-349). A `rest` cover is
 * deliberately EXCLUDED — it carries zero seconds, and the implemented algorithm's
 * a rest cover also participates when either physical side is a recognised PH
 * (PD-621). A date no pattern day covers has no cover at all, so `null` is not a
 * member. `seconds` is zero for rest, positive for work/public_holiday.
 */
export type MidnightPhEntryCover = {
  kind: 'work' | 'rest' | 'public_holiday'
  seconds: number
}

/**
 * What the midnight/PH second pass is handed (spec §2.3). The entry day's
 * `MidnightPhEntryCover` carries the physical precondition: a work cover is the
 * forward orientation (a work day crossing INTO the PH), the PH cover is PD-349's
 * reverse orientation (a PH day crossing OUT, read against its carried `R`), and
 * the rest cover uses physical segments in either orientation (PD-621).
 * `phSeconds` / `nonPhSeconds` are the physical segments at Asia/Amman local
 * midnight.
 */
export type MidnightPhSplitInput = {
  firstPass: FirstPassResult
  roster: MidnightPhEntryCover
  phSeconds: number
  nonPhSeconds: number
  defaultSource: MidnightSplitSource
  multipliers: ResolvedMultipliers
}

/**
 * Both candidate distributions for one crossing (spec §2.3): what the record
 * becomes under `overtime_first` and under `basic_first`, plus the
 * `(ph_multiplier − ot_multiplier) × moved_seconds` delta the choice is priced in.
 * PD-349's reverse orientation (the entry day IS the PH) yields two IDENTICAL
 * distributions and a zero delta, and is still a choice that must be recorded.
 *
 * `firstPass` is carried so `buildChoicePayload` is a PURE function of this result:
 * the stored first pass is the queue item's own payload field, and a builder that
 * had to be handed it separately could not be called from the split alone.
 */
export type MidnightPhSplitResult = {
  firstPass: FirstPassResult
  overtimeFirst: BucketDistribution
  basicFirst: BucketDistribution
  weightedHoursDelta: WeightedHoursDelta
  defaultSource: MidnightSplitSource
}

/**
 * The `midnight_ph_choice` queue item's payload (spec §2.3): both distributions,
 * the weighted-hours delta and the default the item marks. No JOD: phase 5's
 * `ClassificationPricer` attaches it (spec §8, the dependency law).
 */
export type MidnightPhChoicePayload = {
  firstPass: FirstPassResult
  computedOvertimeFirst: BucketDistribution
  computedBasicFirst: BucketDistribution
  weightedHoursDelta: WeightedHoursDelta
  defaultSource: MidnightSplitSource
}

/**
 * The midnight/PH second pass and its choice-payload builder (P4-T05), separate
 * from `MidnightPhDecisionService` above: this is the PURE computation the runner
 * (P4-T09) calls before any write, so P4-T03's gate specs reach it without a run.
 */
export interface MidnightPhSecondPass {
  /** §2.3 for BOTH `bucket_source` candidates, and the weighted-hours delta. */
  compute(input: MidnightPhSplitInput): MidnightPhSplitResult
  /** Build the queue item's payload from the (self-contained) computed split. */
  buildChoicePayload(result: MidnightPhSplitResult): MidnightPhChoicePayload
}

/* ─────────────────── T06 · the third pass: the authorisation split */

/**
 * The sourced vocabulary of `policyNote` (spec §2.4, PD-13): the coverage reader's
 * own `OtCoverageReason`, or the note the spec persists on the pre-gate branch.
 * A typo-shaped policy note cannot typecheck through this public test API.
 */
export type AuthorisationPolicyNote = OtCoverageReason | 'gate_off_before_effective_date'

/**
 * The third pass's verdict (spec §2.4, FR-ATT-6): the overtime split into
 * authorised and unauthorised integer seconds, the policy that resolved, and the
 * note the trace and the run summary carry. `policyNote` is
 * `gate_off_before_effective_date` on a pre-gate record (PD-13), the coverage
 * reason otherwise, or null when cover applied cleanly. No JOD: only the split.
 */
export type AuthorisationSplit = {
  authorisedSeconds: number
  unauthorisedSeconds: number
  policy: OtPolicyMode
  policyNote: AuthorisationPolicyNote | null
  authorisationId: string | null
}

/**
 * The third pass (P4-T06): splits a record-day's overtime against phase 3's
 * `OvertimeCoverageReader`. `date` is the PRICED date and may differ from
 * `subject.entry_date` across midnight (the coverage reader's own contract); the
 * gate is judged on `record.entry_date`.
 */
export interface AuthorisationSplitService {
  split(
    subject: CoverageSubject,
    date: string,
    cover: OvertimeCoverageReader,
  ): Promise<AuthorisationSplit>
}

/* ────────────── T07 · multiplier resolution and the classification trace */

/**
 * One resolved rule kind's full audit evidence (P4-FIX-04, spec §2.10): the winning
 * `ResolvedRule`, every targeting-matched candidate with exactly one winner (the
 * `MatchedRule` the strict `rule` trace step requires) and the rule-set version the
 * resolution ran against. Built from the resolver's `ExplainableResolution.matched`;
 * classification never re-queries the resolver's candidates.
 */
export type ClassificationRuleEvidenceEntry = {
  winner: ResolvedRule
  matched: MatchedRule[]
  ruleSetVersion: number
}

/**
 * The seven resolved kinds every classified record-day traces (spec §2.1, §2.10). It
 * is REQUIRED on `ClassificationTraceInput`, so every `rule` step is expressible from
 * the input. The four multiplier kinds arrive together on
 * `MultiplierResolution.evidence` (T07); `classification_source`, `midnight_ph` and
 * `ot_authorization` are supplied by the pass that resolved them (T09's runner).
 */
export type ClassificationRuleEvidence = {
  classification_source: ClassificationRuleEvidenceEntry
  midnight_ph: ClassificationRuleEvidenceEntry
  ot_authorization: ClassificationRuleEvidenceEntry
  ot_rule: ClassificationRuleEvidenceEntry
  rest_day_multiplier: ClassificationRuleEvidenceEntry
  ph_multiplier: ClassificationRuleEvidenceEntry
  qualifying_day: ClassificationRuleEvidenceEntry
}

/** The four kinds T07 resolves in one pass (spec §2.6). */
export type MultiplierRuleEvidence = Pick<
  ClassificationRuleEvidence,
  'ot_rule' | 'rest_day_multiplier' | 'ph_multiplier' | 'qualifying_day'
>

/**
 * The resolved rules for one contract-day (spec §2.6): the `ot`, `rest_day` and
 * `ph` winners stored on `resolved_multipliers`, the `qualifying_day` rule's verdict,
 * and the four-kind evidence the trace is built from. A multiplier `value` is a RATIO
 * string, never a JOD amount (the dinar-denominated rules are phase 5's); the
 * qualifying flag is the rule's comparison against the day's basic seconds.
 *
 * P4-FIX-03 exposed only the `qualifying_day` winner; P4-FIX-04 replaces that
 * standalone field with `evidence` — all four resolved kinds with their candidates —
 * so T07 can hand the trace every rule step without inventing ids or candidates.
 */
export type MultiplierResolution = {
  multipliers: ResolvedMultipliers
  qualifiesAsWorkedDay: boolean
  evidence: MultiplierRuleEvidence
}

/**
 * Which phase-2 row supplied the day's roster cover (spec §2.1, §5.2.3): a
 * `transition_day_override` is read FIRST, else the dated `pattern_day` covering
 * the contract-day. `null` exactly when no pattern day covers the date — the
 * unassigned case whose `roster_seconds` is null (PD-349); a `rest` cover is still
 * a `pattern_day` carrying zero seconds, never null.
 */
export type RosterSourceRef = {
  kind: 'pattern_day' | 'transition_day_override'
  id: string
}

/**
 * The source rows the trace's `from` strings name (spec §2.10). A
 * `DayClassificationRow` stores each pass's RESULT but not always the row it read,
 * so the builder is handed the references instead of inventing them:
 *
 *   - `attendanceRecordId` → `attendance_record#…` (a row exists, so never null);
 *   - `rosterSource`       → `pattern_day#…` / `transition_day_override#…` (null
 *                            only for an unassigned date — PD-349);
 *   - `overtimeAuthorizationId` → `overtime_authorization#…` (null when no cover
 *                            applied: `not_required`, a pre-gate date, or no cover).
 *
 * P4-FIX-03 added this surface; it is REQUIRED on `ClassificationTraceInput`, so the
 * builder is always handed a subject for every `from` string §2.10 names.
 */
export type ClassificationTraceSources = {
  attendanceRecordId: string
  rosterSource: RosterSourceRef | null
  overtimeAuthorizationId: string | null
}

/**
 * Resolves `ot_rule`, `rest_day_multiplier`, `ph_multiplier` and
 * `qualifying_day` through the phase-0 resolver (P4-T07, spec §2.6). Person-scope
 * deals win as ordinary rules; nothing is priced here.
 */
export interface MultiplierResolver {
  resolve(
    subject: TargetingSubject,
    entryDate: string,
    basicSeconds: number,
    resolver: ExplainableResolver,
  ): Promise<MultiplierResolution>
}

/**
 * What the trace builder is handed: the landed row plus the passes it recorded, the
 * source references (P4-FIX-03) and — since P4-FIX-04 — the complete seven-kind rule
 * evidence a strict `rule` step is built from. The inputs are the SUBJECTS of the
 * trace (the rows each value was read from); the builder remains the only producer of
 * the `ClassificationTraceStep[]` OUTPUT.
 *
 * `sources` and `rules` are REQUIRED: the row lacks the roster/overtime source
 * references and most of the resolved rules, so a builder without them would have to
 * invent a `from` value or drop a §2.10 rule step. T07/T09 are their producers, never
 * a fixture pre-writing trace output.
 */
export type ClassificationTraceInput = {
  dayClassification: DayClassificationRow
  firstPass: FirstPassResult
  resolvedMultipliers: ResolvedMultipliers
  midnightSplit: MidnightPhSplitResult | null
  authorisation: AuthorisationSplit | null
  sources: ClassificationTraceSources
  rules: ClassificationRuleEvidence
}

/**
 * Assembles the classification trace's steps (spec §2.10) as the landed
 * `ClassificationTraceStep[]` contract — classification shares phase 0's
 * `resolution_trace` table and `GET /traces/{id}` endpoint (spec §4).
 */
export interface ClassificationTraceBuilder {
  build(input: ClassificationTraceInput): ClassificationTraceStep[]
}

/* ───────────────────────── T08 · the person-day layer */

/**
 * What the person-day pass is handed (spec §2.7): the subject person-day and the
 * compliance bound (Art. 57's 8 h/day by default). The service LOADS the current
 * `day_classification` rows for the person-day itself — one per contract, across
 * sites and statements — because the over-16h/over-24h reconciliation and the
 * same-instant overlap check both need the attendance windows behind those rows,
 * which a caller cannot reasonably pre-load. Passing rows in is deliberately not
 * part of the API.
 */
export type PersonDayClassificationInput = {
  personId: string
  entryDate: string
  statutoryDaySeconds: number
}

/**
 * The person-day compliance layer (P4-T08, FR-EMP-16, PRD §5.4.4–5.4.5): one
 * CURRENT row per (entity, person, date), superseding by append-only insertion
 * (PD-347), never COUNT-summing. Asynchronous and `WriteContext`-carrying because
 * it PERSISTS the row and RECONCILES phase 3's over-16h/over-24h queue items
 * (opening a missing item, closing one whose condition no longer holds) — the
 * reconciliation needs the attendance windows, so it is not a pure row builder.
 */
export interface PersonDayClassificationService {
  classify(
    input: PersonDayClassificationInput,
    ctx: WriteContext,
  ): Promise<PersonDayClassificationRow>
}

/* ─────────────────────────────────────── T09 · the runner and the period lock */

/**
 * Phase 5's hook (spec §2.9): a locked contract-day is not reclassified; the run
 * reports `locked_skipped` and the change routes through فروقات. Phase 4 ships
 * the interface and the `NeverLocked` default; phase 5 implements it over
 * `accounting_period`.
 */
export interface PeriodLock {
  isLocked(contractId: string, entryDate: string): Promise<boolean>
}

/** This phase's honest default: nothing is locked because nothing can close yet. */
export class NeverLocked implements PeriodLock {
  isLocked(_contractId: string, _entryDate: string): Promise<boolean> {
    return Promise.resolve(false)
  }
}

/**
 * The classification runner (spec §2.9, §4).
 *
 * `run` opens a `classification_run` with its `trigger_kind`, classifies the
 * scope × period idempotently (`input_hash`: equal hash ⇒ no write, no new
 * trace), halts SUBJECTS never the run (`AmbiguousRuleResolution` /
 * `NoRuleResolves` land in `halts` with both rule ids), and honours the
 * `PeriodLock`. `reclassify` is the synchronous single-record path the phase-3
 * grid edit calls in-process (< 300 ms, spec §7). `runInTransaction` is the
 * additive in-transaction entry point phase 5's payroll run drives with ITS own
 * rule snapshot (see below).
 */
export interface ClassificationRunner {
  run(query: RunClassificationQuery, ctx: WriteContext): Promise<RunClassificationResponse>
  reclassify(attendanceRecordId: string, ctx: WriteContext): Promise<ReclassifyResponse>
  /**
   * Phase 5's IN-TRANSACTION entry point (spec §2.9): re-run a scope × period against an
   * explicit `rule_snapshot_id` from inside the caller's (payroll's) transaction. It
   * requires an ambient transaction, never opens or commits its own, resolves all seven
   * kinds from that exact snapshot set (not the active-by-date lookup), and records the
   * snapshot id on the run, the day rows, the hashes and the traces. Additive: the
   * ordinary `run`/`reclassify` paths are unchanged.
   */
  runInTransaction(
    query: RunClassificationQuery,
    ruleSnapshotId: string,
    ctx: WriteContext,
  ): Promise<RunClassificationResponse>
}

/**
 * What the runner factory accepts (P4-FIX-04, spec §2.9). The only dependency this
 * phase can inject is the `PeriodLock`: `createClassificationRunner()` is still an
 * `owedBy('ClassificationRunner', 'P4-T09')` stub, but the seam now accepts the lock
 * so `locked_skipped` is testable and implementable honestly. T09's implementation
 * MUST select this phase's honest default, `deps.periodLock ?? new NeverLocked()`,
 * and never a lock that is absent by accident.
 */
export type ClassificationRunnerDependencies = {
  periodLock?: PeriodLock
}

/**
 * The §2.9 event triggers T09's `triggers.ts` dispatches — a CLOSED discriminated
 * union with one member per subscribed writer. `manual`, `payroll_run` and
 * `rule_activation` are runner ENTRY POINTS rather than subscriptions and are absent
 * by design (spec §2.9). A new subscription is a new member here — no repository-wide
 * event bus, and no phase-2/3 writer is edited to add one.
 */
export type ClassificationTrigger =
  | AttendanceChangeTrigger
  | RosterChangeTrigger
  | ContractChangeTrigger
  | HolidayChangeTrigger
  | AuthorisationChangeTrigger
  | MidnightDecisionTrigger

/** An attendance record write or adjustment — the synchronous single-record path. */
export type AttendanceChangeTrigger = {
  kind: 'attendance_change'
  attendanceRecordId: string
}

/** Pattern assignment / transition day / flip, over a contract × date range. */
export type RosterChangeTrigger = {
  kind: 'roster_change'
  employmentContractId: string
  fromDate: string
  toDate: string
}

/** Contract field amendment, over the live contract-days affected by the dated change. */
export type ContractChangeTrigger = {
  kind: 'contract_change'
  employmentContractId: string
  fromDate: string
  toDate: string
}

/**
 * A holiday recognition (one client-contract date), a calendar change (a calendar ×
 * date range) or an explicit date set — the three scopes spec §2.9 names.
 */
export type HolidayChangeScope =
  | { scope: 'recognition'; commercialContractId: string; date: string }
  | { scope: 'calendar'; holidayCalendarId: string; fromDate: string; toDate: string }
  | { scope: 'date'; dates: readonly string[] }

export type HolidayChangeTrigger = { kind: 'holiday_change' } & HolidayChangeScope

/**
 * An overtime authorisation create/revoke. `scope.kind` is the REAL
 * `OtScopeKind` vocabulary of the authorisation contract (`person_day`,
 * `person_period`, `contract_period`, `department_period`, `work_package`), and the
 * affected `fromDate`/`toDate` are the exact range the authorisation covers — it may
 * cross months, so a single `period` would lose it.
 */
export type AuthorisationChangeTrigger = {
  kind: 'authorisation_change'
  authorisationId: string
  scope: { kind: OtScopeKind; ref: string }
  fromDate: string
  toDate: string
}

/** A midnight/PH decision on the one attendance record it reclassifies. */
export type MidnightDecisionTrigger = {
  kind: 'midnight_decision'
  attendanceRecordId: string
}

/**
 * What a trigger dispatch produced. A roster / holiday / authorisation range can
 * cross months and open one run per affected scope × period, so the result is a
 * strict wrapper holding EVERY response — while the one-record cases
 * (`attendance_change`, `midnight_decision`) are a single-element `reclassified`
 * list. Callers never have to guess whether a bare union hid a second run.
 */
export type ClassificationTriggerDispatchResult = {
  /** The runs opened, one per affected scope × period; a range may cross months. */
  runs: readonly RunClassificationResponse[]
  /** The records reclassified synchronously (attendance / midnight: exactly one). */
  reclassified: readonly ReclassifyResponse[]
}

/** One runner response — the single-element case of a dispatch result. */
export type ClassificationTriggerResponse = RunClassificationResponse | ReclassifyResponse

/**
 * The event/subscription boundary (`triggers.ts`, P4-T09): a writer's typed trigger
 * in, the runner responses for the affected scope out. It is NOT a repository-wide
 * event bus — T09's subscriptions call this seam, and `triggers.ts` owns the mapping
 * from each phase-2/3 write to its trigger.
 */
export interface ClassificationTriggerDispatcher {
  dispatch(
    trigger: ClassificationTrigger,
    ctx: WriteContext,
  ): Promise<ClassificationTriggerDispatchResult>
}

/* ─────────────────────────────────────────────────── T10 · the summary query */

/**
 * `GET /classification/summary` (spec §4): per-contract bucket totals computed
 * server-side over the FULL set of the scope, with `totals` and
 * `total_row_count` stated (INV-9). T-1's totals row and T-4's per-contract
 * split read this and never sum rendered rows themselves. The scope predicate
 * is mandatory (CONVENTIONS §4).
 */
export interface ClassificationSummaryService {
  summary(
    ctx: ScopeContext,
    query: ClassificationSummaryQuery,
  ): Promise<ClassificationSummaryResponse>
}

/**
 * `GET /classification/runs/{id}` (spec §4): one run with its halts and its
 * `locked_skipped` counter (0404, P4-FIX-05). SCOPED by the caller's legal entity, so a
 * foreign run id is the same `does-not-exist` a missing one is.
 */
export interface ClassificationRunsQueryService {
  get(ctx: ScopeContext, runId: string): Promise<ClassificationRunRow>
}

/**
 * P4-FIX-08 — `GET /classification/day?record=` (spec §4): the caller-entity
 * `day_classification`, its `trace_id`, and the record's UNRESOLVED classification
 * queue refs. A record outside the caller's entity is the same does-not-exist a
 * missing id is.
 */
export interface ClassificationDayService {
  day(ctx: ScopeContext, recordId: string): Promise<ClassificationDayResponse>
}

/**
 * P4-FIX-08 — `GET /classification/person-day?person=&date=|period=` (spec §4): the
 * CURRENT person-day rows (PD-347) unless `include_superseded` requests the retained
 * evidence, with `total_row_count` stating the scope (INV-9). SCOPED by the caller's
 * legal entity, so a foreign person reads the normal empty list.
 */
export interface ClassificationPersonDayService {
  personDay(ctx: ScopeContext, query: PersonDayQuery): Promise<PersonDayResponse>
}

/* ─────────────────────────────────────────────────────────────── the factories */
//
// One factory per owning task, throwing `owedBy` until the lane lands — the
// phase-3 barrel's pattern. A controller (P4-T10) or another module imports its
// service factory from THIS file; the lane replaces only the body. Nothing in a
// wave has a reason to edit anything above this line.

/** T04 — the registry and the roster_comparison source behind it. */
export function createClassificationSourceRegistry(): ClassificationSourceRegistry {
  return buildClassificationSourceRegistry()
}

/** T04 — the guard every source's output passes before persist. */
export function createContinuityGuard(): ContinuityGuard {
  return buildContinuityGuard(ContinuityViolation)
}

/**
 * T05 — the midnight/PH decision writer. Deps are optional so phase 5 can register
 * the real pricer/period lock through this seam; the phase-4 defaults are `NoPricer`
 * (a null `priced_delta`) and `NeverLocked` (nothing closes yet).
 */
export function createMidnightPhDecisionService(
  deps: MidnightPhDecisionDependencies = {},
): MidnightPhDecisionService {
  return buildMidnightPhDecisionService({
    pricer: deps.pricer ?? new NoPricer(),
    periodLock: deps.periodLock ?? new NeverLocked(),
  })
}

/** T05 — the second pass and the choice-payload builder. */
export function createMidnightPhSecondPass(): MidnightPhSecondPass {
  return buildMidnightPhSecondPass()
}

/** T06 — the third pass's authorised/unauthorised split. */
export function createAuthorisationSplitService(): AuthorisationSplitService {
  return buildAuthorisationSplitService()
}

/** T07 — the multiplier resolution. */
export function createMultiplierResolver(): MultiplierResolver {
  return buildMultiplierResolver()
}

/** T07 — the classification trace assembly. */
export function createClassificationTraceBuilder(): ClassificationTraceBuilder {
  return buildClassificationTraceBuilder()
}

/** T08 — the person-day layer. */
export function createPersonDayClassificationService(): PersonDayClassificationService {
  return buildPersonDayClassificationService()
}

/**
 * T09 — the runner: jobs, triggers, idempotency, locks, the single-record path.
 *
 * The phase's honest `PeriodLock` default is the PROCESS-LEVEL installed lock — so the
 * runner, the trigger dispatcher, the attendance write hook and the controller all share one
 * lock, and a later phase installs its own with `setPeriodLock` instead of having to reach
 * every zero-argument caller (P4-FIX-04/P4-FIX-12a, spec §2.9): `deps.periodLock ??
 * installedPeriodLock`.
 */
let installedPeriodLock: PeriodLock = new NeverLocked()

/**
 * Installs the lock every zero-argument `createClassificationRunner()` uses from then on,
 * returning the lock it replaced. This is the seam phase 5 drives: `run.job.ts` records that
 * a later phase «supplies its runner here», and «here» is this process-level install, so its
 * `accounting_period` lock reaches the runner, the dispatcher and the attendance write hook
 * without threading a dependency through the attendance module (which must never import
 * classification). Phase 4 ships `NeverLocked`; a caller that wants a one-off lock still
 * passes `deps.periodLock` explicitly.
 */
export function setPeriodLock(lock: PeriodLock): PeriodLock {
  const previous = installedPeriodLock
  installedPeriodLock = lock
  return previous
}

export function createClassificationRunner(
  deps: ClassificationRunnerDependencies = {},
): ClassificationRunner {
  return buildClassificationRunner({ periodLock: deps.periodLock ?? installedPeriodLock })
}

/**
 * The runner port WITH `runWithTrigger` and its trigger kinds, built on the installed lock —
 * what the trigger dispatcher and the rule-activation hook drive. `buildClassificationRunner`
 * returns this; the barrel's `ClassificationRunner` deliberately exposes only
 * `run`/`reclassify`. One construction for both consumers keeps the lock process-wide
 * (P4-FIX-12b, spec §2.9).
 */
export function createClassificationRunnerPort(): ClassificationRunnerPort {
  return buildClassificationRunner({ periodLock: installedPeriodLock })
}

/**
 * T09 — the §2.9 trigger dispatcher `triggers.ts` implements against the closed union
 * above. It builds its own runner with the installed lock, so the attendance write hook
 * honours a lock a later phase installed through `setPeriodLock`.
 */
export function createClassificationTriggerDispatcher(): ClassificationTriggerDispatcher {
  return buildClassificationTriggerDispatcher(createClassificationRunnerPort())
}

/**
 * T09 — the pg-boss surface for the asynchronous `POST /classification/run`: the queue
 * name and the worker registration. T10's controller enqueues the payload; the boot
 * sequence calls `registerClassificationRunJob(boss)` with the phase's runner. The
 * synchronous `reclassify` needs none of this (spec §7's < 300 ms in-process path).
 */
export {
  CLASSIFICATION_RUN_QUEUE,
  handleClassificationRunJob,
  registerClassificationRunJob,
} from './run.job.js'
export { drainClassificationRequests, drainClassificationRequestsForDailySheet } from './request-drain.js'
export type { ClassificationRunJobData } from './run.job.js'

/**
 * Phase 5 (PD-377). The snapshot-bound resolver payroll's run uses to resolve every rule
 * kind per contract subject on the run's `rule_snapshot_id` — exported through the barrel so
 * `money/payroll` never reaches into this module's files (CONVENTIONS §1; the direction
 * payroll → classification is the allowed one).
 */
export { createSnapshotResolver } from './snapshot-resolver.js'

/** T10 — the server-side summary over the full set (INV-9). */
export function createClassificationSummaryService(): ClassificationSummaryService {
  return buildClassificationSummaryService()
}

export {
  readClassificationCoverage,
  readClassificationCoverageForScope,
  readClassificationCoverageGaps,
}

/** PD-542: refresh-generation snapshots consumed by its rule-pinned reclassification. */
export {
  capturePayrollClassificationRefreshPairs,
  markPayrollClassificationRefreshPairsConsumed,
}

/** T10 — the scoped single-run read behind `GET /classification/runs/{id}`. */
export function createClassificationRunsQueryService(): ClassificationRunsQueryService {
  return buildClassificationRunsQueryService()
}

/** P4-FIX-08 — the scoped day read behind `GET /classification/day?record=`. */
export function createClassificationDayService(): ClassificationDayService {
  return buildClassificationDayService()
}

/** P4-FIX-08 — the scoped person-day read behind `GET /classification/person-day`. */
export function createClassificationPersonDayService(): ClassificationPersonDayService {
  return buildPersonDayQueryService()
}
