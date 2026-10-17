import {
  AmbiguousRuleResolution,
  DOMAIN_ERROR_CODES,
  DomainError,
  Hours,
  NoRuleResolves,
  SCOPE_NAME_BY_LEVEL,
  classificationSourceParameters,
  dayClassificationRowSchema,
  midnightPhParameters,
  otAuthorizationParameters,
  type BucketDistribution,
  type ClassificationRunScopeKind,
  type ClassificationRunTriggerKind,
  type ClassificationSourceKey,
  type CoverageSubject,
  type DayClassificationRow,
  type FirstPassResult,
  type MatchedRule,
  type MidnightSplitSource,
  type OtCoverageReason,
  type OtPolicyMode,
  type OvertimeCoverageReader,
  type QueueKind,
  type ReclassifyResponse,
  type ResolutionTraceStep,
  type ResolvedMultipliers,
  type ResolvedRule,
  type RunClassificationQuery,
  type RunClassificationResponse,
  type TargetingSubject,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { lockClassificationPeople } from './subject-lock.js'
import type { ExplainableResolution, ExplainableResolver, TraceInsert } from '../../kernel/rules/index.js'
import { recordSubject, recordSubjects } from '../../kernel/identity/index.js'
import { assertAttendanceDayNotClientFinal, clientFinalAttendanceRecordIds } from '../../kernel/approval/index.js'
import { publishAttendanceSheetChange } from '../attendance/index.js'
import { createTraceStore } from '../../kernel/rules/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { Repository } from '../../platform/db/repository.js'
import { currentTx, inTransaction, withTransaction, type Tx } from '../../platform/db/tx.js'
import { toBusinessDate } from '../../platform/time.js'
import {
  createOvertimeCoverageReader,
  raiseQueueItems,
  type QueueItemSla,
  type QueueItemWrite,
} from '../attendance/index.js'
import { legalEntityCodeById, queueItemSlaFor } from '../attendance/records/records-support.js'
import { type RosterDay, ensureCycleCoverage, rosterDay, rosterDays } from '../rostering/index.js'
import { buildContinuityGuard } from './continuity-guard.js'
import { buildDayInput } from './day-input.js'
import { classificationInputHash } from './input-hash.js'
import { createCachedLiveResolver } from './live-resolver.js'
import { buildMultiplierResolver } from './multipliers.js'
import { buildPersonDayClassificationService } from './person-day.js'
import { buildMidnightPhSecondPass } from './second-pass-midnight-ph.js'
import {
  buildClassificationSourceRegistry,
  UnregisteredClassificationSourceError,
} from './sources/index.js'
import { buildAuthorisationSplitService } from './third-pass-authorisation.js'
import { buildClassificationTraceBuilder } from './trace-builder.js'
import { reconcileClassificationCoverage } from './coverage-reconcile.js'
import { effectiveSegmentPredicateForDay } from '../attendance/segments/effective-segments.js'
import { classificationCompletionHooks } from './completion-hooks.js'

/**
 * P4-T09 — the classification runner (spec §2.9, §4). `runner.ts` owns the ORCHESTRATION
 * the T04–T08 modules deliberately do not: it opens the `classification_run`, processes
 * every matching contract-day through the passes in their governed order, applies the
 * `input_hash` idempotency rule, halts a subject without halting the run, honours the
 * `PeriodLock`, reconciles the person-day layer, and returns the strict `{run_id}`.
 *
 * THE DEPENDENCY LAW HOLDS HERE TOO. Nothing in this file prices: seconds are integers,
 * there is no import from `api/src/money/**` and no `Money`/JOD token.
 *
 * NOT THE BARREL. Like T04–T08 this file never imports `classification/index.ts` (runtime
 * OR type-only), so the barrel → runner → barrel graph stays acyclic.
 *
 * DURABLE RUN EVIDENCE AND ATOMIC DAY WRITES. When the runner is called STANDALONE (no
 * ambient transaction — the HTTP/job and synchronous grid-edit paths) the `classification_run`
 * row is committed FIRST and updated LAST in its own transaction, so a subject halt or an
 * unexpected defect still leaves the run and its `halts` behind for §4's report. The day
 * rows, traces and queue items for one run commit or roll back together in between. When
 * the runner is called INSIDE an ambient transaction (phase 5's payroll re-run) it joins
 * that transaction for everything, exactly as the spec requires, and ownership of the
 * rollback passes to the caller.
 */

/** The barrel's `PeriodLock` (spec §2.9), declared locally to avoid the barrel cycle. */
export type PeriodLockShape = {
  isLocked(contractId: string, entryDate: string): Promise<boolean>
}

/** The barrel's `ClassificationRunner`, declared locally. */
export type ClassificationRunnerShape = {
  run(query: RunClassificationQuery, ctx: WriteContext): Promise<RunClassificationResponse>
  reclassify(attendanceRecordId: string, ctx: WriteContext): Promise<ReclassifyResponse>
}

/**
 * The EXACT records a trigger affects (spec §2.9): a scope plus the period-clipped date
 * window / date set / relation filter the typed trigger named. `runWithTrigger` selects
 * against this instead of the whole scope × period, so a roster edit does not reclassify
 * the month and a holiday does not reclassify the entity.
 */
export type RunSelection = {
  scopeKind: ClassificationRunScopeKind
  scopeRef: string
  period: string
  /** Inclusive entry-date window (`yyyy-MM-dd`); omitted means the whole period. */
  fromDate?: string
  toDate?: string
  /** Exact entry dates (`yyyy-MM-dd`); omitted means no date-set restriction. */
  dates?: readonly string[]
  /** Restrict to these employment contracts; omitted means the whole scope. */
  contractIds?: readonly string[]
  /** Restrict to contracts under this commercial contract (`client_holiday_recognition`). */
  commercialContractId?: string
  /** Restrict to contracts carrying this work package. */
  workPackageId?: string
  /** Restrict to the holiday dates of this calendar (`holiday.calendar_id`). */
  holidayCalendarId?: string
}

/** Optional request-queue correlation carried into the run's insert transaction. */
export type ClassificationRunExecutionContext = {
  runId?: string
  classificationRequestId?: string
  /** Captures the exact run identity and governing set before classification starts. */
  onRunInserted?: (run: { runId: string; ruleSetId: string; startedAt: string }) => void
}

/**
 * The trigger-aware surface `triggers.ts` calls: the same runner with the `trigger_kind`
 * and selection the public `run`/`reclassify` do not carry. Not part of the barrel's
 * public API — `index.ts` exposes only `run`/`reclassify`.
 */
export type ClassificationRunnerPort = ClassificationRunnerShape & {
  runWithTrigger(
    triggerKind: ClassificationRunTriggerKind,
    selection: RunSelection,
    ctx: WriteContext,
    execution?: ClassificationRunExecutionContext,
  ): Promise<RunClassificationResponse>
  reclassifyWithTrigger(
    triggerKind: ClassificationRunTriggerKind,
    attendanceRecordId: string,
    ctx: WriteContext,
  ): Promise<ReclassifyResponse>
  /**
   * Phase 5's in-transaction entry point (spec §2.9): re-run a scope × period against an
   * EXPLICIT `rule_snapshot_id` from INSIDE the caller's transaction. Never opens or
   * commits its own transaction; resolves the snapshot's own rule set, not whichever
   * system set is active now.
   */
  runInTransaction(
    query: RunClassificationQuery,
    ruleSnapshotId: string,
    ctx: WriteContext,
    options?: { deferCoverageReconcile?: boolean; contractIds?: readonly string[] },
  ): Promise<RunClassificationResponse>
}

/** The runner's injectable dependencies (spec §2.9); `index.ts` supplies the defaults. */
export type ClassificationRunnerDependenciesShape = {
  periodLock: PeriodLockShape
}

/** The statutory person-day bound (spec §2.7): 8 h/day until a rule carries it in phase 5. */
const STATUTORY_DAY_SECONDS = 8 * 3600

type RosterSourceRefShape = { kind: 'pattern_day' | 'transition_day_override'; id: string }

/**
 * P4-T13 — the run-scoped reads the multi-record runner performs ONCE instead of per record:
 * the whole run's roster days (`rosterDays`, one set-oriented call), the whole run's
 * `rosterSource` identities (transition override first, then the covering pattern day) and
 * the run's legal-entity code. The synchronous single-record path passes no preload and
 * keeps the per-record reads unchanged, so both paths yield the same `DayInput`,
 * `rosterSource`, rule subject and `input_hash`.
 */
type RunPreload = {
  roster: Map<string, RosterDay | null>
  /**
   * E2E-004 — every roster day the run's window reaches, ONE day past its last entry date, so
   * a midnight crossing can read the day it lands on. Absent key = no roster that day.
   */
  rosterWindow: Map<string, RosterDay>
  rosterSource: Map<string, RosterSourceRefShape | null>
  legalEntityCode: string
  /** Every record's targeting subject, by record id — the shared runtime builder, batched. */
  subjects: Map<string, TargetingSubject>
}

/** The `(contract, entry-date)` key both preload maps are indexed by. */
function runKey(contractId: string, entryDate: string): string {
  return `${contractId}|${entryDate}`
}

type RuleEvidenceEntryShape = {
  winner: ResolvedRule
  matched: MatchedRule[]
  ruleSetVersion: number
}

type RuleEvidenceShape = {
  classification_source: RuleEvidenceEntryShape
  midnight_ph: RuleEvidenceEntryShape
  ot_authorization: RuleEvidenceEntryShape
  ot_rule: RuleEvidenceEntryShape
  rest_day_multiplier: RuleEvidenceEntryShape
  ph_multiplier: RuleEvidenceEntryShape
  qualifying_day: RuleEvidenceEntryShape
}

type AuthorisationSplitShape = {
  authorisedSeconds: number
  unauthorisedSeconds: number
  policy: OtPolicyMode
  policyNote: OtCoverageReason | 'gate_off_before_effective_date' | null
  authorisationId: string | null
}

type MidnightSplitResultShape = {
  firstPass: FirstPassResult
  overtimeFirst: BucketDistribution
  basicFirst: BucketDistribution
  weightedHoursDelta: { overtime_first: string; basic_first: string }
  defaultSource: MidnightSplitSource
}

type AttendanceRow = {
  id: string
  person_id: string
  employment_contract_id: string
  site_id: string
  department_id: string | null
  person_name_ar: string
  department_name_ar: string | null
  entry_date: string
  entry_date_label: string
  payable_seconds: number
  source_flag: string
  /** A technical zero-segment shell after reattribution; it is never a person-day input. */
  voided_by_reattribution: boolean
  out_of_roster: boolean
  legal_entity_id: string
  attendance_type: string
  job_title_id: string | null
  grade_id: string | null
  contract_type_id: string | null
  client_id: string | null
  work_package_id: string | null
  overtime_eligible: boolean
  punch_in_at: Date | null
  punch_out_at: Date | null
  punch_intervals: Array<{ in_at: string; out_at: string | null }>
}

type DayRow = {
  id: string
  legal_entity_id: string
  attendance_record_id: string
  employment_contract_id: string
  person_id: string
  entry_date: string
  roster_seconds: number | null
  roster_day_kind: 'work' | 'rest' | 'public_holiday' | 'unassigned'
  actual_seconds: number
  basic_seconds: number
  overtime_seconds: number
  rest_day_seconds: number
  holiday_seconds: number
  ph_allowance_seconds: number
  authorised_overtime_seconds: number
  unauthorised_overtime_seconds: number
  midnight_split_applied: boolean
  midnight_split_source: MidnightSplitSource | null
  rule_set_id: string
  rule_set_version: number
  classifier_version: number | null
  trace_id: string | null
  classification_source: string
  standard_day_applied: boolean
  qualifies_as_worked_day: boolean
  resolved_multipliers: unknown
  midnight_decision_id: string | null
  input_hash: string
  computed_at: Date
  computed_by_run_id: string
}

const DAY_COLUMNS = `
  id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
  roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
  rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
  unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
  rule_set_version, classifier_version, trace_id, classification_source, standard_day_applied,
  qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash, computed_at,
  computed_by_run_id
`

type ClassifyOutcome =
  | { unchanged: true; row: DayClassificationRow; traceId: string | null; opened: number; closed: number }
  | { unchanged: false; row: DayClassificationRow; traceId: string; opened: number; closed: number }

/** P4-FIX-15 — the chunk size the persist phase writes in (gate §4's own plan figure). */
const PERSIST_CHUNK = 500

/** The two queue kinds a classified changed record can open (spec §2.3, §2.4). */
type QueueItemPlan =
  | QueueItemWrite<'unauthorised_overtime'>
  | QueueItemWrite<'midnight_ph_choice'>

/**
 * P4-FIX-15 — one prepared record's complete write plan: the unchanged decision, the row
 * to write (and the row to hand back), its trace (null when unchanged), the queue items to
 * open and the reconcile to perform. Built with NO write; the batched writer consumes it.
 */
type PlannedRecord = {
  existing: DayRow | null
  unchanged: boolean
  persisted: DayClassificationRow
  row: DayClassificationRow
  trace: TraceInsert | null
  traceId: string | null
  queueItems: QueueItemPlan[]
  reconcile: PersistReconcile | null
  /** E2E-012 — the record whose crossing no longer splits, so an open choice is moot. */
  midnightMoot: string | null
}

type RunCounters = {
  recordCount: number
  changedCount: number
  unchangedCount: number
  haltedCount: number
  lockedSkipped: number
  clientFinalSkipped: number
  queueOpened: number
  queueClosed: number
}

/** The midnight/PH decision state one record carries into the persist phase (spec §2.3). */
type MidnightOutcome = {
  applied: boolean
  source: MidnightSplitSource
  splitResult: MidnightSplitResultShape | null
  decisionId: string | null
  openChoice: boolean
  choicePayload: Record<string, unknown> | null
}

/**
 * Everything a record's §2.1 inputs and all seven resolved rule kinds produced, before any
 * write. The preflight builds one per record so a subject that halts on ANY record can be
 * excluded from the persist phase with nothing written for it (spec §2.9: the subject
 * halts, its prior classification is untouched).
 */
type PreparedRecord = {
  record: AttendanceRow
  dayInput: Awaited<ReturnType<typeof buildDayInput>>
  firstPass: FirstPassResult
  finalBuckets: BucketDistribution
  classificationSource: ClassificationSourceKey
  standardDaySeconds: number | null
  standardDayApplied: boolean
  multipliers: ResolvedMultipliers
  qualifiesAsWorkedDay: boolean
  midnight: MidnightOutcome
  rules: RuleEvidenceShape
  ruleSetId: string
  ruleSetVersion: number
  rosterSource: RosterSourceRefShape | null
}

/**
 * The day rows, through the repository base so `before`/`after` and the caller's
 * `WriteContext` are captured in the SAME transaction as the row (spec §2.9, the
 * repository-base rule). The audit event's legal entity still defaults through the shared
 * `createAuditWriter` — the separately recorded carried-forward limitation — and is not
 * forked here into an ad-hoc INSERT.
 */
class DayClassificationRepository extends Repository<DayClassificationRow> {
  protected readonly table = 'day_classification'

  /**
   * P4-FIX-15 — ONE `INSERT … SELECT FROM jsonb_to_recordset` for the chunk's new rows,
   * `action: 'create'`, through `writeAuditedMany` so each row still gets its own
   * `audit_event` (the spine the red spec asserts). The typed recordset columns and the
   * selected expressions carry exactly the casts the per-row INSERT used; `computed_at` is
   * still left to the column default, as before.
   */
  async insertMany(ctx: WriteContext, rows: readonly DayClassificationRow[]): Promise<void> {
    if (rows.length === 0) return
    await this.writeAuditedMany({ ...ctx, action: 'create' }, async (tx) => {
      await tx.query(
        `INSERT INTO day_classification
           (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
            roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
            rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
            unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
            rule_set_version, classifier_version, trace_id, classification_source, standard_day_applied,
            qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
            computed_by_run_id)
         SELECT m.id, m.legal_entity_id, m.attendance_record_id, m.employment_contract_id,
                m.person_id, m.entry_date::date, m.roster_seconds, m.roster_day_kind,
                m.actual_seconds, m.basic_seconds, m.overtime_seconds, m.rest_day_seconds,
                m.holiday_seconds, m.ph_allowance_seconds, m.authorised_overtime_seconds,
                m.unauthorised_overtime_seconds, m.midnight_split_applied, m.midnight_split_source,
                m.rule_set_id, m.rule_set_version, m.classifier_version, m.trace_id, m.classification_source,
                m.standard_day_applied, m.qualifies_as_worked_day, m.resolved_multipliers::jsonb,
                m.midnight_decision_id, m.input_hash, m.computed_by_run_id
           FROM jsonb_to_recordset($1::jsonb) AS m(
             id text, legal_entity_id text, attendance_record_id text, employment_contract_id text,
             person_id text, entry_date text, roster_seconds int, roster_day_kind text,
             actual_seconds int, basic_seconds int, overtime_seconds int, rest_day_seconds int,
             holiday_seconds int, ph_allowance_seconds int, authorised_overtime_seconds int,
             unauthorised_overtime_seconds int, midnight_split_applied boolean,
             midnight_split_source text, rule_set_id text, rule_set_version int,
             classifier_version int, trace_id text,
             classification_source text, standard_day_applied boolean, qualifies_as_worked_day boolean,
             resolved_multipliers jsonb, midnight_decision_id text, input_hash text,
             computed_by_run_id text)`,
        [JSON.stringify(rows.map(dayRowPayload))],
      )
      return rows.map((row) => ({ row }))
    })
  }

  /**
   * P4-FIX-15 — ONE `UPDATE … FROM jsonb_to_recordset` for the chunk's existing rows,
   * `action: 'update'`, with each row's OWN `before` (spec §2.9's idempotency audit), the
   * same columns as the per-row UPDATE and `computed_at = now()` exactly as before.
   */
  async updateMany(
    ctx: WriteContext,
    entries: readonly { row: DayClassificationRow; before: DayRow | null }[],
  ): Promise<void> {
    if (entries.length === 0) return
    await this.writeAuditedMany({ ...ctx, action: 'update' }, async (tx) => {
      await tx.query(
        `UPDATE day_classification AS d
            SET roster_seconds = m.roster_seconds, roster_day_kind = m.roster_day_kind,
                actual_seconds = m.actual_seconds, basic_seconds = m.basic_seconds,
                overtime_seconds = m.overtime_seconds, rest_day_seconds = m.rest_day_seconds,
                holiday_seconds = m.holiday_seconds, ph_allowance_seconds = m.ph_allowance_seconds,
                authorised_overtime_seconds = m.authorised_overtime_seconds,
                unauthorised_overtime_seconds = m.unauthorised_overtime_seconds,
                midnight_split_applied = m.midnight_split_applied,
                midnight_split_source = m.midnight_split_source, rule_set_id = m.rule_set_id,
                rule_set_version = m.rule_set_version, classifier_version = m.classifier_version,
                trace_id = m.trace_id,
                classification_source = m.classification_source,
                standard_day_applied = m.standard_day_applied,
                qualifies_as_worked_day = m.qualifies_as_worked_day,
                resolved_multipliers = m.resolved_multipliers::jsonb,
                midnight_decision_id = m.midnight_decision_id, input_hash = m.input_hash,
                computed_by_run_id = m.computed_by_run_id, computed_at = now()
           FROM jsonb_to_recordset($1::jsonb) AS m(
             id text, legal_entity_id text, roster_seconds int, roster_day_kind text,
             actual_seconds int, basic_seconds int, overtime_seconds int, rest_day_seconds int,
             holiday_seconds int, ph_allowance_seconds int, authorised_overtime_seconds int,
             unauthorised_overtime_seconds int, midnight_split_applied boolean,
             midnight_split_source text, rule_set_id text, rule_set_version int,
             classifier_version int, trace_id text,
             classification_source text, standard_day_applied boolean, qualifies_as_worked_day boolean,
             resolved_multipliers jsonb, midnight_decision_id text, input_hash text,
             computed_by_run_id text)
          WHERE d.id = m.id AND d.legal_entity_id = m.legal_entity_id`,
        [JSON.stringify(entries.map(({ row }) => dayRowPayload(row)))],
      )
      return entries.map(({ row, before }) => ({
        row,
        before: before as Record<string, unknown> | null,
      }))
    })
  }
}

export function buildClassificationRunner(
  deps: ClassificationRunnerDependenciesShape,
): ClassificationRunnerPort {
  const registry = buildClassificationSourceRegistry()
  const guard = buildContinuityGuard(ContinuityViolationShape)
  const secondPass = buildMidnightPhSecondPass()
  const multiplierResolver = buildMultiplierResolver()
  const traceBuilder = buildClassificationTraceBuilder()
  const personDay = buildPersonDayClassificationService()
  const traceStore = createTraceStore()
  const dayRepo = new DayClassificationRepository()

  return {
    async run(query: RunClassificationQuery, ctx: WriteContext): Promise<RunClassificationResponse> {
      return runWithTrigger(
        'manual',
        { scopeKind: query.scope, scopeRef: query.ref, period: query.period },
        ctx,
      )
    },

    async reclassify(attendanceRecordId: string, ctx: WriteContext): Promise<ReclassifyResponse> {
      return reclassifyWithTrigger('attendance_change', attendanceRecordId, ctx)
    },

    runWithTrigger,

    reclassifyWithTrigger,

    runInTransaction,
  }

  async function runWithTrigger(
    triggerKind: ClassificationRunTriggerKind,
    selection: RunSelection,
    ctx: WriteContext,
    execution?: ClassificationRunExecutionContext,
  ): Promise<RunClassificationResponse> {
    if (currentTx() !== undefined) {
      return inTransaction(async (tx) => {
        const legalEntityId = await resolveCallerLegalEntity(tx, ctx)
        const selected = await loadScopeRecords(tx, legalEntityId, selection)
        const clientFinal = await clientFinalAttendanceRecordIds(tx, selected.map((record) => record.id))
        const records = selected.filter((record) => !clientFinal.has(record.id))
        const ruleSet = await resolveActiveRuleSet(tx, legalEntityId, ruleSetDate(selection))
        const classifierVersion = await readClassifierVersion(tx)
        const runId = execution?.runId ?? ulid()
        const inserted = await insertRun(tx, {
          runId,
          legalEntityId,
          triggerKind,
          scopeKind: selection.scopeKind,
          scopeRef: resolvedScopeRef(selection, legalEntityId),
          period: selection.period,
          ruleSetId: ruleSet.id,
          actorId: ctx.actorId,
          classificationRequestId: execution?.classificationRequestId ?? null,
          selectionContractIds: selection.contractIds,
        })
        execution?.onRunInserted?.({ runId, ruleSetId: ruleSet.id, startedAt: inserted.startedAt })
        const { counters, halts } = await processRecords(
          tx,
          legalEntityId,
          records,
          runId,
          ctx,
          createSerializedResolver(createCachedLiveResolver()),
          classifierVersion,
        )
        counters.clientFinalSkipped = clientFinal.size
        await finishRun(tx, runId, counters, halts)
        await classificationCompletionHooks.run({
          tx,
          legalEntityId,
          attendanceRecordIds: records.map((record) => record.id),
          ctx: { ...ctx, legalEntityId },
        })
        return { run_id: runId }
      })
    }

    const prep = await withTransaction(async (tx) => {
      const legalEntityId = await resolveCallerLegalEntity(tx, ctx)
      const selected = await loadScopeRecords(tx, legalEntityId, selection)
      const clientFinal = await clientFinalAttendanceRecordIds(tx, selected.map((record) => record.id))
      const records = selected.filter((record) => !clientFinal.has(record.id))
      const ruleSet = await resolveActiveRuleSet(tx, legalEntityId, ruleSetDate(selection))
      const classifierVersion = await readClassifierVersion(tx)
      const runId = execution?.runId ?? ulid()
      const inserted = await insertRun(tx, {
        runId,
        legalEntityId,
        triggerKind,
        scopeKind: selection.scopeKind,
        scopeRef: resolvedScopeRef(selection, legalEntityId),
        period: selection.period,
        ruleSetId: ruleSet.id,
        actorId: ctx.actorId,
        classificationRequestId: execution?.classificationRequestId ?? null,
        selectionContractIds: selection.contractIds,
      })
      execution?.onRunInserted?.({ runId, ruleSetId: ruleSet.id, startedAt: inserted.startedAt })
      return { legalEntityId, records, runId, classifierVersion, clientFinalSkipped: clientFinal.size }
    })

    try {
      const { counters, halts } = await withTransaction(async (tx) => {
        const result = await processRecords(
          tx,
          prep.legalEntityId,
          prep.records,
          prep.runId,
          ctx,
          createSerializedResolver(createCachedLiveResolver()),
          prep.classifierVersion,
        )
        await classificationCompletionHooks.run({
          tx,
          legalEntityId: prep.legalEntityId,
          attendanceRecordIds: prep.records.map((record) => record.id),
          ctx: { ...ctx, legalEntityId: prep.legalEntityId },
        })
        return result
      })
      counters.clientFinalSkipped = prep.clientFinalSkipped
      await withTransaction((tx) => finishRun(tx, prep.runId, counters, halts))
      return { run_id: prep.runId }
    } catch (error) {
      await withTransaction((tx) => failRun(tx, prep.runId, error)).catch(() => {})
      throw error
    }
  }

  /**
   * Phase 5's in-transaction entry point (spec §2.9). Callable ONLY when an ambient
   * transaction is already open: payroll re-runs classification inside its own
   * transaction, so this method never opens or commits a transaction of its own.
   *
   * PD-562 (26 Sep 2026) — SUPERSEDES this function's earlier "one snapshot for the whole
   * scope" behaviour (PD-542 (3)'s "with its rule snapshot"). RE-010 found that resolving
   * every record from ONE explicit rule set (`createSnapshotResolver`) erases a
   * classification-level rule's date scoping the instant payroll runs: a rule activated
   * mid-period ends up governing the WHOLE period, contradicting PD-351 (a date resolves
   * the rule set whose window covers IT, not whichever set is active/requested now) and
   * the activation hook's own `runWithTrigger` path, which already resolves per-record by
   * `entry_date`. The owner ruling (26 Sep): a date-attributable quantity — and all seven
   * kinds this runner resolves (`classification_source`, `midnight_ph`,
   * `ot_authorization`, `ot_rule`, `rest_day_multiplier`, `ph_multiplier`,
   * `qualifying_day`) are date-attributable — is governed by the rule set effective ON
   * THAT DATE, full stop, whether the caller is a live write, an activation, or a payroll
   * run. This method now resolves through `createCachedLiveResolver()` — the SAME
   * `status IN ('active','superseded')` + `[effective_from, effective_to)` window
   * resolution `runWithTrigger` already uses — so a payroll-triggered re-run can no
   * longer change a `day_classification` row that was already correct for its own date.
   * `ruleSnapshotId` stays required and validated (`validateRuleSnapshot`): it is still
   * the decision-date PERIOD-LEVEL set payroll stamps on the run row and on
   * `rule_snapshot_id` for provenance (phase-5 spec §2.1/§3.4, PD-562) — it is simply no
   * longer the set every record resolves FROM.
   */
  async function runInTransaction(
    query: RunClassificationQuery,
    ruleSnapshotId: string,
    ctx: WriteContext,
    options: { deferCoverageReconcile?: boolean; contractIds?: readonly string[] } = {},
  ): Promise<RunClassificationResponse> {
    if (currentTx() === undefined) {
      throw new Error(
        'classification runner: runInTransaction requires an ambient transaction — it is ' +
          "payroll's in-transaction re-run entry point and never opens or commits its own " +
          '(spec §2.9)',
      )
    }
    return inTransaction(async (tx) => {
      const legalEntityId = await resolveCallerLegalEntity(tx, ctx)
      const snapshot = await validateRuleSnapshot(tx, legalEntityId, ruleSnapshotId)
      const selection: RunSelection = {
        scopeKind: query.scope,
        scopeRef: query.ref,
        period: query.period,
        ...(options.contractIds === undefined ? {} : { contractIds: options.contractIds }),
      }
      const selected = await loadScopeRecords(tx, legalEntityId, selection)
      const clientFinal = await clientFinalAttendanceRecordIds(tx, selected.map((record) => record.id))
      const records = selected.filter((record) => !clientFinal.has(record.id))
      const classifierVersion = await readClassifierVersion(tx)
      const runId = ulid()
      await insertRun(tx, {
        runId,
        legalEntityId,
        triggerKind: 'payroll_run',
        scopeKind: query.scope,
        scopeRef: resolvedScopeRef(selection, legalEntityId),
        period: query.period,
        ruleSetId: snapshot.id,
        actorId: ctx.actorId,
        selectionContractIds: options.contractIds,
      })
      // PD-562: per-record, per-date as-of resolution (PD-351), not the snapshot resolver.
      // `snapshot.id` above is validated and stamped on the run row for provenance only.
      const { counters, halts } = await processRecords(
        tx,
        legalEntityId,
        records,
        runId,
        ctx,
        createSerializedResolver(createCachedLiveResolver()),
        classifierVersion,
        options.contractIds === undefined ? undefined : { haltByContract: true },
      )
      counters.clientFinalSkipped = clientFinal.size
      await finishRun(tx, runId, counters, halts, {
        reconcileCoverage: !options.deferCoverageReconcile,
      })
      return { run_id: runId }
    })
  }

  async function reclassifyWithTrigger(
    triggerKind: ClassificationRunTriggerKind,
    attendanceRecordId: string,
    ctx: WriteContext,
  ): Promise<ReclassifyResponse> {
    if (currentTx() !== undefined) {
      return inTransaction(async (tx) => {
        const legalEntityId = await resolveCallerLegalEntity(tx, ctx)
        const record = await loadOneRecord(tx, legalEntityId, attendanceRecordId)
        if (record.department_id) await assertAttendanceDayNotClientFinal(tx, {
          legalEntityId,
          departmentId: record.department_id,
          date: record.entry_date,
        })
        const ruleSet = await resolveActiveRuleSet(tx, legalEntityId, record.entry_date)
        const classifierVersion = await readClassifierVersion(tx)
        const runId = ulid()
        await insertRun(tx, {
          runId,
          legalEntityId,
          triggerKind,
          scopeKind: 'record',
          scopeRef: attendanceRecordId,
          period: record.entry_date.slice(0, 7),
          ruleSetId: ruleSet.id,
          actorId: ctx.actorId,
        })
        if (await deps.periodLock.isLocked(record.employment_contract_id, record.entry_date)) {
          await finishRun(tx, runId, lockedCounters(), [])
          throw lockedPeriodError(record)
        }
        // A SUBJECT HALT MUST NOT ROLL BACK THE CALLER'S WRITE (P4-FIX-12a). The write hook
        // runs inside the attendance write's own transaction, so a halt thrown straight
        // through would abort the very record it is reporting on. The SAVEPOINT is the same
        // defence `grid/manual-entry.service.ts` uses for its race arm: roll back only the
        // classification's own writes, stamp the run row, then rethrow so `reclassify()`'s
        // existing callers still receive the halt.
        await tx.query('SAVEPOINT classification_subject')
        let outcome: ClassifyOutcome
        try {
          outcome = await classifySingleRecord(tx, legalEntityId, record, runId, classifierVersion, ctx)
        } catch (error) {
          if (isSubjectHalt(error)) {
            await tx.query('ROLLBACK TO SAVEPOINT classification_subject')
            await finishRun(
              tx,
              runId,
              {
                recordCount: 1,
                changedCount: 0,
                unchangedCount: 0,
                haltedCount: 1,
                lockedSkipped: 0,
                clientFinalSkipped: 0,
                queueOpened: 0,
                queueClosed: 0,
              },
              [haltOf(record.person_id, error)],
            )
          }
          throw error
        }
        await tx.query('RELEASE SAVEPOINT classification_subject')
        await finishRun(tx, runId, countersOf(outcome), [])
        await classificationCompletionHooks.run({
          tx,
          legalEntityId,
          attendanceRecordIds: [record.id],
          ctx: { ...ctx, legalEntityId },
        })
        return { day_classification: outcome.row, trace_id: outcome.traceId }
      })
    }

    const prep = await withTransaction(async (tx) => {
      const legalEntityId = await resolveCallerLegalEntity(tx, ctx)
      const record = await loadOneRecord(tx, legalEntityId, attendanceRecordId)
      if (record.department_id) await assertAttendanceDayNotClientFinal(tx, {
        legalEntityId,
        departmentId: record.department_id,
        date: record.entry_date,
      })
      const ruleSet = await resolveActiveRuleSet(tx, legalEntityId, record.entry_date)
      const classifierVersion = await readClassifierVersion(tx)
      const runId = ulid()
      await insertRun(tx, {
        runId,
        legalEntityId,
        triggerKind,
        scopeKind: 'record',
        scopeRef: attendanceRecordId,
        period: record.entry_date.slice(0, 7),
        ruleSetId: ruleSet.id,
        actorId: ctx.actorId,
      })
      return { legalEntityId, record, runId, classifierVersion }
    })

    try {
      if (await deps.periodLock.isLocked(prep.record.employment_contract_id, prep.record.entry_date)) {
        await withTransaction((tx) => finishRun(tx, prep.runId, lockedCounters(), []))
        throw lockedPeriodError(prep.record)
      }
      const outcome = await withTransaction(async (tx) => {
        const result = await classifySingleRecord(
          tx,
          prep.legalEntityId,
          prep.record,
          prep.runId,
          prep.classifierVersion,
          ctx,
        )
        await classificationCompletionHooks.run({
          tx,
          legalEntityId: prep.legalEntityId,
          attendanceRecordIds: [prep.record.id],
          ctx: { ...ctx, legalEntityId: prep.legalEntityId },
        })
        return result
      })
      await withTransaction((tx) => finishRun(tx, prep.runId, countersOf(outcome), []))
      return { day_classification: outcome.row, trace_id: outcome.traceId }
    } catch (error) {
      if (isLockedPeriodError(error)) {
        throw error
      }
      if (isSubjectHalt(error)) {
        await withTransaction((tx) =>
          finishRun(
            tx,
            prep.runId,
            { recordCount: 1, changedCount: 0, unchangedCount: 0, haltedCount: 1, lockedSkipped: 0, clientFinalSkipped: 0, queueOpened: 0, queueClosed: 0 },
            [haltOf(prep.record.person_id, error)],
          ),
        ).catch(() => {})
      } else {
        await withTransaction((tx) => failRun(tx, prep.runId, error)).catch(() => {})
      }
      throw error
    }
  }

  async function classifySingleRecord(
    tx: Tx,
    legalEntityId: string,
    record: AttendanceRow,
    runId: string,
    classifierVersion: number,
    ctx: WriteContext,
  ): Promise<ClassifyOutcome> {
    await lockClassificationPeople(tx, legalEntityId, [record.person_id])
    // P4-FIX-15: the SAME plan + batched writer the multi-record run uses, with a chunk of
    // one — there is no second persist path to drift. The run-scoped cached resolver is used
    // here too (guardrail: the single-record path must not resolve rules differently).
    const split = buildAuthorisationSplitService()
    const resolver = createSerializedResolver(createCachedLiveResolver())
    const coverageReader: OvertimeCoverageReader = createOvertimeCoverageReader(resolver)
    const prepared = await prepareRecord(tx, resolver, record)
    const existing = await lockDayRow(tx, legalEntityId, record.id)
    const plan = await planPrepared(
      legalEntityId, prepared, runId, classifierVersion, split, coverageReader, existing,
    )
    const legalEntityCode = await legalEntityCodeById(tx, legalEntityId)
    const slaByKind = await resolveQueueSlaByKind(
      tx,
      legalEntityCode,
      plan.queueItems.map((item) => item.kind),
    )
    const { opened, closed } = await writePlans(tx, legalEntityId, [plan], slaByKind, ctx)
    if (!plan.unchanged) {
      if (!record.voided_by_reattribution) {
        await personDay.classify(
          {
            personId: record.person_id,
            entryDate: record.entry_date,
            statutoryDaySeconds: STATUTORY_DAY_SECONDS,
          },
          { ...ctx, legalEntityId },
        )
      }
      await publishAttendanceSheetChange({
        tx,
        legalEntityId,
        attendanceRecordIds: [plan.persisted.attendance_record_id],
        actorId: ctx.actorId,
        source: ctx.actorId === null ? 'job' : 'user',
      })
      return { unchanged: false, row: plan.row, traceId: plan.traceId as string, opened, closed }
    }
    return { unchanged: true, row: plan.row, traceId: plan.traceId, opened, closed }
  }

  async function processRecords(
    tx: Tx,
    legalEntityId: string,
    records: readonly AttendanceRow[],
    runId: string,
    ctx: WriteContext,
    resolver: ExplainableResolver,
    classifierVersion: number,
    options: { haltByContract?: boolean } = {},
  ): Promise<{ counters: RunCounters; halts: unknown[] }> {
    await lockClassificationPeople(tx, legalEntityId, records.map((record) => record.person_id))
    const counters: RunCounters = {
      recordCount: 0,
      changedCount: 0,
      unchangedCount: 0,
      haltedCount: 0,
      lockedSkipped: 0,
      clientFinalSkipped: 0,
      queueOpened: 0,
      queueClosed: 0,
    }
    const halts: unknown[] = []
    const haltedSubjects = new Set<string>()
    const haltKeyOf = (record: AttendanceRow) =>
      options.haltByContract ? record.employment_contract_id : record.person_id
    const touched = new Set<string>()
    const prepared = new Map<string, PreparedRecord>()
    const locked = new Set<string>()
    // The third pass consumes ceilings and the period threshold in ENTRY-DATE order
    // (spec §2.4); one splitter instance per run, fed the records in that order. The
    // coverage reader is also one per run, so its transaction-stable gate/policy memo is
    // scoped to this run and cannot go stale across runs on a reused runner.
    const split = buildAuthorisationSplitService()
    const ordered = [...records].toSorted(
      (a, b) =>
        a.entry_date.localeCompare(b.entry_date) ||
        a.employment_contract_id.localeCompare(b.employment_contract_id) ||
        a.id.localeCompare(b.id),
    )

    // ONE run-scoped set of reads for the whole batch (P4-T13): the roster projection, the
    // transition-override-first `rosterSource` identities and the legal-entity code. The
    // per-record reads these replace are the run's dominant cost (`rostering_day` computes a
    // contract's whole month on every call). Read-only, before any write, so the subject
    // preflight stays atomic.
    const preload = ordered.length === 0 ? undefined : await loadRunInputs(tx, legalEntityId, ordered)
    // P4-FIX-15: the reader shares the run's cached resolver, so the month's
    // `ot_authorization` policy candidates load once for the whole run instead of once per
    // date, and the run's batch-loaded subjects, so it never reads a record's subject itself.
    // Its gate memo and authorisation prefetch stay scoped to this instance/run.
    const coverageReader: OvertimeCoverageReader = createOvertimeCoverageReader(resolver, (record) =>
      preload?.subjects.get(record.attendance_record_id),
    )

    // PREFLIGHT — resolve every record's rules/source with NO WRITE. A subject that halts
    // on ANY record is then excluded from the persist phase entirely, so none of this
    // run's rows, traces or queue effects land for it (spec §2.9: the subject halts, its
    // prior classification is untouched). A halt is decided by rule/source resolution
    // alone; the stateful third pass is deliberately not touched here, so its ceiling and
    // period-threshold consumption keeps its entry-date-order semantics.
    for (const record of ordered) {
      counters.recordCount += 1
      if (await deps.periodLock.isLocked(record.employment_contract_id, record.entry_date)) {
        counters.lockedSkipped += 1
        locked.add(record.id)
        continue
      }
      try {
        prepared.set(record.id, await prepareRecord(tx, resolver, record, preload))
      } catch (error) {
        if (isSubjectHalt(error)) {
          // Ordinary department runs halt the person across its records (spec §2.9).
          // A payroll participant-subset batch emulates the former per-contract runs, so a
          // contract-specific rule tie must not discard a sibling contract for that person.
          // `halted_count` counts the selected halt subject, not the number of records.
          const haltKey = haltKeyOf(record)
          if (!haltedSubjects.has(haltKey)) {
            haltedSubjects.add(haltKey)
            counters.haltedCount += 1
            halts.push(haltOf(
              record.person_id,
              error,
              options.haltByContract ? record.employment_contract_id : undefined,
            ))
          }
          continue
        }
        throw error
      }
    }

    // PERSIST — entry-date order, skipped subjects excluded.
    // P4-T13: ONE `FOR UPDATE` read for the whole run instead of one per record. Each
    // `attendance_record` has at most one `day_classification` row and only this loop
    // writes them, so the preloaded map holds exactly the row each per-record
    // `lockDayRow` would have returned. The lock is taken for every row the run will
    // touch, in the same transaction, before any write.
    const persistable = ordered.filter(
      (record) => !locked.has(record.id) && !haltedSubjects.has(haltKeyOf(record)),
    )
    const existingByRecord = await lockDayRows(
      tx,
      legalEntityId,
      persistable.map((record) => record.id),
    )

    // P4-FIX-15: build a PLAN for every record first — the third pass still runs
    // sequentially in entry-date order because it consumes ceilings — then write the plans
    // in CHUNKS. Each chunk is ONE trace insert, ONE day insert, ONE day update, ONE
    // batched audit write, ONE queue-item insert and ONE queue reconcile, so the month pays
    // a fixed number of round trips instead of six per record (gate §4's 87,328-statement
    // measurement; P4-T13's set-oriented read precedent).
    const plans: PlannedRecord[] = []
    for (const record of ordered) {
      if (locked.has(record.id) || haltedSubjects.has(haltKeyOf(record))) continue
      const recordToPersist = prepared.get(record.id)
      if (recordToPersist === undefined) continue
      const plan = await planPrepared(
        legalEntityId,
        recordToPersist,
        runId,
        classifierVersion,
        split,
        coverageReader,
        existingByRecord.get(record.id) ?? null,
      )
      if (plan.unchanged) {
        counters.unchangedCount += 1
      } else {
        counters.changedCount += 1
      }
      plans.push(plan)
      if (!record.voided_by_reattribution) touched.add(`${record.person_id}|${record.entry_date}`)
    }

    if (plans.length > 0) {
      // The queue kind's SLA and role resolve ONCE per kind for the whole run (P4-FIX-15);
      // `writePlans` then only looks them up per chunk.
      const slaByKind = await resolveQueueSlaByKind(
        tx,
        preload?.legalEntityCode ?? (await legalEntityCodeById(tx, legalEntityId)),
        plans.flatMap((plan) => plan.queueItems.map((item) => item.kind)),
      )
      for (let index = 0; index < plans.length; index += PERSIST_CHUNK) {
        const { opened, closed } = await writePlans(
          tx,
          legalEntityId,
          plans.slice(index, index + PERSIST_CHUNK),
          slaByKind,
          ctx,
        )
        counters.queueOpened += opened
        counters.queueClosed += closed
      }
    }

    // §2.7: reconcile the person-day layer ONCE per (person, date), after every contract
    // of that person-day in this run has been classified. A halted subject with no
    // current rows is absent from `touched` and its prior classification is untouched.
    // P4-T13: the whole touched set is reconciled in the set-oriented `classifyMany`, which
    // computes and writes the same rows as `classify` with a fixed number of statements.
    const personDayInputs = [...touched].map((key) => {
      const separator = key.indexOf('|')
      return {
        personId: key.slice(0, separator),
        entryDate: key.slice(separator + 1),
        statutoryDaySeconds: STATUTORY_DAY_SECONDS,
      }
    })
    await personDay.classifyMany(personDayInputs, { ...ctx, legalEntityId })

    const changedRecordIds = plans
      .filter((plan) => !plan.unchanged)
      .map((plan) => plan.persisted.attendance_record_id)
    if (changedRecordIds.length > 0) {
      await publishAttendanceSheetChange({
        tx,
        legalEntityId,
        attendanceRecordIds: changedRecordIds,
        actorId: ctx.actorId,
        source: ctx.actorId === null ? 'job' : 'user',
      })
    }

    return { counters, halts }
  }

  /**
   * One contract-day's §2.1 inputs and all seven resolved kinds, with NO WRITE. Throws a
   * subject halt (`AmbiguousRuleResolution` / `NoRuleResolves` / an unregistered source)
   * — the preflight records it and the subject is skipped in the persist phase; any other
   * error is a defect and propagates.
   */
  async function prepareRecord(
    tx: Tx,
    resolver: ExplainableResolver,
    record: AttendanceRow,
    preload?: RunPreload,
  ): Promise<PreparedRecord> {
    const key = runKey(record.employment_contract_id, record.entry_date)
    const subject = preload?.subjects.get(record.id) ?? (await buildSubject(tx, record))

    const sourceResolution = await resolver.resolve('classification_source', subject, record.entry_date)
    const midnightResolution = await resolver.resolve('midnight_ph', subject, record.entry_date)
    const otAuthorizationResolution = await resolver.resolve('ot_authorization', subject, record.entry_date)

    const sourceParams = classificationSourceParameters.parse(sourceResolution.parameters)
    const midnightParams = midnightPhParameters.parse(midnightResolution.parameters)
    otAuthorizationParameters.parse(otAuthorizationResolution.parameters)

    const standardDaySeconds =
      sourceParams.standard_day_hours === null
        ? null
        : Hours.fromDecimalHours(sourceParams.standard_day_hours).seconds

    const preloadedRoster =
      preload === undefined
        ? await rosterDay(record.employment_contract_id, record.entry_date, 'payroll', tx)
        : (preload.roster.get(key) ?? null)
    const dailyWage =
      preloadedRoster?.day_kind === 'public_holiday' &&
      (await isDailyWageModel(resolver, subject, record.entry_date))
    const dayInput = await buildDayInput(
      {
        employmentContractId: record.employment_contract_id,
        entryDate: record.entry_date,
        payableSeconds: record.payable_seconds,
        inAt: record.punch_in_at,
        outAt: record.punch_out_at,
      },
      { standardDaySeconds, dailyWage },
      tx,
      preloadedRoster,
    )

    const source = registry.forKey(sourceParams.source)
    const firstPassBuckets = source.firstPass(dayInput, sourceParams)
    guard.check(dayInput, firstPassBuckets)
    const firstPass: FirstPassResult = { actualSeconds: dayInput.actualSeconds, buckets: firstPassBuckets }

    const multiplierResolution = await multiplierResolver.resolve(
      subject,
      record.entry_date,
      firstPassBuckets.basic,
      resolver,
    )

    const midnight = await resolveMidnight(
      tx,
      record,
      dayInput,
      firstPass,
      midnightParams.bucket_source,
      multiplierResolution.multipliers,
      resolver,
      subject,
      dailyWage,
      preload,
    )

    const finalBuckets = midnight.applied
      ? selectedDistribution(midnight.splitResult, midnight.source)
      : firstPassBuckets
    guard.check(dayInput, finalBuckets)

    const ruleSetId = sourceResolution.rule.ruleSetId
    const ruleSetVersion = requireVersion(sourceResolution)
    const rules: RuleEvidenceShape = {
      classification_source: evidenceOf(sourceResolution),
      midnight_ph: evidenceOf(midnightResolution),
      ot_authorization: evidenceOf(otAuthorizationResolution),
      ...multiplierResolution.evidence,
    }
    assertEvidenceVersions(rules, ruleSetVersion)

    const standardDayApplied =
      sourceParams.source === 'roster_comparison' &&
      dayInput.roster === null &&
      dayInput.standardDaySeconds !== null

    const rosterSource =
      preload === undefined
        ? await loadRosterSource(tx, record.employment_contract_id, record.entry_date)
        : (preload.rosterSource.get(key) ?? null)

    return {
      record,
      dayInput,
      firstPass,
      finalBuckets,
      classificationSource: sourceParams.source,
      standardDaySeconds,
      standardDayApplied,
      multipliers: multiplierResolution.multipliers,
      qualifiesAsWorkedDay: multiplierResolution.qualifiesAsWorkedDay,
      midnight,
      rules,
      ruleSetId,
      ruleSetVersion,
      rosterSource,
    }
  }

  /**
   * P4-FIX-15 — the PURE half of the write: everything one prepared contract-day computes
   * today (the third pass, the idempotency hash, the unchanged decision, the day row, the
   * trace steps, the queue items to open and the reconcile to perform), with NO write.
   * `split.split` is called here and still consumes ceilings in entry-date order.
   */
  async function planPrepared(
    legalEntityId: string,
    prepared: PreparedRecord,
    runId: string,
    classifierVersion: number,
    split: ReturnType<typeof buildAuthorisationSplitService>,
    coverageReader: OvertimeCoverageReader,
    existing: DayRow | null,
  ): Promise<PlannedRecord> {
    const { record, dayInput, firstPass, finalBuckets, midnight, rules } = prepared

    const coverageSubject: CoverageSubject = {
      attendance_record_id: record.id,
      person_id: record.person_id,
      employment_contract_id: record.employment_contract_id,
      department_id: record.department_id,
      work_package_id: record.work_package_id,
      entry_date: record.entry_date,
      overtime_eligible: record.overtime_eligible,
      overtime: { seconds: finalBuckets.overtime },
    }
    const authorisation = (await split.split(
      coverageSubject,
      record.entry_date,
      coverageReader,
    )) as AuthorisationSplitShape

    const inputHash = classificationInputHash({
      attendanceRecordId: record.id,
      entryDate: record.entry_date,
      actualSeconds: dayInput.actualSeconds,
      sourceFlag: record.source_flag,
      outOfRoster: record.out_of_roster,
      inAt: instantString(dayInput.inAt),
      outAt: instantString(dayInput.outAt),
      punchIntervals: record.punch_intervals.map((interval) => ({
        inAt: interval.in_at,
        outAt: interval.out_at,
      })),
      roster: dayInput.roster === null ? null : { kind: dayInput.roster.kind, seconds: dayInput.roster.seconds },
      rosterSource: prepared.rosterSource,
      standardDaySeconds: prepared.standardDaySeconds,
      standardDayApplied: prepared.standardDayApplied,
      recognisedPublicHoliday: dayInput.calendarFlags.recognisedPublicHoliday,
      classificationSource: prepared.classificationSource,
      midnightSplitApplied: midnight.applied,
      midnightSplitSource: midnight.applied ? midnight.source : null,
      resolvedRuleIds: {
        classification_source: rules.classification_source.winner.rule_id,
        midnight_ph: rules.midnight_ph.winner.rule_id,
        ot_authorization: rules.ot_authorization.winner.rule_id,
        ot_rule: rules.ot_rule.winner.rule_id,
        rest_day_multiplier: rules.rest_day_multiplier.winner.rule_id,
        ph_multiplier: rules.ph_multiplier.winner.rule_id,
        qualifying_day: rules.qualifying_day.winner.rule_id,
      },
      ruleSetId: prepared.ruleSetId,
      ruleSetVersion: prepared.ruleSetVersion,
      classifierVersion,
      authorisedSeconds: authorisation.authorisedSeconds,
      unauthorisedSeconds: authorisation.unauthorisedSeconds,
      authorisationId: authorisation.authorisationId,
    })

    const reconcile = reconcilePlanOf(record, authorisation)
    const midnightMoot = midnight.applied ? null : record.id

    if (existing && existing.input_hash === inputHash) {
      const unchangedRow = mapDayRow(existing)
      return {
        existing,
        unchanged: true,
        persisted: unchangedRow,
        row: unchangedRow,
        trace: null,
        traceId: existing.trace_id,
        queueItems: [],
        reconcile,
        midnightMoot,
      }
    }

    const rowId = existing?.id ?? ulid()
    const rowForTrace = buildDayRow({
      id: rowId,
      legalEntityId,
      record,
      dayInput,
      finalBuckets,
      authorisation,
      sourceParams: { source: prepared.classificationSource },
      standardDayApplied: prepared.standardDayApplied,
      midnight,
      ruleSetId: prepared.ruleSetId,
      ruleSetVersion: prepared.ruleSetVersion,
      classifierVersion,
      multipliers: prepared.multipliers,
      qualifiesAsWorkedDay: prepared.qualifiesAsWorkedDay,
      inputHash,
      runId,
      traceId: null,
    })

    const steps = traceBuilder.build({
      dayClassification: rowForTrace,
      firstPass,
      resolvedMultipliers: prepared.multipliers,
      midnightSplit: midnight.applied ? midnight.splitResult : null,
      authorisation,
      sources: {
        attendanceRecordId: record.id,
        rosterSource: prepared.rosterSource,
        overtimeAuthorizationId: authorisation.authorisationId,
      },
      rules,
    })

    // One `at` per row: the ULID's time prefix IS `computed_at`, so `get()` can aim at the
    // row's monthly partition (spec §2.3, `trace.ts`'s comment). The id is minted HERE
    // because the day row names its trace before the batched INSERT runs.
    const at = new Date()
    const traceId = ulid(at.getTime())

    const trace: TraceInsert = {
      id: traceId,
      computedAt: at.toISOString(),
      subject: { attendance_record_id: record.id },
      producedValue: {
        actual_seconds: rowForTrace.actual_seconds,
        basic_seconds: rowForTrace.basic_seconds,
        overtime_seconds: rowForTrace.overtime_seconds,
        rest_day_seconds: rowForTrace.rest_day_seconds,
        holiday_seconds: rowForTrace.holiday_seconds,
        ph_allowance_seconds: rowForTrace.ph_allowance_seconds,
      },
      // `resolution_trace.steps` is shared JSONB; the classification step union is a
      // STRICTER contract than phase 0's `ResolutionTraceStep` and validates itself
      // through `classificationTraceStepSchema` in the builder. The cast is the seam
      // between the two wire vocabularies, not a relaxation of either.
      steps: steps as unknown as ResolutionTraceStep[],
      ruleSetId: prepared.ruleSetId,
      ruleSetVersion: prepared.ruleSetVersion,
    }

    const persisted: DayClassificationRow = { ...rowForTrace, trace_id: traceId }

    const queueItems: QueueItemPlan[] = []
    if (authorisation.unauthorisedSeconds > 0) {
      queueItems.push(unauthorisedOvertimeItem(legalEntityId, record, authorisation))
    }
    if (midnight.applied && midnight.openChoice && midnight.choicePayload !== null) {
      queueItems.push(midnightChoiceItem(legalEntityId, record, midnight.choicePayload))
    }

    return {
      existing,
      unchanged: false,
      persisted,
      row: mapDayRow({ ...persisted, computed_at: at }),
      trace,
      traceId,
      queueItems,
      reconcile,
      midnightMoot,
    }
  }

  /**
   * P4-FIX-15 — the batched write half. All the plans are already computed; this issues
   * the chunk's fixed statements: traces, new day rows, updated day rows (each with its
   * `before`), the queue items and the reconciles. Returns the chunk's opened/closed
   * counts, which the caller sums into the run counters (or, for a chunk of one, into the
   * single-record outcome).
   */
  async function writePlans(
    tx: Tx,
    legalEntityId: string,
    plans: readonly PlannedRecord[],
    slaByKind: ReadonlyMap<QueueKind, QueueItemSla>,
    ctx: WriteContext,
  ): Promise<{ opened: number; closed: number }> {
    const changed = plans.filter((plan) => !plan.unchanged)
    const inserts = changed.filter((plan) => plan.existing === null)
    const updates = changed.filter((plan) => plan.existing !== null)
    const traces = changed.flatMap((plan) => (plan.trace === null ? [] : [plan.trace]))
    const queueItems = changed.flatMap((plan) => plan.queueItems)
    const reconciles = plans.flatMap((plan) => (plan.reconcile === null ? [] : [plan.reconcile]))

    if (traces.length > 0) await traceStore.insertMany(traces)
    await dayRepo.insertMany(ctx, inserts.map((plan) => plan.persisted))
    await dayRepo.updateMany(
      ctx,
      updates.map((plan) => ({ row: plan.persisted, before: plan.existing })),
    )

    const opened =
      queueItems.length === 0
        ? 0
        : await raiseQueueItems(
            tx,
            queueItems,
            (kind) => slaByKind.get(kind) ?? EMPTY_QUEUE_ITEM_SLA,
          )
    const overtimeEvidence = queueItems
      .filter((item) => item.kind === 'unauthorised_overtime')
      .map((item) => {
        const subject = item.subjectRef as { employment_contract_id: string; entry_date: string }
        return {
          legal_entity_id: item.legalEntityId,
          employment_contract_id: subject.employment_contract_id,
          entry_date: subject.entry_date,
          evidence: item.evidence,
        }
      })
    if (overtimeEvidence.length > 0) {
      // `raiseQueueItems` deliberately locks an existing unresolved subject without changing
      // its evidence. Refresh only this classifier-owned quantity snapshot after taking that
      // lock; resolved rows stay immutable history, and the latest classification remains the
      // source of truth for payroll pricing.
      await tx.query(
        `UPDATE review_queue_item AS q
            SET evidence = current.evidence,
                updated_at = now()
           FROM jsonb_to_recordset($1::jsonb) AS current(
             legal_entity_id text, employment_contract_id text, entry_date text, evidence jsonb
           )
          WHERE q.legal_entity_id = current.legal_entity_id
            AND q.kind = 'unauthorised_overtime'
            AND q.subject_ref->>'employment_contract_id' = current.employment_contract_id
            AND q.subject_ref->>'entry_date' = current.entry_date
            AND q.status <> 'resolved'
            AND q.evidence IS DISTINCT FROM current.evidence`,
        [JSON.stringify(overtimeEvidence)],
      )
    }
    const closed = await reconcileQueuedAuthorisations(tx, legalEntityId, reconciles, ctx.actorId)
    const mootMidnight = plans.flatMap((plan) => (plan.midnightMoot === null ? [] : [plan.midnightMoot]))
    const closedMidnight = await resolveMootMidnightChoices(tx, legalEntityId, mootMidnight, ctx.actorId)
    return { opened, closed: closed + closedMidnight }
  }

  async function resolveMidnight(
    tx: Tx,
    record: AttendanceRow,
    dayInput: Awaited<ReturnType<typeof buildDayInput>>,
    firstPass: FirstPassResult,
    defaultSource: MidnightSplitSource,
    multipliers: ResolvedMultipliers,
    resolver: ExplainableResolver,
    subject: TargetingSubject,
    entryDailyWage: boolean,
    preload?: RunPreload,
  ): Promise<{
    applied: boolean
    source: MidnightSplitSource
    splitResult: MidnightSplitResultShape | null
    decisionId: string | null
    openChoice: boolean
    choicePayload: Record<string, unknown> | null
  }> {
    const inAt = dayInput.inAt === undefined ? null : new Date(dayInput.inAt)
    const outAt = dayInput.outAt === undefined ? null : new Date(dayInput.outAt)
    if (inAt === null || outAt === null || dayInput.roster === null) {
      return { applied: false, source: defaultSource, splitResult: null, decisionId: null, openChoice: false, choicePayload: null }
    }

    const inDate = toBusinessDate(inAt)
    const outDate = toBusinessDate(outAt)
    if (outDate <= inDate) {
      return { applied: false, source: defaultSource, splitResult: null, decisionId: null, openChoice: false, choicePayload: null }
    }

    // E2E-004 — BR-5a splits only a crossing that TOUCHES a recognised PH: one side of the
    // midnight is the PH and the other is not. A converted `public_holiday` cover is
    // evidence on work days (PD-349); a rest cover keeps its kind, so PD-621 checks the
    // confirmed holiday and client recognition separately. Two PH sides stay unsplit.
    const nextDate = addDays(inDate, 1)
    const nextDay =
      preload === undefined
        ? await rosterDay(record.employment_contract_id, nextDate, 'payroll', tx)
        : (preload.rosterWindow.get(runKey(record.employment_contract_id, nextDate)) ?? null)
    // PD-621: holiday creation preserves a rest cover, so its kind alone cannot answer
    // recognition. Check the confirmed holiday for this contract's client on rest sides.
    const restDates = [
      ...(dayInput.roster.kind === 'rest' ? [inDate] : []),
      ...(nextDay?.day_kind === 'rest' ? [nextDate] : []),
    ]
    const recognisedRestDates = new Set<string>()
    if (restDates.length > 0) {
      const { rows } = await tx.query<{ date: string }>(
        `SELECT to_char(h.date, 'YYYY-MM-DD') AS date
           FROM employment_contract ec
           JOIN site s ON s.id = ec.site_id AND s.legal_entity_id = ec.legal_entity_id
           JOIN commercial_contract cc ON cc.client_id = s.client_id
             AND cc.legal_entity_id = ec.legal_entity_id
           JOIN client_holiday_recognition chr ON chr.commercial_contract_id = cc.id
             AND chr.recognised = true
           JOIN holiday h ON h.id = chr.holiday_id
           JOIN holiday_calendar hc ON hc.id = h.calendar_id
             AND hc.legal_entity_id = ec.legal_entity_id
          WHERE ec.id = $1 AND h.date = ANY($2::date[])
            AND h.archived_at IS NULL AND h.confirmed_at IS NOT NULL`,
        [record.employment_contract_id, restDates],
      )
      for (const row of rows) recognisedRestDates.add(row.date)
    }
    const nextHasPhEvidence =
      nextDay?.day_kind === 'public_holiday' || recognisedRestDates.has(nextDate)
    const entryHasRecognisedRestPh = recognisedRestDates.has(inDate)
    const entryIsDailyWage =
      entryDailyWage ||
      (entryHasRecognisedRestPh && (await isDailyWageModel(resolver, subject, inDate)))
    const nextIsDailyWage =
      nextHasPhEvidence && (await isDailyWageModel(resolver, subject, nextDate))
    const entryIsPh =
      !entryIsDailyWage &&
      (dayInput.roster.kind === 'public_holiday' || entryHasRecognisedRestPh)
    const nextIsPh =
      !nextIsDailyWage &&
      (nextDay?.day_kind === 'public_holiday' || recognisedRestDates.has(nextDate))
    if (entryIsPh === nextIsPh) {
      return { applied: false, source: defaultSource, splitResult: null, decisionId: null, openChoice: false, choicePayload: null }
    }
    const crossing = entryIsPh ? 'reverse' : 'forward'

    // Amman's local midnight after the entry day, as an instant. Jordan is UTC+03, the
    // same fixed offset the phase-2/3 fixtures and their spans use.
    const midnightInstant = new Date(`${nextDate}T00:00:00+03:00`)
    const actual = firstPass.actualSeconds
    const rawPhSeconds =
      crossing === 'reverse'
        ? Math.max(Math.min(outAt.getTime(), midnightInstant.getTime()) - inAt.getTime(), 0)
        : Math.max(outAt.getTime() - Math.max(midnightInstant.getTime(), inAt.getTime()), 0)
    const phSeconds = Math.floor(rawPhSeconds / 1000)
    const nonPhSeconds = actual - phSeconds
    if (phSeconds <= 0 || nonPhSeconds < 0) {
      return { applied: false, source: defaultSource, splitResult: null, decisionId: null, openChoice: false, choicePayload: null }
    }

    const splitResult = secondPass.compute({
      firstPass,
      roster: {
        kind: dayInput.roster.kind,
        seconds: dayInput.roster.seconds,
      },
      phSeconds,
      nonPhSeconds,
      defaultSource,
      multipliers,
    }) as MidnightSplitResultShape

    const currentDecision = await currentDecisionId(tx, record.id)
    const chosen = currentDecision?.chosen_source ?? defaultSource
    const payload = secondPass.buildChoicePayload(splitResult)
    // The queue item carries the choice payload in BOTH vocabularies: the snake_case
    // keys `midnight-decision.service.ts` reads back, and the camelCase shape T05's
    // `buildChoicePayload` produces for the renderer. The decision schema is
    // non-strict, so the extra members are inert.
    const choiceEvidence: Record<string, unknown> = {
      first_pass: payload.firstPass,
      computed_overtime_first: payload.computedOvertimeFirst,
      computed_basic_first: payload.computedBasicFirst,
      weighted_hours_delta: payload.weightedHoursDelta,
      default_source: payload.defaultSource,
      firstPass: payload.firstPass,
      computedOvertimeFirst: payload.computedOvertimeFirst,
      computedBasicFirst: payload.computedBasicFirst,
      weightedHoursDelta: payload.weightedHoursDelta,
      defaultSource: payload.defaultSource,
    }

    return {
      applied: true,
      source: chosen,
      splitResult,
      decisionId: currentDecision?.id ?? null,
      openChoice: currentDecision === null,
      choicePayload: choiceEvidence,
    }
  }

}

/* ─────────────────────────────────────────────────────────────────────── helpers */

/** The reconcile one plan carries: close the exact-subject item a real cover made moot. */
type PersistReconcile = {
  subjectRef: Record<string, unknown>
  authorisationId: string
}

/**
 * The exact-subject `unauthorised_overtime` item a real authorisation makes moot (spec
 * §2.4): the covered split leaves no exception. Recorded on the plan so the chunk closes
 * it in ONE statement; it runs even on an unchanged input hash, as before.
 */
function reconcilePlanOf(
  record: AttendanceRow,
  authorisation: AuthorisationSplitShape,
): PersistReconcile | null {
  if (authorisation.unauthorisedSeconds > 0 || authorisation.authorisationId === null) return null
  return {
    subjectRef: {
      employment_contract_id: record.employment_contract_id,
      entry_date: record.entry_date,
    },
    authorisationId: authorisation.authorisationId,
  }
}

/**
 * P4-FIX-15 — the chunk's reconciles in ONE exact-subject UPDATE. The unresolved
 * uniqueness rule (`review_queue_item_one_open_per_subject`) permits at most one open item
 * per `(legal_entity, kind, subject)`, and each plan contributes one subject, so the
 * statement closes at most one row per plan: `rowCount ≤ entries.length`.
 */
async function reconcileQueuedAuthorisations(
  tx: Tx,
  legalEntityId: string,
  entries: readonly PersistReconcile[],
  actorId: string,
): Promise<number> {
  if (entries.length === 0) return 0
  const payload = entries.map((entry) => ({
    subject_ref: entry.subjectRef,
    resolution_ref: { overtime_authorization_id: entry.authorisationId },
  }))
  const { rowCount } = await tx.query(
    `UPDATE review_queue_item AS q
        SET status = 'resolved',
            resolution_kind = 'authorisation_attached',
            resolution_ref = m.resolution_ref::jsonb,
            resolution_note = $2,
            resolved_by = $3,
            resolved_at = now()
       FROM jsonb_to_recordset($1::jsonb) AS m(subject_ref jsonb, resolution_ref jsonb)
      WHERE q.kind = 'unauthorised_overtime'
        AND q.legal_entity_id = $4
        AND q.status <> 'resolved'
        AND q.subject_ref = m.subject_ref`,
    [
      JSON.stringify(payload),
      'أُغلق البند بأثر رجعي — اعتماد الساعات الإضافية أزال الاستثناء',
      actorId,
      legalEntityId,
    ],
  )
  return rowCount ?? 0
}

/**
 * E2E-012 — a re-classification that no longer splits a crossing at midnight (a classifier
 * fix, a roster or holiday change) leaves that crossing's open `midnight_ph_choice` item
 * asking for a choice between distributions that no longer exist. Close it with a reason,
 * as the person-day alerts close a stale item. Like the authorisation reconcile, this runs
 * even on an unchanged input hash, so a day already re-classified still sheds its orphan.
 * `acknowledged` is a system resolution here, not one a reviewer can pick (PD-116).
 */
async function resolveMootMidnightChoices(
  tx: Tx,
  legalEntityId: string,
  attendanceRecordIds: readonly string[],
  actorId: string,
): Promise<number> {
  if (attendanceRecordIds.length === 0) return 0
  const { rowCount } = await tx.query(
    `UPDATE review_queue_item
        SET status = 'resolved',
            resolution_kind = 'acknowledged',
            resolution_ref = NULL,
            resolution_note = $2,
            resolved_by = $3,
            resolved_at = now()
      WHERE kind = 'midnight_ph_choice'
        AND legal_entity_id = $4
        AND status <> 'resolved'
        AND subject_ref->>'attendance_record_id' = ANY($1::text[])`,
    [
      attendanceRecordIds,
      'البند لم يعد قائماً — إعادة التصنيف لم تعد تقسم الوردية عند منتصف الليل',
      actorId,
      legalEntityId,
    ],
  )
  return rowCount ?? 0
}

/** The `unauthorised_overtime` item for one record's uncovered overtime (spec §2.4). */
function unauthorisedOvertimeItem(
  legalEntityId: string,
  record: AttendanceRow,
  authorisation: AuthorisationSplitShape,
): QueueItemWrite<'unauthorised_overtime'> {
  return {
    kind: 'unauthorised_overtime',
    subjectRef: {
      employment_contract_id: record.employment_contract_id,
      entry_date: record.entry_date,
    },
    evidence: {
      attendance_record_id: record.id,
      unauthorised_seconds: authorisation.unauthorisedSeconds,
      authorised_seconds: authorisation.authorisedSeconds,
      policy: authorisation.policy,
      policy_note: authorisation.policyNote,
      authorization_id: authorisation.authorisationId,
    },
    personId: record.person_id,
    siteId: record.site_id,
    departmentId: record.department_id,
    period: record.entry_date.slice(0, 7),
    legalEntityId,
  }
}

/** The mandatory per-occurrence `midnight_ph_choice` item (spec §2.3). */
function midnightChoiceItem(
  legalEntityId: string,
  record: AttendanceRow,
  payload: Record<string, unknown>,
): QueueItemWrite<'midnight_ph_choice'> {
  return {
    kind: 'midnight_ph_choice',
    subjectRef: { attendance_record_id: record.id },
    evidence: payload,
    personId: record.person_id,
    siteId: record.site_id,
    departmentId: record.department_id,
    period: record.entry_date.slice(0, 7),
    legalEntityId,
    severity: 'critical',
  }
}

/**
 * P4-FIX-15 — every kind's SLA for one run, resolved ONCE (the `queue_sla` rule and its
 * escalation role are per legal entity + kind, not per item), so `writePlans` only looks
 * them up. `queueItemSlaFor` is the same phase-3 resolution the per-item path used.
 */
async function resolveQueueSlaByKind(
  tx: Tx,
  legalEntityCode: string,
  kinds: readonly QueueKind[],
): Promise<Map<QueueKind, QueueItemSla>> {
  const byKind = new Map<QueueKind, QueueItemSla>()
  for (const kind of new Set(kinds)) {
    byKind.set(kind, await queueItemSlaFor(tx, legalEntityCode, kind))
  }
  return byKind
}

/** The all-null SLA a kind absent from the resolved map falls back to (never reached). */
const EMPTY_QUEUE_ITEM_SLA: QueueItemSla = {
  dueAfterHours: null,
  escalatesToRoleId: null,
  blocksClose: false,
  queueSlaRuleId: null,
}

/** The rule-targeting subject for one contract-day (PD-238: every contract-grain fact). */
/**
 * The record's targeting subject from the shared runtime builder (`kernel/identity`'s
 * `recordSubject`): its own site/department/work package and entry date, plus the client,
 * commercial contract and tags the completeness check projects. The hand-built vector it
 * replaced carried no commercial contract and `tags: []`, so a contract- or tag-targeted
 * classification rule was certified complete and never won here.
 */
async function buildSubject(tx: Tx, record: AttendanceRow): Promise<TargetingSubject> {
  const subject = await recordSubject(tx, record.id)
  if (!subject) throw new Error(`classification runner: no targeting subject for record ${record.id}`)
  return subject
}

/**
 * A runner-local serialized `ExplainableResolver`. T07's multiplier pass resolves four
 * kinds with `Promise.all`; on an ambient transaction all four would share one
 * `PoolClient` and `pg` refuses concurrent queries on it. The wrapper chains the calls
 * onto one tail promise, so the SAME resolver semantics run strictly sequentially
 * without leaving the transaction (which would lose the run's snapshot/atomicity).
 */
function createSerializedResolver(inner: ExplainableResolver): ExplainableResolver {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    resolve(kind, subject, date): Promise<ExplainableResolution> {
      const result = tail.then(() => inner.resolve(kind, subject, date))
      tail = result.then(
        () => undefined,
        () => undefined,
      )
      return result
    },
  }
}

