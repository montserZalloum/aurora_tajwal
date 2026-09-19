import { ROLE_ID } from '../access-control.js'
import { ownerPool } from '../owner-pool.js'
import { p6Id } from './keys.js'

/**
 * The default `close_policy` (spec §1.3, §6; PD-455, PD-471; gate.md §3 item 7):
 * `department_id NULL` — the legal entity's default — target day 3, proposer
 * `payroll_accountant`, approver `hr`, `alert_days_before` 2 (column default),
 * `working_hours_only` false (column default), `valid_from` 2026-01-01.
 *
 * DIRECT ROW: `ClosePolicyService` (spec §4) has `list`/`update`/`resolveFor`/
 * `runCloseTargetAlerts` and no `create` — `update(id, ...)` is a PUT against an id
 * that must already exist, and `resolveFor` FABRICATES a "shipped default" object
 * (`CLOSE_POLICY_SHIPPED_DEFAULT_PREFIX`) when no row is configured rather than
 * writing one (`close-policy.service.ts`'s own header). Spec §6 asks for a REAL
 * configured row (target day 3), not the shipped default's target day
 * (`payroll_setting.close_target_day`, defaulting to 5) — so this is the same
 * "reference load, direct row" idiom `p5`'s tax brackets and SS bounds use, id from
 * `p6Id`, `ON CONFLICT DO NOTHING`.
 */
export async function loadClosePolicies(): Promise<void> {
  await ownerPool().query(
    `INSERT INTO close_policy
       (id, legal_entity_id, department_id, proposer_role_id, approver_role_id,
        target_day_of_month, alert_days_before, working_hours_only, valid_from, valid_to)
     SELECT $1, default_legal_entity_id(), NULL, $2, $3, 3, 2, false, '2026-01-01'::date, NULL
     ON CONFLICT (id) DO NOTHING`,
    [p6Id('close_policy', 'default'), ROLE_ID('payroll_accountant'), ROLE_ID('hr')],
  )
}
