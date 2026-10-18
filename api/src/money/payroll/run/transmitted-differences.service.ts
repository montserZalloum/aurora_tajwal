import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type {
  AcknowledgeTransmittedDifferenceInput,
  PayrollTransmittedDifferenceRow,
  PayrollTransmittedDifferencesResponse,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'

type PayrollDifferenceWriteContext = WriteContext & { legalEntityId: string }

export async function listPayrollTransmittedDifferences(
  ctx: ScopeContext,
): Promise<PayrollTransmittedDifferencesResponse> {
  const legalEntityId = ctx.principal.legalEntityId
  const { rows } = await appPool().query<Record<string, unknown>>(
    `SELECT d.id, d.legal_entity_id, d.person_id, p.name_ar AS person_name_ar,
            trim(d.period_ref) AS period_ref,
            d.old_settlement_id, d.transmitted_file_id, d.old_net::text AS old_net,
            d.new_payroll_run_id, d.new_payslip_ids, d.new_net::text AS new_net,
            d.signed_delta::text AS signed_delta, d.source_event_ids, d.status,
            d.created_at, d.acknowledged_by, d.acknowledged_at, d.reason_code_id, d.note,
            component.id AS settlement_component_id,
            CASE WHEN component.id IS NOT NULL THEN 'linked'
                 WHEN d.status = 'open' THEN 'open'
                 ELSE 'acknowledged' END AS carry_status
       FROM payroll_transmitted_difference d
       JOIN person p ON p.id = d.person_id
      LEFT JOIN payslip_line component
         ON component.payroll_transmitted_difference_id = d.id
        AND component.adjustment_status IS DISTINCT FROM 'cancelled'
      WHERE d.legal_entity_id = $1
      ORDER BY d.period_ref, d.person_id, d.created_at, d.id`,
    [legalEntityId],
  )
  return { rows: rows.map(mapRow) }
}

export async function acknowledgePayrollTransmittedDifference(
  differenceId: string,
  input: AcknowledgeTransmittedDifferenceInput,
  ctx: PayrollDifferenceWriteContext,
): Promise<{ id: string }> {
  const note = input.note.trim()
  if (note.length < 3) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'سبب الإقرار مطلوب مع ملاحظة واضحة',
      messageEn: 'a reason code and a note of at least three characters are required',
      details: { field: 'note' },
    })
  }
  return inTransaction(async (tx) => {
    const { rows: reasons } = await tx.query<{ id: string }>(
      `SELECT id FROM reason_code
        WHERE id = $1 AND legal_entity_id = $2 AND domain = 'payroll' AND retired_at IS NULL`,
      [input.reason_code_id, ctx.legalEntityId],
    )
    if (!reasons[0]) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'اختر سبباً معتمداً من قائمة الأسباب',
        messageEn: 'reason_code_id must resolve to an active reason in this legal entity',
        details: { field: 'reason_code_id' },
      })
    }
    const { rows } = await tx.query<{
      id: string
      status: string
    }>(
      `SELECT id, status FROM payroll_transmitted_difference
        WHERE id = $1 AND legal_entity_id = $2 FOR UPDATE`,
      [differenceId, ctx.legalEntityId],
    )
    const difference = rows[0]
    if (!difference) throw new Error(`payroll_transmitted_difference ${differenceId} does not exist`)
    if (difference.status === 'acknowledged') return { id: difference.id }

    await tx.query(
      `UPDATE payroll_transmitted_difference
          SET status = 'acknowledged', acknowledged_by = $2, acknowledged_at = now(),
              reason_code_id = $3, note = $4
        WHERE id = $1 AND status = 'open'`,
      [difference.id, ctx.actorId, input.reason_code_id, note],
    )
    await tx.query(
      `INSERT INTO payroll_transmitted_difference_event
         (id, transmitted_difference_id, action, actor_id, reason_code_id, note)
       VALUES ($1, $2, 'acknowledged', $3, $4, $5)`,
      [ulid(), difference.id, ctx.actorId, input.reason_code_id, note],
    )
    return { id: difference.id }
  })
}

function mapRow(row: Record<string, unknown>): PayrollTransmittedDifferenceRow {
  const instant = (value: unknown) =>
    value instanceof Date ? value.toISOString() : String(value)
  return {
    id: String(row['id']),
    legal_entity_id: String(row['legal_entity_id']),
    person_id: String(row['person_id']),
    person_name_ar: (row['person_name_ar'] as string | null) ?? null,
    period_ref: String(row['period_ref']).trim(),
    old_settlement_id: String(row['old_settlement_id']),
    transmitted_file_id: String(row['transmitted_file_id']),
    old_net: String(row['old_net']),
    new_payroll_run_id: String(row['new_payroll_run_id']),
    new_payslip_ids: row['new_payslip_ids'] as string[],
    new_net: String(row['new_net']),
    signed_delta: String(row['signed_delta']),
    source_event_ids: row['source_event_ids'] as string[],
    status: row['status'] as PayrollTransmittedDifferenceRow['status'],
    carry_status: row['carry_status'] as PayrollTransmittedDifferenceRow['carry_status'],
    created_at: instant(row['created_at']),
    acknowledged_by: (row['acknowledged_by'] as string | null) ?? null,
    acknowledged_at: row['acknowledged_at'] == null ? null : instant(row['acknowledged_at']),
    reason_code_id: (row['reason_code_id'] as string | null) ?? null,
    note: (row['note'] as string | null) ?? null,
    settlement_component_id: (row['settlement_component_id'] as string | null) ?? null,
  }
}
