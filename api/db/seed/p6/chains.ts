import type { CreateApprovalChainInput, StationKind } from '@tajwal/contracts'
import { CLIENTS } from '@tajwal/seed-data'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createChainService } from '../../../src/surfaces/workflow/index.js'
import type { RoleCode } from '../../../test/authz/matrix.js'
import { ROLE_ID } from '../access-control.js'
import { clientId as seededClientId } from '../p1/keys.js'
import { ownerPool } from '../owner-pool.js'

const CHAIN_VALID_FROM = '2026-01-01'

const WRITE_CTX: WriteContext = {
  actorId: 'p6-seed',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p6-seed-chains',
}

type SeedStation = {
  sequence: number
  stationKind: StationKind
  roleCode: RoleCode
  required: boolean
  turnaroundSlaHours: number
  escalatesToRoleCode: RoleCode | null
}

/** PD-651: every seeded client gets one date-versioned chain. */
function stationsFor(clientApproval: boolean): SeedStation[] {
  const stations: SeedStation[] = [
    {
      sequence: 1,
      stationKind: 'preparer',
      roleCode: 'site_supervisor',
      required: true,
      turnaroundSlaHours: 24,
      escalatesToRoleCode: 'department_head',
    },
  ]
  if (clientApproval) {
    stations.push(
      {
        sequence: 2,
        stationKind: 'supervisor',
        roleCode: 'site_manager',
        required: false,
        turnaroundSlaHours: 24,
        escalatesToRoleCode: 'project_manager',
      },
      {
        sequence: 3,
        stationKind: 'custom',
        roleCode: 'project_manager',
        required: false,
        turnaroundSlaHours: 24,
        escalatesToRoleCode: 'hr',
      },
      {
        sequence: 4,
        stationKind: 'client_rep',
        roleCode: 'external_client_rep',
        required: true,
        turnaroundSlaHours: 48,
        escalatesToRoleCode: null,
      },
    )
  } else {
    stations.push(
      {
        sequence: 2,
        stationKind: 'supervisor',
        roleCode: 'site_manager',
        required: true,
        turnaroundSlaHours: 24,
        escalatesToRoleCode: 'project_manager',
      },
      {
        sequence: 3,
        stationKind: 'custom',
        roleCode: 'project_manager',
        required: true,
        turnaroundSlaHours: 24,
        escalatesToRoleCode: null,
      },
    )
  }
  return stations
}

async function existingClientChainId(clientId: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM approval_chain
      WHERE scope_kind = 'client' AND scope_ref = $1 AND valid_from = $2::date
      LIMIT 1`,
    [clientId, CHAIN_VALID_FROM],
  )
  return rows[0]?.id ?? null
}

async function ensureClientChain(clientId: string, clientName: string, clientApproval: boolean): Promise<void> {
  if (await existingClientChainId(clientId)) return
  const input: CreateApprovalChainInput = {
    scope_kind: 'client',
    scope_ref: clientId,
    name_ar: `سلسلة اعتماد ${clientName}`,
    valid_from: CHAIN_VALID_FROM,
    stations: stationsFor(clientApproval).map((station) => ({
      sequence: station.sequence,
      role_id: ROLE_ID(station.roleCode),
      station_kind: station.stationKind,
      required: station.required,
      allows_dual: false,
      rotating: false,
      turnaround_sla_hours: station.turnaroundSlaHours,
      escalates_to_role_id: station.escalatesToRoleCode ? ROLE_ID(station.escalatesToRoleCode) : null,
    })),
  }
  await createChainService().create(input, WRITE_CTX)
}

export async function loadChains(): Promise<void> {
  for (const client of CLIENTS) {
    await ensureClientChain(seededClientId(client.id), client.name, client.clientApproval)
  }
}

/** PD-650/653: dev and QA seeds always start attendance with unsigned sheets and no old-model actions. */
export async function resetAttendanceApprovalState(): Promise<void> {
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    // F-3/PD-660: tajwal.closed_period_write is transaction-local and is set ONLY by this dev/QA approval-state reset.
    await client.query(`SELECT set_config('tajwal.closed_period_write', 'on', true)`)
    await client.query(`DELETE FROM approval_sheet_snapshot`)
    await client.query(`DELETE FROM approval_instance_event`)
    await client.query(`DELETE FROM approval_instance_step`)
    await client.query(`DELETE FROM approval_action WHERE subject_kind IN ('attendance_record', 'daily_sheet')`)
    // Every approval_batch row is attendance-only; its FK requires actions to be removed first.
    await client.query(`DELETE FROM approval_batch`)
    await client.query(`DELETE FROM client_approval`)
    await client.query(`DELETE FROM approval_instance`)
    await client.query(`DELETE FROM station_view_receipt`)
    await client.query(`UPDATE attendance_record
        SET status = 'captured', current_station_id = NULL,
            current_station_since = NULL, escalated_at = NULL
      WHERE status <> 'captured' OR current_station_id IS NOT NULL
         OR current_station_since IS NOT NULL OR escalated_at IS NOT NULL`)
    await client.query(`UPDATE daily_sheet
        SET status = 'open', supervisor_signed_by = NULL, supervisor_signed_at = NULL,
            supervisor_signed_title_ar = NULL, client_signed_by = NULL,
            client_signed_at = NULL, client_signed_title_ar = NULL
      WHERE status <> 'open' OR supervisor_signed_by IS NOT NULL
         OR supervisor_signed_at IS NOT NULL OR supervisor_signed_title_ar IS NOT NULL
         OR client_signed_by IS NOT NULL OR client_signed_at IS NOT NULL
         OR client_signed_title_ar IS NOT NULL`)
    // P1 replaces seeded department-scoped attendance chains with one client chain per client.
    await client.query(`DELETE FROM approval_station WHERE chain_id IN (
      SELECT id FROM approval_chain WHERE scope_kind = 'department'
    )`)
    await client.query(`DELETE FROM approval_chain WHERE scope_kind = 'department'`)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

/** The client chain for one department, used by seed delegations and examples. */
export type DepartmentChain = {
  chainId: string
  stationIdByKind: Partial<Record<StationKind, string>>
}

export async function departmentChain(departmentId: string): Promise<DepartmentChain> {
  const { rows: departmentRows } = await ownerPool().query<{ client_id: string }>(
    `SELECT s.client_id
       FROM department d JOIN site s ON s.id = d.site_id
      WHERE d.id = $1`,
    [departmentId],
  )
  const clientId = departmentRows[0]?.client_id
  if (!clientId) throw new Error(`departmentChain: department ${departmentId} has no site/client`)
  const chainId = await existingClientChainId(clientId)
  if (!chainId) throw new Error(`departmentChain: no client chain for ${clientId} — did loadChains() run?`)
  const { rows } = await ownerPool().query<{ id: string; station_kind: StationKind }>(
    `SELECT id, station_kind FROM approval_station WHERE chain_id = $1 ORDER BY sequence`,
    [chainId],
  )
  const stationIdByKind: Partial<Record<StationKind, string>> = {}
  for (const row of rows) stationIdByKind[row.station_kind] = row.id
  return { chainId, stationIdByKind }
}
