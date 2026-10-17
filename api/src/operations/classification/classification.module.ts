import { Module } from '@nestjs/common'
import { ulid } from 'ulid'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { ruleSetActivationHooks } from '../../kernel/rules/index.js'
import { contractChangeHooks } from '../../kernel/identity/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { onCommit, type Tx } from '../../platform/db/tx.js'
import { today } from '../../platform/time.js'
import {
  attendanceRecordWriteHooks,
  classificationRequestHooks,
  enqueueClassificationRequestScopes,
  createPayableService,
  overtimeAuthorisationHooks,
} from '../attendance/index.js'
import type { ClassificationRequestScope } from '../attendance/ingestion/classification-requests.js'
import {
  REFRESH_CONSUMERS,
  holidayRecognitionHooks,
  registerRefreshDrainHook,
} from '../rostering/index.js'
import { ClassificationController } from './classification.controller.js'
import { registerClassificationQueueRechecks } from './queue-rechecks/index.js'
import {
  createClassificationRunnerPort,
  createClassificationRunsQueryService,
  createClassificationTriggerDispatcher,
} from './index.js'
import { drainClassificationRefresh } from './roster-refresh-drain.js'
import { drainContractChange } from './contract-change-drain.js'
import {
  scheduleClassificationRequestDrain,
  startClassificationRequestDrain,
} from './request-drain.js'
import { publishClassificationRunEvent } from './run-events.js'
import { NoActiveRuleSetError, isLockedPeriodError, isSubjectHalt } from './runner.js'
import { tryLockClassificationPeople } from './subject-lock.js'

/**
 * P4-T10 — the classification HTTP surface (`operations/classification`).
 *
 * A lane-owned Nest module, the phase-3 pattern: the orchestrator registers this module
 * in `AppModule` once, and the lane owns everything inside it. No providers: the
 * controller builds its services per request (see the controller's own header).
 *
 * P4-FIX-12a — AT BOOT, ONCE PER PROCESS, this module registers the attendance write
 * subscription. `operations/attendance` runs `attendanceRecordWriteHooks` inside each of its
 * write transactions; the consumer here dispatches one `attendance_change` trigger per
 * record through `createClassificationTriggerDispatcher()`, which joins the caller's
 * transaction — so the write and its classification commit together (spec §2.9). The
 * direction is classification → attendance (the allowed one): nothing under
 * `operations/attendance` imports this module.
 *
 * PD-542 — device imports finish their own stations and enqueue durable
 * `classification_request` rows from attendance. This module consumes that separate
 * post-commit hook and schedules the table drainer outside the import request; a boot and
 * interval sweep also recover pending or crashed work. No classification function is called
 * synchronously from `operations/attendance`.
 *
 * F3 — the SAME boot hook, on the other side of the activation transaction. The kernel
 * declares `ruleSetActivationHooks` and the consumer here enqueues one request per affected
 * live department-month (or department-less contract-month). The active rule change and its
 * durable work commit together; the request drainer later re-pays and classifies that scope.
 * Proposed and closed months are reported as skipped. The direction stays operations →
 * kernel: the kernel never imports this module.
 *
 * `AttendanceGridModule`'s registration of the out-of-roster drain is the precedent
 * (PD-335): the registry is keyed by consumer name, so the second `AppModule` construction
 * `createTestApp()` performs per spec file REPLACES this consumer rather than duplicating it.
 */
