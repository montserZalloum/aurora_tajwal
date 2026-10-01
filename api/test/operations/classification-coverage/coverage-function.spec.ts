import { describe, expect, it } from 'vitest'
import { seedPayrollMonthFixture, P5_PERIOD_MAY, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * 0408's shared SQL coverage contract (phase-4 §2.9, PD-436). The source records and
 * day rows come from the real payroll/classification fixtures; the controlled mutations
 * below model drift, a queued refresh, and a per-subject runner halt.
 */
describe('classification_coverage SQL functions', () => {
  it('counts live records, gaps, stale refreshes, typed zeroes and latest-run halts', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [4, 5],
      zeroSecondDays: [6],
    })
    const { rows: attendance } = await ownerPool().query<{
      id: string
      entry_date: string
      payable_seconds: number
      classification_id: string | null
    }>(
      `SELECT ar.id, to_char(ar.entry_date, 'YYYY-MM-DD') AS entry_date,
              ar.payable_seconds, dc.id AS classification_id
         FROM attendance_record ar
         LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.employment_contract_id = $1 AND ar.entry_date BETWEEN $2::date AND $3::date
        ORDER BY ar.entry_date`,
      [month.contract.id, '2026-05-01', '2026-05-31'],
    )
    expect(attendance).toHaveLength(3)
    expect(attendance.find((row) => row.entry_date === '2026-05-06')?.payable_seconds).toBe(0)
    expect(attendance.every((row) => row.classification_id !== null)).toBe(true)

    // The fixture's direct classification run does not own the 0405 refresh consumer.
    // Mark the exact generation it read so the baseline below is unambiguously complete.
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

    const coverage = async (from = '2026-05-01', to = '2026-05-31') => {
      const { rows } = await ownerPool().query<{
        records: number
        classified: number
        missing: number
        stale: number
        halted: number
      }>(
        `SELECT records, classified, missing, stale, halted
           FROM classification_coverage($1::text[], $2::date, $3::date)`,
        [[month.contract.id], from, to],
      )
      return rows[0]
    }

    expect(await coverage()).toEqual({ records: 3, classified: 3, missing: 0, stale: 0, halted: 0 })
    const empty = await coverage('2026-06-01', '2026-06-30')
    expect(empty).toEqual({ records: 0, classified: 0, missing: 0, stale: 0, halted: 0 })

    // A payroll contract remains covered if an attendance row has a NULL or foreign
    // department. The payroll reader selects by contract.department_id, not this column.
    await ownerPool().query(`UPDATE attendance_record SET department_id = NULL WHERE id = $1`, [
      attendance[0]!.id,
    ])
    expect((await coverage())?.records).toBe(3)

    // The contract's employment window is half-open: only May 5 remains live in [5, 6).
    await ownerPool().query(
      `UPDATE employment_contract SET effective_from = '2026-05-05', effective_to = '2026-05-06'
        WHERE id = $1`,
      [month.contract.id],
    )
    expect(await coverage()).toEqual({ records: 1, classified: 1, missing: 0, stale: 0, halted: 0 })
    await ownerPool().query(
      `UPDATE employment_contract SET effective_from = '2026-01-01', effective_to = NULL WHERE id = $1`,
      [month.contract.id],
    )

    // Seconds drift and an outstanding 0405 generation are independent stale signals.
    await ownerPool().query(
      `UPDATE day_classification
          SET actual_seconds = actual_seconds + 1,
              basic_seconds = basic_seconds + 1
        WHERE id = $1`,
      [attendance[0]!.classification_id],
    )
    expect((await coverage())?.stale).toBe(1)
    await ownerPool().query(
      `UPDATE day_classification
          SET actual_seconds = actual_seconds - 1,
              basic_seconds = basic_seconds - 1
        WHERE id = $1`,
      [attendance[0]!.classification_id],
    )
    await ownerPool().query(
      `UPDATE rostering_projection_refresh_queue SET generation = generation + 1
        WHERE employment_contract_id = $1 AND period = $2`,
      [month.contract.id, P5_PERIOD_MAY],
    )
    expect((await coverage())?.stale).toBe(3)
    await ownerPool().query(
      `UPDATE rostering_refresh_consumption c
          SET consumed_generation = q.generation
         FROM rostering_projection_refresh_queue q
        WHERE c.employment_contract_id = q.employment_contract_id
          AND c.period = q.period AND c.consumer = 'classification'
          AND q.employment_contract_id = $1 AND q.period = $2`,
      [month.contract.id, P5_PERIOD_MAY],
    )

    await ownerPool().query(`DELETE FROM day_classification WHERE id = $1`, [attendance[0]!.classification_id])
    expect(await coverage()).toEqual({ records: 3, classified: 2, missing: 1, stale: 0, halted: 0 })
    const partialGaps = await ownerPool().query<{ gap: string; halt: unknown }>(
      `SELECT gap, halt FROM classification_coverage_gaps($1::text[], $2::date, $3::date)`,
      [[month.contract.id], '2026-05-01', '2026-05-31'],
    )
    expect(partialGaps.rows).toEqual([{ gap: 'missing', halt: null }])

    await ownerPool().query(
      `DELETE FROM day_classification WHERE attendance_record_id = ANY($1::text[])`,
      [attendance.slice(1).map((row) => row.id)],
    )
    expect(await coverage()).toEqual({ records: 3, classified: 0, missing: 3, stale: 0, halted: 0 })

    const runId = `CRUN-BC-COVERAGE-${month.contract.id}`
    await ownerPool().query(
      `INSERT INTO classification_run
         (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status,
          rule_set_id, finished_at, halted_count, halts)
       VALUES ($1, $2, 'person', $3, $4, 'manual', 'complete', $5, now(), 1, $6::jsonb)`,
      [
        runId,
        month.org.legalEntityId,
        month.person.id,
        P5_PERIOD_MAY,
        (await ownerPool().query<{ rule_set_id: string }>(
          `SELECT rule_set_id FROM classification_run WHERE id = $1`,
          [month.classificationRunId],
        )).rows[0]!.rule_set_id,
        JSON.stringify([{ subject: month.person.id, code: 'AmbiguousRuleResolution', rules: ['R-A', 'R-B'] }]),
      ],
    )
    expect(await coverage()).toEqual({ records: 3, classified: 0, missing: 3, stale: 0, halted: 3 })
    const haltedGaps = await ownerPool().query<{ halt: Record<string, unknown> | null }>(
      `SELECT halt FROM classification_coverage_gaps($1::text[], $2::date, $3::date)`,
      [[month.contract.id], '2026-05-01', '2026-05-31'],
    )
    expect(haltedGaps.rows).toHaveLength(3)
    expect(haltedGaps.rows[0]?.halt).toEqual({
      subject: month.person.id,
      code: 'AmbiguousRuleResolution',
      rules: ['R-A', 'R-B'],
    })

    // A failed background attempt is newer than the last real result, but it is not a
    // classification result and must not replace that result's subject-halt evidence.
    await ownerPool().query(
      `INSERT INTO classification_run
         (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status,
          rule_set_id, started_at, finished_at, halted_count, halts)
       VALUES ($1, $2, 'person', $3, $4, 'manual', 'failed', $5,
               now() + interval '1 minute', now() + interval '1 minute', 1, $6::jsonb)`,
      [
        `CRUN-BC-FAILED-${month.contract.id}`,
        month.org.legalEntityId,
        month.person.id,
        P5_PERIOD_MAY,
        (await ownerPool().query<{ rule_set_id: string }>(
          `SELECT rule_set_id FROM classification_run WHERE id = $1`,
          [runId],
        )).rows[0]!.rule_set_id,
        JSON.stringify([{ subject: month.person.id, code: 'WorkerCrash', rules: [] }]),
      ],
    )
    const afterFailedLatest = await ownerPool().query<{ halt: Record<string, unknown> | null }>(
      `SELECT halt FROM classification_coverage_gaps($1::text[], $2::date, $3::date)`,
      [[month.contract.id], '2026-05-01', '2026-05-31'],
    )
    expect(afterFailedLatest.rows).toHaveLength(3)
    expect(afterFailedLatest.rows[0]?.halt).toEqual({
      subject: month.person.id,
      code: 'AmbiguousRuleResolution',
      rules: ['R-A', 'R-B'],
    })
  })
})
