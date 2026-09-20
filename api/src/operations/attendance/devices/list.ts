import {
  DEVICE_CONNECTIONS,
  type BadgeSource,
  type DeviceConnection,
  type DeviceListResponse,
  type DeviceRow,
  type ListDevicesQuery,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf } from '../../../platform/http/pagination.js'
import { scopedByLegalEntity } from './devices-support.js'

/**
 * `GET /api/devices?site=&connection=&include_retired=` (PD-320). A-15's registry list and
 * T-5's device picker (PD-316: the guard is `attendance.device.manage` OR
 * `attendance.import.run`).
 *
 * INV-9: `totals` span the registry narrowed by `site`/`connection` but NEVER by
 * `include_retired` — a PLAIN, scoped SELECT of the site/connection-narrowed registry is
 * fetched ONCE (PD-310/tasks.md P3-T26 F4: `scoped()` appends its predicate at the literal
 * end and also matches a `FILTER (WHERE …)`, so no aggregate rides in the same text it
 * scopes), sorted by the database (`site_name_ar, site_id, name, id` — the fixture's
 * Arabic ordering depends on the DB's own collation, never a JS re-sort), and `rows`/
 * `totals` are each derived from that one already-sorted, already-scoped array.
 */

export type DeviceDbRow = {
  id: string
  legal_entity_id: string
  serial: string
  name: string
  model: string | null
  site_id: string
  site_name_ar: string
  location: string | null
  badge_source: BadgeSource
  connection: DeviceConnection
  ip: string | null
  poll_minutes: number
  has_credentials: boolean
  enrolled_at: Date
  retired_at: Date | null
  notes: string | null
  created_by: string | null
  created_at: Date
}

/** `health.ts`'s own convention for this module: fetch the `timestamptz` as a native `Date`
 *  and call `.toISOString()` explicitly — never `::text`, which (session timezone UTC,
 *  `platform/db/pool.ts`) renders a whole-hour offset as `+00`/`+03`, two digits short of
 *  `DeviceRow.enrolled_at`'s own "ISO-8601 with an offset". */
export function mapDeviceRow(row: DeviceDbRow): DeviceRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    serial: row.serial,
    name: row.name,
    model: row.model,
    site_id: row.site_id,
    site_name_ar: row.site_name_ar,
    location: row.location,
    badge_source: row.badge_source,
    connection: row.connection,
    ip: row.ip,
    poll_minutes: row.poll_minutes,
    has_credentials: row.has_credentials,
    enrolled_at: row.enrolled_at.toISOString(),
    retired_at: row.retired_at ? row.retired_at.toISOString() : null,
    notes: row.notes,
    created_by: row.created_by,
    created_at: row.created_at.toISOString(),
  }
}

export const DEVICE_COLUMNS = `d.id, d.legal_entity_id, d.serial, d.name, d.model, d.site_id,
  s.name_ar AS site_name_ar, d.location, d.badge_source, d.connection, d.ip, d.poll_minutes,
  d.has_credentials, d.enrolled_at, d.retired_at, d.notes, d.created_by, d.created_at`

export async function list(ctx: ScopeContext, query: ListDevicesQuery): Promise<DeviceListResponse> {
  const clauses: string[] = []
  const values: unknown[] = []
  if (query.site) {
    values.push(query.site)
    clauses.push(`d.site_id = $${values.length}`)
  }
  if (query.connection) {
    values.push(query.connection)
    clauses.push(`d.connection = $${values.length}`)
  }

  let base = {
    text:
      clauses.length > 0
        ? `SELECT ${DEVICE_COLUMNS} FROM device d JOIN site s ON s.id = d.site_id WHERE ${clauses.join(' AND ')}`
        : `SELECT ${DEVICE_COLUMNS} FROM device d JOIN site s ON s.id = d.site_id`,
    values,
  }
  base = scopedByLegalEntity(base, ctx, 'd.legal_entity_id')

  const { rows: registry } = await appPool().query<DeviceDbRow>(
    `${base.text} ORDER BY s.name_ar, d.site_id, d.name, d.id`,
    base.values,
  )

  const totals = {
    active: 0,
    retired: 0,
    without_credentials: 0,
    by_connection: Object.fromEntries(DEVICE_CONNECTIONS.map((connection) => [connection, 0])) as Record<
      DeviceConnection,
      number
    >,
  }
  for (const device of registry) {
    if (device.retired_at === null) {
      totals.active += 1
      totals.by_connection[device.connection] += 1
      if (device.connection === 'pull' && !device.has_credentials) totals.without_credentials += 1
    } else {
      totals.retired += 1
    }
  }

  const page = pageOf(query)
  const filteredRegistry = registry.filter((device) => query.include_retired || device.retired_at === null)
  const rows = filteredRegistry.slice(page.offset, page.offset + page.limit).map(mapDeviceRow)

  return { rows, total_row_count: filteredRegistry.length, totals }
}