function resolvedScopeRef(selection: RunSelection, legalEntityId: string): string {
  return selection.scopeKind === 'legal_entity' ? legalEntityId : selection.scopeRef
}

function selectedDistribution(
  splitResult: MidnightSplitResultShape | null,
  source: MidnightSplitSource,
): BucketDistribution {
  if (splitResult === null) {
    throw new Error('classification runner: a midnight split was applied without a result')
  }
  return source === 'overtime_first' ? splitResult.overtimeFirst : splitResult.basicFirst
}

function evidenceOf(resolution: ExplainableResolution): RuleEvidenceEntryShape {
  const winner = resolution.matched.find((candidate) => candidate.won)
  if (!winner) {
    throw new Error(
      `classification runner: the ${resolution.rule.kind} resolution returned no winning candidate`,
    )
  }
  return {
    winner: {
      rule_id: resolution.rule.id,
      kind: resolution.rule.kind,
      scope: SCOPE_NAME_BY_LEVEL[resolution.rule.scopeLevel],
      because: winner.because,
    },
    matched: resolution.matched.map((candidate) => ({
      rule_id: candidate.ruleId,
      scope: candidate.scope,
      priority: candidate.priority,
      because: candidate.because,
      won: candidate.won,
    })),
    ruleSetVersion: requireVersion(resolution),
  }
}