@Module({
  controllers: [ClassificationController],
})
export class ClassificationModule {
  constructor() {
    registerClassificationQueueRechecks()
    classificationRequestHooks.register('classification', async (_event) => {
      scheduleClassificationRequestDrain()
    })
    startClassificationRequestDrain()

    attendanceRecordWriteHooks.register('classification', async (event) => {
      const dispatcher = createClassificationTriggerDispatcher()
      // The writer's own legal entity travels on the event and is bound onto the ctx the
      // runner reads it from: an offline replay's `WriteContext` carries no entity, and
      // resolving the default entity would make the runner fail to find the row it was just
      // handed (P4-FIX-12a).
      const ctx = { ...event.ctx, legalEntityId: event.legalEntityId }
      const { rows: affected } = await event.tx.query<{
        person_id: string
        department_id: string | null
        employment_contract_id: string
        period: string
        period_status: 'open' | 'reopened' | 'proposed' | 'closed' | null
      }>(
        `SELECT DISTINCT ar.person_id, ar.department_id, ar.employment_contract_id,
                to_char(ar.entry_date, 'YYYY-MM') AS period,
                (SELECT ap.status
                   FROM accounting_period ap
                  WHERE ap.legal_entity_id = ar.legal_entity_id
                    AND ap.year_month = to_char(ar.entry_date, 'YYYY-MM')
                    AND ap.department_id = ANY(ARRAY[ar.department_id, ec.department_id]::text[])
                  ORDER BY (ap.department_id = ar.department_id) DESC
                  LIMIT 1) AS period_status
           FROM attendance_record ar
           JOIN employment_contract ec ON ec.id = ar.employment_contract_id
          WHERE ar.legal_entity_id = $1 AND ar.id = ANY($2::text[])
          ORDER BY ar.person_id, period, ar.department_id NULLS LAST`,
        [event.legalEntityId, [...event.attendanceRecordIds]],
      )
      const canClassifySynchronously = await tryLockClassificationPeople(
        event.tx,
        event.legalEntityId,
        affected.map((row) => row.person_id),
      )
      if (!canClassifySynchronously) {
        const scopes = new Map<string, ClassificationRequestScope>()
        for (const row of affected) {
          if (row.period_status === 'proposed' || row.period_status === 'closed') continue
          const scopeKind = row.department_id === null ? 'contract' : 'department'
          const scopeRef = row.department_id ?? row.employment_contract_id
          const key = `${scopeKind}|${scopeRef}|${row.period}`
          scopes.set(key, { scopeKind, scopeRef, period: row.period })
        }
        if (scopes.size > 0) {
          const { rows: actorRows } = await event.tx.query<{ id: string }>(
            'SELECT id FROM user_account WHERE id = $1',
            [event.ctx.actorId],
          )
          await enqueueClassificationRequestScopes(event.tx, [...scopes.values()], {
            sourceKind: 'manual',
            sourceRef: event.ctx.requestId,
            actorId: actorRows[0]?.id ?? null,
            legalEntityId: event.legalEntityId,
          })
          onCommit(event.tx, () => classificationRequestHooks.run({ legalEntityId: event.legalEntityId }))
        }
      } else {
        for (const attendanceRecordId of event.attendanceRecordIds) {
          try {
            await dispatcher.dispatch({ kind: 'attendance_change', attendanceRecordId }, ctx)
          } catch (error) {
            // The three «classification never refuses the write» rules (spec §2.9,
            // P4-FIX-12a). `NoActiveRuleSetError` is raised before this synchronous runner opens
            // a run; this writer catches it without claiming persisted run evidence. A queued
            // request records the failure on both `classification_request` and a linked failed
            // run (whose `rule_set_id` may be NULL). The other skips are run-row facts: subject
            // halts live in `halts`, and a locked contract-day lives in `locked_skipped`.
            // Any OTHER error is a genuine defect and must fail the write.
            if (
              error instanceof NoActiveRuleSetError ||
              isSubjectHalt(error) ||
              isLockedPeriodError(error)
            ) {
              continue
            }
            throw error
          }
        }
      }
    })

    // F3 — real activation only queues durable department-month work. The explicit preview
    // branch below retains the older synchronous behaviour inside its rolled-back tx.
    ruleSetActivationHooks.register('classification', async (event) => {
      if (event.mode === 'enqueue') {
        const { rows: candidateScopes } = await event.tx.query<{
          scope_kind: 'department' | 'contract'
          scope_ref: string
          period: string
          period_status: 'open' | 'reopened' | 'proposed' | 'closed' | null
        }>(
          `SELECT DISTINCT
                  CASE WHEN ar.department_id IS NULL THEN 'contract' ELSE 'department' END AS scope_kind,
                  COALESCE(ar.department_id, ar.employment_contract_id) AS scope_ref,
                  to_char(ar.entry_date, 'YYYY-MM') AS period,
                  ap.status AS period_status
             FROM attendance_record ar
             JOIN employment_contract ec ON ec.id = ar.employment_contract_id
             LEFT JOIN accounting_period ap
              ON ap.legal_entity_id = ec.legal_entity_id
              AND ap.department_id IS NOT DISTINCT FROM ec.department_id
              AND ap.year_month = to_char(ar.entry_date, 'YYYY-MM')
            WHERE ar.legal_entity_id = $1
              AND ar.entry_date >= $2::date
              AND to_char(ar.entry_date, 'YYYY-MM') <= $3
            ORDER BY period, scope_kind, scope_ref`,
          [event.legalEntityId, event.effectiveFrom, today().slice(0, 7)],
        )
        const proposedPeriodsSkipped = candidateScopes.filter(
          (scope) => scope.period_status === 'proposed',
        ).length
        const closedPeriodsSkipped = candidateScopes.filter(
          (scope) => scope.period_status === 'closed',
        ).length
        const liveScopes = candidateScopes
          .filter((scope) => scope.period_status !== 'proposed' && scope.period_status !== 'closed')
          .map(({ scope_kind, scope_ref, period }) => ({ scopeKind: scope_kind, scopeRef: scope_ref, period }))
        const { rows: activatorRows } = await event.tx.query<{ id: string }>(
          'SELECT id FROM user_account WHERE id = $1',
          [event.activatedBy],
        )
        const enqueued = await enqueueClassificationRequestScopes(event.tx, liveScopes, {
          sourceKind: 'rule_activation',
          sourceRef: event.ruleSetId,
          // Production activation always names an account. Seed/bootstrap callers can
          // use a system label without a user row; keep those durable requests unattributed
          // rather than violating the request's actor FK.
          actorId: activatorRows[0]?.id ?? null,
          legalEntityId: event.legalEntityId,
        })
        if (enqueued.length > 0) onCommit(event.tx, scheduleClassificationRequestDrain)
        return {
          mode: 'enqueue',
          queuedScopes: enqueued.map(({ scope, requestId }) => ({
            requestId,
            scopeKind: scope.scopeKind,
            scopeRef: scope.scopeRef,
            period: scope.period,
          })),
          reprocessing: {
            departmentMonthsQueued: enqueued.filter(({ scope }) => scope.scopeKind === 'department').length,
            contractMonthsQueued: enqueued.filter(({ scope }) => scope.scopeKind === 'contract').length,
            proposedPeriodsSkipped,
            closedPeriodsSkipped,
          },
        }
      }

      const realm = event.realm ?? 'staff'
      // The same shape `run.job.ts` builds from a payload: the hook has no session, so the
      // activator named on the event is the accountable actor (`triggered_by`, audit actor).
      const ctx: WriteContext & { legalEntityId: string } = {
        actorId: event.activatedBy,
        actorRole: '',
        realm,
        requestId: ulid(),
        legalEntityId: event.legalEntityId,
      }
      const runner = createClassificationRunnerPort()
      const runsQuery = createClassificationRunsQueryService()
      // The scope context the run read is scoped by (kernel/iam `scoped()`), built from the
      // activation's own entity — the hook has no request principal to inherit.
      const scope: ScopeContext = {
        principal: {
          userAccountId: event.activatedBy,
          realm,
          roles: [],
          permissions: [],
          legalEntityId: event.legalEntityId,
        },
        scopes: [{ kind: 'legal_entity', ref: event.legalEntityId }],
        asOf: event.effectiveFrom,
      }

      const runIds: string[] = []
      // PD-563 (RE-011/UX-003) — the payable layer (rounding, grace) is never re-invoked
      // by reclassification; recompute it FIRST, per record, per period, so classification
      // (below) reads the recomputed payable seconds — same order the import pipeline
      // already uses (`attributeAndPay`: pay, then classify).
      let recordsRepaid = 0
      let clientFinalDaysSkipped = 0
      let recordsReclassified = 0
      const openPeriodsTouched = new Set<string>()
      const closedPeriodsSkipped = new Set<string>()
      const proposedPeriodsSkipped = new Set<string>()
      for (const period of await activationPeriods(
        event.tx,
        event.legalEntityId,
        event.effectiveFrom,
      )) {
        const fromDate = periodStartAtOrAfter(period, event.effectiveFrom)
        const repay = await repayOpenRecords(event.tx, event.legalEntityId, fromDate, period)
        recordsRepaid += repay.recordsRepaid
        clientFinalDaysSkipped += repay.clientFinalDaysSkipped
        for (const key of repay.openPeriods) openPeriodsTouched.add(key)
        for (const key of repay.closedPeriods) closedPeriodsSkipped.add(key)
        for (const key of repay.proposedPeriods) proposedPeriodsSkipped.add(key)

        publishClassificationRunEvent({
          phase: 'started',
          scopeKind: 'legal_entity',
          scopeRef: event.legalEntityId,
          period,
        })
        const { run_id } = await runner.runWithTrigger(
          'rule_activation',
          { scopeKind: 'legal_entity', scopeRef: event.legalEntityId, period, fromDate },
          ctx,
        )
        // Read the persisted run row on the activation's own connection (summary.query.ts
        // joins the ambient transaction) and publish the SAME payload shape the controller
        // does, so the two producers cannot drift.
        const summary = await runsQuery.get(scope, run_id)
        recordsReclassified += summary.changed_count
        publishClassificationRunEvent({ phase: 'completed', runId: run_id, summary })
        runIds.push(run_id)
      }
      return {
        mode: 'preview',
        runIds,
        reprocessing: {
          recordsRepaid,
          clientFinalDaysSkipped,
          recordsReclassified,
          openPeriodsAffected: openPeriodsTouched.size,
          closedPeriodsSkipped: closedPeriodsSkipped.size,
          proposedPeriodsSkipped: proposedPeriodsSkipped.size,
        },
      }
    })

    // P4-FIX-12c — the roster refresh queue's THIRD consumer (spec §2.9, PD-335, 0405).
    // A roster write (assignment, transition-day override, flip, holiday conversion, special
    // period, generator) dirties the same (contract, period) pairs the projection and
    // `out_of_roster` read; `drainRefreshQueue` runs this hook on the writer's own
    // transaction, so the write and its classification runs commit together, and the writing
    // actor reaches `triggered_by` through the queue's new `ctx` parameter.
    registerRefreshDrainHook(REFRESH_CONSUMERS.classification, drainClassificationRefresh)
    contractChangeHooks.register('classification', drainContractChange)

    // P4-FIX-12c — the holiday recognition subscription (spec §2.9, PD-349). A recognition
    // edit writes no `pattern_day`, so it never reaches the queue. PD-621 also needs
    // confirmation/archive to reclassify rest covers: they leave `pattern_day` untouched.
    // A named commercial contract narrows recognition; absent ids mean the whole date.
    holidayRecognitionHooks.register('classification', async (event) => {
      const dispatcher = createClassificationTriggerDispatcher()
      const ctx = { ...event.ctx, legalEntityId: event.legalEntityId }
      const triggers = event.commercialContractIds === undefined
        ? [{ kind: 'holiday_change' as const, scope: 'date' as const, dates: [event.date] }]
        : event.commercialContractIds.map((commercialContractId) => ({
            kind: 'holiday_change' as const, scope: 'recognition' as const,
            commercialContractId, date: event.date,
          }))
      for (const trigger of triggers) {
        try {
          await dispatcher.dispatch(trigger, ctx)
        } catch (error) {
          if (isClassificationSkip(error)) continue
          throw error
        }
      }
    })

    // P4-FIX-12c — the overtime authorisation subscription (spec §2.9). `overtime_authorization`
    // is not an enqueue table and its scope × range is finer than (contract, period), so
    // `create`/`revoke` run this registry inside their own transaction. `triggers.ts` maps the
    // real `OtScopeKind` and opens one `authorisation_change` run per month the window spans;
    // a create authorises the covered overtime (resolving its queue item) and a revoke moves
    // the split back.
    overtimeAuthorisationHooks.register('classification', async (event) => {
      const dispatcher = createClassificationTriggerDispatcher()
      const ctx = { ...event.ctx, legalEntityId: event.legalEntityId }
      try {
        await dispatcher.dispatch(
          {
            kind: 'authorisation_change',
            authorisationId: event.authorisationId,
            scope: event.scope,
            fromDate: event.fromDate,
            toDate: event.toDate,
          },
          ctx,
        )
      } catch (error) {
        if (isClassificationSkip(error)) return
        throw error
      }
    })
  }
}

