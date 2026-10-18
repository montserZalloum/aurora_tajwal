import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type {
  AcknowledgeTransmittedDifferenceInput,
  PayrollTransmittedDifferenceRow,
  PayrollTransmittedDifferencesResponse,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { payrollVersionOrder } from '../version-order.js'

type PayrollDifferenceWriteContext = WriteContext & { scope: ScopeContext }

export async function listPayrollTransmittedDifferences(
  ctx: ScopeContext,
): Promise<PayrollTransmittedDifferencesResponse> {
  const base = {
    text: `SELECT visible_differences.* FROM (
       SELECT DISTINCT d.id, d.legal_entity_id, d.accounting_period_id, d.pay_cycle_id,
            d.person_id, p.name_ar AS person_name_ar,
            trim(d.period_ref) AS period_ref,
            d.old_settlement_id, d.transmitted_file_id, d.old_net::text AS old_net,
            d.new_payroll_run_id, d.new_payslip_ids, d.new_net::text AS new_net,
            d.already_carried_amount::text AS already_carried_amount,
            d.signed_delta::text AS signed_delta, d.source_event_ids, d.status,
            d.created_at, d.acknowledged_by, d.acknowledged_at, d.reason_code_id, d.note,
            d.superseded_by, d.superseded_at,
            subject_scope.department_id, subject_scope.site_id,
            component.id AS settlement_component_id,
            CASE WHEN component.id IS NOT NULL THEN 'linked'
                 WHEN d.status = 'superseded' THEN 'superseded'
                 WHEN d.status = 'open' THEN 'open'
                 ELSE 'acknowledged' END AS carry_status
       FROM payroll_transmitted_difference d
       JOIN person p ON p.id = d.person_id
       JOIN LATERAL (
         SELECT DISTINCT ec.department_id, ec.site_id
           FROM settlement source_settlement
           CROSS JOIN LATERAL unnest(source_settlement.payslip_ids) AS source_slip_id(id)
           JOIN payslip old_slip ON old_slip.id = source_slip_id.id
           JOIN payroll_run old_run ON old_run.id = old_slip.payroll_run_id
           JOIN employment_contract ec ON ec.id = old_slip.employment_contract_id
          WHERE source_settlement.id = d.old_settlement_id
            AND old_slip.person_id = d.person_id
            AND trim(old_slip.period_ref) = trim(d.period_ref)
            AND (
              (d.accounting_period_id IS NOT NULL
                AND old_run.accounting_period_id = d.accounting_period_id
                AND old_run.pay_cycle_id IS NULL)
              OR (d.pay_cycle_id IS NOT NULL
                AND old_run.pay_cycle_id = d.pay_cycle_id)
            )
       ) subject_scope ON true
      LEFT JOIN LATERAL (
        SELECT linked_component.id
          FROM payslip_line linked_component
          JOIN payslip linked_slip ON linked_slip.id = linked_component.payslip_id
          JOIN payroll_run linked_run ON linked_run.id = linked_slip.payroll_run_id
         WHERE linked_component.payroll_transmitted_difference_id = d.id
           AND linked_component.adjustment_status IS DISTINCT FROM 'cancelled'
         ORDER BY ${payrollVersionOrder('linked_run')}, linked_component.sequence DESC,
                  linked_component.id DESC
         LIMIT 1
      ) component ON true
      ) AS visible_differences WHERE TRUE`,
    values: [] as unknown[],
  }
  const query = scoped(base, ctx, differenceScopeColumns(ctx, 'visible_differences'))
  query.text += ' ORDER BY period_ref, person_id, created_at, id'
  const { rows } = await appPool().query<Record<string, unknown>>(query.text, query.values)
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
    const base = {
      text: `SELECT visible_difference.id, visible_difference.status, visible_difference.legal_entity_id,
                    visible_difference.department_id, visible_difference.site_id
        FROM (
        SELECT d.id, d.status, d.legal_entity_id, subject_scope.department_id, subject_scope.site_id
        FROM payroll_transmitted_difference d
        JOIN LATERAL (
          SELECT DISTINCT ec.department_id, ec.site_id
            FROM settlement source_settlement
            CROSS JOIN LATERAL unnest(source_settlement.payslip_ids) AS source_slip_id(id)
            JOIN payslip old_slip ON old_slip.id = source_slip_id.id
            JOIN payroll_run old_run ON old_run.id = old_slip.payroll_run_id
            JOIN employment_contract ec ON ec.id = old_slip.employment_contract_id
           WHERE source_settlement.id = d.old_settlement_id
             AND old_slip.person_id = d.person_id
             AND trim(old_slip.period_ref) = trim(d.period_ref)
             AND (
               (d.accounting_period_id IS NOT NULL
                 AND old_run.accounting_period_id = d.accounting_period_id
                 AND old_run.pay_cycle_id IS NULL)
               OR (d.pay_cycle_id IS NOT NULL AND old_run.pay_cycle_id = d.pay_cycle_id)
             )
        ) subject_scope ON true
       WHERE d.id = $1
       ) AS visible_difference WHERE TRUE`,
      values: [differenceId] as unknown[],
    }
    const visible = scoped(base, ctx.scope, differenceScopeColumns(ctx.scope, 'visible_difference'))
    const { rows: visibleRows } = await tx.query<{
      id: string
      status: string
      legal_entity_id: string
    }>(visible.text, visible.values)
    if (!visibleRows[0]) throw new Error(`payroll_transmitted_difference ${differenceId} does not exist`)
    const { rows: lockedRows } = await tx.query<{
      id: string
      status: string
      legal_entity_id: string
    }>(
      `SELECT id, status, legal_entity_id FROM payroll_transmitted_difference
        WHERE id = $1 FOR UPDATE`,
      [differenceId],
    )
    const difference = lockedRows[0]
    if (!difference || difference.legal_entity_id !== visibleRows[0].legal_entity_id) {
      throw new Error(`payroll_transmitted_difference ${differenceId} does not exist`)
    }
    if (difference.status === 'acknowledged') return { id: difference.id }
    if (difference.status === 'superseded') {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 409,
        messageAr: 'هذا الفرق استُبدل بفرق أحدث ولا يمكن إقراره أو ربطه',
        messageEn: 'this difference was superseded by a newer difference and is no longer actionable',
        details: { reason: 'payroll_transmitted_difference_superseded', id: difference.id },
      })
    }

    const { rows: reasons } = await tx.query<{ id: string }>(
      `SELECT id FROM reason_code
        WHERE id = $1 AND legal_entity_id = $2 AND domain = 'payroll' AND retired_at IS NULL`,
      [input.reason_code_id, difference.legal_entity_id],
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

    await tx.query(
      `UPDATE payroll_transmitted_difference
          SET status = 'acknowledged', acknowledged_by = $2, acknowledged_at = clock_timestamp(),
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
    accounting_period_id: (row['accounting_period_id'] as string | null) ?? null,
    pay_cycle_id: (row['pay_cycle_id'] as string | null) ?? null,
    person_name_ar: (row['person_name_ar'] as string | null) ?? null,
    period_ref: String(row['period_ref']).trim(),
    old_settlement_id: String(row['old_settlement_id']),
    transmitted_file_id: String(row['transmitted_file_id']),
    old_net: String(row['old_net']),
    new_payroll_run_id: String(row['new_payroll_run_id']),
    new_payslip_ids: row['new_payslip_ids'] as string[],
    new_net: String(row['new_net']),
    already_carried_amount: String(row['already_carried_amount']),
    signed_delta: String(row['signed_delta']),
    source_event_ids: row['source_event_ids'] as string[],
    status: row['status'] as PayrollTransmittedDifferenceRow['status'],
    carry_status: row['carry_status'] as PayrollTransmittedDifferenceRow['carry_status'],
    created_at: instant(row['created_at']),
    acknowledged_by: (row['acknowledged_by'] as string | null) ?? null,
    acknowledged_at: row['acknowledged_at'] == null ? null : instant(row['acknowledged_at']),
    reason_code_id: (row['reason_code_id'] as string | null) ?? null,
    note: (row['note'] as string | null) ?? null,
    superseded_by: (row['superseded_by'] as string | null) ?? null,
    superseded_at: row['superseded_at'] == null ? null : instant(row['superseded_at']),
    settlement_component_id: (row['settlement_component_id'] as string | null) ?? null,
  }
}

function differenceScopeColumns(
  ctx: ScopeContext,
  alias: string,
): { legal_entity?: string; department?: string; site?: string } {
  const kinds = new Set(ctx.scopes.map((scope) => scope.kind))
  if (kinds.size === 0) return { legal_entity: `${alias}.legal_entity_id` }
  return {
    ...(kinds.has('legal_entity') ? { legal_entity: `${alias}.legal_entity_id` } : {}),
    ...(kinds.has('department') ? { department: `${alias}.department_id` } : {}),
    ...(kinds.has('site') ? { site: `${alias}.site_id` } : {}),
  }
}
