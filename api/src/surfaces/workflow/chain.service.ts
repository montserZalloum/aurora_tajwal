import type pg from 'pg'
import { ulid } from 'ulid'
import {
  type ApprovalChainsResponse,
  DOMAIN_ERROR_CODES,
  DomainError,
  type ApprovalChainRow,
  type ApprovalChainPreviewInput,
  type ApprovalChainPreviewResponse,
  type ApprovalChainWithStations,
  type ApprovalStationRow,
  type ChainsQuery,
  type ClientChainCoverageQuery,
  type ClientChainCoverageResponse,
  type CreateApprovalChainInput,
  type FieldError,
  type StationGate,
  type StationKind,
  type UpdateApprovalChainInput,
  type UpdateStationInput,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, pagedList } from '../../platform/http/pagination.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { today } from '../../platform/time.js'
import type { ChainService } from './index.js'
import { unstaffedClientRepStationIds } from './recipient-eligibility.js'

/**
 * `PgChainService` — chain resolution (spec §2.1), chain CRUD and the station
 * edit (spec §1.1, §4). No `ScopeContext` reaches this file's interface (fixed
 * by P6-T02a, `index.ts`): `list`/`get` take no actor, so a per-caller tenancy
 * predicate cannot live IN these two methods — `approval.controller.ts`
 * enforces the id-addressed routes' 404-not-403 rule itself, the same way
 * `resolve`'s own `legal_entity_id` filter below is the tenancy this method
 * CAN carry (a chain query always names the subject's own entity).
 */

type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>

// pg's `exclusion_violation` — `approval_chain_no_overlap` (0601, PD-461).
const EXCLUSION_VIOLATION = '23P01'

function pgErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = (error as { code: unknown }).code
  return typeof code === 'string' ? code : undefined
}

function fieldError(path: string, code: string, messageEn: string, messageAr: string): FieldError {
  return { path, code, message_en: messageEn, message_ar: messageAr }
}

function validationFailed(fields: FieldError[]): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'فشل التحقق من صحة الطلب',
    messageEn: `request body failed validation: ${fields.map((f) => `${f.path}: ${f.message_en}`).join('; ')}`,
    details: { fields },
  })
}

// ------------------------------------------------------------------- rows

type ChainDbRow = {
  id: string
  legal_entity_id: string
  scope_kind: ApprovalChainRow['scope_kind']
  scope_ref: string
  name_ar: string
  valid_from: string
  valid_to: string | null
  created_by: string | null
  created_at: Date
}

function mapChainRow(row: ChainDbRow): ApprovalChainRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    scope_kind: row.scope_kind,
    scope_ref: row.scope_ref,
    name_ar: row.name_ar,
    valid_from: row.valid_from,
    valid_to: row.valid_to,
    created_by: row.created_by,
    created_at: row.created_at.toISOString(),
  }
}

type StationDbRow = {
  id: string
  legal_entity_id: string
  chain_id: string
  sequence: number
  role_id: string
  is_external: boolean
  allows_dual: boolean
  rotating: boolean
  turnaround_sla_hours: number | null
  escalates_to_role_id: string | null
  station_kind: StationKind
  holds_subject: boolean
  required: boolean
  gates: StationGate[]
}

/** Exported for `approval.service.ts` (same module, CONVENTIONS §1) — the act/reject/
 *  queue path maps `approval_station` rows the same way chain reads do. */
export function mapStationRow(row: StationDbRow): ApprovalStationRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    chain_id: row.chain_id,
    sequence: row.sequence,
    role_id: row.role_id,
    is_external: row.is_external,
    allows_dual: row.allows_dual,
    rotating: row.rotating,
    turnaround_sla_hours: row.turnaround_sla_hours,
    escalates_to_role_id: row.escalates_to_role_id,
    station_kind: row.station_kind,
    holds_subject: row.holds_subject,
    required: row.required,
    gates: row.gates,
  }
}

const CHAIN_COLUMNS =
  `id, legal_entity_id, scope_kind, scope_ref, name_ar, ` +
  `valid_from::text AS valid_from, valid_to::text AS valid_to, created_by, created_at`

const STATION_COLUMNS =
  `id, legal_entity_id, chain_id, sequence, role_id, is_external, allows_dual, rotating, ` +
  `turnaround_sla_hours, escalates_to_role_id, station_kind, holds_subject, required, gates`

/** Exported as `loadStationsForChain` — `approval.service.ts` loads a chain's stations
 *  the same way to run `state-machine.ts`'s pure functions over them. */
