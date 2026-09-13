import type {
  BucketDistribution,
  Buckets,
  ClassificationSourceKey,
  ClassificationSourceParameters,
  ClassificationSummaryQuery,
  ClassificationSummaryResponse,
  DayInput,
  DecideMidnightPhInput,
  DecideMidnightPhResponse,
  FirstPassResult,
  ReclassifyResponse,
  RunClassificationQuery,
  RunClassificationResponse,
  WeightedHoursDelta,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { owedBy } from './not-implemented.js'

/**
 * operations/classification — the module's PUBLIC API (PRD §2.3, CONVENTIONS §1,
 * phase-4 spec §7: "the module's index.ts exports only the runner, the summary
 * query and the interfaces").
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
 * What is deliberately NOT here: the second and third passes, the multiplier
 * resolution, the person-day layer and the trace builder are INTERNALS of the
 * runner (P4-T04…T08) and have no cross-module callers; the HTTP surface is
 * P4-T10's controllers, which import the factories below. Nothing in a wave has
 * a reason to edit this barrel.
 */

/* ─────────────────────────────────── T04 · the source interface and the guard */

/**
 * A classification source (spec §2.2): `roster_comparison` in this phase;
 * `checkout_threshold` and `calendar` register in phase 7 WITHOUT new branches
 * here — the interface is the seam. `firstPass` is PURE: no DB access, no clock,
 * no rounding (DD-16 — rounding happened at station D). The `DayInput` builder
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
 * The mandatory per-occurrence choice (PRD §5.4.3), settled:
 * `POST /classification/midnight-ph/{queue_item_id}/decide` (spec §4). The
 * reason is mandatory (422 without it), the item must be open and the period
 * unlocked (409 otherwise), and the write is audited as sensitive. INSERTS a new current
 * `midnight_ph_decision`, stamps the previous current row `superseded_at`/`superseded_by`
 * (append-only, PD-348 — exactly one current decision per day_classification),
 * reclassifies the record with the chosen source, closes the item, and repoints
 * `day_classification.midnight_decision_id` at the new current decision.
 */
export interface MidnightPhDecisionService {
  decide(
    queueItemId: string,
    input: DecideMidnightPhInput,
    ctx: WriteContext,
  ): Promise<DecideMidnightPhResponse>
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
 * grid edit calls in-process (< 300 ms, spec §7) — the one phase 5's payroll
 * run also drives inside its own transaction, with ITS rule snapshot; the
 * snapshot-id entry point is T09's to add when that call site exists.
 */
export interface ClassificationRunner {
  run(query: RunClassificationQuery, ctx: WriteContext): Promise<RunClassificationResponse>
  reclassify(attendanceRecordId: string, ctx: WriteContext): Promise<ReclassifyResponse>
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

/* ─────────────────────────────────────────────────────────────── the factories */
//
// One factory per owning task, throwing `owedBy` until the lane lands — the
// phase-3 barrel's pattern. A controller (P4-T10) or another module imports its
// service factory from THIS file; the lane replaces only the body. Nothing in a
// wave has a reason to edit anything above this line.

/** T04 — the registry and the roster_comparison source behind it. */
export function createClassificationSourceRegistry(): ClassificationSourceRegistry {
  return owedBy('ClassificationSourceRegistry', 'P4-T04')
}

/** T04 — the guard every source's output passes before persist. */
export function createContinuityGuard(): ContinuityGuard {
  return owedBy('ContinuityGuard', 'P4-T04')
}

/** T05 — the midnight/PH decision writer. */
export function createMidnightPhDecisionService(): MidnightPhDecisionService {
  return owedBy('MidnightPhDecisionService', 'P4-T05')
}

/** T09 — the runner: jobs, triggers, idempotency, locks, the single-record path. */
export function createClassificationRunner(): ClassificationRunner {
  return owedBy('ClassificationRunner', 'P4-T09')
}

/** T10 — the server-side summary over the full set. */
export function createClassificationSummaryService(): ClassificationSummaryService {
  return owedBy('ClassificationSummaryService', 'P4-T10')
}
