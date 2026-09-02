import type { SightingStatus, UnresolvedBadgeListQuery, UnresolvedBadgeSighting } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import type { Queryable } from '../person.repository.js'

/**
 * `unresolved_badge_sighting` reads and writes (P1-T10a, spec §1.3 and §4, E-4,
 * migration 0104).
 *
 * PHASE 3 WRITES THE ROWS — its importer quarantines a punch it cannot place and records
 * the badge as evidence. Phase 1 owns the table, the screen and the three human actions,
 * which is why there is no `insert` in this file and that absence is deliberate: a badge
 * is never turned into a person by a machine (requirements §7-13).
 */

export type UnresolvedBadgeSightingDbRow = {
  id: string
  raw_badge: string
  device_serial: string
  site_id: string | null
  first_seen_at: Date | string
  last_seen_at: Date | string
  punch_count: number
  status: SightingStatus
  resolved_person_id: string | null
  resolved_by: string | null
  resolved_at: Date | string | null
}

const SIGHTING_COLUMNS = `
  ub.id, ub.raw_badge, ub.device_serial, ub.site_id, ub.first_seen_at, ub.last_seen_at,
  ub.punch_count, ub.status, ub.resolved_person_id, ub.resolved_by, ub.resolved_at
`

function toIso(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : value
}

export function mapSighting(row: UnresolvedBadgeSightingDbRow): UnresolvedBadgeSighting {
  return {
    id: row.id,
    raw_badge: row.raw_badge,
    device_serial: row.device_serial,
    site_id: row.site_id,
    first_seen_at: toIso(row.first_seen_at) as string,
    last_seen_at: toIso(row.last_seen_at) as string,
    punch_count: row.punch_count,
    status: row.status,
    resolved_person_id: row.resolved_person_id,
    resolved_by: row.resolved_by,
    resolved_at: toIso(row.resolved_at),
  }
}

export async function readSightingRowOrThrow(
  queryable: Queryable,
  id: string,
): Promise<UnresolvedBadgeSightingDbRow> {
  const { rows } = await queryable.query<UnresolvedBadgeSightingDbRow>(
    `SELECT ${SIGHTING_COLUMNS} FROM unresolved_badge_sighting ub WHERE ub.id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`unresolved badge sighting ${id} does not exist`)
  return row
}

export async function lockSightingRow(
  tx: Tx,
  id: string,
): Promise<UnresolvedBadgeSightingDbRow> {
  const { rows } = await tx.query<UnresolvedBadgeSightingDbRow>(
    `SELECT ${SIGHTING_COLUMNS} FROM unresolved_badge_sighting ub WHERE ub.id = $1 FOR UPDATE`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`unresolved badge sighting ${id} does not exist`)
  return row
}

/** E-4 sorts the queue by `punch_count`: the badge with forty punches behind it is first. */
export async function listSightingRows(
  queryable: Queryable,
  query: UnresolvedBadgeListQuery,
  page: { limit: number; offset: number },
): Promise<{ rows: UnresolvedBadgeSightingDbRow[]; total: number }> {
  const values: unknown[] = []
  const conditions: string[] = []
  if (query.site_id) {
    values.push(query.site_id)
    conditions.push(`ub.site_id = $${values.length}`)
  }
  if (query.status) {
    values.push(query.status)
    conditions.push(`ub.status = $${values.length}`)
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  // INV-9: over the whole filtered set, never the page.
  const counted = await queryable.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM unresolved_badge_sighting ub ${where}`,
    values,
  )
  const { rows } = await queryable.query<UnresolvedBadgeSightingDbRow>(
    `SELECT ${SIGHTING_COLUMNS}
       FROM unresolved_badge_sighting ub
       ${where}
      ORDER BY ub.punch_count DESC, ub.last_seen_at DESC, ub.id ASC
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, page.limit, page.offset],
  )
  return { rows, total: Number(counted.rows[0]?.count ?? '0') }
}

/**
 * The three human actions, as one statement each. `resolved_person_id` is set only by the
 * mapping: a dismissed or foreign badge belongs to nobody this system knows, and writing
 * a person onto it would be the machine reaching the verdict §7-13 forbids.
 */
export async function resolveSighting(
  tx: Tx,
  id: string,
  input: { status: SightingStatus; personId: string | null; by: string },
): Promise<void> {
  await tx.query(
    `UPDATE unresolved_badge_sighting
        SET status = $2, resolved_person_id = $3, resolved_by = $4, resolved_at = now()
      WHERE id = $1`,
    [id, input.status, input.personId, input.by],
  )
}
