import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type { Tx } from '../../platform/db/tx.js'

export type ClientFinalDayKey = {
  legalEntityId: string
  departmentId: string
  date: string
}

const CLIENT_FINAL_DAY = `
  EXISTS (
    SELECT 1
      FROM daily_sheet ds
      JOIN approval_instance ai
        ON ai.daily_sheet_id = ds.id
       AND ai.legal_entity_id = ds.legal_entity_id
       AND ai.state = 'completed'
      JOIN approval_chain ac
        ON ac.id = ai.chain_id
       AND ac.legal_entity_id = ai.legal_entity_id
       AND ac.scope_kind = 'client'
     WHERE ds.legal_entity_id = $1
       AND ds.department_id = $2
       AND ds.sheet_date = $3::date
       AND EXISTS (
         SELECT 1 FROM approval_station station
          WHERE station.chain_id = ac.id
            AND station.station_kind = 'client_rep'
            AND station.sequence = (SELECT max(last_station.sequence)
                                      FROM approval_station last_station
                                     WHERE last_station.chain_id = ac.id)
       )
       AND NOT EXISTS (
         SELECT 1 FROM approval_instance newer
          WHERE newer.daily_sheet_id = ds.id
            AND newer.legal_entity_id = ds.legal_entity_id
            AND newer.cycle > ai.cycle
            AND newer.state <> 'superseded'
       )
  )`

/** True only for the latest completed approval whose required final station is the client. */
export async function isClientFinalAttendanceDay(tx: Pick<Tx, 'query'>, day: ClientFinalDayKey): Promise<boolean> {
  const { rows } = await tx.query<{ client_final: boolean }>(
    `SELECT ${CLIENT_FINAL_DAY} AS client_final`,
    [day.legalEntityId, day.departmentId, day.date],
  )
  return rows[0]?.client_final ?? false
}

/** Final client-approved dates in one department; batch writers use one query per day set. */
export async function clientFinalAttendanceDates(
  tx: Pick<Tx, 'query'>,
  department: Omit<ClientFinalDayKey, 'date'>,
  dates: readonly string[],
): Promise<Set<string>> {
  if (dates.length === 0) return new Set()
  const { rows } = await tx.query<{ date: string }>(
    `SELECT DISTINCT ds.sheet_date::text AS date
       FROM daily_sheet ds
       JOIN approval_instance ai
         ON ai.daily_sheet_id = ds.id
        AND ai.legal_entity_id = ds.legal_entity_id
        AND ai.state = 'completed'
       JOIN approval_chain ac
         ON ac.id = ai.chain_id
        AND ac.legal_entity_id = ai.legal_entity_id
        AND ac.scope_kind = 'client'
      WHERE ds.legal_entity_id = $1
        AND ds.department_id = $2
        AND ds.sheet_date = ANY($3::date[])
        AND EXISTS (
          SELECT 1 FROM approval_station station
           WHERE station.chain_id = ac.id
             AND station.station_kind = 'client_rep'
             AND station.sequence = (SELECT max(last_station.sequence)
                                       FROM approval_station last_station
                                      WHERE last_station.chain_id = ac.id)
        )
        AND NOT EXISTS (
          SELECT 1 FROM approval_instance newer
           WHERE newer.daily_sheet_id = ds.id
             AND newer.legal_entity_id = ds.legal_entity_id
             AND newer.cycle > ai.cycle
             AND newer.state <> 'superseded'
        )`,
    [department.legalEntityId, department.departmentId, dates],
  )
  return new Set(rows.map((row) => row.date))
}

/** The approved fingerprint is the attendance value payroll must keep paying. */
export function dailySheetImmutableError(day: ClientFinalDayKey, dailySheetId?: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.DailySheetImmutable,
    status: 409,
    messageAr: 'اعتمد العميل هذا الكشف نهائياً، ولا يمكن تعديل بيانات الحضور بعد الاعتماد.',
    messageEn: 'attendance is immutable after final client approval',
    details: {
      ...(dailySheetId ? { daily_sheet_id: dailySheetId } : {}),
      department_id: day.departmentId,
      date: day.date,
    },
  })
}

export async function assertAttendanceDayNotClientFinal(
  tx: Pick<Tx, 'query'>,
  day: ClientFinalDayKey,
): Promise<void> {
  if (await isClientFinalAttendanceDay(tx, day)) throw dailySheetImmutableError(day)
}

/** Returns final-day record ids for batch recomputes; callers keep these rows untouched. */
export async function clientFinalAttendanceRecordIds(
  tx: Pick<Tx, 'query'>,
  recordIds: readonly string[],
): Promise<Set<string>> {
  if (recordIds.length === 0) return new Set()
  const { rows } = await tx.query<{ attendance_record_id: string }>(
    `SELECT ar.id AS attendance_record_id
       FROM attendance_record ar
      WHERE ar.id = ANY($1::text[])
        AND ar.department_id IS NOT NULL
        AND ${CLIENT_FINAL_DAY.replaceAll('ds.legal_entity_id = $1', 'ds.legal_entity_id = ar.legal_entity_id')
          .replaceAll('ds.department_id = $2', 'ds.department_id = ar.department_id')
          .replaceAll('ds.sheet_date = $3::date', 'ds.sheet_date = ar.entry_date')}`,
    [recordIds],
  )
  return new Set(rows.map((row) => row.attendance_record_id))
}