async function isDailyWageModel(
  resolver: ExplainableResolver,
  subject: TargetingSubject,
  date: string,
): Promise<boolean> {
  try {
    return (await resolver.resolve('pay_model', subject, date)).step.templateCode === 'daily_wage'
  } catch (error) {
    // Classification is also used by pre-payroll fixtures and legacy rule sets that do not
    // carry a pay_model. Preserve their existing behavior; ambiguity and other resolver
    // failures still halt the subject rather than guessing.
    if (error instanceof NoRuleResolves) return false
    throw error
  }
}

function requireVersion(resolution: ExplainableResolution): number {
  const version = resolution.step.ruleSetVersion
  if (version === undefined || !Number.isSafeInteger(version) || version <= 0) {
    throw new Error(
      `classification runner: the ${resolution.rule.kind} resolution carried no usable ` +
        'rule-set version (spec §2.10)',
    )
  }
  return version
}

function assertEvidenceVersions(rules: RuleEvidenceShape, version: number): void {
  for (const [kind, entry] of Object.entries(rules)) {
    if (entry.ruleSetVersion !== version) {
      throw new Error(
        `classification runner: the ${kind} evidence ran against rule-set version ` +
          `${entry.ruleSetVersion} but the row is version ${version}`,
      )
    }
  }
}