/**
 * The three «classification never refuses the write» outcomes (spec §2.9, P4-FIX-12a/b/c):
 * no effective rule set, a subject halt, a locked contract-day. The runner persists each on
 * the run row (or opens none where a run cannot exist) and never expects the writer to fail;
 * any OTHER error is a genuine defect and propagates.
 */
function isClassificationSkip(error: unknown): boolean {
  return (
    error instanceof NoActiveRuleSetError || isSubjectHalt(error) || isLockedPeriodError(error)
  )
}

/**
 * The `YYYY-MM` periods a preview activation must run (spec §2.9, gate §3 item 8):
 * every month from the newly activated set's `effective_from` month through the CURRENT
 * business month (`today()`, Asia/Amman) that has at least one `attendance_record` in the
 * entity. The `entry_date >= effective_from` floor both starts the range and excludes an
 * earlier month's records — a period with no records opens no run at all.
 */
async function activationPeriods(
  tx: Tx,
  legalEntityId: string,
  effectiveFrom: string,
): Promise<string[]> {
  const { rows } = await tx.query<{ period: string }>(
    `SELECT DISTINCT to_char(entry_date, 'YYYY-MM') AS period
       FROM attendance_record
      WHERE legal_entity_id = $1
        AND entry_date >= $2::date
        AND to_char(entry_date, 'YYYY-MM') <= $3
      ORDER BY 1`,
    [legalEntityId, effectiveFrom, today().slice(0, 7)],
  )
  return rows.map((row) => row.period)
}

