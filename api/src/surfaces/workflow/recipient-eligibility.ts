import type pg from 'pg'
import { businessDateStart, today } from '../../platform/time.js'
import type { StationKind } from '@tajwal/contracts'

type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>

export type SheetRecipientScope = {
  departmentId: string | null
  siteId: string
  clientId: string
  legalEntityId: string
}

export type ClientRecipientScope = {
  clientId: string
  legalEntityId: string
}

export type RecipientScope =
  | { kind: 'sheet'; value: SheetRecipientScope }
  | { kind: 'client'; value: ClientRecipientScope }

const SHEET_SCOPE_PREDICATE = `(
  (ds.scope_kind = 'department' AND ds.scope_ref = $3)
  OR (ds.scope_kind = 'site' AND ds.scope_ref = $4)
  OR (ds.scope_kind = 'client' AND ds.scope_ref = $5)
  OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = $6)
)`

const CLIENT_SCOPE_PREDICATE = `(
  ($3::text IS NULL AND $4::text IS NULL)
  AND ((ds.scope_kind = 'client' AND ds.scope_ref = $5)
  OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = $6)
  OR (ds.scope_kind = 'site' AND EXISTS (
    SELECT 1 FROM site scoped_site
     WHERE scoped_site.id = ds.scope_ref AND scoped_site.client_id = $5
  ))
  OR (ds.scope_kind = 'department' AND EXISTS (
    SELECT 1
      FROM department scoped_department
      JOIN site scoped_site ON scoped_site.id = scoped_department.site_id
     WHERE scoped_department.id = ds.scope_ref AND scoped_site.client_id = $5
  ))
  )
)`

async function eligibleRecipients(
  runner: Queryable,
  roleId: string,
  scope: RecipientScope,
  realm?: 'staff' | 'external',
): Promise<string[]> {
  const day = today()
  const value = scope.value
  const sheetScope = scope.kind === 'sheet' ? scope.value : null
  const { rows } = await runner.query<{ user_account_id: string }>(
    `SELECT DISTINCT ur.user_account_id
       FROM user_role ur
       JOIN data_scope ds ON ds.user_account_id = ur.user_account_id
       JOIN user_account ua ON ua.id = ur.user_account_id
       LEFT JOIN external_user_link l ON l.user_account_id = ua.id
      WHERE ur.role_id = $1 AND ur.withdrawn_at IS NULL
        AND ua.status = 'active' AND ua.is_system = false
        AND ua.legal_entity_id = $9
        AND ($8::text IS NULL OR ua.realm = $8)
        AND ur.valid_from <= $2 AND (ur.valid_to IS NULL OR $2 < ur.valid_to)
        AND ds.withdrawn_at IS NULL AND ds.valid_from <= $2 AND (ds.valid_to IS NULL OR $2 < ds.valid_to)
        -- The daily suspension job may not have run yet. An external link whose
        -- Amman due date has passed is already ineligible to act or receive a notice.
        AND (ua.realm <> 'external' OR (l.client_id = $5 AND l.offboarded_at IS NULL
          AND (l.reverify_due_at IS NULL OR l.reverify_due_at >= $7::timestamptz)))
        AND ${scope.kind === 'sheet' ? SHEET_SCOPE_PREDICATE : CLIENT_SCOPE_PREDICATE}`,
    [
      roleId,
      day,
      sheetScope?.departmentId ?? null,
      sheetScope?.siteId ?? null,
      value.clientId,
      value.legalEntityId,
      businessDateStart(day),
      realm ?? null,
      value.legalEntityId,
    ],
  )
  return rows.map((row) => row.user_account_id)
}

/** Every active user holding `roleId` with a data scope covering `scope` — spec §2.2's
 *  pool. Shared by arrival, rejection and escalation notifications and by the PD-714
 *  unstaffed-station warning, so a warning and a notice never disagree about who can act. */
export function recipientsForRoleWithinScope(
  runner: Queryable,
  roleId: string,
  scope: SheetRecipientScope,
  realm?: 'staff' | 'external',
): Promise<string[]> {
  return eligibleRecipients(runner, roleId, { kind: 'sheet', value: scope }, realm)
}

/** Active, linked holders with any live data scope inside this client's boundary. */
export function recipientsForRoleForClient(
  runner: Queryable,
  roleId: string,
  scope: ClientRecipientScope,
): Promise<string[]> {
  return eligibleRecipients(runner, roleId, { kind: 'client', value: scope }, 'external')
}

/** Return the configured client-rep station IDs with no eligible external holder. */
export async function unstaffedClientRepStationIds(
  runner: Queryable,
  stations: ReadonlyArray<{ stationId: string; role_id: string; station_kind: StationKind }>,
  scope: RecipientScope,
): Promise<string[]> {
  const clientStations = stations.filter((station) => station.station_kind === 'client_rep')
  if (clientStations.length === 0) return []

  const roleIds = [...new Set(clientStations.map((station) => station.role_id))]
  const eligibleRoles = await Promise.all(roleIds.map(async (roleId) => {
    const recipients = scope.kind === 'sheet'
      ? await recipientsForRoleWithinScope(runner, roleId, scope.value, 'external')
      : await recipientsForRoleForClient(runner, roleId, scope.value)
    return recipients.length > 0 ? roleId : null
  }))
  const eligibleRoleIds = new Set(eligibleRoles.filter((roleId): roleId is string => roleId !== null))

  return clientStations
    .filter((station) => !eligibleRoleIds.has(station.role_id))
    .map((station) => station.stationId)
}
