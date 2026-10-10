import type { AttendanceCorrectionReasonsResponse } from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'

/** Picker read for callers who can manage the records they are correcting. */
export async function readAttendanceCorrectionReasons(
  legalEntityId: string,
): Promise<AttendanceCorrectionReasonsResponse> {
  const { rows } = await appPool().query<AttendanceCorrectionReasonsResponse['rows'][number]>(
    `SELECT id, name_ar, requires_note
       FROM reason_code
      WHERE legal_entity_id = $1 AND domain = 'attendance_correction' AND retired_at IS NULL
      ORDER BY name_ar, id`,
    [legalEntityId],
  )
  return { rows }
}
