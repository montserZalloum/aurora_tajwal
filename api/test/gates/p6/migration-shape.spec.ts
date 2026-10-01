import { describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'

/**
 * PD-656 removes payroll_eligible as an approval signal. The legacy station
 * projection remains until phase 4 migrates its attendance editor reader.
 */

async function columnsOf(table: string): Promise<Set<string>> {
  const { rows } = await ownerPool().query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  )
  return new Set(rows.map((row) => row.column_name))
}

describe('gates/p6 · PD-650/652/653/656 approval routing schema', () => {
  it('adds required/preparer and stops forcing client_rep to be non-holding', async () => {
    const { rows: column } = await ownerPool().query<{ is_nullable: string; column_default: string | null }>(
      `SELECT is_nullable, column_default FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'approval_station' AND column_name = 'required'`,
    )
    expect(column[0]).toEqual({ is_nullable: 'NO', column_default: 'true' })

    const { rows: stationKind } = await ownerPool().query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'approval_station'::regclass AND conname = 'approval_station_station_kind_check'`,
    )
    expect(stationKind[0]?.definition).toContain('preparer')
    const { rows: retiredCheck } = await ownerPool().query(
      `SELECT 1 FROM pg_constraint
        WHERE conrelid = 'approval_station'::regclass AND conname = 'approval_station_client_rep_no_hold'`,
    )
    expect(retiredCheck).toEqual([])
  })

  it('creates tenant-scoped instance, path, snapshot, and changed-after-submit event tables', async () => {
    const expected: Record<string, string[]> = {
      approval_instance: [
        'legal_entity_id', 'daily_sheet_id', 'chain_id', 'cycle', 'state',
        'current_station_id', 'current_station_since', 'submitted_fingerprint', 'approved_fingerprint',
      ],
      approval_instance_step: [
        'instance_id', 'ordinal', 'station_id', 'group_id', 'entered_at', 'entered_by_action_id',
        'popped_at', 'popped_by_action_id',
      ],
      approval_sheet_snapshot: ['instance_id', 'action_id', 'legal_entity_id', 'fingerprint', 'rows', 'captured_at'],
      approval_instance_event: ['legal_entity_id', 'instance_id', 'cycle', 'event_type', 'details', 'created_at'],
    }
    for (const [table, fields] of Object.entries(expected)) {
      const actual = await columnsOf(table)
      expect(fields.filter((field) => !actual.has(field)), `${table} is missing columns`).toEqual([])
      if (table !== 'approval_instance_step') {
        const { rows } = await ownerPool().query<{ is_nullable: string }>(
          `SELECT is_nullable FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'legal_entity_id'`,
          [table],
        )
        expect(rows[0]?.is_nullable, `${table}.legal_entity_id must be required`).toBe('NO')
      }
    }

    const { rows: eventCheck } = await ownerPool().query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'approval_instance_event'::regclass AND conname = 'approval_instance_event_event_type_check'`,
    )
    expect(eventCheck[0]?.definition).toContain('changed_after_submit')
  })

  it('extends approval_action, exposes the predicate source, and drops payroll_eligible', async () => {
    const actionColumns = await columnsOf('approval_action')
    for (const field of ['instance_id', 'group_id', 'carried']) expect(actionColumns.has(field)).toBe(true)
    const recordColumns = await columnsOf('attendance_record')
    expect(recordColumns.has('status'), 'status remains as a display projection').toBe(true)
    expect(recordColumns.has('payroll_eligible'), 'attendance_record.payroll_eligible is retired by 1123').toBe(false)
    for (const field of ['current_station_id', 'current_station_since', 'escalated_at']) {
      expect(recordColumns.has(field), `attendance_record.${field} remains for the phase-4 editor reader`).toBe(true)
    }

    const { rows: view } = await ownerPool().query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.views
        WHERE table_schema = 'public' AND table_name = 'attendance_day_approval'`,
    )
    expect(view).toHaveLength(1)
    const predicateColumns = await columnsOf('attendance_day_approval')
    for (const field of ['attendance_record_id', 'daily_sheet_id', 'instance_state', 'current_station_id', 'approved_fingerprint']) {
      expect(predicateColumns.has(field), `attendance_day_approval.${field} is required`).toBe(true)
    }
    const { rows: stationProjectionCheck } = await ownerPool().query(
      `SELECT 1 FROM pg_constraint
        WHERE conrelid = 'attendance_record'::regclass
          AND conname = 'attendance_record_station_matches_status'`,
    )
    expect(stationProjectionCheck).toHaveLength(1)

    const { rows: decisionCheck } = await ownerPool().query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'approval_action'::regclass AND conname = 'approval_action_decision_check'`,
    )
    expect(decisionCheck[0]?.definition).toContain('submit')
  })
})
