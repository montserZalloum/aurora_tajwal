import type { ApprovalReopenSource } from '../index.js'
import type { StationKind } from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'

/**
 * R-6 preview uses the approval instance attached to the record's own department/date
 * sheet. A completed instance may be invalidated if the flip changes its fingerprint;
 * an in-flight instance will instead receive a change marker. The decision is made later
 * by the workflow fingerprint check, so completed rows are described as possible reopens.
 * Confirmation's transactional change handoff remains owned by the workflow hook.
 */
export function createApprovalReopenSource(): ApprovalReopenSource {
  return {
    name: 'ApprovalStations',
    async touchedApprovedDays(employmentContractId, from) {
      const { rows } = await appPool().query<{
        date: string
        station: StationKind | null
        approval_state: 'completed' | 'in_chain'
      }>(
        `SELECT DISTINCT ON (sheet.id)
                sheet.sheet_date::text AS date,
                CASE WHEN instance.state = 'completed' THEN final_station.station_kind
                     ELSE current_station.station_kind END AS station,
                CASE WHEN instance.state = 'completed' THEN 'completed'::text
                     ELSE 'in_chain'::text END AS approval_state
           FROM attendance_record record
           JOIN daily_sheet sheet
             ON sheet.legal_entity_id = record.legal_entity_id
            AND sheet.department_id = record.department_id
            AND sheet.sheet_date = record.entry_date
           JOIN approval_instance instance
             ON instance.daily_sheet_id = sheet.id
            AND instance.legal_entity_id = sheet.legal_entity_id
            AND instance.state IN ('completed', 'at_station', 'returned')
           LEFT JOIN approval_station current_station
             ON current_station.id = instance.current_station_id
           LEFT JOIN LATERAL (
             SELECT station.station_kind
               FROM approval_instance_step step
               JOIN approval_station station ON station.id = step.station_id
              WHERE step.instance_id = instance.id
              ORDER BY step.ordinal DESC
              LIMIT 1
           ) final_station ON true
          WHERE record.employment_contract_id = $1
            AND record.entry_date >= $2::date
          ORDER BY sheet.id, record.entry_date`,
        [employmentContractId, from],
      )
      return rows.map((row) => ({
        employment_contract_id: employmentContractId,
        date: row.date,
        station: row.station ?? 'custom',
        approval_state: row.approval_state,
      }))
    },
    async reopen() {
      // Actual invalidation is performed by the workflow's flip handoff hook, in the
      // confirmation transaction. This preview adapter only reads current instances.
      return 0
    },
  }
}
