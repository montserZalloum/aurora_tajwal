import { otAuthorizationParameters, type OtPolicyNotRequiredFinding, type OtPolicyReportResponse } from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { createResolver } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { scopedByLegalEntity } from './authorisation-support.js'

/**
 * P3-T10 owns this file. See `queues/escalation.job.ts`'s header for why the two free
 * functions were split out of the barrel before this wave: they were the only reason two
 * lanes would have had to edit one file.
 *
 * `GET /api/overtime-authorizations/policy-report?period=` — the `not_required` section of
 * the completeness report (spec §4, added under PD-145).
 *
 * `OtPolicyReportResponse` and `OtPolicyNotRequiredFinding` were fully typed in
 * `authorisation.ts` and no §4 row returned them, so `per-department-policy`'s «`not_required`
 * appears on the completeness report» was unwritable as HTTP. It is a warning and never an
 * error: `not_required` is a legal configuration the client asked for in as many words, and
 * refusing to activate a rule set containing one would be the system arguing with its owner.
 * Reporting it every time, with the hours it let through beside it, is the whole control.
 *
 * `per-department-policy.spec.ts:489` calls the ROUTE, not this function, so the controller
 * P3-T10 registers is what makes the spec green; this signature is what the controller calls.
 *
 * DOMAIN CONSTRAINT 13: `finding.rule_id` is the DEPARTMENT-scope rule id that actually won,
 * so every department is resolved through the SAME `createResolver()` path
 * `overtime-coverage-reader.ts` uses — never a direct read of `rule` rows — because a
 * department rule beats the kept system default regardless of priority and only the resolver
 * knows that. `overtime_without_cover` is the honest ZERO `pay-impact.ts` returns for the
 * identical situation (phase 4's classification has not landed, and no source states that
 * formula independently of an implementation — CONVENTIONS §5's ban on inventing a golden
 * number applies to a real endpoint's own answer as much as to a test's).
 */
export async function otPolicyReport(ctx: ScopeContext, period: string): Promise<OtPolicyReportResponse> {
  const pool = appPool()

  // P3-T10 REWORK item 4: `LIMIT 1` used to stand in for "the one legal_entity row", but
  // `legal_entity_one_default` (`0003:23-24`) only caps the table at one row FLAGGED
  // default — it does not cap the table itself, and «الشركة» is a reserved dimension every
  // scoped table carries. The DEPARTMENTS below are already scoped to the CALLER's own
  // entity (`scopedByLegalEntity`); resolving their rules against `ctx.principal.legalEntityId`
  // too, the same way `queue.service.ts`'s `kindsRail` reads its own legal entity, is what
  // keeps the two halves of this report about the same entity once a second one exists.
  const { rows: legalEntityRows } = await pool.query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = $1',
    [ctx.principal.legalEntityId],
  )
  const legalEntityCode = legalEntityRows[0]?.code
  if (!legalEntityCode) {
    throw new Error(`otPolicyReport: no legal_entity row for id ${ctx.principal.legalEntityId}`)
  }

  const asOfDate = `${period}-01`

  const departmentQuery = scopedByLegalEntity(
    {
      text: `SELECT d.id, d.name_ar
               FROM department d
              WHERE d.opened_on <= $1::date
                AND (d.closed_on IS NULL OR d.closed_on > $1::date)`,
      values: [asOfDate],
    },
    ctx,
    'd.legal_entity_id',
  )
  const { rows: departments } = await pool.query<{ id: string; name_ar: string }>(
    departmentQuery.text,
    departmentQuery.values,
  )

  const resolver = createResolver()
  const rows: OtPolicyNotRequiredFinding[] = []

  for (const department of departments) {
    const resolution = await resolver.resolve(
      'ot_authorization',
      { legal_entity: legalEntityCode, department: department.id, tags: [], date: asOfDate },
      asOfDate,
    )
    const params = otAuthorizationParameters.parse(resolution.parameters)
    if (params.mode !== 'not_required') continue

    const { rows: contractRows } = await pool.query<{ contract_count: string }>(
      `SELECT count(*)::text AS contract_count
         FROM employment_contract
        WHERE department_id = $1
          AND overtime_eligible = true
          AND effective_from < ($2::date + interval '1 month')
          AND (effective_to IS NULL OR effective_to > $2::date)`,
      [department.id, asOfDate],
    )

    rows.push({
      severity: 'warning',
      department_id: department.id,
      department_name_ar: department.name_ar,
      mode: 'not_required',
      rule_id: resolution.rule.id,
      period,
      contract_count: Number(contractRows[0]?.contract_count ?? '0'),
      // See the file header: phase 4's classification has not landed, so this is the honest
      // zero rather than an invented formula over `payable_seconds` (which is not overtime).
      overtime_without_cover: { seconds: 0 },
      fix_link: `/admin/rule-editor?set=${resolution.rule.ruleSetId}&rule=${resolution.rule.id}`,
    })
  }

  return {
    rows,
    total_row_count: rows.length,
    totals: {
      not_required_count: rows.length,
      department_count: departments.length,
      overtime_without_cover: {
        seconds: rows.reduce((sum, finding) => sum + finding.overtime_without_cover.seconds, 0),
      },
    },
  }
}
