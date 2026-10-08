import { ulid } from 'ulid'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import { today } from '../../platform/time.js'
import type { ClassificationCoverage, SubjectRefByQueueKind } from '@tajwal/contracts'
import {
  classificationRequestHooks,
  enqueueClassificationRequestScopes,
  raiseQueueItems,
  type ClassificationRequestScope,
} from '../attendance/index.js'
import {
  legalEntityCodeById,
  openQueueItemId,
  queueItemSlaFor,
} from '../attendance/records/records-support.js'
import type { QueueItemSla } from '../attendance/cleaning/review-queue-writer.js'
import { readClassificationCoverage } from './coverage.js'
import { classificationCoverageHooks } from './coverage-hooks.js'

/**
 * PD-542 — classification coverage is a payroll-close invariant, but databases already
 * seeded with queue_sla v2 have no `classification_missing` entry to carry its owner, due
 * time or visibility recipient. These defaults keep those historical rules from silently
 * turning a missing month into a non-blocking department-head item, and keep a sweep from
 * alerting on the brief row-by-row import window. Explicit per-kind owner and notify settings
 * remain meaningful when a rule actually names this kind (PD-542).
 */
const requestedGraceMinutes = Number(process.env.CLASSIFICATION_MISSING_GRACE_MINUTES)

export const CLASSIFICATION_MISSING_DEFAULTS = {
  dueAfterHours: 24,
  ownerRole: 'payroll_accountant',
  blocksClose: true,
  notifyRole: 'project_manager',
  graceMinutes:
    Number.isSafeInteger(requestedGraceMinutes) && requestedGraceMinutes > 0 &&
    requestedGraceMinutes <= 2_147_483_647
      ? requestedGraceMinutes
      : 15,
} as const

async function classificationMissingSla(
  tx: Tx,
  legalEntityCode: string,
): Promise<QueueItemSla> {
  const resolved = await queueItemSlaFor(tx, legalEntityCode, 'classification_missing')
  const { rows: ruleRows } = resolved.queueSlaRuleId
    ? await tx.query<{ kind_override: Record<string, unknown> | null }>(
        `SELECT parameters->'by_kind'->'classification_missing' AS kind_override
           FROM rule
          WHERE id = $1 AND kind = 'queue_sla'`,
        [resolved.queueSlaRuleId],
      )
    : { rows: [] as Array<{ kind_override: Record<string, unknown> | null }> }
  const kindOverride = ruleRows[0]?.kind_override
  const explicitEntry =
    kindOverride !== null && typeof kindOverride === 'object' ? kindOverride : null
  const explicitOwner =
    explicitEntry && typeof explicitEntry['escalates_to_role'] === 'string'
      ? explicitEntry['escalates_to_role']
      : CLASSIFICATION_MISSING_DEFAULTS.ownerRole
  const ownerCode = explicitOwner as string
  const { rows: roleRows } = await tx.query<{ id: string }>(
    'SELECT id FROM role WHERE code = $1',
    [ownerCode],
  )
  // A missing role row must never abort classification: this runs inside every run's
  // `finishRun`, and a throw here would refuse the attendance write or payroll start that
  // owns the transaction. The item then opens ownerless (`escalates_to_role_id` is
  // nullable, as `queueItemSlaFor` already answers for an unresolved rule) — close is still
  // blocked, because `collectBlockers` derives this blocker from live coverage (PD-542).
  const ownerRoleId = roleRows[0]?.id ?? null
  if (!ownerRoleId) {
    // eslint-disable-next-line no-console
    console.error(`classification coverage reconcile: no role row for ${ownerCode}; item opens without an owner`)
  }

  return {
    ...resolved,
    // A named kind may keep its resolved due time. A v2 rule with no entry gets PD-542's
    // 24-hour classification deadline regardless of that rule's scalar queue default.
    dueAfterHours: explicitEntry
      ? resolved.dueAfterHours ?? CLASSIFICATION_MISSING_DEFAULTS.dueAfterHours
      : CLASSIFICATION_MISSING_DEFAULTS.dueAfterHours,
    escalatesToRoleId: ownerRoleId,
    blocksClose: CLASSIFICATION_MISSING_DEFAULTS.blocksClose,
  }
}

