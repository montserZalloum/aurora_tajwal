import type { SightingStatus, UnresolvedBadgeListQuery, UnresolvedBadgeSighting } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import { pagedList } from '../../../platform/http/pagination.js'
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

/** The identifier facts the resolver uses when deciding whether a sighting is covered. */
export type IdentifierCoverage = Pick<
  import('../identifier.repository.js').IdentifierDbRow,
  'id' | 'person_id' | 'kind' | 'value' | 'scope_device_serial' | 'scope_site_id' | 'valid_from' | 'valid_to'
>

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
  if (query.raw_badge) {
    values.push(query.raw_badge)
    conditions.push(`ub.raw_badge = $${values.length}`)
  }
  if (query.device_serial) {
    values.push(query.device_serial)
    conditions.push(`ub.device_serial = $${values.length}`)
  }
  if (query.status && query.status !== 'all') {
    values.push(query.status)
    conditions.push(`ub.status = $${values.length}`)
  }
  const response = await pagedList<UnresolvedBadgeSightingDbRow>(queryable, {
    select: SIGHTING_COLUMNS,
    from: 'unresolved_badge_sighting ub',
    where: conditions.join(' AND '),
    values,
    orderBy: ['punch_count DESC', 'last_seen_at DESC', 'id ASC'],
    page: {
      page: Math.floor(page.offset / page.limit) + 1,
      limit: page.limit,
      offset: page.offset,
    },
  })
  return { rows: response.rows, total: response.total_row_count }
}

/**
 * Finds open E-4 sightings that a newly-created resolver identifier fully covers.
 *
 * Scope deliberately mirrors `resolve.ts`: a device client-badge mapping covers its
 * reader, while a site client-badge mapping covers every reader there; BioTime remains
 * site-wide. The two local-date checks use the sighting's
 * recorded first/last stamps, and the punch check is stricter: when live unknown-badge
 * evidence has an `entry_date_provisional`, that resolver date (with the same Asia/Amman
 * fallback) must also lie inside the identifier's half-open validity range.
 */
export async function listCoveredOpenSightingRows(
  tx: Tx,
  identifier: IdentifierCoverage,
  excludeSightingId?: string,
): Promise<UnresolvedBadgeSightingDbRow[]> {
  if (identifier.kind !== 'client_badge' && identifier.kind !== 'biotime_id') return []

  const { rows } = await tx.query<UnresolvedBadgeSightingDbRow>(
    `SELECT ${SIGHTING_COLUMNS}
       FROM unresolved_badge_sighting ub
       JOIN device d ON d.serial = ub.device_serial
      WHERE ub.status = 'open'
        AND ($7::text IS NULL OR ub.id <> $7)
        AND ub.raw_badge = $1
        AND (
          ($2::text = 'client_badge' AND (
            ($3::text IS NOT NULL AND ub.device_serial = $3)
            OR ($3::text IS NULL AND d.site_id = $4)
          ))
          OR ($2::text = 'biotime_id' AND d.site_id = $4)
        )
        AND $5::date <= (ub.first_seen_at AT TIME ZONE 'Asia/Amman')::date
        AND ($6::date IS NULL OR (ub.last_seen_at AT TIME ZONE 'Asia/Amman')::date < $6::date)
        AND NOT EXISTS (
          SELECT 1
            FROM punch_event pe
           WHERE pe.raw_badge = ub.raw_badge
             AND pe.device_serial = ub.device_serial
             AND pe.resolution_status = 'quarantined'
             AND pe.resolution_reason IN ('unknown_badge', 'ambiguous_badge')
             AND (
               coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date) < $5::date
               OR (
                 $6::date IS NOT NULL
                 AND $6::date <= coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date)
               )
             )
        )
      ORDER BY ub.id
      FOR UPDATE OF ub`,
    [
      identifier.value,
      identifier.kind,
      identifier.scope_device_serial,
      identifier.scope_site_id,
      identifier.valid_from,
      identifier.valid_to,
      excludeSightingId ?? null,
    ],
  )
  return rows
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