export function isSubjectHalt(error: unknown): boolean {
  return (
    error instanceof AmbiguousRuleResolution ||
    error instanceof NoRuleResolves ||
    error instanceof UnregisteredClassificationSourceError
  )
}
function haltOf(
  personId: string,
  error: unknown,
  employmentContractId?: string,
): Record<string, unknown> {
  const name = error instanceof Error ? error.name : 'Error'
  const details =
    error instanceof AmbiguousRuleResolution || error instanceof NoRuleResolves
      ? (error.details as Record<string, unknown>)
      : {}
  const rules = Array.isArray(details.rules) ? details.rules : []
  return {
    subject: personId,
    ...(employmentContractId === undefined ? {} : { employment_contract_id: employmentContractId }),
    code: name,
    rules,
  }
}

/** The run counters for a synchronous reclassify the period lock declined (spec §2.9). */
function lockedCounters(): RunCounters {
  return {
    recordCount: 1,
    changedCount: 0,
    unchangedCount: 0,
    haltedCount: 0,
    lockedSkipped: 1,
    clientFinalSkipped: 0,
    queueOpened: 0,
    queueClosed: 0,
  }
}

/** The 409 the synchronous path returns for a locked contract-day (spec §2.9, §4). */
class LockedPeriodError extends DomainError {}

