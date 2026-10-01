import { describe, expect, it } from 'vitest'
import { seedPayrollMonthFixture, seedPayrollRuleLayer, P5_PERIOD_MAY, seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { drainClassificationRequests } from '../../../src/operations/classification/request-drain.js'
import { sweepClassificationCoverageGaps } from '../../../src/operations/classification/coverage-reconcile.js'

describe('classifier version freshness', () => {
  it('marks old live rows stale, sweeps them current, and leaves proposed or closed old rows unchanged', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [4, 5],
      zeroSecondDays: [6],
    })
    // The seed helper's direct classification run does not consume the 0405 refresh
    // generation; isolate classifier-version drift from that independent stale signal.
    await ownerPool().query(
      `INSERT INTO rostering_refresh_consumption
         (employment_contract_id, period, consumer, consumed_generation)
       SELECT q.employment_contract_id, q.period, 'classification', q.generation
         FROM rostering_projection_refresh_queue q
        WHERE q.employment_contract_id = $1 AND q.period = $2
       ON CONFLICT (employment_contract_id, period, consumer) DO UPDATE
         SET consumed_generation = GREATEST(
           rostering_refresh_consumption.consumed_generation,
           EXCLUDED.consumed_generation
         )`,
      [month.contract.id, P5_PERIOD_MAY],
    )
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })

    const { rows: dayRows } = await ownerPool().query<{ id: string; attendance_record_id: string }>(
      `SELECT dc.id, dc.attendance_record_id
         FROM day_classification dc
        WHERE dc.employment_contract_id = $1
          AND dc.entry_date BETWEEN $2::date AND $3::date
        ORDER BY dc.entry_date`,
      [month.contract.id, '2026-05-01', '2026-05-31'],
    )
    expect(dayRows).toHaveLength(3)
    await ownerPool().query(
      `UPDATE day_classification
          SET classifier_version = 0, rule_set_version = rule_set_version - 1,
              input_hash = 'legacy-pre-version-hash'
        WHERE id = ANY($1::text[])`,
      [dayRows.map((row) => row.id)],
    )

    const read = async () => {
      const { rows } = await ownerPool().query<{
        records: number
        classified: number
        missing: number
        stale: number
        halted: number
      }>(
        `SELECT records, classified, missing, stale, halted
           FROM classification_coverage($1::text[], $2::date, $3::date)`,
        [[month.contract.id], '2026-05-01', '2026-05-31'],
      )
      return rows[0]
    }

    expect(await ownerPool().query('SELECT public.classifier_version() AS version')).toMatchObject({
      rows: [{ version: 2 }],
    })
    expect(await read()).toEqual({ records: 3, classified: 3, missing: 0, stale: 3, halted: 0 })
    expect(await sweepClassificationCoverageGaps()).toBeGreaterThanOrEqual(1)
    await drainClassificationRequests()
    const { rows: drainedRequest } = await ownerPool().query<{
      status: string
      attempts: number
      last_error_code: string | null
      last_error: string | null
    }>(
      `SELECT status, attempts, last_error_code, last_error FROM classification_request
        WHERE scope_kind = 'department' AND scope_ref = $1 AND period = $2`,
      [month.department.id, P5_PERIOD_MAY],
    )
    expect(drainedRequest[0]).toMatchObject({ status: 'complete' })
    const { rows: healedRows } = await ownerPool().query<{ classifier_version: number; rule_set_version: number }>(
      `SELECT classifier_version, rule_set_version
         FROM day_classification WHERE id = ANY($1::text[])`,
      [dayRows.map((row) => row.id)],
    )
    expect(healedRows.every((row) => row.classifier_version === 2 && row.rule_set_version >= 1)).toBe(true)
    expect(await read()).toEqual({ records: 3, classified: 3, missing: 0, stale: 0, halted: 0 })
    const { rows: sweepRequests } = await ownerPool().query<{ count: number; source_kind: string }>(
      `SELECT count(*)::int AS count, min(source_kind) AS source_kind
         FROM classification_request WHERE scope_kind = 'department' AND scope_ref = $1 AND period = $2`,
      [month.department.id, P5_PERIOD_MAY],
    )
    expect(sweepRequests[0]).toEqual({ count: 1, source_kind: 'sweep' })

    const proposer = await seedUser({ login: 'classifier-version-proposer' })
    const approver = await seedUser({ login: 'classifier-version-approver' })
    await ownerPool().query(
      `UPDATE day_classification
          SET classifier_version = 0, rule_set_version = rule_set_version - 1
        WHERE id = ANY($1::text[])`,
      [dayRows.map((row) => row.id)],
    )
    await ownerPool().query(
      `UPDATE accounting_period
          SET status = 'proposed', proposed_by = $2, approved_by = NULL,
              proposed_at = now(), approved_at = NULL, closed_at = NULL
        WHERE department_id = $1 AND year_month = $3`,
      [month.department.id, proposer.id, P5_PERIOD_MAY],
    )
    expect(await read()).toEqual({ records: 3, classified: 3, missing: 0, stale: 0, halted: 0 })
    const { rows: proposedBefore } = await ownerPool().query(
      `SELECT id, classifier_version, rule_set_id, rule_set_version, input_hash, computed_at
         FROM day_classification WHERE id = ANY($1::text[]) ORDER BY id`,
      [dayRows.map((row) => row.id)],
    )
    expect(await sweepClassificationCoverageGaps()).toBe(0)
    const { rows: proposedAfter } = await ownerPool().query(
      `SELECT id, classifier_version, rule_set_id, rule_set_version, input_hash, computed_at
         FROM day_classification WHERE id = ANY($1::text[]) ORDER BY id`,
      [dayRows.map((row) => row.id)],
    )
    expect(proposedAfter).toEqual(proposedBefore)

    await ownerPool().query(
      `UPDATE accounting_period
          SET status = 'open', proposed_by = NULL, proposed_at = NULL
        WHERE department_id = $1 AND year_month = $2`,
      [month.department.id, P5_PERIOD_MAY],
    )
    await ownerPool().query(
      `UPDATE day_classification
          SET classifier_version = 0, rule_set_version = rule_set_version - 1
        WHERE id = ANY($1::text[])`,
      [dayRows.map((row) => row.id)],
    )
    const { rows: closedBefore } = await ownerPool().query(
      `SELECT id, classifier_version, rule_set_id, rule_set_version, input_hash, computed_at
         FROM day_classification WHERE id = ANY($1::text[]) ORDER BY id`,
      [dayRows.map((row) => row.id)],
    )
    await ownerPool().query(
      `UPDATE accounting_period
          SET status = 'closed', approved_by = $2, approved_at = now(), closed_at = now()
        WHERE department_id = $1 AND year_month = $3`,
      [month.department.id, approver.id, P5_PERIOD_MAY],
    )
    expect(await read()).toEqual({ records: 3, classified: 3, missing: 0, stale: 0, halted: 0 })
    expect(await sweepClassificationCoverageGaps()).toBe(0)
    const { rows: requestCount } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM classification_request
        WHERE scope_kind = 'department' AND scope_ref = $1 AND period = $2`,
      [month.department.id, P5_PERIOD_MAY],
    )
    expect(requestCount[0]?.count).toBe(1)
    expect(await read()).toEqual({ records: 3, classified: 3, missing: 0, stale: 0, halted: 0 })
    expect(await sweepClassificationCoverageGaps()).toBe(0)
    const { rows: closedAfter } = await ownerPool().query(
      `SELECT id, classifier_version, rule_set_id, rule_set_version, input_hash, computed_at
         FROM day_classification WHERE id = ANY($1::text[]) ORDER BY id`,
      [dayRows.map((row) => row.id)],
    )
    expect(closedAfter).toEqual(closedBefore)
  })
})