/**
 * The live coverage of one `classification_missing` subject — a department-month or a
 * contract-month: the contracts in force during the month, and the 0408 reader over them.
 * Shared by `reconcileClassificationCoverage` and the queue re-check
 * (`queue-rechecks/classification-missing.ts`), so both measure the same gap.
 */
async function readCoverageSubject(
  tx: Tx,
  input: {
    legalEntityId: string
    departmentId: string | null
    contractId: string | null
    from: string
    to: string
  },
): Promise<{ contractIds: string[]; coverage: ClassificationCoverage }> {
  const { rows: contractRows } = await tx.query<{ id: string }>(
    `SELECT ec.id
       FROM employment_contract ec
      WHERE ec.legal_entity_id = $1
        AND (($2::text IS NOT NULL AND ec.department_id = $2)
          OR ($2::text IS NULL AND ec.id = $3))
        AND ec.effective_from <= $4::date
        AND (ec.effective_to IS NULL OR ec.effective_to > $5::date)
      ORDER BY ec.id`,
    [input.legalEntityId, input.departmentId, input.contractId, input.to, input.from],
  )
  const contractIds = contractRows.map((row) => row.id)
  const { coverage } = await readClassificationCoverage({ contractIds, from: input.from, to: input.to })
  return { contractIds, coverage }
}

/**
 * The queue re-check's read of one subject's coverage (`{department_id | contract_id, period}`),
 * through the same reader the reconciler opens and closes on. `null` for a malformed subject.
 */
export async function measureClassificationCoverageSubject(
  tx: Tx,
  input: { legalEntityId: string; departmentId: string | null; contractId: string | null; period: string },
): Promise<{ contractIds: string[]; coverage: ClassificationCoverage } | null> {
  const [year, month] = input.period.split('-').map(Number)
  if (!year || !month || month > 12) return null
  if (input.departmentId === null && input.contractId === null) return null
  const from = `${input.period}-01`
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
  return readCoverageSubject(tx, { ...input, from, to })
}

/**
 * PD-542 — reconcile the live payroll definition of one department-month into its durable
 * review-queue item. Payroll owns this department boundary through `employment_contract`;
 * classification rows still carry attendance attribution, so the reader receives the
 * contract ids and never a grid-selected department subset (0408, PD-436).
 *
 * Pending/running requests and an all-young gap with no failed latest request for its scope
 * are quiet intervals. The latter covers imports that commit attendance pairs before
 * enqueuing requests. A failed latest request bypasses the grace; a gap with an aged row and
 * no active request is opened by the next sweep. The notification hook runs only after the
 * insert wins the partial unique conflict and shares that transaction, so a rollback cannot
 * announce a ticket that does not exist (PD-542).
 */