function lockedPeriodError(record: AttendanceRow): LockedPeriodError {
  const subject = [record.person_name_ar, record.entry_date_label, record.department_name_ar]
    .filter((part): part is string => Boolean(part))
    .join(' · ') || 'سجل الحضور'
  return new LockedPeriodError({
    code: DOMAIN_ERROR_CODES.DatedRowStarted,
    status: 409,
    messageAr: `الفترة المحاسبية للسجل ${subject} مقفلة`,
    messageEn:
      `the accounting period covering ${subject} ` +
      'is locked — the record is not reclassified',
    details: {
      attendance_record_id: record.id,
      employment_contract_id: record.employment_contract_id,
      entry_date: record.entry_date,
    },
  })
}

export function isLockedPeriodError(error: unknown): boolean {
  return error instanceof LockedPeriodError
}

function countersOf(outcome: ClassifyOutcome): RunCounters {
  return {
    recordCount: 1,
    changedCount: outcome.unchanged ? 0 : 1,
    unchangedCount: outcome.unchanged ? 1 : 0,
    haltedCount: 0,
    lockedSkipped: 0,
    clientFinalSkipped: 0,
    queueOpened: outcome.opened,
    queueClosed: outcome.closed,
  }
}

function instantString(value: string | undefined): string | null {
  return value === undefined ? null : value
}

