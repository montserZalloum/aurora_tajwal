import {
  type BillingCorrectionChooseRequest,
  type BillingCorrectionsListQuery,
  type BillingCorrectionsListResponse,
} from '@tajwal/contracts'
import { scoped, type ScopeContext, type ScopeKind } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { assertAttendanceApprovalsComplete } from '../invoices/attendance-approval-hooks.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { CorrectionService } from '../index.js'
import {
  conflict,
  correctionResponse,
  assertCorrectionInScope,
  createAppliedLedgerEntry,
  ensureCorrectionReason,
  mapCorrectionRow,
  moneySum,
  resourceNotFound,
  resolveCallerLegalEntity,
  voidCorrectionOverride,
  type CorrectionDbRow,
  type CorrectionWriteContext,
} from './support.js'
import { loadCorrection, lockAttendanceRecord, recomputeCorrection, routeCorrection } from './detector.js'

type CorrectionListRow = CorrectionDbRow

function hasScope(ctx: ScopeContext, kind: string): boolean {
  return ctx.scopes.some((scope) => scope.kind === kind)
}

function correctionScopeColumns(
  ctx: ScopeContext,
  alias = 'bc',
): Partial<Record<ScopeKind, string>> {
  const columns: Partial<Record<ScopeKind, string>> = { legal_entity: `${alias}.legal_entity_id` }
  if (hasScope(ctx, 'client')) columns.client = 'cc.client_id'
  if (hasScope(ctx, 'work_package')) columns.work_package = `${alias}.work_package_id`
  return columns
}

function correctionFilters(
  query: BillingCorrectionsListQuery,
  values: unknown[],
): string[] {
  const clauses: string[] = []
  if (query.contract !== undefined) {
    values.push(query.contract)
    clauses.push('bc.commercial_contract_id = $' + values.length)
  }
  if (query.period !== undefined) {
    values.push(query.period)
    clauses.push('bc.period_of_work = $' + values.length)
  }
  if (query.status !== undefined) {
    values.push(query.status)
    clauses.push('bc.status = $' + values.length)
  }
  return clauses
}

function statusTotals(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).map(([key, count]) => [key, Number(count)]),
  )
}

async function resolveChoiceQueue(
  tx: Tx,
  correctionId: string,
  legalEntityId: string,
  ctx: CorrectionWriteContext,
  policy: BillingCorrectionChooseRequest['policy'],
): Promise<void> {
  await tx.query(
    `UPDATE review_queue_item
        SET status = 'resolved', resolution_kind = 'policy_chosen',
            resolution_ref = $3::jsonb, resolution_note = $4,
            resolved_by = $2, resolved_at = now()
      WHERE legal_entity_id = $1
        AND kind = 'billing_correction_choice'
        AND status <> 'resolved'
        AND subject_ref->>'billing_correction_id' = $5`,
    [
      legalEntityId,
      ctx.actorId,
      JSON.stringify({ policy }),
      ctx.reason ?? null,
      correctionId,
    ],
  )
}

export class PgCorrectionService implements CorrectionService {
  async list(
    ctx: ScopeContext,
    query: BillingCorrectionsListQuery,
  ): Promise<BillingCorrectionsListResponse> {
    const values: unknown[] = []
    const filters = correctionFilters(query, values)
    const scopedQuery = scoped(
      {
        text:
          'SELECT bc.* FROM billing_correction bc ' +
          'JOIN commercial_contract cc ON cc.id = bc.commercial_contract_id ' +
          'LEFT JOIN work_package wp ON wp.id = bc.work_package_id' +
          (filters.length > 0 ? ' WHERE ' + filters.join(' AND ') : ''),
        values,
      },
      ctx,
      correctionScopeColumns(ctx),
    )
    return pagedList<BillingCorrectionsListResponse['rows'][number], BillingCorrectionsListResponse['totals']>(appPool(), {
      select: 'corrections.*',
      from: '(' + scopedQuery.text + ') AS corrections',
      values: scopedQuery.values,
      orderBy: ['decided_at DESC', 'id'],
      aggregates: {
        by_status:
          `COALESCE((SELECT jsonb_object_agg(status, row_count)
                       FROM (SELECT status, count(*)::int AS row_count
                               FROM filtered GROUP BY status) status_counts), '{}'::jsonb)`,
      },
      mapRow: (raw) => mapCorrectionRow(raw as unknown as CorrectionListRow),
      mapTotals: (raw) => ({ by_status: statusTotals(raw.by_status) }),
      page: pageOf(query),
    })
  }

