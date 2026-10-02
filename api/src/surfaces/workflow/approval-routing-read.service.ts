import type { ApprovalChainEditorOptions, ApprovalInboxFilterOptions, WorkflowReasonCodesResponse } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { today } from '../../platform/time.js'

/** Small, permission-scoped reads used by the approval-routing screens. */
export async function readApprovalChainEditorOptions(legalEntityId: string): Promise<ApprovalChainEditorOptions> {
  const pool = appPool()
  const [clients, roles] = await Promise.all([
    pool.query<{ id: string; name_ar: string }>(
      `SELECT id, name_ar FROM client
        WHERE legal_entity_id = $1 AND archived_at IS NULL
        ORDER BY name_ar, id`, [legalEntityId]),
    pool.query<{ id: string; name_ar: string; realm: 'staff' | 'external' }>(
      `SELECT id, name_ar, realm FROM role
        WHERE realm = 'staff' OR code = 'external_client_rep'
        ORDER BY realm, name_ar, id`),
  ])
  return { clients: clients.rows, roles: roles.rows }
}

export async function readWorkflowReasonCodes(legalEntityId: string): Promise<WorkflowReasonCodesResponse> {
  const { rows } = await appPool().query<WorkflowReasonCodesResponse['rows'][number]>(
    `SELECT id, name_ar, requires_note FROM reason_code
      WHERE legal_entity_id = $1 AND domain = 'workflow' AND retired_at IS NULL
      ORDER BY name_ar, id`, [legalEntityId])
  return { rows }
}

export async function readApprovalInboxFilterOptions(
  actorId: string,
  legalEntityId: string,
): Promise<ApprovalInboxFilterOptions> {
  const pool = appPool()
  const asOf = today()
  const scopePredicate = `EXISTS (
    SELECT 1 FROM data_scope ds
     WHERE ds.user_account_id = $2 AND ds.withdrawn_at IS NULL
       AND ds.valid_from <= $3::date
       AND (ds.valid_to IS NULL OR $3::date < ds.valid_to)
       AND ((ds.scope_kind = 'legal_entity' AND ds.scope_ref = d.legal_entity_id)
         OR (ds.scope_kind = 'client' AND ds.scope_ref = s.client_id)
         OR (ds.scope_kind = 'site' AND ds.scope_ref = d.site_id)
         OR (ds.scope_kind = 'department' AND ds.scope_ref = d.id))
  )`
  const [departments, stations] = await Promise.all([
    pool.query<{ id: string; name_ar: string; site_id: string; site_name_ar: string; client_id: string; client_name_ar: string }>(
      `SELECT d.id, d.name_ar, d.site_id, s.name_ar AS site_name_ar,
              s.client_id, c.name_ar AS client_name_ar
         FROM department d JOIN site s ON s.id = d.site_id
         JOIN client c ON c.id = s.client_id
        WHERE d.legal_entity_id = $1 AND ${scopePredicate}
        ORDER BY c.name_ar, s.name_ar, d.name_ar, d.id`, [legalEntityId, actorId, asOf]),
    pool.query<{
      id: string
      name_ar: string
      station_kind: ApprovalInboxFilterOptions['stations'][number]['station_kind']
      turnaround_sla_hours: number | null
    }>(
      `SELECT DISTINCT station.id, role.name_ar, station.station_kind, station.turnaround_sla_hours
         FROM daily_sheet ds
         JOIN department d ON d.id = ds.department_id
         JOIN site s ON s.id = ds.site_id
         JOIN approval_instance ai ON ai.daily_sheet_id = ds.id AND ai.state IN ('at_station', 'returned')
         JOIN approval_station station ON station.id = ai.current_station_id
         JOIN role ON role.id = station.role_id
        WHERE ds.legal_entity_id = $1 AND ${scopePredicate}
        ORDER BY role.name_ar, station.station_kind, station.id`, [legalEntityId, actorId, asOf]),
  ])
  const clientById = new Map<string, { id: string; name_ar: string }>()
  const siteById = new Map<string, { id: string; name_ar: string; client_id: string }>()
  const departmentRows = departments.rows.map((row) => {
    clientById.set(row.client_id, { id: row.client_id, name_ar: row.client_name_ar })
    siteById.set(row.site_id, { id: row.site_id, name_ar: row.site_name_ar, client_id: row.client_id })
    return { id: row.id, name_ar: row.name_ar, site_id: row.site_id }
  })
  return {
    clients: [...clientById.values()].sort((a, b) => a.name_ar.localeCompare(b.name_ar, 'ar')),
    sites: [...siteById.values()].sort((a, b) => a.name_ar.localeCompare(b.name_ar, 'ar')),
    departments: departmentRows,
    stations: stations.rows,
  }
}
