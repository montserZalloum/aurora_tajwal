import type { ImportResult } from '@tajwal/contracts'
import { afterAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'
import { seedAttendancePerfDataset } from './seed-attendance.js'

/**
 * P3-T20 / PD-149: gate.md §4 and PRD §7.1 require an approximately 80k-punch
 * month in <180 seconds against spec §6's approximately 2.9M historical punches.
 * PD-338 completes the placeholder through POST /imports, including parsing, cleaning,
 * resolution, pairing, attribution, payable and station E. The clock excludes fixture
 * generation/login and includes the entire upload response.
 *
 * Golden quantities come from generated INPUT, never parser/service output. One
 * eight-hour pair per contract/day plus one later duplicate gives parsedRows = 2*pairs+1.
 * Spec §2.5 requires the later duplicate to be collapsed and logged (INV-18). Every pair
 * must be attributed and produce a record: quarantining everybody cannot pass the clock.
 * The canonical grid's 456x31 records remain owned by grid.perf.ts's existing helper;
 * this fixture seeds no incoming outcomes (ORCHESTRATION §2.5 A).
 *
 * Provenance: authored on 55f30c6 plus P3-T20 working changes; final measured tree,
 * database, settings and timings are recorded in docs/phases/STATUS.md at landing.
 */
const IMPORT_BUDGET_MS = 180_000

describe('P3-T20: real BioTime month upload against three years of punch history', () => {
  let app: TestApp | undefined
  afterAll(async () => { await app?.close() })

  it('persists the complete ~80k-punch month, including cleaning and payable records, within 3 minutes', async () => {
    const data = await seedAttendancePerfDataset()
    expect(data.history).toHaveLength(36)
    expect(new Set(data.history.map((month) => month.month)).size).toBe(36)
    expect(data.history.every((month) => month.month < data.period)).toBe(true)
    const historyRows = data.history.reduce((sum, month) => sum + month.rows, 0)
    expect(historyRows).toBeGreaterThanOrEqual(2_800_000)
    expect(historyRows).toBeLessThanOrEqual(3_000_000)
    expect(data.expected.parsedRows).toBeGreaterThanOrEqual(79_000)
    expect(data.expected.parsedRows).toBeLessThanOrEqual(81_000)
    expect(data.expected.parsedRows).toBe(data.expected.pairs * 2 + 1)
    expect(new Set(data.contractIds).size).toBe(data.contractIds.length)
    expect(data.expected.pairs).toBe(data.contractIds.length * 31)

    const history = await ownerPool().query<{ month: string; rows: number }>(
      `SELECT to_char(punched_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM') AS month,
              count(*)::int AS rows
         FROM punch_event WHERE device_serial = $1
        GROUP BY 1 ORDER BY 1`, [data.deviceSerial],
    )
    expect(history.rows).toEqual(data.history)
    const backdrop = await ownerPool().query<{ default_rows: number; records: number; pairs: number }>(
      `SELECT (SELECT count(*)::int FROM punch_event_default) AS default_rows,
              (SELECT count(*)::int FROM attendance_record
                WHERE employment_contract_id = ANY($1::text[])) AS records,
              (SELECT count(*)::int FROM punch_pair) AS pairs`, [data.contractIds],
    )
    expect(backdrop.rows[0]).toEqual({ default_rows: 0, records: 0, pairs: 0 })

    app = await createTestApp()
    const { agent } = await app.asStaff()
    const started = performance.now()
    const response = await agent.post('/api/imports')
      .set('Idempotency-Key', 'p3-t20-full-month')
      .field('source_kind', 'biotime_export')
      .field('device_id', data.deviceId)
      .attach('file', data.bytes, data.filename)
    const elapsed = performance.now() - started
    console.log(`import full upload: ${elapsed.toFixed(0)} ms; input=${data.expected.parsedRows}, history=${historyRows}`)

    expect(response.status, response.text).toBe(201)
    const result = response.body as ImportResult
    expect(result.result).toBe('accepted')
    expect(result.batch.status, result.batch.error ?? '').toMatch(/^completed/)
    expect(result.batch.row_count).toBe(data.expected.parsedRows)
    expect(result.batch.physical_rows).toBe(data.expected.physicalRows)
    expect(result.batch.inserted_count).toBe(data.expected.parsedRows)
    expect(result.batch.quarantined_count).toBe(0)
    expect(result.batch.cleaning_report).toMatchObject({
      parsed_rows: data.expected.parsedRows,
      physical_rows: data.expected.physicalRows,
      punch_events_inserted: data.expected.parsedRows,
      punch_events_already_present: 0,
      rows_rejected: 0,
      duplicates_collapsed: 1,
      pairs_created: data.expected.pairs,
    })
    const persisted = await ownerPool().query<{
      punches: number; pairs: number; attributed: number; records: number; device_records: number; paid_seconds: number
    }>(
      `SELECT (SELECT count(*)::int FROM punch_event WHERE import_batch_id = $1) AS punches,
              (SELECT count(*)::int FROM punch_pair WHERE import_batch_id = $1) AS pairs,
              (SELECT count(*)::int FROM punch_pair WHERE import_batch_id = $1
                AND person_id IS NOT NULL AND employment_contract_id IS NOT NULL) AS attributed,
              (SELECT count(DISTINCT ar.id)::int FROM attendance_record ar
                JOIN punch_pair pp ON pp.person_id = ar.person_id
                 AND pp.employment_contract_id = ar.employment_contract_id
                 AND pp.entry_date = ar.entry_date AND pp.legal_entity_id = ar.legal_entity_id
               WHERE pp.import_batch_id = $1) AS records,
              (SELECT count(DISTINCT ar.id)::int FROM attendance_record ar
                JOIN punch_pair pp ON pp.person_id = ar.person_id
                 AND pp.employment_contract_id = ar.employment_contract_id
                 AND pp.entry_date = ar.entry_date AND pp.legal_entity_id = ar.legal_entity_id
               WHERE pp.import_batch_id = $1 AND ar.device_seconds = 28800) AS device_records,
              (SELECT payable_seconds FROM attendance_record
                WHERE employment_contract_id = $2 AND entry_date = $3::date) AS paid_seconds`,
      [result.batch.id, data.contractIds[0], `${data.period}-01`],
    )
    expect(persisted.rows[0]).toEqual({
      punches: data.expected.parsedRows,
      pairs: data.expected.pairs,
      attributed: data.expected.pairs,
      records: data.expected.pairs,
      device_records: data.expected.pairs,
      // 08:00–16:00 on day 1 of the canonical cohort's 27-day working stretch.
      paid_seconds: 28_800,
    })
    // PD-338 preserves the canonical first 456 contracts: shutdownDays() supplies
    // August 1–27, with no coverage on 28–31. The added 844 have all 31 days covered.
    // Check every input key and payable value: aggregate pair joins can count one
    // record repeatedly, and a first-record-only check cannot detect skipped payment.
    const records = await ownerPool().query<{
      contract_id: string; day: string; legal_entity_id: string; person_matches: boolean
      device_seconds: number; payable_seconds: number; out_of_roster: boolean
    }>(
      `SELECT ar.employment_contract_id AS contract_id, ar.entry_date::text AS day,
              ar.legal_entity_id, ar.person_id = ec.person_id AS person_matches,
              ar.device_seconds, ar.payable_seconds, ar.out_of_roster
         FROM attendance_record ar
         JOIN employment_contract ec ON ec.id = ar.employment_contract_id
        WHERE ar.employment_contract_id = ANY($1::text[])
          AND ar.entry_date >= $2::date AND ar.entry_date < $2::date + interval '1 month'`,
      [data.contractIds, `${data.period}-01`],
    )
    const expectedRecords = new Map(data.contractIds.flatMap((contractId, index) =>
      Array.from({ length: 31 }, (_, dayIndex) => {
        const day = `${data.period}-${String(dayIndex + 1).padStart(2, '0')}`
        const outOfRoster = index < 456 && dayIndex >= 27
        return [`${contractId}/${day}`, {
          contract_id: contractId, day, legal_entity_id: data.legalEntityId,
          person_matches: true, device_seconds: 28_800,
          payable_seconds: outOfRoster ? 0 : 28_800, out_of_roster: outOfRoster,
        }] as const
      }),
    ))
    expect(records.rows).toHaveLength(data.expected.pairs)
    expect(new Map(records.rows.map((row) => [`${row.contract_id}/${row.day}`, row])))
      .toEqual(expectedRecords)
    const marker = await ownerPool().query<{ cleaning_state: string; logged: boolean }>(
      `SELECT pe.cleaning_state, EXISTS(
         SELECT 1 FROM cleaning_action ca WHERE ca.import_batch_id = pe.import_batch_id
          AND ca.rule = 'same_state_duplicate' AND ca.action = 'collapsed'
          AND pe.id = ANY(ca.punch_event_ids)) AS logged
         FROM punch_event pe WHERE pe.import_batch_id = $1
          AND pe.raw_badge = $2 AND pe.source_row_no = $3`,
      [result.batch.id, data.expected.markerBadge, data.expected.markerSourceRow],
    )
    expect(marker.rows).toEqual([{ cleaning_state: 'collapsed_duplicate', logged: true }])
    expect(elapsed).toBeLessThan(IMPORT_BUDGET_MS)
  }, 1_800_000)
})