  async choose(
    correctionId: string,
    input: BillingCorrectionChooseRequest,
    ctx: WriteContext,
  ): Promise<ReturnType<typeof correctionResponse>> {
    return inTransaction(async (tx) => {
      const writeCtx = ctx as CorrectionWriteContext
      const legalEntityId = await resolveCallerLegalEntity(tx, writeCtx)
      const { rows: subjectRows } = await tx.query<{ attendance_record_id: string | null }>(
        `SELECT bl.attendance_record_id
           FROM billing_correction bc
           JOIN billing_line bl ON bl.id = bc.original_billing_line_id
          WHERE bc.id = $1 AND bc.legal_entity_id = $2
          LIMIT 1`,
        [correctionId, legalEntityId],
      )
      const recordId = subjectRows[0]?.attendance_record_id
      if (!recordId) throw resourceNotFound('billing correction', correctionId)
      await lockAttendanceRecord(tx, recordId)
      await assertAttendanceApprovalsComplete({
        tx,
        legalEntityId,
        attendanceRecordIds: [recordId],
      })
      const correction = await loadCorrection(tx, correctionId, legalEntityId, true)
      await assertCorrectionInScope(tx, correctionId, { ...writeCtx, legalEntityId })
      if (correction.status !== 'awaiting_choice') {
        throw conflict('only a correction awaiting client choice can be routed', {
          correction_id: correctionId,
          status: correction.status,
        })
      }

      const computation = await recomputeCorrection(tx, correction)
      if (computation.kind === 'blocked') {
        throw conflict('the correction cannot be chosen while its current source is held or unpriced', {
          correction_id: correctionId,
          reason: computation.reason,
        })
      }
      if (computation.kind === 'zero') {
        await voidCorrectionOverride(tx, correctionId, correction.legal_entity_id, writeCtx.actorId)
        await tx.query(
          `UPDATE billing_correction
              SET policy_applied = $2, status = 'void', decided_by = $3, decided_at = now()
            WHERE id = $1 AND legal_entity_id = $4`,
          [correctionId, input.policy, writeCtx.actorId, correction.legal_entity_id],
        )
        await resolveChoiceQueue(tx, correctionId, correction.legal_entity_id, writeCtx, input.policy)
        return correctionResponse(await loadCorrection(tx, correctionId, correction.legal_entity_id))
      }

      const detection = computation.detection
      await voidCorrectionOverride(tx, correctionId, correction.legal_entity_id, writeCtx.actorId)
      const reasonCodeId = await ensureCorrectionReason(tx, correction.legal_entity_id)
      const ledgerEntryId = await createAppliedLedgerEntry({
        tx,
        ctx: { ...writeCtx, legalEntityId },
        legalEntityId: correction.legal_entity_id,
        correctionId,
        attendanceRecordId: detection.anchor.attendance_record_id,
        current: detection.current,
        billed: detection.billed,
        moneyEffect: moneySum(detection.deltas.map((line) => line.amount)),
        reasonCodeId,
      })
      await tx.query(
        `UPDATE billing_correction
            SET exception_ledger_entry_id = $2
          WHERE id = $1 AND legal_entity_id = $3`,
        [correctionId, ledgerEntryId, correction.legal_entity_id],
      )
      const routed = await routeCorrection(tx, detection, input.policy, { ...writeCtx, legalEntityId })
      await resolveChoiceQueue(tx, correctionId, correction.legal_entity_id, writeCtx, input.policy)
      return correctionResponse(routed)
    })
  }
}

export function createCorrectionServiceImpl(): CorrectionService {
  return new PgCorrectionService()
}