function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + days)
  return at.toISOString().slice(0, 10)
}

/** The barrel's `ContinuityViolation` shape, declared locally (the barrel is not imported). */
class ContinuityViolationShape extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ContinuityViolation'
  }
}

async function resolveCallerLegalEntity(
  tx: Tx,
  ctx: WriteContext & { legalEntityId?: string },
): Promise<string> {
  const supplied = (ctx as { legalEntityId?: string }).legalEntityId
  if (typeof supplied === 'string' && supplied.length > 0) return supplied
  const { rows } = await tx.query<{ legal_entity_id: string }>(
    'SELECT default_legal_entity_id() AS legal_entity_id',
  )
  const fallback = rows[0]?.legal_entity_id
  if (!fallback) throw new Error('classification runner: default_legal_entity_id() returned no row')
  return fallback
}

const RECORD_COLUMNS = `
  ar.id, ar.person_id, ar.employment_contract_id, ar.site_id, ar.department_id,
  to_char(ar.entry_date, 'YYYY-MM-DD') AS entry_date, ar.payable_seconds, ar.source_flag,
  to_char(ar.entry_date, 'DD/MM/YYYY') AS entry_date_label, ar.voided_by_reattribution,
  ar.out_of_roster,
  ec.legal_entity_id, ec.attendance_type, ec.job_title_id, ec.grade_id, ec.contract_type_id,
  ec.work_package_id, ec.overtime_eligible, s.client_id,
  person.name_ar AS person_name_ar, department.name_ar AS department_name_ar,
  pp.in_at AS punch_in_at, pp.out_at AS punch_out_at, pp.intervals AS punch_intervals
`

const RECORD_JOINS = `
  FROM attendance_record ar
  JOIN employment_contract ec ON ec.id = ar.employment_contract_id
  JOIN person ON person.id = ar.person_id
  LEFT JOIN site s ON s.id = ar.site_id
  LEFT JOIN department ON department.id = ar.department_id
  LEFT JOIN LATERAL (
    SELECT MIN(p.in_at) AS in_at, MAX(p.out_at) AS out_at,
           COALESCE(jsonb_agg(jsonb_build_object(
             'in_at', to_char(p.in_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
             'out_at', CASE WHEN p.out_at IS NULL THEN NULL
               ELSE to_char(p.out_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END
           ) ORDER BY p.in_at, p.id) FILTER (WHERE p.id IS NOT NULL), '[]'::jsonb) AS intervals
      FROM punch_pair p
     WHERE p.person_id = ar.person_id
       AND p.employment_contract_id = ar.employment_contract_id
       AND p.entry_date = ar.entry_date AND ${effectiveSegmentPredicateForDay('p')}
  ) pp ON TRUE
`

