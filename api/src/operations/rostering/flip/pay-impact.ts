import {
  AmbiguousRuleResolution,
  Money,
  NoRuleResolves,
  type TargetingSubject,
} from '@tajwal/contracts'
import type pg from 'pg'
import { createMonthlyEvaluator } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { currentTx } from '../../../platform/db/tx.js'
import type { PayImpactEvaluator } from '../index.js'

/**
 * `PayImpactEvaluator` over the phase-0 `DryRunEvaluator` (spec §2.3, PRD §5.2.2's
 * «instant recalculation of pay impact»).
 *
 * WHY BEFORE AND AFTER COME OUT EQUAL IN PHASE 2. `pay_model.monthly`
 * (`kernel/rules/dry-run/monthly-evaluator.ts`) is the one evaluator phase 0 ships, and its
 * inputs are PARAMETERS on the winning rule — the basic hours, the rest entitlement, the
 * holiday allowance — because `rest_proration` does not exist until phase 5. Nothing in
 * `TargetingSubject` names a roster pattern, so the SAME subject resolves the SAME rule
 * whichever pattern the man is on. An indicative delta of zero is therefore not a bug in
 * this file; it is the honest shape of «the exact number arrives in phase 5» (spec §8) —
 * the alternative, inventing a pattern-sensitive input the template does not have, would
 * report a number nobody asked the rules engine for.
 *
 * `not_computed`, WITH A REASON, is the other honest answer — `NoRuleResolves` (no
 * `pay_model` rule matches this contract) and `AmbiguousRuleResolution` (two tie) are both
 * real halts the rules engine raises on purpose, and a screen reporting a delta of zero for
 * either would tell somebody the flip is free.
 */

type Queryable = Pick<pg.Pool, 'query'>

function queryable(): Queryable {
  return currentTx() ?? appPool()
}

type ContractSubjectRow = {
  legal_entity: string
  site: string
  department: string | null
  contract_type: string | null
  attendance_type: TargetingSubject['attendance_type']
  job_title: string | null
  grade: string | null
  nationality: string | null
  fingerprint_exempt: boolean
  person_id: string
}

async function subjectFor(contractId: string, date: string): Promise<TargetingSubject | undefined> {
  const { rows } = await queryable().query<ContractSubjectRow>(
    `SELECT le.code                AS legal_entity,
            c.site_id              AS site,
            c.department_id        AS department,
            c.contract_type_id     AS contract_type,
            c.attendance_type      AS attendance_type,
            c.job_title_id         AS job_title,
            c.grade_id             AS grade,
            p.nationality_id       AS nationality,
            p.fingerprint_exempt   AS fingerprint_exempt,
            p.id                   AS person_id
       FROM employment_contract c
       JOIN person p        ON p.id = c.person_id
       JOIN legal_entity le ON le.id = c.legal_entity_id
      WHERE c.id = $1`,
    [contractId],
  )
  const row = rows[0]
  if (!row) return undefined
  return {
    legal_entity: row.legal_entity,
    site: row.site,
    department: row.department ?? undefined,
    contract_type: row.contract_type ?? undefined,
    attendance_type: row.attendance_type ?? undefined,
    job_title: row.job_title ?? undefined,
    grade: row.grade ?? undefined,
    nationality: row.nationality ?? undefined,
    fingerprint_exempt: row.fingerprint_exempt,
    tags: [],
    person_id: row.person_id,
    date,
  }
}

/**
 * The system rule set GOVERNING `date` for the subject's legal entity — resolver.ts's own
 * query, scoped to one id. `status IN ('active', 'superseded')`: a superseded set still
 * governs the window it closed at (PD-351, PRD AD-2). `ORDER BY s.version DESC LIMIT 1` is
 * now redundant under `rule_set_system_windows_disjoint` (0406) — at most one row can
 * govern a date — but it is kept so the query's intent survives the constraint.
 */
async function activeSystemRuleSetId(legalEntityCode: string, date: string): Promise<string | undefined> {
  const { rows } = await queryable().query<{ id: string }>(
    `SELECT s.id
       FROM rule_set s
       JOIN legal_entity le ON le.id = s.legal_entity_id
      WHERE le.code = $1
        AND s.kind = 'system'
        AND s.status IN ('active', 'superseded')
        AND s.effective_from <= $2::date
        AND (s.effective_to IS NULL OR $2::date < s.effective_to)
      ORDER BY s.version DESC
      LIMIT 1`,
    [legalEntityCode, date],
  )
  return rows[0]?.id
}

function periodStart(period: string): string {
  return `${period}-01`
}

export function createPayImpactEvaluator(): PayImpactEvaluator {
  const evaluator = createMonthlyEvaluator()

  return {
    name: 'MonthlyDryRunPayImpact',
    async indicative(employmentContractId, periods) {
      const results: Array<{
        employment_contract_id: string
        period: string
        status: 'indicative' | 'not_computed'
        amount_before: string | null
        amount_after: string | null
        delta: string | null
        reason: string | null
      }> = []

      for (const period of periods) {
        const date = periodStart(period)
        try {
          const subject = await subjectFor(employmentContractId, date)
          if (!subject) {
            results.push({
              employment_contract_id: employmentContractId,
              period,
              status: 'not_computed',
              amount_before: null,
              amount_after: null,
              delta: null,
              reason: `employment contract ${employmentContractId} does not exist`,
            })
            continue
          }

          const ruleSetId = await activeSystemRuleSetId(subject.legal_entity, date)
          if (!ruleSetId) {
            results.push({
              employment_contract_id: employmentContractId,
              period,
              status: 'not_computed',
              amount_before: null,
              amount_after: null,
              delta: null,
              reason: 'no active system rule set — the exact figure arrives in phase 5',
            })
            continue
          }

          // Before and after resolve the SAME subject: `TargetingSubject` carries no
          // roster-pattern attribute, and neither does `pay_model.monthly`'s parameter
          // set (phase 0). The delta is therefore honestly zero — see the file header.
          const { amount } = await evaluator.evaluate(ruleSetId, subject, period)
          results.push({
            employment_contract_id: employmentContractId,
            period,
            status: 'indicative',
            amount_before: amount.toString(),
            amount_after: amount.toString(),
            delta: Money.zero(amount.scale).toString(),
            reason: null,
          })
        } catch (error) {
          const reason =
            error instanceof NoRuleResolves
              ? 'no pay_model rule resolves for this contract — the exact figure arrives in phase 5'
              : error instanceof AmbiguousRuleResolution
                ? 'two pay_model rules tie at the same scope and priority — resolution halted'
                : error instanceof Error
                  ? error.message
                  : 'the pay impact could not be computed'
          results.push({
            employment_contract_id: employmentContractId,
            period,
            status: 'not_computed',
            amount_before: null,
            amount_after: null,
            delta: null,
            reason,
          })
        }
      }

      return results
    },
  }
}
