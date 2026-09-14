import { describe, expect, it } from 'vitest'
import type { ClassificationSummaryQuery } from '@tajwal/contracts'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createClassificationSummaryService } from '../../../src/operations/classification/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2, `gates/p4/summary-row-count.spec.ts`:
 *
 *   > `/classification/summary` totals equal the sum over all rows of the scope regardless of
 *   > pagination; `total_row_count` stated; authorised and unauthorised overtime reported
 *   > separately (`INV-9`).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createClassificationSummaryService().summary(…)` throws
 *   `owedBy('ClassificationSummaryService', 'P4-T10')`.
 * - **Reaches the writer.** T10 computes the totals server-side from `day_classification`; the
 *   fixtures seed the attendance records and the day rows (the SUBJECTS), never a summary and
 *   never a total.
 * - **Golden not from the SUT.** The rows' bucket values are hand-written as INPUTS; the
 *   EXPECTED totals are the arithmetic over those inputs (INV-9), and the row count is a count
 *   of the seeded rows — neither is read from the service before the assertion.
 * - **Negative control is reachable.** One row carries 2,700 s authorised + 900 s
 *   unauthorised overtime, so a summary that folded the two halves together fails the
 *   separate-report assertion; a summary over only the first page would report 8 h actual, not
 *   17 h.
 * - **Pins sourced.** spec §4's `{rows, totals, total_row_count}` shape; CONVENTIONS §4
 *   (aggregates compute over the full set and state their row count); INV-9.
 * - **Tenancy.** The scope context is built from the seeded org's OWN `legalEntityId`
 *   (`org.legalEntityId`), not a literal; the mandatory scope predicate is CONVENTIONS §4.
 *   The HTTP tenancy probe lives in `api-decide.spec.ts`.
 */

const HOUR = 3600

async function seedSummaryWorld(): Promise<{
  ctx: ScopeContext
  query: ClassificationSummaryQuery
  contractId: string
}> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8 })

  const dates = ['2026-05-14', '2026-05-15']
  const recordIds: string[] = []
  for (const date of dates) {
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: date,
      payableSeconds: 8 * HOUR,
    })
    recordIds.push(record.id)
  }

  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ('RS-P4-SUM', $1, 'p4 summary', 'system', 'draft', 1, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [org.legalEntityId],
  )
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
     VALUES ('CRUN-P4-SUM', $1, 'contract', $2, '2026-05', 'manual', 'running', 'RS-P4-SUM')`,
    [org.legalEntityId, contract.id],
  )
  // INPUTS: row 1 is 8 h basic; row 2 is 8 h basic + 1 h overtime, split 2,700/900.
  const inputs = [
    { actual: 8 * HOUR, basic: 8 * HOUR, overtime: 0, authorised: 0, unauthorised: 0 },
    { actual: 9 * HOUR, basic: 8 * HOUR, overtime: HOUR, authorised: 2700, unauthorised: 900 },
  ]
  for (const [index, input] of inputs.entries()) {
    await ownerPool().query(
      `INSERT INTO day_classification
         (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
          roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
          rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
          unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
          rule_set_version, trace_id, classification_source, standard_day_applied,
          qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
          computed_by_run_id)
         VALUES ('DC-SUM-' || $1, $2, $1, $3, $4, $5::date, 28800, 'work', $6, $7, $8, 0, 0, 0,
                 $9, $10, false, NULL, 'RS-P4-SUM', 1, NULL, 'roster_comparison', false, true,
                 '{}'::jsonb, NULL, 'p4-sum-' || $1, 'CRUN-P4-SUM')`,
      [
        recordIds[index],
        org.legalEntityId,
        contract.id,
        person.id,
        dates[index],
        input.actual,
        input.basic,
        input.overtime,
        input.authorised,
        input.unauthorised,
      ],
    )
  }

  const ctx: ScopeContext = {
    principal: {
      userAccountId: 'p4-t10',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId: org.legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    asOf: '2026-05-31',
  }
  return { ctx, query: { contract: contract.id, period: '2026-05' }, contractId: contract.id }
}

describe('summary-row-count · server-side totals with the row count stated (INV-9)', () => {
  it('totals the whole scope and reports authorised and unauthorised overtime separately', async () => {
    const { ctx, query, contractId } = await seedSummaryWorld()

    // RED HERE: the factory throws `owedBy('ClassificationSummaryService', 'P4-T10')`.
    const summary = await createClassificationSummaryService().summary(ctx, query)

    expect(summary.total_row_count).toBe(2)
    expect(summary.rows).toHaveLength(1)
    const row = summary.rows[0]!
    expect(row.employment_contract_id).toBe(contractId)
    expect(row.actual.seconds).toBe(17 * HOUR)
    expect(row.basic.seconds).toBe(16 * HOUR)
    expect(row.overtime_authorised.seconds).toBe(2700)
    expect(row.overtime_unauthorised.seconds).toBe(900)
    expect(summary.totals.actual.seconds).toBe(17 * HOUR)
    expect(summary.totals.overtime_authorised.seconds).toBe(2700)
    expect(summary.totals.overtime_unauthorised.seconds).toBe(900)
  })
})