export async function reconcileClassificationCoverage(
  input: {
    legalEntityId: string
    departmentId?: string
    contractId?: string
    period: string
    recovery?: {
      stopReason: string | null
      attempts: number
      requestsInLast24Hours: number
      maxRequestsPer24Hours: number
      lastErrorCode?: string | null
      lastError?: string | null
      haltCode?: string | null
      haltMessage?: string | null
    }
  },
  ctx: WriteContext & { legalEntityId?: string },
): Promise<{ opened: boolean; resolved: boolean; inFlight: boolean; itemId: string | null }> {
  if (ctx.legalEntityId && ctx.legalEntityId !== input.legalEntityId) {
    throw new Error('classification coverage reconcile: context legal entity does not match target')
  }
  const [year, month] = input.period.split('-').map(Number)
  if (!year || !month || month > 12) throw new Error(`classification coverage reconcile: invalid period ${input.period}`)
  if (!input.departmentId && !input.contractId) {
    throw new Error('classification coverage reconcile: departmentId or contractId is required')
  }
  const departmentId = input.departmentId ?? null
  const contractId = input.contractId ?? null
  const from = `${input.period}-01`
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)

  return inTransaction(async (tx) => {
    const { contractIds, coverage } = await readCoverageSubject(tx, {
      legalEntityId: input.legalEntityId,
      departmentId,
      contractId,
      from,
      to,
    })
    const { rows: requestRows } = await tx.query<{
        scope_kind: 'department' | 'contract'
        scope_ref: string
        status: 'pending' | 'running' | 'complete' | 'failed'
        last_error_code: string | null
        last_error: string | null
        attempts: number
        requested_at: Date
        id: string
      }>(
        `WITH scoped_requests AS (
           SELECT scope_kind, scope_ref, status, last_error_code, last_error, attempts,
                  requested_at, id,
                  ROW_NUMBER() OVER (
                    PARTITION BY scope_kind, scope_ref
                    ORDER BY requested_at DESC, id DESC
                  ) AS scope_rank
             FROM classification_request
            WHERE legal_entity_id = $1 AND period = $2
              AND ((scope_kind = 'department' AND scope_ref = $3)
                OR (scope_kind = 'contract' AND scope_ref = ANY($4::text[])))
         )
         SELECT scope_kind, scope_ref, status, last_error_code, last_error, attempts, requested_at, id
           FROM scoped_requests
          WHERE scope_rank = 1
          ORDER BY requested_at DESC, id DESC`,
        [input.legalEntityId, input.period, departmentId, contractIds],
      )
    const subjectRef: SubjectRefByQueueKind['classification_missing'] = departmentId === null
      ? { contract_id: contractId!, period: input.period }
      : { department_id: departmentId, period: input.period }
    const gap = coverage.missing + coverage.stale > 0
    const latestRequestsByScope = new Map<string, (typeof requestRows)[number]>()
    for (const row of requestRows) {
      const scopeKey = `${row.scope_kind}:${row.scope_ref}`
      if (!latestRequestsByScope.has(scopeKey)) latestRequestsByScope.set(scopeKey, row)
    }
    const latestRequests = [...latestRequestsByScope.values()]
    const latestRequest = requestRows[0]
    const latestFailedRequest = latestRequests.find(
      (row) => row.status === 'failed' && row.last_error_code !== 'merged_into_pending',
    )
    const requestInFlight = latestRequests.some((row) => row.status === 'pending' || row.status === 'running')
    let allGapRecordsYoung = false

    if (gap) {
      const { rows: ageRows } = await tx.query<{
        gap_records_seen: number
        aged_records: number
      }>(
        `SELECT count(*)::int AS gap_records_seen,
                count(*) FILTER (
                  WHERE ar.updated_at <= now() - ($4::int * interval '1 minute')
                )::int AS aged_records
           FROM classification_coverage_gaps($1::text[], $2::date, $3::date) gap_row
           JOIN attendance_record ar ON ar.id = gap_row.attendance_record_id`,
        [contractIds, from, to, CLASSIFICATION_MISSING_DEFAULTS.graceMinutes],
      )
      // Fail open if the gap reader and aggregate coverage ever disagree. Every gap row must
      // be represented and young before reconciliation treats the pair as still imported.
      allGapRecordsYoung =
        ageRows[0]?.gap_records_seen === coverage.missing + coverage.stale &&
        ageRows[0]?.aged_records === 0
    }
    const graceInFlight = gap && allGapRecordsYoung && !latestFailedRequest
    const inFlight = requestInFlight || graceInFlight
    const evidenceRequest = latestFailedRequest ?? latestRequest
    const evidence = {
      missing: coverage.missing,
      stale: coverage.stale,
      halted: coverage.halted,
      last_error_code: evidenceRequest?.last_error_code ?? input.recovery?.lastErrorCode ?? null,
      last_error: evidenceRequest?.last_error ?? input.recovery?.lastError ?? input.recovery?.haltMessage ?? null,
      attempts: input.recovery?.attempts ?? evidenceRequest?.attempts ?? 0,
      why_auto_recovery_stopped: input.recovery?.stopReason ?? null,
      sweep_requests_in_last_24_hours: input.recovery?.requestsInLast24Hours ?? 0,
      sweep_request_budget: input.recovery?.maxRequestsPer24Hours ?? 0,
      halt_code: input.recovery?.haltCode ?? null,
    }

    if (gap) {
      const { rows: existingRows } = await tx.query<{ id: string }>(
        `SELECT id
           FROM review_queue_item
          WHERE legal_entity_id = $1 AND kind = 'classification_missing'
            AND department_id IS NOT DISTINCT FROM $2
            AND period = $3 AND subject_ref = $4::jsonb AND status <> 'resolved'
          ORDER BY detected_at, id
          LIMIT 1
          FOR UPDATE`,
        [input.legalEntityId, departmentId, input.period, JSON.stringify(subjectRef)],
      )
      const existingItemId = existingRows[0]?.id ?? null
      if (!existingItemId && inFlight) {
        return { opened: false, resolved: false, inFlight: true, itemId: null }
      }

      const legalEntityCode = await legalEntityCodeById(tx, input.legalEntityId)
      const sla = await classificationMissingSla(tx, legalEntityCode)
      if (existingItemId) {
        // Historical v2 stamping could leave this kind owned by department_head and
        // non-blocking. Repair both durable invariants the next time reconciliation sees it.
        await tx.query(
          `UPDATE review_queue_item
              SET escalates_to_role_id = $2, blocks_close = $3,
                  evidence = $4::jsonb, updated_at = now()
            WHERE id = $1 AND status <> 'resolved'`,
          [existingItemId, sla.escalatesToRoleId, sla.blocksClose, JSON.stringify(evidence)],
        )
        return {
          opened: false,
          resolved: false,
          inFlight,
          itemId: existingItemId,
        }
      }

      if (inFlight) {
        return { opened: false, resolved: false, inFlight: true, itemId: null }
      }
      const item = {
        kind: 'classification_missing' as const,
        subjectRef,
        evidence,
        departmentId,
        period: input.period,
        legalEntityId: input.legalEntityId,
      }
      const inserted = await raiseQueueItems(tx, [item], () => sla)
      if (inserted === 0) {
        const itemId = await openQueueItemId(
          tx,
          'classification_missing',
          subjectRef as Record<string, string>,
          input.legalEntityId,
        )
        if (itemId) {
          await tx.query(
            `UPDATE review_queue_item
                SET escalates_to_role_id = $2, blocks_close = $3,
                    evidence = $4::jsonb, updated_at = now()
              WHERE id = $1 AND status <> 'resolved'`,
            [itemId, sla.escalatesToRoleId, sla.blocksClose, JSON.stringify(evidence)],
          )
        }
        return { opened: false, resolved: false, inFlight: false, itemId }
      }

      const itemId = await openQueueItemId(
        tx,
        'classification_missing',
        subjectRef as Record<string, string>,
        input.legalEntityId,
      )
      if (!itemId) throw new Error('classification coverage reconcile: inserted item could not be read back')
      if (departmentId !== null) {
        await classificationCoverageHooks.run({
          tx,
          legalEntityId: input.legalEntityId,
          departmentId,
          period: input.period,
          itemId,
        })
      }
      return { opened: true, resolved: false, inFlight: false, itemId }
    }

    const { rows: resolvedRows } = await tx.query<{ id: string }>(
      `UPDATE review_queue_item
          SET status = 'resolved', resolution_kind = 'acknowledged',
              resolution_note = 'اكتمل التصنيف تلقائياً', resolved_by = 'system',
              resolved_at = now(), updated_at = now()
        WHERE legal_entity_id = $1 AND kind = 'classification_missing'
          AND department_id IS NOT DISTINCT FROM $2
          AND period = $3 AND subject_ref = $4::jsonb AND status <> 'resolved'
        RETURNING id`,
      [input.legalEntityId, departmentId, input.period, JSON.stringify(subjectRef)],
    )
    return {
      opened: false,
      resolved: resolvedRows.length > 0,
      inFlight: false,
      itemId: resolvedRows[0]?.id ?? null,
    }
  })
}