/**
 * The later of a period's first day and the set's `effective_from` — the start of the run
 * window for that period. A set activated on the 16th is effective from the 16th, so the
 * current month's run must start there: the runner resolves the effective set at this date
 * (`ruleSetDate`) and clips the records to it (`loadScopeRecords`). ISO dates compare
 * lexicographically.
 */
function periodStartAtOrAfter(period: string, effectiveFrom: string): string {
  const first = `${period}-01`
  return first >= effectiveFrom ? first : effectiveFrom
}

/** One consumer-local period's re-pay result — see `repayOpenRecords`. */
type RepayResult = {
  recordsRepaid: number
  clientFinalDaysSkipped: number
  /** `${department_id}|${year_month}` keys this call actually recomputed (open). */
  openPeriods: ReadonlySet<string>
  /** `${department_id}|${year_month}` keys this call refused to touch (frozen). */
  closedPeriods: ReadonlySet<string>
  proposedPeriods: ReadonlySet<string>
}

/**
 * PD-563 (26 Sep 2026, RE-011) — recomputes `attendance_record.payable_seconds`
 * (`payable.service.ts`'s rounding/grace, resolved per record by ITS OWN `entry_date`,
 * PD-351) for every record this activation's window reaches, in THIS SAME transaction —
 * the step neither this hook nor payroll's `runInTransaction` ever performed before,
 * which is why an activated `rounding`/`grace_policy` change had no effect on
 * already-imported attendance (RE-011) until an operator separately reran T-5's
 * import-batch action.
 *
 * PROPOSED AND CLOSED PERIODS ARE SKIPPED, NEVER TOUCHED: a proposed month stays frozen
 * until its close proposal is withdrawn, and a closed month is frozen forever. The
 * activation preview reports each skip rather than staying silent about it.
 *
 * Bounded to exactly the same (legal-entity, period, `entry_date >= fromDate`) window
 * `activationPeriods`/`periodStartAtOrAfter` already compute for the classification run
 * below — on the QA run's own department-scoped activations this is ~8 records, matching
 * the classification hook's own `changed_count`.
 */
