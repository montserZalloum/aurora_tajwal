import { DomainError } from '@tajwal/contracts'
import {
  registerWorkflowEditAuthorityResolver,
  type WorkflowEditAuthorityRequest,
} from '../../operations/attendance/index.js'
import { assertStationAuthorization, type StationScope } from './approval.service.js'

type ReturnedStationRow = {
  instance_id: string
  cycle: number
  current_station_id: string
  role_id: string
  station_kind: string
  is_external: boolean
  department_id: string
  site_id: string
  client_id: string
  sheet_date: string
}

async function mayEditReturnedSheet(
  request: WorkflowEditAuthorityRequest,
): Promise<{ instanceId: string; cycle: number; actingForUserId: string | null } | null> {
  if (request.realm !== 'staff') return null
  const { rows } = await request.tx.query<ReturnedStationRow>(
    `SELECT ai.id AS instance_id, ai.cycle, ai.current_station_id,
            station.role_id, station.station_kind, station.is_external,
            ds.department_id, ds.site_id, s.client_id,
            ds.sheet_date::text AS sheet_date
       FROM employment_contract ec
       LEFT JOIN attendance_record ar
         ON ar.employment_contract_id = ec.id
        AND ar.legal_entity_id = ec.legal_entity_id
        AND ar.entry_date = $3::date
        AND NOT ar.voided_by_reattribution
       JOIN daily_sheet ds
         ON ds.legal_entity_id = ec.legal_entity_id
        AND ds.department_id = CASE WHEN ar.id IS NULL THEN ec.department_id ELSE ar.department_id END
        AND ds.sheet_date = $3::date
       JOIN site s ON s.id = ds.site_id AND s.legal_entity_id = ds.legal_entity_id
       JOIN approval_instance ai
         ON ai.daily_sheet_id = ds.id AND ai.legal_entity_id = ds.legal_entity_id
        AND ai.state = 'returned'
       JOIN approval_station station
         ON station.id = ai.current_station_id AND station.legal_entity_id = ai.legal_entity_id
      WHERE ec.id = $1 AND ec.legal_entity_id = $2
      ORDER BY ai.cycle DESC
      LIMIT 1
      FOR UPDATE OF ds, ai SKIP LOCKED`,
    [request.contractId, request.legalEntityId, request.entryDate],
  )
  const station = rows[0]
  if (!station || station.station_kind === 'client_rep' || station.is_external) return null

  const scope: StationScope = {
    departmentId: station.department_id,
    siteId: station.site_id,
    clientId: station.client_id,
    legalEntityId: request.legalEntityId,
    entryDate: station.sheet_date,
  }
  try {
    const authorization = await assertStationAuthorization(
      request.tx,
      {
        actorId: request.actorId,
        actingForUserId: null,
        delegationId: null,
        realm: request.realm,
        legalEntityId: request.legalEntityId,
      },
      station.role_id,
      station.current_station_id,
      scope,
    )
    return {
      instanceId: station.instance_id,
      cycle: station.cycle,
      actingForUserId: authorization.actingForUserId,
    }
  } catch (error) {
    if (error instanceof DomainError && error.status === 403) return null
    throw error
  }
}

export function registerPgWorkflowEditAuthority(): void {
  registerWorkflowEditAuthorityResolver(mayEditReturnedSheet)
}
