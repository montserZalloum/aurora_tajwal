import {
  DOMAIN_ERROR_CODES,
  DomainError,
  Hours,
  gracePolicyParameters,
} from '@tajwal/contracts'
import { recordSubject } from '../../../kernel/identity/index.js'
import { createResolver } from '../../../kernel/rules/index.js'
import type { Tx } from '../../../platform/db/tx.js'

export type DiscretionCeiling = {
  ceilingSeconds: number
  ruleId: string | null
  discretionCeilingHours: string
}

/** Resolve the same BR-16 rule used by payroll and segment-conflict resolution. */
export async function resolveDiscretionCeiling(
  tx: Tx,
  recordId: string,
  entryDate: string,
): Promise<DiscretionCeiling | null> {
  const subject = await recordSubject(tx, recordId)
  if (!subject) return null
  const resolution = await createResolver().resolve('grace_policy', subject, entryDate)
  const params = gracePolicyParameters.parse(resolution.parameters)
  return {
    ceilingSeconds: Hours.fromDecimalHours(params.discretion_ceiling_hours).seconds,
    ruleId: resolution.rule.id,
    discretionCeilingHours: params.discretion_ceiling_hours,
  }
}

/**
 * R8's shared base-change check. A signed discretion is retained when clocks move; the new
 * base must still permit every stored positive delta under the resolved BR-16 ceiling.
 */
export async function recheckDiscretionsAgainstBase(
  tx: Tx,
  recordId: string,
  newBaseSeconds: number,
  ceiling: DiscretionCeiling,
  context: { queueItemId: string | null; act: string },
): Promise<void> {
  const { rows } = await tx.query<{
    id: string
    reason_code_id: string | null
    to_seconds: number
    from_seconds: number
  }>(
    `SELECT id, reason_code_id, to_seconds, from_seconds
       FROM attendance_adjustment
      WHERE attendance_record_id = $1 AND kind = 'discretion'
      ORDER BY at, seq, id`,
    [recordId],
  )
  for (const row of rows) {
    const delta = row.to_seconds - row.from_seconds
    if (delta > ceiling.ceilingSeconds) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.DiscretionCeilingExceededOnResolution,
        status: 409,
        messageAr:
          `التعديل التقديري المعتمد يتجاوز السقف (${ceiling.discretionCeilingHours} ساعة) ` +
          `على الساعات الجديدة — عدّل التقدير أولاً`,
        messageEn:
          `attendance_record ${recordId}: the approved discretion ${row.id} adds ${delta}s, ` +
          `above the resolved ceiling of ${ceiling.ceilingSeconds}s, on the new base of ` +
          `${newBaseSeconds}s. Revise it before this ${context.act}.`,
        details: {
          attendance_record_id: recordId,
          queue_item_id: context.queueItemId,
          attendance_adjustment_id: row.id,
          reason_code_id: row.reason_code_id,
          previous_base_seconds: { seconds: row.from_seconds },
          new_base_seconds: { seconds: newBaseSeconds },
          excess_seconds: { seconds: delta },
          ceiling_seconds: { seconds: ceiling.ceilingSeconds },
          ceiling_rule_id: ceiling.ruleId,
          discretion_ceiling_hours: ceiling.discretionCeilingHours,
        },
      })
    }
  }
}