async function loadOneRecord(
  tx: Tx,
  legalEntityId: string,
  attendanceRecordId: string,
): Promise<AttendanceRow> {
  const { rows } = await tx.query<AttendanceRow>(
    `SELECT ${RECORD_COLUMNS} ${RECORD_JOINS}
      WHERE ar.id = $1 AND ec.legal_entity_id = $2`,
    [attendanceRecordId, legalEntityId],
  )
  const row = rows[0]
  if (!row) {
    throw new Error(
      `classification runner: no attendance_record ${attendanceRecordId} in legal_entity ${legalEntityId}`,
    )
  }
  return row
}

/**
 * The EXACT scope × period slice a run processes (spec §2.9). The scope predicate is
 * mandatory; the trigger's own date window / exact dates / relation filters are ANDed
 * on top, so a roster edit reclassifies only the touched contract-dates and a holiday
 * change only the affected contracts' dates.
 */
async function loadScopeRecords(
  tx: Tx,
  legalEntityId: string,
  selection: RunSelection,
): Promise<AttendanceRow[]> {
  const { rows } = await tx.query<AttendanceRow>(
    `SELECT ${RECORD_COLUMNS} ${RECORD_JOINS}
      WHERE ec.legal_entity_id = $1
        AND to_char(ar.entry_date, 'YYYY-MM') = $2
        AND (
          ($3 = 'department' AND ar.department_id = $4)
          OR ($3 = 'site' AND ar.site_id = $4)
          OR ($3 = 'person' AND ar.person_id = $4)
          OR ($3 = 'contract' AND ar.employment_contract_id = $4)
          OR ($3 = 'record' AND ar.id = $4)
          OR ($3 = 'legal_entity')
        )
        AND ($5::date IS NULL OR ar.entry_date >= $5::date)
        AND ($6::date IS NULL OR ar.entry_date <= $6::date)
        AND ($7::date[] IS NULL OR ar.entry_date = ANY($7::date[]))
        AND ($8::text[] IS NULL OR ar.employment_contract_id = ANY($8::text[]))
        AND ($9::text IS NULL OR ec.work_package_id = $9)
        AND (
          $10::text IS NULL
          OR EXISTS (
            SELECT 1
              FROM site s2
              JOIN commercial_contract cc ON cc.client_id = s2.client_id
             WHERE s2.id = ec.site_id AND cc.id = $10
               AND s2.legal_entity_id = $1 AND cc.legal_entity_id = $1
          )
        )
        AND (
          $11::text IS NULL
          OR EXISTS (
            SELECT 1
              FROM holiday h
              JOIN holiday_calendar hc ON hc.id = h.calendar_id
             WHERE h.calendar_id = $11::text AND h.date = ar.entry_date
               AND hc.legal_entity_id = $1
          )
        )
      ORDER BY ar.entry_date, ar.employment_contract_id, ar.id`,
    [
      legalEntityId,
      selection.period,
      selection.scopeKind,
      selection.scopeRef,
      selection.fromDate ?? null,
      selection.toDate ?? null,
      selection.dates === undefined ? null : [...selection.dates],
      selection.contractIds === undefined ? null : [...selection.contractIds],
      selection.workPackageId ?? null,
      selection.commercialContractId ?? null,
      selection.holidayCalendarId ?? null,
    ],
  )
  return rows
}

/**
 * The record's date has no governing system rule set (spec §2.9, PD-351). A TYPED error lets the
 * attendance write hook distinguish «no set ⇒ this runner has not opened a run ⇒ commit the
 * write and classify nothing» from a genuine defect. A queued request can separately preserve
 * that failure in a failed audit run with no `rule_set_id`; running and complete runs still
 * require one. `POST /classification/run` does not catch it — as a plain `Error` it already
 * answered 500, and it still does.
 */
export class NoActiveRuleSetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NoActiveRuleSetError'
  }
}

/** Read once in the run's setup transaction; the same value is hashed and persisted. */
async function readClassifierVersion(tx: Tx): Promise<number> {
  const { rows } = await tx.query<{ version: number }>(
    'SELECT public.classifier_version() AS version',
  )
  const version = rows[0]?.version
  if (version === undefined || !Number.isSafeInteger(version) || version < 0) {
    throw new Error(`classification runner: invalid classifier version ${String(version)}`)
  }
  return version
}

/**
 * The date a run resolves its rule set as of (P4-FIX-12b). A trigger that names an exact
 * window resolves against the set EFFECTIVE ON THE WINDOW'S START, not the period's first
 * day: a rule set activated on the 16th is effective from the 16th (activation.service.ts
 * stamps `effective_from = today()`), and the whole-population run it opens for the current
 * month must resolve the set that IS effective on the window it classifies. For every
 * existing trigger the window sits inside one governing set, so `fromDate` and `${period}-01`
 * name the same set; a `fromDate` carried by a rule-activation window is the only date that
 * resolves at all. The runner already clips the records to `fromDate`/`toDate`
 * (`loadScopeRecords`), so the window and the rule set agree.
 */
function ruleSetDate(selection: RunSelection): string {
  return selection.fromDate ?? `${selection.period}-01`
}

/**
 * The system set that GOVERNS `date` (spec §2.9, PD-351). The window is the law and the
 * status is the lifecycle (PRD AD-2; phase-0 spec §1.2): a `superseded` set still governs
 * the closed window it left behind, so a record dated before the currently active set's
 * `effective_from` resolves the predecessor that was in force — the defect Q-P4-2
 * (16 Sep 2026 handoff) named. `NoActiveRuleSetError` is kept for a date NO window covers
 * (before the first activation), which is the truthful answer, not a defect.
 */
async function resolveActiveRuleSet(
  tx: Tx,
  legalEntityId: string,
  date: string,
): Promise<{ id: string }> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM rule_set
      WHERE legal_entity_id = $1 AND kind = 'system' AND status IN ('active', 'superseded')
        AND effective_from <= $2::date AND (effective_to IS NULL OR $2::date < effective_to)
      LIMIT 1`,
    [legalEntityId, date],
  )
  const row = rows[0]
  if (!row) {
    throw new NoActiveRuleSetError(
      `classification runner: no system rule set governs legal_entity ${legalEntityId} on ${date} ` +
        '— classification cannot resolve a rule set or reference one (spec §2.9)',
    )
  }
  return row
}

/**
 * Validates a payroll's explicit `rule_snapshot_id` (spec §2.9): the exact `rule_set` must
 * belong to the CALLER's legal entity, be `kind = 'system'`, and be a usable immutable
 * snapshot — `active` or `superseded`, never a draft, dry-run-ready, retired or
 * site-profile set. PD-562: this id is stamped on the run row for provenance (the
 * decision-date period-level set payroll requested); each record's own classification
 * still resolves per its `entry_date` (`createCachedLiveResolver()`, PD-351), not from
 * this snapshot.
 */
async function validateRuleSnapshot(
  tx: Tx,
  legalEntityId: string,
  ruleSnapshotId: string,
): Promise<{ id: string }> {
  if (typeof ruleSnapshotId !== 'string' || ruleSnapshotId.length === 0) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'معرّف لقطة القواعد مطلوب',
      messageEn: 'rule_snapshot_id must be a nonempty rule set id',
      details: { legal_entity_id: legalEntityId },
    })
  }
  const { rows } = await tx.query<{ id: string; kind: string; status: string }>(
    `SELECT id, kind, status FROM rule_set WHERE id = $1 AND legal_entity_id = $2`,
    [ruleSnapshotId, legalEntityId],
  )
  const row = rows[0]
  if (!row) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'لقطة القواعد غير موجودة في الكيان القانوني نفسه',
      messageEn:
        `rule_set ${ruleSnapshotId} does not exist in legal_entity ${legalEntityId} — a payroll ` +
        'run may only snapshot its own entity’s rules (spec §2.9)',
      details: { rule_snapshot_id: ruleSnapshotId, legal_entity_id: legalEntityId },
    })
  }
  if (row.kind !== 'system') {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'لقطة القواعد يجب أن تكون من نوع النظام',
      messageEn:
        `rule_set ${ruleSnapshotId} is kind '${row.kind}', not 'system' — a site profile is ` +
        'configuration, not a payroll snapshot (spec §2.9)',
      details: { rule_snapshot_id: ruleSnapshotId, kind: row.kind },
    })
  }
  if (row.status !== 'active' && row.status !== 'superseded') {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'لقطة القواعد يجب أن تكون فعّالة أو مستبدلة',
      messageEn:
        `rule_set ${ruleSnapshotId} is '${row.status}' — a payroll snapshot must be an ` +
        'activated, immutable rule set (active or superseded), spec §2.9',
      details: { rule_snapshot_id: ruleSnapshotId, status: row.status },
    })
  }
  return { id: row.id }
}

type InsertRunInput = {
  runId: string
  legalEntityId: string
  triggerKind: ClassificationRunTriggerKind
  scopeKind: ClassificationRunScopeKind
  scopeRef: string
  period: string
  ruleSetId: string
  actorId: string
  classificationRequestId?: string | null
  /** Exact contracts included by a subset batch; null means the full declared scope. */
  selectionContractIds?: readonly string[]
}

async function insertRun(tx: Tx, input: InsertRunInput): Promise<{ startedAt: string }> {
  const { rows } = await tx.query<{ started_at: string }>(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, triggered_by, status,
        rule_set_id, classification_request_id, selection_contract_ids)
     VALUES ($1, $2, $3, $4, $5, $6, NULLIF($7, ''), 'running', $8, $9, $10)
     RETURNING started_at::text AS started_at`,
    [
      input.runId,
      input.legalEntityId,
      input.scopeKind,
      input.scopeRef,
      input.period,
      input.triggerKind,
      // `triggered_by` is nullable by design (0402), and an empty actor is stored as that
      // absence rather than as a name nobody can look up. Every HTTP writer passes a real
      // actor; a hook-originated run with no session is attributed to the reserved `system`
      // actor by its drain (`roster-refresh-drain.ts`), so in practice the NULL is reserved
      // for a caller that deliberately passes ''.
      input.actorId,
      input.ruleSetId,
      input.classificationRequestId ?? null,
      input.selectionContractIds === undefined ? null : [...input.selectionContractIds],
    ],
  )
  const row = rows[0]
  if (!row) throw new Error(`classification run ${input.runId} was not inserted`)
  return { startedAt: row.started_at }
}

async function finishRun(
  tx: Tx,
  runId: string,
  counters: RunCounters,
  halts: unknown[],
  options: { reconcileCoverage?: boolean } = {},
): Promise<void> {
  await tx.query(
    `UPDATE classification_run
        SET status = 'complete', finished_at = now(), record_count = $2, changed_count = $3,
            unchanged_count = $4, halted_count = $5, halts = $6::jsonb,
            queue_items_opened = $7, queue_items_closed = $8, locked_skipped = $9,
            client_final_skipped = $10
      WHERE id = $1`,
    [
      runId,
      counters.recordCount,
      counters.changedCount,
      counters.unchangedCount,
      counters.haltedCount,
      JSON.stringify(halts),
      counters.queueOpened,
      counters.queueClosed,
      counters.lockedSkipped,
      counters.clientFinalSkipped,
    ],
  )
  if (options.reconcileCoverage === false) return

  const { rows: runRows } = await tx.query<{
    legal_entity_id: string
    scope_kind: ClassificationRunScopeKind
    scope_ref: string
    period: string
  }>(
    `SELECT legal_entity_id, scope_kind, scope_ref, period
       FROM classification_run WHERE id = $1`,
    [runId],
  )
  const run = runRows[0]
  if (!run) throw new Error(`classification finish: run ${runId} disappeared`)
  const { rows: departments } = await tx.query<{ department_id: string }>(
    `WITH run AS (
       SELECT legal_entity_id, scope_kind, scope_ref, period
         FROM classification_run WHERE id = $1
     ), touched AS (
       SELECT run.scope_ref AS department_id
         FROM run WHERE run.scope_kind = 'department'
       UNION
       SELECT ec.department_id
         FROM run JOIN employment_contract ec
           ON run.scope_kind = 'contract' AND ec.id = run.scope_ref
          AND ec.legal_entity_id = run.legal_entity_id
       UNION
       SELECT ec.department_id
         FROM run
         JOIN attendance_record ar
           ON ar.entry_date >= (run.period || '-01')::date
          AND ar.entry_date < ((run.period || '-01')::date + INTERVAL '1 month')
          AND ((run.scope_kind = 'legal_entity' AND run.scope_ref = run.legal_entity_id)
            OR (run.scope_kind = 'department' AND ar.department_id = run.scope_ref)
            OR (run.scope_kind = 'site' AND ar.site_id = run.scope_ref)
            OR (run.scope_kind = 'person' AND ar.person_id = run.scope_ref)
            OR (run.scope_kind = 'contract' AND ar.employment_contract_id = run.scope_ref)
            OR (run.scope_kind = 'record' AND ar.id = run.scope_ref))
         JOIN employment_contract ec
           ON ec.id = ar.employment_contract_id AND ec.legal_entity_id = run.legal_entity_id
     )
     SELECT DISTINCT touched.department_id
       FROM touched
       JOIN classification_run cr ON cr.id = $1
       JOIN department d ON d.id = touched.department_id
        AND d.legal_entity_id = cr.legal_entity_id
      WHERE touched.department_id IS NOT NULL
      ORDER BY touched.department_id`,
    [runId],
  )
  const ctx: WriteContext & { legalEntityId: string } = {
    actorId: 'system',
    actorRole: '',
    realm: 'staff',
    requestId: ulid(),
    legalEntityId: run.legal_entity_id,
  }
  for (const { department_id: departmentId } of departments) {
    await reconcileClassificationCoverage(
      { legalEntityId: run.legal_entity_id, departmentId, period: run.period },
      ctx,
    )
  }
}

