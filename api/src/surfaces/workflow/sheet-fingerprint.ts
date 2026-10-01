import { createHash } from 'node:crypto'
import type { Tx } from '../../platform/db/tx.js'

/**
 * The one workflow-owned definition of approved sheet content (F-10/F-11).
 * Phases 2 and 4 use `loadDailySheetSnapshot` and `buildSheetFingerprint`
 * instead of implementing their own approval predicate or change detector.
 */
export type SheetSnapshotRow = {
  attendance_record_id: string
  person_id: string
  person_name_ar: string
  employment_contract_id: string
  payable_seconds: number
  actual_seconds: number | null
  manual_in_at: string | Date | null
  manual_out_at: string | Date | null
  first_in_at: string | Date | null
  last_out_at: string | Date | null
  times_unknown: boolean
  out_of_roster: boolean
  out_of_roster_accepted_by: string | null
  out_of_roster_accepted_at: string | Date | null
  day_kind: string | null
  classification_source: string | null
  roster_seconds: number | null
  ph_allowance_seconds: number | null
  standard_day_applied: boolean | null
  qualifies_as_worked_day: boolean | null
  basic_seconds: number | null
  overtime_seconds: number | null
  rest_day_seconds: number | null
  holiday_seconds: number | null
  authorised_overtime_seconds: number | null
  unauthorised_overtime_seconds: number | null
  midnight_split_applied: boolean | null
  midnight_split_source: string | null
  source_flag: string
}

function instant(value: string | Date | null): string | null {
  if (value === null) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error(`invalid timestamp in sheet snapshot: ${String(value)}`)
  return date.toISOString()
}

function canonicalRow(row: SheetSnapshotRow): readonly unknown[] {
  return [
    row.attendance_record_id,
    row.employment_contract_id,
    row.payable_seconds,
    row.actual_seconds,
    instant(row.manual_in_at),
    instant(row.manual_out_at),
    instant(row.first_in_at),
    instant(row.last_out_at),
    row.times_unknown,
    row.out_of_roster,
    row.out_of_roster_accepted_by,
    instant(row.out_of_roster_accepted_at),
    row.day_kind,
    row.classification_source,
    row.roster_seconds,
    row.ph_allowance_seconds,
    row.standard_day_applied,
    row.qualifies_as_worked_day,
    row.basic_seconds,
    row.overtime_seconds,
    row.rest_day_seconds,
    row.holiday_seconds,
    row.authorised_overtime_seconds,
    row.unauthorised_overtime_seconds,
    row.midnight_split_applied,
    row.midnight_split_source,
    row.source_flag,
  ]
}

export function buildSheetFingerprint(rows: readonly SheetSnapshotRow[]): string {
  const compareId = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0
  const ordered = [...rows].sort((a, b) =>
    compareId(a.employment_contract_id, b.employment_contract_id) ||
    compareId(a.attendance_record_id, b.attendance_record_id),
  )
  return createHash('sha256').update(JSON.stringify(ordered.map(canonicalRow))).digest('hex')
}

export async function loadDailySheetSnapshot(
  tx: Pick<Tx, 'query'>,
  dailySheetId: string,
): Promise<{ rows: SheetSnapshotRow[]; fingerprint: string }> {
  const { rows } = await tx.query<SheetSnapshotRow>(
    `SELECT ar.id AS attendance_record_id,
            ar.person_id,
            person.name_ar AS person_name_ar,
            ar.employment_contract_id,
            ar.payable_seconds,
            dc.actual_seconds,
            ar.manual_in_at,
            ar.manual_out_at,
            COALESCE(punches.first_in_at, ar.manual_in_at) AS first_in_at,
            COALESCE(punches.last_out_at, ar.manual_out_at) AS last_out_at,
            ar.times_unknown,
            ar.out_of_roster,
            ar.out_of_roster_accepted_by,
            ar.out_of_roster_accepted_at,
            dc.roster_day_kind AS day_kind,
            dc.classification_source,
            dc.roster_seconds,
            dc.ph_allowance_seconds,
            dc.standard_day_applied,
            dc.qualifies_as_worked_day,
            dc.basic_seconds,
            dc.overtime_seconds,
            dc.rest_day_seconds,
            dc.holiday_seconds,
            dc.authorised_overtime_seconds,
            dc.unauthorised_overtime_seconds,
            dc.midnight_split_applied,
            dc.midnight_split_source,
            ar.source_flag
       FROM daily_sheet ds
       JOIN attendance_record ar
         ON ar.legal_entity_id = ds.legal_entity_id
        AND ar.department_id = ds.department_id
        AND ar.entry_date = ds.sheet_date
       JOIN person ON person.id = ar.person_id
       LEFT JOIN LATERAL (
         SELECT MIN(pp.in_at) AS first_in_at, MAX(pp.out_at) AS last_out_at
           FROM punch_pair pp
          WHERE pp.person_id = ar.person_id
            AND pp.employment_contract_id = ar.employment_contract_id
            AND pp.entry_date = ar.entry_date
            AND pp.superseded_by_pair_id IS NULL
       ) punches ON true
       LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
      WHERE ds.id = $1
      ORDER BY ar.employment_contract_id, ar.id`,
    [dailySheetId],
  )
  const snapshotRows = rows.map((row) => ({
    ...row,
    manual_in_at: instant(row.manual_in_at),
    manual_out_at: instant(row.manual_out_at),
    first_in_at: instant(row.first_in_at),
    last_out_at: instant(row.last_out_at),
    out_of_roster_accepted_at: instant(row.out_of_roster_accepted_at),
  }))
  return { rows: snapshotRows, fingerprint: buildSheetFingerprint(snapshotRows) }
}