async function repayOpenRecords(
  tx: Tx,
  legalEntityId: string,
  fromDate: string,
  period: string,
): Promise<RepayResult> {
  const { rows } = await tx.query<{
    id: string
    department_id: string | null
    year_month: string
    period_status: 'open' | 'reopened' | 'proposed' | 'closed' | null
  }>(
    `SELECT ar.id, ec.department_id, to_char(ar.entry_date, 'YYYY-MM') AS year_month,
            ap.status AS period_status
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
       LEFT JOIN accounting_period ap
        ON ap.legal_entity_id = ec.legal_entity_id
        AND ap.department_id IS NOT DISTINCT FROM ec.department_id
        AND ap.year_month = to_char(ar.entry_date, 'YYYY-MM')
      WHERE ar.legal_entity_id = $1
        AND ar.entry_date >= $2::date
        AND to_char(ar.entry_date, 'YYYY-MM') = $3`,
    [legalEntityId, fromDate, period],
  )
  const payable = createPayableService()
  const openPeriods = new Set<string>()
  const closedPeriods = new Set<string>()
  const proposedPeriods = new Set<string>()
  let recordsRepaid = 0
  let clientFinalDaysSkipped = 0
  for (const row of rows) {
    const periodKey = `${row.department_id ?? 'none'}|${row.year_month}`
    if (row.period_status === 'closed') {
      closedPeriods.add(periodKey)
      continue
    }
    if (row.period_status === 'proposed') {
      proposedPeriods.add(periodKey)
      continue
    }
    openPeriods.add(periodKey)
    const trace = await payable.payable(row.id)
    if (trace.client_final_skipped) {
      clientFinalDaysSkipped++
      continue
    }
    recordsRepaid++
  }
  return { recordsRepaid, clientFinalDaysSkipped, openPeriods, closedPeriods, proposedPeriods }
}