export async function loadStations(runner: Queryable, chainId: string): Promise<ApprovalStationRow[]> {
  const { rows } = await runner.query(
    `SELECT ${STATION_COLUMNS} FROM approval_station WHERE chain_id = $1 ORDER BY sequence`,
    [chainId],
  )
  return (rows as StationDbRow[]).map(mapStationRow)
}
export { loadStations as loadStationsForChain }

/** One station, tenancy-scoped by `legal_entity_id` (`approval.service.ts`'s act/reject/
 *  queue path — a mismatched entity finds no row, which is the 404 tenancy needs). */
export async function loadStationById(
  runner: Queryable,
  id: string,
  legalEntityId: string,
): Promise<ApprovalStationRow | undefined> {
  const { rows } = await runner.query(
    `SELECT ${STATION_COLUMNS} FROM approval_station WHERE id = $1 AND legal_entity_id = $2`,
    [id, legalEntityId],
  )
  const row = (rows as StationDbRow[])[0]
  return row ? mapStationRow(row) : undefined
}

async function loadChainDbRow(runner: Queryable, id: string): Promise<ChainDbRow | undefined> {
  const { rows } = await runner.query(`SELECT ${CHAIN_COLUMNS} FROM approval_chain WHERE id = $1`, [id])
  return (rows as ChainDbRow[])[0]
}

async function loadChainWithStations(runner: Queryable, id: string): Promise<ApprovalChainWithStations> {
  const chain = await loadChainDbRow(runner, id)
  if (!chain) throw new Error(`approval_chain ${id} does not exist`)
  const stations = await loadStations(runner, id)
  const unstaffed = chain.scope_kind === 'client'
    ? await unstaffedClientRepStationIds(
      runner,
      stations.map((station) => ({ stationId: station.id, role_id: station.role_id, station_kind: station.station_kind })),
      { kind: 'client', value: { clientId: chain.scope_ref, legalEntityId: chain.legal_entity_id } },
    )
    : []
  return {
    ...mapChainRow(chain),
    stations,
    warnings: await chainWarnings(runner, chain, stations),
    unstaffed_client_station_ids: unstaffed,
  }
}

/**
 * `approval_station.station_kind` decides `is_external`/`holds_subject`/
 * `gates` — byte-for-byte `fixtures/p6/chains.ts:deriveFromStationKind`
 * (PD-650 / PD-653: an external client station still holds the daily sheet).
 */
function deriveFromStationKind(
  stationKind: StationKind,
): { isExternal: boolean; holdsSubject: boolean; gates: StationGate[] } {
  if (stationKind === 'client_rep') return { isExternal: true, holdsSubject: true, gates: ['payroll', 'invoice'] }
  return { isExternal: false, holdsSubject: true, gates: ['payroll', 'invoice'] }
}

/**
 * The realm law (spec §1.1, gate.md M11 row): a `client_rep` station's role must
 * be `external`-realm, every other kind's role must be `staff`-realm. Needs a DB
 * round trip (role realm is not knowable from the payload) — never a plain zod
 * check, so this runs inside `create`/`fork`, not `createApprovalChainSchema`.
 * Returns one `FieldError` per station whose role names the wrong realm (or no
 * role at all), path `stations.<i>.role_id` — gate.md's own words.
 */
async function realmMismatchErrors(
  runner: Queryable,
  stations: ReadonlyArray<{ role_id: string; station_kind: StationKind }>,
): Promise<FieldError[]> {
  const roleIds = [...new Set(stations.map((s) => s.role_id))]
  if (roleIds.length === 0) return []
  const { rows } = await runner.query('SELECT id, realm FROM role WHERE id = ANY($1)', [roleIds])
  const realmById = new Map((rows as Array<{ id: string; realm: string }>).map((r) => [r.id, r.realm]))
  const errors: FieldError[] = []
  stations.forEach((station, index) => {
    const expected = station.station_kind === 'client_rep' ? 'external' : 'staff'
    const actual = realmById.get(station.role_id)
    if (actual === undefined) {
      errors.push(
        fieldError(
          `stations.${index}.role_id`,
          'unknown_role',
          `role_id ${station.role_id} does not name a role`,
          'الدور غير موجود',
        ),
      )
      return
    }
    if (actual !== expected) {
      errors.push(
        fieldError(
          `stations.${index}.role_id`,
          'realm_mismatch',
          `station_kind ${station.station_kind} needs a ${expected}-realm role; ${station.role_id} is ${actual}`,
          'واقع الدور لا يطابق نوع المحطة',
        ),
      )
    }
  })
  return errors
}