async function failRun(tx: Tx, runId: string, error: unknown): Promise<void> {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 4000)
  await tx.query(
    `UPDATE classification_run
        SET status = 'failed', finished_at = now(), error = $2
      WHERE id = $1`,
    [runId, message],
  )
}

/**
 * P4-T13 — the whole run's per-record reads, in a fixed number of set-oriented queries
 * instead of ~4 per record. The answers are byte-for-byte what the per-record `rosterDay`
 * / `loadRosterSource` / `legalEntityCodeById` calls return, so `DayInput` and
 * `rosterSource` are unchanged. The idempotency hash additionally includes the current
 * punch-pair interval list, which the former earliest-in/latest-out envelope omitted:
 *
 *   - `rosterDays` is the SAME `rostering_day()` the single-record path calls, over all the
 *     run's contracts × its date window (the function computes a month per call anyway, so
 *     the batch is strictly less work);
 *   - `transition_day_override` is read FIRST and wins the source identity, exactly as
 *     `loadRosterSource` does, then the covering `pattern_assignment` supplies the
 *     `${roster_pattern_id}@${date}` identity;
 *   - the legal-entity code is read once (every scoped record shares the run's entity).
 */
async function loadRunInputs(
  tx: Tx,
  legalEntityId: string,
  records: readonly AttendanceRow[],
): Promise<RunPreload> {
  const contracts = [...new Set(records.map((record) => record.employment_contract_id))].toSorted()
  let from = records[0]!.entry_date
  let to = records[0]!.entry_date
  for (const record of records) {
    if (record.entry_date < from) from = record.entry_date
    if (record.entry_date > to) to = record.entry_date
  }

  const roster = new Map<string, RosterDay | null>()
  const rosterSource = new Map<string, RosterSourceRefShape | null>()
  for (const record of records) {
    const key = runKey(record.employment_contract_id, record.entry_date)
    roster.set(key, null)
    rosterSource.set(key, null)
  }

  // 0735: a cycle-backed assignment's days are cached on demand — the run's own window is
  // filled from the cycle before it is read, so no uncached date reads as «no roster».
  await ensureCycleCoverage(tx, { contractIds: contracts, from, to: addDays(to, 1) })

  // One day past the window: a crossing on the last entry date reads the day it lands on
  // (E2E-004), and `rosterWindow` answers that read for every record.
  const rosterRows = await rosterDays(contracts, from, addDays(to, 1), 'payroll', tx)
  const rosterWindow = new Map<string, RosterDay>()
  for (const day of rosterRows) {
    const key = runKey(day.employment_contract_id, day.date)
    rosterWindow.set(key, day)
    if (roster.has(key)) roster.set(key, day)
  }

  const overrides = await tx.query<{ employment_contract_id: string; date: string; id: string }>(
    `SELECT employment_contract_id, to_char(date, 'YYYY-MM-DD') AS date, id
       FROM transition_day_override
      WHERE employment_contract_id = ANY($1::text[])
        AND date >= $2::date AND date <= $3::date`,
    [contracts, from, to],
  )
  for (const row of overrides.rows) {
    const key = runKey(row.employment_contract_id, row.date)
    if (rosterSource.has(key)) {
      rosterSource.set(key, { kind: 'transition_day_override', id: row.id })
    }
  }

  const patterns = await tx.query<{
    employment_contract_id: string
    date: string
    roster_pattern_id: string
  }>(
    `SELECT pa.employment_contract_id, to_char(pd.date, 'YYYY-MM-DD') AS date, pa.roster_pattern_id
       FROM pattern_assignment pa
       JOIN pattern_day pd ON pd.roster_pattern_id = pa.roster_pattern_id
      WHERE pa.employment_contract_id = ANY($1::text[])
        AND pd.date >= $2::date AND pd.date <= $3::date
        AND pa.valid_from <= pd.date
        AND (pa.valid_to IS NULL OR pd.date < pa.valid_to)`,
    [contracts, from, to],
  )
  for (const row of patterns.rows) {
    const key = runKey(row.employment_contract_id, row.date)
    if (rosterSource.get(key) === null) {
      rosterSource.set(key, { kind: 'pattern_day', id: `${row.roster_pattern_id}@${row.date}` })
    }
  }

  const legalEntityCode = await legalEntityCodeById(tx, legalEntityId)
  const subjects = await recordSubjects(
    tx,
    records.map((record) => record.id),
  )
  return { roster, rosterWindow, rosterSource, legalEntityCode, subjects }
}

async function loadRosterSource(
  tx: Tx,
  contractId: string,
  date: string,
): Promise<RosterSourceRefShape | null> {
  const override = await tx.query<{ id: string }>(
    `SELECT id FROM transition_day_override
      WHERE employment_contract_id = $1 AND date = $2::date
      LIMIT 1`,
    [contractId, date],
  )
  if (override.rows[0]) {
    return { kind: 'transition_day_override', id: override.rows[0].id }
  }
  const pattern = await tx.query<{ roster_pattern_id: string }>(
    `SELECT pa.roster_pattern_id
       FROM pattern_assignment pa
       JOIN pattern_day pd ON pd.roster_pattern_id = pa.roster_pattern_id AND pd.date = $2::date
      WHERE pa.employment_contract_id = $1
        AND pa.valid_from <= $2::date
        AND (pa.valid_to IS NULL OR $2::date < pa.valid_to)
      LIMIT 1`,
    [contractId, date],
  )
  const row = pattern.rows[0]
  if (!row) return null
  // `pattern_day` has no surrogate key (its PK is `(roster_pattern_id, date)`); the
  // trace's source ref names the pattern and the day it covered.
  return { kind: 'pattern_day', id: `${row.roster_pattern_id}@${date}` }
}

async function currentDecisionId(
  tx: Tx,
  attendanceRecordId: string,
): Promise<{ id: string; chosen_source: MidnightSplitSource } | null> {
  const { rows } = await tx.query<{ id: string; chosen_source: MidnightSplitSource }>(
    `SELECT d.id, d.chosen_source
       FROM midnight_ph_decision d
       JOIN day_classification dc ON dc.id = d.day_classification_id
      WHERE dc.attendance_record_id = $1 AND d.superseded_at IS NULL
      LIMIT 1`,
    [attendanceRecordId],
  )
  return rows[0] ?? null
}

async function lockDayRow(
  tx: Tx,
  legalEntityId: string,
  attendanceRecordId: string,
): Promise<DayRow | null> {
  const { rows } = await tx.query<DayRow>(
    `SELECT ${DAY_COLUMNS} FROM day_classification
      WHERE attendance_record_id = $1 AND legal_entity_id = $2
      FOR UPDATE`,
    [attendanceRecordId, legalEntityId],
  )
  return rows[0] ?? null
}

/**
 * P4-T13 — the batch form of `lockDayRow`: every existing `day_classification` row the run
 * will touch, locked in one statement and keyed by `attendance_record_id` (the row is
 * unique on that column). Absent records simply have no row yet.
 */
async function lockDayRows(
  tx: Tx,
  legalEntityId: string,
  attendanceRecordIds: readonly string[],
): Promise<Map<string, DayRow>> {
  if (attendanceRecordIds.length === 0) return new Map()
  const { rows } = await tx.query<DayRow>(
    `SELECT ${DAY_COLUMNS} FROM day_classification
      WHERE attendance_record_id = ANY($1::text[]) AND legal_entity_id = $2
      ORDER BY id
      FOR UPDATE`,
    [attendanceRecordIds, legalEntityId],
  )
  return new Map(rows.map((row) => [row.attendance_record_id, row]))
}

type BuildDayRowInput = {
  id: string
  legalEntityId: string
  record: AttendanceRow
  dayInput: Awaited<ReturnType<typeof buildDayInput>>
  finalBuckets: BucketDistribution
  authorisation: AuthorisationSplitShape
  sourceParams: { source: ClassificationSourceKey }
  standardDayApplied: boolean
  midnight: { applied: boolean; source: MidnightSplitSource; decisionId: string | null }
  ruleSetId: string
  ruleSetVersion: number
  classifierVersion: number
  multipliers: ResolvedMultipliers
  qualifiesAsWorkedDay: boolean
  inputHash: string
  runId: string
  traceId: string | null
}

function buildDayRow(input: BuildDayRowInput): DayClassificationRow {
  const { dayInput, finalBuckets, authorisation, record, midnight } = input
  return {
    id: input.id,
    legal_entity_id: input.legalEntityId,
    attendance_record_id: record.id,
    employment_contract_id: record.employment_contract_id,
    person_id: record.person_id,
    entry_date: record.entry_date,
    roster_seconds: dayInput.roster === null ? null : dayInput.roster.seconds,
    roster_day_kind: dayInput.roster === null ? 'unassigned' : dayInput.roster.kind,
    actual_seconds: dayInput.actualSeconds,
    basic_seconds: finalBuckets.basic,
    overtime_seconds: finalBuckets.overtime,
    rest_day_seconds: finalBuckets.restDay,
    holiday_seconds: finalBuckets.holiday,
    ph_allowance_seconds: finalBuckets.phAllowance,
    authorised_overtime_seconds: authorisation.authorisedSeconds,
    unauthorised_overtime_seconds: authorisation.unauthorisedSeconds,
    midnight_split_applied: midnight.applied,
    midnight_split_source: midnight.applied ? midnight.source : null,
    rule_set_id: input.ruleSetId,
    rule_set_version: input.ruleSetVersion,
    classifier_version: input.classifierVersion,
    trace_id: input.traceId,
    classification_source: input.sourceParams.source,
    standard_day_applied: input.standardDayApplied,
    qualifies_as_worked_day: input.qualifiesAsWorkedDay,
    resolved_multipliers: input.multipliers,
    midnight_decision_id: midnight.applied ? midnight.decisionId : null,
    input_hash: input.inputHash,
    computed_at: new Date().toISOString(),
    computed_by_run_id: input.runId,
  }
}

/** The JSON key shape `jsonb_to_recordset` decodes the day-row batch from. */
function dayRowPayload(row: DayClassificationRow): Record<string, unknown> {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    attendance_record_id: row.attendance_record_id,
    employment_contract_id: row.employment_contract_id,
    person_id: row.person_id,
    entry_date: row.entry_date,
    roster_seconds: row.roster_seconds,
    roster_day_kind: row.roster_day_kind,
    actual_seconds: row.actual_seconds,
    basic_seconds: row.basic_seconds,
    overtime_seconds: row.overtime_seconds,
    rest_day_seconds: row.rest_day_seconds,
    holiday_seconds: row.holiday_seconds,
    ph_allowance_seconds: row.ph_allowance_seconds,
    authorised_overtime_seconds: row.authorised_overtime_seconds,
    unauthorised_overtime_seconds: row.unauthorised_overtime_seconds,
    midnight_split_applied: row.midnight_split_applied,
    midnight_split_source: row.midnight_split_source,
    rule_set_id: row.rule_set_id,
    rule_set_version: row.rule_set_version,
    classifier_version: row.classifier_version,
    trace_id: row.trace_id,
    classification_source: row.classification_source,
    standard_day_applied: row.standard_day_applied,
    qualifies_as_worked_day: row.qualifies_as_worked_day,
    resolved_multipliers: row.resolved_multipliers,
    midnight_decision_id: row.midnight_decision_id,
    input_hash: row.input_hash,
    computed_by_run_id: row.computed_by_run_id,
  }
}

function mapDayRow(row: DayRow): DayClassificationRow {
  return dayClassificationRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    attendance_record_id: row.attendance_record_id,
    employment_contract_id: row.employment_contract_id,
    person_id: row.person_id,
    entry_date: row.entry_date,
    roster_seconds: row.roster_seconds,
    roster_day_kind: row.roster_day_kind,
    actual_seconds: row.actual_seconds,
    basic_seconds: row.basic_seconds,
    overtime_seconds: row.overtime_seconds,
    rest_day_seconds: row.rest_day_seconds,
    holiday_seconds: row.holiday_seconds,
    ph_allowance_seconds: row.ph_allowance_seconds,
    authorised_overtime_seconds: row.authorised_overtime_seconds,
    unauthorised_overtime_seconds: row.unauthorised_overtime_seconds,
    midnight_split_applied: row.midnight_split_applied,
    midnight_split_source: row.midnight_split_source,
    rule_set_id: row.rule_set_id,
    rule_set_version: row.rule_set_version,
    classifier_version: row.classifier_version,
    trace_id: row.trace_id,
    classification_source: row.classification_source,
    standard_day_applied: row.standard_day_applied,
    qualifies_as_worked_day: row.qualifies_as_worked_day,
    resolved_multipliers: row.resolved_multipliers,
    midnight_decision_id: row.midnight_decision_id,
    input_hash: row.input_hash,
    computed_at: row.computed_at.toISOString(),
    computed_by_run_id: row.computed_by_run_id,
  })
}
