import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type IdentifierKind,
  type PersonIdentifierRow,
} from '@tajwal/contracts'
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

type IdentifierWriteInput = Pick<
  InsertIdentifierInput,
  'kind' | 'value' | 'scopeDeviceSerial' | 'scopeSiteId' | 'validFrom' | 'validTo'
>

type ResolverIdentifierKind = 'client_badge' | 'biotime_id'

type IdentifierConflictRow = {
  id: string
  person_id: string
  kind: ResolverIdentifierKind
  value: string
  scope_device_serial: string | null
  scope_site_id: string | null
}

const RESOLVER_IDENTIFIER_KINDS: readonly ResolverIdentifierKind[] = ['client_badge', 'biotime_id']

function identifierScopeInvalid(input: IdentifierWriteInput, reason: string, messageAr: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.IdentifierScopeInvalid,
    status: 422,
    messageAr,
    messageEn: `${input.kind} requires a valid resolver scope (${reason})`,
    details: {
      kind: input.kind,
      value: input.value,
      reason,
      scope_device_serial: input.scopeDeviceSerial,
      scope_site_id: input.scopeSiteId,
    },
  })
}

function identifierConflict(
  input: IdentifierWriteInput & { personId: string },
  conflict?: IdentifierConflictRow,
): DomainError {
  const samePerson = conflict?.person_id === undefined || conflict.person_id === input.personId
  const sameScope =
    conflict?.scope_device_serial === input.scopeDeviceSerial &&
    conflict?.scope_site_id === input.scopeSiteId
  const sameKind = conflict?.kind === input.kind
  const reason =
    conflict === undefined
      ? 'database_exclusion'
      : samePerson && sameKind && sameScope
        ? 'exact_duplicate'
        : samePerson
          ? 'overlapping_period_for_person'
          : sameScope
            ? 'overlapping_owner'
            : 'overlapping_resolver_scope'

  const messageAr =
    reason === 'exact_duplicate'
      ? 'هذا المعرّف مسجّل مسبقاً لهذا الموظف ضمن فترة متداخلة.'
      : reason === 'overlapping_period_for_person'
        ? 'تتداخل فترة هذا المعرّف مع معرّف آخر لهذا الموظف.'
        : reason === 'overlapping_owner'
          ? 'المعرّف مستخدم لموظف آخر ضمن النطاق والفترة المحددين.'
          : 'يتعارض هذا المعرّف مع معرّف آخر يمكن أن يطابق البصمة نفسها ضمن النطاق والفترة.'

  return new DomainError({
    code: DOMAIN_ERROR_CODES.IdentifierConflict,
    status: 409,
    messageAr,
    messageEn: `identifier ${input.value} conflicts with an overlapping resolver identifier`,
    details: {
      reason,
      kind: input.kind,
      value: input.value,
      ...(conflict
        ? {
            conflicting_identifier_id: conflict.id,
            conflicting_person_id: conflict.person_id,
            conflicting_kind: conflict.kind,
            conflicting_scope_device_serial: conflict.scope_device_serial,
            conflicting_scope_site_id: conflict.scope_site_id,
          }
        : {}),
    },
  })
}

/**
 * The resolver treats device and site scopes as one matching space (an OR), while the
 * database's exclusion constraint only sees exact `(kind, scope_device, scope_site)`
 * tuples. Keep the stronger rule here so both POST /persons/:id/identifiers and the
 * E-4 sighting-map path reject a punch that could match two people.
 */
export async function assertIdentifierWriteAllowed(
  tx: Tx,
  input: IdentifierWriteInput & { personId: string },
  excludeIdentifierId?: string,
): Promise<void> {
  if (!RESOLVER_IDENTIFIER_KINDS.includes(input.kind as ResolverIdentifierKind)) return

  let resolverSiteId: string
  if (input.kind === 'client_badge') {
    if (!input.scopeDeviceSerial || input.scopeSiteId !== null) {
      throw identifierScopeInvalid(
        input,
        'client_badge_device_only',
        'بطاقة الدخول يجب أن ترتبط بجهاز محدد، وليس بموقع عام.',
      )
    }
    const { rows } = await tx.query<{ site_id: string }>(
      'SELECT site_id FROM device WHERE serial = $1',
      [input.scopeDeviceSerial],
    )
    resolverSiteId = rows[0]?.site_id ?? ''
    if (!resolverSiteId) {
      throw identifierScopeInvalid(
        input,
        'device_not_found',
        'الجهاز المحدد لهذه البطاقة غير مسجّل.',
      )
    }
  } else {
    if (!input.scopeSiteId || input.scopeDeviceSerial !== null) {
      throw identifierScopeInvalid(
        input,
        'biotime_id_site_only',
        'معرّف ساعة البصمة يجب أن يرتبط بموقع محدد، وليس بجهاز بعينه.',
      )
    }
    const { rows } = await tx.query<{ id: string }>(
      'SELECT id FROM site WHERE id = $1',
      [input.scopeSiteId],
    )
    resolverSiteId = rows[0]?.id ?? ''
    if (!resolverSiteId) {
      throw identifierScopeInvalid(
        input,
        'site_not_found',
        'الموقع المحدد لمعرّف ساعة البصمة غير مسجّل.',
      )
    }
  }

  const { rows } = await tx.query<IdentifierConflictRow>(
    `SELECT pi.id, pi.person_id, pi.kind, pi.value,
            pi.scope_device_serial, pi.scope_site_id
       FROM person_identifier pi
      WHERE pi.kind = ANY($1::text[])
        AND pi.value = $2
        AND daterange(pi.valid_from, pi.valid_to, '[)') && daterange($3::date, $4::date, '[)')
        AND pi.id <> COALESCE($5::text, '')
        AND (
          ($6::text IS NOT NULL AND (
            pi.scope_device_serial = $6
            OR pi.scope_site_id = $7
            OR (
              $7::text IS NOT NULL
              AND pi.scope_device_serial IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM device d
                 WHERE d.serial = pi.scope_device_serial
                   AND d.site_id = $7
              )
            )
          ))
          OR (
            $6::text IS NULL
            AND (
              pi.scope_site_id = $7
              OR (
                pi.scope_device_serial IS NOT NULL
                AND EXISTS (
                  SELECT 1 FROM device d
                   WHERE d.serial = pi.scope_device_serial
                     AND d.site_id = $7
                )
              )
            )
          )
        )
      LIMIT 1`,
    [
      RESOLVER_IDENTIFIER_KINDS,
      input.value,
      input.validFrom,
      input.validTo,
      excludeIdentifierId ?? null,
      input.scopeDeviceSerial,
      resolverSiteId,
    ],
  )

  const conflict = rows[0]
  if (conflict) throw identifierConflict({ ...input, personId: input.personId }, conflict)
}

function isIdentifierExclusionViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === '23P01' &&
    'constraint' in error &&
    (error as { constraint: unknown }).constraint === 'person_identifier_one_live_owner'
  )
}

export async function insertIdentifier(tx: Tx, input: InsertIdentifierInput): Promise<string> {
  await assertIdentifierWriteAllowed(tx, input)
  const id = ulid()
  try {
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
  } catch (error) {
    if (isIdentifierExclusionViolation(error)) throw identifierConflict(input)
    throw error
  }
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