/** Load the worker-day rows for a paged set of sheets with one query. */
export async function loadDailySheetSnapshots(
  tx: Pick<Tx, 'query'>,
  dailySheetIds: readonly string[],
): Promise<Map<string, { rows: SheetSnapshotRow[]; fingerprint: string }>> {
  const result = new Map<string, { rows: SheetSnapshotRow[]; fingerprint: string }>()
  if (dailySheetIds.length === 0) return result

  const { rows } = await tx.query<SheetSnapshotRow & { daily_sheet_id: string }>(
    `SELECT ds.id AS daily_sheet_id, ar.id AS attendance_record_id,
            ar.person_id, person.name_ar AS person_name_ar,
            ar.employment_contract_id, ar.payable_seconds, dc.actual_seconds,
            ar.manual_in_at, ar.manual_out_at,
            COALESCE(punches.first_in_at, ar.manual_in_at) AS first_in_at,
            COALESCE(punches.last_out_at, ar.manual_out_at) AS last_out_at,
            ar.times_unknown, ar.out_of_roster,
            ar.out_of_roster_accepted_by, ar.out_of_roster_accepted_at,
            dc.roster_day_kind AS day_kind, dc.classification_source,
            dc.roster_seconds, dc.ph_allowance_seconds, dc.standard_day_applied,
            dc.qualifies_as_worked_day, dc.basic_seconds, dc.overtime_seconds,
            dc.rest_day_seconds, dc.holiday_seconds,
            dc.authorised_overtime_seconds, dc.unauthorised_overtime_seconds,
            dc.midnight_split_applied, dc.midnight_split_source, ar.source_flag
       FROM daily_sheet ds
       JOIN attendance_record ar
         ON ar.legal_entity_id = ds.legal_entity_id
        AND ar.department_id = ds.department_id
        AND ar.entry_date = ds.sheet_date
       JOIN person ON person.id = ar.person_id
       LEFT JOIN LATERAL (
         SELECT MIN(pp.in_at) AS first_in_at, MAX(pp.out_at) AS last_out_at
           FROM punch_pair pp
          WHERE pp.person_id = ar.person_id
            AND pp.employment_contract_id = ar.employment_contract_id
            AND pp.entry_date = ar.entry_date
            AND pp.superseded_by_pair_id IS NULL
       ) punches ON true
       LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
      WHERE ds.id = ANY($1::text[])
      ORDER BY ds.id, ar.employment_contract_id, ar.id`,
    [dailySheetIds],
  )

  const grouped = new Map<string, SheetSnapshotRow[]>()
  for (const row of rows) {
    const snapshotRow: SheetSnapshotRow = {
      ...row,
      manual_in_at: instant(row.manual_in_at),
      manual_out_at: instant(row.manual_out_at),
      first_in_at: instant(row.first_in_at),
      last_out_at: instant(row.last_out_at),
      out_of_roster_accepted_at: instant(row.out_of_roster_accepted_at),
    }
    const list = grouped.get(row.daily_sheet_id) ?? []
    list.push(snapshotRow)
    grouped.set(row.daily_sheet_id, list)
  }
  for (const dailySheetId of dailySheetIds) {
    const snapshotRows = grouped.get(dailySheetId) ?? []
    result.set(dailySheetId, {
      rows: snapshotRows,
      fingerprint: buildSheetFingerprint(snapshotRows),
    })
  }
  return result
}
