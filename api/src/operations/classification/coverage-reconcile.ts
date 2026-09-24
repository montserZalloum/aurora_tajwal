import { ulid } from 'ulid'
import type { WriteContext } from '../../platform/db/repository.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import { today } from '../../platform/time.js'
import { raiseQueueItems } from '../attendance/index.js'
import {
  legalEntityCodeById,
  openQueueItemId,
  queueItemSlaFor,
} from '../attendance/records/records-support.js'
import { readClassificationCoverage } from './coverage.js'
import { classificationCoverageHooks } from './coverage-hooks.js'

/**
 * PD-542 — reconcile the live payroll definition of one department-month into its durable
 * review-queue item. Payroll owns this department boundary through `employment_contract`;
 * classification rows still carry attendance attribution, so the reader receives the
 * contract ids and never a grid-selected department subset (0408, PD-436).
 *
 * A pending/running department or contract request is the only quiet interval: once it
 * completes, fails, or the periodic sweep sees the gap, this transaction either opens the
 * one idempotent item or resolves it. The notification hook runs only after the insert wins
 * the partial unique conflict and shares that transaction, so a rollback cannot announce a
 * ticket that does not exist (PD-542).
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
        status: 'pending' | 'running' | 'complete' | 'failed'
        last_error_code: string | null
        last_error: string | null
      }>(
        `SELECT status, last_error_code, last_error
           FROM classification_request
          WHERE legal_entity_id = $1 AND period = $2
            AND ((scope_kind = 'department' AND scope_ref = $3)
              OR (scope_kind = 'contract' AND scope_ref = ANY($4::text[])))
          ORDER BY requested_at DESC, id DESC`,
        [input.legalEntityId, input.period, input.departmentId, contractIds],
      ),
    ])
    const inFlight = requestRows.some((row) => row.status === 'pending' || row.status === 'running')
    const subjectRef = { department_id: input.departmentId, period: input.period }
    const gap = coverage.missing + coverage.stale > 0

    if (gap && inFlight) {
      return { opened: false, resolved: false, inFlight: true, itemId: null }
    }

    if (gap) {
      const latestRequest = requestRows[0]
      const legalEntityCode = await legalEntityCodeById(tx, input.legalEntityId)
      const sla = await queueItemSlaFor(tx, legalEntityCode, 'classification_missing')
      const item = {
        kind: 'classification_missing' as const,
        subjectRef,
        evidence: {
          missing: coverage.missing,
          stale: coverage.stale,
          halted: coverage.halted,
          last_error_code: latestRequest?.last_error_code ?? null,
          last_error: latestRequest?.last_error ?? null,
        },
        departmentId: input.departmentId,
        period: input.period,
        legalEntityId: input.legalEntityId,
      }
      const inserted = await raiseQueueItems(tx, [item], () => sla)
      if (inserted === 0) return { opened: false, resolved: false, inFlight: false, itemId: null }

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
