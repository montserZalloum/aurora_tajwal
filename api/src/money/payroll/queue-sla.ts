import type { QueueKind } from '@tajwal/contracts'
import { resolveQueueSlaForEntity, type QueueItemSla } from '../../operations/attendance/index.js'

/**
 * The SLA a PAYROLL queue item carries (P5-FIX-19, PD-426).
 *
 * Every phase-5 writer (`negative_net`, `tax_brackets_missing`, `roster_exceeds_nominal`,
 * `cycle_window_breach`, `cross_statement_duplicate`, `advance_reconciliation_gap`,
 * `advance_recovery`) had raised its item with a LITERAL `{blocksClose, queueSlaRuleId:
 * null}` — the client-side constant PD-122 abolished for phase 3. The `queue_sla` rule the
 * entity resolves is the one source: the rule id is the «لماذا هذا الرقم» handle
 * (`review_queue_item.queue_sla_rule_id`, 0302), `due_at` follows `due_after_hours`, and
 * `blocks_close` is the rule's (spec §1.10: the phase-5 kinds ship `blocks_close = true`
 * except `advance_recovery`). When no rule set is active the answer is the honest null —
 * exactly phase 3's `queueItemSlaFor`.
 *
 * `blocksCloseWhenUnresolved` keeps each writer's own default only for that no-rule case, so
 * a bare test world (no rule layer) behaves as before.
 */
export async function payrollQueueSlaFor(
  tx: { query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> },
  legalEntityId: string,
  kind: QueueKind,
  blocksCloseWhenUnresolved: boolean,
): Promise<QueueItemSla> {
  const { rows: entity } = await tx.query('SELECT code FROM legal_entity WHERE id = $1', [legalEntityId])
  const code = entity[0]?.['code']
  const resolved = typeof code === 'string' ? await resolveQueueSlaForEntity(code, kind) : null
  if (!resolved) {
    return { dueAfterHours: null, escalatesToRoleId: null, blocksClose: blocksCloseWhenUnresolved, queueSlaRuleId: null }
  }
  const { rows: role } = await tx.query('SELECT id FROM role WHERE code = $1', [resolved.sla.escalates_to_role])
  const roleId = role[0]?.['id']
  return {
    dueAfterHours: resolved.sla.due_after_hours,
    escalatesToRoleId: typeof roleId === 'string' ? roleId : null,
    blocksClose: resolved.sla.blocks_close,
    queueSlaRuleId: resolved.ruleId,
  }
}