/**
 * PD-542's bounded recovery sweep. One set-oriented candidate query finds distinct
 * department-months with a 0408 gap and no durable item; every selected pair then pays one
 * contract coverage read in the shared reconciler. A full batch runs again on the next
 * unref'd drainer tick, so a large entity does not require a per-record loop.
 */
export async function sweepClassificationCoverageGaps(): Promise<number> {
  const candidateLimit = Math.max(
    1,
    Math.min(1000, Number(process.env.CLASSIFICATION_COVERAGE_SWEEP_LIMIT) || 500),
  )
  const requestBudget = Math.max(
    1,
    Math.min(20, Number(process.env.CLASSIFICATION_COVERAGE_SWEEP_MAX_REQUESTS_PER_SCOPE_24H) || 3),
  )
  // Pacing: a classifier-version bump makes every live month stale at once; the sweep queues
  // at most this many NEW repairs per tick so the backlog drains steadily behind real work.
  const enqueueCap = Math.max(
    1,
    Math.min(200, Number(process.env.CLASSIFICATION_COVERAGE_SWEEP_MAX_ENQUEUE_PER_TICK) || 25),
  )
  let enqueuedThisTick = 0
  const currentPeriod = today().slice(0, 7)
  const { rows } = await appPool().query<{
    legal_entity_id: string
    scope_kind: 'department' | 'contract'
    scope_ref: string
    period: string
  }>(
    `WITH live_records AS MATERIALIZED (
       SELECT ec.legal_entity_id,
              ar.employment_contract_id,
              CASE WHEN ar.department_id IS NULL THEN 'contract'::text ELSE 'department'::text END AS scope_kind,
              COALESCE(ar.department_id, ar.employment_contract_id) AS scope_ref,
              to_char(ar.entry_date, 'YYYY-MM') AS period,
              ar.entry_date
         FROM attendance_record ar
         JOIN employment_contract ec ON ec.id = ar.employment_contract_id
        WHERE ar.entry_date <= CURRENT_DATE
          AND to_char(ar.entry_date, 'YYYY-MM') <= $1
          AND ec.effective_from <= ar.entry_date
          AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
          -- Only days a system rule set governs: before an entity's first set nothing can be
          -- classified, so a gap there would be a permanent, unhealable blocker.
          AND EXISTS (
            SELECT 1 FROM rule_set rs
             WHERE rs.legal_entity_id = ec.legal_entity_id AND rs.kind = 'system'
               AND rs.status IN ('active', 'superseded')
               AND rs.effective_from <= ar.entry_date
               AND (rs.effective_to IS NULL OR ar.entry_date < rs.effective_to)
          )
          AND NOT EXISTS (
            SELECT 1 FROM accounting_period ap
             WHERE ap.legal_entity_id = ec.legal_entity_id
               AND ap.department_id IS NOT DISTINCT FROM ec.department_id
               AND ap.year_month = to_char(ar.entry_date, 'YYYY-MM')
               AND ap.status NOT IN ('open', 'reopened')
          )
     ), period_contracts AS MATERIALIZED (
       SELECT legal_entity_id, period,
              array_agg(DISTINCT employment_contract_id ORDER BY employment_contract_id) AS contract_ids,
              MIN(to_date(period || '-01', 'YYYY-MM-DD')) AS period_from,
              (date_trunc('month', MIN(to_date(period || '-01', 'YYYY-MM-DD')))
                + interval '1 month - 1 day')::date AS period_to
         FROM live_records
        GROUP BY legal_entity_id, period
     ), gaps AS MATERIALIZED (
       SELECT pc.legal_entity_id, pc.period, g.attendance_record_id,
              g.employment_contract_id, g.halt
         FROM period_contracts pc
         CROSS JOIN LATERAL public.classification_coverage_gaps(
           pc.contract_ids, pc.period_from, pc.period_to
         ) g
     ), gap_scopes AS MATERIALIZED (
       SELECT lr.legal_entity_id, lr.scope_kind, lr.scope_ref, lr.period
         FROM gaps g
         JOIN attendance_record ar ON ar.id = g.attendance_record_id
         JOIN live_records lr
           ON lr.legal_entity_id = g.legal_entity_id
          AND lr.employment_contract_id = g.employment_contract_id
          AND lr.entry_date = ar.entry_date
        GROUP BY lr.legal_entity_id, lr.scope_kind, lr.scope_ref, lr.period
     )
     SELECT legal_entity_id, scope_kind, scope_ref, period
       FROM gap_scopes
      -- Newest month first: the current month must never starve behind older scopes
      -- whose automatic recovery has stopped and are only re-reported.
      ORDER BY period DESC, legal_entity_id, scope_kind, scope_ref
      LIMIT $2::int`,
    [currentPeriod, candidateLimit],
  )

  let scheduledAny = false
  for (const candidate of rows) {
    const { rows: gapRows } = await appPool().query<{
      gap_count: number
      fresh_halt_count: number
      halt: Record<string, unknown> | null
    }>(
      `WITH scope_contracts AS (
         SELECT DISTINCT ar.employment_contract_id AS id
           FROM attendance_record ar
           JOIN employment_contract ec ON ec.id = ar.employment_contract_id
          WHERE ec.legal_entity_id = $1
            AND ar.entry_date >= to_date($4 || '-01', 'YYYY-MM-DD')
            AND ar.entry_date < (date_trunc('month', to_date($4 || '-01', 'YYYY-MM-DD'))
              + interval '1 month')::date
            AND ec.effective_from <= ar.entry_date
            AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
            AND (($2::text = 'department' AND ar.department_id = $3)
              OR ($2::text = 'contract' AND ar.employment_contract_id = $3))
       ), period_bounds AS (
         SELECT to_date($4 || '-01', 'YYYY-MM-DD') AS period_from,
                (date_trunc('month', to_date($4 || '-01', 'YYYY-MM-DD'))
                  + interval '1 month - 1 day')::date AS period_to
       ), gaps AS (
         SELECT g.*
           FROM period_bounds pb
           CROSS JOIN LATERAL public.classification_coverage_gaps(
             (SELECT array_agg(id ORDER BY id) FROM scope_contracts),
             pb.period_from, pb.period_to
           ) g
       ), gap_facts AS (
         SELECT g.halt,
                (g.halt IS NOT NULL AND latest_run.finished_at > ar.updated_at) AS fresh_halt
           FROM gaps g
           JOIN attendance_record ar ON ar.id = g.attendance_record_id
           LEFT JOIN LATERAL (
              SELECT cr.finished_at
                FROM classification_run cr
               WHERE cr.legal_entity_id = $1
                 AND cr.period = $4
                 AND cr.status = 'complete'
                 AND (cr.selection_contract_ids IS NULL
                   OR ar.employment_contract_id = ANY(cr.selection_contract_ids))
                 AND (
                  (cr.scope_kind = 'legal_entity' AND cr.scope_ref = $1)
                  OR (cr.scope_kind = 'department' AND cr.scope_ref = ar.department_id)
                  OR (cr.scope_kind = 'site' AND cr.scope_ref = ar.site_id)
                  OR (cr.scope_kind = 'person' AND cr.scope_ref = ar.person_id)
                  OR (cr.scope_kind = 'contract' AND cr.scope_ref = ar.employment_contract_id)
                  OR (cr.scope_kind = 'record' AND cr.scope_ref = ar.id)
                )
              ORDER BY cr.started_at DESC, cr.id DESC
              LIMIT 1
           ) latest_run ON TRUE
       )
       SELECT COUNT(*)::int AS gap_count,
              COUNT(*) FILTER (WHERE fresh_halt)::int AS fresh_halt_count,
              (array_agg(halt) FILTER (WHERE halt IS NOT NULL))[1] AS halt
         FROM gap_facts`,
      [candidate.legal_entity_id, candidate.scope_kind, candidate.scope_ref, candidate.period],
    )
    const gapFacts = gapRows[0] ?? { gap_count: 0, fresh_halt_count: 0, halt: null }
    if (gapFacts.gap_count === 0) continue

    const { rows: requestRows } = await appPool().query<{
      id: string
      status: 'pending' | 'running' | 'complete' | 'failed'
      source_kind: 'import' | 'import_rerun' | 'badge_reprocess' | 'backfill' | 'manual' | 'sweep' | 'rule_activation'
      source_kinds: string[]
      attempts: number
      last_error_code: string | null
      last_error: string | null
      requests_in_last_24h: number
    }>(
      `SELECT cr.id, cr.status, cr.source_kind, cr.source_kinds, cr.attempts,
              cr.last_error_code, cr.last_error,
              (SELECT COUNT(*)::int
                 FROM classification_request recent
                WHERE recent.legal_entity_id = cr.legal_entity_id
                  AND recent.scope_kind = cr.scope_kind
                  AND recent.scope_ref = cr.scope_ref
                  AND recent.period = cr.period
                  AND recent.requested_at >= now() - interval '24 hours'
                  AND ('sweep' = recent.source_kind OR 'sweep' = ANY(recent.source_kinds))) AS requests_in_last_24h
         FROM classification_request cr
        WHERE cr.legal_entity_id = $1 AND cr.scope_kind = $2
          AND cr.scope_ref = $3 AND cr.period = $4
        ORDER BY cr.requested_at DESC, cr.id DESC`,
      [candidate.legal_entity_id, candidate.scope_kind, candidate.scope_ref, candidate.period],
    )
    const latest = requestRows[0]
    const inFlight = requestRows.some((row) => row.status === 'pending' || row.status === 'running')
    const sweepRequests = latest?.requests_in_last_24h ?? 0
    const latestNoRuleSet = latest?.status === 'failed' && latest.last_error_code === 'no_active_rule_set'
    const allGapsHalted = gapFacts.gap_count === gapFacts.fresh_halt_count
    const stopReason = latestNoRuleSet
      ? 'no_active_rule_set_requires_human_rule_activation'
      : allGapsHalted
        ? 'all_remaining_gaps_are_halts_after_last_record_change'
        : sweepRequests >= requestBudget
          ? 'sweep_request_budget_exhausted'
          : null

    if (!inFlight && stopReason === null && enqueuedThisTick >= enqueueCap) {
      // Paced out this tick: neither queue it nor report it — the next tick picks it up, and
      // reconciling now would open a «not recovering» item for a scope that simply waits.
      continue
    }
    if (!inFlight && stopReason === null) {
      enqueuedThisTick += 1
      const scope: ClassificationRequestScope = {
        scopeKind: candidate.scope_kind,
        scopeRef: candidate.scope_ref,
        period: candidate.period,
      }
      await inTransaction((tx) => enqueueClassificationRequestScopes(tx, [scope], {
        sourceKind: 'sweep',
        sourceRef: `coverage-sweep:${candidate.period}`,
        actorId: null,
        legalEntityId: candidate.legal_entity_id,
      }))
      scheduledAny = true
    }

    await reconcileClassificationCoverage({
      legalEntityId: candidate.legal_entity_id,
      ...(candidate.scope_kind === 'department'
        ? { departmentId: candidate.scope_ref }
        : { contractId: candidate.scope_ref }),
      period: candidate.period,
      recovery: {
        stopReason: stopReason ?? (inFlight ? 'request_already_pending_or_running' : null),
        attempts: latest?.attempts ?? 0,
        requestsInLast24Hours: sweepRequests,
        maxRequestsPer24Hours: requestBudget,
        lastErrorCode: latest?.last_error_code ?? null,
        lastError: latest?.last_error ?? null,
        haltCode: typeof gapFacts.halt?.['code'] === 'string' ? gapFacts.halt['code'] as string : null,
        haltMessage: typeof gapFacts.halt?.['message'] === 'string' ? gapFacts.halt['message'] as string : null,
      },
    }, {
      actorId: 'system',
      actorRole: '',
      realm: 'staff',
      requestId: ulid(),
      legalEntityId: candidate.legal_entity_id,
    })
  }
  if (scheduledAny) {
    const entityIds = [...new Set(rows.map((row) => row.legal_entity_id))]
    for (const legalEntityId of entityIds) await classificationRequestHooks.run({ legalEntityId })
  }
  return rows.length
}
