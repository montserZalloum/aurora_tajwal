import type { IdentifierKind, PersonIdentifierRow } from '@tajwal/contracts'
import { ulid } from 'ulid'
import type { Tx } from '../../platform/db/tx.js'
import { scoped, type ScopeContext } from '../iam/index.js'
import type { Queryable } from './person.repository.js'

/**
 * `person_identifier` reads and writes — the four chains (P1-T05, spec §1.2,
 * migration 0103). Kept apart from `identifier.service.ts` for the same reason
 * `person.repository.ts` is: the SQL and the row shape here, the business rules there.
 */

export type IdentifierDbRow = {
  id: string
  person_id: string
  kind: IdentifierKind
  value: string
  scope_device_serial: string | null
  scope_site_id: string | null
  valid_from: string
  valid_to: string | null
  source: string | null
  created_at: Date | string
}

const IDENTIFIER_COLUMNS = `
  pi.id, pi.person_id, pi.kind, pi.value, pi.scope_device_serial, pi.scope_site_id,
  pi.valid_from::text AS valid_from, pi.valid_to::text AS valid_to, pi.source, pi.created_at
`

export function mapIdentifierRow(row: IdentifierDbRow): PersonIdentifierRow {
  return {
    id: row.id,
    person_id: row.person_id,
    kind: row.kind,
    value: row.value,
    scope_device_serial: row.scope_device_serial,
    scope_site_id: row.scope_site_id,
    valid_from: row.valid_from,
    valid_to: row.valid_to,
    source: row.source,
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  }
}

export type IdentifierListPage = {
  rows: IdentifierDbRow[]
  totalRowCount: number
  liveCount: number
}

/**
 * Every chain of every PERIOD for the person — never collapsed to one row per kind
 * (A1, E-4: `listFor` is one row per chain per period). Scoped THROUGH the owning
 * person's `legal_entity_id`, because `person_identifier` carries no scope column of
 * its own.
 */
export async function listIdentifiersFor(
  queryable: Queryable,
  personId: string,
  ctx: ScopeContext,
): Promise<IdentifierDbRow[]> {
  const query = scoped(
    {
      text: `SELECT ${IDENTIFIER_COLUMNS}
               FROM person_identifier pi
               JOIN person p ON p.id = pi.person_id
              WHERE pi.person_id = $1`,
      values: [personId],
    },
    ctx,
    { legal_entity: 'p.legal_entity_id' },
  )
  const { rows } = await queryable.query<IdentifierDbRow>(
    `${query.text} ORDER BY pi.kind, pi.valid_from DESC`,
    query.values,
  )
  return rows
}

export async function listIdentifiersForPage(
  queryable: Queryable,
  personId: string,
  ctx: ScopeContext,
  page: { limit: number; offset: number },
): Promise<IdentifierListPage> {
  const query = scoped(
    {
      text: `SELECT ${IDENTIFIER_COLUMNS}
               FROM person_identifier pi
               JOIN person p ON p.id = pi.person_id
              WHERE pi.person_id = $1`,
      values: [personId, ctx.asOf],
    },
    ctx,
    { legal_entity: 'p.legal_entity_id' },
  )
  const limitIndex = query.values.length + 1
  const offsetIndex = query.values.length + 2
  const { rows } = await queryable.query<IdentifierDbRow & {
    __paged_list_row_present?: boolean
    total_row_count?: number
    live_count?: number
  }>(
    `
      WITH filtered AS MATERIALIZED (
        ${query.text}
      ),
      aggregate AS (
        SELECT count(*)::int AS total_row_count,
               count(*) FILTER (
                 WHERE valid_from::date <= $2::date
                   AND (valid_to IS NULL OR $2::date < valid_to::date)
               )::int AS live_count
          FROM filtered
      ),
      page AS (
        SELECT filtered.*, TRUE AS __paged_list_row_present
          FROM filtered
         ORDER BY kind, valid_from DESC, id DESC
         LIMIT $${limitIndex} OFFSET $${offsetIndex}
      )
      SELECT page.*, aggregate.total_row_count, aggregate.live_count
        FROM aggregate
        LEFT JOIN page ON true
       ORDER BY page.kind, page.valid_from DESC, page.id DESC
    `,
    [...query.values, page.limit, page.offset],
  )
  return {
    rows: rows.filter((row) => row.__paged_list_row_present === true),
    totalRowCount: Number(rows[0]?.total_row_count ?? 0),
    liveCount: Number(rows[0]?.live_count ?? 0),
  }
}

export async function readIdentifierRow(queryable: Queryable, id: string): Promise<IdentifierDbRow | undefined> {
  const { rows } = await queryable.query<IdentifierDbRow>(
    `SELECT ${IDENTIFIER_COLUMNS} FROM person_identifier pi WHERE pi.id = $1`,
    [id],
  )
  return rows[0]
}

export async function readIdentifierRowOrThrow(queryable: Queryable, id: string): Promise<IdentifierDbRow> {
  const row = await readIdentifierRow(queryable, id)
  if (!row) throw new Error(`identifier ${id} does not exist`)
  return row
}

export type InsertIdentifierInput = {
  personId: string
  kind: IdentifierKind
  value: string
  scopeDeviceSerial: string | null
  scopeSiteId: string | null
  validFrom: string
  validTo: string | null
  source: string | null
  createdBy: string
}

export async function insertIdentifier(tx: Tx, input: InsertIdentifierInput): Promise<string> {
  const id = ulid()
  await tx.query(
    `INSERT INTO person_identifier
       (id, person_id, kind, value, scope_device_serial, scope_site_id, valid_from, valid_to,
        source, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8::date, $9, $10)`,
    [
      id,
      input.personId,
      input.kind,
      input.value,
      input.scopeDeviceSerial,
      input.scopeSiteId,
      input.validFrom,
      input.validTo,
      input.source,
      input.createdBy,
    ],
  )
  return id
}

/**
 * VALIDITY ONLY (`PUT /identifiers/{id}`'s own contract): kind, value and scope are
 * never touched here, because editing them in place would rewrite the history every
 * punch already resolved through this row depends on.
 */
export async function updateIdentifierValidity(
  tx: Tx,
  id: string,
  validFrom: string,
  validTo: string | null,
): Promise<void> {
  await tx.query(
    'UPDATE person_identifier SET valid_from = $2::date, valid_to = $3::date WHERE id = $1',
    [id, validFrom, validTo],
  )
}