/** Finds the standing chain an overlapping INSERT hit — PD-461's `details.standing_chain_id`. */
async function findStandingChain(
  runner: Queryable,
  legalEntityId: string,
  scopeKind: string,
  scopeRef: string,
  validFrom: string,
  validTo: string | null,
): Promise<string | undefined> {
  const { rows } = await runner.query(
    `SELECT id FROM approval_chain
      WHERE legal_entity_id = $1 AND scope_kind = $2 AND scope_ref = $3
        AND daterange(valid_from, valid_to, '[)') && daterange($4::date, $5::date, '[)')
      ORDER BY valid_from
      LIMIT 1`,
    [legalEntityId, scopeKind, scopeRef, validFrom, validTo],
  )
  return (rows as Array<{ id: string }>)[0]?.id
}

function chainOverlapError(standingChainId: string | undefined): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'فشل التحقق من صحة الطلب',
    messageEn: 'the client already has an approval chain for part of this validity period',
    details: {
      fields: [fieldError(
        'valid_from',
        'overlap',
        'the requested validity period overlaps an existing chain for this client',
        'تتداخل فترة السريان مع سلسلة اعتماد قائمة لهذا العميل',
      )],
      standing_chain_id: standingChainId ?? null,
    },
  })
}

async function insertStation(
  tx: Tx,
  chainId: string,
  legalEntityId: string,
  station: {
    sequence: number
    role_id: string
    station_kind: StationKind
    required: boolean
    allows_dual: boolean
    rotating: boolean
    turnaround_sla_hours: number | null
    escalates_to_role_id: string | null
  },
): Promise<ApprovalStationRow> {
  const derived = deriveFromStationKind(station.station_kind)
  const id = ulid()
  const { rows } = await tx.query(
    `INSERT INTO approval_station
       (id, legal_entity_id, chain_id, sequence, role_id, is_external, allows_dual, rotating,
        turnaround_sla_hours, escalates_to_role_id, station_kind, holds_subject, required, gates)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::text[])
     RETURNING ${STATION_COLUMNS}`,
    [
      id,
      legalEntityId,
      chainId,
      station.sequence,
      station.role_id,
      derived.isExternal,
      station.allows_dual,
      station.rotating,
      station.turnaround_sla_hours,
      station.escalates_to_role_id,
      station.station_kind,
      derived.holdsSubject,
      station.required,
      derived.gates,
    ],
  )
  const row = (rows as StationDbRow[])[0]
  if (!row) throw new Error(`approval_station insert for chain ${chainId} returned no row`)
  return mapStationRow(row)
}

/**
 * PD-654 (F-6/D-4) does not use delegation in the warning: this advisory asks
 * whether one currently assigned person could satisfy every required station
 * on any department belonging to the client. It never blocks a save.
 */
