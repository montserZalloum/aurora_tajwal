import { describe, expect, it } from 'vitest'
import type { ApprovalStationRow } from '@tajwal/contracts'
import { allowedNext } from '../../../src/surfaces/workflow/state-machine.js'
import { buildSheetFingerprint, type SheetSnapshotRow } from '../../../src/surfaces/workflow/sheet-fingerprint.js'

function station(sequence: number, required: boolean): ApprovalStationRow {
  return {
    id: `station-${sequence}`,
    legal_entity_id: 'entity-1',
    chain_id: 'chain-1',
    sequence,
    role_id: `role-${sequence}`,
    is_external: sequence === 4,
    allows_dual: false,
    rotating: false,
    turnaround_sla_hours: 24,
    escalates_to_role_id: null,
    station_kind: sequence === 1 ? 'preparer' : sequence === 4 ? 'client_rep' : 'custom',
    required,
    holds_subject: true,
    gates: ['payroll', 'invoice'],
  }
}

function snapshotRow(overrides: Partial<SheetSnapshotRow> = {}): SheetSnapshotRow {
  return {
    attendance_record_id: 'record-1',
    person_id: 'person-1',
    person_name_ar: 'عامل',
    employment_contract_id: 'contract-1',
    payable_seconds: 28_800,
    actual_seconds: 28_800,
    v1_manual_in_at: null,
    v1_manual_out_at: null,
    first_in_at: '2026-09-01T05:00:00.000Z',
    last_out_at: '2026-09-01T13:00:00.000Z',
    v1_times_unknown: false,
    out_of_roster: false,
    out_of_roster_accepted_by: null,
    out_of_roster_accepted_at: null,
    day_kind: 'work',
    classification_source: 'roster_comparison',
    roster_seconds: 28_800,
    ph_allowance_seconds: 0,
    standard_day_applied: false,
    qualifies_as_worked_day: true,
    basic_seconds: 28_800,
    overtime_seconds: 0,
    rest_day_seconds: 0,
    holiday_seconds: 0,
    authorised_overtime_seconds: 0,
    unauthorised_overtime_seconds: 0,
    midnight_split_applied: false,
    midnight_split_source: null,
    source_flag: 'آلي',
    ...overrides,
  }
}

describe('attendance approval routing core', () => {
  it.each([
    { name: 'includes all optional hops through the next required station', required: [true, false, false, true], current: 0, expected: ['station-2', 'station-3', 'station-4'] },
    { name: 'stops at the first required station', required: [true, true, false, true], current: 0, expected: ['station-2'] },
    { name: 'all-required chains remain linear at the origin', required: [true, true, true, true], current: 0, expected: ['station-2'] },
    { name: 'all-required chains remain linear at an intermediate station', required: [true, true, true, true], current: 2, expected: ['station-4'] },
    { name: 'allows a later skippable hop before the required terminal', required: [true, true, false, true], current: 1, expected: ['station-3', 'station-4'] },
    { name: 'has no forward destination at the terminal', required: [true, false, true, true], current: 3, expected: [] },
  ])('$name', ({ required, current, expected }) => {
    const stations = required.map((value, index) => station(index + 1, value))
    expect(allowedNext([...stations].reverse(), stations[current]! ).map((row) => row.id)).toEqual(expected)
  })

  it('hashes rows independent of input order and display names', () => {
    const first = snapshotRow({ attendance_record_id: 'a', employment_contract_id: 'contract-a' })
    const second = snapshotRow({ attendance_record_id: 'b', employment_contract_id: 'contract-b' })
    const hash = buildSheetFingerprint([first, second])
    expect(buildSheetFingerprint([second, first])).toBe(hash)
    expect(buildSheetFingerprint([first, { ...second, person_name_ar: 'اسم آخر' }])).toBe(hash)
  })

  it.each([
    { field: 'row existence', change: (row: SheetSnapshotRow) => row, add: true },
    { field: 'payable seconds', change: (row: SheetSnapshotRow) => ({ ...row, payable_seconds: row.payable_seconds + 1 }) },
    { field: 'effective first-in', change: (row: SheetSnapshotRow) => ({ ...row, first_in_at: '2026-09-01T05:01:00.000Z' }) },
    { field: 'out-of-roster acceptance', change: (row: SheetSnapshotRow) => ({ ...row, out_of_roster: true, out_of_roster_accepted_by: 'user-1' }) },
    { field: 'classification split', change: (row: SheetSnapshotRow) => ({ ...row, overtime_seconds: 3600, basic_seconds: 25200 }) },
    { field: 'source flag', change: (row: SheetSnapshotRow) => ({ ...row, source_flag: 'يدوي' }) },
  ])('changes the fingerprint for $field', ({ change, add }) => {
    const row = snapshotRow()
    const original = buildSheetFingerprint([row])
    const changedRows = add ? [row, snapshotRow({ attendance_record_id: 'record-2' })] : [change(row)]
    expect(buildSheetFingerprint(changedRows)).not.toBe(original)
  })
})
