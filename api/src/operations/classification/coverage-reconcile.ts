import { ulid } from 'ulid'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import { today } from '../../platform/time.js'
import { raiseQueueItems } from '../attendance/index.js'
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
  input: { legalEntityId: string; departmentId: string; period: string },
  ctx: WriteContext & { legalEntityId?: string },
): Promise<{ opened: boolean; resolved: boolean; inFlight: boolean; itemId: string | null }> {
  if (ctx.legalEntityId && ctx.legalEntityId !== input.legalEntityId) {
    throw new Error('classification coverage reconcile: context legal entity does not match target')
  }
  const [year, month] = input.period.split('-').map(Number)
  if (!year || !month || month > 12) throw new Error(`classification coverage reconcile: invalid period ${input.period}`)
  const from = `${input.period}-01`
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)

  return inTransaction(async (tx) => {
    const { rows: contractRows } = await tx.query<{ id: string }>(
      `SELECT ec.id
         FROM employment_contract ec
        WHERE ec.legal_entity_id = $1
          AND ec.department_id = $2
          AND ec.status = 'active'
          AND ec.effective_from <= $3::date
          AND (ec.effective_to IS NULL OR ec.effective_to > $4::date)
        ORDER BY ec.id`,
      [input.legalEntityId, input.departmentId, to, from],
    )
    const contractIds = contractRows.map((row) => row.id)
    const [{ coverage }, { rows: requestRows }] = await Promise.all([
      readClassificationCoverage({ contractIds, from, to }),
      tx.query<{
        scope_kind: 'department' | 'contract'
        scope_ref: string
        status: 'pending' | 'running' | 'complete' | 'failed'
        last_error_code: string | null
        last_error: string | null
      }>(
        `WITH scoped_requests AS (
           SELECT scope_kind, scope_ref, status, last_error_code, last_error,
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
         SELECT scope_kind, scope_ref, status, last_error_code, last_error
           FROM scoped_requests
          WHERE scope_rank = 1
          ORDER BY requested_at DESC, id DESC`,
        [input.legalEntityId, input.period, input.departmentId, contractIds],
      ),
    ])
    const subjectRef = { department_id: input.departmentId, period: input.period }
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

    if (gap) {
      const { rows: existingRows } = await tx.query<{ id: string }>(
        `SELECT id
           FROM review_queue_item
          WHERE legal_entity_id = $1 AND kind = 'classification_missing'
            AND department_id = $2 AND period = $3 AND status <> 'resolved'
          ORDER BY detected_at, id
          LIMIT 1
          FOR UPDATE`,
        [input.legalEntityId, input.departmentId, input.period],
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
              SET escalates_to_role_id = $2, blocks_close = $3, updated_at = now()
            WHERE id = $1 AND status <> 'resolved'`,
          [existingItemId, sla.escalatesToRoleId, sla.blocksClose],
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
      const evidenceRequest = latestFailedRequest ?? latestRequest
      const item = {
        kind: 'classification_missing' as const,
        subjectRef,
        evidence: {
          missing: coverage.missing,
          stale: coverage.stale,
          halted: coverage.halted,
          last_error_code: evidenceRequest?.last_error_code ?? null,
          last_error: evidenceRequest?.last_error ?? null,
        },
        departmentId: input.departmentId,
        period: input.period,
        legalEntityId: input.legalEntityId,
      }
      const inserted = await raiseQueueItems(tx, [item], () => sla)
      if (inserted === 0) {
        const itemId = await openQueueItemId(
          tx,
          'classification_missing',
          subjectRef,
          input.legalEntityId,
        )
        if (itemId) {
          await tx.query(
            `UPDATE review_queue_item
                SET escalates_to_role_id = $2, blocks_close = $3, updated_at = now()
              WHERE id = $1 AND status <> 'resolved'`,
            [itemId, sla.escalatesToRoleId, sla.blocksClose],
          )
        }
        return { opened: false, resolved: false, inFlight: false, itemId }
      }

      const itemId = await openQueueItemId(
        tx,
        'classification_missing',
        subjectRef,
        input.legalEntityId,
      )
      if (!itemId) throw new Error('classification coverage reconcile: inserted item could not be read back')
      await classificationCoverageHooks.run({
        tx,
        legalEntityId: input.legalEntityId,
        departmentId: input.departmentId,
        period: input.period,
        itemId,
      })
      return { opened: true, resolved: false, inFlight: false, itemId }
    }

    const { rows: resolvedRows } = await tx.query<{ id: string }>(
      `UPDATE review_queue_item
          SET status = 'resolved', resolution_kind = 'acknowledged',
              resolution_note = 'اكتمل التصنيف تلقائياً', resolved_by = 'system',
              resolved_at = now(), updated_at = now()
        WHERE legal_entity_id = $1 AND kind = 'classification_missing'
          AND department_id = $2 AND period = $3 AND status <> 'resolved'
        RETURNING id`,
      [input.legalEntityId, input.departmentId, input.period],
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
  const currentPeriod = today().slice(0, 7)
  const { rows } = await appPool().query<{
    legal_entity_id: string
    department_id: string
    period: string
  }>(
    `SELECT ec.legal_entity_id, ec.department_id,
            to_char(ar.entry_date, 'YYYY-MM') AS period
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
       LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
      WHERE ec.status = 'active'
        AND ec.department_id IS NOT NULL
        AND ec.effective_from <= ar.entry_date
        AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
        AND (dc.id IS NULL OR dc.actual_seconds IS DISTINCT FROM ar.payable_seconds OR EXISTS (
          SELECT 1 FROM rostering_projection_refresh_queue q
           WHERE q.employment_contract_id = ar.employment_contract_id
             AND q.period = to_char(ar.entry_date, 'YYYY-MM')
             AND q.generation > COALESCE(
               (SELECT c.consumed_generation
                  FROM rostering_refresh_consumption c
                 WHERE c.employment_contract_id = q.employment_contract_id
                   AND c.period = q.period AND c.consumer = 'classification'), 0)
        ))
        AND (
          to_char(ar.entry_date, 'YYYY-MM') = $1
          OR EXISTS (
            SELECT 1 FROM accounting_period ap
             WHERE ap.legal_entity_id = ec.legal_entity_id
               AND ap.department_id = ec.department_id
               AND ap.year_month = to_char(ar.entry_date, 'YYYY-MM')
               AND ap.status IN ('open', 'reopened')
          )
        )
        AND NOT EXISTS (
          SELECT 1 FROM review_queue_item q
           WHERE q.legal_entity_id = ec.legal_entity_id
             AND q.kind = 'classification_missing'
             AND q.department_id = ec.department_id
             AND q.period = to_char(ar.entry_date, 'YYYY-MM')
             AND q.status <> 'resolved'
        )
      GROUP BY ec.legal_entity_id, ec.department_id, to_char(ar.entry_date, 'YYYY-MM')
      ORDER BY period, ec.legal_entity_id, ec.department_id
      LIMIT $2::int`,
    [currentPeriod, candidateLimit],
  )

  for (const candidate of rows) {
    await reconcileClassificationCoverage({
      legalEntityId: candidate.legal_entity_id,
      departmentId: candidate.department_id,
      period: candidate.period,
    }, {
      actorId: 'system',
      actorRole: '',
      realm: 'staff',
      requestId: ulid(),
      legalEntityId: candidate.legal_entity_id,
    })
  }
  return rows.length
}