async function chainWarnings(
  runner: Queryable,
  chain: ChainDbRow,
  stations: readonly ApprovalStationRow[],
): Promise<Array<'single_person_chain'>> {
  if (chain.scope_kind !== 'client' || stations.filter((station) => station.required).length < 2) return []
  const { rows } = await runner.query<{ warning: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM site s
         JOIN department d ON d.site_id = s.id
         JOIN user_account ua ON true
        WHERE s.client_id = $2
          AND ua.realm = 'staff'
          AND ua.is_system = false
          AND NOT EXISTS (
            SELECT 1
              FROM approval_station required_station
             WHERE required_station.chain_id = $1 AND required_station.required
               AND NOT EXISTS (
                 SELECT 1
                   FROM user_role ur
                   JOIN data_scope ds ON ds.user_account_id = ur.user_account_id
                  WHERE ur.user_account_id = ua.id
                    AND ur.role_id = required_station.role_id
                    AND ur.withdrawn_at IS NULL
                    AND ur.valid_from <= CURRENT_DATE
                    AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
                    AND ds.withdrawn_at IS NULL
                    AND ds.valid_from <= CURRENT_DATE
                    AND (ds.valid_to IS NULL OR CURRENT_DATE < ds.valid_to)
                    AND (
                      (ds.scope_kind = 'department' AND ds.scope_ref = d.id)
                      OR (ds.scope_kind = 'site' AND ds.scope_ref = s.id)
                      OR (ds.scope_kind = 'client' AND ds.scope_ref = s.client_id)
                      OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = $3)
                    )
               )
          )
     ) AS warning`,
    [chain.id, chain.scope_ref, chain.legal_entity_id],
  )
  return rows[0]?.warning ? ['single_person_chain'] : []
}

function validityErrors(
  scopeKind: string,
  scopeRef: string,
  stations: ReadonlyArray<{
    sequence: number
    role_id: string
    station_kind: StationKind
    required: boolean
  }>,
): FieldError[] {
  const errors: FieldError[] = []
  if (scopeKind !== 'client') {
    errors.push(fieldError('scope_kind', 'client_scope_required', 'attendance chains must be client-scoped', 'يجب أن تكون سلسلة الحضور خاصة بعميل'))
  }
  if (!scopeRef) errors.push(fieldError('scope_ref', 'required', 'client id is required', 'العميل مطلوب'))
  if (stations.length < 2) {
    errors.push(fieldError('stations', 'min', 'a chain needs at least two stations', 'يجب أن تتضمن السلسلة محطتين على الأقل'))
    return errors
  }
  const ordered = [...stations].sort((a, b) => a.sequence - b.sequence)
  if (ordered[0]?.station_kind !== 'preparer') {
    errors.push(fieldError('stations.0.station_kind', 'preparer_required', 'station 1 must be preparer', 'المحطة الأولى يجب أن تكون المُعِدّ'))
  }
  if (ordered[0] && !ordered[0].required) {
    errors.push(fieldError('stations.0.required', 'preparer_required', 'the preparer station is required', 'محطة المُعِدّ إلزامية'))
  }
  const final = ordered.at(-1)
  if (final && !final.required) {
    errors.push(fieldError(`stations.${stations.indexOf(final)}.required`, 'final_required', 'the final station is required', 'المحطة الأخيرة إلزامية'))
  }
  ordered.forEach((station, index) => {
    const inputIndex = stations.indexOf(station)
    if (station.sequence !== index + 1) {
      errors.push(fieldError(`stations.${inputIndex}.sequence`, 'contiguous', 'station sequence must be contiguous from 1', 'ترتيب المحطات يجب أن يكون متتابعاً بدءاً من 1'))
    }
    if (station.station_kind === 'preparer' && index !== 0) {
      errors.push(fieldError(`stations.${inputIndex}.station_kind`, 'preparer_position', 'preparer may only be the first station', 'المُعِدّ يجب أن يكون المحطة الأولى'))
    }
  })
  return errors
}

async function validateClientChain(
  runner: Queryable,
  legalEntityId: string,
  scopeKind: string,
  scopeRef: string,
  stations: ReadonlyArray<{
    sequence: number
    role_id: string
    station_kind: StationKind
    required: boolean
  }>,
): Promise<FieldError[]> {
  const errors = validityErrors(scopeKind, scopeRef, stations)
  const { rows: clientRows } = await runner.query<{ id: string }>(
    'SELECT id FROM client WHERE id = $1 AND legal_entity_id = $2 AND archived_at IS NULL',
    [scopeRef, legalEntityId],
  )
  if (!clientRows[0]) {
    errors.push(fieldError('scope_ref', 'client_not_found', `client ${scopeRef} does not exist`, 'العميل غير موجود'))
  }
  errors.push(...(await realmMismatchErrors(runner, stations)))
  const preparer = stations.find((station) => station.sequence === 1)
  if (preparer?.role_id) {
    const { rows: permissionRows } = await runner.query<{ allowed: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM role_permission rp JOIN permission p ON p.id = rp.permission_id
          WHERE rp.role_id = $1 AND p.code = 'attendance.attendance_record.manage'
       ) AS allowed`,
      [preparer.role_id],
    )
    if (!permissionRows[0]?.allowed) {
      errors.push(fieldError('stations.0.role_id', 'preparer_cannot_sign', 'the preparer role needs attendance.attendance_record.manage', 'دور المُعِدّ لا يملك صلاحية إدارة سجلات الحضور'))
    }
  }
  return errors
}

/** The payroll approval predicate uses the same §6.3 rules as chain resolution.
 *  A configured chain is not usable when its preparer role loses
 *  `attendance.attendance_record.manage`, even though the dated chain row still
 *  exists. */
export async function isAttendanceChainValid(runner: Queryable, chainId: string): Promise<boolean> {
  const chain = await loadChainDbRow(runner, chainId)
  if (!chain) return false
  const stations = await loadStations(runner, chainId)
  return (await validateClientChain(
    runner,
    chain.legal_entity_id,
    chain.scope_kind,
    chain.scope_ref,
    stations,
  )).length === 0
}

// ------------------------------------------------------------------- service

export function createPgChainService(): ChainService {
  return {
    async preview(input: ApprovalChainPreviewInput, legalEntityId: string): Promise<ApprovalChainPreviewResponse | null> {
      const pool = appPool()
      const clientRows = await pool.query<{ id: string }>(
        `SELECT id FROM client WHERE id = $1 AND legal_entity_id = $2 AND archived_at IS NULL`,
        [input.client_id, legalEntityId],
      )
      if (!clientRows.rows[0]) return null
      const requiredRoles = [...new Set(input.stations.filter((station) => station.required).map((station) => station.role_id))]
      if (requiredRoles.length < 2) return { warnings: [] }
      const asOf = today()
      const { rows } = await pool.query<{ warning: boolean }>(
        `SELECT EXISTS (
           SELECT 1
             FROM user_account ua
            WHERE ua.realm = 'staff' AND ua.status = 'active' AND ua.is_system = false
              AND NOT EXISTS (
                SELECT 1
                  FROM unnest($3::text[]) AS required_role(role_id)
                 WHERE NOT EXISTS (
                   SELECT 1
                     FROM user_role ur
                     JOIN data_scope ds ON ds.user_account_id = ur.user_account_id
                    WHERE ur.user_account_id = ua.id AND ur.role_id = required_role.role_id
                      AND ur.withdrawn_at IS NULL AND ur.valid_from <= $4::date
                      AND (ur.valid_to IS NULL OR $4::date < ur.valid_to)
                      AND ds.withdrawn_at IS NULL AND ds.valid_from <= $4::date
                      AND (ds.valid_to IS NULL OR $4::date < ds.valid_to)
                      AND EXISTS (
                        SELECT 1
                          FROM site s JOIN department d ON d.site_id = s.id
                         WHERE s.client_id = $1 AND s.legal_entity_id = $2
                           AND s.archived_at IS NULL
                           AND d.opened_on <= $4::date AND (d.closed_on IS NULL OR $4::date < d.closed_on)
                           AND (
                             (ds.scope_kind = 'department' AND ds.scope_ref = d.id)
                             OR (ds.scope_kind = 'site' AND ds.scope_ref = s.id)
                             OR (ds.scope_kind = 'client' AND ds.scope_ref = s.client_id)
                             OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = $2)
                           )
                      )
                 )
              )
         ) AS warning`,
        [input.client_id, legalEntityId, requiredRoles, asOf],
      )
      return { warnings: rows[0]?.warning ? ['single_person_chain'] : [] }
    },

    async resolve(subject, tx, attendanceOnly = false) {
      const runner: Queryable = tx ?? appPool()
      // PD-651 (F-9): the daily-sheet engine opts into client-only resolution.
      // Existing non-attendance callers keep the legacy specificity ladder.
      const { rows } = attendanceOnly
        ? await runner.query(
            `SELECT ${CHAIN_COLUMNS}
               FROM approval_chain
              WHERE legal_entity_id = $1 AND scope_kind = 'client' AND scope_ref = $3
                AND valid_from <= $2::date
                AND (valid_to IS NULL OR $2::date < valid_to)
              LIMIT 1`,
            [subject.legalEntityId, subject.entryDate, subject.clientId],
          )
        : await runner.query(
            `SELECT ${CHAIN_COLUMNS}
               FROM approval_chain
              WHERE legal_entity_id = $1
                AND valid_from <= $2::date
                AND (valid_to IS NULL OR $2::date < valid_to)
                AND (
                  (scope_kind = 'department' AND scope_ref = $3)
                  OR (scope_kind = 'work_package' AND scope_ref = $4)
                  OR (scope_kind = 'site' AND scope_ref = $5)
                  OR (scope_kind = 'client' AND scope_ref = $6)
                  OR (scope_kind = 'legal_entity' AND scope_ref = $1)
                )
              ORDER BY CASE scope_kind
                         WHEN 'department' THEN 1 WHEN 'work_package' THEN 2
                         WHEN 'site' THEN 3 WHEN 'client' THEN 4 WHEN 'legal_entity' THEN 5
                       END
              LIMIT 1`,
            [
              subject.legalEntityId,
              subject.entryDate,
              subject.departmentId,
              subject.workPackageId ?? null,
              subject.siteId,
              subject.clientId,
            ],
          )
      const chainRow = (rows as ChainDbRow[])[0]
      if (!chainRow) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ChainNotResolved,
          status: 409,
          messageAr: 'لا توجد سلسلة موافقات تغطي هذا الموظف بهذا التاريخ',
          messageEn:
            `no approval_chain covers legal_entity ${subject.legalEntityId} ` +
            `(department ${subject.departmentId ?? '—'}, site ${subject.siteId}, client ${subject.clientId}) ` +
            `on ${subject.entryDate}`,
          details: { subject },
        })
      }
      const stations = await loadStations(runner, chainRow.id)
      if (attendanceOnly) {
        const errors = await validateClientChain(
          runner,
          chainRow.legal_entity_id,
          chainRow.scope_kind,
          chainRow.scope_ref,
          stations,
        )
        if (errors.length > 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ChainNotResolved,
            status: 409,
            messageAr: 'لا توجد سلسلة اعتماد صالحة لهذا العميل بهذا التاريخ',
            messageEn: `client chain ${chainRow.id} is invalid for ${subject.entryDate}`,
            details: { fields: errors },
          })
        }
      }
      return { chain: mapChainRow(chainRow), stations }
    },

    async list(query: ChainsQuery, legalEntityId: string): Promise<ApprovalChainsResponse> {
      const filters: string[] = ['legal_entity_id = $1']
      const values: unknown[] = [legalEntityId]
      if (query.scope_kind !== undefined) {
        values.push(query.scope_kind)
        filters.push(`scope_kind = $${values.length}`)
      }
      if (query.scope_ref !== undefined) {
        values.push(query.scope_ref)
        filters.push(`scope_ref = $${values.length}`)
      }
      const pool = appPool()
      const result = await pagedList<ApprovalChainRow, Record<string, never>>(pool, {
        select: CHAIN_COLUMNS,
        from: 'approval_chain',
        where: filters.join(' AND '),
        values,
        orderBy: ['scope_kind ASC', 'scope_ref ASC', 'valid_from ASC', 'id ASC'],
        mapRow: (raw) => mapChainRow(raw as unknown as ChainDbRow),
        mapTotals: () => ({}),
        page: pageOf(query),
      })
      const withStations: ApprovalChainWithStations[] = []
      for (const chain of result.rows) {
        const stations = await loadStations(pool, chain.id)
        const dbRow = await loadChainDbRow(pool, chain.id)
        if (!dbRow) continue
        const unstaffed = dbRow.scope_kind === 'client'
          ? await unstaffedClientRepStationIds(
            pool,
            stations.map((station) => ({ stationId: station.id, role_id: station.role_id, station_kind: station.station_kind })),
            { kind: 'client', value: { clientId: dbRow.scope_ref, legalEntityId: dbRow.legal_entity_id } },
          )
          : []
        withStations.push({
          ...chain,
          stations,
          warnings: await chainWarnings(pool, dbRow, stations),
          unstaffed_client_station_ids: unstaffed,
        })
      }
      return { ...result, rows: withStations }
    },

    async clientCoverage(query: ClientChainCoverageQuery, legalEntityId: string): Promise<ClientChainCoverageResponse> {
      const { rows } = await appPool().query<ClientChainCoverageResponse['rows'][number]>(
        `WITH active_clients AS (
           SELECT DISTINCT c.id, c.name_ar
             FROM client c
             JOIN site s ON s.client_id = c.id AND s.archived_at IS NULL
             JOIN department d ON d.site_id = s.id
              AND d.opened_on <= CURRENT_DATE
              AND (d.closed_on IS NULL OR CURRENT_DATE < d.closed_on)
            WHERE c.legal_entity_id = $1 AND c.archived_at IS NULL
         ), valid_chains AS (
           SELECT ch.id AS chain_id, ch.scope_ref AS client_id, ch.valid_to
             FROM approval_chain ch
             JOIN approval_station station ON station.chain_id = ch.id
             JOIN role ON role.id = station.role_id
            WHERE ch.legal_entity_id = $1 AND ch.scope_kind = 'client'
              AND ch.valid_from <= CURRENT_DATE
              AND (ch.valid_to IS NULL OR CURRENT_DATE < ch.valid_to)
            GROUP BY ch.id, ch.scope_ref, ch.valid_to
           HAVING count(*) >= 2
              AND min(station.sequence) = 1
              AND max(station.sequence) = count(*)
              AND count(DISTINCT station.sequence) = count(*)
              AND count(*) FILTER (WHERE station.station_kind = 'preparer') = 1
              AND count(*) FILTER (WHERE station.sequence = 1 AND station.station_kind = 'preparer' AND station.required) = 1
              AND bool_or(station.required AND station.sequence = (
                SELECT max(last_station.sequence) FROM approval_station last_station WHERE last_station.chain_id = ch.id
              ))
              AND bool_and((station.station_kind = 'client_rep' AND role.realm = 'external')
                         OR (station.station_kind <> 'client_rep' AND role.realm = 'staff'))
              AND bool_or(station.sequence = 1 AND EXISTS (
                SELECT 1 FROM role_permission rp JOIN permission p ON p.id = rp.permission_id
                 WHERE rp.role_id = station.role_id AND p.code = 'attendance.attendance_record.manage'
              ))
         ), live_chain AS (
           SELECT DISTINCT ON (ac.id) ac.id AS client_id, vc.chain_id, vc.valid_to
             FROM active_clients ac
             LEFT JOIN valid_chains vc ON vc.client_id = ac.id
            ORDER BY ac.id, vc.valid_to ASC NULLS FIRST
         )
         SELECT ac.id AS client_id, ac.name_ar AS client_name_ar,
                CASE WHEN lc.chain_id IS NULL THEN 'missing' ELSE 'ending_soon' END AS reason,
                lc.chain_id, lc.valid_to::text AS valid_to
           FROM active_clients ac
           LEFT JOIN live_chain lc ON lc.client_id = ac.id
          WHERE lc.chain_id IS NULL
             OR (lc.valid_to <= CURRENT_DATE + $2::int AND NOT EXISTS (
                  SELECT 1 FROM approval_chain successor
                   WHERE successor.legal_entity_id = $1
                     AND successor.scope_kind = 'client'
                     AND successor.scope_ref = ac.id
                     AND successor.valid_from = lc.valid_to
                ))
          ORDER BY ac.name_ar, ac.id`,
        [legalEntityId, query.ending_within_days],
      )
      return { rows }
    },

    async get(id: string): Promise<ApprovalChainWithStations> {
      return loadChainWithStations(appPool(), id)
    },

    // `by` is unused: create() writes no audit_event of its own (only
    // updateStation() does, per the brief) — named `_by` so `noUnusedParameters`
    // does not fail a signature the `ChainService` interface fixes positionally.
    async create(input: CreateApprovalChainInput, _by: WriteContext): Promise<ApprovalChainWithStations> {
      const pool = appPool()
      // Resolved once, up front: needed both for the INSERT (explicit, never left
      // to the column DEFAULT, so this function and the 23P01 branch below always
      // agree on it) and for `findStandingChain` if the write collides. Routes
      // supply the caller's tenant; seed/system callers retain the DB default.
      const entityRows = _by.legalEntityId
        ? []
        : (await pool.query('SELECT default_legal_entity_id() AS id')).rows as Array<{ id: string }>
      const legalEntityId = _by.legalEntityId ?? entityRows[0]?.id
      if (!legalEntityId) throw new Error('create: default_legal_entity_id() returned no row')
      const mismatches = await validateClientChain(
        pool,
        legalEntityId,
        input.scope_kind,
        input.scope_ref,
        input.stations,
      )
      if (mismatches.length > 0) throw validationFailed(mismatches)

      return inTransaction(async (tx) => {
        const chainId = ulid()
        try {
          await tx.query(
            `INSERT INTO approval_chain
               (id, legal_entity_id, scope_kind, scope_ref, name_ar, valid_from)
             VALUES ($1, $2, $3, $4, $5, $6::date)`,
            [
              chainId,
              legalEntityId,
              input.scope_kind,
              input.scope_ref,
              input.name_ar,
              input.valid_from,
            ],
          )
        } catch (error) {
          if (pgErrorCode(error) === EXCLUSION_VIOLATION) {
            const standingId = await findStandingChain(
              appPool(),
              legalEntityId,
              input.scope_kind,
              input.scope_ref,
              input.valid_from,
              null,
            )
            throw chainOverlapError(standingId)
          }
          throw error
        }

        const stations: ApprovalStationRow[] = []
        for (const station of input.stations) {
          stations.push(await insertStation(tx, chainId, legalEntityId, station))
        }
        return loadChainWithStations(tx, chainId)
      })
    },

    // `by` unused for the same reason create()'s is — see that method's comment.
    async fork(
      id: string,
      input: UpdateApprovalChainInput,
      _by: WriteContext,
    ): Promise<ApprovalChainWithStations> {
      const pool = appPool()
      const oldChain = await loadChainDbRow(pool, id)
      if (!oldChain) throw new Error(`approval_chain ${id} does not exist`)

      if (input.valid_from <= oldChain.valid_from || (oldChain.valid_to !== null && input.valid_from >= oldChain.valid_to)) {
        throw validationFailed([
          fieldError('valid_from', 'fork_date', 'fork date must be inside the old chain range and after its start', 'تاريخ النسخة الجديدة يجب أن يأتي بعد بداية السلسلة وداخل فترة سريانها'),
        ])
      }
      const stationErrors = await validateClientChain(
        pool,
        oldChain.legal_entity_id,
        oldChain.scope_kind,
        oldChain.scope_ref,
        input.stations,
      )
      if (stationErrors.length > 0) throw validationFailed(stationErrors)

      return inTransaction(async (tx) => {
        // NEVER an in-place edit (0601's own comment): the OLD chain row ends at
        // the fork date; subjects already in flight keep `current_station_id`,
        // which still points at an OLD `approval_station` row — nothing to
        // migrate (spec §2.1, §1.1).
        await tx.query('UPDATE approval_chain SET valid_to = $2::date WHERE id = $1', [id, input.valid_from])

        const newChainId = ulid()
        try {
          await tx.query(
            `INSERT INTO approval_chain
               (id, legal_entity_id, scope_kind, scope_ref, name_ar, valid_from)
             VALUES ($1, $2, $3, $4, $5, $6::date)`,
            [
              newChainId,
              oldChain.legal_entity_id,
              oldChain.scope_kind,
              oldChain.scope_ref,
              oldChain.name_ar,
              input.valid_from,
            ],
          )
        } catch (error) {
          if (pgErrorCode(error) === EXCLUSION_VIOLATION) {
            const standingId = await findStandingChain(
              appPool(),
              oldChain.legal_entity_id,
              oldChain.scope_kind,
              oldChain.scope_ref,
              input.valid_from,
              null,
            )
            throw chainOverlapError(standingId)
          }
          throw error
        }

        for (const station of input.stations) {
          await insertStation(tx, newChainId, oldChain.legal_entity_id, {
              sequence: station.sequence,
              role_id: station.role_id,
              station_kind: station.station_kind,
              required: station.required,
              allows_dual: station.allows_dual,
              rotating: station.rotating,
              turnaround_sla_hours: station.turnaround_sla_hours,
              escalates_to_role_id: station.escalates_to_role_id,
          })
        }
        return loadChainWithStations(tx, newChainId)
      })
    },

    async updateStation(
      chainId: string,
      stationId: string,
      input: UpdateStationInput,
      by: WriteContext,
    ): Promise<ApprovalStationRow> {
      const pool = appPool()
      const { rows: beforeRows } = await pool.query(
        `SELECT ${STATION_COLUMNS} FROM approval_station WHERE id = $1 AND chain_id = $2`,
        [stationId, chainId],
      )
      const before = (beforeRows as StationDbRow[])[0]
      if (!before) throw new Error(`approval_station ${stationId} does not exist on chain ${chainId}`)

      const chain = await loadChainDbRow(pool, chainId)
      if (!chain) throw new Error(`approval_chain ${chainId} does not exist`)
      const currentStations = await loadStations(pool, chainId)
      const candidateStations = currentStations.map((current) => ({
        sequence: current.sequence,
        role_id: current.id === stationId ? input.role_id : current.role_id,
        station_kind: current.station_kind,
        required: current.required,
      }))
      const validityErrorsForCandidate = await validateClientChain(
        pool,
        chain.legal_entity_id,
        chain.scope_kind,
        chain.scope_ref,
        candidateStations,
      )
      if (validityErrorsForCandidate.length > 0) throw validationFailed(validityErrorsForCandidate)

      return inTransaction(async (tx) => {
        const { rows } = await tx.query(
          `UPDATE approval_station
              SET role_id = $2, allows_dual = $3, rotating = $4,
                  turnaround_sla_hours = $5, escalates_to_role_id = $6
            WHERE id = $1
            RETURNING ${STATION_COLUMNS}`,
          [
            stationId,
            input.role_id,
            input.allows_dual,
            input.rotating,
            input.turnaround_sla_hours,
            input.escalates_to_role_id,
          ],
        )
        const after = (rows as StationDbRow[])[0]
        if (!after) throw new Error(`approval_station ${stationId} UPDATE returned no row`)

        await createAuditWriter().write({
          actorId: by.actorId,
          legalEntityId: after.legal_entity_id,
          actorRole: by.actorRole,
          realm: by.realm,
          entityType: 'approval_station',
          entityId: stationId,
          action: 'update',
          before: before as unknown as Record<string, unknown>,
          after: after as unknown as Record<string, unknown>,
          reason: by.reason ?? null,
          reasonCodeId: null,
          ip: by.ip ?? null,
          station: by.station ?? null,
          requestId: by.requestId,
        })

        return mapStationRow(after)
      })
    },
  }
}

/**
 * NOT part of `ChainService` — a small extra `chain.service.ts` export
 * `approval.controller.ts` uses to fill `resolve()`'s subject from
 * `GET /approval-chains/resolve?department_id=&date=` (spec §4), which names
 * only a department: `department -> site -> client` (0101) is the join this
 * route needs and `ChainService.resolve`'s own signature does not describe how
 * to obtain.
 */
export async function loadDepartmentSubjectContext(
  departmentId: string,
): Promise<{ legalEntityId: string; siteId: string; clientId: string } | undefined> {
  const { rows } = await appPool().query(
    `SELECT d.legal_entity_id, d.site_id, s.client_id
       FROM department d
       JOIN site s ON s.id = d.site_id
      WHERE d.id = $1`,
    [departmentId],
  )
  const row = (rows as Array<{ legal_entity_id: string; site_id: string; client_id: string }>)[0]
  if (!row) return undefined
  return { legalEntityId: row.legal_entity_id, siteId: row.site_id, clientId: row.client_id }
}
